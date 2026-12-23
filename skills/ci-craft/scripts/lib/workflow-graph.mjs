// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Typed CI workflow, composite-action & GitLab graph builder with DAG, gate & CPM analysis.

import { existsSync, lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  callsAlways, checksNeedsResult, extractGhaExpressions,
  extractGithubFileWrites, extractMatrixRefs, extractNeedsOutputRefs,
  extractStepOutputRefs,
} from './expr-gha.mjs';
import { maxOf, minOf, readBoundedText, roundTo, toPosix } from './stats.mjs';
import {
  decodeYamlBuffer, derefNode, getEntry, getMapEntries,
  getSeqStrings, getStr, getVal, parseYamlStream,
} from './yaml-lite.mjs';

const MAX_YAML_BYTES = 2 * 1024 * 1024;
const MAX_MATRIX_COMBOS = 256;
const FIXTURE_DIR_RE = /(?:^|\/)(?:evals|tests?|spec|__tests__)\/fixtures\//i;
const WF_FILE_RE = /^\.github\/workflows\/[^/]+\.ya?ml$/i;
const ACTION_FILE_RE = /^\.github\/actions\/.+\/action\.ya?ml$/i;
const DEPLOY_RE = /(?:^|[-_.:/\s])(?:deploy|release|publish|migrate|prod|production)(?:$|[-_.:/\s])/i;
const GATE_EXPLICIT_RE = new RegExp([
  '(?:^|[-_/\\s])(?:ci[-_\\s]?gate|all[-_\\s]?green|required[-_\\s]?checks?|',
  'merge[-_\\s]?gate|pr[-_\\s]?gate|status[-_\\s]?gate|checks[-_\\s]?gate|',
  'ci[-_\\s]?status|^gate$)(?:$|[-_/\\s])',
].join(''), 'i');
const NON_GATE_SINK_RE = /(?:notify|slack|discord|teams|cleanup|teardown|telemetry|summary|comment)/i;
const KNOWN_GATE_ACTION_RE = /(?:^|\/)(?:alls-green|ci-gate|workflow-conclusion)/i;
const FAIL_CMD_RE = new RegExp([
  '\\b(?:exit\\s+[1-9]\\d*|process\\.exit\\s*\\(\\s*[1-9]|sys\\.exit\\s*\\(\\s*[1-9]|',
  'return\\s+[1-9]|core\\.setFailed|throw\\s+new\\b|jq\\s+-[A-Za-z]*e|\\bfalse\\b)',
].join(''));
const FAIL_CMP_RE = /(?:!=\s*['"]success['"]|==\s*['"](?:failure|cancelled|timed_out)['"]|\b(?:failure|cancelled)\b)/i;
const RUNNER_LITERAL_RE = /["']((?:ubuntu|macos|windows|xcode|buildjet|cirrus)-[A-Za-z0-9._-]+|self-hosted)["']/gi;

const LOW_TRUST_TRIGS = new Set([
  'pull_request_target', 'issue_comment', 'workflow_run',
  'discussion_comment', 'issues', 'discussion', 'repository_dispatch',
]);
const PR_CODE_TRIGS = new Set([
  'pull_request', 'pull_request_review', 'pull_request_review_comment',
]);
const PR_ELIGIBLE_TRIGS = new Set([
  'pull_request', 'pull_request_target', 'merge_group',
]);
const ACTIVE_CI_TRIGS = new Set([
  'push', 'pull_request', 'merge_group', 'schedule',
]);
const GL_RESERVED = new Set([
  'stages', 'variables', 'default', 'workflow', 'include', 'image',
  'services', 'before_script', 'after_script', 'cache', 'artifacts', 'spec',
]);

export class WorkflowGraph {
  constructor(props) { Object.assign(this, props); }
}

export class JobNode {
  constructor(props) { Object.assign(this, props); }
}

export class CompositeGraph {
  constructor(props) { Object.assign(this, props); }
}

export class GitLabGraph {
  constructor(props) { Object.assign(this, props); }
}

const normRel = (p) => toPosix(String(p ?? '')).trim().replace(/^\.\//, '').replace(/^\/+/, '');
const scalarText = (n) => (n && n.kind === 'scalar' && n.value !== null ? String(n.value) : null);

function asStringScalarNode(node, doc) {
  const t = derefNode(node, doc);
  if (!t || t.kind !== 'scalar') return null;
  if (typeof t.value === 'string') return t;
  const strVal = t.value === null ? '' : String(t.value);
  return { ...t, rawValue: t.value, value: strVal };
}

function extractScalarMap(mapNode, doc) {
  const out = new Map();
  for (const e of getMapEntries(mapNode, doc)) {
    const sn = asStringScalarNode(e.value, doc);
    if (sn) out.set(e.key, sn);
  }
  return out;
}

function stripHashComments(raw) {
  const out = [];
  for (const line of String(raw ?? '').split('\n')) {
    let q = '', cut = line.length;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (q) {
        if (ch === '\\' && q === '"') i += 1;
        else if (ch === q) q = '';
      } else if (ch === '"' || ch === "'") q = ch;
      else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) { cut = i; break; }
    }
    out.push(line.slice(0, cut));
  }
  return out.join('\n');
}

function parsePermModel(entry, doc, fallbackLine = 1) {
  if (!entry) {
    return {
      present: false, line: fallbackLine, node: null, raw: null,
      readAll: false, writeAll: false, empty: false, scopes: new Map(),
      hasWrite: false, idTokenWrite: false, prRead: false, contentsWrite: false,
    };
  }
  const val = derefNode(entry.value, doc);
  const scopes = new Map();
  let raw = null, readAll = false, writeAll = false, empty = false;
  if (val?.kind === 'scalar') {
    raw = val.value === null ? '' : String(val.value).trim().toLowerCase();
    readAll = raw === 'read-all';
    writeAll = raw === 'write-all';
    empty = raw === '';
  } else if (val?.kind === 'map') {
    const entries = getMapEntries(val, doc);
    empty = entries.length === 0;
    for (const se of entries) {
      const sv = scalarText(derefNode(se.value, doc))?.trim().toLowerCase() ?? '';
      scopes.set(se.key.toLowerCase(), sv);
    }
  }
  const scopeVals = [...scopes.values()];
  const hasWrite = writeAll || scopeVals.some((v) => v === 'write');
  const idTokenWrite = writeAll || scopes.get('id-token') === 'write';
  const prScope = scopes.get('pull-requests');
  const prRead = writeAll || readAll || prScope === 'read' || prScope === 'write';
  const contentsWrite = writeAll || scopes.get('contents') === 'write';
  return {
    present: true, line: entry.line, node: val ?? null, raw,
    readAll, writeAll, empty, scopes, hasWrite, idTokenWrite, prRead, contentsWrite,
  };
}

function parseConcurrency(entry, doc) {
  if (!entry) return null;
  const val = derefNode(entry.value, doc);
  if (!val) return null;
  if (val.kind === 'scalar') {
    return {
      present: true, line: entry.line, node: val,
      group: scalarText(val), cancelInProgress: null, hasCancelInProgress: false,
    };
  }
  if (val.kind === 'map') {
    const group = getStr(val, 'group', doc);
    const cipNode = getVal(val, 'cancel-in-progress', doc);
    let cip = null, hasCancel = false;
    if (cipNode?.kind === 'scalar') {
      if (typeof cipNode.value === 'boolean') {
        cip = cipNode.value;
        hasCancel = cip;
      } else if (cipNode.value !== null) {
        const s = String(cipNode.value).trim();
        cip = /^true$/i.test(s) ? true : (/^false$/i.test(s) ? false : s);
        hasCancel = cip !== false && s.length > 0;
      }
    }
    return {
      present: true, line: entry.line, node: val,
      group, cancelInProgress: cip, hasCancelInProgress: hasCancel,
    };
  }
  return null;
}

function parseWorkflowCallSpec(trigMap, doc) {
  const inputs = new Map(), outputs = new Map(), secrets = new Map();
  const inNode = getVal(trigMap, 'inputs', doc);
  for (const e of getMapEntries(inNode, doc)) {
    const m = derefNode(e.value, doc);
    const type = getStr(m, 'type', doc)?.toLowerCase() ?? 'string';
    const reqVal = getVal(m, 'required', doc);
    const required = reqVal?.kind === 'scalar' && reqVal.value === true;
    const defNode = getVal(m, 'default', doc);
    inputs.set(e.key, {
      name: e.key, type, required,
      defaultVal: defNode?.kind === 'scalar' ? defNode.value : null,
      defaultNode: asStringScalarNode(defNode, doc), line: e.line, node: m,
    });
  }
  const outNode = getVal(trigMap, 'outputs', doc);
  for (const e of getMapEntries(outNode, doc)) {
    const m = derefNode(e.value, doc);
    const valEntry = getEntry(m, 'value', doc);
    const vNode = valEntry ? asStringScalarNode(valEntry.value, doc) : asStringScalarNode(m, doc);
    const valueRaw = vNode ? vNode.value : '';
    const exprs = vNode ? extractGhaExpressions(vNode) : [];
    outputs.set(e.key, {
      name: e.key, valueRaw, valueNode: vNode, exprs, line: valEntry?.line ?? e.line,
    });
  }
  const secNode = getVal(trigMap, 'secrets', doc);
  for (const e of getMapEntries(secNode, doc)) {
    const m = derefNode(e.value, doc);
    const reqVal = getVal(m, 'required', doc);
    secrets.set(e.key, {
      name: e.key, required: reqVal?.kind === 'scalar' && reqVal.value === true, line: e.line,
    });
  }
  return { inputs, outputs, secrets };
}

function makeEmptyTrigger(event, line, node = null) {
  return {
    event, line, node,
    branches: [], branchesIgnore: [], tags: [], tagsIgnore: [],
    paths: [], pathsIgnore: [], types: [], workflows: [],
    inputs: new Map(), outputs: new Map(), secrets: new Map(),
  };
}

function parseTriggers(onEntry, doc) {
  const triggers = new Map();
  if (!onEntry) return triggers;
  const val = derefNode(onEntry.value, doc);
  if (!val) return triggers;
  if (val.kind === 'scalar') {
    const ev = scalarText(val)?.trim().toLowerCase();
    if (ev) triggers.set(ev, makeEmptyTrigger(ev, val.line || onEntry.line, val));
    return triggers;
  }
  if (val.kind === 'seq') {
    for (const rawItem of val.items) {
      const item = derefNode(rawItem, doc);
      const ev = scalarText(item)?.trim().toLowerCase();
      if (ev) triggers.set(ev, makeEmptyTrigger(ev, item.line || onEntry.line, item));
    }
    return triggers;
  }
  if (val.kind === 'map') {
    for (const e of getMapEntries(val, doc)) {
      const ev = e.key.trim().toLowerCase();
      if (!ev) continue;
      const spec = makeEmptyTrigger(ev, e.line, derefNode(e.value, doc));
      const m = spec.node;
      if (m?.kind === 'map') {
        spec.branches = getSeqStrings(m, 'branches', doc);
        spec.branchesIgnore = getSeqStrings(m, 'branches-ignore', doc);
        spec.tags = getSeqStrings(m, 'tags', doc);
        spec.tagsIgnore = getSeqStrings(m, 'tags-ignore', doc);
        spec.paths = getSeqStrings(m, 'paths', doc);
        spec.pathsIgnore = getSeqStrings(m, 'paths-ignore', doc);
        spec.types = getSeqStrings(m, 'types', doc);
        spec.workflows = getSeqStrings(m, 'workflows', doc);
        if (ev === 'workflow_call' || ev === 'workflow_dispatch') {
          const callSpec = parseWorkflowCallSpec(m, doc);
          spec.inputs = callSpec.inputs;
          spec.outputs = callSpec.outputs;
          spec.secrets = callSpec.secrets;
        }
      }
      triggers.set(ev, spec);
    }
  }
  return triggers;
}

function classifyTrust(triggers) {
  const names = [...triggers.keys()];
  if (names.length > 0 && names.every((n) => n === 'workflow_call')) return 'reusable_only';
  if (names.some((n) => LOW_TRUST_TRIGS.has(n))) return 'low_trust_privileged';
  if (names.some((n) => PR_CODE_TRIGS.has(n))) return 'pr_untrusted_code';
  return 'high';
}

function extractPinCommentVersion(rawLineText, ref) {
  if (!rawLineText || !ref) return null;
  const idx = rawLineText.toLowerCase().indexOf(`@${ref.toLowerCase()}`);
  if (idx === -1) return null;
  const tail = rawLineText.slice(idx + ref.length + 1);
  const m = tail.match(/#\s*(?:tag=|[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+@)?(?:v(\d+(?:\.\d+)*)|(\d+\.\d+(?:\.\d+)*))\b/i);
  return m ? (m[1] ?? m[2]) : null;
}

function parseActionUses(rawSpec, rawLineText = '') {
  const raw = String(rawSpec ?? '').trim();
  if (!raw) return null;
  if (raw.startsWith('./') || raw.startsWith('../')) {
    return {
      raw, isLocal: true, isDocker: false, localPath: normRel(raw),
      repo: null, ownerRepo: null, subpath: null, ref: null,
      isSha: false, pinCommentVersion: null,
    };
  }
  if (raw.toLowerCase().startsWith('docker://')) {
    const isSha = /@sha256:[0-9a-f]{64}$/i.test(raw);
    return {
      raw, isLocal: false, isDocker: true, localPath: null,
      repo: raw.toLowerCase(), ownerRepo: null, subpath: null,
      ref: isSha ? raw.slice(raw.toLowerCase().indexOf('@sha256:') + 1) : null,
      isSha, pinCommentVersion: null,
    };
  }
  const at = raw.lastIndexOf('@');
  const fullPath = (at > 0 ? raw.slice(0, at) : raw).trim();
  const ref = at > 0 ? raw.slice(at + 1).trim() : '';
  const lowerPath = fullPath.toLowerCase();
  const segs = lowerPath.split('/');
  const ownerRepo = segs.length >= 2 ? `${segs[0]}/${segs[1]}` : lowerPath;
  const subpath = segs.length > 2 ? segs.slice(2).join('/') : null;
  const isSha = /^[0-9a-f]{40}$/i.test(ref);
  const pinCommentVersion = isSha ? extractPinCommentVersion(rawLineText, ref) : null;
  return {
    raw, isLocal: false, isDocker: false, localPath: null,
    repo: lowerPath, ownerRepo, subpath, ref, isSha, pinCommentVersion,
  };
}

function parseDefaults(mapNode, doc, parentDefaults = null) {
  const runMap = getVal(getVal(mapNode, 'defaults', doc), 'run', doc);
  return {
    runShell: getStr(runMap, 'shell', doc) ?? parentDefaults?.runShell ?? null,
    workingDirectory: getStr(runMap, 'working-directory', doc) ?? parentDefaults?.workingDirectory ?? null,
  };
}

function parseStepNode(rawStep, index, doc, rawLines, defaults) {
  const m = derefNode(rawStep, doc);
  if (!m || m.kind !== 'map') return null;
  const id = getStr(m, 'id', doc);
  const name = getStr(m, 'name', doc);
  const ifEntry = getEntry(m, 'if', doc);
  const ifNode = ifEntry ? asStringScalarNode(ifEntry.value, doc) : null;
  const coeVal = getVal(m, 'continue-on-error', doc);
  const continueOnError = coeVal?.kind === 'scalar'
    ? (typeof coeVal.value === 'boolean' ? coeVal.value : String(coeVal.value ?? ''))
    : false;
  const toVal = getVal(m, 'timeout-minutes', doc);
  const timeoutMinutes = toVal?.kind === 'scalar' ? toVal.value : null;

  const usesEntry = getEntry(m, 'uses', doc);
  const usesNode = usesEntry ? asStringScalarNode(usesEntry.value, doc) : null;
  const uses = usesNode ? usesNode.value.trim() : null;
  const usesLine = usesEntry ? (usesNode?.line || usesEntry.line) : null;
  const usesRawLine = usesLine && rawLines[usesLine - 1] !== undefined
    ? rawLines.slice(Math.max(0, usesLine - 1), Math.min(rawLines.length, usesLine + 1)).join('\n')
    : '';
  const parsedUses = uses ? parseActionUses(uses, usesRawLine) : null;

  const runEntry = getEntry(m, 'run', doc);
  const runNode = runEntry ? asStringScalarNode(runEntry.value, doc) : null;
  const run = runNode ? runNode.value : null;
  const runLine = runEntry ? runEntry.line : null;

  const shell = getStr(m, 'shell', doc) ?? defaults?.runShell ?? null;
  const workingDirectory = getStr(m, 'working-directory', doc) ?? defaults?.workingDirectory ?? null;
  const withEntry = getEntry(m, 'with', doc);
  const withNode = withEntry ? derefNode(withEntry.value, doc) : null;
  const envEntry = getEntry(m, 'env', doc);
  const envNode = envEntry ? derefNode(envEntry.value, doc) : null;

  return {
    index, id, name, line: m.line || 1, node: m,
    ifRaw: ifNode ? ifNode.value : null, ifNode, ifLine: ifEntry?.line ?? null,
    continueOnError, timeoutMinutes,
    uses, usesNode, usesLine, usesRawLine: uses ? usesRawLine : null, parsedUses,
    run, runNode, runLine, shell, workingDirectory,
    with: extractScalarMap(withNode, doc), withNode,
    env: extractScalarMap(envNode, doc), envNode,
  };
}

function parseStepsList(stepsNode, doc, rawLines, defaults) {
  const seq = derefNode(stepsNode, doc);
  if (!seq || seq.kind !== 'seq') return [];
  const steps = [];
  for (let i = 0; i < seq.items.length; i += 1) {
    const step = parseStepNode(seq.items[i], steps.length, doc, rawLines, defaults);
    if (step) steps.push(step);
  }
  return steps;
}

function buildMatrixCombinations(dimensions, include, exclude) {
  const dimKeys = [...dimensions.keys()];
  let combos = [];
  if (dimKeys.length > 0) {
    combos = [{}];
    for (const key of dimKeys) {
      const vals = dimensions.get(key);
      if (!vals.length) continue;
      const next = [];
      for (const prev of combos) {
        for (const item of vals) {
          next.push({ ...prev, [key]: item.value });
          if (next.length >= MAX_MATRIX_COMBOS) break;
        }
        if (next.length >= MAX_MATRIX_COMBOS) break;
      }
      combos = next;
    }
  }
  if (exclude.length > 0 && combos.length > 0) {
    combos = combos.filter((c) => !exclude.some((ex) => {
      for (const [ek, ev] of ex.entries()) if (c[ek] !== ev) return false;
      return ex.size > 0;
    }));
  }
  for (const inc of include) {
    if (combos.length >= MAX_MATRIX_COMBOS) break;
    const rec = Object.fromEntries([...inc.entries()].map(([k, v]) => [k, v.value]));
    const sharedKeys = dimKeys.filter((k) => Object.hasOwn(rec, k));
    let mergedAny = false;
    if (sharedKeys.length > 0 && combos.length > 0) {
      for (let i = 0; i < combos.length; i += 1) {
        if (sharedKeys.every((k) => combos[i][k] === rec[k])) {
          combos[i] = { ...combos[i], ...rec };
          mergedAny = true;
        }
      }
    }
    if (!mergedAny) combos.push(rec);
  }
  return combos;
}

function parseMatrixSeqRows(seqNode, doc, keepNodes) {
  const rows = [];
  for (const rawItem of seqNode.items) {
    const m = derefNode(rawItem, doc);
    if (m?.kind !== 'map') continue;
    const row = new Map();
    for (const e of getMapEntries(m, doc)) {
      if (keepNodes) {
        const sn = asStringScalarNode(e.value, doc);
        if (sn) row.set(e.key, { value: sn.value, line: sn.line || e.line, node: sn });
      } else {
        const sv = scalarText(derefNode(e.value, doc));
        if (sv !== null) row.set(e.key, sv);
      }
    }
    if (row.size) rows.push(row);
  }
  return rows;
}

function parseStrategy(stratEntry, doc) {
  if (!stratEntry) return null;
  const sMap = derefNode(stratEntry.value, doc);
  if (!sMap || sMap.kind !== 'map') return null;
  const ffVal = getVal(sMap, 'fail-fast', doc);
  const failFast = ffVal?.kind === 'scalar' ? ffVal.value : null;
  const mpEntry = getEntry(sMap, 'max-parallel', doc);
  const mpVal = mpEntry ? derefNode(mpEntry.value, doc) : null;
  const maxParallel = mpVal?.kind === 'scalar' ? mpVal.value : null;
  const maxParallelLine = mpEntry?.line ?? null;

  const matEntry = getEntry(sMap, 'matrix', doc);
  if (!matEntry) {
    return { line: stratEntry.line, node: sMap, failFast, maxParallel, maxParallelLine, matrix: null };
  }
  const matVal = derefNode(matEntry.value, doc);
  const dimensions = new Map(), dynamicExprs = [];
  let include = [], exclude = [], isDynamic = false;

  if (matVal?.kind === 'scalar') {
    isDynamic = true;
    dynamicExprs.push(...extractGhaExpressions(asStringScalarNode(matVal, doc)));
  } else if (matVal?.kind === 'map') {
    for (const me of getMapEntries(matVal, doc)) {
      const mv = derefNode(me.value, doc);
      if (me.key === 'include' && mv?.kind === 'seq') include = parseMatrixSeqRows(mv, doc, true);
      else if (me.key === 'exclude' && mv?.kind === 'seq') exclude = parseMatrixSeqRows(mv, doc, false);
      else if (mv?.kind === 'seq') {
        const items = mv.items.map((it) => asStringScalarNode(it, doc))
          .filter(Boolean)
          .map((sn) => ({ value: sn.value, line: sn.line || me.line, node: sn }));
        dimensions.set(me.key, items);
      } else if (mv?.kind === 'scalar') {
        const sn = asStringScalarNode(mv, doc);
        const exprs = sn ? extractGhaExpressions(sn) : [];
        if (exprs.length) { isDynamic = true; dynamicExprs.push(...exprs); }
        else if (sn?.value) dimensions.set(me.key, [{ value: sn.value, line: sn.line || me.line, node: sn }]);
      }
    }
  }
  const combinations = buildMatrixCombinations(dimensions, include, exclude);
  return {
    line: stratEntry.line, node: sMap, failFast, maxParallel, maxParallelLine,
    matrix: {
      line: matEntry.line, node: matVal, isDynamic, dynamicExprs,
      dimensions, include, exclude, combinations,
      fanout: Math.max(1, combinations.length),
    },
  };
}

const RUNNER_DIM_RE = /^(?:os|runner|runs[-_]?on|image|platform)$/i;

function expandMatrixRunsOn(matrix, dynamicExprs, line, addExp) {
  const matKeys = new Set();
  for (const ex of dynamicExprs) for (const mk of extractMatrixRefs(ex.inner)) matKeys.add(mk);
  const checkAll = matKeys.has('*');
  if (matKeys.size > 0 && !checkAll && matrix.combinations.length > 1) {
    const primaryKey = [...matKeys][0];
    for (const combo of matrix.combinations) {
      if (combo[primaryKey]) addExp(combo[primaryKey], line, true);
    }
  }
  for (const [dim, items] of matrix.dimensions.entries()) {
    if (checkAll || matKeys.has(dim) || RUNNER_DIM_RE.test(dim)) {
      for (const it of items) addExp(it.value, it.line, false);
    }
  }
  for (const incRow of matrix.include) {
    for (const [dim, it] of incRow.entries()) {
      if (checkAll || matKeys.has(dim) || RUNNER_DIM_RE.test(dim)) addExp(it.value, it.line, false);
    }
  }
}

function collectRunsOnTokens(runsOnEntry, doc, jobLine, matrix) {
  const labels = [], labelLines = [], dynamicExprs = [], rawParts = [];
  const line = runsOnEntry?.line ?? jobLine;
  const roNode = runsOnEntry ? derefNode(runsOnEntry.value, doc) : null;

  const ingestScalar = (sn, ln) => {
    const txt = sn ? sn.value.trim() : '';
    if (!txt) return;
    rawParts.push(txt);
    const exprs = extractGhaExpressions(sn);
    if (exprs.length) dynamicExprs.push(...exprs);
    else { labels.push(txt); labelLines.push({ label: txt, line: ln }); }
  };
  const ingestSeq = (seqNode) => {
    for (const rawIt of seqNode.items) {
      const sn = asStringScalarNode(rawIt, doc);
      ingestScalar(sn, sn?.line || line);
    }
  };

  if (roNode?.kind === 'scalar') ingestScalar(asStringScalarNode(roNode, doc), roNode.line || line);
  else if (roNode?.kind === 'seq') ingestSeq(roNode);
  else if (roNode?.kind === 'map') {
    const lblVal = getVal(roNode, 'labels', doc);
    if (lblVal?.kind === 'scalar') ingestScalar(asStringScalarNode(lblVal, doc), lblVal.line || line);
    else if (lblVal?.kind === 'seq') ingestSeq(lblVal);
    const grp = getStr(roNode, 'group', doc);
    if (grp) rawParts.push(`group:${grp}`);
  }

  const expanded = [...labels], uniqueExpanded = [...labels];
  const seenLbl = new Set(labels.map((l) => `${l}\0${line}`));
  const addExp = (val, ln, allowDupLeg = false) => {
    const v = String(val ?? '').trim();
    if (!v || v.includes('${{')) return;
    if (allowDupLeg || !expanded.includes(v)) expanded.push(v);
    if (!uniqueExpanded.includes(v)) uniqueExpanded.push(v);
    const k = `${v}\0${ln}`;
    if (!seenLbl.has(k)) { seenLbl.add(k); labelLines.push({ label: v, line: ln }); }
  };

  if (matrix) expandMatrixRunsOn(matrix, dynamicExprs, line, addExp);

  const effectiveLabels = labels.length > 0 ? labels : uniqueExpanded;
  const usesSlim = uniqueExpanded.some((l) => l.toLowerCase() === 'ubuntu-slim');
  return {
    labels: effectiveLabels, staticLabels: labels, matrixExpandedLabels: expanded,
    dynamicExprs, raw: rawParts.join(', '), usesSlim, line, labelLines, node: roNode ?? null,
  };
}

function parseNeedsList(needsEntry, doc) {
  if (!needsEntry) return [];
  const val = derefNode(needsEntry.value, doc);
  if (!val) return [];
  const out = [], seen = new Set();
  if (val.kind === 'scalar') {
    const id = scalarText(val)?.trim();
    if (id) out.push({ id, line: val.line || needsEntry.line });
    return out;
  }
  if (val.kind === 'seq') {
    for (const rawIt of val.items) {
      const it = derefNode(rawIt, doc);
      const id = scalarText(it)?.trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push({ id, line: it.line || needsEntry.line });
      }
    }
  }
  return out;
}

function parseJobOutputs(outputsEntry, doc) {
  const out = new Map();
  if (!outputsEntry) return out;
  const m = derefNode(outputsEntry.value, doc);
  for (const e of getMapEntries(m, doc)) {
    const sn = asStringScalarNode(e.value, doc);
    if (!sn) continue;
    const exprs = extractGhaExpressions(sn);
    const stepRefs = [];
    for (const ex of exprs) stepRefs.push(...extractStepOutputRefs(ex.inner));
    out.set(e.key, {
      name: e.key, valueRaw: sn.value, node: sn,
      exprs, stepRefs, line: sn.line || e.line,
    });
  }
  return out;
}

function parseJobServices(servicesEntry, doc) {
  const out = new Map();
  if (!servicesEntry) return out;
  const m = derefNode(servicesEntry.value, doc);
  for (const e of getMapEntries(m, doc)) {
    const sm = derefNode(e.value, doc);
    if (sm?.kind === 'scalar') {
      out.set(e.key, {
        name: e.key, image: scalarText(sm), options: null,
        volumes: [], ports: [], env: new Map(), line: e.line, node: sm,
      });
    } else if (sm?.kind === 'map') {
      out.set(e.key, {
        name: e.key,
        image: getStr(sm, 'image', doc),
        options: getStr(sm, 'options', doc),
        volumes: getSeqStrings(sm, 'volumes', doc),
        ports: getSeqStrings(sm, 'ports', doc),
        env: extractScalarMap(getVal(sm, 'env', doc), doc),
        line: e.line,
        node: sm,
      });
    }
  }
  return out;
}

function computeEmittedCheckNames(wfName, job) {
  const tpl = job.hasExplicitName ? job.rawNameTemplate : job.id;
  const combos = job.strategy?.matrix?.combinations ?? [];
  const baseNames = [];
  const addBase = (n) => { if (n && !baseNames.includes(n)) baseNames.push(n); };

  if (combos.length > 0 && (job.strategy?.matrix?.dimensions.size > 0 || job.strategy?.matrix?.include.length > 0)) {
    const hasMatrixExpr = /\$\{\{\s*matrix\./i.test(tpl);
    if (!hasMatrixExpr) addBase(tpl);
    for (const combo of combos) {
      if (hasMatrixExpr) {
        const expanded = tpl.replace(/\$\{\{\s*matrix\.([A-Za-z0-9_-]+)\s*\}\}/gi, (_, k) => combo[k] ?? '');
        addBase(expanded.trim());
      } else {
        const vals = Object.values(combo).filter((v) => v !== '');
        if (vals.length) addBase(`${tpl} (${vals.join(', ')})`);
      }
    }
  } else {
    addBase(tpl);
  }

  const all = [...baseNames];
  if (wfName) {
    for (const bn of baseNames) {
      const qualified = `${wfName} / ${bn}`;
      if (!all.includes(qualified)) all.push(qualified);
    }
  }
  return all;
}

function isJobPrEligible(wfTriggers, ifRaw, isDeployJob) {
  const hasPrTrig = [...wfTriggers.keys()].some((t) => PR_ELIGIBLE_TRIGS.has(t))
    || (wfTriggers.size === 1 && wfTriggers.has('workflow_call'));
  if (!hasPrTrig) return false;
  if (!ifRaw) return !isDeployJob;
  const s = ifRaw.trim();
  if (/^(?:\$\{\{\s*)?false(?:\s*\}\})?$/i.test(s)) return false;
  const mentionsPr = /pull_request|merge_group/i.test(s);
  if (!mentionsPr) {
    if (/github\.event_name\s*==\s*['"](?:push|schedule|release|workflow_dispatch|deployment)['"]/i.test(s)) {
      return false;
    }
    if (/github\.ref\s*==\s*['"]refs\/(?:heads\/(?:main|master|prod|release)|tags\/)/i.test(s)) {
      return false;
    }
    if (/startsWith\s*\(\s*github\.ref\s*,\s*['"]refs\/tags\//i.test(s)) return false;
  }
  return true;
}

function parseJobEnvironment(envEntry, doc) {
  if (!envEntry) return null;
  const ev = derefNode(envEntry.value, doc);
  if (ev?.kind === 'scalar' && ev.value !== null) {
    return { name: String(ev.value), url: null, line: envEntry.line, node: ev };
  }
  if (ev?.kind === 'map') {
    return {
      name: getStr(ev, 'name', doc) ?? '',
      url: getStr(ev, 'url', doc),
      line: envEntry.line, node: ev,
    };
  }
  return null;
}

function parseJobReusableTarget(uses, usesLine, rawLines, jobLine) {
  if (!uses) return null;
  const rawLine = usesLine ? (rawLines[usesLine - 1] ?? '') : '';
  const pu = parseActionUses(uses, rawLine);
  return {
    raw: uses, isLocal: Boolean(pu?.isLocal), localPath: pu?.localPath ?? null,
    repo: pu?.ownerRepo ?? null, path: pu?.repo ?? null, ref: pu?.ref ?? null,
    isShaPinned: Boolean(pu?.isSha), pinCommentVersion: pu?.pinCommentVersion ?? null,
    line: usesLine ?? jobLine,
  };
}

function parseJobSecrets(secEntry, doc) {
  const secVal = secEntry ? derefNode(secEntry.value, doc) : null;
  return {
    inherit: secVal?.kind === 'scalar' && /^inherit$/i.test(String(secVal.value ?? '').trim()),
    map: secVal?.kind === 'map' ? extractScalarMap(secVal, doc) : new Map(),
    line: secEntry?.line ?? null,
    node: secVal ?? null,
  };
}

function parseScalarBoolOrStr(val) {
  if (val?.kind !== 'scalar') return false;
  return typeof val.value === 'boolean' ? val.value : String(val.value ?? '');
}

function parseJobNode(jobEntry, doc, rawLines, wfCtx) {
  const id = jobEntry.key;
  const m = derefNode(jobEntry.value, doc);
  if (!m || m.kind !== 'map') return null;

  const explicitName = getStr(m, 'name', doc);
  const hasExplicitName = explicitName !== null && explicitName.trim() !== '';
  const rawNameTemplate = hasExplicitName ? explicitName : id;

  const needs = parseNeedsList(getEntry(m, 'needs', doc), doc);
  const ifEntry = getEntry(m, 'if', doc);
  const ifNode = ifEntry ? asStringScalarNode(ifEntry.value, doc) : null;
  const ifRaw = ifNode ? ifNode.value : null;
  const continueOnError = parseScalarBoolOrStr(getVal(m, 'continue-on-error', doc));

  const strategy = parseStrategy(getEntry(m, 'strategy', doc), doc);
  const runsOnEntry = getEntry(m, 'runs-on', doc);
  const runsOn = collectRunsOnTokens(runsOnEntry, doc, jobEntry.line, strategy?.matrix ?? null);

  const toEntry = getEntry(m, 'timeout-minutes', doc);
  const toVal = toEntry ? derefNode(toEntry.value, doc) : null;
  const timeoutMinutes = toVal?.kind === 'scalar' ? toVal.value : null;

  const jobPermEntry = getEntry(m, 'permissions', doc);
  const jobPermissions = jobPermEntry ? parsePermModel(jobPermEntry, doc, jobEntry.line) : null;
  const permissions = jobPermissions
    ? { ...jobPermissions, inherited: false }
    : { ...wfCtx.permissions, inherited: true };

  const environment = parseJobEnvironment(getEntry(m, 'environment', doc), doc);
  const defaults = parseDefaults(m, doc, wfCtx.defaults);
  const stepsEntry = getEntry(m, 'steps', doc);
  const steps = stepsEntry ? parseStepsList(stepsEntry.value, doc, rawLines, defaults) : [];

  const usesEntry = getEntry(m, 'uses', doc);
  const usesNode = usesEntry ? asStringScalarNode(usesEntry.value, doc) : null;
  const uses = usesNode ? usesNode.value.trim() : null;
  const usesLine = usesEntry ? (usesNode?.line || usesEntry.line) : null;
  const reusableTarget = parseJobReusableTarget(uses, usesLine, rawLines, jobEntry.line);

  const servicesEntry = getEntry(m, 'services', doc);
  const isDeployJob = DEPLOY_RE.test(id)
    || (hasExplicitName && DEPLOY_RE.test(rawNameTemplate))
    || Boolean(environment?.name && DEPLOY_RE.test(environment.name));

  const job = new JobNode({
    id, name: rawNameTemplate, rawNameTemplate, hasExplicitName,
    node: m, keyNode: jobEntry.keyNode, line: jobEntry.line, endLine: jobEntry.line,
    needs, needsIds: needs.map((n) => n.id),
    ifRaw, ifNode, ifLine: ifEntry?.line ?? null, continueOnError,
    runsOn, timeoutMinutes, timeoutLine: toEntry?.line ?? null,
    permissions, jobPermissions,
    concurrency: parseConcurrency(getEntry(m, 'concurrency', doc), doc),
    environment, env: extractScalarMap(getVal(m, 'env', doc), doc),
    defaults, outputs: parseJobOutputs(getEntry(m, 'outputs', doc), doc),
    isReusableCall: Boolean(uses) && steps.length === 0,
    uses, usesLine, reusableTarget,
    with: extractScalarMap(getVal(m, 'with', doc), doc),
    secrets: parseJobSecrets(getEntry(m, 'secrets', doc), doc),
    strategy, services: parseJobServices(servicesEntry, doc),
    servicesLine: servicesEntry?.line ?? null,
    emittedCheckNames: [], isAggregatorGate: false, isBridgeStub: false,
    isDeployJob, isPrEligible: isJobPrEligible(wfCtx.triggers, ifRaw, isDeployJob),
    steps,
  });
  job.emittedCheckNames = computeEmittedCheckNames(wfCtx.name, job);
  return job;
}

function tryExtractUpstreamJsonTexts(upJob, outName) {
  const candidates = [];
  const outSpec = upJob.outputs.get(outName);
  const targetStepIds = new Set((outSpec?.stepRefs ?? []).map((r) => r.stepId));
  const targetKeys = new Set((outSpec?.stepRefs ?? []).map((r) => r.outputName));
  for (const step of upJob.steps) {
    if (!step.run) continue;
    if (targetStepIds.size > 0 && step.id && !targetStepIds.has(step.id)) continue;
    for (const w of extractGithubFileWrites(step.run)) {
      if (w.target === 'GITHUB_OUTPUT' && (targetKeys.size === 0 || targetKeys.has('*') || targetKeys.has(w.key))) {
        candidates.push(w.valueSpan);
      }
    }
    candidates.push(step.run);
  }
  return candidates;
}

function ingestDynamicJsonIntoJob(job, parsed, fallbackText) {
  const mat = job.strategy?.matrix;
  if (!mat) return;
  const line = job.runsOn.line || mat.line;
  const addDimVal = (dim, val) => {
    const s = String(val ?? '').trim();
    if (!s) return;
    if (!mat.dimensions.has(dim)) mat.dimensions.set(dim, []);
    const list = mat.dimensions.get(dim);
    if (!list.some((x) => x.value === s)) list.push({ value: s, line, node: null });
  };
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (typeof item === 'string') addDimVal('os', item);
      else if (item && typeof item === 'object') {
        for (const [k, v] of Object.entries(item)) {
          if (typeof v === 'string') addDimVal(k, v);
        }
      }
    }
  } else if (parsed && typeof parsed === 'object') {
    for (const [k, v] of Object.entries(parsed)) {
      if (k === 'include' && Array.isArray(v)) {
        for (const incObj of v) {
          if (!incObj || typeof incObj !== 'object') continue;
          const row = new Map();
          for (const [ik, iv] of Object.entries(incObj)) {
            if (iv !== null && iv !== undefined) row.set(ik, { value: String(iv), line, node: null });
          }
          if (row.size) mat.include.push(row);
        }
      } else if (Array.isArray(v)) {
        for (const elem of v) if (typeof elem === 'string' || typeof elem === 'number') addDimVal(k, elem);
      }
    }
  } else if (fallbackText) {
    RUNNER_LITERAL_RE.lastIndex = 0;
    for (let m; (m = RUNNER_LITERAL_RE.exec(fallbackText)) !== null;) addDimVal('os', m[1]);
  }
}

function resolveDynamicMatrices(jobs, wfName) {
  for (const job of jobs.values()) {
    const mat = job.strategy?.matrix;
    if (!mat || !mat.isDynamic || !mat.dynamicExprs.length) continue;
    let mutated = false;
    for (const ex of mat.dynamicExprs) {
      for (const nr of extractNeedsOutputRefs(ex.inner)) {
        const upJob = jobs.get(nr.jobId);
        if (!upJob) continue;
        for (const txt of tryExtractUpstreamJsonTexts(upJob, nr.outputName)) {
          let parsed = null;
          const clean = txt.trim().replace(/\\"/g, '"');
          const jsonMatch = clean.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
          if (jsonMatch) {
            try { parsed = JSON.parse(jsonMatch[1]); } catch { parsed = null; }
          }
          ingestDynamicJsonIntoJob(job, parsed, txt);
          mutated = true;
        }
      }
    }
    if (!mutated) continue;
    mat.combinations = buildMatrixCombinations(mat.dimensions, mat.include, mat.exclude);
    mat.fanout = Math.max(1, mat.combinations.length);
    for (const [dim, items] of mat.dimensions.entries()) {
      if (/^(?:os|runner|runs[-_]?on|image|platform)$/i.test(dim)) {
        for (const it of items) {
          if (!job.runsOn.matrixExpandedLabels.includes(it.value)) {
            job.runsOn.matrixExpandedLabels.push(it.value);
            job.runsOn.labelLines.push({ label: it.value, line: it.line });
          }
        }
      }
    }
    for (const inc of mat.include) {
      for (const [dim, it] of inc.entries()) {
        if (/^(?:os|runner|runs[-_]?on|image|platform)$/i.test(dim)) {
          if (!job.runsOn.matrixExpandedLabels.includes(it.value)) {
            job.runsOn.matrixExpandedLabels.push(it.value);
            job.runsOn.labelLines.push({ label: it.value, line: it.line });
          }
        }
      }
    }
    job.runsOn.usesSlim = job.runsOn.matrixExpandedLabels.some((l) => l.toLowerCase() === 'ubuntu-slim');
    job.emittedCheckNames = computeEmittedCheckNames(wfName, job);
  }
}

function normalizeAdjacency(wfOrJobs) {
  const src = wfOrJobs?.jobs instanceof Map ? wfOrJobs.jobs : wfOrJobs;
  const ids = [], needsByJob = new Map();
  if (src instanceof Map) {
    for (const [id, j] of src.entries()) {
      ids.push(id);
      const rawNeeds = Array.isArray(j?.needs) ? j.needs : (Array.isArray(j) ? j : []);
      needsByJob.set(id, rawNeeds.map((n) => (typeof n === 'string' ? { id: n, line: j?.line ?? 1 } : n)));
    }
  } else if (Array.isArray(src)) {
    for (const j of src) {
      if (!j?.id) continue;
      ids.push(j.id);
      const rawNeeds = Array.isArray(j.needs) ? j.needs : (Array.isArray(j.needsIds) ? j.needsIds : []);
      needsByJob.set(j.id, rawNeeds.map((n) => (typeof n === 'string' ? { id: n, line: j.line ?? 1 } : n)));
    }
  } else if (src && typeof src === 'object') {
    for (const [id, j] of Object.entries(src)) {
      ids.push(id);
      const rawNeeds = Array.isArray(j?.needs) ? j.needs : (Array.isArray(j) ? j : []);
      needsByJob.set(id, rawNeeds.map((n) => (typeof n === 'string' ? { id: n, line: 1 } : n)));
    }
  }
  return { ids, idSet: new Set(ids), needsByJob };
}

function shortestCycleInScc(startId, sccSet, succs) {
  const queue = [[startId]];
  const visited = new Set([startId]);
  while (queue.length > 0) {
    const pathArr = queue.shift();
    const cur = pathArr[pathArr.length - 1];
    for (const nxt of succs.get(cur) ?? []) {
      if (!sccSet.has(nxt)) continue;
      if (nxt === startId) return [...pathArr, startId];
      if (!visited.has(nxt)) {
        visited.add(nxt);
        queue.push([...pathArr, nxt]);
      }
    }
  }
  return [startId, startId];
}

export function findDagCycles(wfOrJobs) {
  const { ids, idSet, needsByJob } = normalizeAdjacency(wfOrJobs);
  const succs = new Map(ids.map((id) => [id, []]));
  const edgeLine = new Map();
  for (const id of ids) {
    for (const n of needsByJob.get(id) ?? []) {
      if (!idSet.has(n.id)) continue;
      succs.get(n.id).push(id);
      edgeLine.set(`${n.id}\0${id}`, n.line ?? 1);
    }
  }

  let index = 0;
  const idxMap = new Map(), lowMap = new Map(), onStack = new Set(), stack = [], cycles = [];
  const orderIdx = new Map(ids.map((id, i) => [id, i]));

  const strongConnect = (v) => {
    idxMap.set(v, index);
    lowMap.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of succs.get(v) ?? []) {
      if (!idxMap.has(w)) {
        strongConnect(w);
        lowMap.set(v, Math.min(lowMap.get(v), lowMap.get(w)));
      } else if (onStack.has(w)) {
        lowMap.set(v, Math.min(lowMap.get(v), idxMap.get(w)));
      }
    }
    if (lowMap.get(v) === idxMap.get(v)) {
      const scc = [];
      for (;;) {
        const w = stack.pop();
        onStack.delete(w);
        scc.push(w);
        if (w === v) break;
      }
      const hasSelf = scc.length === 1 && (succs.get(v) ?? []).includes(v);
      if (scc.length > 1 || hasSelf) {
        scc.sort((a, b) => orderIdx.get(a) - orderIdx.get(b));
        const sccSet = new Set(scc);
        const cyclePath = hasSelf ? [v, v] : shortestCycleInScc(scc[0], sccSet, succs);
        const lines = [];
        for (let i = 0; i < cyclePath.length - 1; i += 1) {
          const ln = edgeLine.get(`${cyclePath[i]}\0${cyclePath[i + 1]}`);
          if (ln) lines.push(ln);
        }
        cycles.push({ scc, cyclePath, line: minOf(lines, 1), lines });
      }
    }
  };

  for (const id of ids) if (!idxMap.has(id)) strongConnect(id);
  cycles.sort((a, b) => orderIdx.get(a.scc[0]) - orderIdx.get(b.scc[0]));
  return cycles;
}

export function topoOrder(wfOrJobs) {
  if (wfOrJobs instanceof WorkflowGraph && Array.isArray(wfOrJobs.dag?.topoOrder)) {
    return [...wfOrJobs.dag.topoOrder];
  }
  const { ids, idSet, needsByJob } = normalizeAdjacency(wfOrJobs);
  const cycles = findDagCycles(wfOrJobs);
  const cyclic = new Set(cycles.flatMap((c) => c.scc));
  const validIds = ids.filter((id) => !cyclic.has(id));
  const validSet = new Set(validIds);
  const inDeg = new Map(validIds.map((id) => [id, 0]));
  const succs = new Map(validIds.map((id) => [id, []]));
  const orderIdx = new Map(validIds.map((id, i) => [id, i]));

  for (const id of validIds) {
    for (const n of needsByJob.get(id) ?? []) {
      if (idSet.has(n.id) && validSet.has(n.id)) {
        succs.get(n.id).push(id);
        inDeg.set(id, inDeg.get(id) + 1);
      }
    }
  }
  const ready = validIds.filter((id) => inDeg.get(id) === 0);
  const out = [];
  while (ready.length > 0) {
    ready.sort((a, b) => orderIdx.get(a) - orderIdx.get(b));
    const u = ready.shift();
    out.push(u);
    for (const v of succs.get(u)) {
      const nextDeg = inDeg.get(v) - 1;
      inDeg.set(v, nextDeg);
      if (nextDeg === 0) ready.push(v);
    }
  }
  return out;
}

function inspectGateStepsSoundness(job) {
  let checksNeeds = false, hasFailPath = false;
  if (job.ifRaw && checksNeedsResult(job.ifRaw)) checksNeeds = true;
  for (const step of job.steps) {
    if (step.parsedUses?.repo && KNOWN_GATE_ACTION_RE.test(step.parsedUses.repo)) {
      return { checksNeeds: true, hasFailPath: true };
    }
    if (step.ifRaw && checksNeedsResult(step.ifRaw)) checksNeeds = true;
    if (step.ifNode) {
      for (const ex of extractGhaExpressions(step.ifNode)) {
        if (checksNeedsResult(ex.inner)) checksNeeds = true;
      }
    }
    for (const envNode of step.env.values()) {
      for (const ex of extractGhaExpressions(envNode)) {
        if (checksNeedsResult(ex.inner)) checksNeeds = true;
      }
    }
    for (const withNode of step.with.values()) {
      for (const ex of extractGhaExpressions(withNode)) {
        if (checksNeedsResult(ex.inner)) checksNeeds = true;
      }
    }
    if (step.runNode) {
      for (const ex of extractGhaExpressions(step.runNode)) {
        if (checksNeedsResult(ex.inner)) checksNeeds = true;
      }
      if (FAIL_CMD_RE.test(step.run) || (checksNeeds && FAIL_CMP_RE.test(step.run))) {
        hasFailPath = true;
      }
    }
    const scriptNode = step.with.get('script');
    if (scriptNode && FAIL_CMD_RE.test(scriptNode.value)) hasFailPath = true;
  }
  return { checksNeeds, hasFailPath };
}

function computeAncestors(startId, preds) {
  const seen = new Set(), stack = [...(preds.get(startId) ?? [])];
  while (stack.length > 0) {
    const u = stack.pop();
    if (u !== startId && !seen.has(u)) {
      seen.add(u);
      for (const p of preds.get(u) ?? []) stack.push(p);
    }
  }
  return seen;
}

function detectAndAnalyzeGates(jobs, preds, succs, wfTriggers) {
  const hasPrTrig = [...wfTriggers.keys()].some((t) => PR_ELIGIBLE_TRIGS.has(t));
  const candidates = [];

  for (const job of jobs.values()) {
    if (job.isDeployJob) continue;
    const explicitGateName = GATE_EXPLICIT_RE.test(job.id)
      || (job.hasExplicitName && GATE_EXPLICIT_RE.test(job.name));
    const hasAlways = Boolean(job.ifRaw && callsAlways(job.ifRaw));
    const isSink = (succs.get(job.id)?.length ?? 0) === 0;
    const hasCheckout = job.steps.some((s) => s.parsedUses?.ownerRepo === 'actions/checkout');
    const nonGateSink = NON_GATE_SINK_RE.test(`${job.id} ${job.name}`);

    if (explicitGateName) {
      job.isAggregatorGate = true;
      candidates.push(job);
    } else if (hasAlways && isSink && !hasCheckout && !nonGateSink && job.needsIds.length >= 1) {
      if (job.needsIds.length >= 2 || jobs.size === 2) {
        job.isAggregatorGate = true;
        candidates.push(job);
      } else {
        const { checksNeeds, hasFailPath } = inspectGateStepsSoundness(job);
        if (checksNeeds && hasFailPath) job.isBridgeStub = true;
        else { job.isAggregatorGate = true; candidates.push(job); }
      }
    }
  }

  return candidates.map((gate) => {
    const hasAlways = Boolean(gate.ifRaw && callsAlways(gate.ifRaw));
    const { checksNeeds, hasFailPath } = inspectGateStepsSoundness(gate);
    const ancestors = computeAncestors(gate.id, preds);
    const coveredJobs = [...ancestors];
    const hasConditionalUpstream = coveredJobs.some((uid) => Boolean(jobs.get(uid)?.ifRaw));
    const hasNotCancelled = Boolean(gate.ifRaw && /!\s*cancelled\s*\(\s*\)/i.test(gate.ifRaw));
    const risksSkipHang = !hasAlways && !hasNotCancelled && (hasConditionalUpstream || gate.needsIds.length > 0);
    const isVacuous = (hasAlways || /^\s*(?:\$\{\{\s*)?true(?:\s*\}\})?\s*$/i.test(gate.ifRaw ?? ''))
      && (!checksNeeds || !hasFailPath);

    const missingJobs = [];
    if (hasPrTrig) {
      for (const other of jobs.values()) {
        if (other.id === gate.id || other.isAggregatorGate || other.isBridgeStub || other.isDeployJob) continue;
        if (other.isPrEligible && !ancestors.has(other.id)) missingJobs.push(other.id);
      }
    }
    return {
      jobId: gate.id, name: gate.name, line: gate.line, ifLine: gate.ifLine,
      hasAlways, checksNeeds, hasFailPath, isVacuous,
      hasConditionalUpstream, risksSkipHang,
      coveredJobs, missingJobs, isComplete: missingJobs.length === 0,
    };
  });
}

function findUnreachableJobs(jobs, wfTriggers) {
  const unreachable = [];
  const trigNames = new Set(wfTriggers.keys());
  const canCheckEvents = trigNames.size > 0 && !trigNames.has('workflow_call');
  for (const job of jobs.values()) {
    if (!job.ifRaw) continue;
    const s = job.ifRaw.trim();
    if (/^(?:\$\{\{\s*)?false(?:\s*\}\})?$/i.test(s)) {
      unreachable.push({ jobId: job.id, reason: 'constant_if_false', line: job.ifLine ?? job.line });
      continue;
    }
    if (canCheckEvents && !/!=/.test(s)) {
      const evMatches = [...s.matchAll(/github\.event_name\s*==\s*['"]([A-Za-z0-9_]+)['"]/gi)];
      if (evMatches.length > 0 && evMatches.every((m) => !trigNames.has(m[1].toLowerCase()))) {
        unreachable.push({ jobId: job.id, reason: 'event_not_in_triggers', line: job.ifLine ?? job.line });
      }
    }
  }
  return unreachable;
}

function buildWorkflowDag(jobs, wfTriggers) {
  const ids = [...jobs.keys()];
  const preds = new Map(ids.map((id) => [id, []]));
  const succs = new Map(ids.map((id) => [id, []]));
  const edges = [], danglingNeeds = [];

  for (const job of jobs.values()) {
    for (const n of job.needs) {
      if (!jobs.has(n.id)) {
        danglingNeeds.push({ jobId: job.id, missingId: n.id, line: n.line });
      } else {
        edges.push({ from: n.id, to: job.id, line: n.line });
        preds.get(job.id).push(n.id);
        succs.get(n.id).push(job.id);
      }
    }
  }

  const cycles = findDagCycles(jobs);
  const order = topoOrder(jobs);
  const levels = new Map();
  for (const id of order) {
    const pLvls = (preds.get(id) ?? []).map((p) => levels.get(p) ?? 0);
    levels.set(id, pLvls.length ? 1 + maxOf(pLvls, 0) : 0);
  }
  const articulationJobs = order.filter((id) => (succs.get(id)?.length ?? 0) >= 2);
  const unreachableJobs = findUnreachableJobs(jobs, wfTriggers);
  const gates = detectAndAnalyzeGates(jobs, preds, succs, wfTriggers);

  return {
    topoOrder: order, edges, preds, succs, levels,
    danglingNeeds, cycles, unreachableJobs, articulationJobs, gates,
  };
}

export function parseWorkflowGraph(file, content, opts = {}) {
  const relFile = normRel(file);
  const decoded = decodeYamlBuffer(content);
  const rawLines = decoded.split('\n');
  const stream = parseYamlStream(decoded, opts);
  const doc = stream.documents.find((d) => d.root?.kind === 'map') ?? stream.documents[0] ?? {
    kind: 'document', root: null, anchors: new Map(), errors: stream.errors,
    duplicateKeyWarnings: [], directives: [], bom: stream.bom, line: 1,
  };

  const root = doc.root?.kind === 'map' ? doc.root : null;
  const explicitName = root ? getStr(root, 'name', doc) : null;
  const hasExplicitName = explicitName !== null && explicitName.trim() !== '';
  const fallbackName = path.posix.basename(relFile, path.posix.extname(relFile));
  const name = hasExplicitName ? explicitName.trim() : fallbackName;

  const triggers = parseTriggers(root ? getEntry(root, 'on', doc) : null, doc);
  const triggerNames = [...triggers.keys()];
  const trustClass = classifyTrust(triggers);
  const permissions = parsePermModel(root ? getEntry(root, 'permissions', doc) : null, doc, doc.line || 1);
  const concurrency = parseConcurrency(root ? getEntry(root, 'concurrency', doc) : null, doc);
  const env = root ? extractScalarMap(getVal(root, 'env', doc), doc) : new Map();
  const defaults = root ? parseDefaults(root, doc) : { runShell: null, workingDirectory: null };

  const jobs = new Map();
  const jobsNode = root ? getVal(root, 'jobs', doc) : null;
  const jobEntries = getMapEntries(jobsNode, doc);
  const wfCtx = { name, triggers, permissions, defaults };
  const parsedJobs = [];
  for (const je of jobEntries) {
    const jn = parseJobNode(je, doc, rawLines, wfCtx);
    if (jn) { jobs.set(jn.id, jn); parsedJobs.push(jn); }
  }
  const endLine = rawLines.at(-1) === '' ? Math.max(1, rawLines.length - 1) : Math.max(1, rawLines.length);
  for (let i = 0; i < parsedJobs.length; i += 1) {
    const nextLine = i + 1 < parsedJobs.length ? parsedJobs[i + 1].line - 1 : endLine;
    parsedJobs[i].endLine = Math.max(parsedJobs[i].line, nextLine);
  }

  resolveDynamicMatrices(jobs, name);
  const dag = buildWorkflowDag(jobs, triggers);

  const pushTrig = triggers.get('push');
  const tagOnlyRelease = Boolean(
    pushTrig && pushTrig.tags.length > 0 && pushTrig.branches.length === 0 && !triggers.has('pull_request'),
  );
  const isDeployWorkflow = DEPLOY_RE.test(path.posix.basename(relFile))
    || (hasExplicitName && DEPLOY_RE.test(name))
    || triggers.has('release')
    || triggers.has('deployment')
    || tagOnlyRelease
    || parsedJobs.some((j) => j.isDeployJob);

  return new WorkflowGraph({
    file: relFile, name, hasExplicitName, line: doc.line || 1, endLine,
    rawContent: decoded, rawLines, doc, documents: stream.documents,
    triggers, triggerNames, trustClass, isDeployWorkflow,
    permissions, concurrency, env, defaults, jobs, dag,
  });
}

export function parseCompositeGraph(file, content, opts = {}) {
  const relFile = normRel(file);
  const decoded = decodeYamlBuffer(content);
  const rawLines = decoded.split('\n');
  const stream = parseYamlStream(decoded, opts);
  const doc = stream.documents.find((d) => d.root?.kind === 'map') ?? stream.documents[0] ?? {
    kind: 'document', root: null, anchors: new Map(), errors: stream.errors,
    duplicateKeyWarnings: [], directives: [], bom: stream.bom, line: 1,
  };
  const root = doc.root?.kind === 'map' ? doc.root : null;
  const name = (root ? getStr(root, 'name', doc) : null) ?? path.posix.basename(path.posix.dirname(relFile));
  const description = root ? getStr(root, 'description', doc) : null;

  const inputs = new Map(), outputs = new Map();
  for (const e of getMapEntries(root ? getVal(root, 'inputs', doc) : null, doc)) {
    const m = derefNode(e.value, doc);
    const reqVal = getVal(m, 'required', doc);
    const defNode = asStringScalarNode(getVal(m, 'default', doc), doc);
    inputs.set(e.key, {
      name: e.key,
      description: getStr(m, 'description', doc),
      required: reqVal?.kind === 'scalar' && reqVal.value === true,
      defaultVal: defNode ? defNode.value : null,
      defaultNode: defNode,
      line: e.line,
    });
  }

  const runsNode = root ? getVal(root, 'runs', doc) : null;
  const using = getStr(runsNode, 'using', doc) ?? '';
  const isComposite = /^composite$/i.test(using.trim());
  const steps = isComposite
    ? parseStepsList(getVal(runsNode, 'steps', doc), doc, rawLines, null)
    : [];

  for (const e of getMapEntries(root ? getVal(root, 'outputs', doc) : null, doc)) {
    const m = derefNode(e.value, doc);
    const valEntry = getEntry(m, 'value', doc);
    const vNode = valEntry ? asStringScalarNode(valEntry.value, doc) : asStringScalarNode(m, doc);
    const exprs = vNode ? extractGhaExpressions(vNode) : [];
    const stepRefs = [];
    for (const ex of exprs) stepRefs.push(...extractStepOutputRefs(ex.inner));
    outputs.set(e.key, {
      name: e.key, valueRaw: vNode ? vNode.value : '', valueNode: vNode,
      exprs, stepRefs, line: valEntry?.line ?? e.line,
    });
  }
  const endLine = rawLines.at(-1) === '' ? Math.max(1, rawLines.length - 1) : Math.max(1, rawLines.length);

  return new CompositeGraph({
    file: relFile, dir: path.posix.dirname(relFile), name, description,
    using, isComposite, line: doc.line || 1, endLine,
    rawContent: decoded, rawLines, doc, documents: stream.documents,
    inputs, outputs, steps,
  });
}

function stampCloneAst(node, doc, lineOverride, fromReference = false, stack = new Set()) {
  const t = derefNode(node, doc);
  if (!t || stack.has(t)) return null;
  if (t.kind === 'scalar') {
    return { ...t, line: lineOverride ?? t.line, fromReference };
  }
  stack.add(t);
  if (t.kind === 'seq') {
    const items = t.items.map((it) => stampCloneAst(it, doc, lineOverride, fromReference, stack)).filter(Boolean);
    stack.delete(t);
    return { ...t, line: lineOverride ?? t.line, fromReference, items };
  }
  if (t.kind === 'map') {
    const entries = getMapEntries(t, doc).map((e) => ({
      ...e,
      line: lineOverride ?? e.line,
      fromReference,
      value: stampCloneAst(e.value, doc, lineOverride, fromReference, stack),
    }));
    stack.delete(t);
    return {
      kind: 'map', style: t.style, line: lineOverride ?? t.line, tag: null, anchor: null,
      fromReference, entries, duplicateEntries: [], resolved: entries,
    };
  }
  stack.delete(t);
  return null;
}

function resolveGitLabReferences(node, rootMap, doc, visiting = new Set()) {
  const t = derefNode(node, doc);
  if (!t) return null;
  if (t.tag === '!reference' && t.kind === 'seq') {
    const segs = getSeqStrings(t, doc);
    if (segs.length < 2) return null;
    const refKey = segs.join('\0');
    if (visiting.has(refKey)) return null;
    visiting.add(refKey);
    let target = getVal(rootMap, segs[0], doc);
    for (let i = 1; i < segs.length && target; i += 1) target = getVal(target, segs[i], doc);
    const resolved = resolveGitLabReferences(target, rootMap, doc, visiting);
    visiting.delete(refKey);
    return stampCloneAst(resolved, doc, t.line, true);
  }
  if (t.kind === 'seq') {
    const items = [];
    for (const rawIt of t.items) {
      const it = derefNode(rawIt, doc);
      const isRef = it?.tag === '!reference' && it?.kind === 'seq';
      const res = resolveGitLabReferences(it, rootMap, doc, visiting);
      if (!res) continue;
      if (isRef && res.kind === 'seq') items.push(...res.items);
      else items.push(res);
    }
    return { ...t, items };
  }
  if (t.kind === 'map') {
    const entries = getMapEntries(t, doc).map((e) => ({
      ...e,
      value: resolveGitLabReferences(e.value, rootMap, doc, visiting),
    }));
    return {
      ...t, entries, resolved: entries,
    };
  }
  return t;
}

function deepMergeGitLabMaps(baseMap, overMap, doc) {
  if (!baseMap || baseMap.kind !== 'map') return overMap;
  if (!overMap || overMap.kind !== 'map') return baseMap;
  const byKey = new Map();
  const order = [];
  for (const be of getMapEntries(baseMap, doc)) {
    order.push(be.key);
    byKey.set(be.key, { ...be, inherited: true });
  }
  for (const oe of getMapEntries(overMap, doc)) {
    if (oe.key === 'extends') continue;
    if (!byKey.has(oe.key)) order.push(oe.key);
    const prev = byKey.get(oe.key);
    const pv = prev ? derefNode(prev.value, doc) : null;
    const ov = derefNode(oe.value, doc);
    if (pv?.kind === 'map' && ov?.kind === 'map') {
      byKey.set(oe.key, { ...oe, value: deepMergeGitLabMaps(pv, ov, doc), inherited: Boolean(oe.inherited) });
    } else {
      byKey.set(oe.key, oe);
    }
  }
  const entries = order.map((k) => byKey.get(k));
  return {
    kind: 'map', style: overMap.style ?? 'block', line: overMap.line,
    tag: null, anchor: null, entries, duplicateEntries: overMap.duplicateEntries ?? [], resolved: entries,
  };
}

function extractGlCacheEntries(cacheEntry, doc, inheritedDefault = false) {
  if (!cacheEntry) return [];
  const val = derefNode(cacheEntry.value, doc);
  if (!val || (val.kind === 'scalar' && val.value === null)) return [];
  const maps = val.kind === 'seq'
    ? val.items.map((it) => derefNode(it, doc)).filter((x) => x?.kind === 'map')
    : (val.kind === 'map' ? [val] : []);
  return maps.map((cm) => {
    const keyVal = getVal(cm, 'key', doc);
    const filesSeq = keyVal?.kind === 'map' ? getSeqStrings(keyVal, 'files', doc) : [];
    const policy = (getStr(cm, 'policy', doc) ?? 'pull-push').trim().toLowerCase();
    const paths = getSeqStrings(cm, 'paths', doc);
    return {
      line: cm.line || cacheEntry.line,
      keyHasFiles: filesSeq.length > 0,
      keyFiles: filesSeq,
      policy,
      isPullOnly: policy === 'pull',
      paths,
      inherited: inheritedDefault || Boolean(cacheEntry.inherited),
      fromReference: Boolean(cm.fromReference || cacheEntry.fromReference),
      node: cm,
    };
  });
}

function parseGitLabNeeds(needsEntry, doc) {
  if (!needsEntry) return [];
  const val = derefNode(needsEntry.value, doc);
  if (!val) return [];
  const items = val.kind === 'seq' ? val.items : [val];
  const out = [], seen = new Set();
  for (const rawIt of items) {
    const it = derefNode(rawIt, doc);
    let id = null, line = it?.line || needsEntry.line, optional = false;
    if (it?.kind === 'scalar') id = scalarText(it)?.trim();
    else if (it?.kind === 'map') {
      id = getStr(it, 'job', doc)?.trim();
      optional = getVal(it, 'optional', doc)?.value === true;
    }
    if (id && !seen.has(id)) { seen.add(id); out.push({ id, line, optional }); }
  }
  return out;
}

function inspectGlRules(rulesNode, doc) {
  const seq = derefNode(rulesNode, doc);
  if (!seq || seq.kind !== 'seq') return { hasRules: false, hasRulesChanges: false };
  let hasRulesChanges = false;
  for (const rawIt of seq.items) {
    const rm = derefNode(rawIt, doc);
    if (rm?.kind === 'map' && getEntry(rm, 'changes', doc)) hasRulesChanges = true;
  }
  return { hasRules: seq.items.length > 0, hasRulesChanges };
}

function buildGitLabJobRecord(e, eff, rawBlocks, doc, nextLine, defaults) {
  const rawMap = derefNode(e.value, doc);
  const extendsIds = getSeqStrings(rawMap, 'extends', doc);
  const stage = getStr(eff, 'stage', doc) ?? 'test';
  const needs = parseGitLabNeeds(getEntry(eff, 'needs', doc), doc);
  const intVal = getVal(eff, 'interruptible', doc);
  const interruptible = intVal?.kind === 'scalar' ? intVal.value === true : defaults.defaultInterruptible;
  const { hasRules, hasRulesChanges } = inspectGlRules(getVal(eff, 'rules', doc), doc);

  const effCacheEntry = getEntry(eff, 'cache', doc);
  const rawCacheVal = effCacheEntry ? derefNode(effCacheEntry.value, doc) : null;
  const cacheDisabled = Boolean(effCacheEntry && (
    (rawCacheVal?.kind === 'scalar' && rawCacheVal.value === null)
    || (rawCacheVal?.kind === 'seq' && rawCacheVal.items.length === 0)
  ));
  const cacheEntries = cacheDisabled
    ? []
    : (effCacheEntry ? extractGlCacheEntries(effCacheEntry, doc, false) : defaults.globalCacheEntries);

  const artEntry = getEntry(eff, 'artifacts', doc);
  const artMap = artEntry ? derefNode(artEntry.value, doc) : null;
  const artifacts = artMap?.kind === 'map' ? {
    present: true, line: artEntry.line,
    hasExpireIn: Boolean(getEntry(artMap, 'expire_in', doc)),
    expireIn: getStr(artMap, 'expire_in', doc),
    inherited: Boolean(artEntry.inherited), node: artMap,
  } : null;

  return {
    id: e.key, line: e.line, endLine: Math.max(e.line, nextLine),
    stage, extendsIds, hasExtends: extendsIds.length > 0,
    hasExplicitNeeds: Boolean(getEntry(eff, 'needs', doc)),
    needs, needsIds: needs.map((n) => n.id),
    interruptible, hasRules, hasRulesChanges,
    script: getSeqStrings(eff, 'script', doc),
    cacheDisabled,
    hasExplicitCache: Boolean(getEntry(rawBlocks.get(e.key)?.node, 'cache', doc)),
    cacheEntries, artifacts, rawNode: rawMap, effectiveNode: eff,
  };
}

export function parseGitLabGraph(file, content, opts = {}) {
  const relFile = normRel(file);
  const decoded = decodeYamlBuffer(content);
  const rawLines = decoded.split('\n');
  const stream = parseYamlStream(decoded, opts);
  const doc = stream.documents.find((d) => d.root?.kind === 'map') ?? stream.documents[0] ?? {
    kind: 'document', root: null, anchors: new Map(), errors: stream.errors,
    duplicateKeyWarnings: [], directives: [], bom: stream.bom, line: 1,
  };
  const root = doc.root?.kind === 'map' ? doc.root : null;
  if (!root) {
    return new GitLabGraph({
      file: relFile, rawContent: decoded, rawLines, doc, documents: stream.documents,
      stages: [], stagesLine: 1, defaultInterruptible: false, globalCacheEntries: [],
      templates: new Map(), jobs: new Map(), extendsCycles: [],
      dag: { topoOrder: [], edges: [], danglingNeeds: [], cycles: [] },
    });
  }

  const stagesEntry = getEntry(root, 'stages', doc);
  const stages = stagesEntry ? getSeqStrings(stagesEntry.value, doc) : [];
  const rawBlocks = new Map();
  for (const e of getMapEntries(root, doc)) {
    rawBlocks.set(e.key, { entry: e, node: resolveGitLabReferences(e.value, root, doc) });
  }

  const defaultBlock = rawBlocks.get('default')?.node;
  const defaultInterruptible = getVal(defaultBlock, 'interruptible', doc)?.value === true;
  const topCache = rawBlocks.get('cache');
  const globalCacheEntry = getEntry(defaultBlock, 'cache', doc)
    ?? (topCache ? { ...topCache.entry, value: topCache.node } : null);
  const globalCacheEntries = extractGlCacheEntries(globalCacheEntry, doc, true);

  const resolvedMemo = new Map(), extendsCycles = [];
  const resolveExtends = (key, stack = []) => {
    if (resolvedMemo.has(key)) return resolvedMemo.get(key);
    const blk = rawBlocks.get(key);
    if (!blk || blk.node?.kind !== 'map') return blk?.node ?? null;
    const cycIdx = stack.indexOf(key);
    if (cycIdx !== -1) {
      extendsCycles.push({ cyclePath: [...stack.slice(cycIdx), key], line: blk.entry.line });
      return blk.node;
    }
    let acc = null;
    for (const parentKey of getSeqStrings(blk.node, 'extends', doc)) {
      const parentMap = resolveExtends(parentKey, [...stack, key]);
      if (parentMap?.kind === 'map') acc = acc ? deepMergeGitLabMaps(acc, parentMap, doc) : parentMap;
    }
    const merged = acc ? deepMergeGitLabMaps(acc, blk.node, doc) : blk.node;
    resolvedMemo.set(key, merged);
    return merged;
  };

  const templates = new Map(), jobs = new Map();
  const topEntries = getMapEntries(root, doc);
  const defaults = { defaultInterruptible, globalCacheEntries };
  for (let i = 0; i < topEntries.length; i += 1) {
    const e = topEntries[i];
    if (GL_RESERVED.has(e.key)) continue;
    const eff = resolveExtends(e.key);
    if (!eff || eff.kind !== 'map') continue;
    if (e.key.startsWith('.')) {
      templates.set(e.key, { id: e.key, line: e.line, rawNode: e.value, effectiveNode: eff });
      continue;
    }
    const isJob = Boolean(
      getEntry(eff, 'script', doc) || getEntry(eff, 'run', doc)
      || getEntry(eff, 'trigger', doc) || getEntry(e.value, 'extends', doc),
    );
    if (!isJob) continue;
    const nextLine = i + 1 < topEntries.length ? topEntries[i + 1].line - 1 : rawLines.length;
    jobs.set(e.key, buildGitLabJobRecord(e, eff, rawBlocks, doc, nextLine, defaults));
  }

  const glEdges = [], glDangling = [];
  for (const j of jobs.values()) {
    for (const n of j.needs) {
      if (jobs.has(n.id)) glEdges.push({ from: n.id, to: j.id, line: n.line });
      else if (!n.optional) glDangling.push({ jobId: j.id, missingId: n.id, line: n.line });
    }
  }
  const glStages = stages.length ? stages : [...new Set([...jobs.values()].map((j) => j.stage))];

  return new GitLabGraph({
    file: relFile, rawContent: decoded, rawLines, doc, documents: stream.documents,
    stages: glStages, stagesLine: stagesEntry?.line ?? 1,
    defaultInterruptible, globalCacheEntries,
    templates, jobs, extendsCycles,
    dag: {
      topoOrder: topoOrder(jobs), edges: glEdges,
      danglingNeeds: glDangling, cycles: findDagCycles(jobs),
    },
  });
}

function resolveBlockingSet(wf, ids, preds, opts = {}) {
  const idSet = new Set(ids);
  const seeds = new Set();
  if (opts.blockingJobIds) {
    for (const id of opts.blockingJobIds) if (idSet.has(id)) seeds.add(id);
  } else if (opts.requiredChecks && (Array.isArray(opts.requiredChecks) || opts.requiredChecks instanceof Set)) {
    const reqLower = new Set([...opts.requiredChecks].map((c) => String(c).trim().toLowerCase()).filter(Boolean));
    if (reqLower.size > 0 && wf?.jobs instanceof Map) {
      for (const j of wf.jobs.values()) {
        const names = [j.id, j.name, ...(j.emittedCheckNames ?? [])].map((s) => s.toLowerCase());
        if (names.some((nm) => reqLower.has(nm))) seeds.add(j.id);
      }
    }
  } else if (wf instanceof WorkflowGraph) {
    const hasPrTrig = wf.triggerNames.some((t) => PR_ELIGIBLE_TRIGS.has(t));
    if (hasPrTrig) {
      for (const j of wf.jobs.values()) {
        if (j.isPrEligible && j.continueOnError !== true && !j.isDeployJob) seeds.add(j.id);
      }
    }
  } else {
    for (const id of ids) seeds.add(id);
  }

  const stack = [...seeds];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const p of preds.get(cur) ?? []) {
      if (!seeds.has(p)) { seeds.add(p); stack.push(p); }
    }
  }
  return seeds;
}

function lookupJobDuration(jobId, jobObj, durationsByJobId, defaultSec = 0) {
  let raw;
  if (durationsByJobId instanceof Map) {
    raw = durationsByJobId.get(jobId) ?? (jobObj?.name ? durationsByJobId.get(jobObj.name) : undefined);
  } else if (durationsByJobId && typeof durationsByJobId === 'object') {
    raw = durationsByJobId[jobId] ?? (jobObj?.name ? durationsByJobId[jobObj.name] : undefined);
  }
  const n = typeof raw === 'number' ? raw : (typeof raw?.durationSec === 'number' ? raw.durationSec : defaultSec);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function forwardHorizon(order, preds, durMap, targetSet, omitJobId = null) {
  const ef = new Map();
  let maxEf = 0;
  for (const id of order) {
    let es = 0;
    for (const p of preds.get(id) ?? []) {
      const pEf = ef.get(p) ?? 0;
      if (pEf > es) es = pEf;
    }
    const curEf = es + (id === omitJobId ? 0 : (durMap.get(id) ?? 0));
    ef.set(id, curEf);
    if (targetSet.has(id) && curEf > maxEf) maxEf = curEf;
  }
  return maxEf;
}

function computeBackwardPass(order, succs, durMap, activeSpineSet, spineHorizon, totalAllSec) {
  const lsMap = new Map(), lfMap = new Map();
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const id = order[i];
    const inSpine = activeSpineSet.has(id);
    const horizon = inSpine ? spineHorizon : totalAllSec;
    const nextIds = inSpine
      ? (succs.get(id) ?? []).filter((v) => activeSpineSet.has(v))
      : (succs.get(id) ?? []);
    const lf = nextIds.length === 0
      ? horizon
      : minOf(nextIds.map((v) => lsMap.get(v) ?? horizon), horizon);
    lfMap.set(id, lf);
    lsMap.set(id, lf - durMap.get(id));
  }
  return { lsMap, lfMap };
}

function runCpmCore(wf, durationsByJobId = {}, opts = {}) {
  const jobsMap = wf?.jobs instanceof Map ? wf.jobs : (wf instanceof Map ? wf : null);
  const { ids, idSet, needsByJob } = normalizeAdjacency(wf);
  const order = topoOrder(wf);
  const orderSet = new Set(order);
  const preds = new Map(ids.map((id) => [id, []]));
  const succs = new Map(ids.map((id) => [id, []]));
  for (const id of order) {
    for (const n of needsByJob.get(id) ?? []) {
      if (idSet.has(n.id) && orderSet.has(n.id)) {
        preds.get(id).push(n.id);
        succs.get(n.id).push(id);
      }
    }
  }

  const defDur = opts.defaultDurationSec ?? 0;
  const durMap = new Map(ids.map((id) => [id, lookupJobDuration(id, jobsMap?.get(id), durationsByJobId, defDur)]));
  const blockingSet = resolveBlockingSet(wf, order, preds, opts);
  const useAllForPath = opts.useAllWhenNoBlocking === true && blockingSet.size === 0;
  const activeSpineSet = useAllForPath ? new Set(order) : blockingSet;

  const esMap = new Map(), efMap = new Map(), bestPred = new Map();
  let mergeBlockingWallSec = 0, nonBlockingWallSec = 0, totalAllSec = 0;
  let endSpineJob = null, endAllJob = null;

  for (const id of order) {
    let es = 0, bp = null;
    for (const p of preds.get(id) ?? []) {
      const pEf = efMap.get(p) ?? 0;
      if (pEf > es || (bp === null && pEf === es)) { es = pEf; bp = p; }
    }
    const ef = es + durMap.get(id);
    esMap.set(id, es);
    efMap.set(id, ef);
    bestPred.set(id, bp);
    if (ef > totalAllSec || endAllJob === null) { totalAllSec = ef; endAllJob = id; }
    if (blockingSet.has(id) && ef > mergeBlockingWallSec) mergeBlockingWallSec = ef;
    if (activeSpineSet.has(id) && (endSpineJob === null || ef > (efMap.get(endSpineJob) ?? -1))) {
      endSpineJob = id;
    }
    if (!blockingSet.has(id) && ef > nonBlockingWallSec) nonBlockingWallSec = ef;
  }

  const spineHorizon = useAllForPath ? totalAllSec : mergeBlockingWallSec;
  const { lsMap, lfMap } = computeBackwardPass(order, succs, durMap, activeSpineSet, spineHorizon, totalAllSec);

  const criticalPathJobs = [];
  for (let cur = useAllForPath ? endAllJob : endSpineJob; cur; cur = bestPred.get(cur) ?? null) {
    criticalPathJobs.push(cur);
  }
  criticalPathJobs.reverse();

  const perJob = new Map();
  for (const id of order) {
    const durationSec = roundTo(durMap.get(id), 4);
    const es = roundTo(esMap.get(id), 4), ef = roundTo(efMap.get(id), 4);
    const ls = roundTo(lsMap.get(id), 4), lf = roundTo(lfMap.get(id), 4);
    const rawSlack = Math.max(0, lf - ef);
    const onCriticalPath = activeSpineSet.has(id) && rawSlack <= 1e-6;
    const soloCeiling = onCriticalPath && durationSec > 0
      ? roundTo(Math.max(0, spineHorizon - forwardHorizon(order, preds, durMap, activeSpineSet, id)), 4)
      : 0;
    perJob.set(id, {
      durationSec, es, ef, ls, lf,
      slack: roundTo(rawSlack, 4), soloCeiling,
      onCriticalPath, isBlocking: blockingSet.has(id),
    });
  }

  return {
    spineHorizon: roundTo(spineHorizon, 4),
    mergeBlockingWallSec: roundTo(mergeBlockingWallSec, 4),
    nonBlockingWallSec: roundTo(nonBlockingWallSec, 4),
    criticalPathJobs,
    perJob,
  };
}

export function longestPath(wf, durationsByJobId = {}, opts = {}) {
  const res = runCpmCore(wf, durationsByJobId, { ...opts, useAllWhenNoBlocking: true });
  return {
    totalSec: res.spineHorizon,
    path: res.criticalPathJobs,
    perJob: res.perJob,
  };
}

export function computeJobTimingSchedule(wf, durationsByJobId = {}, opts = {}) {
  const res = runCpmCore(wf, durationsByJobId, { ...opts, useAllWhenNoBlocking: false });
  return {
    mergeBlockingWallSec: res.mergeBlockingWallSec,
    nonBlockingWallSec: res.nonBlockingWallSec,
    criticalPathJobs: res.criticalPathJobs,
    jobs: Object.fromEntries(res.perJob.entries()),
  };
}

function discoverCiFilesFromDisk(absRoot) {
  const found = [];
  const wfDir = path.join(absRoot, '.github', 'workflows');
  if (existsSync(wfDir)) {
    try {
      for (const e of readdirSync(wfDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (e.isFile() && !e.isSymbolicLink() && /\.ya?ml$/i.test(e.name)) {
          found.push(`.github/workflows/${e.name}`);
        }
      }
    } catch { /* ignore */ }
  }
  const actRoot = path.join(absRoot, '.github', 'actions');
  if (existsSync(actRoot)) {
    const stack = [['.github/actions', actRoot, 0]];
    while (stack.length > 0) {
      const [relDir, absDir, depth] = stack.pop();
      let ents = [];
      try { ents = depth <= 10 ? readdirSync(absDir, { withFileTypes: true }) : []; } catch { continue; }
      for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
        if (e.isSymbolicLink()) continue;
        const rel = `${relDir}/${e.name}`;
        if (e.isDirectory()) stack.push([rel, path.join(absDir, e.name), depth + 1]);
        else if (e.isFile() && /^action\.ya?ml$/i.test(e.name)) found.push(rel);
      }
    }
  }
  const glPath = path.join(absRoot, '.gitlab-ci.yml');
  try {
    if (existsSync(glPath) && lstatSync(glPath).isFile()) found.push('.gitlab-ci.yml');
  } catch { /* ignore */ }
  return found;
}

function buildFileAccessor(absRoot, opts) {
  const fcMap = new Map();
  let hasFc = false;
  if (opts.fileContents instanceof Map) {
    hasFc = true;
    for (const [k, v] of opts.fileContents.entries()) fcMap.set(normRel(k), v);
  } else if (opts.fileContents && typeof opts.fileContents === 'object') {
    hasFc = true;
    for (const [k, v] of Object.entries(opts.fileContents)) fcMap.set(normRel(k), v);
  }

  const inMemoryOnly = Boolean(opts.inMemoryOnly) || (hasFc && !Array.isArray(opts.files));
  const files = Array.isArray(opts.files)
    ? opts.files.map(normRel)
    : (inMemoryOnly ? [...fcMap.keys()].sort() : discoverCiFilesFromDisk(absRoot));
  const fileSet = new Set(files);

  const readCiFile = (relPath) => {
    const rel = normRel(relPath);
    if (!rel || rel.split('/').includes('..')) return null;
    if (fcMap.has(rel)) {
      const v = fcMap.get(rel);
      return v === null || v === undefined ? null : decodeYamlBuffer(v);
    }
    if (inMemoryOnly) return null;
    const abs = path.resolve(absRoot, rel);
    const relCheck = toPosix(path.relative(absRoot, abs));
    if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) return null;
    try {
      const st = lstatSync(abs);
      if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_YAML_BYTES) return null;
      return readBoundedText(abs, MAX_YAML_BYTES, { silent: true, noSymlink: true });
    } catch { return null; }
  };

  const existsCiFile = (relPath) => {
    const rel = normRel(relPath);
    if (!rel || rel.split('/').includes('..')) return false;
    if (fcMap.has(rel)) return fcMap.get(rel) !== null && fcMap.get(rel) !== undefined;
    if (fileSet.has(rel)) return true;
    if (inMemoryOnly) return false;
    try {
      const abs = path.resolve(absRoot, rel);
      const relCheck = toPosix(path.relative(absRoot, abs));
      if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) return false;
      const st = lstatSync(abs);
      return !st.isSymbolicLink() && st.isFile();
    } catch { return false; }
  };

  return { files, readCiFile, existsCiFile };
}

function findCrossFileCycles(files, edges) {
  const adj = {};
  for (const f of files) adj[f] = [];
  for (const e of edges) {
    if (!adj[e.fromFile]) adj[e.fromFile] = [];
    adj[e.fromFile].push({ id: e.toFile, line: e.line });
  }
  const pseudo = Object.fromEntries(Object.entries(adj).map(([k, list]) => [k, { needs: list }]));
  return findDagCycles(pseudo).map((c) => ({
    ...c,
    file: c.cyclePath?.[0] ?? c.scc?.[0] ?? '',
  }));
}

function computeActiveCiText(workflows, composites, gitlab, crossFileEdges) {
  const activeFiles = new Set();
  for (const wf of workflows.values()) {
    if (wf.triggerNames.some((t) => ACTIVE_CI_TRIGS.has(t))) activeFiles.add(wf.file);
  }
  if (activeFiles.size === 0) {
    for (const wf of workflows.values()) {
      if (wf.trustClass !== 'reusable_only') activeFiles.add(wf.file);
    }
  }
  const queue = [...activeFiles];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const edge of crossFileEdges) {
      if (edge.fromFile === cur && !activeFiles.has(edge.toFile)) {
        activeFiles.add(edge.toFile);
        queue.push(edge.toFile);
      }
    }
  }
  const ciChunks = [];
  for (const f of activeFiles) {
    const raw = workflows.get(f)?.rawContent ?? composites.get(f)?.rawContent ?? '';
    if (raw) ciChunks.push(stripHashComments(raw));
  }
  if (gitlab?.rawContent) ciChunks.push(stripHashComments(gitlab.rawContent));
  return ciChunks.join('\n');
}

function summarizeRepoGraph(workflows, composites, gitlab, crossFileEdges, callCycles, missingLocalUses) {
  const checkSet = new Set();
  let jobs = 0, edges = 0, danglingNeeds = 0, cycles = 0;
  let gates = 0, incompleteGates = 0, vacuousGates = 0;
  for (const wf of workflows.values()) {
    jobs += wf.jobs.size;
    edges += wf.dag.edges.length;
    danglingNeeds += wf.dag.danglingNeeds.length;
    cycles += wf.dag.cycles.length;
    gates += wf.dag.gates.length;
    for (const g of wf.dag.gates) {
      if (!g.isComplete) incompleteGates += 1;
      if (g.isVacuous) vacuousGates += 1;
    }
    if (wf.triggerNames.some((t) => PR_ELIGIBLE_TRIGS.has(t) || t === 'push')) {
      for (const j of wf.jobs.values()) {
        for (const cn of j.emittedCheckNames) checkSet.add(cn);
      }
    }
  }
  if (gitlab) {
    jobs += gitlab.jobs.size;
    edges += gitlab.dag.edges.length;
    danglingNeeds += gitlab.dag.danglingNeeds.length;
    cycles += gitlab.dag.cycles.length;
  }
  return {
    allEmittedChecks: [...checkSet].sort(),
    summary: {
      workflows: workflows.size, composites: composites.size, hasGitLab: Boolean(gitlab),
      jobs, edges, crossFileEdges: crossFileEdges.length, danglingNeeds, cycles,
      callCycles: callCycles.length, missingLocalUses: missingLocalUses.length,
      gates, incompleteGates, vacuousGates,
    },
  };
}

export function buildRepoCiGraph(rootDir, opts = {}) {
  const absRoot = path.resolve(rootDir ?? '.');
  const { files, readCiFile, existsCiFile } = buildFileAccessor(absRoot, opts);
  const workflows = new Map(), composites = new Map();
  let gitlab = null;

  for (const rel of files) {
    if (FIXTURE_DIR_RE.test(rel)) continue;
    if (WF_FILE_RE.test(rel)) {
      const txt = readCiFile(rel);
      if (txt !== null) workflows.set(rel, parseWorkflowGraph(rel, txt, opts));
    } else if (ACTION_FILE_RE.test(rel)) {
      const txt = readCiFile(rel);
      if (txt !== null) composites.set(rel, parseCompositeGraph(rel, txt, opts));
    } else if (rel === '.gitlab-ci.yml') {
      const txt = readCiFile(rel);
      if (txt !== null) gitlab = parseGitLabGraph(rel, txt, opts);
    }
  }

  const crossFileEdges = [], missingLocalUses = [];
  const compositeQueue = [...composites.values()], queuedSet = new Set(composites.keys());

  const resolveLocalComposite = (localDirOrFile) => {
    const clean = normRel(localDirOrFile).replace(/\/+$/, '');
    const candidates = /\.ya?ml$/i.test(clean) ? [clean] : [`${clean}/action.yml`, `${clean}/action.yaml`];
    for (const cand of candidates) {
      if (composites.has(cand)) return { resolved: cand, candidates };
      if (!existsCiFile(cand)) continue;
      const txt = readCiFile(cand);
      if (txt !== null) {
        const cg = parseCompositeGraph(cand, txt, opts);
        composites.set(cand, cg);
        if (!queuedSet.has(cand)) { queuedSet.add(cand); compositeQueue.push(cg); }
        return { resolved: cand, candidates };
      }
    }
    return { resolved: null, candidates };
  };

  const linkStepLocalUses = (fromFile, jobId, steps) => {
    for (const step of steps) {
      if (!step.parsedUses?.isLocal) continue;
      const { resolved, candidates } = resolveLocalComposite(step.parsedUses.localPath);
      const line = step.usesLine ?? step.line;
      if (resolved) {
        crossFileEdges.push({
          fromFile, fromJobId: jobId, fromStepIdx: step.index,
          toFile: resolved, rawUses: step.parsedUses.raw, kind: 'composite', line,
        });
      } else {
        const rawUses = step.parsedUses.raw;
        missingLocalUses.push({
          file: fromFile, fromFile, jobId, rawUses, uses: rawUses, target: rawUses,
          candidatePaths: candidates, kind: 'composite', line,
        });
      }
    }
  };

  for (const wf of workflows.values()) {
    for (const job of wf.jobs.values()) {
      if (job.reusableTarget?.isLocal) {
        const targetRel = normRel(job.reusableTarget.localPath);
        if (!workflows.has(targetRel) && existsCiFile(targetRel)) {
          const txt = readCiFile(targetRel);
          if (txt !== null) workflows.set(targetRel, parseWorkflowGraph(targetRel, txt, opts));
        }
        if (workflows.has(targetRel)) {
          crossFileEdges.push({
            fromFile: wf.file, fromJobId: job.id, fromStepIdx: null,
            toFile: targetRel, rawUses: job.reusableTarget.raw,
            kind: 'reusable_workflow', line: job.reusableTarget.line,
          });
        } else {
          const rawUses = job.reusableTarget.raw;
          missingLocalUses.push({
            file: wf.file, fromFile: wf.file, jobId: job.id,
            rawUses, uses: rawUses, target: rawUses,
            candidatePaths: [targetRel], kind: 'reusable_workflow', line: job.reusableTarget.line,
          });
        }
      }
      linkStepLocalUses(wf.file, job.id, job.steps);
    }
  }

  while (compositeQueue.length > 0) {
    const cg = compositeQueue.shift();
    linkStepLocalUses(cg.file, null, cg.steps);
  }

  const callCycles = findCrossFileCycles([...workflows.keys(), ...composites.keys()], crossFileEdges);
  const activeCiText = computeActiveCiText(workflows, composites, gitlab, crossFileEdges);
  const { allEmittedChecks, summary } = summarizeRepoGraph(
    workflows, composites, gitlab, crossFileEdges, callCycles, missingLocalUses,
  );

  return {
    root: absRoot, workflows, composites, gitlab,
    crossFileEdges, missingLocalUses, callCycles,
    activeCiText, allEmittedChecks, summary,
  };
}
