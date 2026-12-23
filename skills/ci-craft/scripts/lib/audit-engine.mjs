// SPDX-License-Identifier: Apache-2.0
// Unified offline 4-axis CI repository auditor combining workspace inventory, WorkflowGraph, rules & taint.

import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  emitCliError,
  escapeMd,
  getFormatHint,
  minOf,
  round2,
  sanitizeIdentifier,
  toPosix,
} from './stats.mjs';

export const AUDIT_USAGE = [
  'Usage: audit-ci.mjs [--root <dir>] [--mode inventory|audit|all] [--fail-on-error]',
  '  [--use-native] [--online] [--format json|compact|md|sarif] [-h]',
].join(' ');

const ALL_NATIVE_TOOLS = [
  'actionlint', 'zizmor', 'poutine', 'ghalint', 'pinact', 'gh', 'glab', 'docker',
];
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 32;
const MAX_FILES = 50_000;
const EXEC_OPTS = {
  encoding: 'utf8',
  shell: false,
  timeout: 15_000,
  maxBuffer: 20 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'],
};
const GIT_EXEC_OPTS = {
  encoding: 'utf8',
  shell: false,
  timeout: 3_000,
  maxBuffer: 4 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'],
};
const VALID_MODES = new Set(['inventory', 'audit', 'all']);
const VALID_FORMATS = new Set(['json', 'compact', 'md', 'sarif']);
const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'target',
  '.next', 'vendor', 'coverage', '__pycache__', '.venv',
]);
const FIXTURE_DIR_RE = /(?:^|\/)(?:evals|tests?|spec|__tests__)\/fixtures\//i;
const LOCK_RE = new RegExp(
  '^(?:package-lock\\.json|pnpm-lock\\.yaml|yarn\\.lock|bun\\.lockb?|deno\\.lock|'
  + 'Cargo\\.lock|go\\.sum|uv\\.lock|poetry\\.lock|Gemfile\\.lock|packages\\.lock\\.json|composer\\.lock)$',
);
const SRC_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|rs|go|java|kt|cs|fs|rb|php|c|cc|cpp|h|swift|ex|exs)$/i;
const JS_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx)$/i;
const MANIFEST_RE = new RegExp(
  '^(?:package\\.json|deno\\.jsonc?|Cargo\\.toml|pyproject\\.toml|setup\\.py|go\\.mod|'
  + 'pom\\.xml|build\\.gradle(?:\\.kts)?|Gemfile|composer\\.json|BUILD(?:\\.bazel)?|'
  + '[^/]+\\.(?:csproj|fsproj|vbproj|gemspec))$',
  'i',
);
const POLYGLOT_WS_RE = new RegExp(
  '(?:^|/)(?:Cargo\\.toml|pyproject\\.toml|setup\\.py|go\\.work|go\\.mod|pom\\.xml|'
  + 'build\\.gradle(?:\\.kts)?|settings\\.gradle(?:\\.kts)?|deno\\.jsonc?|'
  + 'MODULE\\.bazel|WORKSPACE(?:\\.bazel)?|pants\\.toml|Gemfile|composer\\.json|'
  + '[^/]+\\.(?:slnx?|csproj|fsproj|vbproj|gemspec))$',
  'i',
);
const TEST_RE = new RegExp(
  '(?:^|/)(?:__tests__|tests?|spec|src/test)/|\\.(?:test|spec)\\.[a-z0-9]+$|'
  + '(?:^|/)(?:test_[^/]+\\.py|[^/]+_test\\.(?:py|go)|[^/]+Tests?\\.(?:cs|java|kt)|[^/]+_spec\\.rb)$',
  'i',
);
const GEN_RE = /(?:^|\/)(?:docs|migrations)\/|\.(?:min\.js|pb\.go|generated\.[a-z0-9]+)$/i;
const WS_MARKER_RE = new RegExp(
  '^(?:pnpm-workspace\\.yaml|turbo\\.json|nx\\.json|go\\.work|pants\\.toml|'
  + 'MODULE\\.bazel|WORKSPACE(?:\\.bazel)?|settings\\.gradle(?:\\.kts)?|[^/]+\\.slnx?)$',
  'i',
);
const ESSENTIAL_FILE_RE = new RegExp(
  '^(?:\\.github/.*\\.ya?ml|\\.gitlab-ci\\.yml|action\\.ya?ml|(?:.+/)?(?:package\\.json|nx\\.json|pnpm-workspace\\.ya?ml))$',
  'i',
);
const IMPORT_RE = new RegExp(
  '\\bfrom\\s+[\'"]([^\'"\\r\\n]{1,200})[\'"]|\\b(?:import|require)\\s*\\(\\s*[\'"]([^\'"\\r\\n]{1,200})[\'"]|'
  + '^\\s*import\\s+[\'"]([^\'"\\r\\n]{1,200})[\'"]',
  'gm',
);
const FLAKY_CUE_RE = /@pytest\.mark\.flaky|test\.fixme|@Disabled|#\[ignore\]|waitForTimeout|setTimeout\s*\(|time\.sleep\s*\(/g;
const GENERIC_NAMES = new Set(['test', 'tests', 'build', 'ci', 'lint', 'run', 'check', 'app', 'src']);
const TEST_CMD_RE = new RegExp(
  '\\b(?:npm\\s+test|pnpm\\s+(?:-\\w+\\s+)*test|yarn\\s+test|bun\\s+test|deno\\s+test|node\\s+--test|'
  + 'vitest|jest|playwright|pytest|cargo\\s+(?:test|nextest)|go\\s+test|gotestsum|dotnet\\s+test|'
  + 'mvn\\s+test|gradle\\w*\\s+test|rspec|rails\\s+test|minitest)\\b',
  'i',
);
const STALE_RULE_RE = /^GHA-(?:OUTDATED|DELETED|SUNSET|RETIRED|SETUP-UV|ARCHIVED|INACTIVE)/;
const INSECURE_RULE_RE = new RegExp(
  '^GHA-(?:NO-PERMISSIONS|NO-TIMEOUT|UNPINNED|CVE-|PULL-REQUEST-TARGET|EXPR-INJECTION|'
  + 'GITHUB-ENV-INJECTION|TAINT-|ENV-SHELL-EXEC|SECRETS-INHERIT|AI-AGENT-UNSAFE|'
  + 'LOW-TRUST-CACHE-WRITE|WORKFLOW-RUN-ARTIFACT|ISSUE-COMMENT-UNSAFE|STATIC-PUBLISH-TOKEN|'
  + 'DUPLICATE-KEY|GATE-VACUOUS|GATE-INCOMPLETE)',
);
const NATIVE_SEV = new Map([
  ['critical', 'critical'], ['high', 'high'], ['error', 'high'],
  ['medium', 'medium'], ['moderate', 'medium'], ['warning', 'medium'],
  ['low', 'low'], ['informational', 'low'], ['info', 'low'], ['note', 'low'], ['unknown', 'low'],
]);

const RULE_SPECS = [
  ['GHA-EXPR-INJECTION', 'critical', 'taint', 'Untrusted expression interpolated directly in run: or github-script.'],
  [
    'GHA-GITHUB-ENV-INJECTION', 'high', 'taint',
    'Untrusted value written to GITHUB_ENV or GITHUB_PATH without dynamic delimiter.',
  ],
  ['GHA-PULL-REQUEST-TARGET', 'critical', 'privilege', 'pull_request_target checks out untrusted PR head code.'],
  ['GHA-ISSUE-COMMENT-UNSAFE', 'high', 'privilege', 'issue_comment checks out PR code without author_association guard.'],
  ['GHA-LOW-TRUST-CACHE-WRITE', 'high', 'privilege', 'Cache write or actions/cache/save enabled on low-trust trigger.'],
  ['GHA-WORKFLOW-RUN-ARTIFACT', 'high', 'privilege', 'actions/download-artifact in workflow_run without same-repo guard.'],
  ['GHA-AI-AGENT-UNSAFE', 'high', 'ai-security', 'AI coding agent runs with unsafe trigger, bypass flag, or untrusted prompt.'],
  ['GHA-NO-PERMISSIONS', 'high', 'permissions', 'Missing top-level permissions: block or overly broad write-all grant.'],
  ['GHA-NO-CONCURRENCY', 'medium', 'efficiency', 'Missing concurrency: block or PR cancel-in-progress.'],
  ['GHA-NO-TIMEOUT', 'medium', 'reliability', 'Job lacks explicit timeout-minutes.'],
  [
    'GHA-UNPINNED-ACTION', 'medium', 'supply-chain',
    'Action, Docker image, or remote reusable workflow is not SHA/digest-pinned.',
  ],
  ['GHA-OUTDATED-CORE-ACTION', 'medium', 'freshness', 'Core GitHub Action lags current verified major version.'],
  [
    'GHA-CVE-TJ-ACTIONS', 'critical', 'supply-chain',
    'Compromised tj-actions/changed-files version or commit SHA (CVE-2025-30066).',
  ],
  ['GHA-CVE-KNOWN-ACTIONS', 'critical', 'supply-chain', 'Action or package matches a known baseline security advisory.'],
  ['GHA-CVE-NX-CACHE', 'critical', 'supply-chain', 'Deprecated/vulnerable @nx/*-cache bucket package (CVE-2025-36852).'],
  ['GHA-DELETED-CATCHPOINT', 'high', 'freshness', 'Deleted catchpoint/workflow-telemetry-action (HTTP 404).'],
  ['GHA-SUNSET-RUNNER', 'high', 'freshness', 'Sunset third-party runner or cache service (BuildJet / Cirrus).'],
  ['GHA-ARCHIVED-ACTION', 'medium', 'freshness', 'Archived GitHub Action.'],
  ['GHA-INACTIVE-EARTHLY', 'medium', 'freshness', 'Shutdown Earthly Cloud / inactive Earthly action.'],
  ['GHA-SETUP-UV-FLOATING', 'high', 'freshness', 'Floating major/minor tag on astral-sh/setup-uv >= v8.'],
  ['GHA-RETIRED-RUNNER', 'high', 'freshness', 'Retired GitHub-hosted runner image.'],
  ['GHA-DEPRECATED-RUNNER', 'low', 'freshness', 'Deprecated GitHub-hosted runner image approaching retirement.'],
  [
    'GHA-UBUNTU-SLIM-LIMIT', 'medium', 'runner',
    'Unsupported services:, docker daemon CLI/action, or >15m timeout on ubuntu-slim.',
  ],
  [
    'GHA-SERVICE-PG-BUGS', 'high', 'runner',
    'Service container --name flag or PostgreSQL 18+ legacy /var/lib/postgresql/data mount.',
  ],
  ['GHA-FULL-CLONE', 'medium', 'efficiency', 'Full git clone (fetch-depth: 0) without filter: blob:none.'],
  ['GHA-CHECKOUT-PERSIST-CREDS', 'low', 'permissions', 'actions/checkout lacks persist-credentials: false.'],
  ['GHA-CACHE-THRASH', 'high', 'efficiency', 'Caching node_modules directly or keying cache on github.sha / run_id.'],
  [
    'GHA-ARTIFACT-ARCHIVE-FALSE', 'high', 'reliability',
    'upload-artifact archive: false collides across matrix shards or ignores name:.',
  ],
  [
    'GHA-GRADLE-LICENSE', 'low', 'compliance',
    'gradle/actions@v6 defaults to split-licensed caching without cache-provider: basic.',
  ],
  ['GHA-MISSING-PR-PERM', 'medium', 'permissions', 'dorny/paths-filter on PR trigger lacks pull-requests: read permission.'],
  [
    'GHA-STATIC-PUBLISH-TOKEN', 'medium', 'supply-chain',
    'Package publish uses static token instead of OIDC Trusted Publishing (id-token: write).',
  ],
  ['GHA-SECRETS-INHERIT', 'medium', 'permissions', 'Reusable workflow call passes all repository secrets via secrets: inherit.'],
  ['GHA-SERIAL-CHAIN', 'medium', 'efficiency', 'Independent fast check jobs serialized via needs: or max-parallel: 1.'],
  ['PKG-COOLDOWN-UNIT-TRAP', 'medium', 'supply-chain', 'pnpm minimumReleaseAge < 60 specifies minutes instead of days.'],
  ['GHA-TAINT-STEP-OUTPUT', 'critical', 'taint', 'Tainted step output interpolated into shell run: or script sink.'],
  [
    'GHA-TAINT-NEEDS-OUTPUT', 'critical', 'taint',
    'Tainted upstream job output (needs.*.outputs.*) interpolated into shell or matrix sink.',
  ],
  [
    'GHA-TAINT-CALL-INPUT', 'critical', 'taint',
    'Tainted caller input propagated across workflow_call or local composite action into sink.',
  ],
  ['GHA-TAINT-AI-PROMPT', 'high', 'ai-security', 'Tainted data propagated via step/job/env into AI coding agent prompt.'],
  ['GHA-ENV-SHELL-EXEC', 'high', 'taint', 'Tainted environment variable executed via eval or sh/bash -c.'],
  ['GHA-DAG-DANGLING-NEEDS', 'high', 'dag', 'Job needs: references a non-existent job ID in the workflow.'],
  ['GHA-DAG-CYCLE', 'critical', 'dag', 'Cyclic job dependency in workflow needs: graph.'],
  ['GHA-DAG-UNREACHABLE', 'medium', 'dag', 'Job is statically unreachable (constant if: false).'],
  ['GHA-GATE-INCOMPLETE', 'high', 'gate', 'Aggregator CI Gate job omits one or more PR-eligible jobs from needs:.'],
  [
    'GHA-GATE-VACUOUS', 'critical', 'gate',
    'Aggregator CI Gate uses if: always() without inspecting needs.*.result and failing on error.',
  ],
  ['GHA-GATE-SKIP-HANG', 'medium', 'gate', 'Aggregator CI Gate downstream of conditional jobs lacks if: always().'],
  ['GHA-MISSING-LOCAL-USES', 'high', 'dag', 'Local uses: ./... target workflow or composite action does not exist.'],
  ['GHA-CALL-CYCLE', 'critical', 'dag', 'Cyclic local reusable workflow or composite action invocation.'],
  ['GHA-DUPLICATE-KEY', 'high', 'yaml', 'Duplicate YAML mapping key shadows workflow, job, or step property.'],
  ['GL-NO-NEEDS-DAG', 'medium', 'efficiency', 'Multi-stage GitLab pipeline lacks job-level needs: DAG edges.'],
  ['GL-NO-INTERRUPTIBLE', 'medium', 'efficiency', 'GitLab pipeline lacks interruptible: true for superseded MR runs.'],
  ['GL-CACHE-NO-KEY-FILES', 'medium', 'efficiency', 'GitLab cache entry lacks lockfile-scoped key: files:.'],
  ['GL-ARTIFACT-NO-EXPIRE', 'medium', 'efficiency', 'GitLab job artifacts lack explicit expire_in: retention.'],
  ['GL-CACHE-PULL-PUSH', 'high', 'efficiency', 'Read-only test/lint GitLab job uses or inherits pull-push cache policy.'],
  ['GL-NO-RULES-CHANGES', 'medium', 'efficiency', 'Multi-job GitLab pipeline lacks rules:changes: path filtering.'],
  ['GL-DAG-CYCLE', 'critical', 'dag', 'Cyclic job dependency in GitLab needs: graph.'],
  ['GL-DAG-DANGLING-NEEDS', 'high', 'dag', 'GitLab job needs: references a non-existent job.'],
  ['GL-DUPLICATE-KEY', 'high', 'yaml', 'Duplicate YAML mapping key shadows GitLab CI job or pipeline property.'],
];

const ALL_RULE_ENTRIES = RULE_SPECS.map(([id, severity, category, summary]) => (
  Object.freeze({ id, severity, category, summary })
));
export const RULES = Object.freeze(
  Object.defineProperty(
    Object.fromEntries(ALL_RULE_ENTRIES.map((r) => [r.id, r])),
    Symbol.iterator,
    { value: () => ALL_RULE_ENTRIES[Symbol.iterator](), enumerable: false },
  ),
);

let _req = null;
let _ws = null;
let _wg = null;
let _rGha = null;
let _rGl = null;
let _taint = null;

const getReq = () => (_req ??= createRequire(import.meta.url));
const getWs = () => (_ws ??= getReq()('./workspace.mjs'));
const getWg = () => (_wg ??= getReq()('./workflow-graph.mjs'));
const getRGha = () => (_rGha ??= getReq()('./rules-gha.mjs'));
const getRGl = () => (_rGl ??= getReq()('./rules-gitlab.mjs'));
const getTaint = () => (_taint ??= getReq()('./taint.mjs'));

export function stripComment(line) {
  for (let i = 0, q = ''; i < line.length; i += 1) {
    const ch = line[i];
    if (q) {
      if (ch === '\\' && q === '"') i += 1;
      else if (ch === q) q = '';
    } else if (ch === '"' || ch === "'") q = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

export function detectTools(names) { return getWs().detectTools(names); }
export function lintGhaWorkflow(...args) { return getRGha().lintGhaWorkflow(...args); }
export function lintCompositeAction(...args) { return getRGha().lintCompositeAction(...args); }
export function lintGitLabCi(...args) { return getRGl().lintGitLabCi(...args); }

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isSrcFile = (f) => SRC_EXT.test(f) && !TEST_RE.test(f) && !GEN_RE.test(f) && !LOCK_RE.test(path.posix.basename(f));

function cleanVal(s) {
  const t = String(s ?? '').trim();
  if (t.length >= 2 && t[0] === '"' && t.at(-1) === '"') return t.slice(1, -1);
  return t.length >= 2 && t[0] === "'" && t.at(-1) === "'" ? t.slice(1, -1).replaceAll("''", "'") : t;
}

function countLines(t) {
  if (!t) return 0;
  const l = t.split(/\r?\n/);
  return l.at(-1) === '' ? l.length - 1 : l.length;
}

function mentionsTok(t, k) {
  return Boolean(
    t && k?.length >= 2 && new RegExp(`(?:^|\\./|[^A-Za-z0-9_./-])${escRe(k)}(?:$|[^A-Za-z0-9_-])`).test(t),
  );
}

function stripCodeCommentsAndStrings(src, filePath = '') {
  const re = /\.(?:py|rb)$/i.test(filePath)
    ? /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|#[^\r\n]*/g
    : /`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g;
  return String(src ?? '').replace(re, (m) => (m[0] === '/' || m[0] === '#' ? '' : '""'));
}

function globToRegExp(pat) {
  const body = toPosix(String(pat ?? '')).trim().replace(/^\.\//, '').replace(/\/+$/, '')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '(?:.+/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${body}$`);
}

function expandMemWsPattern(dirList, dirDirectFiles, pat) {
  const clean = toPosix(String(pat ?? '')).trim().replace(/^\.\//, '').replace(/\/+$/, '');
  if (!clean || /^[!/]|^[A-Za-z]:/.test(clean) || path.isAbsolute(clean) || clean.split('/').includes('..')) {
    return [];
  }
  if (!clean.includes('*')) return dirDirectFiles.has(clean) ? [clean] : [];
  const segs = clean.split('/');
  const deep = clean.endsWith('/**') && !segs.slice(0, -1).some((s) => s.includes('*'));
  if (deep) {
    const base = clean.slice(0, -3);
    if (!dirDirectFiles.has(base)) return [];
    const baseDepth = base.split('/').length;
    return dirList.filter((d) => {
      if (!d.startsWith(`${base}/`)) return false;
      const extraDepth = d.split('/').length - baseDepth;
      return extraDepth >= 1 && extraDepth <= 6 && (dirDirectFiles.get(d) ?? []).some((fn) => MANIFEST_RE.test(fn));
    });
  }
  const re = new RegExp(`^${segs.map((s) => escRe(s).replaceAll('\\*', '[^/]*')).join('/')}$`);
  return dirList.filter((d) => re.test(d));
}

function parsePnpmPackages(raw) {
  const lines = String(raw ?? '').split(/\r?\n/).map(stripComment);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^packages\s*:\s*(.*)$/);
    if (!m) continue;
    if (m[1].trim().startsWith('[')) {
      let flow = m[1].trim();
      while (!flow.includes(']') && i + 1 < lines.length) flow += ` ${lines[++i].trim()}`;
      const body = flow.slice(1, flow.indexOf(']') === -1 ? flow.length : flow.indexOf(']'));
      for (const item of body.split(',')) if (cleanVal(item)) out.push(cleanVal(item));
    } else {
      for (let j = i + 1; j < lines.length; j += 1) {
        if (!lines[j].trim()) continue;
        const dm = lines[j].match(/^\s*-\s+(.+)$/);
        if (dm) out.push(cleanVal(dm[1]));
        else if (/^\S/.test(lines[j])) break;
      }
    }
    break;
  }
  return out;
}

function resolveJsPkgDeps(rp, pf, pj, pkgPaths, pkgSet, byJs, readMemText, addDep) {
  for (const s of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [d, spec] of Object.entries(pj?.[s] ?? {})) {
      addDep(byJs.get(d));
      if (typeof spec === 'string' && /^(?:file|link):/.test(spec)) {
        const joined = path.posix.normalize(path.posix.join(rp, toPosix(spec.replace(/^(?:file|link):/, '')))).replace(/\/+$/, '');
        addDep(pkgSet.has(joined) ? joined : (pkgSet.has(path.posix.dirname(joined)) ? path.posix.dirname(joined) : null));
      }
    }
  }
  for (const rel of pf.filter((f) => JS_EXT.test(f)).slice(0, 500)) {
    const src = readMemText(rel);
    if (!src) continue;
    for (const m of src.matchAll(IMPORT_RE)) {
      const sp = m[1] ?? m[2] ?? m[3];
      if (!sp) continue;
      if (sp.startsWith('.')) {
        const res = path.posix.normalize(path.posix.join(path.posix.dirname(rel), sp));
        addDep(pkgPaths.find((d) => d !== rp && (res === d || res.startsWith(`${d}/`))));
      } else {
        for (const [dn, t] of byJs) if (t !== rp && (sp === dn || sp.startsWith(`${dn}/`))) addDep(t);
      }
    }
  }
}

function collectJsPackageDirs(files, dirList, dirDirectFiles, readMemText, readMemJson) {
  const inc = [], exc = [];
  const push = (raw) => {
    const s = String(raw ?? '').trim();
    if (s) (s.startsWith('!') ? exc : inc).push(s.startsWith('!') ? s.slice(1).trim() : s);
  };
  const rp = readMemJson('package.json');
  const ws = Array.isArray(rp?.workspaces) ? rp.workspaces : rp?.workspaces?.packages;
  if (Array.isArray(ws)) ws.forEach(push);
  parsePnpmPackages(readMemText('pnpm-workspace.yaml')).forEach(push);

  const dirs = new Set();
  for (const p of inc) for (const d of expandMemWsPattern(dirList, dirDirectFiles, p)) dirs.add(d);
  for (const b of ['packages', 'services', 'apps']) {
    for (const d of expandMemWsPattern(dirList, dirDirectFiles, `${b}/*`)) {
      if (files.some((f) => f.startsWith(`${d}/`) && (MANIFEST_RE.test(path.posix.basename(f)) || SRC_EXT.test(f)))) {
        dirs.add(d);
      }
    }
  }
  if (exc.length) {
    const exS = new Set(exc.flatMap((e) => expandMemWsPattern(dirList, dirDirectFiles, e)));
    const exR = exc.map(globToRegExp);
    for (const d of [...dirs]) if (exS.has(d) || exR.some((re) => re.test(d))) dirs.delete(d);
  }
  const hasWorkspaceMarker = inc.length > 0 || files.some((f) => WS_MARKER_RE.test(f));
  return { pkgPaths: [...dirs].sort(), hasWorkspaceMarker };
}

function detectJsPackagesAndGraph(files, dirList, dirDirectFiles, ciTxt, readMemText, readMemJson) {
  const { pkgPaths, hasWorkspaceMarker } = collectJsPackageDirs(
    files, dirList, dirDirectFiles, readMemText, readMemJson,
  );
  if (!pkgPaths.length) return { packages: [], hasWorkspaceMarker };

  const pkgSet = new Set(pkgPaths);
  const pkgBuckets = new Map(pkgPaths.map((p) => [p, []]));
  for (const f of files) for (const p of pkgPaths) if (f.startsWith(`${p}/`)) pkgBuckets.get(p).push(f);

  const byJs = new Map(), pkgMeta = new Map();
  for (const p of pkgPaths) {
    const pj = readMemJson(`${p}/package.json`);
    const jsName = typeof pj?.name === 'string' ? pj.name : '';
    if (jsName) byJs.set(jsName, p);
    pkgMeta.set(p, { pf: pkgBuckets.get(p), pj, jsName });
  }

  const expCi = pkgPaths.some((p) => mentionsTok(ciTxt, p));
  const rootTest = TEST_CMD_RE.test(ciTxt);
  const pkgs = pkgPaths.map((p) => {
    const { pf, pj, jsName } = pkgMeta.get(p);
    const src = pf.filter(isSrcFile).length;
    const tst = pf.filter((f) => TEST_RE.test(f) && SRC_EXT.test(f)).length;
    const nmHit = Boolean(jsName && !GENERIC_NAMES.has(jsName.toLowerCase()) && mentionsTok(ciTxt, jsName));
    return {
      name: sanitizeIdentifier(jsName || path.posix.basename(p), 80),
      path: sanitizeIdentifier(p, 160),
      _rp: p,
      ecosystem: pj ? 'node' : 'unknown',
      source_files: src,
      test_files: tst,
      has_tests: tst > 0,
      tests: tst === 0 ? 'T0' : (src > 0 && tst * 10 < src ? 'T1' : 'T2'),
      in_ci: Boolean(ciTxt && (mentionsTok(ciTxt, p) || nmHit || (!expCi && rootTest))),
      depends_on: [],
      depended_by: [],
    };
  });

  const rev = new Map(pkgs.map((p) => [p._rp, new Set()]));
  for (const pkg of pkgs) {
    const { pf, pj } = pkgMeta.get(pkg._rp);
    const deps = new Set();
    const addDep = (t) => { if (t && t !== pkg._rp && pkgSet.has(t)) deps.add(t); };
    resolveJsPkgDeps(pkg._rp, pf, pj, pkgPaths, pkgSet, byJs, readMemText, addDep);
    pkg.depends_on = [...deps].sort().map((d) => sanitizeIdentifier(d, 160));
    for (const t of deps) rev.get(t)?.add(pkg._rp);
  }
  for (const pkg of pkgs) {
    const seen = new Set(), q = [...(rev.get(pkg._rp) ?? [])];
    while (q.length) {
      const c = q.pop();
      if (!seen.has(c) && c !== pkg._rp) { seen.add(c); q.push(...(rev.get(c) ?? [])); }
    }
    pkg.depended_by = [...seen].sort().map((d) => sanitizeIdentifier(d, 160));
    delete pkg._rp;
  }
  return { packages: pkgs, hasWorkspaceMarker };
}

function detectStacks(files) {
  const s = new Set();
  for (const f of files) {
    if (FIXTURE_DIR_RE.test(f)) continue;
    const b = path.posix.basename(f);
    if (b === 'package.json' || JS_EXT.test(b)) s.add('node');
    else if (/\.py$/i.test(b)) s.add('python');
    else if (/\.rs$/i.test(b)) s.add('rust');
    else if (/\.go$/i.test(b)) s.add('go');
    else if (/\.(?:cs|fs)$/i.test(b)) s.add('dotnet');
    else if (/\.(?:java|kt)$/i.test(b)) s.add('java');
    else if (/\.rb$/i.test(b)) s.add('ruby');
    else if (/\.php$/i.test(b)) s.add('php');
    else if (b === 'Package.swift' || /\.swift$/i.test(b)) s.add('swift');
    else if (b === 'mix.exs' || /\.exs?$/i.test(b)) s.add('elixir');
    else if (b === 'CMakeLists.txt' || /\.(?:c|cc|cpp|h)$/i.test(b)) s.add('cpp');
  }
  return [...s].sort();
}

async function inspectGitFromEntAsync(absRoot, dotGitEnt) {
  const none = { is_git: false, shallow: false, has_remote: false, repo_age_days: null };
  if (!dotGitEnt || dotGitEnt.isSymbolicLink()) return none;
  let gitDir = dotGitEnt.isDirectory() ? path.join(absRoot, '.git') : null;
  if (dotGitEnt.isFile()) {
    const txt = await fsp.readFile(path.join(absRoot, '.git'), 'utf8').catch(() => '');
    const m = txt.match(/^\s*gitdir:\s*(.+?)\s*$/m);
    if (m) gitDir = path.resolve(absRoot, m[1]);
  }
  if (!gitDir) return none;
  const [cfgTxt, shallowSt] = await Promise.all([
    fsp.readFile(path.join(gitDir, 'config'), 'utf8').catch(() => null),
    fsp.lstat(path.join(gitDir, 'shallow')).catch(() => null),
  ]);
  if (cfgTxt === null && !dotGitEnt.isDirectory()) return none;
  return {
    is_git: true,
    shallow: Boolean(shallowSt),
    has_remote: cfgTxt ? /^\s*\[remote\s+"[^"\r\n]+"\]/m.test(cfgTxt) : false,
    repo_age_days: null,
  };
}

async function walkAndStreamAsync(absRoot, rootDir, mode, startMainThreadImports) {
  const files = [];
  const dirDirectFiles = new Map([['', []]]);
  const queuedSet = new Set();
  const readJobs = [];
  let gitPromise = null;
  let srcQueued = 0;
  let tstQueued = 0;
  let monoPkgCount = 0;
  let importsDone = false;
  let inflight = 0;
  const pendingFs = [];

  const pumpFs = () => {
    const cap = importsDone ? 64 : 2;
    while (inflight < cap && pendingFs.length > 0) {
      const fn = pendingFs.shift();
      inflight += 1;
      fn().finally(() => { inflight -= 1; pumpFs(); });
    }
  };
  const scheduleFs = (fn) => new Promise((resolve, reject) => {
    pendingFs.push(() => fn().then(resolve, reject));
    pumpFs();
  });

  const queueFileRead = (relPath) => {
    if (queuedSet.has(relPath)) return;
    queuedSet.add(relPath);
    readJobs.push(
      scheduleFs(() => fsp.readFile(path.join(absRoot, relPath))).then((b) => [relPath, b], () => [relPath, null]),
    );
  };

  // Reserve 2 of 4 libuv threads for ESM loader until imports finish so V8 never starves behind tmpdir I/O.
  const importTask = startMainThreadImports().finally(() => { importsDone = true; pumpFs(); });
  const rootDirTask = scheduleFs(() => fsp.readdir(absRoot, { withFileTypes: true }));
  const specWfTask = scheduleFs(() => fsp.readdir(path.join(absRoot, '.github', 'workflows'), { withFileTypes: true }))
    .then((wfEnts) => {
      for (const e of wfEnts) {
        if (e.isFile() && !e.isSymbolicLink() && /\.ya?ml$/i.test(e.name)) {
          queueFileRead(`.github/workflows/${e.name}`);
        }
      }
      return wfEnts;
    }, () => null);

  let rootEnts;
  try {
    rootEnts = await rootDirTask;
  } catch {
    await Promise.allSettled([specWfTask, importTask, ...readJobs]);
    throw new Error(`Root directory does not exist: ${rootDir}`);
  }

  const rootHasPolyglot = rootEnts.some((e) => e.isFile() && POLYGLOT_WS_RE.test(e.name));
  const rootHasWs = rootEnts.some(
    (e) => /^pnpm-workspace\.ya?ml$/i.test(e.name)
      || (e.isDirectory() && (e.name === 'packages' || e.name === 'services' || e.name === 'apps')),
  );
  const wantCodeSample = mode !== 'audit' && !rootHasPolyglot;

  const deferredReads = [];
  const maybeQueueFile = (r, entsLen) => {
    if (FIXTURE_DIR_RE.test(r)) return;
    if (ESSENTIAL_FILE_RE.test(r)) {
      if (monoPkgCount > 6) deferredReads.push(r);
      else queueFileRead(r);
      return;
    }
    if (!wantCodeSample || monoPkgCount > 6 || !SRC_EXT.test(r)) return;
    if (TEST_RE.test(r)) {
      const tstLim = entsLen > 3 && !rootHasWs ? 0 : 3;
      if (tstQueued < tstLim) { tstQueued += 1; queueFileRead(r); }
    } else if (isSrcFile(r) && rootHasWs && srcQueued < 6) {
      srcQueued += 1;
      queueFileRead(r);
    } else if (isSrcFile(r) && !rootHasWs && entsLen <= 3 && srcQueued < 3) {
      srcQueued += 1;
      queueFileRead(r);
    }
  };

  async function walkEntries(rel, ents, depth) {
    ents.sort((a, b) => (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0)));
    if (rel === 'packages' || rel === 'services' || rel === 'apps') {
      monoPkgCount += ents.filter((e) => e.isDirectory() && !e.isSymbolicLink()).length;
    }
    const sub = [];
    const direct = dirDirectFiles.get(rel);
    for (const e of ents) {
      if (rel === '' && e.name === '.git') {
        if (mode !== 'audit') gitPromise = scheduleFs(() => inspectGitFromEntAsync(absRoot, e));
        continue;
      }
      if (e.isSymbolicLink()) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && !SKIP_DIRS.has(e.name) && depth < MAX_DEPTH) {
        dirDirectFiles.set(r, []);
        const dirTask = r === '.github/workflows'
          ? specWfTask.then((ce) => (ce ? walkEntries(r, ce, depth + 1) : undefined))
          : scheduleFs(() => fsp.readdir(path.join(absRoot, r), { withFileTypes: true }))
              .then((ce) => walkEntries(r, ce, depth + 1))
              .catch(() => {});
        if (e.name === '.github' || r === '.github/workflows') sub.unshift(dirTask);
        else sub.push(dirTask);
      } else if (e.isFile() && files.length < MAX_FILES) {
        files.push(r);
        direct.push(e.name);
        maybeQueueFile(r, ents.length);
      }
    }
    if (sub.length) await Promise.all(sub);
  }

  await walkEntries('', rootEnts, 0);
  for (const rel of deferredReads) queueFileRead(rel);
  files.sort();
  const validFiles = new Set(files);
  const dirList = [...dirDirectFiles.keys()].filter(Boolean).sort();
  const isPolyglot = mode !== 'audit' && files.some((f) => !FIXTURE_DIR_RE.test(f) && POLYGLOT_WS_RE.test(f));

  const emptyGit = { is_git: false, shallow: false, has_remote: false, repo_age_days: null };
  const [git, pairs] = await Promise.all([
    !isPolyglot && gitPromise ? gitPromise : Promise.resolve(emptyGit),
    Promise.all(readJobs),
    importTask,
  ]);
  const contents = new Map();
  for (const [rel, buf] of pairs) {
    if (buf && buf.length <= MAX_BYTES && validFiles.has(rel)) contents.set(rel, buf);
  }
  return { files, dirList, dirDirectFiles, contents, git, isPolyglot };
}

function buildFastJsInventory(absRoot, snap, ciTxt) {
  const { files, dirList, dirDirectFiles, contents, git } = snap;
  const textCache = new Map();
  const readMemText = (rel) => {
    if (textCache.has(rel)) return textCache.get(rel);
    const v = contents.get(rel);
    if (!v) return '';
    let s = Buffer.isBuffer(v) ? v.toString('utf8') : String(v);
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    textCache.set(rel, s);
    return s;
  };
  const readMemJson = (rel) => {
    const t = readMemText(rel);
    if (!t) return null;
    try { return JSON.parse(t); } catch { return null; }
  };

  const ciProviders = [
    files.some((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(f)) && 'github-actions',
    files.includes('.gitlab-ci.yml') && 'gitlab-ci',
    files.includes('.circleci/config.yml') && 'circleci',
    files.some((f) => /^\.buildkite\/pipeline[^/]*\.ya?ml$/i.test(f)) && 'buildkite',
    files.includes('azure-pipelines.yml') && 'azure-pipelines',
    files.includes('Jenkinsfile') && 'jenkins',
  ].filter(Boolean);

  const sourceFiles = files.filter(isSrcFile);
  const testFiles = files.filter((f) => TEST_RE.test(f) && SRC_EXT.test(f));
  const cappedSrc = sourceFiles.slice(0, 2000);
  let readSrcCount = 0, readSrcLoc = 0;
  for (const f of cappedSrc) {
    if (contents.has(f)) { readSrcCount += 1; readSrcLoc += countLines(readMemText(f)); }
  }
  const loc = readSrcCount === cappedSrc.length || readSrcCount === 0
    ? readSrcLoc
    : Math.round((readSrcLoc / readSrcCount) * cappedSrc.length);

  const rootTestScript = String(readMemJson('package.json')?.scripts?.test ?? '');
  const npmStubTest = /echo\s+["']?Error:\s*no test specified["']?\s*&&\s*exit\s+1/i.test(rootTestScript);
  const { packages, hasWorkspaceMarker } = detectJsPackagesAndGraph(
    files, dirList, dirDirectFiles, ciTxt, readMemText, readMemJson,
  );

  const outGit = { ...git };
  if (packages.length < 2 && (sourceFiles.length >= 250 || loc >= 50_000) && outGit.is_git && !outGit.shallow) {
    try {
      const out = execFileSync('git', ['-C', absRoot, 'rev-list', '--max-parents=0', '--format=%ct', 'HEAD'], GIT_EXEC_OPTS);
      const ts = out.split(/\r?\n/).filter((l) => /^\d+$/.test(l)).map(Number);
      if (ts.length) outGit.repo_age_days = Math.max(0, Math.floor((Date.now() / 1000 - minOf(ts)) / 86400));
    } catch { /* empty repo */ }
  }

  let testFlaky = 0;
  for (const f of testFiles.slice(0, 300)) {
    if (contents.has(f)) testFlaky += (stripCodeCommentsAndStrings(readMemText(f), f).match(FLAKY_CUE_RE) ?? []).length;
  }
  const hasFlakyCue = ((/nick-fields\/retry/i.test(ciTxt) ? 2 : 0) + testFlaky) >= 2;
  const lockfiles = files.filter((f) => !FIXTURE_DIR_RE.test(f) && LOCK_RE.test(path.posix.basename(f)));
  const toolsAvailable = Object.fromEntries(ALL_NATIVE_TOOLS.map((t) => [t, null]));

  return {
    packages, sourceFiles, testFiles, loc, hasFlakyCue, lockfiles, stacks: detectStacks(files),
    isGitRepo: outGit.is_git, repoAgeYears: outGit.repo_age_days !== null ? round2(outGit.repo_age_days / 365.25) : null,
    files, hasWorkspaceMarker, npmStubTest, ciProviders, git: outGit, toolsAvailable,
  };
}

function relNative(absRoot, p) {
  const s = String(p ?? '').trim();
  if (!s) return '';
  const rel = path.isAbsolute(s) ? path.relative(absRoot, s) : s;
  return sanitizeIdentifier(toPosix(rel).replace(/^\.\//, ''), 160);
}

function execNativeLiteral(tool, args, absRoot, warnings) {
  const opts = { ...EXEC_OPTS, cwd: absRoot };
  let raw = null, ok0 = false;
  try {
    if (tool === 'actionlint') { raw = execFileSync('actionlint', args, opts); ok0 = true; }
    else if (tool === 'zizmor') { raw = execFileSync('zizmor', args, opts); ok0 = true; }
    else if (tool === 'poutine') { raw = execFileSync('poutine', args, opts); ok0 = true; }
    else return { ok: false, data: null };
  } catch (e) {
    if (e?.code === 'ETIMEDOUT' || e?.killed) {
      warnings.push(`${tool} timed out`);
      return { ok: false, data: null };
    }
    if (typeof e?.stdout === 'string' && e.stdout.trim()) raw = e.stdout;
    else {
      warnings.push(`${tool} failed: ${sanitizeIdentifier(e?.message ?? 'error', 120)}`);
      return { ok: false, data: null };
    }
  }
  if (raw === null) return { ok: false, data: null };
  if (!raw.trim()) return ok0 ? { ok: true, data: [] } : { ok: false, data: null };
  try { return { ok: true, data: JSON.parse(raw) }; }
  catch { warnings.push(`${tool} emitted invalid JSON`); return { ok: false, data: null }; }
}

function parseZizmorItems(data, absRoot, extra) {
  for (const d of data) {
    const locs = Array.isArray(d?.locations) ? d.locations : [];
    const loc = locs.find((l) => l?.symbolic?.kind === 'Primary') ?? locs[0];
    const row = loc?.concrete?.location?.start_point?.row;
    extra.push({
      id: sanitizeIdentifier(`ZIZMOR-${String(d?.ident ?? 'FINDING').toUpperCase()}`, 48),
      severity: NATIVE_SEV.get(String(d?.determinations?.severity ?? '').toLowerCase()) ?? 'low',
      file: relNative(absRoot, loc?.symbolic?.key?.Local?.given_path),
      line: Number.isInteger(row) && row >= 0 ? row + 1 : 1,
      message: sanitizeIdentifier(d?.desc ?? d?.ident ?? '', 240),
      remediation: 'Resolve zizmor diagnostic.',
    });
  }
}

function parsePoutineItems(data, items, absRoot, extra) {
  const rules = data?.rules && typeof data.rules === 'object' ? data.rules : null;
  for (const d of items) {
    const rid = String(d?.rule_id ?? d?.id ?? 'FINDING');
    const rm = rules && Object.hasOwn(rules, rid) ? rules[rid] : null;
    const rawLine = Number.isInteger(d?.meta?.line) && d.meta.line >= 1 ? d.meta.line : d?.line;
    extra.push({
      id: sanitizeIdentifier(`POUTINE-${rid.toUpperCase()}`, 48),
      severity: NATIVE_SEV.get(String(d?.level ?? d?.severity ?? rm?.level ?? '').toLowerCase()) ?? 'medium',
      file: relNative(absRoot, d?.meta?.path ?? d?.path ?? d?.file),
      line: Number.isInteger(rawLine) && rawLine >= 1 ? rawLine : 1,
      message: sanitizeIdentifier(d?.meta?.details ?? d?.message ?? rm?.title ?? rid, 240),
      remediation: 'Resolve poutine diagnostic.',
    });
  }
}

function runNativeTools(absRoot, repoGraph, files, tools, online = false) {
  const ghaFiles = [...(repoGraph?.workflows?.keys?.() ?? [])];
  const actionFiles = [...(repoGraph?.composites?.keys?.() ?? [])];
  const hasGl = Boolean(repoGraph?.gitlab);
  const hasDependabot = files.some((f) => /^\.github\/dependabot\.ya?ml$/i.test(f));
  const extra = [], warnings = [], toolsRan = [];

  if (tools.actionlint && ghaFiles.length) {
    const r = execNativeLiteral('actionlint', ['-format', '{{json .}}', ...ghaFiles], absRoot, warnings);
    if (r.ok && Array.isArray(r.data)) {
      toolsRan.push('actionlint');
      for (const d of r.data) {
        extra.push({
          id: sanitizeIdentifier(`ACTIONLINT-${String(d?.kind ?? 'CHECK').toUpperCase()}`, 48),
          severity: 'medium',
          file: relNative(absRoot, d?.filepath),
          line: Number.isInteger(d?.line) && d.line >= 1 ? d.line : 1,
          message: sanitizeIdentifier(d?.message ?? '', 240),
          remediation: 'Resolve actionlint diagnostic.',
        });
      }
    } else if (r.ok) warnings.push('actionlint returned non-array JSON');
  }

  if (tools.zizmor && (ghaFiles.length || actionFiles.length || hasDependabot)) {
    const zArgs = online ? ['--format', 'json', '.'] : ['--format', 'json', '--offline', '.'];
    const r = execNativeLiteral('zizmor', zArgs, absRoot, warnings);
    if (r.ok && Array.isArray(r.data)) { toolsRan.push('zizmor'); parseZizmorItems(r.data, absRoot, extra); }
    else if (r.ok) warnings.push('zizmor returned non-array JSON');
  }

  if (tools.poutine && (ghaFiles.length || actionFiles.length || hasGl)) {
    const r = execNativeLiteral('poutine', ['analyze_local', '.', '--format', 'json'], absRoot, warnings);
    const items = r.ok ? (Array.isArray(r.data?.findings) ? r.data.findings : (Array.isArray(r.data) ? r.data : null)) : null;
    if (items !== null) { toolsRan.push('poutine'); parsePoutineItems(r.data, items, absRoot, extra); }
    else if (r.ok) warnings.push('poutine returned unexpected JSON shape');
  }

  return { extra, ran: toolsRan.length > 0, toolsRan, warnings };
}

const CACHE_PM_RE = new RegExp(
  '(?:^|[{\\s,])cache\\s*:\\s*[\'"]?(?:true|npm|pnpm|yarn|bun|pip|poetry|pipenv|uv|'
  + 'gradle|maven|sbt|bundler|cargo|go|nuget|composer)\\b',
  'im',
);

function hasActiveCache(ciTxt, stepCache = false) {
  if (stepCache) return true;
  const c = String(ciTxt ?? '')
    .replace(/\b(?:package-manager-|enable-|bundler-)?cache\s*:\s*['"]?false['"]?\b/gi, '')
    .replace(/^\s*cache\s*:\s*(?:\[\s*\]|null|~)\s*$/gim, '');
  return /\b(?:actions\/cache|swatinem\/rust-cache|gradle\/actions)\b/i.test(c)
    || /(?:^|[{,\s])(?:cache-from|enable-cache|bundler-cache)\s*:\s*(?!['"]?false\b)/im.test(c)
    || CACHE_PM_RE.test(c)
    || /^\s*cache\s*:\s*(?:\{|$)/m.test(c);
}

function mergeStaticAndTaintFindings(staticFindings, taintFindings) {
  const out = [];
  const byRuleLoc = new Map();
  const directExprLocs = new Set();

  for (const f of staticFindings) {
    const key = `${f.id}\0${f.file}\0${f.line}`;
    byRuleLoc.set(key, out.length);
    out.push(f);
    if (f.id === 'GHA-EXPR-INJECTION') directExprLocs.add(`${f.file}\0${f.line}`);
  }

  for (const tf of taintFindings) {
    if (tf.id === 'GHA-EXPR-INJECTION' && directExprLocs.has(`${tf.file}\0${tf.line}`)) {
      const idx = byRuleLoc.get(`${tf.id}\0${tf.file}\0${tf.line}`);
      if (idx !== undefined && Array.isArray(tf.flow) && tf.flow.length > 0 && !out[idx].flow) {
        out[idx] = { ...out[idx], flow: tf.flow };
      }
      continue;
    }
    const exactKey = `${tf.id}\0${tf.file}\0${tf.line}`;
    if (byRuleLoc.has(exactKey)) {
      const idx = byRuleLoc.get(exactKey);
      if (Array.isArray(tf.flow) && tf.flow.length > 0 && (!out[idx].flow || tf.flow.length > out[idx].flow.length)) {
        out[idx] = { ...out[idx], flow: tf.flow };
      }
      continue;
    }
    if (tf.id === 'GHA-PULL-REQUEST-TARGET' && Array.isArray(tf.flow) && tf.flow.length > 1) {
      const nearIdx = out.findIndex(
        (x) => x.id === 'GHA-PULL-REQUEST-TARGET' && x.file === tf.file && !x.flow && Math.abs(x.line - tf.line) <= 5,
      );
      if (nearIdx !== -1) {
        out[nearIdx] = tf;
        byRuleLoc.set(exactKey, nearIdx);
        continue;
      }
    }
    byRuleLoc.set(exactKey, out.length);
    out.push(tf);
  }
  return out;
}

function buildGraphSummary(repoGraph) {
  if (!repoGraph) {
    return {
      workflows: 0, composites: 0, jobs: 0, edges: 0, cross_file_edges: 0,
      dangling_needs: 0, cycles: 0, gate: null, gates: [], critical_path_jobs: [],
    };
  }
  const gates = [];
  let primaryWf = null;
  for (const wf of repoGraph.workflows?.values?.() ?? []) {
    if (!primaryWf || wf.triggerNames?.includes('pull_request')) primaryWf = primaryWf ?? wf;
    if (wf.triggerNames?.includes('pull_request') && !primaryWf.triggerNames?.includes('pull_request')) {
      primaryWf = wf;
    }
    for (const g of wf.dag?.gates ?? []) {
      gates.push({
        workflow: wf.file,
        job_id: g.jobId ?? g.id,
        name: g.name ?? g.jobId ?? g.id,
        is_complete: Boolean(g.isComplete),
        is_vacuous: Boolean(g.isVacuous),
        missing_jobs: Array.isArray(g.missingJobs) ? g.missingJobs : [],
      });
    }
  }
  const cpJobs = primaryWf ? getWg().longestPath(primaryWf).path : [];
  const s = repoGraph.summary ?? {};
  return {
    workflows: s.workflows ?? repoGraph.workflows?.size ?? 0,
    composites: s.composites ?? repoGraph.composites?.size ?? 0,
    jobs: s.jobs ?? 0,
    edges: s.edges ?? 0,
    cross_file_edges: s.crossFileEdges ?? repoGraph.crossFileEdges?.length ?? 0,
    dangling_needs: s.danglingNeeds ?? 0,
    cycles: s.cycles ?? 0,
    gate: gates[0] ?? null,
    gates,
    critical_path_jobs: cpJobs,
  };
}

function classifyCodebaseAndTests(inv, flags) {
  const { packages, sourceFiles, testFiles, loc, hasFlakyCue, hasWorkspaceMarker, git } = inv;
  let tests = 'T0';
  if (testFiles.length) {
    if (packages.length >= 2) {
      const tiers = packages.map((p) => p.tests);
      tests = new Set(tiers).size >= 2 ? (flags.push('asymmetric'), 'T1') : (tiers[0] ?? 'T0');
    } else {
      tests = sourceFiles.length > 0 && testFiles.length * 10 < sourceFiles.length ? 'T1' : 'T2';
    }
  }
  if (hasFlakyCue) flags.push('flaky:suspected');

  let codebase = 'C1';
  if (packages.length >= 2) codebase = 'C3';
  else if (sourceFiles.length <= 2 && !hasWorkspaceMarker) codebase = 'C0';
  else if (git.shallow || git.repo_age_days === null) {
    if (sourceFiles.length >= 250 && (tests === 'T0' || tests === 'T1')) codebase = 'C2';
  } else if ((sourceFiles.length >= 250 || loc >= 50_000) && git.repo_age_days > 730) {
    codebase = 'C2';
  }
  return { codebase, tests };
}

function classifyCiAxis(ciProviders, packages, ciTxt, allFindings, stepCache, flags) {
  if (ciProviders.length >= 2) {
    flags.push('multi-provider');
    return 'P1';
  }
  if (ciProviders.length !== 1) return 'P0';
  const missingTests = !TEST_CMD_RE.test(ciTxt) || (packages.length >= 2 && packages.some((p) => !p.in_ci));
  if (missingTests) return 'P1';
  const blocksP3 = allFindings.some(
    (f) => f.id === 'GHA-NO-CONCURRENCY' || f.id === 'GHA-NO-TIMEOUT' || f.id === 'GL-NO-INTERRUPTIBLE',
  );
  const hasAdv = /(?:^|[\s\[{,])(?:merge_group|schedule)\b/m.test(ciTxt)
    || /\bpaths-filter\b/.test(ciTxt)
    || /(?:^|[{,\s-])changes\s*:/m.test(ciTxt);
  const qualifiesP3 = !blocksP3
    && /(?:^|[{,\s])(?:concurrency|interruptible)\s*:/m.test(ciTxt)
    && hasActiveCache(ciTxt, stepCache)
    && /(?:^|[{,\s])(?:timeout-minutes|expire_in)\s*:/m.test(ciTxt)
    && hasAdv;
  return qualifiesP3 ? 'P3' : 'P2';
}

function routeRepoModes(codebase, tests, ci) {
  const q = [];
  if ((codebase === 'C0' || codebase === 'C1') && tests === 'T0' && ci === 'P0') {
    q.push('bootstrap');
  } else {
    if (tests === 'T0' || tests === 'T1') q.push('retrofit-tests');
    if (ci === 'P0' || ci === 'P1') q.push('retrofit-ci');
    if (ci === 'P2' || ci === 'P3' || !q.length) q.push('accelerate-and-cost-tune');
  }
  return { overlay: 'govern-and-harden', primary: q[0], secondary: q[1] ?? null, deferred: q.slice(2) };
}

function computeRepoState(inv, ciTxt, allFindings, stepCache, tools) {
  const { packages, sourceFiles, testFiles, loc, npmStubTest, ciProviders, git } = inv;
  const flags = [];
  const { codebase, tests } = classifyCodebaseAndTests(inv, flags);
  const ci = classifyCiAxis(ciProviders, packages, ciTxt, allFindings, stepCache, flags);

  if (allFindings.some((f) => STALE_RULE_RE.test(f.id))) flags.push('stale');
  const hasInsecure = allFindings.some(
    (f) => INSECURE_RULE_RE.test(f.id)
      || f.id === 'PKG-COOLDOWN-UNIT-TRAP'
      || (f.id.startsWith('GL-') && (f.severity === 'critical' || f.severity === 'high')),
  );
  if (hasInsecure) flags.push('insecure');

  const hasLiveCli = (ciProviders.includes('github-actions') && tools.gh === true)
    || (ciProviders.includes('gitlab-ci') && tools.glab === true);
  const observability = git.has_remote && ci !== 'P0' && hasLiveCli ? 'O1' : 'O0';

  return {
    axes: { codebase, tests, ci, observability },
    flags,
    ci_providers: ciProviders,
    metrics: {
      source_files: sourceFiles.length,
      test_files: testFiles.length,
      loc,
      npm_stub_test: npmStubTest,
      ...git,
    },
    packages,
    routed_modes: routeRepoModes(codebase, tests, ci),
  };
}

function normalizeAuditArgs(modeOrOpts, maybeOpts) {
  if (modeOrOpts && typeof modeOrOpts === 'object' && !Array.isArray(modeOrOpts)) {
    return { mode: modeOrOpts.mode ?? 'all', options: modeOrOpts };
  }
  return {
    mode: typeof modeOrOpts === 'string' ? modeOrOpts : 'all',
    options: maybeOpts && typeof maybeOpts === 'object' ? maybeOpts : {},
  };
}

function extractFilesFromContents(fileContents) {
  if (fileContents instanceof Map) return [...fileContents.keys()].map((k) => toPosix(k)).sort();
  if (fileContents && typeof fileContents === 'object') return Object.keys(fileContents).map((k) => toPosix(k)).sort();
  return null;
}

function evaluateStaticAndTaintRules(absRoot, repoGraph, allRepoFiles, fileContents, includePkg, onCache) {
  const staticFindings = [];
  if ((repoGraph?.workflows?.size ?? 0) > 0 || (repoGraph?.composites?.size ?? 0) > 0) {
    staticFindings.push(...getRGha().evaluateGhaGraphRules(repoGraph, { onCache }));
  }
  if (repoGraph?.gitlab) {
    staticFindings.push(...getRGl().evaluateGitLabGraphRules(repoGraph.gitlab));
  }
  if (includePkg) {
    const pkgRe = /^(?:package|nx)\.json$/i;
    const hasPkgOrWs = allRepoFiles.some(
      (f) => !FIXTURE_DIR_RE.test(f) && (pkgRe.test(f) || /\/package\.json$/i.test(f) || /^pnpm-workspace\.ya?ml$/i.test(f)),
    );
    if (hasPkgOrWs) staticFindings.push(...getRGha().scanPkgAndCooldown(absRoot, allRepoFiles, fileContents));
  }
  const hasAnyCi = (repoGraph?.workflows?.size ?? 0) > 0 || (repoGraph?.composites?.size ?? 0) > 0 || Boolean(repoGraph?.gitlab);
  const taintFindings = hasAnyCi ? getTaint().analyzeRepoTaint(repoGraph).findings : [];
  return mergeStaticAndTaintFindings(staticFindings, taintFindings);
}

export function auditRepo(rootDir, modeOrOpts = 'all', maybeOpts = {}) {
  const { mode, options } = normalizeAuditArgs(modeOrOpts, maybeOpts);
  if (!VALID_MODES.has(mode)) throw new Error(`Invalid --mode: ${mode}`);
  const absRoot = path.resolve(rootDir ?? '.');
  const fcFiles = extractFilesFromContents(options.fileContents);
  const fastSnap = options._fastSnap ?? null;
  const inMemorySnapshot = Boolean((fcFiles && !options.inventory) || fastSnap);

  if (!inMemorySnapshot) {
    let st;
    try { st = statSync(absRoot); } catch { st = null; }
    if (!st?.isDirectory()) throw new Error(`Root directory does not exist: ${rootDir}`);
  }

  const wantNative = Boolean(options.useNative && mode !== 'inventory' && (!fcFiles || fastSnap));
  const allRepoFiles = Array.isArray(options.files)
    ? options.files
    : (fastSnap?.files ?? fcFiles ?? options.inventory?.files ?? getWs().walkRepoFiles(absRoot));

  const hasCiFiles = allRepoFiles.some(
    (f) => !FIXTURE_DIR_RE.test(f) && (/^\.github\/.*\.ya?ml$/i.test(f) || f === '.gitlab-ci.yml' || /^action\.ya?ml$/i.test(f)),
  );
  const repoGraph = options.graph ?? (hasCiFiles ? getWg().buildRepoCiGraph(absRoot, {
    files: allRepoFiles,
    fileContents: options.fileContents,
  }) : null);

  let stepCache = false;
  const allFindings = (mode !== 'inventory' || hasCiFiles)
    ? evaluateStaticAndTaintRules(
        absRoot, repoGraph, allRepoFiles, options.fileContents,
        mode !== 'inventory', () => { stepCache = true; },
      )
    : [];

  const activeCiText = repoGraph?.activeCiText ?? '';
  const inv = mode !== 'audit'
    ? (options.inventory ?? (fastSnap && !fastSnap.isPolyglot
        ? buildFastJsInventory(absRoot, fastSnap, activeCiText)
        : getWs().scanWorkspaceInventory(absRoot, {
            files: allRepoFiles,
            ciText: activeCiText,
            useNative: wantNative,
            includeTools: Boolean(options.includeTools),
          })))
    : null;

  const tools = Object.fromEntries(ALL_NATIVE_TOOLS.map((k) => [k, inv?.toolsAvailable?.[k] ?? null]));
  let confidence = 'heuristic-fallback';
  let natMeta = null;
  if (wantNative) {
    Object.assign(tools, getWs().detectTools(['actionlint', 'zizmor', 'poutine']));
    const nat = runNativeTools(absRoot, repoGraph, allRepoFiles, tools, Boolean(options.online));
    if (nat.ran) {
      confidence = 'native+heuristic';
      allFindings.push(...nat.extra);
    }
    natMeta = { native_tools_ran: nat.toolsRan, warnings: nat.warnings };
  }

  const repo_state = mode !== 'audit'
    ? computeRepoState(inv, activeCiText, allFindings, stepCache, tools)
    : null;

  const findings = mode === 'inventory' ? [] : allFindings;
  const summary = { total: findings.length, critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) if (Object.hasOwn(summary, f.severity)) summary[f.severity] += 1;

  return {
    schema_version: 1,
    confidence,
    provenance: 'Static-Lint',
    untrusted_fields: ['file', 'message', 'name', 'path'],
    root: toPosix(absRoot),
    mode,
    tools_available: tools,
    ...(natMeta ?? {}),
    repo_state,
    graph: buildGraphSummary(repoGraph),
    findings,
    summary,
  };
}

function buildSarifCodeFlows(flow, fallbackFile) {
  if (!Array.isArray(flow) || flow.length === 0) return undefined;
  return [{
    threadFlows: [{
      locations: flow.map((hop, idx) => {
        const uri = toPosix(String(hop.file ?? fallbackFile ?? '')).replace(/^\/+/, '');
        const startLine = Number.isInteger(hop.line) && hop.line >= 1 ? hop.line : 1;
        return {
          nestingLevel: 0,
          executionOrder: idx + 1,
          location: {
            physicalLocation: {
              artifactLocation: { uri },
              region: { startLine },
            },
            ...(hop.label ? { message: { text: sanitizeIdentifier(String(hop.label), 240) } } : {}),
          },
        };
      }),
    }],
  }];
}

export function formatSarif(res) {
  const lvl = (s) => (s === 'critical' || s === 'high' ? 'error' : (s === 'medium' ? 'warning' : 'note'));
  const ruleMap = new Map();
  const results = [];
  for (const f of res.findings ?? []) {
    const rid = sanitizeIdentifier(f.id ?? 'FINDING', 48);
    const meta = Object.hasOwn(RULES, rid) ? RULES[rid] : null;
    if (!ruleMap.has(rid)) {
      ruleMap.set(rid, {
        id: rid,
        shortDescription: { text: sanitizeIdentifier(meta?.summary ?? f.message ?? rid, 240) },
        defaultConfiguration: { level: lvl(meta?.severity ?? f.severity) },
        ...(meta?.category ? { properties: { category: meta.category } } : {}),
      });
    }
    const uri = toPosix(String(f.file ?? '')).replace(/^\/+/, '');
    const startLine = Number.isInteger(f.line) && f.line >= 1 ? f.line : 1;
    const msg = f.remediation ? `${f.message} Remediation: ${f.remediation}` : f.message;
    const codeFlows = buildSarifCodeFlows(f.flow, f.file);
    results.push({
      ruleId: rid,
      level: lvl(f.severity),
      message: { text: sanitizeIdentifier(msg ?? '', 500) },
      locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine } } }],
      ...(codeFlows ? { codeFlows } : {}),
    });
  }
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'ci-craft/audit-ci',
          version: '2.0.0',
          informationUri: 'https://github.com/bilalabic/ci-craft',
          rules: [...ruleMap.values()],
        },
      },
      results,
      properties: {
        schema_version: res.schema_version,
        confidence: res.confidence,
        provenance: res.provenance,
        summary: res.summary,
      },
    }],
  };
}

export function formatCompact(res) {
  const activeTools = Object.fromEntries(
    Object.entries(res.tools_available ?? {}).filter(([, v]) => v !== null),
  );
  const payload = {
    schema_version: res.schema_version,
    confidence: res.confidence,
    provenance: res.provenance,
    untrusted_fields: res.untrusted_fields,
    root: res.root,
    mode: res.mode,
    ...(Object.keys(activeTools).length ? { tools_available: activeTools } : {}),
    ...(res.native_tools_ran ? { native_tools_ran: res.native_tools_ran, warnings: res.warnings ?? [] } : {}),
    ...(res.repo_state ? { repo_state: res.repo_state } : {}),
    ...(res.graph ? { graph: res.graph } : {}),
    summary: res.summary,
    findings: res.findings,
  };
  return `${JSON.stringify(payload)}\n`;
}

export function formatMd(res) {
  const out = [`## CI Audit Report (\`${escapeMd(res.confidence)}\`, \`${escapeMd(res.provenance)}\`)`];
  const s = res.summary ?? { total: 0, critical: 0, high: 0, medium: 0, low: 0 };
  const rs = res.repo_state;
  if (rs) {
    const axesStr = Object.values(rs.axes).join(' · ');
    const flagsStr = escapeMd(rs.flags.join(', ') || 'none');
    const secStr = rs.routed_modes.secondary ?? 'none';
    out.push(
      `- Axes: **${axesStr}** | Flags: ${flagsStr} | Primary: \`${rs.routed_modes.primary}\`, Secondary: \`${secStr}\``,
      `- Metrics: source_files=${rs.metrics.source_files}, test_files=${rs.metrics.test_files}, loc=${rs.metrics.loc}`
        + ` | Providers: ${escapeMd(rs.ci_providers.join(', ') || 'none')}`,
    );
    if (Array.isArray(rs.packages) && rs.packages.length > 0) {
      out.push(
        '',
        '### Workspace Packages',
        '| Package | Path | Ecosystem | Tests | In CI | Depends On | Depended By |',
        '| :--- | :--- | :--- | :---: | :---: | :--- | :--- |',
        ...rs.packages.map((p) => {
          const deps = (p.depends_on ?? []).map(escapeMd).join(', ') || '—';
          const rev = (p.depended_by ?? []).map(escapeMd).join(', ') || '—';
          return `| \`${escapeMd(p.name)}\` | \`${escapeMd(p.path)}\` | ${escapeMd(p.ecosystem)} `
            + `| ${p.tests} | ${p.in_ci} | ${deps} | ${rev} |`;
        }),
      );
    }
  }
  if (res.graph && (res.graph.workflows > 0 || res.graph.jobs > 0)) {
    const g = res.graph;
    const gateNote = g.gate
      ? ` | Gate: \`${escapeMd(g.gate.job_id)}\` (complete=${g.gate.is_complete}, vacuous=${g.gate.is_vacuous})`
      : '';
    const cpNote = g.critical_path_jobs?.length
      ? ` | Spine: ${g.critical_path_jobs.map((j) => `\`${escapeMd(j)}\``).join(' -> ')}`
      : '';
    out.push(`- Graph: workflows=${g.workflows}, jobs=${g.jobs}, edges=${g.edges}${gateNote}${cpNote}`);
  }
  out.push(`- Findings: ${s.total} (critical=${s.critical}, high=${s.high}, medium=${s.medium}, low=${s.low})`);
  for (const f of res.findings ?? []) {
    const fix = f.remediation ? ` *(Remediation: ${escapeMd(f.remediation)})*` : '';
    const flowStr = Array.isArray(f.flow) && f.flow.length > 1
      ? ` [Flow: ${f.flow.map((h) => `\`${escapeMd(h.file)}:${h.line}\``).join(' -> ')}]`
      : '';
    const head = `  - [${f.severity.toUpperCase()}] \`${escapeMd(f.id)}\` \`${escapeMd(f.file)}:${f.line}\``;
    out.push(`${head} — ${escapeMd(f.message)}${fix}${flowStr}`);
  }
  return `${out.join('\n')}\n`;
}

const CLI_OPTIONS = {
  root: { type: 'string', default: '.' },
  mode: { type: 'string', default: 'all' },
  'fail-on-error': { type: 'boolean', default: false },
  'use-native': { type: 'boolean', default: false },
  online: { type: 'boolean', default: false },
  format: { type: 'string', default: 'json' },
  help: { type: 'boolean', short: 'h', default: false },
};

function writeIo(custom, fallbackStream, text) {
  if (typeof custom === 'function') custom(text);
  else (custom ?? fallbackStream).write(text);
}

function renderAuditOutput(res, format) {
  if (format === 'md') return formatMd(res);
  if (format === 'compact') return formatCompact(res);
  return `${JSON.stringify(format === 'sarif' ? formatSarif(res) : res, null, 2)}\n`;
}

function handleCliError(err, fmtHint, io) {
  if (io.stderr) {
    const msg = sanitizeIdentifier(err.message, 500);
    const payload = fmtHint === 'json' ? JSON.stringify({ schema_version: 1, error: msg }) : `Error: ${escapeMd(msg)}`;
    writeIo(io.stderr, process.stderr, `${payload}\n`);
  } else {
    emitCliError(err.message, fmtHint);
  }
  return 1;
}

export function runAuditCli(argv = process.argv.slice(2), io = {}) {
  const fmtHint = getFormatHint(argv);
  try {
    const { values: v } = parseArgs({ args: argv, strict: true, options: CLI_OPTIONS });
    if (v.help) {
      writeIo(io.stdout, process.stdout, `${AUDIT_USAGE}\n`);
      return 0;
    }
    if (!VALID_MODES.has(v.mode)) throw new Error(`Invalid --mode: ${v.mode}`);
    if (!VALID_FORMATS.has(v.format)) throw new Error(`Invalid --format: ${v.format}`);
    const res = auditRepo(v.root, v.mode, { useNative: v['use-native'], online: v.online });
    writeIo(io.stdout, process.stdout, renderAuditOutput(res, v.format));
    if (v['fail-on-error'] && (res.summary.critical > 0 || res.summary.high > 0)) return 2;
    return 0;
  } catch (err) {
    return handleCliError(err, fmtHint, io);
  }
}

export async function runAuditCliAsync(argv = process.argv.slice(2), io = {}) {
  const fmtHint = getFormatHint(argv);
  try {
    const { values: v } = parseArgs({ args: argv, strict: true, options: CLI_OPTIONS });
    if (v.help) {
      writeIo(io.stdout, process.stdout, `${AUDIT_USAGE}\n`);
      return 0;
    }
    if (!VALID_MODES.has(v.mode)) throw new Error(`Invalid --mode: ${v.mode}`);
    if (!VALID_FORMATS.has(v.format)) throw new Error(`Invalid --format: ${v.format}`);
    const absRoot = path.resolve(v.root ?? '.');
    const startImports = () => {
      const loads = [import('./workflow-graph.mjs').then((m) => { _wg = m; })];
      if (v.mode !== 'inventory') {
        loads.push(
          import('./rules-gha.mjs').then((m) => { _rGha = m; }),
          import('./taint.mjs').then((m) => { _taint = m; }),
        );
      }
      if (v['use-native'] && v.mode !== 'inventory') {
        loads.push(import('./workspace.mjs').then((m) => { _ws = m; }));
      }
      return Promise.all(loads);
    };
    const snap = await walkAndStreamAsync(absRoot, v.root, v.mode, startImports);

    const hasGha = snap.files.some(
      (f) => !FIXTURE_DIR_RE.test(f) && (/^\.github\/.*\.ya?ml$/i.test(f) || /^action\.ya?ml$/i.test(f)),
    );
    const hasGl = snap.files.includes('.gitlab-ci.yml');
    const lateLoads = [];
    if (snap.isPolyglot && !_ws) lateLoads.push(import('./workspace.mjs').then((m) => { _ws = m; }));
    if (v.mode === 'inventory' && (hasGha || hasGl)) {
      if (hasGha && !_rGha) lateLoads.push(import('./rules-gha.mjs').then((m) => { _rGha = m; }));
      if (!_taint) lateLoads.push(import('./taint.mjs').then((m) => { _taint = m; }));
    }
    if (hasGl && !_rGl) lateLoads.push(import('./rules-gitlab.mjs').then((m) => { _rGl = m; }));
    if (lateLoads.length) await Promise.all(lateLoads);

    const res = auditRepo(v.root, v.mode, {
      useNative: v['use-native'],
      online: v.online,
      files: snap.files,
      fileContents: snap.contents,
      _fastSnap: snap,
    });
    writeIo(io.stdout, process.stdout, renderAuditOutput(res, v.format));
    if (v['fail-on-error'] && (res.summary.critical > 0 || res.summary.high > 0)) return 2;
    return 0;
  } catch (err) {
    return handleCliError(err, fmtHint, io);
  }
}
