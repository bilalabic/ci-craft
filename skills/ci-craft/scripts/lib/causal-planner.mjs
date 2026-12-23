// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// One-shot 4-way causal CI planner & counterfactual DAG simulator (diagnose & plan).

import { existsSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { auditRepo, formatSarif } from './audit-engine.mjs';
import { resolveRunnerRate } from './baseline.mjs';
import { calcCache, calcFlake, calcRunner, calcSplit } from './calculators.mjs';
import { fetchLiveGha, fetchLiveGitLab, matchCheck, normalizeRates, profileTrace } from './profiler.mjs';
import { loadReferenceSliceCatalog, selectContextSlices } from './slices.mjs';
import {
  billWholeMinutes,
  emitCliError,
  escapeMd,
  maxOf,
  minOf,
  readBoundedText,
  round2,
  roundTo,
  sanitizeIdentifier,
  toPosix,
} from './stats.mjs';
import { analyzeTestReports } from './test-parsers.mjs';
import { buildRepoCiGraph } from './workflow-graph.mjs';
import { globToRegExp, scanWorkspaceInventory, walkRepoFiles } from './workspace.mjs';

export const PLAN_USAGE = [
  'Usage: ci-craft.mjs plan [--root <dir>] [--trace <file|-> | --repo <owner/repo>] [--tests <glob|path>...]',
  '  [--required-checks <csv>] [--runs-per-month 200] [--rates <file.json>] [--max-shards 8]',
  '  [--token-budget 600] [--use-native] [--online] [--fail-on-error] [--format json|compact|md|sarif] [-h]',
].join('\n');

export const DIAGNOSE_USAGE = [
  'Usage: ci-craft.mjs diagnose [--root <dir>] [--trace <file|-> | --repo <owner/repo>] [--tests <glob|path>...]',
  '  [--required-checks <csv>] [--rates <file.json>] [--use-native] [--online] [--fail-on-error]',
  '  [--format json|compact|md|sarif] [-h]',
].join('\n');

const REPORT_EXT_RE = /\.(?:xml|trx|json|ndjson|jsonl)$/i;

const TAINT_RULE_RE = new RegExp([
  '^GHA-(?:TAINT-|EXPR-INJECTION|GITHUB-ENV-INJECTION|ENV-SHELL-EXEC',
  '|PULL-REQUEST-TARGET|ISSUE-COMMENT-UNSAFE|WORKFLOW-RUN-ARTIFACT|AI-AGENT-UNSAFE)',
].join(''));

const SUPPLY_RULE_RE = new RegExp([
  '^(?:GHA-(?:CVE-|DELETED-|SUNSET-|ARCHIVED-|INACTIVE-|UNPINNED-ACTION|NO-PERMISSIONS',
  '|CHECKOUT-PERSIST-CREDS|STATIC-PUBLISH-TOKEN|SECRETS-INHERIT|DUPLICATE-KEY)',
  '|PKG-COOLDOWN-UNIT-TRAP|GL-DUPLICATE-KEY)',
].join(''));

const DAG_RULE_RE = new RegExp([
  '^(?:GHA-(?:DAG-|GATE-|CALL-CYCLE|MISSING-LOCAL-USES|MISSING-PR-PERM|UBUNTU-SLIM-LIMIT',
  '|RETIRED-RUNNER|DEPRECATED-RUNNER|NO-CONCURRENCY|NO-TIMEOUT)',
  '|GL-(?:DAG-|NO-NEEDS-DAG|NO-INTERRUPTIBLE|NO-RULES-CHANGES))',
].join(''));

const UPGRADE_RULE_RE = /^GHA-(?:OUTDATED-CORE-ACTION|SETUP-UV-FLOATING|ARTIFACT-ARCHIVE-FALSE|GRADLE-LICENSE|SERVICE-PG-BUGS)/;
const CACHE_RULE_RE = /^(?:GHA-(?:CACHE-THRASH|LOW-TRUST-CACHE-WRITE)|GL-(?:CACHE-NO-KEY-FILES|CACHE-PULL-PUSH|ARTIFACT-NO-EXPIRE))/;

const DOCKER_STEP_RE = new RegExp([
  '\\bdocker(?:\\s+(?:build|buildx|run|compose|login|push)',
  '|\\/(?:build-push-action|bake-action|setup-buildx-action))',
].join(''), 'i');

const SETUP_STEP_NAME_RE = new RegExp([
  '^(?:set\\s*up\\b|setup\\b|post\\s+|complete\\s+job\\b|checkout\\b|restore\\b.*cache|save\\b.*cache',
  '|cache\\b|install\\b|npm\\s+ci\\b|pnpm\\s+install\\b|yarn\\s+install\\b|bun\\s+install\\b',
  '|pip\\s+install\\b|uv\\s+sync\\b|actions\\/(?:checkout|setup-|cache))',
].join(''), 'i');

const SEV_WEIGHT = { critical: 10, high: 5, medium: 2, low: 1 };

function billMinutes(durationSec, billingModel = 'whole-minute-ceil') {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  if (billingModel === 'whole-minute-ceil') return billWholeMinutes(durationSec);
  if (billingModel === 'flat-concurrency') return 0;
  return durationSec / 60;
}

function parseCsvList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.flatMap((x) => parseCsvList(x));
  return String(raw).split(',').map((s) => s.trim()).filter(Boolean);
}

function slugifyId(raw) {
  return String(raw ?? 'item')
    .replace(/^\.github\/workflows\//i, '')
    .replace(/\.ya?ml$/i, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42) || 'item';
}

function countMatrixLegs(job) {
  const mat = job?.strategy?.matrix ?? job?.matrix;
  if (Number.isInteger(mat?.fanout) && mat.fanout >= 1) return mat.fanout;
  if (Array.isArray(mat?.combinations) && mat.combinations.length >= 1) return mat.combinations.length;
  if (Array.isArray(job?.runsOn?.matrixExpandedLabels) && job.runsOn.matrixExpandedLabels.length > 1) {
    return job.runsOn.matrixExpandedLabels.length;
  }
  if (!mat || typeof mat !== 'object') return 1;
  let prod = 1;
  for (const [k, v] of Object.entries(mat)) {
    if (k !== 'include' && k !== 'exclude' && Array.isArray(v) && v.length > 0) {
      prod *= Math.min(32, v.length);
    }
  }
  return Math.max(1, Math.min(256, prod));
}

function inspectJobSteps(job) {
  const steps = Array.isArray(job?.steps) ? job.steps : [];
  let usesDocker = false;
  const runCommands = [];
  for (const st of steps) {
    if (!st || typeof st !== 'object') continue;
    const uses = String(st.uses ?? '');
    const run = String(st.run ?? '');
    if (uses.startsWith('docker://') || DOCKER_STEP_RE.test(uses) || DOCKER_STEP_RE.test(run)) {
      usesDocker = true;
    }
    if (run) runCommands.push(run);
  }
  return { usesDocker, runText: runCommands.join('\n') };
}

function extractNeedsIdsForJob(jobId, job, jobsMap) {
  const rawNeeds = Array.isArray(job.needsIds)
    ? job.needsIds
    : (Array.isArray(job.needs) ? job.needs.map((n) => (typeof n === 'string' ? n : n?.id ?? n?.job)) : []);
  return [...new Set(rawNeeds.filter((id) => id && id !== jobId && jobsMap.has(id)))];
}

function buildGhaJobModel(jobId, job, wfTitle, jobsMap, customRates) {
  const needsIds = extractNeedsIdsForJob(jobId, job, jobsMap);
  const labels = Array.isArray(job.runsOn?.labels) && job.runsOn.labels.length
    ? job.runsOn.labels
    : (Array.isArray(job.runsOn) && job.runsOn.length ? job.runsOn : ['ubuntu-24.04']);
  const rateInfo = resolveRunnerRate(labels, customRates);
  const { usesDocker, runText } = inspectJobSteps(job);
  const hasServices = Boolean(
    job.services && (job.services instanceof Map ? job.services.size > 0 : Object.keys(job.services).length > 0),
  );
  const displayName = job.name || jobId;
  const emitted = Array.isArray(job.emittedCheckNames) && job.emittedCheckNames.length
    ? job.emittedCheckNames
    : [displayName, `${wfTitle} / ${displayName}`];

  return {
    id: jobId,
    name: displayName,
    line: job.line || 1,
    endLine: job.endLine || job.line || 1,
    needsIds,
    runsOn: labels,
    runnerOs: rateInfo.os || 'linux',
    rateUsdPerMin: rateInfo.rate,
    matrixFanout: countMatrixLegs(job),
    emittedCheckNames: emitted,
    isAggregatorGate: Boolean(job.isAggregatorGate),
    isDeployJob: Boolean(job.isDeployJob || job.environment),
    isPrEligible: job.isPrEligible !== false,
    continueOnError: job.continueOnError === true,
    hasServices,
    usesDocker,
    usesSlim: Boolean(job.runsOn?.usesSlim || labels.includes('ubuntu-slim')),
    isReusableCall: Boolean(job.isReusableCall),
    runText,
    durationSec: 0,
    setupSec: 0,
    durationSource: 'static',
    retryCount: 0,
    matchedTasks: [],
    flakyTests: [],
  };
}

function buildGhaWorkflowModel(wf, customRates) {
  const triggers = Array.isArray(wf.triggerNames)
    ? wf.triggerNames.map((t) => String(t).toLowerCase())
    : (wf.triggers instanceof Map ? [...wf.triggers.keys()].map((t) => String(t).toLowerCase()) : []);
  const hasPrTrig = triggers.includes('pull_request') || triggers.includes('merge_group');
  const isScheduleOnly = triggers.includes('schedule') && !hasPrTrig && !triggers.includes('push');
  const jobsMap = wf.jobs instanceof Map ? wf.jobs : new Map(Object.entries(wf.jobs ?? {}));
  const wfTitle = wf.name || path.posix.basename(wf.file);
  const jobs = new Map();

  for (const [jobId, job] of jobsMap.entries()) {
    jobs.set(jobId, buildGhaJobModel(jobId, job, wfTitle, jobsMap, customRates));
  }

  return {
    file: toPosix(wf.file),
    name: wfTitle,
    platform: 'gha',
    billingModel: 'whole-minute-ceil',
    triggers,
    hasPrTrig,
    isDeployWorkflow: Boolean(wf.isDeployWorkflow),
    isScheduleOnly,
    jobs,
  };
}

function buildGitLabWorkflowModel(gl, customRates) {
  const glJobsMap = gl.jobs instanceof Map ? gl.jobs : new Map(Object.entries(gl.jobs ?? {}));
  const jobs = new Map();
  const glRate = customRates?.gitlab_default ?? customRates?.default_rate ?? 0.006;

  for (const [jobId, job] of glJobsMap.entries()) {
    const needsIds = extractNeedsIdsForJob(jobId, job, glJobsMap);
    const fanout = Number.isInteger(job.parallel) && job.parallel > 1 ? job.parallel : 1;
    jobs.set(jobId, {
      id: jobId,
      name: job.name || jobId,
      line: job.line || 1,
      endLine: job.endLine || job.line || 1,
      needsIds,
      runsOn: ['gitlab-linux'],
      runnerOs: 'linux',
      rateUsdPerMin: glRate,
      matrixFanout: fanout,
      emittedCheckNames: [job.name || jobId],
      isAggregatorGate: false,
      isDeployJob: Boolean(job.isDeployJob || job.environment),
      isPrEligible: true,
      continueOnError: Boolean(job.allowFailure),
      hasServices: Boolean(job.services && Object.keys(job.services).length > 0),
      usesDocker: false,
      usesSlim: false,
      isReusableCall: false,
      runText: Array.isArray(job.script) ? job.script.join('\n') : String(job.script ?? ''),
      durationSec: 0,
      setupSec: 0,
      durationSource: 'static',
      retryCount: 0,
      matchedTasks: [],
      flakyTests: [],
    });
  }

  if (jobs.size === 0) return null;
  return {
    file: toPosix(gl.file || '.gitlab-ci.yml'),
    name: 'GitLab CI',
    platform: 'gitlab',
    billingModel: 'per-second',
    triggers: ['merge_request_event', 'push'],
    hasPrTrig: true,
    isDeployWorkflow: false,
    isScheduleOnly: false,
    jobs,
  };
}

function extractWorkflowModels(repoGraph, customRates = null) {
  const models = [];
  const wfEntries = repoGraph?.workflows instanceof Map ? [...repoGraph.workflows.values()] : [];
  for (const wf of wfEntries) {
    models.push(buildGhaWorkflowModel(wf, customRates));
  }
  if (repoGraph?.gitlab) {
    const glModel = buildGitLabWorkflowModel(repoGraph.gitlab, customRates);
    if (glModel) models.push(glModel);
  }
  return models;
}

function propagateBlockingAncestors(wf, seedSet) {
  const closed = new Set(seedSet);
  const queue = [...seedSet];
  while (queue.length > 0) {
    const curId = queue.pop();
    const job = wf.jobs.get(curId);
    if (!job) continue;
    for (const predId of job.needsIds) {
      const pred = wf.jobs.get(predId);
      if (pred && !pred.continueOnError && !closed.has(predId)) {
        closed.add(predId);
        queue.push(predId);
      }
    }
  }
  return closed;
}

function jobMatchesReqCheck(job, wf, pat) {
  const patLow = pat.toLowerCase();
  const inEmitted = job.emittedCheckNames.some(
    (cn) => cn === pat || cn.toLowerCase() === patLow || matchCheck(cn, patLow, [wf.name, wf.file]),
  );
  return inEmitted || matchCheck(job.name, patLow, [wf.name, wf.file]) || job.id.toLowerCase() === patLow;
}

function assignBlockingJobs(models, requiredChecks = []) {
  const reqList = parseCsvList(requiredChecks);
  const warnings = [];
  let anyMatched = false;

  if (reqList.length > 0) {
    const matchedPerReq = new Map(reqList.map((r) => [r, 0]));
    for (const wf of models) {
      const blocking = new Set();
      for (const job of wf.jobs.values()) {
        for (const pat of reqList) {
          if (jobMatchesReqCheck(job, wf, pat)) {
            blocking.add(job.id);
            matchedPerReq.set(pat, (matchedPerReq.get(pat) ?? 0) + 1);
            anyMatched = true;
          }
        }
      }
      wf.blockingJobIds = propagateBlockingAncestors(wf, blocking);
    }
    for (const [pat, cnt] of matchedPerReq.entries()) {
      if (cnt === 0) warnings.push(`Required check "${pat}" matched 0 workflow jobs; falling back where needed.`);
    }
  }

  if (!reqList.length || !anyMatched) {
    const anyExplicitPrWf = models.some((w) => w.hasPrTrig && !w.isDeployWorkflow);
    for (const wf of models) {
      const blocking = new Set();
      const wfEligible = !wf.isDeployWorkflow && !wf.isScheduleOnly && (wf.hasPrTrig || !anyExplicitPrWf);
      if (wfEligible) {
        for (const job of wf.jobs.values()) {
          if (job.isPrEligible && !job.continueOnError && !job.isDeployJob) blocking.add(job.id);
        }
      }
      wf.blockingJobIds = propagateBlockingAncestors(wf, blocking);
    }
  }
  return warnings;
}

function sortDagNodes(nodesMap) {
  const inDeg = new Map();
  const succs = new Map();
  for (const [id, node] of nodesMap.entries()) {
    const validPreds = node.preds.filter((p) => nodesMap.has(p) && p !== id);
    inDeg.set(id, validPreds.length);
    if (!succs.has(id)) succs.set(id, []);
    for (const p of validPreds) {
      if (!succs.has(p)) succs.set(p, []);
      succs.get(p).push(id);
    }
  }
  const ready = [...inDeg.entries()].filter(([, d]) => d === 0).map(([id]) => id).sort();
  const order = [];
  const seen = new Set();
  while (ready.length > 0) {
    const id = ready.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    order.push(id);
    for (const nxt of succs.get(id) ?? []) {
      const rem = (inDeg.get(nxt) ?? 0) - 1;
      inDeg.set(nxt, rem);
      if (rem === 0) {
        ready.push(nxt);
        ready.sort();
      }
    }
  }
  for (const id of nodesMap.keys()) {
    if (!seen.has(id)) order.push(id);
  }
  return { order, succs };
}

function runForwardMakespan(order, nodesMap, blockingIdsSet, esOut, efOut, omitId = null) {
  const fEf = new Map();
  let blkMax = 0;
  let nonBlkMax = 0;
  let allMax = 0;
  for (const id of order) {
    const node = nodesMap.get(id);
    let start = 0;
    for (const p of node.preds) {
      const pFinish = fEf.get(p) ?? 0;
      if (pFinish > start) start = pFinish;
    }
    const dur = id === omitId ? 0 : Math.max(0, Number(node.durationSec) || 0);
    const finish = start + dur;
    if (omitId === null && esOut && efOut) {
      esOut.set(id, start);
      efOut.set(id, finish);
    }
    fEf.set(id, finish);
    if (finish > allMax) allMax = finish;
    if (blockingIdsSet.has(id)) {
      if (finish > blkMax) blkMax = finish;
    } else if (finish > nonBlkMax) {
      nonBlkMax = finish;
    }
  }
  return { blkMax, nonBlkMax, allMax };
}

export function evaluateDagSchedule(nodesMap, blockingIdsSet) {
  const { order, succs } = sortDagNodes(nodesMap);
  const es = new Map();
  const ef = new Map();
  const base = runForwardMakespan(order, nodesMap, blockingIdsSet, es, ef, null);

  const ls = new Map();
  const lf = new Map();
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const id = order[i];
    if (!blockingIdsSet.has(id)) continue;
    const dur = Math.max(0, Number(nodesMap.get(id).durationSec) || 0);
    const blkSuccs = (succs.get(id) ?? []).filter((s) => blockingIdsSet.has(s) && ls.has(s));
    const latestFinish = blkSuccs.length === 0
      ? base.blkMax
      : minOf(blkSuccs.map((s) => ls.get(s)), base.blkMax);
    lf.set(id, latestFinish);
    ls.set(id, latestFinish - dur);
  }

  const perJob = {};
  const criticalPathJobs = [];
  for (const id of order) {
    const dur = Math.max(0, Number(nodesMap.get(id).durationSec) || 0);
    const isBlk = blockingIdsSet.has(id);
    const jobEf = round2(ef.get(id) ?? 0);
    const slack = isBlk ? round2(Math.max(0, (lf.get(id) ?? jobEf) - (ef.get(id) ?? 0))) : null;
    const onCrit = isBlk && slack !== null && slack <= 1e-6 && dur > 0;
    let soloCeiling = 0;
    if (isBlk && dur > 0) {
      const withoutJob = runForwardMakespan(order, nodesMap, blockingIdsSet, null, null, id);
      soloCeiling = round2(Math.max(0, base.blkMax - withoutJob.blkMax));
    }
    if (onCrit) criticalPathJobs.push(id);
    perJob[id] = {
      durationSec: round2(dur),
      es: round2(es.get(id) ?? 0),
      ef: jobEf,
      ls: isBlk ? round2(ls.get(id) ?? (base.blkMax - dur)) : null,
      lf: isBlk ? round2(lf.get(id) ?? base.blkMax) : null,
      slackSec: slack,
      soloCeilingSec: soloCeiling,
      onCriticalPath: onCrit,
      isMergeBlocking: isBlk,
    };
  }

  return {
    mergeBlockingWallSec: round2(base.blkMax),
    nonBlockingWallSec: round2(base.nonBlkMax),
    totalMakespanSec: round2(base.allMax),
    criticalPathJobs,
    jobs: perJob,
  };
}

function buildNodesFromWfModel(wfModel) {
  const nodes = new Map();
  for (const [id, job] of wfModel.jobs.entries()) {
    const legs = job.shardDurationsSec?.length
      ? job.shardDurationsSec
      : new Array(Math.max(1, job.matrixFanout || 1)).fill(job.durationSec);
    nodes.set(id, {
      id,
      preds: job.needsIds.slice(),
      durationSec: job.durationSec,
      legDurationsSec: legs,
      rateUsdPerMin: job.rateUsdPerMin,
    });
  }
  return nodes;
}

function computeNodesBilling(nodesMap, billingModel) {
  let billedMin = 0;
  let usd = 0;
  for (const node of nodesMap.values()) {
    const legs = Array.isArray(node.legDurationsSec) && node.legDurationsSec.length
      ? node.legDurationsSec
      : [node.durationSec];
    for (const d of legs) {
      const bm = billMinutes(d, billingModel);
      billedMin += bm;
      usd += bm * (node.rateUsdPerMin ?? 0.006);
    }
  }
  return { billedMin: round2(billedMin), usd: roundTo(usd, 4) };
}

function applyConsolidationToNodes(afterNodes, afterBlocking, mut) {
  const present = (mut.jobIds ?? []).filter((id) => afterNodes.has(id));
  if (present.length < 2) return;
  const mergedSet = new Set(present);
  const mergedId = mut.mergedJobId || `merged_${present[0]}`;
  const unionPreds = new Set();
  let anyBlocking = false;

  for (const id of present) {
    const node = afterNodes.get(id);
    for (const p of node.preds) {
      if (!mergedSet.has(p)) unionPreds.add(p);
    }
    if (afterBlocking.has(id)) anyBlocking = true;
    afterNodes.delete(id);
    afterBlocking.delete(id);
  }

  const dur = Math.max(0, mut.mergedDurationSec);
  afterNodes.set(mergedId, {
    id: mergedId,
    preds: [...unionPreds],
    durationSec: dur,
    legDurationsSec: [dur],
    rateUsdPerMin: mut.rateUsd ?? 0.006,
  });
  if (anyBlocking) afterBlocking.add(mergedId);

  for (const [otherId, otherNode] of afterNodes.entries()) {
    if (otherId === mergedId) continue;
    let touched = false;
    const nextPreds = [];
    for (const p of otherNode.preds) {
      if (mergedSet.has(p)) touched = true;
      else nextPreds.push(p);
    }
    if (touched && !nextPreds.includes(mergedId)) nextPreds.push(mergedId);
    otherNode.preds = nextPreds;
  }
}

function applySingleDagMutation(afterNodes, afterBlocking, mut) {
  if (!mut || typeof mut !== 'object') return;
  if (mut.kind === 'duration' && afterNodes.has(mut.jobId)) {
    const target = afterNodes.get(mut.jobId);
    target.durationSec = Math.max(0, mut.newDurationSec);
    target.legDurationsSec = Array.isArray(mut.shardDurationsSec) && mut.shardDurationsSec.length
      ? mut.shardDurationsSec.slice()
      : [target.durationSec];
    if (typeof mut.newRateUsd === 'number') target.rateUsdPerMin = mut.newRateUsd;
  } else if (mut.kind === 'consolidate') {
    applyConsolidationToNodes(afterNodes, afterBlocking, mut);
  } else if (mut.kind === 'drop_edges' && Array.isArray(mut.edgesToDrop)) {
    for (const [fromId, toId] of mut.edgesToDrop) {
      const node = afterNodes.get(toId);
      if (node) node.preds = node.preds.filter((p) => p !== fromId);
    }
  }
}

export function simulateDagDelta(wfModel, mutation, opts = {}) {
  const runsPerMonth = Number.isFinite(opts.runsPerMonth) ? opts.runsPerMonth : 200;
  const baseNodes = buildNodesFromWfModel(wfModel);
  const baseBlocking = new Set(wfModel.blockingJobIds ?? []);
  const beforeSched = evaluateDagSchedule(baseNodes, baseBlocking);
  const beforeBill = computeNodesBilling(baseNodes, wfModel.billingModel);

  const afterNodes = new Map();
  for (const [id, n] of baseNodes.entries()) {
    afterNodes.set(id, { ...n, preds: n.preds.slice(), legDurationsSec: n.legDurationsSec.slice() });
  }
  const afterBlocking = new Set(baseBlocking);

  for (const m of Array.isArray(mutation) ? mutation : [mutation]) {
    applySingleDagMutation(afterNodes, afterBlocking, m);
  }

  const afterSched = evaluateDagSchedule(afterNodes, afterBlocking);
  const afterBill = computeNodesBilling(afterNodes, wfModel.billingModel);
  const billedMinRunDelta = round2(afterBill.billedMin - beforeBill.billedMin);
  const usdRunDelta = roundTo(afterBill.usd - beforeBill.usd, 4);

  return {
    before: { ...beforeSched, ...beforeBill },
    after: { ...afterSched, ...afterBill },
    merge_blocking_wall_delta_sec: round2(afterSched.mergeBlockingWallSec - beforeSched.mergeBlockingWallSec),
    non_blocking_wall_delta_sec: round2(afterSched.nonBlockingWallSec - beforeSched.nonBlockingWallSec),
    billed_min_per_run_delta: billedMinRunDelta,
    usd_per_run_delta: usdRunDelta,
    monthly_billed_min_delta: round2(billedMinRunDelta * runsPerMonth),
    monthly_billed_usd_delta: roundTo(usdRunDelta * runsPerMonth, 4),
  };
}

function extractRawTraceSetupMedians(rawTrace) {
  const stepMap = new Map();
  if (!rawTrace || !Array.isArray(rawTrace.runs)) return stepMap;

  const perJobSetups = new Map();
  for (const run of rawTrace.runs) {
    for (const j of run?.jobs ?? []) {
      const jName = String(j?.name ?? '').trim().toLowerCase();
      if (!jName || !Array.isArray(j.steps)) continue;
      let sSum = 0;
      let anyStep = false;
      for (const st of j.steps) {
        const dur = typeof st?.duration_sec === 'number'
          ? st.duration_sec
          : ((Date.parse(st?.completed_at ?? st?.finished_at) - Date.parse(st?.started_at)) / 1000);
        if (Number.isFinite(dur) && dur >= 0) {
          anyStep = true;
          if (SETUP_STEP_NAME_RE.test(String(st?.name ?? ''))) sSum += dur;
        }
      }
      if (anyStep) {
        const arr = perJobSetups.get(jName) ?? [];
        arr.push(sSum);
        perJobSetups.set(jName, arr);
      }
    }
  }
  for (const [jName, vals] of perJobSetups.entries()) {
    vals.sort((a, b) => a - b);
    stepMap.set(jName, vals[Math.floor(vals.length / 2)]);
  }
  return stepMap;
}

function matchTelemetryRowsForJob(job, telemetry) {
  const idLow = job.id.toLowerCase();
  const nameLow = job.name.toLowerCase();
  const bareTpl = nameLow.replace(/\$\{\{[^}]*\}\}/g, '').replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').trim();

  return telemetry.filter((t) => {
    const tj = String(t.job ?? '').trim().toLowerCase();
    if (!tj) return false;
    if (tj === nameLow || tj === idLow) return true;
    if (job.emittedCheckNames.some((c) => c.toLowerCase() === tj || tj.endsWith(` / ${c.toLowerCase()}`))) {
      return true;
    }
    if (bareTpl.length >= 3 && (tj.startsWith(`${bareTpl} (`) || tj.startsWith(`${bareTpl} [`))) return true;
    return tj.startsWith(`${idLow} (`) || tj.endsWith(` / ${nameLow}`) || tj.endsWith(` / ${idLow}`);
  });
}

function bindTraceToWorkflows(models, profileRes, rawTrace) {
  if (!profileRes) return;
  const telemetry = Array.isArray(profileRes.job_telemetry) && profileRes.job_telemetry.length
    ? profileRes.job_telemetry
    : (profileRes.slow_jobs ?? []);
  const stepMap = extractRawTraceSetupMedians(rawTrace);

  for (const wf of models) {
    for (const job of wf.jobs.values()) {
      const matched = matchTelemetryRowsForJob(job, telemetry);
      if (!matched.length) continue;

      const durs = matched.map((m) => Number(m.p50 ?? m.exec_sec_p50 ?? 0)).filter((v) => v > 0);
      if (durs.length > 0) {
        job.durationSec = round2(maxOf(durs, 0));
        job.durationSource = 'trace';
      }
      if (matched.length > 1) {
        job.matrixFanout = Math.max(job.matrixFanout, matched.length);
        job.shardDurationsSec = durs;
      }
      const primary = matched[0];
      if (typeof primary.rate_usd_per_min === 'number' && primary.rate_usd_per_min >= 0) {
        job.rateUsdPerMin = primary.rate_usd_per_min;
      }
      if (primary.runner_label && primary.runner_label !== 'unknown') {
        job.traceRunnerLabel = primary.runner_label;
      }
      job.retryCount = matched.reduce((acc, m) => acc + (Number(m.retry_count) || 0), 0);

      const exactSetup = stepMap.get(job.name.toLowerCase()) ?? stepMap.get(job.id.toLowerCase());
      if (exactSetup !== undefined) {
        job.setupSec = round2(Math.min(job.durationSec, exactSetup));
      } else if (typeof primary.setup_ratio_pct === 'number' && primary.setup_ratio_pct > 0) {
        job.setupSec = round2((primary.setup_ratio_pct / 100) * job.durationSec);
      }
    }
  }
}

function resolveTestReportFiles(absRoot, rawTests) {
  const specs = parseCsvList(rawTests);
  if (!specs.length) return [];
  const found = new Set();
  let repoFiles = null;

  for (const spec of specs) {
    if (spec === '-') {
      found.add('-');
      continue;
    }
    let directResolved = false;
    for (const cand of [path.resolve(absRoot, spec), path.resolve(spec)]) {
      if (!existsSync(cand)) continue;
      const st = statSync(cand);
      if (st.isFile()) {
        found.add(cand);
        directResolved = true;
        break;
      }
      if (st.isDirectory()) {
        for (const sf of walkRepoFiles(cand)) {
          if (REPORT_EXT_RE.test(sf)) found.add(path.join(cand, sf));
        }
        directResolved = true;
        break;
      }
    }
    if (directResolved) continue;

    if (!repoFiles) repoFiles = walkRepoFiles(absRoot);
    const re = globToRegExp(toPosix(spec).replace(/^\.\//, ''));
    for (const rf of repoFiles) {
      if (re.test(rf) && REPORT_EXT_RE.test(rf)) found.add(path.join(absRoot, rf));
    }
  }
  return [...found].slice(0, 60);
}

function scoreTestItemForJob(item, entry, isOnlyJob) {
  const { job, pkgPaths } = entry;
  const idLow = job.id.toLowerCase();
  const nameLow = job.name.toLowerCase();
  const suiteLow = String(item.suite ?? '').toLowerCase();
  const fileLow = toPosix(item.file ?? '').toLowerCase();

  if (suiteLow && (suiteLow === idLow || suiteLow === nameLow)) return 100;
  if (suiteLow && (idLow.includes(suiteLow) || suiteLow.includes(idLow))) return 85;
  if (pkgPaths.some((pp) => pp && fileLow.startsWith(`${pp}/`))) return 80;
  if (/e2e|playwright/.test(idLow) && (/e2e|\.spec\./.test(fileLow) || /e2e/.test(suiteLow))) return 70;
  if (/integration|\.int\./.test(idLow) && (/integration|\.int\./.test(fileLow) || /integration/.test(suiteLow))) {
    return 70;
  }
  const hasTestCmd = /\b(?:test|vitest|jest|pytest|cargo\s+test|go\s+test|dotnet\s+test)\b/i.test(job.runText);
  if (/unit|test/.test(idLow) && hasTestCmd) return 40;
  return isOnlyJob ? 25 : 0;
}

function bindTestsToWorkflows(models, testRes, packages = []) {
  if (!testRes || !Array.isArray(testRes.slowest_items)) return;

  const pkgByName = new Map();
  for (const pkg of packages) {
    if (pkg?.name && pkg?.path) pkgByName.set(String(pkg.name).toLowerCase(), toPosix(pkg.path).toLowerCase());
  }

  const candidateJobs = [];
  for (const wf of models) {
    for (const job of wf.jobs.values()) {
      if (job.isAggregatorGate || job.isDeployJob) continue;
      const runLow = job.runText.toLowerCase();
      const pkgPaths = [];
      for (const [pName, pPath] of pkgByName.entries()) {
        if (runLow.includes(pName) || runLow.includes(pPath)) pkgPaths.push(pPath);
      }
      candidateJobs.push({ wf, job, pkgPaths });
    }
  }
  if (!candidateJobs.length) return;

  const isOnlyJob = candidateJobs.length === 1;
  const pickBestJob = (item) => {
    let best = null;
    let bestScore = 0;
    for (const entry of candidateJobs) {
      const sc = scoreTestItemForJob(item, entry, isOnlyJob);
      if (sc > bestScore) {
        bestScore = sc;
        best = entry;
      }
    }
    return best;
  };

  for (const item of testRes.slowest_items) {
    if (item.duration_sec > 0) pickBestJob(item)?.job.matchedTasks.push(item.duration_sec);
  }
  for (const flk of testRes.flaky_tests ?? []) {
    pickBestJob(flk)?.job.flakyTests.push(flk);
  }

  for (const { job } of candidateJobs) {
    if (!job.matchedTasks.length) continue;
    const rawSum = job.matchedTasks.reduce((a, b) => a + b, 0);
    if (job.durationSource !== 'trace' && rawSum > 0) {
      const hintWall = isOnlyJob && testRes.parallel_wall_hint_sec > 0 ? testRes.parallel_wall_hint_sec : rawSum;
      job.setupSec = 25;
      job.durationSec = round2(job.setupSec + hintWall);
      job.durationSource = 'test-report';
    }
    const execWorkBudget = Math.max(5, job.durationSec - job.setupSec);
    if (rawSum > 1.15 * execWorkBudget && execWorkBudget > 0) {
      const scale = execWorkBudget / rawSum;
      job.matchedTasks = job.matchedTasks.map((t) => round2(t * scale));
    }
  }
}

const STATIC_FAMILY_META = {
  TAINT: {
    prefix: 'INT-SEC-TAINT',
    category: 'security',
    baseScore: 95,
    risk: 'high',
    effort: 2.0,
    titleFn: (f, n) => `Eliminate ${n} untrusted input taint / prompt-injection hazard(s) in ${f}`,
  },
  SUPPLY: {
    prefix: 'INT-SEC-SUPPLY',
    category: 'security',
    baseScore: 84,
    risk: 'medium',
    effort: 1.5,
    titleFn: (f, n) => `Harden ${n} permissions, SHA-pin, CVE, or cooldown control(s) in ${f}`,
  },
  DAG: {
    prefix: 'INT-DAG-GATE',
    category: 'correctness',
    baseScore: 76,
    risk: 'medium',
    effort: 1.8,
    titleFn: (f, n) => `Repair ${n} DAG needs, fail-closed CI Gate, or runner/timeout issue(s) in ${f}`,
  },
  'CACHE-GOV': {
    prefix: 'INT-CACHE-GOV',
    category: 'cost',
    baseScore: 66,
    risk: 'low',
    effort: 1.4,
    titleFn: (f, n) => `Fix ${n} cache-thrash / pull-only cache policy issue(s) in ${f}`,
  },
  UPGRADE: {
    prefix: 'INT-UPGRADE',
    category: 'governance',
    baseScore: 60,
    risk: 'low',
    effort: 1.2,
    titleFn: (f, n) => `Upgrade ${n} post-cutoff Node 24 action major / toolchain pin(s) in ${f}`,
  },
  HYGIENE: {
    prefix: 'INT-HYGIENE',
    category: 'governance',
    baseScore: 52,
    risk: 'low',
    effort: 1.0,
    titleFn: (f, n) => `Resolve ${n} workflow hygiene finding(s) in ${f}`,
  },
};

function classifyStaticRuleFamily(ruleId) {
  if (TAINT_RULE_RE.test(ruleId)) return 'TAINT';
  if (SUPPLY_RULE_RE.test(ruleId)) return 'SUPPLY';
  if (DAG_RULE_RE.test(ruleId)) return 'DAG';
  if (CACHE_RULE_RE.test(ruleId)) return 'CACHE-GOV';
  if (UPGRADE_RULE_RE.test(ruleId)) return 'UPGRADE';
  return 'HYGIENE';
}

function buildUntestedPackageInterventions(repoState, models, sliceCatalog, tokenBudget, stacks) {
  const packages = repoState?.packages;
  if (!Array.isArray(packages) || packages.length < 2) return [];
  const isAsymmetric = Array.isArray(repoState?.flags) && repoState.flags.includes('asymmetric');
  if (!isAsymmetric) return [];
  const out = [];
  const primaryPrWf = models.find((w) => w.hasPrTrig && !w.isDeployWorkflow) ?? models[0];

  for (const pkg of packages) {
    if (pkg.tests !== 'T0' || !pkg.path || pkg.path === '.') continue;
    const pkgRel = toPosix(pkg.path);
    const slices = selectContextSlices(
      { tags: ['BOOTSTRAP-TESTS', 'MONOREPO-GATE'], stacks: [pkg.ecosystem, ...stacks], tokenBudget, maxSlices: 2 },
      { catalog: sliceCatalog },
    );
    out.push({
      id: `INT-TEST-PKG-${slugifyId(pkg.name || pkgRel)}`,
      title: `Bootstrap unit characterization tests for untested workspace package '${pkg.name || pkgRel}'`,
      category: 'testing',
      verdict: 'APPLY',
      priority_score: 68.5,
      depends_on: [],
      target_files: [`${pkgRel}/package.json`],
      target_package_dir: pkgRel,
      target_jobs: primaryPrWf ? [primaryPrWf.file] : [],
      rule_tags: ['BOOTSTRAP-TESTS'],
      estimated_effort_weight: 2.2,
      expected_delta: {
        merge_blocking_wall_sec: 0,
        non_blocking_wall_sec: 0,
        local_job_wall_sec: 0,
        monthly_billed_usd: 0,
        monthly_billed_min: 0,
        findings_resolved: 0,
      },
      provenance: {
        confidence: 'static',
        canonical_labels: ['Static-Lint'],
        evidence_sources: [`workspace:${pkgRel}(tests=T0,in_ci=${Boolean(pkg.in_ci)})`],
        assumptions: ['Adds fast isolated unit test coverage before wiring package into CI Gate.'],
      },
      risk_level: 'low',
      requires_two_step_bridge: false,
      context_slices: slices,
    });
  }
  return out;
}

function buildStaticInterventions(auditRes, models, sliceCatalog, tokenBudget, stacks) {
  const findings = Array.isArray(auditRes?.findings) ? auditRes.findings : [];
  const byFileFamily = new Map();

  for (const f of findings) {
    const file = toPosix(f.file || '.github/workflows/ci.yml');
    const fam = classifyStaticRuleFamily(f.id);
    const key = `${file}::${fam}`;
    const cur = byFileFamily.get(key) ?? { file, fam, rules: new Set(), findings: [], maxWeight: 0 };
    cur.rules.add(f.id);
    cur.findings.push(f);
    cur.maxWeight = Math.max(cur.maxWeight, SEV_WEIGHT[f.severity] ?? 1);
    byFileFamily.set(key, cur);
  }

  const entries = [...byFileFamily.values()].sort(
    (a, b) => (STATIC_FAMILY_META[b.fam].baseScore - STATIC_FAMILY_META[a.fam].baseScore)
      || a.file.localeCompare(b.file),
  );
  const upgradeIdByFile = new Map();
  for (const e of entries) {
    if (e.fam === 'UPGRADE') {
      upgradeIdByFile.set(e.file, `${STATIC_FAMILY_META.UPGRADE.prefix}-${slugifyId(e.file)}`);
    }
  }

  const interventions = entries.map((e) => {
    const meta = STATIC_FAMILY_META[e.fam];
    const id = `${meta.prefix}-${slugifyId(e.file)}`;
    const ruleList = [...e.rules];
    const wfModel = models.find((w) => w.file === e.file);
    const targetJobs = [];
    if (wfModel) {
      for (const job of wfModel.jobs.values()) {
        if (e.findings.some((fn) => fn.line >= job.line && fn.line <= job.endLine)) {
          targetJobs.push(`${wfModel.file}::${job.id}`);
        }
      }
    }
    const deps = (e.fam === 'SUPPLY' && ruleList.includes('GHA-UNPINNED-ACTION') && upgradeIdByFile.has(e.file))
      ? [upgradeIdByFile.get(e.file)]
      : [];

    return {
      id,
      title: meta.titleFn(e.file, e.findings.length),
      category: meta.category,
      verdict: deps.length ? 'APPLY_AFTER_DEPS' : 'APPLY',
      priority_score: round2(meta.baseScore + Math.min(4.9, e.findings.length * 0.35 + e.maxWeight * 0.2)),
      depends_on: deps,
      target_files: [e.file],
      target_jobs: targetJobs,
      rule_tags: ruleList,
      estimated_effort_weight: round2(meta.effort + Math.min(1.5, (e.findings.length - 1) * 0.2)),
      expected_delta: {
        merge_blocking_wall_sec: 0,
        non_blocking_wall_sec: 0,
        local_job_wall_sec: 0,
        monthly_billed_usd: 0,
        monthly_billed_min: 0,
        findings_resolved: e.findings.length,
      },
      provenance: {
        confidence: 'static',
        canonical_labels: ['Static-Lint'],
        evidence_sources: e.findings.slice(0, 4).map((fn) => `${fn.id}@${e.file}:${fn.line}`),
        assumptions: [],
      },
      risk_level: meta.risk,
      requires_two_step_bridge: false,
      context_slices: selectContextSlices(
        { ruleIds: ruleList, stacks, tokenBudget, maxSlices: 2 },
        { catalog: sliceCatalog },
      ),
    };
  });

  interventions.push(
    ...buildUntestedPackageInterventions(auditRes?.repo_state, models, sliceCatalog, tokenBudget, stacks),
  );
  return interventions;
}

function buildFlakeInterventionsForWf(wf, wfRunsPerMo, ctx) {
  const flakeIdByJob = new Map();
  const out = [];

  for (const job of wf.jobs.values()) {
    if (job.retryCount <= 0 && job.flakyTests.length === 0) continue;
    const obsRate = ctx.totalTraceRuns > 0 && job.retryCount > 0
      ? Math.min(0.45, Math.max(0.02, job.retryCount / ctx.totalTraceRuns))
      : 0.05;
    const flakeMath = calcFlake({ p0: obsRate, p1: Math.min(0.005, obsRate * 0.1) });
    const sprtAsn = flakeMath.sprt_truncated?.asn_h1 ?? flakeMath.zero_failure_gate?.required_runs ?? 30;
    const zeroFailN = flakeMath.zero_failure_gate?.required_runs ?? 59;
    const retryShareRuns = ctx.totalTraceRuns > 0
      ? (job.retryCount / ctx.totalTraceRuns) * wfRunsPerMo
      : 0.05 * wfRunsPerMo;
    const savedMinMo = round2(-billMinutes(job.durationSec, wf.billingModel) * retryShareRuns);
    const savedUsdMo = roundTo(savedMinMo * job.rateUsdPerMin, 4);

    const flakeId = `INT-FLAKE-${slugifyId(wf.file)}-${slugifyId(job.id)}`;
    flakeIdByJob.set(job.id, flakeId);
    const flakyFiles = [...new Set(job.flakyTests.map((t) => t.file).filter((f) => f && f !== 'unknown'))];

    out.push({
      id: flakeId,
      title: `Eliminate retry-masked flake in '${job.name}' (verify via Wald SPRT ASN~${Math.ceil(sprtAsn)} runs)`,
      category: 'stability',
      verdict: 'APPLY',
      priority_score: 74.0,
      depends_on: [],
      target_files: flakyFiles.length > 0 ? flakyFiles.slice(0, 3) : [wf.file],
      target_jobs: [`${wf.file}::${job.id}`],
      rule_tags: ['FLAKE', 'SPRT'],
      estimated_effort_weight: 2.0,
      expected_delta: {
        merge_blocking_wall_sec: 0,
        non_blocking_wall_sec: 0,
        local_job_wall_sec: 0,
        monthly_billed_usd: savedUsdMo,
        monthly_billed_min: savedMinMo,
        findings_resolved: 0,
      },
      provenance: {
        confidence: 'measured',
        canonical_labels: [ctx.traceProvenance, 'Projected-Model'],
        evidence_sources: [
          `job:${job.id}(retries=${job.retryCount},flaky_tests=${job.flakyTests.length},p0=${round2(obsRate * 100)}%)`,
        ],
        assumptions: [
          `Zero-fail N=${zeroFailN} (--fail-fast) or SPRT ASN=${round2(sprtAsn)} before sharding.`,
        ],
      },
      risk_level: 'medium',
      requires_two_step_bridge: false,
      context_slices: selectContextSlices(
        { tags: ['FLAKE', 'SPRT'], stacks: ctx.stacks, tokenBudget: ctx.tokenBudget, maxSlices: 2 },
        { catalog: ctx.sliceCatalog },
      ),
    });
  }
  return { flakeIdByJob, interventions: out };
}

function buildConsolidationInterventionsForWf(wf, baseSched, wfRunsPerMo, ctx, recordMutation) {
  const consolidatedJobIds = new Set();
  const out = [];
  if (wf.billingModel !== 'whole-minute-ceil') return { consolidatedJobIds, interventions: out };

  const shortCandidates = [...wf.jobs.values()].filter((job) => {
    if (job.isAggregatorGate || job.isDeployJob || job.isReusableCall) return false;
    if (job.hasServices || job.matrixFanout > 1 || job.durationSec < 15 || job.durationSec > 95) return false;
    const bm = billWholeMinutes(job.durationSec);
    return bm > 0 && ((bm * 60 - job.durationSec) / (bm * 60)) >= 0.3;
  });

  const groups = new Map();
  for (const job of shortCandidates) {
    const gKey = `${job.runnerOs}|${job.rateUsdPerMin}`;
    const list = groups.get(gKey) ?? [];
    list.push(job);
    groups.set(gKey, list);
  }

  const hasAggGate = [...wf.jobs.values()].some((j) => j.isAggregatorGate);

  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const groupIds = group.map((j) => j.id);
    const sharedSetup = maxOf(group.map((j) => j.setupSec || Math.min(20, j.durationSec * 0.3)), 0);
    const pureWorkSum = group.reduce((acc, j) => {
      const stp = j.setupSec || Math.min(20, j.durationSec * 0.3);
      return acc + Math.max(5, j.durationSec - stp);
    }, 0);
    const mergedDur = round2(sharedSetup + pureWorkSum);
    const mutation = {
      kind: 'consolidate',
      jobIds: groupIds,
      mergedJobId: 'fast-checks',
      mergedDurationSec: mergedDur,
      rateUsd: group[0].rateUsdPerMin,
    };
    const sim = simulateDagDelta(wf, mutation, { runsPerMonth: wfRunsPerMo });
    if (sim.merge_blocking_wall_delta_sec > 0 || sim.billed_min_per_run_delta >= 0) continue;

    for (const id of groupIds) consolidatedJobIds.add(id);
    recordMutation(wf.file, mutation);

    const directlyRequired = ctx.reqList.some((r) => group.some(
      (j) => j.emittedCheckNames.some((c) => c.toLowerCase() === r.toLowerCase()) || j.id === r,
    ));
    const minSlack = minOf(group.map((j) => baseSched.jobs[j.id]?.slackSec ?? 0), 0);
    const prevMinSum = group.reduce((a, j) => a + billWholeMinutes(j.durationSec), 0);
    const bonus = Math.min(20, Math.abs(sim.monthly_billed_usd_delta) * 0.8 + Math.abs(sim.billed_min_per_run_delta) * 3);

    out.push({
      id: `INT-CONSOLIDATE-${slugifyId(wf.file)}-fast-checks`,
      title: `Consolidate ${group.length} short rounded jobs (${groupIds.join(', ')}) in slack shadow into 'fast-checks'`,
      category: 'cost',
      verdict: 'APPLY',
      priority_score: round2(45 + bonus),
      depends_on: [],
      target_files: [wf.file],
      target_jobs: groupIds.map((id) => `${wf.file}::${id}`),
      rule_tags: ['CONSOLIDATE', 'SLACK-SHADOW'],
      estimated_effort_weight: 1.8,
      expected_delta: {
        merge_blocking_wall_sec: sim.merge_blocking_wall_delta_sec,
        non_blocking_wall_sec: sim.non_blocking_wall_delta_sec,
        local_job_wall_sec: round2(mergedDur - group.reduce((a, j) => a + j.durationSec, 0)),
        monthly_billed_usd: sim.monthly_billed_usd_delta,
        monthly_billed_min: sim.monthly_billed_min_delta,
        findings_resolved: 0,
      },
      provenance: {
        confidence: 'measured',
        canonical_labels: [ctx.traceProvenance, 'Projected-Model'],
        evidence_sources: group.map(
          (j) => `trace:${j.id}(p50=${j.durationSec}s,setup=${j.setupSec}s,billed=${billWholeMinutes(j.durationSec)}m)`,
        ),
        assumptions: [
          `Merged ${mergedDur}s (${billWholeMinutes(mergedDur)}m vs ${prevMinSum}m) fits inside `
            + `${minSlack}s DAG slack with 0.0s PR critical-path penalty.`,
        ],
      },
      risk_level: 'low',
      requires_two_step_bridge: directlyRequired || (!ctx.reqList.length && !hasAggGate),
      context_slices: selectContextSlices(
        { tags: ['CONSOLIDATE', 'SLACK-SHADOW'], stacks: ctx.stacks, tokenBudget: ctx.tokenBudget, maxSlices: 2 },
        { catalog: ctx.sliceCatalog },
      ),
    });
  }
  return { consolidatedJobIds, interventions: out };
}

function sweepJobShards(wf, job, setupSec, workSec, upperK, wfRunsPerMo) {
  const hasTasks = job.matchedTasks.length >= 2;
  const candidatesK = [];

  for (let k = 2; k <= upperK; k += 1) {
    const splitRes = hasTasks
      ? calcSplit({
          overheadSec: setupSec,
          tasks: job.matchedTasks,
          shards: k,
          mergedExecSec: workSec,
          billingModel: wf.billingModel,
          rateUsd: job.rateUsdPerMin,
        })
      : calcSplit({
          overheadSec: setupSec,
          parallelSec: workSec,
          shards: k,
          billingModel: wf.billingModel,
          rateUsd: job.rateUsdPerMin,
        });
    const newWall = splitRes.split.wall_clock_sec;
    const shardDurs = splitRes.split.job_durations_sec;
    const sim = simulateDagDelta(
      wf,
      { kind: 'duration', jobId: job.id, newDurationSec: newWall, shardDurationsSec: shardDurs },
      { runsPerMonth: wfRunsPerMo },
    );
    const blkGain = Math.max(0, -sim.merge_blocking_wall_delta_sec);
    const nbGain = Math.max(0, -sim.non_blocking_wall_delta_sec);
    const costInc = Math.max(0, sim.monthly_billed_usd_delta);
    const costSav = Math.max(0, -sim.monthly_billed_usd_delta);
    const utility = blkGain + 0.12 * nbGain - 2.0 * costInc + 1.2 * costSav - 1.5 * k;
    candidatesK.push({ k, splitRes, newWall, shardDurs, sim, blkGain, nbGain, utility });
  }
  return candidatesK;
}

function buildShardInterventionsForWf(wf, baseSched, flakeIdByJob, consolidatedJobIds, wfRunsPerMo, ctx, recordMutation) {
  const interventions = [];
  const rejected = [];

  for (const job of wf.jobs.values()) {
    if (consolidatedJobIds.has(job.id) || job.isAggregatorGate || job.isDeployJob || job.isReusableCall) continue;
    if (job.matrixFanout > 1 || job.durationSec < 90) continue;

    const jobSched = baseSched.jobs[job.id];
    const setupSec = job.setupSec > 0 ? job.setupSec : round2(Math.min(35, job.durationSec * 0.15));
    const workSec = Math.max(10, round2(job.durationSec - setupSec));
    const hasTasks = job.matchedTasks.length >= 2;
    const upperK = Math.min(
      ctx.maxShards,
      hasTasks ? job.matchedTasks.length : Math.min(6, Math.max(2, Math.floor(workSec / 45))),
    );
    if (upperK < 2) continue;

    const candidatesK = sweepJobShards(wf, job, setupSec, workSec, upperK, wfRunsPerMo);
    const maxNaive = candidatesK[candidatesK.length - 1];
    const best = candidatesK.slice().sort((a, b) => b.utility - a.utility || a.k - b.k)[0];

    if (jobSched?.isMergeBlocking && best.blkGain <= 1e-6) {
      const trap = candidatesK.find((c) => c.k === Math.min(4, upperK)) ?? maxNaive;
      const slackVal = jobSched.slackSec ?? 0;
      const baseBilled = trap.splitRes.merged.billed_min;
      const splitBilled = trap.splitRes.split.billed_min;
      const localDelta = round2(trap.newWall - job.durationSec);
      const runUsd = roundTo(Math.max(0, trap.sim.usd_per_run_delta), 4);
      const moUsd = round2(Math.max(0, trap.sim.monthly_billed_usd_delta));
      rejected.push({
        candidate_id: `REJ-SHARD-${slugifyId(wf.file)}-${slugifyId(job.id)}`,
        verdict: 'SKIP_NEGATIVE_ROI',
        reason_code: 'HIGH_SLACK_SHARDING_TRAP',
        target_job: `${wf.file}::${job.id}`,
        slack_sec: slackVal,
        proposed_shards: trap.k,
        naive_local_wall_delta_sec: localDelta,
        causal_merge_blocking_wall_delta_sec: 0,
        billed_min_per_run_before: baseBilled,
        billed_min_per_run_after: splitBilled,
        usd_per_run_delta: trap.sim.usd_per_run_delta,
        monthly_billed_usd_delta: trap.sim.monthly_billed_usd_delta,
        rejection_reason:
          `${slackVal}s DAG slack absorbs 100% of local ${localDelta}s speedup (0.0s merge-blocking `
          + `PR critical-path gain) while ${trap.k}x ${setupSec}s setup increases billed minutes from `
          + `${baseBilled} to ${splitBilled} min/run (+$${runUsd}/run, +$${moUsd}/mo).`,
      });
      continue;
    }

    if (!jobSched?.isMergeBlocking && best.sim.monthly_billed_usd_delta > 0) {
      rejected.push({
        candidate_id: `REJ-SHARD-${slugifyId(wf.file)}-${slugifyId(job.id)}`,
        verdict: 'SKIP_NEGATIVE_ROI',
        reason_code: 'OFF_SPINE_NON_BLOCKING_COST_INCREASE',
        target_job: `${wf.file}::${job.id}`,
        slack_sec: null,
        proposed_shards: best.k,
        naive_local_wall_delta_sec: round2(best.newWall - job.durationSec),
        causal_merge_blocking_wall_delta_sec: 0,
        billed_min_per_run_before: best.splitRes.merged.billed_min,
        billed_min_per_run_after: best.splitRes.split.billed_min,
        usd_per_run_delta: best.sim.usd_per_run_delta,
        monthly_billed_usd_delta: best.sim.monthly_billed_usd_delta,
        rejection_reason:
          `Off-spine job '${job.id}' yields 0.0s merge-blocking PR wall gain while ${best.k} shards `
          + `add +$${round2(best.sim.monthly_billed_usd_delta)}/mo.`,
      });
      continue;
    }

    if (best.blkGain < 15 && best.nbGain < 45) continue;

    const kStar = best.k;
    const sigma = jobSched?.soloCeilingSec ?? best.blkGain;
    const flakeDep = flakeIdByJob.get(job.id);
    recordMutation(wf.file, {
      kind: 'duration',
      jobId: job.id,
      newDurationSec: best.newWall,
      shardDurationsSec: best.shardDurs,
    });

    const isPw = /playwright|e2e/i.test(`${job.id} ${job.runText}`);
    const ruleTags = isPw ? ['SHARD-PLAYWRIGHT-JS', 'MERGE-QUEUE'] : ['SHARD', 'MERGE-QUEUE'];
    const extraGain = round2(maxNaive.blkGain - best.blkGain);
    const overKNote = upperK > kStar
      ? `; higher k=${upperK} yields ${extraGain}s extra PR gain beyond sigma=${sigma}s bottleneck shift`
      : '';
    const slackTag = jobSched?.slackSec ?? 'off-spine';

    interventions.push({
      id: `INT-SHARD-${slugifyId(wf.file)}-${slugifyId(job.id)}`,
      title: `Shard '${job.name}' into k*=${kStar} LPT-balanced parallel matrix jobs (${job.durationSec}s -> ${best.newWall}s)`,
      category: 'latency',
      verdict: flakeDep ? 'BLOCKED_BY_FLAKE' : 'APPLY',
      ...(flakeDep ? { gate_status: 'BLOCKED_BY_FLAKE' } : {}),
      priority_score: round2(50 + Math.min(23, best.blkGain * 0.16 - Math.max(0, best.sim.monthly_billed_usd_delta) * 0.2)),
      depends_on: flakeDep ? [flakeDep] : [],
      optimal_shards: kStar,
      solo_ceiling_sec: sigma,
      target_files: [wf.file],
      target_jobs: [`${wf.file}::${job.id}`],
      rule_tags: ruleTags,
      estimated_effort_weight: 2.2,
      expected_delta: {
        merge_blocking_wall_sec: best.sim.merge_blocking_wall_delta_sec,
        non_blocking_wall_sec: best.sim.non_blocking_wall_delta_sec,
        local_job_wall_sec: round2(best.newWall - job.durationSec),
        monthly_billed_usd: best.sim.monthly_billed_usd_delta,
        monthly_billed_min: best.sim.monthly_billed_min_delta,
        findings_resolved: 0,
      },
      provenance: {
        confidence: hasTasks ? 'measured' : 'modeled',
        canonical_labels: [ctx.traceProvenance, 'Projected-Model'],
        evidence_sources: [
          `trace:${job.id}(p50=${job.durationSec}s,setup=${setupSec}s,`
            + `slack=${slackTag}s,sigma=${sigma}s,rate=$${job.rateUsdPerMin}/m)`,
          ...(hasTasks ? [`tests:${job.matchedTasks.length}_items(amdahl=${best.splitRes.amdahl_ceiling_sec}s)`] : []),
        ],
        assumptions: [`k*=${kStar} saturates critical-path ceiling sigma=${sigma}s${overKNote}.`],
      },
      risk_level: 'medium',
      requires_two_step_bridge: false,
      context_slices: selectContextSlices(
        { tags: ruleTags, stacks: ctx.stacks, tokenBudget: ctx.tokenBudget, maxSlices: 2 },
        { catalog: ctx.sliceCatalog },
      ),
    });
  }
  return { interventions, rejected };
}

function buildRunnerAndCacheInterventionsForWf(wf, consolidatedJobIds, wfRunsPerMo, ctx, recordMutation) {
  const out = [];
  const macKeywordRe = /\b(?:xcode|xcodebuild|xcrun|simctl|pod\s+install|swift\s+test|fastlane|macos|ios)\b/i;

  for (const job of wf.jobs.values()) {
    if (consolidatedJobIds.has(job.id) || job.durationSec <= 0) continue;

    if (wf.platform === 'gha' && job.runnerOs === 'macos' && !macKeywordRe.test(`${job.id} ${job.name} ${job.runText}`)) {
      const runCalc = calcRunner({
        currentSec: job.durationSec,
        currentRate: job.rateUsdPerMin,
        targetSec: job.durationSec,
        targetPreset: 'ubuntu-24.04',
        runsPerMonth: wfRunsPerMo,
        billingModel: wf.billingModel,
      });
      if (runCalc.cost_delta_monthly_usd < -2) {
        const tgtRate = runCalc.target.rate_usd_per_min;
        recordMutation(wf.file, { kind: 'duration', jobId: job.id, newDurationSec: job.durationSec, newRateUsd: tgtRate });
        out.push({
          id: `INT-RUNNER-${slugifyId(wf.file)}-${slugifyId(job.id)}`,
          title: `Move portable job '${job.name}' from macOS ($${job.rateUsdPerMin}/m) to ubuntu-24.04 ($${tgtRate}/m)`,
          category: 'cost',
          verdict: 'APPLY',
          priority_score: round2(48 + Math.min(20, Math.abs(runCalc.cost_delta_monthly_usd) * 0.25)),
          depends_on: [],
          target_files: [wf.file],
          target_jobs: [`${wf.file}::${job.id}`],
          rule_tags: ['RUNNER-RIGHTSIZE', 'MACOS'],
          estimated_effort_weight: 1.2,
          expected_delta: {
            merge_blocking_wall_sec: 0,
            non_blocking_wall_sec: 0,
            local_job_wall_sec: 0,
            monthly_billed_usd: runCalc.cost_delta_monthly_usd,
            monthly_billed_min: 0,
            findings_resolved: 0,
          },
          provenance: {
            confidence: 'measured',
            canonical_labels: [ctx.traceProvenance, 'Projected-Model'],
            evidence_sources: [`runner:${job.id}(rate=$${job.rateUsdPerMin}/m->$${tgtRate}/m)`],
            assumptions: ['Job executes portable non-Xcode commands eligible for Linux x64 runner.'],
          },
          risk_level: 'low',
          requires_two_step_bridge: false,
          context_slices: selectContextSlices(
            { tags: ['RUNNER-RIGHTSIZE', 'MACOS'], stacks: ctx.stacks, tokenBudget: ctx.tokenBudget, maxSlices: 2 },
            { catalog: ctx.sliceCatalog },
          ),
        });
      }
    } else if (
      wf.platform === 'gha'
      && job.isAggregatorGate
      && !job.usesSlim
      && !job.hasServices
      && !job.usesDocker
      && job.durationSec <= 120
      && job.rateUsdPerMin > 0.002
    ) {
      const runCalc = calcRunner({
        currentSec: job.durationSec,
        currentRate: job.rateUsdPerMin,
        targetSec: job.durationSec,
        targetPreset: 'ubuntu-slim',
        runsPerMonth: wfRunsPerMo,
        billingModel: wf.billingModel,
      });
      if (runCalc.cost_delta_monthly_usd < -0.4) {
        recordMutation(wf.file, { kind: 'duration', jobId: job.id, newDurationSec: job.durationSec, newRateUsd: 0.002 });
        out.push({
          id: `INT-RUNNER-${slugifyId(wf.file)}-${slugifyId(job.id)}`,
          title: `Run aggregator gate '${job.name}' on containerless ubuntu-slim ($0.002/m vs $${job.rateUsdPerMin}/m)`,
          category: 'cost',
          verdict: 'APPLY',
          priority_score: 44.5,
          depends_on: [],
          target_files: [wf.file],
          target_jobs: [`${wf.file}::${job.id}`],
          rule_tags: ['RUNNER-RIGHTSIZE', 'CI-GATE'],
          estimated_effort_weight: 1.0,
          expected_delta: {
            merge_blocking_wall_sec: 0,
            non_blocking_wall_sec: 0,
            local_job_wall_sec: 0,
            monthly_billed_usd: runCalc.cost_delta_monthly_usd,
            monthly_billed_min: 0,
            findings_resolved: 0,
          },
          provenance: {
            confidence: 'measured',
            canonical_labels: [ctx.traceProvenance, 'Projected-Model'],
            evidence_sources: [`runner:${job.id}(p50=${job.durationSec}s,ubuntu-slim=$0.002/m)`],
            assumptions: ['Gate job is <= 15m and requires neither Docker daemon nor services:.'],
          },
          risk_level: 'low',
          requires_two_step_bridge: false,
          context_slices: selectContextSlices(
            { tags: ['RUNNER-RIGHTSIZE', 'CI-GATE'], stacks: ctx.stacks, tokenBudget: ctx.tokenBudget, maxSlices: 2 },
            { catalog: ctx.sliceCatalog },
          ),
        });
      }
    }

    if (job.setupSec >= 45 && job.durationSec >= 80 && job.setupSec / job.durationSec >= 0.45) {
      const cacheCalc = calcCache({ sizeMb: 180, coldSec: job.setupSec, missRate: 0.2 });
      if (cacheCalc.recommendation === 'CACHE' && cacheCalc.delta_sec <= -15) {
        const newDur = Math.max(10, round2(job.durationSec + cacheCalc.delta_sec));
        const sim = simulateDagDelta(
          wf,
          { kind: 'duration', jobId: job.id, newDurationSec: newDur },
          { runsPerMonth: wfRunsPerMo },
        );
        if (sim.merge_blocking_wall_delta_sec < -5 || sim.monthly_billed_usd_delta < -1) {
          recordMutation(wf.file, { kind: 'duration', jobId: job.id, newDurationSec: newDur });
          out.push({
            id: `INT-CACHE-${slugifyId(wf.file)}-${slugifyId(job.id)}`,
            title: `Add lockfile-keyed dependency cache to '${job.name}' (setup ${job.setupSec}s -> ${cacheCalc.expected_sec}s)`,
            category: 'latency',
            verdict: 'APPLY',
            priority_score: round2(47 + Math.min(15, Math.abs(sim.merge_blocking_wall_delta_sec) * 0.12)),
            depends_on: [],
            target_files: [wf.file],
            target_jobs: [`${wf.file}::${job.id}`],
            rule_tags: ['CACHE'],
            estimated_effort_weight: 1.3,
            expected_delta: {
              merge_blocking_wall_sec: sim.merge_blocking_wall_delta_sec,
              non_blocking_wall_sec: sim.non_blocking_wall_delta_sec,
              local_job_wall_sec: cacheCalc.delta_sec,
              monthly_billed_usd: sim.monthly_billed_usd_delta,
              monthly_billed_min: sim.monthly_billed_min_delta,
              findings_resolved: 0,
            },
            provenance: {
              confidence: 'modeled',
              canonical_labels: [ctx.traceProvenance, 'Projected-Model'],
              evidence_sources: [`setup:${job.id}(cold=${job.setupSec}s,breakeven_miss=${cacheCalc.breakeven_miss_rate})`],
              assumptions: ['Assumes ~180 MB lockfile cache at 20% miss rate.'],
            },
            risk_level: 'low',
            requires_two_step_bridge: false,
            context_slices: selectContextSlices(
              { tags: ['CACHE'], stacks: ctx.stacks, tokenBudget: ctx.tokenBudget, maxSlices: 2 },
              { catalog: ctx.sliceCatalog },
            ),
          });
        }
      }
    }
  }
  return out;
}

function buildCausalPerformanceInterventions(models, opts) {
  const ctx = {
    ...opts,
    reqList: parseCsvList(opts.requiredChecks),
  };
  const interventions = [];
  const rejectedCandidates = [];
  const portfolioMutationsByWf = new Map();
  const cronRunsPerMonth = Math.max(4, Math.min(30, Math.round(opts.runsPerMonth * 0.075)));

  const recordMutation = (wfFile, mut) => {
    const arr = portfolioMutationsByWf.get(wfFile) ?? [];
    arr.push(mut);
    portfolioMutationsByWf.set(wfFile, arr);
  };

  for (const wf of models) {
    if (wf.isDeployWorkflow) continue;
    const hasMeasured = [...wf.jobs.values()].some((j) => j.durationSource !== 'static' && j.durationSec > 0);
    if (!hasMeasured) continue;

    const wfRunsPerMo = wf.isScheduleOnly ? cronRunsPerMonth : opts.runsPerMonth;
    const baseSched = evaluateDagSchedule(buildNodesFromWfModel(wf), wf.blockingJobIds);

    const flk = buildFlakeInterventionsForWf(wf, wfRunsPerMo, ctx);
    interventions.push(...flk.interventions);

    const cons = buildConsolidationInterventionsForWf(wf, baseSched, wfRunsPerMo, ctx, recordMutation);
    interventions.push(...cons.interventions);

    const shd = buildShardInterventionsForWf(
      wf,
      baseSched,
      flk.flakeIdByJob,
      cons.consolidatedJobIds,
      wfRunsPerMo,
      ctx,
      recordMutation,
    );
    interventions.push(...shd.interventions);
    rejectedCandidates.push(...shd.rejected);

    interventions.push(
      ...buildRunnerAndCacheInterventionsForWf(wf, cons.consolidatedJobIds, wfRunsPerMo, ctx, recordMutation),
    );
  }

  return { interventions, rejectedCandidates, portfolioMutationsByWf };
}

function loadCustomRates(ratesOpt) {
  if (!ratesOpt) return null;
  if (typeof ratesOpt === 'object') return normalizeRates(ratesOpt, { strict: true });
  const raw = readBoundedText(String(ratesOpt), 512 * 1024);
  return normalizeRates(JSON.parse(raw), { strict: true });
}

function loadTraceInput(opts, customRates, requiredChecks) {
  if (opts.trace && typeof opts.trace === 'object') {
    if (Array.isArray(opts.trace.job_telemetry) || Array.isArray(opts.trace.slow_jobs)) {
      return { profileRes: opts.trace, rawTrace: null, provenance: opts.trace.provenance || 'Replayed-Trace-Fixture' };
    }
    const profileRes = profileTrace(opts.trace, {
      provenance: 'Replayed-Trace-Fixture',
      customRates: customRates ?? {},
      requiredChecks,
    });
    return { profileRes, rawTrace: opts.trace, provenance: 'Replayed-Trace-Fixture' };
  }

  if (typeof opts.trace === 'string' && opts.trace.trim()) {
    const rawTrace = JSON.parse(readBoundedText(opts.trace.trim(), 50 * 1024 * 1024));
    const profileRes = profileTrace(rawTrace, {
      provenance: 'Replayed-Trace-Fixture',
      customRates: customRates ?? {},
      requiredChecks,
    });
    return { profileRes, rawTrace, provenance: 'Replayed-Trace-Fixture' };
  }

  const liveSlug = typeof opts.liveRepo === 'string' && opts.liveRepo.trim() ? opts.liveRepo.trim() : null;
  if (liveSlug) {
    const isGitLab = opts.platform === 'gitlab';
    const rawTrace = isGitLab
      ? fetchLiveGitLab({ repo: liveSlug, limit: opts.limit ?? 20, maxRequests: 60 })
      : fetchLiveGha({ repo: liveSlug, workflow: opts.workflow ?? null, limit: opts.limit ?? 20, maxRequests: 60 });
    const profileRes = profileTrace(rawTrace, {
      platform: isGitLab ? 'gitlab' : 'gha',
      provenance: 'Measured-CI-Live',
      customRates: customRates ?? {},
      requiredChecks,
    });
    return { profileRes, rawTrace, provenance: 'Measured-CI-Live' };
  }

  return { profileRes: null, rawTrace: null, provenance: 'Static-Lint' };
}

function enrichRepoStateWithTelemetry(auditRes, inventory, profileRes, testRes) {
  const repoState = structuredClone(auditRes.repo_state ?? {
    axes: { codebase: 'C1', tests: 'T0', ci: 'P0', observability: 'O0' },
    flags: [],
    ci_providers: inventory.ciProviders ?? [],
    packages: inventory.packages ?? [],
  });
  if (testRes && profileRes) {
    repoState.axes.observability = 'O3';
  } else if ((profileRes || testRes) && (repoState.axes.observability === 'O0' || repoState.axes.observability === 'O1')) {
    repoState.axes.observability = 'O2';
  }
  const hasHighFlake = (profileRes?.retry_flake?.retry_rate ?? 0) >= 0.02
    || (testRes?.summary?.flake_rate_pct ?? 0) >= 2;
  if (hasHighFlake && !repoState.flags.includes('flaky')) {
    repoState.flags = repoState.flags.filter((f) => f !== 'flaky:suspected');
    repoState.flags.push('flaky');
  }
  return repoState;
}

function getWfMonthlyMultiplier(wf, runsPerMonth, cronRunsPerMonth) {
  if (wf.isDeployWorkflow) return Math.min(20, Math.round(runsPerMonth * 0.05));
  if (wf.isScheduleOnly) return cronRunsPerMonth;
  return runsPerMonth;
}

function summarizeBaselineWorkflows(wfModels, runsPerMonth) {
  const cronRunsPerMonth = Math.max(4, Math.min(30, Math.round(runsPerMonth * 0.075)));
  let baseMergeBlockingSec = 0;
  let baseNonBlockingSec = 0;
  let baseMonthlyMin = 0;
  let baseMonthlyUsd = 0;
  const allCriticalJobs = [];
  const workflowSummaries = [];

  for (const wf of wfModels) {
    const nodes = buildNodesFromWfModel(wf);
    const sched = evaluateDagSchedule(nodes, wf.blockingJobIds);
    const bill = computeNodesBilling(nodes, wf.billingModel);
    const wfMult = getWfMonthlyMultiplier(wf, runsPerMonth, cronRunsPerMonth);

    if (sched.mergeBlockingWallSec > baseMergeBlockingSec) baseMergeBlockingSec = sched.mergeBlockingWallSec;
    if (sched.nonBlockingWallSec > baseNonBlockingSec) baseNonBlockingSec = sched.nonBlockingWallSec;
    baseMonthlyMin += bill.billedMin * wfMult;
    baseMonthlyUsd += bill.usd * wfMult;
    for (const cj of sched.criticalPathJobs) allCriticalJobs.push(`${wf.file}::${cj}`);

    workflowSummaries.push({
      file: wf.file,
      name: wf.name,
      platform: wf.platform,
      billing_model: wf.billingModel,
      triggers: wf.triggers,
      is_deploy_workflow: wf.isDeployWorkflow,
      merge_blocking_wall_sec: sched.mergeBlockingWallSec,
      non_blocking_wall_sec: sched.nonBlockingWallSec,
      billed_min_per_run: bill.billedMin,
      est_usd_per_run: bill.usd,
      critical_path_jobs: sched.criticalPathJobs,
      jobs: [...wf.jobs.values()].map((j) => {
        const legs = j.shardDurationsSec?.length ? j.shardDurationsSec : new Array(j.matrixFanout).fill(j.durationSec);
        const billedMin = round2(legs.reduce((acc, d) => acc + billMinutes(d, wf.billingModel), 0));
        return {
          id: j.id,
          name: j.name,
          line: j.line,
          needs: j.needsIds,
          runs_on: j.traceRunnerLabel ? [j.traceRunnerLabel] : j.runsOn,
          rate_usd_per_min: j.rateUsdPerMin,
          matrix_fanout: j.matrixFanout,
          duration_sec: round2(j.durationSec),
          setup_sec: round2(j.setupSec),
          duration_source: j.durationSource,
          billed_min: billedMin,
          slack_sec: sched.jobs[j.id]?.slackSec ?? null,
          solo_ceiling_sec: sched.jobs[j.id]?.soloCeilingSec ?? 0,
          on_critical_path: Boolean(sched.jobs[j.id]?.onCriticalPath),
          is_merge_blocking: Boolean(sched.jobs[j.id]?.isMergeBlocking),
          retry_count: j.retryCount,
        };
      }),
    });
  }

  return {
    baseMergeBlockingSec: round2(baseMergeBlockingSec),
    baseNonBlockingSec: round2(baseNonBlockingSec),
    baseMonthlyMin: round2(baseMonthlyMin),
    baseMonthlyUsd: roundTo(baseMonthlyUsd, 4),
    allCriticalJobs,
    workflowSummaries,
  };
}

function computePortfolioProjection(wfModels, perf, interventions, baseMergeBlockingSec, runsPerMonth) {
  const cronRunsPerMonth = Math.max(4, Math.min(30, Math.round(runsPerMonth * 0.075)));
  let projMergeBlockingSec = 0;
  let portfolioMinDelta = 0;
  let portfolioUsdDelta = 0;

  for (const wf of wfModels) {
    const wfMult = getWfMonthlyMultiplier(wf, runsPerMonth, cronRunsPerMonth);
    const muts = perf.portfolioMutationsByWf.get(wf.file) ?? [];
    const jointSim = simulateDagDelta(wf, muts, { runsPerMonth: wfMult });
    if (jointSim.after.mergeBlockingWallSec > projMergeBlockingSec) {
      projMergeBlockingSec = jointSim.after.mergeBlockingWallSec;
    }
    portfolioMinDelta += jointSim.monthly_billed_min_delta;
    portfolioUsdDelta += jointSim.monthly_billed_usd_delta;
  }

  for (const item of perf.interventions) {
    if (item.category === 'stability') {
      portfolioMinDelta += item.expected_delta.monthly_billed_min;
      portfolioUsdDelta += item.expected_delta.monthly_billed_usd;
    }
  }

  const naiveLocalSum = round2(
    interventions.reduce((acc, i) => acc + Math.min(0, i.expected_delta.local_job_wall_sec || 0), 0),
  );
  const causalWallDelta = round2(projMergeBlockingSec - baseMergeBlockingSec);
  return {
    baseline_merge_blocking_wall_sec: baseMergeBlockingSec,
    projected_merge_blocking_wall_sec: round2(projMergeBlockingSec),
    merge_blocking_wall_delta_sec: causalWallDelta,
    naive_sum_of_local_deltas_sec: naiveLocalSum,
    overstatement_prevented_sec: round2(Math.max(0, Math.abs(naiveLocalSum) - Math.abs(causalWallDelta))),
    monthly_billed_min_delta: round2(portfolioMinDelta),
    monthly_billed_usd_delta: roundTo(portfolioUsdDelta, 4),
    total_findings_resolved: interventions.reduce((acc, i) => acc + (i.expected_delta.findings_resolved || 0), 0),
  };
}

function runUnifiedSynthesis(command, opts = {}) {
  const t0 = process.hrtime.bigint();
  const absRoot = path.resolve(opts.root ?? '.');
  let st = null;
  try {
    st = statSync(absRoot);
  } catch {
    st = null;
  }
  if (!st?.isDirectory()) {
    throw new Error(`Root directory does not exist: ${opts.root ?? '.'}`);
  }

  const runsPerMonth = Number.isFinite(opts.runsPerMonth) && opts.runsPerMonth >= 0 ? opts.runsPerMonth : 200;
  const maxShards = Number.isInteger(opts.maxShards) && opts.maxShards >= 2 ? Math.min(32, opts.maxShards) : 8;
  const tokenBudget = Number.isFinite(opts.tokenBudget) && opts.tokenBudget > 0 ? Math.floor(opts.tokenBudget) : 600;
  const customRates = loadCustomRates(opts.rates);

  const inventory = scanWorkspaceInventory(absRoot, { includeTools: Boolean(opts.useNative) });
  const repoGraph = buildRepoCiGraph(absRoot, { files: inventory.files });
  const auditRes = auditRepo(absRoot, {
    mode: 'all',
    useNative: Boolean(opts.useNative),
    online: Boolean(opts.online),
    graph: repoGraph,
    inventory,
  });

  const wfModels = extractWorkflowModels(repoGraph, customRates);
  const reqWarnings = assignBlockingJobs(wfModels, opts.requiredChecks);
  const { profileRes, rawTrace, provenance: traceProv } = loadTraceInput(opts, customRates, opts.requiredChecks);
  if (profileRes) bindTraceToWorkflows(wfModels, profileRes, rawTrace);

  let testRes = null;
  if (opts.tests) {
    if (typeof opts.tests === 'object' && !Array.isArray(opts.tests) && opts.tests.summary) {
      testRes = opts.tests;
    } else {
      const reportFiles = resolveTestReportFiles(absRoot, opts.tests);
      if (!reportFiles.length) throw new Error(`No test report files matched --tests: ${opts.tests}`);
      const rawReports = reportFiles.map((fp) => readBoundedText(fp, 50 * 1024 * 1024));
      testRes = analyzeTestReports(rawReports, {
        groupBy: 'file',
        top: 2500,
        provenance: profileRes ? traceProv : 'Measured-Local',
      });
    }
    bindTestsToWorkflows(wfModels, testRes, auditRes.repo_state?.packages ?? inventory.packages);
  }

  const repoState = enrichRepoStateWithTelemetry(auditRes, inventory, profileRes, testRes);
  const baseSummary = summarizeBaselineWorkflows(wfModels, runsPerMonth);

  const hasWholeMin = wfModels.some((w) => w.billingModel === 'whole-minute-ceil');
  const billingModel = wfModels.length === 1
    ? wfModels[0].billingModel
    : (hasWholeMin ? 'whole-minute-ceil' : (profileRes?.billing_model ?? 'whole-minute-ceil'));
  const hasHighSec = (auditRes.summary?.critical ?? 0) + (auditRes.summary?.high ?? 0) > 0;
  const fallbackBn = hasHighSec ? 'security' : (baseSummary.baseMergeBlockingSec > 0 ? 'exec' : 'none');
  const primaryBottleneck = profileRes?.primary_bottleneck ?? fallbackBn;

  const activeProvenances = ['Static-Lint'];
  if (profileRes) activeProvenances.push(traceProv);
  if (testRes && !activeProvenances.includes(testRes.provenance)) activeProvenances.push(testRes.provenance);
  if (command === 'plan' && (profileRes || testRes)) activeProvenances.push('Projected-Model');

  const baselineSpine = {
    merge_blocking_wall_sec: baseSummary.baseMergeBlockingSec,
    non_blocking_wall_sec: baseSummary.baseNonBlockingSec,
    critical_path_jobs: baseSummary.allCriticalJobs,
    monthly_billed_min: baseSummary.baseMonthlyMin,
    monthly_billed_usd: baseSummary.baseMonthlyUsd,
    primary_bottleneck: primaryBottleneck,
  };
  const warnings = [...reqWarnings, ...(profileRes?.warnings ?? []), ...(testRes?.warnings ?? [])];

  if (command === 'diagnose') {
    return {
      schema_version: 2,
      command: 'diagnose',
      elapsed_ms: round2(Number(process.hrtime.bigint() - t0) / 1e6),
      provenance: activeProvenances,
      billing_model: billingModel,
      root: toPosix(absRoot),
      repo_state: repoState,
      baseline_spine: baselineSpine,
      workflows: baseSummary.workflowSummaries,
      findings_summary: auditRes.summary,
      findings: auditRes.findings,
      ...(testRes ? { test_summary: testRes.summary } : {}),
      warnings,
    };
  }

  const sliceCatalog = loadReferenceSliceCatalog();
  const stacks = inventory.stacks ?? [];
  const staticInts = buildStaticInterventions(auditRes, wfModels, sliceCatalog, tokenBudget, stacks);
  const perf = buildCausalPerformanceInterventions(wfModels, {
    runsPerMonth,
    maxShards,
    totalTraceRuns: profileRes?.total_runs ?? 0,
    traceProvenance: profileRes ? traceProv : 'Measured-Local',
    sliceCatalog,
    tokenBudget,
    stacks,
    requiredChecks: opts.requiredChecks,
  });

  const interventions = [...staticInts, ...perf.interventions].sort(
    (a, b) => b.priority_score - a.priority_score || a.id.localeCompare(b.id),
  );
  const portfolioProj = computePortfolioProjection(
    wfModels,
    perf,
    interventions,
    baseSummary.baseMergeBlockingSec,
    runsPerMonth,
  );

  return {
    schema_version: 2,
    command: 'plan',
    elapsed_ms: round2(Number(process.hrtime.bigint() - t0) / 1e6),
    provenance: activeProvenances,
    billing_model: billingModel,
    pr_runs_per_month: runsPerMonth,
    root: toPosix(absRoot),
    repo_state: repoState,
    findings_summary: auditRes.summary,
    baseline_spine: baselineSpine,
    workflows: baseSummary.workflowSummaries,
    interventions,
    rejected_candidates: perf.rejectedCandidates,
    portfolio_projection: portfolioProj,
    warnings,
    _audit_findings: auditRes.findings,
  };
}

function normalizeRepoCallOpts(rootOrOpts, maybeOpts) {
  if (typeof rootOrOpts === 'string') return { ...(maybeOpts ?? {}), root: rootOrOpts };
  return rootOrOpts && typeof rootOrOpts === 'object' ? rootOrOpts : {};
}

export function diagnoseRepo(rootOrOpts = {}, maybeOpts = {}) {
  return runUnifiedSynthesis('diagnose', normalizeRepoCallOpts(rootOrOpts, maybeOpts));
}

export function planRepo(rootOrOpts = {}, maybeOpts = {}) {
  const res = runUnifiedSynthesis('plan', normalizeRepoCallOpts(rootOrOpts, maybeOpts));
  const { _audit_findings: _hidden, ...clean } = res;
  return clean;
}

function compactRepoState(rs) {
  return {
    axes: rs?.axes,
    flags: rs?.flags,
    packages: (rs?.packages ?? []).map((p) => ({
      name: p.name,
      path: p.path,
      tests: p.tests,
      in_ci: p.in_ci,
      depends_on: p.depends_on,
      depended_by: p.depended_by,
    })),
  };
}

function compactDelta(d) {
  if (!d) return {};
  const out = {};
  if (d.merge_blocking_wall_sec) out.merge_blocking_wall_sec = d.merge_blocking_wall_sec;
  if (d.non_blocking_wall_sec) out.non_blocking_wall_sec = d.non_blocking_wall_sec;
  if (d.local_job_wall_sec) out.local_job_wall_sec = d.local_job_wall_sec;
  if (d.monthly_billed_usd) out.monthly_billed_usd = d.monthly_billed_usd;
  if (d.monthly_billed_min) out.monthly_billed_min = d.monthly_billed_min;
  if (d.findings_resolved) out.findings_resolved = d.findings_resolved;
  return out;
}

function compactWorkflows(workflows) {
  return (workflows ?? []).map((wf) => ({
    file: wf.file,
    spine_sec: wf.merge_blocking_wall_sec,
    ...(wf.non_blocking_wall_sec > 0 ? { non_blocking_sec: wf.non_blocking_wall_sec } : {}),
    billed_min: wf.billed_min_per_run,
    usd: wf.est_usd_per_run,
    crit_jobs: wf.critical_path_jobs,
    jobs: (wf.jobs ?? []).map((j) => ({
      id: j.id,
      ...(j.needs?.length ? { needs: j.needs } : {}),
      runs_on: j.runs_on[0] ?? 'ubuntu-24.04',
      rate: j.rate_usd_per_min,
      ...(j.matrix_fanout > 1 ? { fanout: j.matrix_fanout } : {}),
      dur_s: j.duration_sec,
      ...(j.setup_sec > 0 ? { setup_s: j.setup_sec } : {}),
      min: j.billed_min,
      ...(j.slack_sec !== null ? { slack_s: j.slack_sec } : {}),
      ...(j.solo_ceiling_sec > 0 ? { sigma_s: j.solo_ceiling_sec } : {}),
      ...(j.on_critical_path ? { crit: true } : {}),
      ...(j.retry_count > 0 ? { retries: j.retry_count } : {}),
    })),
  }));
}

function buildCompactInterventionsAndSlices(interventions) {
  const sliceLookup = {};
  const list = (interventions ?? []).map((i) => {
    const sliceIds = [];
    for (const s of i.context_slices ?? []) {
      sliceIds.push(s.slice_id);
      if (!sliceLookup[s.slice_id]) {
        sliceLookup[s.slice_id] = `${s.file}:L${s.start_line}-L${s.end_line}(${s.est_tokens}t)`;
      }
    }
    return {
      id: i.id,
      cat: i.category,
      verdict: i.verdict,
      score: i.priority_score,
      ...(i.depends_on?.length ? { depends_on: i.depends_on } : {}),
      ...(i.optimal_shards ? { k_star: i.optimal_shards, sigma_s: i.solo_ceiling_sec } : {}),
      files: i.target_files,
      ...(i.target_jobs?.length ? { jobs: i.target_jobs } : {}),
      tags: i.rule_tags,
      delta: compactDelta(i.expected_delta),
      prov: i.provenance?.canonical_labels,
      ev: (i.provenance?.evidence_sources ?? []).slice(0, 2),
      ...(i.requires_two_step_bridge ? { bridge: true } : {}),
      slices: sliceIds,
    };
  });
  return { list, sliceLookup };
}

function compactRejected(rejected) {
  return (rejected ?? []).map((r) => ({
    id: r.candidate_id,
    verdict: r.verdict,
    code: r.reason_code,
    job: r.target_job,
    slack_s: r.slack_sec,
    k: r.proposed_shards,
    local_delta_s: r.naive_local_wall_delta_sec,
    spine_delta_s: r.causal_merge_blocking_wall_delta_sec,
    usd_mo_delta: r.monthly_billed_usd_delta,
    reason: r.rejection_reason,
  }));
}

export function formatPlanCompact(res) {
  if (res.command === 'diagnose') {
    return `${JSON.stringify({
      schema_version: res.schema_version,
      command: 'diagnose',
      elapsed_ms: res.elapsed_ms,
      provenance: res.provenance,
      billing_model: res.billing_model,
      repo_state: compactRepoState(res.repo_state),
      baseline_spine: res.baseline_spine,
      workflows: compactWorkflows(res.workflows),
      findings_summary: res.findings_summary,
      findings: res.findings,
      ...(res.warnings?.length ? { warnings: res.warnings } : {}),
    })}\n`;
  }

  const { list: compactInts, sliceLookup } = buildCompactInterventionsAndSlices(res.interventions);
  return `${JSON.stringify({
    schema_version: res.schema_version,
    command: 'plan',
    elapsed_ms: res.elapsed_ms,
    provenance: res.provenance,
    billing_model: res.billing_model,
    pr_runs_per_month: res.pr_runs_per_month,
    repo_state: compactRepoState(res.repo_state),
    findings_summary: res.findings_summary,
    baseline_spine: res.baseline_spine,
    workflows: compactWorkflows(res.workflows),
    slices_index: sliceLookup,
    interventions: compactInts,
    rejected_candidates: compactRejected(res.rejected_candidates),
    portfolio_projection: res.portfolio_projection,
    ...(res.warnings?.length ? { warnings: res.warnings } : {}),
  })}\n`;
}

export function formatPlanMd(res) {
  const axes = res.repo_state?.axes ?? {};
  const flags = res.repo_state?.flags ?? [];
  const bs = res.baseline_spine;
  const fs = res.findings_summary ?? { total: 0, critical: 0, high: 0, medium: 0, low: 0 };
  const axisStr = `${axes.codebase ?? 'C1'} · ${axes.tests ?? 'T0'} · ${axes.ci ?? 'P0'} · ${axes.observability ?? 'O0'}`;
  const lines = [
    `## CI ${res.command === 'plan' ? 'Causal ROI Plan' : 'Unified Diagnosis'} (\`${res.provenance.join(', ')}\`)`,
    `- **State:** \`${axisStr}\` | **Flags:** ${escapeMd(flags.join(', ') || 'none')} `
      + `| **Billing:** \`${res.billing_model}\``,
    `- **Baseline Spine:** **${bs.merge_blocking_wall_sec}s** merge-blocking (${bs.non_blocking_wall_sec}s non-blocking) `
      + `| **Monthly:** **${bs.monthly_billed_min} min** ($${bs.monthly_billed_usd}/mo) `
      + `| **Bottleneck:** \`${bs.primary_bottleneck}\``,
    `- **Findings:** ${fs.total} (critical=${fs.critical}, high=${fs.high}, medium=${fs.medium}, low=${fs.low})`,
  ];

  if (res.command === 'diagnose') {
    if (res.findings?.length) {
      lines.push(
        '',
        '| Severity | Rule | Location | Message |',
        '| :--- | :--- | :--- | :--- |',
        ...res.findings.map((f) => {
          const loc = `${escapeMd(f.file)}:${f.line}`;
          return `| ${f.severity.toUpperCase()} | \`${escapeMd(f.id)}\` | \`${loc}\` | ${escapeMd(f.message)} |`;
        }),
      );
    }
    return `${lines.join('\n')}\n`;
  }

  if (res.interventions?.length) {
    lines.push(
      '',
      '### Ranked Causal Interventions',
      '| ID | Category | Verdict | Target | Spine Delta (s) | Cost Delta ($/mo) | Slices |',
      '| :--- | :--- | :--- | :--- | ---: | ---: | :--- |',
      ...res.interventions.map((i) => {
        const sliceSummary = (i.context_slices ?? [])
          .map((s) => `${s.file}:L${s.start_line}-L${s.end_line}`)
          .join(', ');
        const tgt = escapeMd(i.target_files.join(', '));
        const dWall = i.expected_delta.merge_blocking_wall_sec;
        const dUsd = i.expected_delta.monthly_billed_usd;
        return `| \`${escapeMd(i.id)}\` | ${escapeMd(i.category)} | \`${escapeMd(i.verdict)}\` `
          + `| \`${tgt}\` | ${dWall} | ${dUsd} | \`${escapeMd(sliceSummary)}\` |`;
      }),
    );
  }

  if (res.rejected_candidates?.length) {
    lines.push(
      '',
      '### Rejected Traps (`simulateDagDelta`)',
      ...res.rejected_candidates.map(
        (r) => `- **\`${escapeMd(r.candidate_id)}\`** (\`${escapeMd(r.target_job)}\`): ${escapeMd(r.rejection_reason)}`,
      ),
    );
  }

  const pp = res.portfolio_projection;
  if (pp) {
    const baseSec = pp.baseline_merge_blocking_wall_sec;
    const projSec = pp.projected_merge_blocking_wall_sec;
    lines.push(
      '',
      '### Joint Portfolio Projection',
      `- **Merge-Blocking Spine:** **${baseSec}s -> ${projSec}s** (**${pp.merge_blocking_wall_delta_sec}s**; `
        + `prevented **${pp.overstatement_prevented_sec}s** naive-sum overstatement)`,
      `- **Monthly Delta:** **${pp.monthly_billed_min_delta} min/mo** (**$${pp.monthly_billed_usd_delta}/mo**) `
        + `| **Findings Resolved:** **${pp.total_findings_resolved}**`,
    );
  }
  return `${lines.join('\n')}\n`;
}

function disambiguateRootAndLiveRepo(values, rawArgv) {
  const explicitRoot = rawArgv.some((a) => a === '--root' || a.startsWith('--root='));
  let rootDir = values.root ?? '.';
  let liveRepo = values.live ?? null;

  if (values.repo) {
    const r = String(values.repo).trim();
    const looksLikeLocalDir = !explicitRoot && (
      r === '.'
      || r.startsWith('./')
      || r.startsWith('../')
      || r.includes('\\')
      || path.isAbsolute(r)
      || (existsSync(r) && statSync(r).isDirectory())
    );
    if (looksLikeLocalDir) rootDir = r;
    else if (!liveRepo) liveRepo = r;
  }
  return { rootDir, liveRepo };
}

function getCliFormatHint(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if ((argv[i] === '--format' && argv[i + 1] === 'md') || argv[i] === '--format=md') return 'md';
  }
  return 'json';
}

function runSynthesisCli(command, argv = process.argv.slice(2), io = {}) {
  const writeOut = io.stdout ?? ((s) => process.stdout.write(s));
  const fmtHint = getCliFormatHint(argv);
  try {
    const { values } = parseArgs({
      args: argv,
      strict: true,
      options: {
        root: { type: 'string', default: '.' },
        repo: { type: 'string' },
        live: { type: 'string' },
        trace: { type: 'string' },
        input: { type: 'string' },
        workflow: { type: 'string' },
        platform: { type: 'string', default: 'auto' },
        tests: { type: 'string', multiple: true },
        'required-checks': { type: 'string' },
        rates: { type: 'string' },
        'runs-per-month': { type: 'string', default: '200' },
        'max-shards': { type: 'string', default: '8' },
        'token-budget': { type: 'string', default: '600' },
        detail: { type: 'string' },
        'use-native': { type: 'boolean', default: false },
        online: { type: 'boolean', default: false },
        'fail-on-error': { type: 'boolean', default: false },
        'sarif-file': { type: 'string' },
        format: { type: 'string', default: 'json' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });

    if (values.help) {
      writeOut(`${command === 'plan' ? PLAN_USAGE : DIAGNOSE_USAGE}\n`);
      return 0;
    }

    const fmt = values.format;
    if (!['json', 'compact', 'md', 'sarif'].includes(fmt)) {
      throw new Error(`Invalid --format: ${fmt} (expected json|compact|md|sarif)`);
    }
    const runsPerMonth = Number(values['runs-per-month']);
    if (!Number.isFinite(runsPerMonth) || runsPerMonth < 0) {
      throw new Error(`Invalid --runs-per-month: ${values['runs-per-month']}`);
    }
    const maxShards = Number(values['max-shards']);
    if (!Number.isInteger(maxShards) || maxShards < 2 || maxShards > 64) {
      throw new Error(`Invalid --max-shards: ${values['max-shards']}`);
    }
    const tokenBudget = Number(values['token-budget']);
    if (!Number.isFinite(tokenBudget) || tokenBudget <= 0) {
      throw new Error(`Invalid --token-budget: ${values['token-budget']}`);
    }

    const { rootDir, liveRepo } = disambiguateRootAndLiveRepo(values, argv);
    const fullRes = runUnifiedSynthesis(command, {
      root: rootDir,
      liveRepo,
      trace: values.trace ?? values.input ?? null,
      workflow: values.workflow ?? null,
      platform: values.platform,
      tests: values.tests?.length ? values.tests : null,
      requiredChecks: values['required-checks'] ?? null,
      rates: values.rates ?? null,
      runsPerMonth,
      maxShards,
      tokenBudget,
      useNative: values['use-native'],
      online: values.online,
    });

    const sarifPayload = (fmt === 'sarif' || values['sarif-file'])
      ? formatSarif({
          schema_version: 1,
          confidence: 'heuristic-fallback',
          provenance: 'Static-Lint',
          summary: fullRes.findings_summary,
          findings: fullRes.findings ?? fullRes._audit_findings ?? [],
        })
      : null;

    if (values['sarif-file']) {
      writeFileSync(path.resolve(values['sarif-file']), `${JSON.stringify(sarifPayload, null, 2)}\n`, 'utf8');
    }

    const { _audit_findings: _hidden, ...res } = fullRes;
    if (fmt === 'sarif') writeOut(`${JSON.stringify(sarifPayload, null, 2)}\n`);
    else if (fmt === 'md') writeOut(formatPlanMd(res));
    else if (fmt === 'compact') writeOut(formatPlanCompact(res));
    else writeOut(`${JSON.stringify(res, null, 2)}\n`);

    const hasBlocking = (res.findings_summary?.critical ?? 0) > 0 || (res.findings_summary?.high ?? 0) > 0;
    if (values['fail-on-error'] && hasBlocking) return 2;
    return 0;
  } catch (err) {
    if (io.stderr) io.stderr(`${sanitizeIdentifier(err.message, 500)}\n`);
    else emitCliError(err.message, fmtHint);
    return 1;
  }
}

export const runPlanCli = (argv, io) => runSynthesisCli('plan', argv, io);
export const runDiagnoseCli = (argv, io) => runSynthesisCli('diagnose', argv, io);
