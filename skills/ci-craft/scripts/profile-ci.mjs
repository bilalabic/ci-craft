#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Read-only CI critical-path, queue delay, retry/flake, billing-tax & cache-quota profiler.

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { emitCliError, escapeMd, getFormatHint, intervalUnionSeconds, isMainModule, readBoundedText, round2, roundTo, sanitizeIdentifier, summarize } from './lib/stats.mjs';

const USAGE = `Usage: profile-ci.mjs [--platform auto|gha|gitlab|normalized] [--input <path|->]
  [--repo <owner/repo>] [--workflow <file>] [--limit 20] [--max-requests 60]
  [--rates <file.json>] [--format json|md] [--help, -h]`;

const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38}[A-Za-z0-9])?\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const WF_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,254}$/;
const ALLOWED_BILLING = new Set(['whole-minute-ceil', 'per-second', 'flat-concurrency']);
const SHA_KEY_RE = /(?:^|[-_/:])[0-9a-f]{40}(?=$|[^0-9a-f])/i;
const DEFAULT_CACHE_LIMIT = 10 * 1024 ** 3;
const EXEC_OPTS = { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024, shell: false, timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] };
const LARGER_RATES = {
  linux_x64: { 4: 0.012, 8: 0.022, 16: 0.042, 32: 0.082, 64: 0.162, 96: 0.252 },
  linux_arm: { 4: 0.008, 8: 0.014, 16: 0.026, 32: 0.050, 64: 0.098 },
  win_x64: { 4: 0.022, 8: 0.042, 16: 0.082, 32: 0.162, 64: 0.322, 96: 0.552 },
  win_arm: { 4: 0.014, 8: 0.026, 16: 0.050, 32: 0.098, 64: 0.194 },
};
const isNonNegNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isValidRepo = (r) => typeof r === 'string' && REPO_RE.test(r) && !r.split('/').some((s) => s === '.' || s === '..');
const isValidWorkflow = (w) => typeof w === 'string' && WF_RE.test(w) && !w.includes('..');

// Maps Jan 1, 2026 GitHub-hosted runner USD/min from job.labels (never runner_group_name).
export function resolveGhaRate(labels, customRates = {}) {
  const list = (Array.isArray(labels) ? labels : []).map((l) => String(l).toLowerCase());
  for (const l of list) if (Object.hasOwn(customRates, l) && isNonNegNum(customRates[l])) return customRates[l];
  if (list.includes('self-hosted')) return 0;
  if (list.includes('ubuntu-slim')) return 0.002;
  const joined = list.join(' ');
  const isArm = /(?:^|[-_\s])arm(?:64)?(?=$|[-_\s])/.test(joined);
  const isWin = /(?:^|[-_\s])windows(?=$|[-_\s])/.test(joined);
  const isMac = /(?:^|[-_\s])macos(?=$|[-_\s])/.test(joined);
  const isGpu = /(?:^|[-_\s])gpu(?=$|[-_\s])/.test(joined);
  const cm = joined.match(/(?:^|[-_\s])(4|8|16|32|64|96)[-_]?(?:cores?|vcpu)(?=$|[-_\s])/);
  if (cm) {
    const cores = Number(cm[1]);
    if (isGpu && cores === 4) return isWin ? 0.102 : 0.052;
    const rate = LARGER_RATES[isWin ? (isArm ? 'win_arm' : 'win_x64') : (isArm ? 'linux_arm' : 'linux_x64')][cores];
    if (rate !== undefined) return rate;
  }
  if (isMac) return /xl|xlarge|m2[-_]?pro/.test(joined) ? 0.102 : (/[-_](?:large|l)\b/.test(joined) ? 0.077 : 0.062);
  if (isWin) return 0.010;
  if (isArm) return 0.005;
  if (/ubuntu|linux/.test(joined)) return 0.006;
  return Object.hasOwn(customRates, 'default_rate') && isNonNegNum(customRates.default_rate) ? customRates.default_rate : 0.006;
}

const parseMs = (ts) => {
  if (ts === null || ts === undefined || ts === '') return null;
  const ms = Date.parse(String(ts));
  return Number.isFinite(ms) ? ms : null;
};

function normalizeConclusion(raw) {
  const s = sanitizeIdentifier(raw ?? '', 32).toLowerCase();
  if (s === 'success' || s === 'passed') return 'success';
  if (s === 'failure' || s === 'failed' || s === 'timed_out') return 'failure';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'skipped' || s === 'neutral') return 'skipped';
  return s || 'other';
}

function detectPlatform(raw, requested) {
  if (requested !== 'auto') return requested;
  if (Array.isArray(raw)) return raw[0] && ('iid' in raw[0] || 'source' in raw[0]) ? 'gitlab' : 'gha';
  const p = String(raw?.platform ?? '').toLowerCase();
  if (p === 'gitlab' || p === 'gitlab-ci' || Array.isArray(raw?.pipelines)) return 'gitlab';
  if (p === 'gha' || p === 'github-actions') return 'gha';
  if (p === 'normalized' || (raw?.schema_version === 1 && Array.isArray(raw?.runs))) return 'normalized';
  return 'gha';
}

function matchesWorkflow(r, filter) {
  const needle = String(filter).toLowerCase();
  const base = r.path ? path.posix.basename(String(r.path).replaceAll('\\', '/')) : '';
  return [r.workflow, r.workflowName, r.name, r.path, base].filter(Boolean).some((c) => String(c).toLowerCase().includes(needle));
}

function extractLogicalRuns(raw, platform, workflowFilter) {
  const list = Array.isArray(raw) ? raw
    : (platform === 'gitlab' && Array.isArray(raw?.pipelines) ? raw.pipelines
      : (Array.isArray(raw?.workflow_runs) ? raw.workflow_runs : (Array.isArray(raw?.runs) ? raw.runs : null)));
  if (!list) throw new Error('Invalid trace payload: expected runs[], workflow_runs[], or pipelines[]');
  const merged = new Map();
  let anonIdx = 0;
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    if (workflowFilter && !matchesWorkflow(r, workflowFilter)) continue;
    const wfRaw = r.workflow ?? r.workflowName ?? r.name ?? r.path ?? 'workflow';
    const key = sanitizeIdentifier(r.id ?? r.databaseId ?? `anon-${anonIdx += 1}`, 80) || `anon-${anonIdx += 1}`;
    const runAttempt = Math.max(1, Number(r.run_attempt ?? r.runAttempt ?? r.attempt ?? 1) || 1);
    const jobs = Array.isArray(r.jobs)
      ? r.jobs.map((j) => ({ ...j, _attempt: Math.max(1, Number(j.run_attempt ?? j.runAttempt ?? j.attempt ?? runAttempt) || runAttempt) }))
      : [];
    const ex = merged.get(key);
    if (ex) {
      ex.jobs.push(...jobs);
      if (runAttempt >= ex.runAttempt) { ex.runAttempt = runAttempt; ex.conclusion = normalizeConclusion(r.conclusion ?? r.status); }
    } else {
      merged.set(key, {
        id: key, workflow: sanitizeIdentifier(wfRaw, 80),
        branch: sanitizeIdentifier(r.branch ?? r.head_branch ?? r.headBranch ?? r.ref ?? '', 80),
        event: sanitizeIdentifier(r.event ?? r.source ?? 'other', 40) || 'other',
        runAttempt, conclusion: normalizeConclusion(r.conclusion ?? r.status), jobs,
      });
    }
  }
  return [...merged.values()];
}

export function fetchLiveGha({ repo, workflow, limit, maxRequests }) {
  if (!isValidRepo(repo)) throw new Error(`Invalid --repo format (expected owner/repo): ${repo}`);
  if (workflow !== undefined && !isValidWorkflow(workflow)) throw new Error(`Invalid --workflow value: ${workflow}`);
  let used = 0, timingChecked = false;
  const warnings = [];
  const ghJson = (argv) => { if (used >= maxRequests) return null; used += 1; return JSON.parse(execFileSync('gh', argv, EXEC_OPTS)); };
  const listArgs = ['run', 'list', `--repo=${repo}`, `--limit=${limit}`, '--status=completed',
    '--json', 'databaseId,conclusion,event,headBranch,createdAt,startedAt,updatedAt,attempt,workflowName'];
  if (workflow !== undefined) listArgs.push(`--workflow=${workflow}`);
  let runs;
  try { runs = ghJson(listArgs) ?? []; }
  catch (err) {
    const detail = String(err.stderr ?? '').trim() || err.message;
    throw new Error(`Live gh query failed (verify gh auth / network): ${detail.split(/\r?\n/)[0]}`);
  }
  for (const run of runs) {
    const runId = String(run.databaseId ?? '');
    if (!/^\d+$/.test(runId)) { warnings.push('Skipped run with non-numeric databaseId.'); run.jobs = []; continue; }
    const filter = Math.max(1, Number(run.attempt ?? run.runAttempt ?? 1) || 1) > 1 ? '&filter=all' : '';
    const jp = ghJson(['api', `repos/${repo}/actions/runs/${runId}/jobs?per_page=100${filter}`]);
    if (jp === null) { warnings.push(`Stopped fetching jobs at --max-requests=${maxRequests}.`); break; }
    run.jobs = Array.isArray(jp.jobs) ? jp.jobs : [];
    if (typeof jp.total_count === 'number' && jp.total_count > run.jobs.length) warnings.push(`Run ${runId} jobs truncated (${run.jobs.length}/${jp.total_count}).`);
    if (!timingChecked && used + 2 < maxRequests) {
      timingChecked = true;
      try {
        const timing = ghJson(['api', `repos/${repo}/actions/runs/${runId}/timing`]);
        if (timing && (!timing.billable || Object.keys(timing.billable).length === 0)) warnings.push('Empty /timing billable: {} (public/self-hosted repo); using job.labels rate table.');
      } catch { /* tolerate 403/404 */ }
    }
  }
  let cacheUsage = {}, caches = [];
  try { cacheUsage = ghJson(['api', `repos/${repo}/actions/cache/usage`]) ?? {}; }
  catch { warnings.push('Unable to query actions/cache/usage (HTTP 403/404).'); }
  try {
    const cl = ghJson(['api', `repos/${repo}/actions/caches?per_page=100`]);
    if (Array.isArray(cl?.actions_caches)) {
      caches = cl.actions_caches;
      if (typeof cl.total_count === 'number' && cl.total_count > caches.length) warnings.push(`Cache list truncated (${caches.length}/${cl.total_count}).`);
    }
  } catch { warnings.push('Unable to query actions/caches (HTTP 403/404).'); }
  return { payload: { platform: 'gha', runs, cache_usage: cacheUsage, caches }, warnings, requests_used: used };
}

function recordSteps(job, jName, stepDurs) {
  for (const st of job.steps ?? []) {
    if (!st || typeof st !== 'object') continue;
    const sName = sanitizeIdentifier(st.name ?? 'step', 80);
    let sd = null;
    if (typeof st.duration_sec === 'number' && Number.isFinite(st.duration_sec)) sd = Math.max(0, st.duration_sec);
    else {
      const ss = parseMs(st.started_at), se = parseMs(st.completed_at ?? st.finished_at);
      if (ss !== null && se !== null) sd = Math.max(0, (se - ss) / 1000);
    }
    if (sd !== null) {
      const sk = `${jName}\0${sName}`;
      if (!stepDurs.has(sk)) stepDurs.set(sk, { job: jName, step: sName, vals: [] });
      stepDurs.get(sk).vals.push(sd);
    }
  }
}

export function profileTrace(raw, opts = {}) {
  const platform = detectPlatform(raw, opts.platform ?? 'auto');
  const customRates = opts.rates && typeof opts.rates === 'object' ? opts.rates : {}, warnings = [...(opts.warnings ?? [])];
  let billingModel;
  if (raw?.billing_model !== undefined) {
    if (typeof raw.billing_model !== 'string' || !ALLOWED_BILLING.has(raw.billing_model)) {
      throw new Error(`Invalid billing_model: ${sanitizeIdentifier(raw.billing_model, 40)}`);
    }
    billingModel = raw.billing_model;
  } else {
    billingModel = platform === 'gitlab' || String(raw?.platform ?? '').startsWith('gitlab') ? 'per-second' : 'whole-minute-ceil';
  }
  const gitlabRate = Object.hasOwn(customRates, 'gitlab_per_min') && isNonNegNum(customRates.gitlab_per_min) ? customRates.gitlab_per_min : 0.01;
  const wfFilter = opts.isLive ? undefined : opts.workflow;
  const logicalRuns = extractLogicalRuns(raw, platform, wfFilter).slice(0, opts.limit ?? 50);
  const jobDurs = new Map(), stepDurs = new Map(), bucketMap = new Map(), runsSummary = [];
  const passCrits = [], allCrits = [], allQueues = [];
  let totalLatestExec = 0, totalLatestBilled = 0, totalLatestWaste = 0;
  let totalAllBilled = 0, totalAllUsd = 0, totalQueueWall = 0, retriedRuns = 0, wastedRetryMin = 0, passingCount = 0;

  for (const run of logicalRuns) {
    const byAttempt = new Map();
    for (const j of run.jobs) {
      if (!byAttempt.has(j._attempt)) byAttempt.set(j._attempt, []);
      byAttempt.get(j._attempt).push(j);
    }
    const attKeys = [...byAttempt.keys()].sort((a, b) => a - b);
    const latestAtt = attKeys.length ? Math.max(run.runAttempt, attKeys[attKeys.length - 1]) : run.runAttempt;
    if (latestAtt > 1 || attKeys.length > 1) retriedRuns += 1;
    let runCrit = 0, runQueue = 0, runExec = 0, runBilled = 0, runWaste = 0;

    for (const att of attKeys) {
      const execIv = [], queueIv = [];
      let fbExec = 0, fbQueue = 0, attBilled = 0, attUsd = 0;
      for (const job of byAttempt.get(att)) {
        const jName = sanitizeIdentifier(job.name ?? 'job', 80);
        const concl = normalizeConclusion(job.conclusion ?? job.status);
        const cMs = parseMs(job.created_at), sMs = parseMs(job.started_at), eMs = parseMs(job.completed_at ?? job.finished_at);
        let execSec = 0;
        if (concl !== 'skipped') {
          if (sMs !== null && eMs !== null) {
            execSec = Math.max(0, (eMs - sMs) / 1000);
            if (eMs > sMs) execIv.push([sMs, eMs]);
            if (cMs !== null) { if (sMs > cMs) queueIv.push([cMs, sMs]); }
            else if (typeof job.queued_duration === 'number' && Number.isFinite(job.queued_duration)) fbQueue = Math.max(fbQueue, Math.max(0, job.queued_duration));
          } else if (typeof job.duration === 'number' && Number.isFinite(job.duration)) {
            execSec = Math.max(0, job.duration);
            fbExec = Math.max(fbExec, execSec);
            fbQueue = Math.max(fbQueue, Number.isFinite(job.queued_duration) ? Math.max(0, job.queued_duration) : 0);
          }
        }
        const cf = isNonNegNum(job.cost_factor) ? job.cost_factor : 1;
        const billed = billingModel === 'whole-minute-ceil' ? (execSec > 0 ? Math.ceil(execSec / 60) : 0)
          : (billingModel === 'per-second' ? (execSec / 60) * cf : execSec / 60);
        const waste = billingModel === 'whole-minute-ceil' ? billed * 60 - execSec : 0;
        const rate = isNonNegNum(job.rate_usd_per_min)
          ? job.rate_usd_per_min : (platform === 'gitlab' ? gitlabRate : resolveGhaRate(job.labels ?? job.runner_labels ?? [], customRates));
        attBilled += billed;
        attUsd += billingModel === 'flat-concurrency' ? 0 : billed * rate;
        if (att === latestAtt) {
          runExec += execSec; runBilled += billed; runWaste += waste;
          if (execSec > 0) { if (!jobDurs.has(jName)) jobDurs.set(jName, []); jobDurs.get(jName).push(execSec); }
          recordSteps(job, jName, stepDurs);
        }
      }
      totalAllBilled += attBilled;
      totalAllUsd += attUsd;
      if (att === latestAtt) {
        runCrit = execIv.length ? intervalUnionSeconds(execIv) : fbExec;
        runQueue = queueIv.length ? intervalUnionSeconds(queueIv) : fbQueue;
      } else wastedRetryMin += attBilled;
    }

    totalLatestExec += runExec; totalLatestBilled += runBilled; totalLatestWaste += runWaste; totalQueueWall += runQueue;
    allCrits.push(runCrit); allQueues.push(runQueue);
    if (!bucketMap.has(run.event)) bucketMap.set(run.event, { total: 0, passing: 0, failing: 0, cancelled: 0, other: 0, passVals: [], failVals: [] });
    const b = bucketMap.get(run.event);
    b.total += 1;
    if (run.conclusion === 'success') { passingCount += 1; passCrits.push(runCrit); b.passing += 1; b.passVals.push(runCrit); }
    else if (run.conclusion === 'failure') { b.failing += 1; b.failVals.push(runCrit); }
    else if (run.conclusion === 'cancelled') b.cancelled += 1;
    else b.other += 1;
    runsSummary.push({ id: run.id, workflow: run.workflow, branch: run.branch, event: run.event, attempt: latestAtt, conclusion: run.conclusion, critical_path_sec: round2(runCrit), queue_sec: round2(runQueue), exec_sum_sec: round2(runExec), billed_min: round2(runBilled) });
  }

  const totalRuns = logicalRuns.length;
  const wallSum = allCrits.reduce((a, b) => a + b, 0);
  const queueSharePct = totalQueueWall + wallSum > 0 ? round2((totalQueueWall / (totalQueueWall + wallSum)) * 100) : 0;
  const retryRate = totalRuns > 0 ? roundTo(retriedRuns / totalRuns, 4) : 0;
  const activeBytes = Math.max(0, Number(raw?.cache_usage?.active_caches_size_in_bytes ?? raw?.cache_usage?.active_bytes ?? raw?.active_caches_size_in_bytes ?? 0) || 0);
  const limitBytes = Math.max(1, Number(raw?.cache_usage?.limit_bytes ?? DEFAULT_CACHE_LIMIT) || DEFAULT_CACHE_LIMIT);
  const utilPct = round2((activeBytes / limitBytes) * 100);
  const cacheList = Array.isArray(raw?.caches) ? raw.caches : (Array.isArray(raw?.actions_caches) ? raw.actions_caches : []);
  const shaChurn = cacheList.filter((c) => SHA_KEY_RE.test(String(c?.key ?? c ?? ''))).length;
  const cache_quota = { active_bytes: activeBytes, limit_bytes: limitBytes, utilization_pct: utilPct, quota_warning: utilPct >= 90, sha_key_churn_count: shaChurn, sha_key_churn_warning: shaChurn >= 3 };

  let primary_bottleneck = 'none';
  if (totalRuns > 0 && (totalLatestExec > 0 || totalQueueWall > 0 || wastedRetryMin > 0)) {
    if (queueSharePct > 20) primary_bottleneck = 'queue';
    else if (retryRate >= 0.1 || (wastedRetryMin > 0 && wastedRetryMin / Math.max(0.01, totalAllBilled) >= 0.15)) primary_bottleneck = 'retry';
    else if (cache_quota.quota_warning || cache_quota.sha_key_churn_warning) primary_bottleneck = 'cache';
    else primary_bottleneck = totalLatestExec > 0 ? 'exec' : 'balanced';
  }
  const buckets = Object.create(null);
  for (const [ev, b] of bucketMap) {
    Object.defineProperty(buckets, ev, {
      enumerable: true, configurable: true, writable: true,
      value: { total: b.total, passing: b.passing, failing: b.failing, cancelled: b.cancelled, other: b.other, passing_critical_path_sec: summarize(b.passVals), failing_critical_path_sec: summarize(b.failVals) },
    });
  }
  return {
    schema_version: 1, platform, provenance: opts.isLive ? 'Measured-CI-Live' : 'Replayed-Trace-Fixture',
    synthetic_hint: Boolean(raw?.synthetic ?? raw?.is_synthetic ?? false),
    untrusted_fields: ['workflow', 'branch', 'job', 'step'],
    billing_model: billingModel, total_runs: totalRuns, passing_runs: passingCount, low_sample_warning: totalRuns < 10,
    buckets,
    critical_path_sec: summarize(passCrits.length > 0 ? passCrits : allCrits),
    queue_sec: { ...summarize(allQueues), total_sec: round2(totalQueueWall), share_pct: queueSharePct },
    queue_share_pct: queueSharePct, exec_sum_sec: round2(totalLatestExec),
    rounding_waste_sec: round2(totalLatestWaste),
    rounding_waste_pct: totalLatestExec > 0 ? round2((totalLatestWaste / totalLatestExec) * 100) : 0,
    billed_min: round2(totalLatestBilled), total_billed_min_incl_retries: round2(totalAllBilled),
    est_usd_total: roundTo(totalAllUsd, 4),
    est_usd_per_successful_run: passingCount > 0 ? roundTo(totalAllUsd / passingCount, 4) : null,
    retry_flake: { retried_runs: retriedRuns, retry_rate: retryRate, retry_rate_pct: round2(retryRate * 100), wasted_retry_min: round2(wastedRetryMin) },
    slow_jobs: [...jobDurs].map(([job, vals]) => ({ job, ...summarize(vals) })).sort((a, b) => (b.p50 ?? 0) - (a.p50 ?? 0)).slice(0, 10),
    slow_steps: [...stepDurs.values()].map((s) => ({ job: s.job, step: s.step, ...summarize(s.vals) })).sort((a, b) => (b.p50 ?? 0) - (a.p50 ?? 0)).slice(0, 10),
    cache_quota, primary_bottleneck, runs_summary: runsSummary, warnings,
  };
}

function formatMd(res) {
  return [
    `## CI Profile Summary (\`${escapeMd(res.platform)}\` · \`${escapeMd(res.provenance)}\`)`,
    `- Runs: **${res.total_runs}** (passing: **${res.passing_runs}**, low_sample: \`${res.low_sample_warning}\`) | Billing: \`${escapeMd(res.billing_model)}\``,
    `- Critical path: p50 **${res.critical_path_sec.p50 ?? 'n/a'}s**, p95 **${res.critical_path_sec.p95 ?? 'n/a'}s**, IQR **${res.critical_path_sec.iqr ?? 'n/a'}s** | Queue p50: **${res.queue_sec.p50 ?? 'n/a'}s** (${res.queue_share_pct}%)`,
    `- Exec: **${res.exec_sum_sec}s** | Billed: **${res.billed_min} min** | Rounding waste: **${res.rounding_waste_sec}s** (${res.rounding_waste_pct}%) | USD/success: **${res.est_usd_per_successful_run !== null ? `$${res.est_usd_per_successful_run}` : 'n/a'}**`,
    `- Retries: **${res.retry_flake.retried_runs}** (${res.retry_flake.retry_rate_pct}%, wasted **${res.retry_flake.wasted_retry_min} min**) | Cache: **${res.cache_quota.utilization_pct}%** (SHA keys: ${res.cache_quota.sha_key_churn_count}) | Bottleneck: **\`${escapeMd(res.primary_bottleneck)}\`**`,
  ].join('\n') + '\n';
}

function main(argv = process.argv.slice(2)) {
  const fmtHint = getFormatHint(argv);
  try {
    const { values } = parseArgs({
      args: argv, strict: true,
      options: {
        platform: { type: 'string', default: 'auto' }, input: { type: 'string' }, repo: { type: 'string' },
        workflow: { type: 'string' }, limit: { type: 'string', default: '20' },
        'max-requests': { type: 'string', default: '60' }, rates: { type: 'string' },
        format: { type: 'string', default: 'json' }, help: { type: 'boolean', short: 'h', default: false },
      },
    });
    if (values.help) { process.stdout.write(`${USAGE}\n`); return; }
    if (!['auto', 'gha', 'gitlab', 'normalized'].includes(values.platform)) throw new Error(`Invalid --platform: ${values.platform}`);
    if (!['json', 'md'].includes(values.format)) throw new Error(`Invalid --format: ${values.format}`);
    if (values.workflow !== undefined && !isValidWorkflow(values.workflow)) throw new Error(`Invalid --workflow value: ${values.workflow}`);
    const rawLimit = Number(values.limit), maxRequests = Number(values['max-requests']);
    if (!Number.isInteger(rawLimit) || rawLimit < 1) throw new Error(`Invalid --limit: ${values.limit}`);
    if (!Number.isInteger(maxRequests) || maxRequests < 1) throw new Error(`Invalid --max-requests: ${values['max-requests']}`);
    const limit = Math.min(50, rawLimit);
    const rates = values.rates ? JSON.parse(readBoundedText(values.rates, 1024 * 1024)) : {};
    const warnings = rawLimit > 50 ? [`Clamped --limit from ${rawLimit} to max 50.`] : [];
    let raw, isLive = false;
    if (values.input !== undefined) {
      raw = JSON.parse(readBoundedText(values.input, 50 * 1024 * 1024));
    } else if (values.repo !== undefined) {
      if (values.platform === 'gitlab') throw new Error('Live GitLab API fetch is not bundled; pipe `glab` JSON via --input -.');
      const live = fetchLiveGha({ repo: values.repo, workflow: values.workflow, limit, maxRequests });
      raw = live.payload; warnings.push(...live.warnings); isLive = true;
    } else {
      throw new Error('Missing input: pass --input <path|-> for offline replay or --repo <owner/repo> for live GHA profiling.');
    }
    const result = profileTrace(raw, { platform: values.platform, workflow: isLive ? undefined : values.workflow, limit, rates, warnings, isLive });
    process.stdout.write(values.format === 'md' ? formatMd(result) : `${JSON.stringify(result, null, 2)}\n`);
  } catch (err) { emitCliError(err.message, fmtHint); process.exit(1); }
}

if (isMainModule(import.meta.url)) main();
