// SPDX-License-Identifier: Apache-2.0
// AST-grounded GitHub Actions, Composite Action, DAG/Gate & Package advisory rules (zero deps).

import path from 'node:path';
import {
  getCoreActionMinMajors,
  loadAdvisories,
  loadBaseline,
  loadCoreActions,
  loadRunnerImages,
  loadSunsets,
} from './baseline.mjs';
import {
  callsAlways,
  checksNeedsResult,
  classifyDirectUntrustedExpr,
  extractGhaExpressions,
  extractGithubFileWrites,
  extractInputsRefs,
  extractNeedsOutputRefs,
  extractShellEnvReads,
  extractStepOutputRefs,
  hasPrHeadRef,
} from './expr-gha.mjs';
import { readBoundedText, sanitizeIdentifier, toPosix } from './stats.mjs';
import {
  decodeYamlBuffer,
  derefNode,
  getEntry,
  getMapEntries,
  getSeqStrings,
  getStr,
  getVal,
  lineOfOffset,
  parseYaml,
  parseYamlStream,
} from './yaml-lite.mjs';

const MAX_BYTES = 2 * 1024 * 1024;
const FIXTURE_DIR_RE = /(?:^|\/)(?:evals|tests?|spec|__tests__)\/fixtures\//i;
const AI_AGENTS = [
  'anthropics/claude-code-action',
  'google-github-actions/run-gemini-cli',
  'openai/codex-action',
];
const UNTRUSTED_TRIGS = new Set([
  'pull_request_target', 'issue_comment', 'issues', 'discussion',
  'discussion_comment', 'workflow_run', 'repository_dispatch', 'workflow_dispatch',
]);
const AI_UNTRUSTED_TRIGS = new Set([
  'issue_comment', 'issues', 'pull_request_target', 'discussion_comment', 'discussion',
]);
const AI_YOLO_RE = /(?:^|[\s'"=])(?:--yolo|--dangerously-skip-permissions)(?=$|[\s'"=,}\]])/i;
const AI_CLI_YOLO_RE = /\b(?:claude|gemini|codex)\b[^\r\n]*(?:--yolo|--dangerously-skip-permissions)(?=$|[\s'"=])/i;
const PUBLISH_CMD_RE = new RegExp(
  '\\b(?:(?:npm|pnpm|bun)\\s+publish|yarn\\s+(?:npm\\s+)?publish|twine\\s+upload|'
  + '(?:uv|poetry|flit|hatch|pdm)\\s+publish|semantic-release|changeset\\s+publish)\\b',
  'i',
);
const STATIC_TOK_KEY_RE = /^(?:NPM_TOKEN|NODE_AUTH_TOKEN|PYPI_API_TOKEN)$/;
const STATIC_TOK_RUN_RE = /\b(?:NPM_TOKEN|NODE_AUTH_TOKEN|PYPI_API_TOKEN)\s*=\s*["']?\$\{\{\s*secrets\./i;
const CHECK_JOB_RE = /^(?:lint|format|fmt|typecheck|types|check|static|vet|clippy|style)/i;
const PATH_GATE_RE = /^(?:check|detect)[-_](?:changes|paths|files|matrix|skip)\b/i;
const FAST_JOB_RE = /^(?:lint|format|fmt|typecheck|types|check|unit|test|tests|static|vet|clippy|style)/i;
const DEPLOY_JOB_RE = /(?:^|[-_.:/\s])(?:deploy|release|publish|migrate)(?:$|[-_.:/\s])/i;
const GATE_ID_RE = /^(?:ci[-_]?gate|all[-_]?green|required[-_]?checks?|gate|merge[-_]?gate|pr[-_]?gate|status[-_]?gate)$/i;
const GATE_NAME_RE = /\b(?:ci\s+gate|all[-_\s]+green|required\s+(?:status\s+)?checks?|merge\s+gate|pr\s+gate|status\s+gate)\b/i;
const NON_GATE_AUX_RE = /(?:^|[-_.\s])(?:notify|slack|discord|teams|cleanup|teardown|comment|telemetry)(?:$|[-_.\s])/i;
const GATE_ACTION_RE = /(?:alls-green|action-gate|workflow-conclusion)/i;
const GATE_FAIL_CMD_RE = new RegExp(
  '\\bexit\\s+(?:[1-9]\\d*|\\$)|\\bprocess\\.exit\\s*\\(\\s*(?:[1-9]\\d*|[^0)\\s])|'
  + '\\bsetFailed\\s*\\(|\\bjq\\s+-[A-Za-z]*e\\b|\\bthrow\\s+new\\s+Error\\b|\\bfalse\\b',
);
const DOCKER_CLI_RE = new RegExp(
  '(?:^|[;&|()\\s])(?:sudo\\s+)?docker(?:-compose)?\\s+'
  + '(?:build|buildx|run|pull|push|compose|login|tag|load|save|exec|ps|info|network|volume|system)\\b',
  'im',
);
const DOCKER_DAEMON_ACTIONS = new Set([
  'docker/build-push-action',
  'docker/bake-action',
  'docker/setup-buildx-action',
  'docker/setup-qemu-action',
  'docker/login-action',
]);
const ISSUE_COMMENT_REF_RE = /(?:refs\/)?pull\/|head_ref|head\.(?:sha|ref)|(?:steps|needs)\.[^\s}]+\.outputs\./i;
const WF_SAFE_RUN_RE = /\bhead_repository\b|workflow_run\.event\s*(?:==\s*['"]push['"]|!=\s*['"]pull_request['"])/i;
const GROUP_FILE_CMD_RE = new RegExp(
  '\\{([\\s\\S]*?)\\}\\s*(?:>>|>)\\s*["\']?(?:\\$\\{?(GITHUB_(?:OUTPUT|ENV|PATH))\\}?|\\$env:(GITHUB_(?:OUTPUT|ENV|PATH)))["\']?',
  'gi',
);
const PKG_SECTIONS = [
  'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions',
];
const NATIVE_SEV = new Map([
  ['critical', 'critical'], ['high', 'high'], ['error', 'high'],
  ['medium', 'medium'], ['moderate', 'medium'], ['warning', 'medium'],
  ['low', 'low'], ['informational', 'low'], ['info', 'low'], ['note', 'low'], ['unknown', 'low'],
]);

const defRule = (id, severity, category, summary) => ({ id, severity, category, summary });

export const GHA_RULES_LIST = [
  defRule('GHA-EXPR-INJECTION', 'critical', 'taint',
    'Untrusted expression interpolated directly in run: or github-script.'),
  defRule('GHA-GITHUB-ENV-INJECTION', 'high', 'taint',
    'Untrusted value written to GITHUB_ENV or GITHUB_PATH without dynamic delimiter.'),
  defRule('GHA-PULL-REQUEST-TARGET', 'critical', 'privilege',
    'pull_request_target checks out untrusted PR head code.'),
  defRule('GHA-ISSUE-COMMENT-UNSAFE', 'high', 'privilege',
    'issue_comment checks out PR code without author_association guard.'),
  defRule('GHA-LOW-TRUST-CACHE-WRITE', 'high', 'privilege',
    'Cache write or actions/cache/save enabled on low-trust trigger.'),
  defRule('GHA-WORKFLOW-RUN-ARTIFACT', 'high', 'privilege',
    'actions/download-artifact in workflow_run without same-repo guard.'),
  defRule('GHA-AI-AGENT-UNSAFE', 'high', 'ai-security',
    'AI coding agent runs with unsafe trigger, bypass flag, or untrusted prompt.'),
  defRule('GHA-NO-PERMISSIONS', 'high', 'permissions',
    'Missing top-level permissions: block or overly broad write-all grant.'),
  defRule('GHA-NO-CONCURRENCY', 'medium', 'efficiency',
    'Missing concurrency: block or PR cancel-in-progress.'),
  defRule('GHA-NO-TIMEOUT', 'medium', 'reliability',
    'Job lacks explicit timeout-minutes.'),
  defRule('GHA-UNPINNED-ACTION', 'medium', 'supply-chain',
    'Action, Docker image, or remote reusable workflow is not SHA/digest-pinned.'),
  defRule('GHA-OUTDATED-CORE-ACTION', 'medium', 'freshness',
    'Core GitHub Action lags current verified major version.'),
  defRule('GHA-CVE-TJ-ACTIONS', 'critical', 'supply-chain',
    'Compromised tj-actions/changed-files version or commit SHA (CVE-2025-30066).'),
  defRule('GHA-CVE-KNOWN-ACTIONS', 'critical', 'supply-chain',
    'Action or package matches a known baseline security advisory.'),
  defRule('GHA-CVE-NX-CACHE', 'critical', 'supply-chain',
    'Deprecated/vulnerable @nx/*-cache bucket package (CVE-2025-36852).'),
  defRule('GHA-DELETED-CATCHPOINT', 'high', 'freshness',
    'Deleted catchpoint/workflow-telemetry-action (HTTP 404).'),
  defRule('GHA-SUNSET-RUNNER', 'high', 'freshness',
    'Sunset third-party runner or cache service (BuildJet / Cirrus).'),
  defRule('GHA-ARCHIVED-ACTION', 'medium', 'freshness',
    'Archived GitHub Action.'),
  defRule('GHA-INACTIVE-EARTHLY', 'medium', 'freshness',
    'Shutdown Earthly Cloud / inactive Earthly action.'),
  defRule('GHA-SETUP-UV-FLOATING', 'high', 'freshness',
    'Floating major/minor tag on astral-sh/setup-uv >= v8.'),
  defRule('GHA-RETIRED-RUNNER', 'high', 'freshness',
    'Retired GitHub-hosted runner image.'),
  defRule('GHA-DEPRECATED-RUNNER', 'low', 'freshness',
    'Deprecated GitHub-hosted runner image approaching retirement.'),
  defRule('GHA-UBUNTU-SLIM-LIMIT', 'medium', 'runner',
    'Unsupported services:, docker daemon CLI/action, or >15m timeout on ubuntu-slim.'),
  defRule('GHA-SERVICE-PG-BUGS', 'high', 'runner',
    'Service container --name flag or PostgreSQL 18+ legacy /var/lib/postgresql/data mount.'),
  defRule('GHA-FULL-CLONE', 'medium', 'efficiency',
    'Full git clone (fetch-depth: 0) without filter: blob:none.'),
  defRule('GHA-CHECKOUT-PERSIST-CREDS', 'low', 'permissions',
    'actions/checkout lacks persist-credentials: false.'),
  defRule('GHA-CACHE-THRASH', 'high', 'efficiency',
    'Caching node_modules directly or keying cache on github.sha / run_id.'),
  defRule('GHA-ARTIFACT-ARCHIVE-FALSE', 'high', 'reliability',
    'upload-artifact archive: false collides across matrix shards or ignores name:.'),
  defRule('GHA-GRADLE-LICENSE', 'low', 'compliance',
    'gradle/actions@v6 defaults to split-licensed caching without cache-provider: basic.'),
  defRule('GHA-MISSING-PR-PERM', 'medium', 'permissions',
    'dorny/paths-filter on PR trigger lacks pull-requests: read permission.'),
  defRule('GHA-STATIC-PUBLISH-TOKEN', 'medium', 'supply-chain',
    'Package publish uses static token instead of OIDC Trusted Publishing (id-token: write).'),
  defRule('GHA-SECRETS-INHERIT', 'medium', 'permissions',
    'Reusable workflow call passes all repository secrets via secrets: inherit.'),
  defRule('GHA-SERIAL-CHAIN', 'medium', 'efficiency',
    'Independent fast check jobs serialized via needs: or max-parallel: 1.'),
  defRule('PKG-COOLDOWN-UNIT-TRAP', 'medium', 'supply-chain',
    'pnpm minimumReleaseAge < 60 specifies minutes instead of days.'),
  defRule('GHA-TAINT-STEP-OUTPUT', 'critical', 'taint',
    'Tainted step output interpolated into shell run: or script sink.'),
  defRule('GHA-TAINT-NEEDS-OUTPUT', 'critical', 'taint',
    'Tainted upstream job output (needs.*.outputs.*) interpolated into shell or matrix sink.'),
  defRule('GHA-TAINT-CALL-INPUT', 'critical', 'taint',
    'Tainted caller input propagated across workflow_call or local composite action into sink.'),
  defRule('GHA-TAINT-AI-PROMPT', 'high', 'ai-security',
    'Tainted data propagated via step/job/env into AI coding agent prompt.'),
  defRule('GHA-ENV-SHELL-EXEC', 'high', 'taint',
    'Tainted environment variable executed via eval or sh/bash -c.'),
  defRule('GHA-DAG-DANGLING-NEEDS', 'high', 'dag',
    'Job needs: references a non-existent job ID in the workflow.'),
  defRule('GHA-DAG-CYCLE', 'critical', 'dag',
    'Cyclic job dependency in workflow needs: graph.'),
  defRule('GHA-DAG-UNREACHABLE', 'medium', 'dag',
    'Job is statically unreachable (constant if: false).'),
  defRule('GHA-GATE-INCOMPLETE', 'high', 'gate',
    'Aggregator CI Gate job omits one or more PR-eligible jobs from needs:.'),
  defRule('GHA-GATE-VACUOUS', 'critical', 'gate',
    'Aggregator CI Gate uses if: always() without inspecting needs.*.result and failing on error.'),
  defRule('GHA-GATE-SKIP-HANG', 'medium', 'gate',
    'Aggregator CI Gate downstream of conditional jobs lacks if: always().'),
  defRule('GHA-MISSING-LOCAL-USES', 'high', 'dag',
    'Local uses: ./... target workflow or composite action does not exist.'),
  defRule('GHA-CALL-CYCLE', 'critical', 'dag',
    'Cyclic local reusable workflow or composite action invocation.'),
  defRule('GHA-DUPLICATE-KEY', 'high', 'yaml',
    'Duplicate YAML mapping key shadows workflow, job, or step property.'),
];

const BASELINE = loadBaseline();
const SUNSETS = loadSunsets(BASELINE);
const CORE_MAJORS = new Map(Object.entries(getCoreActionMinMajors(BASELINE)).map(([k, v]) => [k.toLowerCase(), v]));
const CORE_META = new Map(Object.entries(loadCoreActions(BASELINE)).map(([k, v]) => [k.toLowerCase(), v]));
const CATCHPOINT_REP = Object.hasOwn(SUNSETS, 'catchpoint') && SUNSETS.catchpoint?.replacement
  ? SUNSETS.catchpoint.replacement
  : 'step-security/workflow-telemetry-action@v2';
const BANNED_USES = new Map([
  ['catchpoint/workflow-telemetry-action', ['GHA-DELETED-CATCHPOINT', 'high', 'Deleted action (HTTP 404).', `Use ${CATCHPOINT_REP}.`]],
  ['buildjet/cache', ['GHA-SUNSET-RUNNER', 'high', 'buildjet/cache shut down Mar 31, 2026.', 'Migrate to actions/cache@v6.']],
  ['actions/gh-actions-cache', ['GHA-ARCHIVED-ACTION', 'medium', 'Archived action.', 'Use native `gh cache list/delete`.']],
  ['earthly/earthly', ['GHA-INACTIVE-EARTHLY', 'medium', 'earthly/earthly shut down.', 'Use docker/bake-action@v7.']],
  ['earthly/actions-setup', ['GHA-INACTIVE-EARTHLY', 'medium', 'earthly shut down.', 'Use docker/bake-action@v7.']],
]);

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ACTION_ADVISORIES = new Map();
const PKG_ADVISORIES = [];
for (const adv of loadAdvisories(BASELINE)) {
  if (adv.kind === 'action' && typeof adv.target === 'string') {
    const k = adv.target.toLowerCase();
    const list = ACTION_ADVISORIES.get(k) ?? [];
    const shas = Array.isArray(adv.compromised_shas) ? adv.compromised_shas : [];
    list.push({ ...adv, _shas: new Set(shas.map((s) => String(s).toLowerCase())) });
    ACTION_ADVISORIES.set(k, list);
  } else if (adv.kind === 'package' && Array.isArray(adv.packages) && adv.packages.length) {
    const pkgs = adv.packages.map((p) => String(p).toLowerCase()).filter(Boolean);
    const pat = pkgs.slice().sort((a, b) => b.length - a.length).map(escRe).join('|');
    PKG_ADVISORIES.push({
      ...adv,
      _pkgs: new Set(pkgs),
      _re: new RegExp(`(?:^|[^A-Za-z0-9_@/-])(${pat})(?=$|[^A-Za-z0-9_-])`, 'i'),
    });
  }
}

const RUNNER_INFO = loadRunnerImages(BASELINE);
const RETIRED_IMG = new Map(
  ['ubuntu-20.04', 'ubuntu-18.04', 'windows-2019', 'macos-12', 'macos-11'].map((r) => [r, {}]),
);
const DEPRECATED_IMG = new Map();
for (const [dst, src] of [[RETIRED_IMG, RUNNER_INFO.retired], [DEPRECATED_IMG, RUNNER_INFO.deprecated]]) {
  for (const [k, v] of Object.entries(src ?? {})) {
    dst.set(k.toLowerCase(), v);
    for (const vr of Array.isArray(v?.variants) ? v.variants : []) dst.set(String(vr).toLowerCase(), v);
  }
}

function advanceQuoteState(s, i, q) {
  const ch = s[i];
  if (q === '"') return ch === '\\' ? [q, i + 1] : [ch === '"' ? '' : q, i];
  if (q === "'") return ch === "'" && s[i + 1] === "'" ? [q, i + 1] : [ch === "'" ? '' : q, i];
  const opens = (ch === '"' || ch === "'") && (i === 0 || /[\s:,\[{\-=]/.test(s[i - 1]));
  return [opens ? ch : '', i];
}

export function stripComment(line) {
  const s = String(line ?? '');
  let q = '';
  for (let i = 0; i < s.length; i += 1) {
    const prevQ = q;
    [q, i] = advanceQuoteState(s, i, q);
    if (!prevQ && !q && s[i] === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i);
  }
  return s;
}

const isRepo = (repo, base) => repo === base || repo.startsWith(`${base}/`);
const mkAdder = (findings, file) => {
  const sf = sanitizeIdentifier(toPosix(file), 160);
  const seen = new Set();
  return (id, severity, line, message, remediation, flow = null) => {
    const ln = Number.isInteger(line) && line >= 1 ? line : 1;
    const msg = sanitizeIdentifier(message, 240);
    const sig = `${id}\0${ln}\0${msg}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    const entry = { id, severity, file: sf, line: ln, message: msg, remediation };
    if (Array.isArray(flow) && flow.length > 0) entry.flow = flow;
    findings.push(entry);
  };
};

const parseSemver = (s) => {
  const m = String(s ?? '').trim().match(/^(?:release\/)?v?(\d{1,6})(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?(?:[-+].*)?$/i);
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null;
};

function cmpSemver(a, b) {
  if (a[0] !== b[0]) return Math.sign(a[0] - b[0]);
  return a[1] !== b[1] ? Math.sign(a[1] - b[1]) : Math.sign(a[2] - b[2]);
}

function pinVerOf(rawLine, ref) {
  if (!rawLine || !ref) return null;
  const p = rawLine.toLowerCase().indexOf(`@${ref.toLowerCase()}`);
  if (p === -1) return null;
  const tail = rawLine.slice(p + ref.length + 1);
  const m = tail.match(/#\s*(?:tag=|[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+@)?(?:v(\d+(?:\.\d+)*)|(\d+\.\d+(?:\.\d+)*))\b/i);
  return m ? (m[1] ?? m[2]) : null;
}

function exprLineOf(rawValNode, expr, fallbackLine = 1) {
  if (rawValNode?.kind === 'alias') return rawValNode.line || fallbackLine;
  return expr.innerLine || expr.line || rawValNode?.line || fallbackLine;
}

const stripShellComments = (script) => String(script ?? '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

function extractTriggersFromDoc(root, doc) {
  const trigs = new Set();
  const onNode = getVal(root, 'on', doc);
  if (!onNode) return trigs;
  if (onNode.kind === 'scalar' && onNode.value !== null) {
    trigs.add(String(onNode.value).trim().toLowerCase());
  } else if (onNode.kind === 'seq') {
    for (const s of getSeqStrings(onNode, doc)) trigs.add(s.trim().toLowerCase());
  } else if (onNode.kind === 'map') {
    for (const e of getMapEntries(onNode, doc)) trigs.add(e.key.trim().toLowerCase());
  }
  return trigs;
}

function parsePermModel(entry, doc) {
  const empty = {
    present: false, writeAll: false, readAll: false, hasWrite: false,
    idTokenWrite: false, prRead: false, line: 1,
  };
  if (!entry) return empty;
  const node = derefNode(entry.value, doc);
  if (!node) return { ...empty, present: true, line: entry.line };
  if (node.kind === 'scalar') {
    const v = String(node.value ?? '').trim().toLowerCase();
    if (v === 'write-all') {
      return {
        present: true, writeAll: true, readAll: false, hasWrite: true,
        idTokenWrite: true, prRead: true, line: entry.line,
      };
    }
    if (v === 'read-all') {
      return {
        present: true, writeAll: false, readAll: true, hasWrite: false,
        idTokenWrite: false, prRead: true, line: entry.line,
      };
    }
    return { ...empty, present: true, line: entry.line };
  }
  if (node.kind !== 'map') return { ...empty, present: true, line: entry.line };
  let hasWrite = false, idTokenWrite = false, prRead = false;
  for (const e of getMapEntries(node, doc)) {
    const k = e.key.trim().toLowerCase();
    const sv = String(derefNode(e.value, doc)?.value ?? '').trim().toLowerCase();
    if (sv === 'write') hasWrite = true;
    if (k === 'id-token' && sv === 'write') idTokenWrite = true;
    if (k === 'pull-requests' && (sv === 'read' || sv === 'write')) prRead = true;
  }
  return { present: true, writeAll: false, readAll: false, hasWrite, idTokenWrite, prRead, line: entry.line };
}

function inspectConcurrency(entry, doc) {
  if (!entry) return { has: false, lacksCancel: true, line: 1 };
  const node = derefNode(entry.value, doc);
  if (!node || node.kind !== 'map') return { has: true, lacksCancel: true, line: entry.line };
  const cip = getEntry(node, 'cancel-in-progress', doc);
  if (!cip) return { has: true, lacksCancel: true, line: entry.line };
  const v = derefNode(cip.value, doc)?.value;
  const isFalse = v === false || String(v ?? '').trim().toLowerCase() === 'false';
  return { has: true, lacksCancel: isFalse, line: cip.line || entry.line };
}

function scanEnvNode(envEntry, doc, triggerSet, isComposite, hasLowTrust, seenLowCache, add) {
  const untrusted = new Set();
  let staticTok = false;
  const node = envEntry ? derefNode(envEntry.value, doc) : null;
  if (!node || node.kind !== 'map') return { untrusted, staticTok };
  for (const e of getMapEntries(node, doc)) {
    const valNode = derefNode(e.value, doc);
    const valStr = valNode?.kind === 'scalar' && valNode.value !== null ? String(valNode.value) : '';
    const exprs = extractGhaExpressions(valNode ?? valStr);
    if (exprs.some((ex) => classifyDirectUntrustedExpr(ex.inner, { triggerSet, isComposite }))) {
      untrusted.add(e.key);
    }
    if (STATIC_TOK_KEY_RE.test(e.key) && /\$\{\{\s*secrets\./i.test(valStr)) staticTok = true;
    if (hasLowTrust && /^ACTIONS_CACHE_MODE$/i.test(e.key) && /^write$/i.test(valStr.trim()) && !seenLowCache.has(e.line)) {
      seenLowCache.add(e.line);
      add(
        'GHA-LOW-TRUST-CACHE-WRITE', 'high', e.line,
        'Cache write enabled on low-trust trigger.', 'Keep default `read` cache mode.',
      );
    }
  }
  return { untrusted, staticTok };
}

function collectScalarTokens(node, doc, fallbackLine, out = [], skipKeys = null, walked = new Set()) {
  const cur = derefNode(node, doc);
  if (!cur || walked.has(cur)) return out;
  if (cur.kind === 'scalar') {
    if (cur.value !== null && String(cur.value).trim()) {
      const ln = node?.kind === 'alias' ? (node.line || fallbackLine) : (cur.line || fallbackLine);
      out.push({ token: String(cur.value).trim(), line: ln, node: cur });
    }
    return out;
  }
  walked.add(cur);
  if (cur.kind === 'seq') {
    for (const item of cur.items) collectScalarTokens(item, doc, fallbackLine, out, skipKeys, walked);
  } else if (cur.kind === 'map') {
    for (const e of getMapEntries(cur, doc)) {
      if (!skipKeys?.has(e.key.toLowerCase())) {
        collectScalarTokens(e.value, doc, e.line || fallbackLine, out, skipKeys, walked);
      }
    }
  }
  walked.delete(cur);
  return out;
}

function checkRunnerTok(tok, jobId, ln, seen, add) {
  const lo = tok.toLowerCase();
  if (!lo || lo.includes('${{')) return lo === 'ubuntu-slim';
  const emit = (id, sev, msg, rem) => {
    const k = `${id}:${lo}`;
    if (!seen.has(k)) { seen.add(k); add(id, sev, ln, msg, rem); }
  };
  const base = lo.replace(/-(?:large|xlarge|xl)$/, '');
  if (/^(?:buildjet-|cirrus-runner|cirrus-)/.test(lo) || lo === 'cirrus') {
    emit('GHA-SUNSET-RUNNER', 'high', `Job '${jobId}' uses sunset runner '${tok}'.`, 'Migrate to `ubuntu-24.04`.');
  }
  if (RETIRED_IMG.has(lo) || RETIRED_IMG.has(base)) {
    emit(
      'GHA-RETIRED-RUNNER', 'high', `Job '${jobId}' uses retired runner image '${tok}'.`,
      'Migrate to `ubuntu-24.04`, `macos-26`, or `windows-2025`.',
    );
  } else if (DEPRECATED_IMG.has(lo) || DEPRECATED_IMG.has(base)) {
    const retDate = (DEPRECATED_IMG.get(lo) ?? DEPRECATED_IMG.get(base))?.retired ?? 'soon';
    emit(
      'GHA-DEPRECATED-RUNNER', 'low',
      `Job '${jobId}' uses deprecated runner image '${tok}' (retires ${retDate}).`,
      'Plan migration to current runner image.',
    );
  }
  return lo === 'ubuntu-slim';
}

function checkActionAdvisories(repo, ref, isSha, pinVer, uLine, add) {
  const list = ACTION_ADVISORIES.get(repo);
  if (!list) return false;
  let hit = false;
  const rSv = !isSha ? parseSemver(ref) : (pinVer ? parseSemver(pinVer) : null);
  for (const adv of list) {
    const shaHit = isSha && adv._shas.has(ref.toLowerCase());
    const lt = adv.affected_lt ? parseSemver(adv.affected_lt) : null;
    const gte = adv.affected_gte ? parseSemver(adv.affected_gte) : null;
    const verHit = rSv && lt
      ? cmpSemver(rSv, lt) < 0 && (!gte || cmpSemver(rSv, gte) >= 0)
      : (!isSha && Boolean(ref) && !rSv && adv.id === 'CVE-2025-30066');
    if (!shaHit && !verHit) continue;
    const tj = adv.id === 'CVE-2025-30066';
    const sev = tj ? 'critical' : (NATIVE_SEV.get(String(adv.severity ?? '').toLowerCase()) ?? 'high');
    const pinNote = isSha && pinVer ? ` (# v${pinVer})` : '';
    const rem = adv.replacement || (adv.fixed ? `Upgrade & SHA-pin >= ${adv.fixed}.` : 'Upgrade & SHA-pin.');
    add(
      tj ? 'GHA-CVE-TJ-ACTIONS' : 'GHA-CVE-KNOWN-ACTIONS',
      sev,
      uLine,
      `${repo}@${ref}${pinNote} affected by ${adv.id} (${adv.affected ?? adv.ghsa}).`,
      rem,
    );
    hit = true;
  }
  return hit;
}

function collectFileWritesWithGroups(runText) {
  const writes = [...extractGithubFileWrites(runText)];
  GROUP_FILE_CMD_RE.lastIndex = 0;
  for (let m; (m = GROUP_FILE_CMD_RE.exec(runText)) !== null;) {
    const body = m[1];
    const target = (m[2] ?? m[3]).toUpperCase();
    const hdMatch = body.match(/([A-Za-z_][A-Za-z0-9_-]*)<<([^\s"']+)/);
    const kvMatch = !hdMatch ? body.match(/(?:^|[\s"'])([A-Za-z_][A-Za-z0-9_-]*)=([^\n"']*)/) : null;
    const key = hdMatch?.[1] ?? kvMatch?.[1] ?? '';
    const delimiter = hdMatch ? hdMatch[2] : null;
    if (key || target === 'GITHUB_PATH') {
      writes.push({
        target, key, valueSpan: body, offset: m.index,
        isHeredoc: Boolean(hdMatch), delimiter, quotedDelimiter: false,
      });
    }
  }
  return writes;
}

function checkStepRunInjection(runNode, rawVal, runText, baseLine, atOffset, ctx) {
  const {
    file, stepId, stepOutputTaint, trigs, isComposite,
    hasPrTarget, hasIssueComment, hasAuthGuard, allUntrEnv, add, lineBias,
  } = ctx;
  for (const ex of extractGhaExpressions(runNode)) {
    const ln = lineBias ?? exprLineOf(rawVal, ex, baseLine);
    if (classifyDirectUntrustedExpr(ex.inner, { triggerSet: trigs, isComposite })) {
      add('GHA-EXPR-INJECTION', 'critical', ln, 'Untrusted expression in run:.', 'Use `env:` + `"$VAR"`.');
    } else if (stepOutputTaint?.size) {
      for (const sr of extractStepOutputRefs(ex.inner)) {
        const src = stepOutputTaint.get(`${sr.stepId}.${sr.outputName}`) ?? stepOutputTaint.get(`${sr.stepId}.*`);
        if (src) {
          add(
            'GHA-TAINT-STEP-OUTPUT', 'critical', ln,
            `Tainted step output \`steps.${sr.stepId}.outputs.${sr.outputName}\` interpolated in run:.`,
            'Pass step output via `env:` and double-quote `"$VAR"` in shell.',
            [src, { file, line: ln, label: `sink run: steps.${sr.stepId}.outputs.${sr.outputName}` }],
          );
          break;
        }
      }
    }
    if (hasPrTarget && /git\s+(?:checkout|fetch)/i.test(runText) && hasPrHeadRef(ex.inner)) {
      add('GHA-PULL-REQUEST-TARGET', 'critical', ln, 'pull_request_target checks out PR head.', 'Use `pull_request`.');
    }
  }
  if (hasIssueComment && !hasAuthGuard) {
    const icm = /\b(?:gh\s+pr\s+checkout|git\s+(?:fetch|checkout)[^\r\n]*\bpull\/)/i.exec(runText);
    if (icm) {
      add(
        'GHA-ISSUE-COMMENT-UNSAFE', 'high', atOffset(icm.index),
        'issue_comment checks out PR code without author_association guard.', 'Gate with `author_association`.',
      );
    }
  }
  for (const w of collectFileWritesWithGroups(runText)) {
    const spanExprs = extractGhaExpressions(w.valueSpan);
    const hasDirUntr = spanExprs.some((ex) => classifyDirectUntrustedExpr(ex.inner, { triggerSet: trigs, isComposite }));
    const hasEnvUntr = extractShellEnvReads(w.valueSpan).some((v) => allUntrEnv.has(v));
    if (!hasDirUntr && !hasEnvUntr) continue;
    if (w.target === 'GITHUB_OUTPUT' && stepId && w.key && stepOutputTaint) {
      const srcHop = { file, line: atOffset(w.offset), label: `write $GITHUB_OUTPUT (${w.key})` };
      stepOutputTaint.set(`${stepId}.${w.key}`, srcHop);
      stepOutputTaint.set(`${stepId}.*`, srcHop);
    }
    if (w.target !== 'GITHUB_ENV' && w.target !== 'GITHUB_PATH') continue;
    const hasDynamicDelim = w.isHeredoc && !w.quotedDelimiter && /(?:\$|`)/.test(String(w.delimiter ?? ''));
    if (!hasDynamicDelim) {
      add(
        'GHA-GITHUB-ENV-INJECTION', 'high', atOffset(w.offset),
        'Untrusted value written to GITHUB_ENV/GITHUB_PATH.',
        'Validate input and use random heredoc delimiter.',
      );
    }
  }
}

function checkStepRunFlagsAndPublish(runText, baseLine, atOffset, ctx) {
  const { jobId, hasLowTrust, hasIdTokenWrite, usesSlim, staticTok, seenLowCache, add } = ctx;
  if (hasLowTrust) {
    const cm = /\bACTIONS_CACHE_MODE\s*=\s*['"]?write['"]?(?=$|[\s;'"&|])/i.exec(runText);
    if (cm) {
      const ln = atOffset(cm.index);
      if (!seenLowCache.has(ln)) {
        seenLowCache.add(ln);
        add(
          'GHA-LOW-TRUST-CACHE-WRITE', 'high', ln,
          'Cache write enabled on low-trust trigger.', 'Keep default `read` cache mode.',
        );
      }
    }
  }
  const ym = AI_CLI_YOLO_RE.exec(runText);
  if (ym) {
    add(
      'GHA-AI-AGENT-UNSAFE', 'high', atOffset(ym.index),
      'AI coding CLI passes permission-bypass flag.', 'Remove `--yolo` / `--dangerously-skip-permissions`.',
    );
  }
  if (usesSlim && DOCKER_CLI_RE.test(stripShellComments(runText))) {
    add(
      'GHA-UBUNTU-SLIM-LIMIT', 'medium', baseLine,
      `Job '${jobId}' invokes \`docker\` CLI on daemonless \`ubuntu-slim\`.`,
      'Use `ubuntu-24.04` for Docker daemon commands.',
    );
  }
  for (const pa of PKG_ADVISORIES) {
    if (pa._re.test(runText)) {
      add(
        pa.id === 'CVE-2025-36852' ? 'GHA-CVE-NX-CACHE' : 'GHA-CVE-KNOWN-ACTIONS',
        NATIVE_SEV.get(String(pa.severity ?? '').toLowerCase()) ?? 'critical',
        baseLine,
        `Deprecated/vulnerable package (${pa.id}).`,
        pa.replacement ?? 'Migrate to supported remote cache.',
      );
    }
  }
  if (!hasIdTokenWrite && PUBLISH_CMD_RE.test(runText) && (staticTok || STATIC_TOK_RUN_RE.test(runText))) {
    add(
      'GHA-STATIC-PUBLISH-TOKEN', 'medium', baseLine,
      'Static publish token without OIDC `id-token: write` (npm classic tokens revoked 2025-12-09).',
      'Use OIDC Trusted Publishing (`id-token: write`).',
    );
  }
}

function checkStepRun(runEntry, doc, ctx) {
  const rawVal = runEntry.value;
  const runNode = derefNode(rawVal, doc);
  if (!runNode || runNode.kind !== 'scalar') return;
  const runText = String(runNode.value ?? '');
  if (!runText) return;
  const baseLine = ctx.lineBias ?? runEntry.line;
  const atOffset = (off) => (ctx.lineBias ? ctx.lineBias : (rawVal?.kind === 'alias' ? rawVal.line : lineOfOffset(runNode, off)));
  checkStepRunInjection(runNode, rawVal, runText, baseLine, atOffset, ctx);
  checkStepRunFlagsAndPublish(runText, baseLine, atOffset, ctx);
}

function checkAiAgentAction(repo, withMap, doc, uLine, ctx) {
  const {
    file, jobId, trigs, isComposite, hasAiUntrusted, hasIssueTrig,
    hasWritePerm, hasAuthGuard, allUntrEnv, add, lineBias,
  } = ctx;
  if (hasAiUntrusted && !hasAuthGuard) {
    add(
      'GHA-AI-AGENT-UNSAFE', 'high', uLine,
      `AI agent ${repo} runs on untrusted trigger without author_association guard.`,
      'Gate with `author_association`.',
    );
  }
  const withTokens = withMap ? collectScalarTokens(withMap, doc, uLine) : [];
  if (withTokens.some((t) => AI_YOLO_RE.test(t.token))) {
    add(
      'GHA-AI-AGENT-UNSAFE', 'high', uLine,
      `AI agent ${repo} passes permission-bypass flag.`,
      'Remove `--yolo` / `--dangerously-skip-permissions`.',
    );
  }
  let pHit = false;
  for (const pk of ['prompt', 'direct_prompt', 'custom_instructions']) {
    const pe = withMap ? getEntry(withMap, pk, doc) : null;
    if (!pe) continue;
    for (const ex of extractGhaExpressions(derefNode(pe.value, doc) ?? '')) {
      if (classifyDirectUntrustedExpr(ex.inner, { triggerSet: trigs, isComposite })) {
        const ln = lineBias ?? exprLineOf(pe.value, ex, pe.line || uLine);
        add(
          'GHA-AI-AGENT-UNSAFE', 'high', ln,
          `Untrusted expression in ${repo} \`with.${pk}\` (LLM prompt injection).`,
          'Avoid interpolating untrusted text into prompts.',
        );
        pHit = true;
      }
    }
  }
  const anyWithUntr = withTokens.some((t) =>
    extractGhaExpressions(t.node ?? t.token)
      .some((ex) => classifyDirectUntrustedExpr(ex.inner, { triggerSet: trigs, isComposite })),
  );
  const isGeminiTriage = isRepo(repo, 'google-github-actions/run-gemini-cli')
    && hasWritePerm && (hasIssueTrig || /triage/i.test(`${file} ${jobId}`));
  if (isGeminiTriage && (pHit || anyWithUntr || allUntrEnv.size > 0)) {
    add(
      'GHA-AI-AGENT-UNSAFE', 'critical', uLine,
      'run-gemini-cli issue-triage pattern with write perms & untrusted input (CVE-2026-85259).',
      'Patch copied triage workflow YAML.',
    );
  }
}

function checkActionPinAndVersion(uSpec, repo, ref, isSha, pinVer, pm, uLine, usesSlim, add) {
  const advHit = checkActionAdvisories(repo, ref, isSha, pinVer, uLine, add);
  const banned = BANNED_USES.get(repo);
  if (!advHit && banned) add(banned[0], banned[1], uLine, banned[2], banned[3]);
  else if (repo === 'astral-sh/setup-uv' && /^v(?:[89]|[1-9]\d+)(?:\.\d+)?$/i.test(ref)) {
    add('GHA-SETUP-UV-FLOATING', 'high', uLine, `Floating astral-sh/setup-uv@${ref} fails on >=v8.`, 'Pin patch or SHA.');
  }
  const core = CORE_MAJORS.get(repo) ?? (isRepo(repo, 'gradle/actions') ? CORE_MAJORS.get('gradle/actions') : null);
  const tm = ref.match(/^v(\d+)(?:\.\d+)*$/i);
  const latestLabel = CORE_META.get(repo)?.latest ?? (core ? `v${core[0]}` : '');
  if (core && tm && Number(tm[1]) < core[0]) {
    add(
      'GHA-OUTDATED-CORE-ACTION', Number(tm[1]) <= core[1] ? 'high' : 'medium', uLine,
      `Outdated ${repo}@${ref} (baseline: @v${core[0]}).`, `Upgrade to @v${core[0]} (${latestLabel}).`,
    );
  } else if (core && pm !== null && pm < core[0]) {
    add(
      'GHA-OUTDATED-CORE-ACTION', pm <= core[1] ? 'high' : 'medium', uLine,
      `Outdated ${repo}@v${pm} via pin comment (baseline: @v${core[0]}).`, `Upgrade to @v${core[0]} (${latestLabel}).`,
    );
  }
  if (ref && !isSha) {
    add('GHA-UNPINNED-ACTION', 'medium', uLine, `Action ${uSpec} is not pinned to a 40-char SHA.`, 'Pin via `pinact run`.');
  }
  if (usesSlim && DOCKER_DAEMON_ACTIONS.has(repo)) {
    add(
      'GHA-UBUNTU-SLIM-LIMIT', 'medium', uLine,
      `Action ${repo} requires Docker daemon unavailable on \`ubuntu-slim\`.`,
      'Use `ubuntu-24.04` for Docker build/login actions.',
    );
  }
}

function checkCheckoutAndScriptUses(repo, wEntry, wStr, doc, uLine, ctx) {
  const { trigs, isComposite, hasPrTarget, hasIssueComment, hasAuthGuard, callerInputsMap, add, lineBias } = ctx;
  if (isRepo(repo, 'actions/checkout')) {
    let rv = wStr('ref');
    if (callerInputsMap && rv) {
      for (const inpName of extractInputsRefs(rv)) {
        if (callerInputsMap.has(inpName)) rv += ` ${callerInputsMap.get(inpName)}`;
      }
    }
    const refExprs = extractGhaExpressions(rv);
    const checksPrHead = refExprs.some((ex) => hasPrHeadRef(ex.inner)) || hasPrHeadRef(rv);
    if (hasPrTarget && (checksPrHead || /^true$/i.test(wStr('allow-unsafe-pr-checkout').trim()))) {
      add(
        'GHA-PULL-REQUEST-TARGET', 'critical', uLine,
        'pull_request_target checks out untrusted PR head.', 'Use `pull_request`.',
      );
    }
    const normRef = refExprs.map((e) => e.normalized).join(' ') || rv;
    if (hasIssueComment && !hasAuthGuard && ISSUE_COMMENT_REF_RE.test(normRef)) {
      add(
        'GHA-ISSUE-COMMENT-UNSAFE', 'high', uLine,
        'issue_comment checks out PR head without author_association guard.', 'Gate with `author_association`.',
      );
    }
    if (!callerInputsMap) {
      if (/^0$/.test(wStr('fetch-depth').trim()) && !/^(?:blob:none|tree:0)$/i.test(wStr('filter').trim())) {
        add(
          'GHA-FULL-CLONE', 'medium', uLine,
          'Full clone (`fetch-depth: 0`) without `filter: blob:none`.', 'Add `filter: blob:none`.',
        );
      }
      if (!/^false$/i.test(wStr('persist-credentials').trim())) {
        add(
          'GHA-CHECKOUT-PERSIST-CREDS', 'low', uLine,
          'actions/checkout lacks `persist-credentials: false`.', 'Set `persist-credentials: false`.',
        );
      }
    }
  }
  if (isRepo(repo, 'actions/github-script')) {
    const se = wEntry('script');
    if (se) {
      for (const ex of extractGhaExpressions(derefNode(se.value, doc) ?? '')) {
        if (classifyDirectUntrustedExpr(ex.inner, { triggerSet: trigs, isComposite })) {
          const ln = lineBias ?? exprLineOf(se.value, ex, se.line || uLine);
          add(
            'GHA-EXPR-INJECTION', 'critical', ln,
            'Untrusted expression in actions/github-script `with.script`.',
            'Pass via `env:` and read from the environment.',
          );
        }
      }
    }
  }
}

function checkLowTrustAndCacheUses(repo, wEntry, wStr, doc, uLine, ctx) {
  const { hasLowTrust, hasIssueComment, hasAuthGuard, callerInputsMap, seenLowCache, add, lineBias } = ctx;
  if (hasLowTrust) {
    if (/^write$/i.test(wStr('cache-mode').trim())) {
      const cl = lineBias ?? (wEntry('cache-mode')?.line || uLine);
      if (!seenLowCache.has(cl)) {
        seenLowCache.add(cl);
        add(
          'GHA-LOW-TRUST-CACHE-WRITE', 'high', cl,
          'cache-mode: write enabled on low-trust trigger.', 'Keep default `read` cache mode.',
        );
      }
    }
    if (isRepo(repo, 'actions/cache/save') && !(hasIssueComment && hasAuthGuard) && !seenLowCache.has(uLine)) {
      seenLowCache.add(uLine);
      add(
        'GHA-LOW-TRUST-CACHE-WRITE', 'high', uLine,
        'actions/cache/save writes to shared cache on unguarded low-trust trigger.',
        'Gate with `author_association` or avoid saving cache on low-trust triggers.',
      );
    }
  }
  if (isRepo(repo, 'actions/cache') && !callerInputsMap) {
    const pe = wEntry('path');
    const pNode = pe ? derefNode(pe.value, doc) : null;
    const pLines = pNode?.kind === 'seq' ? getSeqStrings(pNode, doc) : String(pNode?.value ?? '').split(/\r?\n/);
    const hasNm = pLines.map((x) => x.trim())
      .some((e) => e && !e.startsWith('!') && /(?:^|[/'"`\s])node_modules(?:\b|\/|$)/i.test(e));
    const hasShaKey = extractGhaExpressions(wStr('key')).some((ex) => /\bgithub\.(?:sha|run_id)\b/i.test(ex.lower));
    if (hasNm || hasShaKey) {
      add(
        'GHA-CACHE-THRASH', 'high', uLine,
        'Caching node_modules directly or keying on github.sha/run_id.', 'Cache PM store on lockfile.',
      );
    }
  }
}

function checkArtifactAndMiscUses(repo, ref, pm, wEntry, wStr, uLine, ctx) {
  const { hasPr, hasWfRun, hasSafeWfRun, hasMatrix, hasIdTokenWrite, hasPrPerm, permScoped, callerInputsMap, add } = ctx;
  if (isRepo(repo, 'actions/upload-artifact') && /^false$/i.test(wStr('archive').trim())) {
    const pathHasMatrix = extractGhaExpressions(wStr('path')).some((ex) => /\bmatrix\./i.test(ex.lower));
    if (wEntry('name') || (hasMatrix && !pathHasMatrix)) {
      add(
        'GHA-ARTIFACT-ARCHIVE-FALSE', 'high', uLine,
        'upload-artifact `archive: false` ignores `name:` / collides.', 'Include `${{ matrix.* }}` in path.',
      );
    }
  }
  if (isRepo(repo, 'actions/download-artifact') && hasWfRun && !hasSafeWfRun) {
    add(
      'GHA-WORKFLOW-RUN-ARTIFACT', 'high', uLine,
      'actions/download-artifact inside workflow_run without same-repo guard.',
      'Treat artifacts as untrusted or guard on `head_repository`.',
    );
  }
  const isGradleV6 = isRepo(repo, 'gradle/actions') && (/^v6(?:\.|$)/i.test(ref) || pm === 6);
  if (isGradleV6 && !/^basic$/i.test(wStr('cache-provider').trim()) && !callerInputsMap) {
    add(
      'GHA-GRADLE-LICENSE', 'low', uLine,
      'gradle/actions@v6 defaults to split-licensed caching.', 'Set `cache-provider: basic`.',
    );
  }
  if (repo === 'dorny/paths-filter' && hasPr && permScoped && !hasPrPerm) {
    add(
      'GHA-MISSING-PR-PERM', 'medium', uLine,
      'dorny/paths-filter needs `pull-requests: read`.', 'Grant `pull-requests: read`.',
    );
  }
  if (repo === 'pypa/gh-action-pypi-publish' && !hasIdTokenWrite && !callerInputsMap) {
    if (/\$\{\{\s*secrets\./i.test(wStr('password'))) {
      add(
        'GHA-STATIC-PUBLISH-TOKEN', 'medium', uLine,
        'PyPI publish uses static secret password without OIDC `id-token: write`.',
        'Use PyPI Trusted Publishing (`id-token: write`).',
      );
    }
  }
}

function checkStepUses(usesEntry, withEntry, doc, ctx) {
  const { rawLines, usesSlim, add, onCache, lineBias } = ctx;
  const usesNode = derefNode(usesEntry.value, doc);
  const uSpec = usesNode?.kind === 'scalar' && usesNode.value !== null ? String(usesNode.value).trim() : '';
  if (!uSpec || uSpec.startsWith('./')) return;
  const uLine = lineBias ?? (usesEntry.value?.kind === 'alias' ? usesEntry.line : (usesNode?.line || usesEntry.line));

  if (uSpec.toLowerCase().startsWith('docker://')) {
    if (usesSlim) {
      add(
        'GHA-UBUNTU-SLIM-LIMIT', 'medium', uLine,
        `Docker action ${uSpec} is unsupported on daemonless \`ubuntu-slim\`.`,
        'Use `ubuntu-24.04` for container actions.',
      );
    }
    if (!/@sha256:/i.test(uSpec)) {
      add('GHA-UNPINNED-ACTION', 'medium', uLine, `Docker action ${uSpec} lacks @sha256.`, 'Pin `@sha256:<digest>`.');
    }
    return;
  }

  const at = uSpec.lastIndexOf('@');
  const repo = (at > 0 ? uSpec.slice(0, at) : uSpec).toLowerCase();
  const ref = at > 0 ? uSpec.slice(at + 1) : '';
  const isSha = /^[0-9a-f]{40}$/i.test(ref);
  const rawLine = rawLines?.[(usesNode?.line || usesEntry.line) - 1] ?? '';
  const pinVer = isSha ? pinVerOf(rawLine, ref) : null;
  const pm = pinVer ? Number(pinVer.split('.')[0]) : null;
  const withMap = withEntry ? derefNode(withEntry.value, doc) : null;
  const wEntry = (k) => {
    if (!withMap || withMap.kind !== 'map') return null;
    const lk = k.toLowerCase();
    return getMapEntries(withMap, doc).find((e) => e.key.toLowerCase() === lk) ?? null;
  };
  const wStr = (k) => {
    const e = wEntry(k);
    const v = e ? derefNode(e.value, doc) : null;
    return v?.kind === 'scalar' && v.value !== null ? String(v.value) : '';
  };

  if (!ctx.callerInputsMap) {
    checkActionPinAndVersion(uSpec, repo, ref, isSha, pinVer, pm, uLine, usesSlim, add);
  }
  if (isRepo(repo, 'actions/setup-go') && !/^false$/i.test(wStr('cache').trim())) onCache?.();
  checkCheckoutAndScriptUses(repo, wEntry, wStr, doc, uLine, ctx);
  checkLowTrustAndCacheUses(repo, wEntry, wStr, doc, uLine, ctx);
  checkArtifactAndMiscUses(repo, ref, pm, wEntry, wStr, uLine, ctx);
  if (AI_AGENTS.some((a) => isRepo(repo, a))) checkAiAgentAction(repo, withMap, doc, uLine, ctx);
}

function lintStepNode(rawStep, doc, baseCtx) {
  const stepMap = derefNode(rawStep, doc);
  if (!stepMap || stepMap.kind !== 'map') return;
  const lineBias = rawStep?.kind === 'alias' ? rawStep.line : null;
  const stepId = getStr(stepMap, 'id', doc)?.trim() ?? '';
  const stepIf = getStr(stepMap, 'if', doc) ?? '';
  const sEnv = scanEnvNode(
    getEntry(stepMap, 'env', doc), doc, baseCtx.trigs, baseCtx.isComposite,
    baseCtx.hasLowTrust, baseCtx.seenLowCache, baseCtx.add,
  );
  const stepCtx = {
    ...baseCtx,
    stepId,
    allUntrEnv: new Set([...baseCtx.jobEnvUntrusted, ...sEnv.untrusted]),
    staticTok: baseCtx.jobStaticTok || sEnv.staticTok,
    hasAuthGuard: baseCtx.jobAuthGuard || /\bauthor_association\b/i.test(stepIf),
    hasSafeWfRun: baseCtx.jobSafeWfRun || WF_SAFE_RUN_RE.test(stepIf),
    lineBias,
  };
  const runEntry = getEntry(stepMap, 'run', doc);
  if (runEntry) checkStepRun(runEntry, doc, stepCtx);
  const usesEntry = getEntry(stepMap, 'uses', doc);
  if (usesEntry) checkStepUses(usesEntry, getEntry(stepMap, 'with', doc), doc, stepCtx);
}

function extractNeedsWithLines(jobMap, doc) {
  const entry = getEntry(jobMap, 'needs', doc);
  const val = entry ? derefNode(entry.value, doc) : null;
  if (!val) return { entry, items: [] };
  if (val.kind === 'scalar' && val.value !== null && String(val.value).trim()) {
    return { entry, items: [{ id: String(val.value).trim(), line: val.line || entry.line }] };
  }
  if (val.kind !== 'seq') return { entry, items: [] };
  const items = [];
  for (const raw of val.items) {
    const it = derefNode(raw, doc);
    if (it?.kind === 'scalar' && it.value !== null && String(it.value).trim()) {
      items.push({ id: String(it.value).trim(), line: it.line || entry.line });
    }
  }
  return { entry, items };
}

function reconstructCyclePath(scc, jobsById) {
  const sccSet = new Set(scc);
  const start = scc.slice().sort((a, b) => jobsById.get(a).line - jobsById.get(b).line)[0];
  const pathArr = [start];
  const seen = new Set([start]);
  let cur = start;
  for (;;) {
    const nx = (jobsById.get(cur)?.needsItems ?? []).find((x) => sccSet.has(x.id));
    if (!nx) break;
    pathArr.push(nx.id);
    if (seen.has(nx.id)) break;
    seen.add(nx.id);
    cur = nx.id;
  }
  const firstJob = jobsById.get(start);
  const firstNeedLine = firstJob?.needsItems.find((x) => sccSet.has(x.id))?.line;
  return { scc, cyclePath: pathArr, line: firstNeedLine || firstJob.line };
}

function findJobCycles(jobsById) {
  let index = 0;
  const idxMap = new Map(), lowMap = new Map(), onStack = new Set(), stack = [], cycles = [];
  const dfs = (u) => {
    idxMap.set(u, index);
    lowMap.set(u, index);
    index += 1;
    stack.push(u);
    onStack.add(u);
    const job = jobsById.get(u);
    for (const n of job?.needsItems ?? []) {
      const v = n.id;
      if (!jobsById.has(v)) continue;
      if (v === u) { cycles.push({ scc: [u], cyclePath: [u, u], line: n.line || job.line }); continue; }
      if (!idxMap.has(v)) { dfs(v); lowMap.set(u, Math.min(lowMap.get(u), lowMap.get(v))); }
      else if (onStack.has(v)) lowMap.set(u, Math.min(lowMap.get(u), idxMap.get(v)));
    }
    if (lowMap.get(u) === idxMap.get(u)) {
      const scc = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); scc.push(w); } while (w !== u);
      if (scc.length > 1) cycles.push(reconstructCyclePath(scc, jobsById));
    }
  };
  for (const id of jobsById.keys()) if (!idxMap.has(id)) dfs(id);
  return cycles;
}

function isConstantFalseIf(ifStr) {
  if (!ifStr) return false;
  const t = ifStr.trim();
  const inner = t.startsWith('${{') && t.endsWith('}}') ? t.slice(3, -2).trim() : t;
  return /^['"]?false['"]?$/i.test(inner);
}

function isExcludedFromPr(ifStr, hasPrOrMq) {
  if (!hasPrOrMq || !ifStr) return false;
  const code = ifStr.toLowerCase();
  const pushOnly = /\bgithub\.event_name\s*==\s*['"](?:push|schedule|release|workflow_dispatch)['"]/.test(code);
  if (pushOnly && !/\bpull_request|\bmerge_group/.test(code)) return true;
  return /\bstartsWith\s*\(\s*github\.ref\s*,\s*['"]refs\/tags\//i.test(ifStr) && !/\bpull_request/.test(code);
}

function inspectGateSoundness(jobRec, doc) {
  let readsNeeds = false, canFail = false, usesGateAction = false;
  const scanExprText = (txt) => {
    for (const ex of extractGhaExpressions(txt)) {
      if (checksNeedsResult(ex.inner) || /\bneeds\.[a-z0-9_*-]+\.result\b|\btojson\s*\(\s*needs\s*\)/i.test(ex.lower)) {
        readsNeeds = true;
      }
    }
  };
  const jobEnv = getVal(jobRec.map, 'env', doc);
  if (jobEnv?.kind === 'map') {
    for (const e of getMapEntries(jobEnv, doc)) scanExprText(getStr(jobEnv, e.key, doc) ?? '');
  }
  const stepsSeq = getVal(jobRec.map, 'steps', doc);
  for (const rs of stepsSeq?.kind === 'seq' ? stepsSeq.items : []) {
    const sm = derefNode(rs, doc);
    if (!sm || sm.kind !== 'map') continue;
    if (GATE_ACTION_RE.test(getStr(sm, 'uses', doc) ?? '')) usesGateAction = true;
    scanExprText(getStr(sm, 'if', doc) ?? '');
    const se = getVal(sm, 'env', doc);
    for (const e of se?.kind === 'map' ? getMapEntries(se, doc) : []) scanExprText(getStr(se, e.key, doc) ?? '');
    const runStr = getStr(sm, 'run', doc) ?? '';
    if (runStr) {
      scanExprText(runStr);
      if (GATE_FAIL_CMD_RE.test(stripShellComments(runStr))) canFail = true;
    }
    const wm = getVal(sm, 'with', doc);
    for (const e of wm?.kind === 'map' ? getMapEntries(wm, doc) : []) {
      const ws = getStr(wm, e.key, doc) ?? '';
      scanExprText(ws);
      if (e.key.toLowerCase() === 'script' && GATE_FAIL_CMD_RE.test(ws)) canFail = true;
    }
  }
  return usesGateAction || (readsNeeds && canFail);
}

function isAggregatorGateJob(j) {
  const namedGate = GATE_ID_RE.test(j.id) || GATE_NAME_RE.test(j.displayName);
  if (namedGate && (j.needsItems.length >= 1 || callsAlways(j.ifStr))) return true;
  return j.needsItems.length >= 2
    && callsAlways(j.ifStr)
    && !DEPLOY_JOB_RE.test(j.id)
    && !j.hasEnvironment
    && !NON_GATE_AUX_RE.test(`${j.id} ${j.displayName}`);
}

function checkSingleGateJob(g, jobsById, hasPrOrMq, doc, add) {
  const ancestors = new Set();
  const q = g.needsItems.map((x) => x.id).filter((id) => id !== g.id && jobsById.has(id));
  while (q.length) {
    const cur = q.pop();
    if (ancestors.has(cur)) continue;
    ancestors.add(cur);
    for (const up of jobsById.get(cur)?.needsItems ?? []) {
      if (up.id !== g.id && jobsById.has(up.id) && !ancestors.has(up.id)) q.push(up.id);
    }
  }
  const missing = [];
  for (const sib of jobsById.values()) {
    if (sib.id === g.id || isAggregatorGateJob(sib)) continue;
    if (DEPLOY_JOB_RE.test(sib.id) || sib.hasEnvironment) continue;
    if (isConstantFalseIf(sib.ifStr) || isExcludedFromPr(sib.ifStr, hasPrOrMq)) continue;
    if (!ancestors.has(sib.id)) missing.push(sib.id);
  }
  if (missing.length) {
    add(
      'GHA-GATE-INCOMPLETE', 'high', g.needsLine || g.line,
      `Aggregator gate '${g.id}' omits job(s) from needs: ${missing.join(', ')}.`,
      `Add [${missing.join(', ')}] to '${g.id}' needs:.`,
    );
  }
  if (callsAlways(g.ifStr)) {
    if (!inspectGateSoundness(g, doc)) {
      add(
        'GHA-GATE-VACUOUS', 'critical', g.line,
        `Aggregator gate '${g.id}' uses \`if: always()\` without failing on upstream \`needs.*.result\` failures.`,
        'Inspect `needs.*.result` or `toJSON(needs)` and `exit 1` on failure or cancellation.',
      );
    }
    return;
  }
  const namedGate = GATE_ID_RE.test(g.id) || GATE_NAME_RE.test(g.displayName);
  const hasCondUp = [...ancestors].some((id) => Boolean(jobsById.get(id)?.ifStr));
  if (namedGate && !/\bcancelled\s*\(\s*\)/i.test(g.ifStr) && hasCondUp) {
    add(
      'GHA-GATE-SKIP-HANG', 'medium', g.ifLine || g.line,
      `Aggregator gate '${g.id}' depends on conditional job(s) without \`if: always()\`.`,
      'Add `if: always()` and verify `needs.*.result` so skipped jobs do not hang branch protection.',
    );
  }
}

function checkWorkflowDagAndGates(jobsById, trigs, doc, add) {
  for (const job of jobsById.values()) {
    if (isConstantFalseIf(job.ifStr)) {
      add(
        'GHA-DAG-UNREACHABLE', 'medium', job.ifLine || job.line,
        `Job '${job.id}' has constant \`if: false\` and is unreachable.`,
        'Remove dead job or fix `if:` condition.',
      );
    }
    for (const n of job.needsItems) {
      if (!jobsById.has(n.id)) {
        add(
          'GHA-DAG-DANGLING-NEEDS', 'high', n.line,
          `Job '${job.id}' needs non-existent job '${n.id}'.`,
          'Update `needs:` to reference an existing job ID.',
        );
      }
    }
  }
  for (const cyc of findJobCycles(jobsById)) {
    add(
      'GHA-DAG-CYCLE', 'critical', cyc.line,
      `Cyclic job dependency in needs: ${cyc.cyclePath.join(' -> ')}.`,
      'Break the dependency cycle so workflow jobs form a valid DAG.',
    );
  }
  const hasPrOrMq = trigs.has('pull_request') || trigs.has('merge_group');
  for (const g of jobsById.values()) {
    if (isAggregatorGateJob(g)) checkSingleGateJob(g, jobsById, hasPrOrMq, doc, add);
  }
}

function collectDynamicMatrixRunnerTokens(matrixNode, jobMap, jobsById, doc, fallbackLine) {
  const dynamicTokens = [];
  const scanScriptQuotes = (txt, ln) => {
    for (const m of String(txt ?? '').matchAll(/["']([a-z0-9][a-z0-9._-]{2,45})["']/gi)) {
      dynamicTokens.push({ token: m[1], line: ln });
    }
  };
  const scanStepsOf = (targetMap, stepFilterId, ln) => {
    const steps = getVal(targetMap, 'steps', doc);
    for (const rs of steps?.kind === 'seq' ? steps.items : []) {
      const sm = derefNode(rs, doc);
      if (sm?.kind === 'map' && (!stepFilterId || stepFilterId === '*' || getStr(sm, 'id', doc) === stepFilterId)) {
        scanScriptQuotes(getStr(sm, 'run', doc), ln);
      }
    }
  };
  for (const sc of collectScalarTokens(matrixNode, doc, fallbackLine)) {
    for (const ex of extractGhaExpressions(sc.node ?? sc.token)) {
      if (!/\bfromjson\s*\(/i.test(ex.lower)) continue;
      for (const nr of extractNeedsOutputRefs(ex.inner)) {
        const up = jobsById.get(nr.jobId);
        if (up) scanStepsOf(up.map, null, sc.line);
      }
      for (const sr of extractStepOutputRefs(ex.inner)) scanStepsOf(jobMap, sr.stepId, sc.line);
    }
  }
  return dynamicTokens;
}

function lintJobServices(svcEntry, doc, add) {
  const svcMap = derefNode(svcEntry.value, doc);
  if (!svcMap || svcMap.kind !== 'map') return;
  for (const se of getMapEntries(svcMap, doc)) {
    const sNode = derefNode(se.value, doc);
    if (!sNode || sNode.kind !== 'map') continue;
    const optEntry = getEntry(sNode, 'options', doc);
    const optStr = getStr(sNode, 'options', doc) ?? '';
    if (optEntry && /(?:^|[\s'"])--name(?:=|\s)/.test(optStr)) {
      add('GHA-SERVICE-PG-BUGS', 'high', optEntry.line, `Service '${se.key}' passes --name.`, 'Remove `--name`.');
    }
    const imgStr = getStr(sNode, 'image', doc) ?? '';
    if (!/^(?:[^/\s'"]+\/)*postgres:(?:1[89]|[2-9]\d)\b/i.test(imgStr.trim())) continue;
    if (optEntry && /\/var\/lib\/postgresql\/data\b/.test(optStr)) {
      add(
        'GHA-SERVICE-PG-BUGS', 'high', optEntry.line,
        `PG 18+ '${se.key}' mounts legacy data path.`, 'Mount `/var/lib/postgresql`.',
      );
      continue;
    }
    const volEntry = getEntry(sNode, 'volumes', doc);
    for (const vt of volEntry ? collectScalarTokens(volEntry.value, doc, volEntry.line) : []) {
      if (/\/var\/lib\/postgresql\/data\b/.test(vt.token)) {
        add(
          'GHA-SERVICE-PG-BUGS', 'high', vt.line,
          `PG 18+ '${se.key}' mounts legacy data path.`, 'Mount `/var/lib/postgresql`.',
        );
        break;
      }
    }
  }
}

function checkWorkflowConcurrency(topConc, jobList, isCallOnly, hasPr, startLine, add) {
  if (isCallOnly) return;
  const allConc = jobList.length > 0 && jobList.every((j) => j.conc.has);
  if (!topConc.has && !allConc) {
    add(
      'GHA-NO-CONCURRENCY', 'medium', startLine,
      'Missing concurrency: block.', 'Add `concurrency:` with `cancel-in-progress`.',
    );
  } else if (topConc.has && hasPr && topConc.lacksCancel) {
    add('GHA-NO-CONCURRENCY', 'medium', topConc.line, 'PR concurrency: lacks cancel-in-progress.', 'Set `cancel-in-progress`.');
  }
  if (hasPr && (topConc.has || allConc)) {
    for (const j of jobList) {
      if (j.conc.has && !DEPLOY_JOB_RE.test(j.id) && j.conc.lacksCancel) {
        add(
          'GHA-NO-CONCURRENCY', 'medium', j.conc.line,
          `Job '${j.id}' PR concurrency: lacks cancel-in-progress.`, 'Set `cancel-in-progress`.',
        );
      }
    }
  }
}

function checkJobRunnersAndMatrix(job, jobsById, wf, doc, add) {
  const jm = job.map;
  const seenRun = new Set();
  let usesSlim = false;
  let hasMatrix = false;
  const roEntry = getEntry(jm, 'runs-on', doc);
  if (roEntry) {
    for (const rt of collectScalarTokens(roEntry.value, doc, roEntry.line)) {
      if (checkRunnerTok(rt.token, job.id, rt.line, seenRun, add)) usesSlim = true;
    }
  }
  const stratEntry = getEntry(jm, 'strategy', doc);
  const stratMap = stratEntry ? derefNode(stratEntry.value, doc) : null;
  if (stratMap?.kind === 'map') {
    const mpEntry = getEntry(stratMap, 'max-parallel', doc);
    const mpVal = mpEntry ? String(derefNode(mpEntry.value, doc)?.value ?? '').trim() : '';
    if (mpEntry && mpVal === '1' && !DEPLOY_JOB_RE.test(job.id)) {
      add('GHA-SERIAL-CHAIN', 'medium', mpEntry.line, `Job '${job.id}' sets max-parallel: 1.`, 'Remove `max-parallel: 1`.');
    }
    const matEntry = getEntry(stratMap, 'matrix', doc);
    if (matEntry) {
      hasMatrix = true;
      for (const mt of collectScalarTokens(matEntry.value, doc, matEntry.line, [], new Set(['exclude']))) {
        if (checkRunnerTok(mt.token, job.id, mt.line, seenRun, add)) usesSlim = true;
      }
      for (const dt of collectDynamicMatrixRunnerTokens(matEntry.value, jm, jobsById, doc, matEntry.line)) {
        if (checkRunnerTok(dt.token, job.id, dt.line, seenRun, add)) usesSlim = true;
      }
    }
  }
  const wfJob = wf?.jobs?.get?.(job.id);
  if (wfJob?.runsOn?.matrixExpandedLabels) {
    const fallbackLn = roEntry?.line || job.line;
    for (const lbl of wfJob.runsOn.matrixExpandedLabels) {
      if (checkRunnerTok(String(lbl), job.id, fallbackLn, seenRun, add)) usesSlim = true;
    }
  }
  return { usesSlim, hasMatrix };
}

function checkJobHeaderRules(job, jm, doc, add) {
  const jUsesEntry = getEntry(jm, 'uses', doc);
  const jUses = getStr(jm, 'uses', doc)?.trim() ?? '';
  const stepsEntry = getEntry(jm, 'steps', doc);
  const hasSteps = Boolean(stepsEntry);
  const isReusable = Boolean(jUses) && !hasSteps;
  const toEntry = getEntry(jm, 'timeout-minutes', doc);
  const toVal = toEntry ? derefNode(toEntry.value, doc)?.value : null;
  const toNum = typeof toVal === 'number' && Number.isFinite(toVal)
    ? toVal
    : (/^\d+(?:\.\d+)?$/.test(String(toVal ?? '')) ? Number(toVal) : null);

  if (!isReusable && !toEntry) {
    add('GHA-NO-TIMEOUT', 'medium', job.line, `Job '${job.id}' lacks timeout-minutes.`, 'Set `timeout-minutes:`.');
  }
  if (isReusable && !jUses.startsWith('./')) {
    const ref = jUses.includes('@') ? jUses.slice(jUses.lastIndexOf('@') + 1) : '';
    if (!/^[0-9a-f]{40}$/i.test(ref)) {
      add(
        'GHA-UNPINNED-ACTION', 'medium', jUsesEntry?.line || job.line,
        `Reusable workflow ${jUses} not SHA-pinned.`, 'Pin via `pinact run`.',
      );
    }
  }
  const secEntry = getEntry(jm, 'secrets', doc);
  if (secEntry && /^inherit$/i.test((getStr(jm, 'secrets', doc) ?? '').trim())) {
    add(
      'GHA-SECRETS-INHERIT', 'medium', secEntry.line,
      `Job '${job.id}' uses \`secrets: inherit\`.`, 'Pass only required secrets explicitly.',
    );
  }
  return { stepsEntry, hasSteps, toEntry, toNum };
}

function lintSingleGhaJob(job, docCtx) {
  const {
    file, doc, rawLines, trigs, checkInputs, hasPr, hasPrTarget, hasIssueComment, hasAiUntrusted,
    hasIssueTrig, hasWfRun, hasLowTrust, topPerm, topEnv, seenLowCache, jobsById, wf, repoGraph,
    add, onCache, makeFileAdder,
  } = docCtx;
  const jm = job.map;
  const { stepsEntry, hasSteps, toEntry, toNum } = checkJobHeaderRules(job, jm, doc, add);

  const jPerm = parsePermModel(getEntry(jm, 'permissions', doc), doc);
  if (jPerm.present && jPerm.writeAll) {
    add('GHA-NO-PERMISSIONS', 'critical', jPerm.line, `Job '${job.id}' grants write-all.`, 'Restrict permissions.');
  }
  const effPerm = jPerm.present ? jPerm : topPerm;
  const jEnv = scanEnvNode(getEntry(jm, 'env', doc), doc, trigs, false, hasLowTrust, seenLowCache, add);
  const { usesSlim, hasMatrix } = checkJobRunnersAndMatrix(job, jobsById, wf, doc, add);

  const needsIds = job.needsItems.map((n) => n.id);
  if (FAST_JOB_RE.test(job.id) && needsIds.length > 0 && needsIds.every((n) => CHECK_JOB_RE.test(n) && !PATH_GATE_RE.test(n))) {
    add(
      'GHA-SERIAL-CHAIN', 'medium', job.needsLine,
      `Job '${job.id}' serially awaits: ${needsIds.join(', ')}.`, 'Remove `needs:`.',
    );
  }

  const svcEntry = getEntry(jm, 'services', doc);
  if (usesSlim && svcEntry) {
    add(
      'GHA-UBUNTU-SLIM-LIMIT', 'medium', svcEntry.line,
      `Job '${job.id}' uses \`services:\` on \`ubuntu-slim\` (unsupported).`,
      'Use `ubuntu-24.04` or remove `services:`.',
    );
  }
  if (usesSlim && toNum !== null && toNum > 15) {
    add(
      'GHA-UBUNTU-SLIM-LIMIT', 'medium', toEntry?.line || job.line,
      `Job '${job.id}' sets \`timeout-minutes: ${toNum}\` on \`ubuntu-slim\` (max 15).`,
      'Keep `timeout-minutes <= 15` or use `ubuntu-24.04`.',
    );
  }
  if (svcEntry) lintJobServices(svcEntry, doc, add);

  const stepsSeq = hasSteps ? derefNode(stepsEntry.value, doc) : null;
  if (stepsSeq?.kind !== 'seq') return;
  const baseCtx = {
    file, rawLines, jobId: job.id, trigs, isComposite: false, checkInputs,
    hasPr, hasPrTarget, hasIssueComment, hasAiUntrusted, hasIssueTrig, hasWfRun, hasLowTrust,
    hasMatrix, hasWritePerm: effPerm.hasWrite, hasIdTokenWrite: effPerm.idTokenWrite,
    hasPrPerm: effPerm.prRead, permScoped: jPerm.present || topPerm.present,
    jobAuthGuard: /\bauthor_association\b/i.test(job.ifStr),
    jobSafeWfRun: WF_SAFE_RUN_RE.test(job.ifStr),
    jobEnvUntrusted: new Set([...topEnv.untrusted, ...jEnv.untrusted]),
    jobStaticTok: topEnv.staticTok || jEnv.staticTok,
    stepOutputTaint: new Map(),
    usesSlim, callerInputsMap: null, seenLowCache, add, onCache, _makeFileAdder: makeFileAdder,
  };
  for (const rawStep of stepsSeq.items) {
    lintStepNode(rawStep, doc, baseCtx);
    if (repoGraph?.composites) lintLocalCompositeFromCaller(rawStep, doc, baseCtx, repoGraph);
  }
}

export function lintGhaDocAst(file, doc, rawLines, opts = {}) {
  const { add, onCache, wf = null, repoGraph = null, _makeFileAdder: makeFileAdder = null } = opts;
  const root = derefNode(doc?.root, doc);
  if (!root || root.kind !== 'map') return;

  for (const dup of doc.duplicateKeyWarnings ?? []) {
    add(
      'GHA-DUPLICATE-KEY', 'high', dup.line,
      `Duplicate YAML mapping key '${dup.key}' overrides line ${dup.prevLine}.`,
      `Remove or merge duplicate '${dup.key}:' key.`,
    );
  }

  const startLine = doc.line || 1;
  const trigs = extractTriggersFromDoc(root, doc);
  const hasPr = trigs.has('pull_request') || trigs.has('pull_request_target');
  const hasPrTarget = trigs.has('pull_request_target');
  const hasIssueComment = trigs.has('issue_comment');
  const hasWfRun = trigs.has('workflow_run');
  const hasIssueTrig = trigs.has('issues') || hasIssueComment;
  const hasLowTrust = hasPrTarget || hasWfRun || hasIssueComment;
  const hasAiUntrusted = [...trigs].some((t) => AI_UNTRUSTED_TRIGS.has(t));
  const checkInputs = [...trigs].some((t) => UNTRUSTED_TRIGS.has(t));
  const isCallOnly = trigs.size > 0 && [...trigs].every((t) => t === 'workflow_call');

  const topPerm = parsePermModel(getEntry(root, 'permissions', doc), doc);
  if (!topPerm.present) {
    add(
      'GHA-NO-PERMISSIONS', 'high', startLine,
      'Missing top-level permissions: block.', 'Add `permissions: { contents: read }`.',
    );
  } else if (topPerm.writeAll) {
    add('GHA-NO-PERMISSIONS', 'critical', topPerm.line, 'Broad `permissions: write-all`.', 'Restrict permissions.');
  }

  const seenLowCache = new Set();
  const topEnv = scanEnvNode(getEntry(root, 'env', doc), doc, trigs, false, hasLowTrust, seenLowCache, add);
  const topConc = inspectConcurrency(getEntry(root, 'concurrency', doc), doc);

  const jobsNode = getVal(root, 'jobs', doc);
  const jobsById = new Map();
  for (const je of jobsNode?.kind === 'map' ? getMapEntries(jobsNode, doc) : []) {
    const jm = derefNode(je.value, doc);
    if (!jm || jm.kind !== 'map') continue;
    const { entry: ndEnt, items: needsItems } = extractNeedsWithLines(jm, doc);
    const ifEnt = getEntry(jm, 'if', doc);
    jobsById.set(je.key, {
      id: je.key, displayName: getStr(jm, 'name', doc) ?? je.key, line: je.line, map: jm,
      conc: inspectConcurrency(getEntry(jm, 'concurrency', doc), doc),
      needsItems, needsLine: ndEnt?.line ?? je.line,
      ifStr: getStr(jm, 'if', doc) ?? '', ifLine: ifEnt?.line ?? je.line,
      hasEnvironment: Boolean(getEntry(jm, 'environment', doc)),
    });
  }

  const jobList = [...jobsById.values()];
  checkWorkflowConcurrency(topConc, jobList, isCallOnly, hasPr, startLine, add);
  checkWorkflowDagAndGates(jobsById, trigs, doc, add);

  const docCtx = {
    file, doc, rawLines, trigs, checkInputs, hasPr, hasPrTarget, hasIssueComment, hasAiUntrusted,
    hasIssueTrig, hasWfRun, hasLowTrust, topPerm, topEnv, seenLowCache, jobsById, wf, repoGraph,
    add, onCache, makeFileAdder,
  };
  for (const job of jobList) lintSingleGhaJob(job, docCtx);
}

function resolveLocalCompositeGraph(uSpec, repoGraph) {
  if (!uSpec?.startsWith('./') || !repoGraph?.composites) return null;
  const base = toPosix(uSpec).replace(/^\.\//, '').replace(/\/+$/, '');
  for (const cand of [base, `${base}/action.yml`, `${base}/action.yaml`]) {
    if (repoGraph.composites.has(cand)) return repoGraph.composites.get(cand);
  }
  return null;
}

function lintLocalCompositeFromCaller(rawStep, callerDoc, callerCtx, repoGraph) {
  if (!callerCtx.hasPrTarget && !callerCtx.hasLowTrust && !callerCtx.usesSlim && !callerCtx.hasAiUntrusted) return;
  const stepMap = derefNode(rawStep, callerDoc);
  if (!stepMap || stepMap.kind !== 'map') return;
  const comp = resolveLocalCompositeGraph(getStr(stepMap, 'uses', callerDoc)?.trim() ?? '', repoGraph);
  if (!comp?.doc) return;
  const withMap = getVal(stepMap, 'with', callerDoc);
  const callerInputsMap = new Map();
  for (const e of withMap?.kind === 'map' ? getMapEntries(withMap, callerDoc) : []) {
    callerInputsMap.set(e.key, getStr(withMap, e.key, callerDoc) ?? '');
  }
  const cDoc = comp.doc;
  const runsMap = getVal(cDoc.root, 'runs', cDoc);
  const stepsSeq = runsMap?.kind === 'map' ? getVal(runsMap, 'steps', cDoc) : null;
  if (stepsSeq?.kind !== 'seq' || !callerCtx._makeFileAdder) return;
  const compAdd = callerCtx._makeFileAdder(comp.file);
  const compCtx = { ...callerCtx, file: comp.file, rawLines: [], isComposite: false, callerInputsMap, add: compAdd };
  for (const cs of stepsSeq.items) {
    const csm = derefNode(cs, cDoc);
    if (!csm || csm.kind !== 'map') continue;
    const ue = getEntry(csm, 'uses', cDoc);
    if (ue) checkStepUses(ue, getEntry(csm, 'with', cDoc), cDoc, compCtx);
    if (callerCtx.usesSlim) {
      const re = getEntry(csm, 'run', cDoc);
      const rTxt = re ? (getStr(csm, 'run', cDoc) ?? '') : '';
      if (re && DOCKER_CLI_RE.test(stripShellComments(rTxt))) {
        compAdd(
          'GHA-UBUNTU-SLIM-LIMIT', 'medium', re.line,
          `Composite action '${comp.file}' runs \`docker\` CLI for \`ubuntu-slim\` caller '${callerCtx.jobId}'.`,
          'Use `ubuntu-24.04` on caller job.',
        );
      }
    }
  }
}

export function lintGhaWorkflow(file, content, hooks = {}) {
  const findings = [];
  const add = mkAdder(findings, file);
  const decoded = decodeYamlBuffer(content);
  const rawLines = decoded.split('\n');
  const { documents } = parseYamlStream(decoded);
  for (const doc of documents) lintGhaDocAst(file, doc, rawLines, { add, onCache: hooks.onCache });
  return findings;
}

export function lintCompositeActionDoc(file, doc, rawLines, add, onCache) {
  const root = derefNode(doc?.root, doc);
  if (!root || root.kind !== 'map') return;
  for (const dup of doc.duplicateKeyWarnings ?? []) {
    add(
      'GHA-DUPLICATE-KEY', 'high', dup.line,
      `Duplicate YAML mapping key '${dup.key}' overrides line ${dup.prevLine}.`,
      `Remove or merge duplicate '${dup.key}:' key.`,
    );
  }
  const runsMap = getVal(root, 'runs', doc);
  if (!runsMap || runsMap.kind !== 'map') return;
  if (!/^composite$/i.test((getStr(runsMap, 'using', doc) ?? '').trim())) return;
  const stepsSeq = getVal(runsMap, 'steps', doc);
  if (stepsSeq?.kind !== 'seq') return;
  const baseCtx = {
    file, rawLines, jobId: 'composite', trigs: new Set(), isComposite: true, checkInputs: true,
    hasPr: false, hasPrTarget: false, hasIssueComment: false, hasAiUntrusted: false, hasIssueTrig: false,
    hasWfRun: false, hasLowTrust: false, hasMatrix: false, hasWritePerm: false, hasIdTokenWrite: false,
    hasPrPerm: false, permScoped: false, jobAuthGuard: false, jobSafeWfRun: false,
    jobEnvUntrusted: new Set(), jobStaticTok: false, usesSlim: false, callerInputsMap: null,
    seenLowCache: new Set(), add, onCache,
  };
  for (const rawStep of stepsSeq.items) lintStepNode(rawStep, doc, baseCtx);
}

export function lintCompositeAction(file, content, hooks = {}) {
  const findings = [];
  const add = mkAdder(findings, file);
  const decoded = decodeYamlBuffer(content);
  const rawLines = decoded.split('\n');
  const { documents } = parseYamlStream(decoded);
  for (const doc of documents) lintCompositeActionDoc(file, doc, rawLines, add, hooks.onCache);
  return findings;
}

function docsForGraphUnit(unit, hooks) {
  if (Array.isArray(unit.rawLines) && Array.isArray(unit.documents) && unit.documents.length) {
    return { rawLines: unit.rawLines, docs: unit.documents };
  }
  const rawSrc = typeof unit.rawContent === 'string'
    ? unit.rawContent
    : (typeof unit.rawText === 'string' ? unit.rawText : (hooks.getFileText?.(unit.file) ?? ''));
  const decoded = rawSrc ? decodeYamlBuffer(rawSrc) : '';
  const rawLines = decoded ? decoded.split('\n') : [];
  const docs = Array.isArray(unit.documents) && unit.documents.length
    ? unit.documents
    : (unit.doc ? [unit.doc] : parseYamlStream(decoded).documents);
  return { rawLines, docs };
}

function emitLocalUsesAndCallCycles(repoGraph, getAdder) {
  for (const miss of repoGraph?.missingLocalUses ?? []) {
    const file = miss.fromFile ?? miss.callerFile ?? miss.file ?? '';
    const target = miss.rawUses ?? miss.target ?? miss.uses ?? miss.candidatePaths?.[0] ?? './unknown';
    if (file) {
      getAdder(file)(
        'GHA-MISSING-LOCAL-USES', 'high', miss.line || 1,
        `Local uses target '${target}' does not exist.`,
        'Create the referenced local workflow/action or fix the relative `./` path.',
      );
    }
  }
  for (const cyc of repoGraph?.callCycles ?? []) {
    const chain = Array.isArray(cyc.cyclePath) ? cyc.cyclePath : (Array.isArray(cyc.scc) ? cyc.scc : []);
    const file = cyc.file ?? chain[0] ?? '';
    if (file) {
      getAdder(file)(
        'GHA-CALL-CYCLE', 'critical', cyc.line || 1,
        `Cyclic local workflow/action invocation: ${chain.join(' -> ') || file}.`,
        'Break the recursive local `uses: ./...` cycle.',
      );
    }
  }
}

export function evaluateGhaGraphRules(repoGraph, hooks = {}) {
  const findings = [];
  const adders = new Map();
  const getAdder = (file) => {
    const posix = toPosix(file);
    if (!adders.has(posix)) adders.set(posix, mkAdder(findings, posix));
    return adders.get(posix);
  };
  for (const wf of repoGraph?.workflows?.values?.() ?? []) {
    const { rawLines, docs } = docsForGraphUnit(wf, hooks);
    const add = getAdder(wf.file);
    docs.forEach((doc, idx) => {
      lintGhaDocAst(wf.file, doc, rawLines, {
        add, onCache: hooks.onCache, wf: idx === 0 ? wf : null, repoGraph, _makeFileAdder: getAdder,
      });
    });
  }
  for (const comp of repoGraph?.composites?.values?.() ?? []) {
    const { rawLines, docs } = docsForGraphUnit(comp, hooks);
    const add = getAdder(comp.file);
    for (const doc of docs) lintCompositeActionDoc(comp.file, doc, rawLines, add, hooks.onCache);
  }
  emitLocalUsesAndCallCycles(repoGraph, getAdder);
  return findings;
}

function readRelText(absRoot, relPath, fileContents) {
  if (fileContents instanceof Map && fileContents.has(relPath)) {
    const v = fileContents.get(relPath);
    const s = Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '');
    return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
  }
  if (fileContents && typeof fileContents === 'object' && Object.hasOwn(fileContents, relPath)) {
    const v = fileContents[relPath];
    const s = Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '');
    return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
  }
  return readBoundedText(path.join(absRoot, relPath), MAX_BYTES, { silent: true, noSymlink: true });
}

function collectJsonAdvisoryHits(obj, pa, isNx) {
  const hits = new Set();
  if (isNx) {
    for (const x of JSON.stringify(obj).match(new RegExp(pa._re.source, 'gi')) ?? []) {
      const nm = x.match(pa._re)?.[1]?.toLowerCase();
      if (nm) hits.add(nm);
    }
    return hits;
  }
  for (const sec of PKG_SECTIONS) {
    if (obj?.[sec] && typeof obj[sec] === 'object') {
      for (const k of Object.keys(obj[sec])) if (pa._pkgs.has(k.toLowerCase())) hits.add(k.toLowerCase());
    }
  }
  if (obj?.scripts && typeof obj.scripts === 'object') {
    for (const v of Object.values(obj.scripts)) {
      const m = typeof v === 'string' ? v.match(pa._re) : null;
      if (m?.[1]) hits.add(m[1].toLowerCase());
    }
  }
  return hits;
}

function scanPackageAdvisories(absRoot, files, fileContents, findings) {
  const lineOf = (raw, needle) => {
    const lo = needle.toLowerCase();
    const idx = raw.split(/\r?\n/).findIndex((l) => l.toLowerCase().includes(lo));
    return idx === -1 ? 1 : idx + 1;
  };
  const pkgFiles = files
    .filter((x) => !FIXTURE_DIR_RE.test(x) && (/^(?:package|nx)\.json$/i.test(x) || /\/package\.json$/i.test(x)))
    .slice(0, 500);

  for (const f of pkgFiles) {
    const raw = readRelText(absRoot, f, fileContents);
    if (!raw || !PKG_ADVISORIES.some((pa) => pa._re.test(raw))) continue;
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    const add = mkAdder(findings, f);
    const isNx = path.posix.basename(f).toLowerCase() === 'nx.json';
    for (const pa of PKG_ADVISORIES) {
      for (const pkg of collectJsonAdvisoryHits(obj, pa, isNx)) {
        add(
          pa.id === 'CVE-2025-36852' ? 'GHA-CVE-NX-CACHE' : 'GHA-CVE-KNOWN-ACTIONS',
          NATIVE_SEV.get(String(pa.severity ?? '').toLowerCase()) ?? 'critical',
          lineOf(raw, pkg),
          `Deprecated/vulnerable package \`${pkg}\` (${pa.id}).`,
          pa.replacement ?? 'Migrate to supported remote cache.',
        );
      }
    }
  }
}

export function scanPkgAndCooldown(absRoot, files, fileContents = null) {
  const findings = [];
  scanPackageAdvisories(absRoot, files, fileContents, findings);
  for (const f of files.filter((x) => /^pnpm-workspace\.ya?ml$/i.test(x))) {
    const raw = readRelText(absRoot, f, fileContents);
    if (!raw) continue;
    const add = mkAdder(findings, f);
    const doc = parseYaml(raw);
    const mra = getEntry(doc, 'minimumReleaseAge', doc);
    const val = mra ? Number(derefNode(mra.value, doc)?.value) : NaN;
    if (Number.isFinite(val) && val > 0 && val < 60) {
      add(
        'PKG-COOLDOWN-UNIT-TRAP', 'medium', mra.line,
        `pnpm \`minimumReleaseAge: ${val}\` is in minutes (${val}m), not days.`,
        `Set \`minimumReleaseAge: ${Math.round(val * 1440)}\` for ${val} day(s) (4320 = 3d).`,
      );
    }
  }
  return findings;
}
