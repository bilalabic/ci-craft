#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Offline read-only 4-axis CI/test repository inventory & Tier-C heuristic workflow linter.

import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { emitCliError, escapeMd, getFormatHint, isMainModule, readBoundedText, sanitizeIdentifier, toPosix } from './lib/stats.mjs';

const USAGE = 'Usage: audit-ci.mjs [--root <dir>] [--mode inventory|audit|all] [--fail-on-error] [--format json|md] [--help]';
const MAX_BYTES = 2 * 1024 * 1024, MAX_DEPTH = 32, MAX_FILES = 50_000, MAX_PKG_JS = 500;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.next', 'vendor', 'coverage', '__pycache__', '.venv']);
const LOCK_RE = /^(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|go\.sum|uv\.lock|poetry\.lock|Gemfile\.lock|packages\.lock\.json)$/;
const SRC_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|rs|go|java|kt|cs|fs|rb|php|c|cc|cpp|h|swift|ex|exs)$/i;
const JS_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx)$/i;
const MANIFEST_RE = /^(?:package\.json|Cargo\.toml|pyproject\.toml|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|Gemfile|[^/]+\.csproj)$/i;
const TEST_RE = /(?:^|\/)(?:__tests__|tests?|spec|src\/test)\/|\.(?:test|spec)\.[a-z0-9]+$|(?:^|\/)(?:test_[^/]+\.py|[^/]+_test\.(?:py|go)|[^/]+Tests?\.(?:cs|java|kt)|[^/]+_spec\.rb)$/i;
const GEN_RE = /(?:^|\/)(?:docs|migrations)\/|\.(?:min\.js|pb\.go|generated\.[a-z0-9]+)$/i;
const TEST_CMD_RE = /\b(?:npm\s+test|pnpm\s+(?:-\w+\s+)*test|yarn\s+test|bun\s+test|node\s+--test|vitest|jest|playwright|pytest|cargo\s+(?:test|nextest)|go\s+test|gotestsum|dotnet\s+test|mvn\s+test|gradle\w*\s+test|rspec|rails\s+test|minitest)\b/i;
const UNTRUSTED_EXPR_RE = /\$\{\{\s*(?:github\.head_ref\b|github\.event\.(?:pull_request\.(?:title|body|head\.(?:ref|label))|issue\.(?:title|body)|comment\.body|review\.body|review_comment\.body|discussion\.(?:title|body)|head_commit\.(?:message|author\.(?:name|email))|commits\[[^\]]*\]\.message|pages\[[^\]]*\]\.page_name)\b)/;
const CHECK_JOB_RE = /^(?:lint|format|fmt|typecheck|types|check|static|vet|clippy|style)/i;
const FAST_JOB_RE = /^(?:lint|format|fmt|typecheck|types|check|unit|test|tests|static|vet|clippy|style)/i;
const IMPORT_RE = /\bfrom\s+['"]([^'"\r\n]{1,200})['"]|\b(?:import|require)\s*\(\s*['"]([^'"\r\n]{1,200})['"]|^\s*import\s+['"]([^'"\r\n]{1,200})['"]/gm;
const CORE_ACTIONS = {
  'actions/checkout': [7, 4], 'actions/setup-node': [7, 4], 'actions/setup-python': [7, 4], 'actions/setup-go': [7, 4],
  'actions/setup-java': [6, 4], 'actions/setup-dotnet': [6, 4], 'actions/cache': [6, 4], 'actions/cache/restore': [6, 4],
  'actions/cache/save': [6, 4], 'actions/upload-artifact': [7, 4], 'actions/download-artifact': [8, 5],
};
const BANNED_USES = {
  'catchpoint/workflow-telemetry-action': ['GHA-DELETED-CATCHPOINT', 'high', 'Deleted action (HTTP 404).', 'Replace with step-security/workflow-telemetry-action.'],
  'buildjet/cache': ['GHA-SUNSET-RUNNER', 'high', 'buildjet/cache shut down Mar 31, 2026.', 'Migrate to actions/cache@v6.'],
  'actions/gh-actions-cache': ['GHA-ARCHIVED-ACTION', 'medium', 'actions/gh-actions-cache is archived.', 'Use native `gh cache list/delete`.'],
  'earthly/earthly': ['GHA-INACTIVE-EARTHLY', 'medium', 'earthly/earthly is inactive/shut down.', 'Migrate to docker/bake-action@v7 or dagger/dagger.'],
  'earthly/actions-setup': ['GHA-INACTIVE-EARTHLY', 'medium', 'earthly/actions-setup is inactive/shut down.', 'Migrate to docker/bake-action@v7 or dagger/dagger.'],
};
const GL_RESERVED = new Set(['stages', 'variables', 'default', 'workflow', 'include', 'image', 'services', 'before_script', 'after_script', 'cache', 'artifacts', 'spec']);
const readText = (p) => readBoundedText(p, MAX_BYTES, { silent: true, noSymlink: true });
const readJson = (p) => { const t = readText(p); if (!t) return null; try { return JSON.parse(t); } catch { return null; } };
const indentOf = (s) => s.match(/^\s*/)[0].length, cleanVal = (s) => s.trim().replace(/^['"]|['"]$/g, '');
const joinRows = (rows) => rows.map((r) => r.text).join('\n');
const isSrc = (f) => SRC_EXT.test(f) && !TEST_RE.test(f) && !GEN_RE.test(f) && !LOCK_RE.test(path.posix.basename(f));

export function detectTools() {
  const probe = process.platform === 'win32' ? 'where' : 'which', out = {};
  for (const bin of ['actionlint', 'zizmor', 'ghalint', 'pinact', 'gh', 'glab', 'docker']) {
    try { execFileSync(probe, [bin], { encoding: 'utf8', stdio: 'pipe', shell: false, timeout: 3000 }); out[bin] = true; } catch { out[bin] = false; }
  }
  return out;
}
function walkRepo(root) {
  const files = [], stack = [['', 0]];
  while (stack.length && files.length < MAX_FILES) {
    const [dir, depth] = stack.pop();
    if (depth > MAX_DEPTH) continue;
    let entries;
    try { entries = readdirSync(dir ? path.join(root, dir) : root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isSymbolicLink()) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && depth < MAX_DEPTH) stack.push([rel, depth + 1]); }
      else if (e.isFile()) { files.push(rel); if (files.length >= MAX_FILES) break; }
    }
  }
  return files;
}
function getGitInfo(root) {
  const git = (a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: 'pipe', shell: false, timeout: 2000 }).trim();
  const none = { is_git: false, shallow: false, has_remote: false, repo_age_days: null };
  try {
    if (git(['rev-parse', '--is-inside-work-tree']) !== 'true') return none;
    const shallow = git(['rev-parse', '--is-shallow-repository']) === 'true', has_remote = git(['remote']).length > 0;
    let repo_age_days = null;
    if (!shallow) try {
      const ts = git(['rev-list', '--max-parents=0', '--format=%ct', 'HEAD']).split(/\r?\n/).filter((l) => /^\d+$/.test(l)).map(Number);
      if (ts.length) repo_age_days = Math.max(0, Math.floor((Date.now() / 1000 - Math.min(...ts)) / 86400));
    } catch { repo_age_days = null; }
    return { is_git: true, shallow, has_remote, repo_age_days };
  } catch { return none; }
}
const isSafeDirInside = (realRoot, abs) => {
  try {
    const st = lstatSync(abs);
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    const rel = path.relative(realRoot, realpathSync(abs));
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch { return false; }
};
function expandWs(root, realRoot, pat) {
  const clean = toPosix(String(pat ?? '')).trim().replace(/^\.\//, '').replace(/\/+$/, '');
  if (!clean || clean.startsWith('!') || clean.startsWith('/') || /^[A-Za-z]:/.test(clean) || path.isAbsolute(clean) || clean.split('/').includes('..')) return [];
  try {
    if (!clean.endsWith('/*')) return isSafeDirInside(realRoot, path.resolve(root, clean)) ? [clean] : [];
    const base = clean.slice(0, -2), abs = path.resolve(root, base);
    if (!isSafeDirInside(realRoot, abs)) return [];
    return readdirSync(abs, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink() && !SKIP_DIRS.has(e.name) && isSafeDirInside(realRoot, path.join(abs, e.name))).map((e) => `${base}/${e.name}`);
  } catch { return []; }
}
function detectPackages(root, files, allCi) {
  let realRoot; try { realRoot = realpathSync(root); } catch { realRoot = path.resolve(root); }
  const dirs = new Set(), patterns = [], rootPkg = readJson(path.join(root, 'package.json'));
  const ws = Array.isArray(rootPkg?.workspaces) ? rootPkg.workspaces : rootPkg?.workspaces?.packages;
  if (Array.isArray(ws)) patterns.push(...ws);
  for (const m of readText(path.join(root, 'pnpm-workspace.yaml')).matchAll(/^\s*-\s*['"]?([^'"#\r\n]+)['"]?/gm)) patterns.push(m[1].trim());
  const cMem = readText(path.join(root, 'Cargo.toml')).match(/\[workspace\][^[]*?members\s*=\s*\[([^\]]{0,8000})\]/);
  if (cMem) for (const m of cMem[1].matchAll(/['"]([^'"]+)['"]/g)) patterns.push(m[1]);
  for (const m of readText(path.join(root, 'go.work')).matchAll(/^\s*(?:use\s+)?(?:\.\/)?([A-Za-z0-9._/-]+)\s*$/gm)) if (m[1] !== 'go' && !/^[()]/.test(m[1])) patterns.push(m[1]);
  for (const p of patterns) for (const d of expandWs(root, realRoot, p)) dirs.add(d);
  for (const b of ['packages', 'services', 'apps']) for (const d of expandWs(root, realRoot, `${b}/*`)) if (files.some((f) => f.startsWith(`${d}/`) && (MANIFEST_RE.test(path.posix.basename(f)) || SRC_EXT.test(f)))) dirs.add(d);
  const hasWorkspaceMarker = patterns.length > 0 || files.some((f) => /^(?:pnpm-workspace\.yaml|turbo\.json|nx\.json|go\.work)$/.test(f));
  const pkgPaths = [...dirs].sort();
  if (!pkgPaths.length) return { packages: [], hasWorkspaceMarker };
  const explicitCi = pkgPaths.some((p) => allCi.includes(p)), hasRootTest = TEST_CMD_RE.test(allCi), byName = new Map();
  const pkgs = pkgPaths.map((p) => {
    const pj = readJson(path.join(root, p, 'package.json')), pf = files.filter((f) => f.startsWith(`${p}/`));
    const src = pf.filter(isSrc).length, tst = pf.filter((f) => TEST_RE.test(f) && SRC_EXT.test(f)).length;
    const rawName = typeof pj?.name === 'string' && pj.name ? pj.name : path.posix.basename(p);
    const ecosystem = pj ? 'node' : pf.some((f) => f.endsWith('/Cargo.toml')) ? 'rust' : pf.some((f) => f.endsWith('/go.mod')) ? 'go' : pf.some((f) => f.endsWith('/pyproject.toml')) ? 'python' : pf.some((f) => f.endsWith('.csproj')) ? 'dotnet' : 'unknown';
    byName.set(rawName, p);
    return { name: sanitizeIdentifier(rawName, 80), path: sanitizeIdentifier(p, 160), _rp: p, ecosystem, source_files: src, test_files: tst, has_tests: tst > 0, tests: tst === 0 ? 'T0' : (src > 0 && tst * 10 < src ? 'T1' : 'T2'), in_ci: Boolean(allCi && (allCi.includes(p) || (typeof pj?.name === 'string' && allCi.includes(pj.name)) || (!explicitCi && hasRootTest))), depends_on: [], depended_by: [] };
  });
  const rev = new Map(pkgs.map((p) => [p._rp, new Set()]));
  for (const pkg of pkgs) {
    const rp = pkg._rp, deps = new Set(), pj = readJson(path.join(root, rp, 'package.json'));
    for (const sec of ['dependencies', 'devDependencies', 'peerDependencies']) for (const d of Object.keys(pj?.[sec] ?? {})) { const t = byName.get(d); if (t && t !== rp) deps.add(t); }
    for (const rel of files.filter((f) => f.startsWith(`${rp}/`) && JS_EXT.test(f)).slice(0, MAX_PKG_JS)) {
      for (const m of readText(path.join(root, rel)).matchAll(IMPORT_RE)) {
        const spec = m[1] ?? m[2] ?? m[3];
        if (!spec) continue;
        if (spec.startsWith('.')) {
          const res = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
          const hit = pkgPaths.find((d) => d !== rp && (res === d || res.startsWith(`${d}/`)));
          if (hit) deps.add(hit);
        } else for (const [dn, t] of byName) if (t !== rp && (spec === dn || spec.startsWith(`${dn}/`))) deps.add(t);
      }
    }
    pkg.depends_on = [...deps].sort().map((d) => sanitizeIdentifier(d, 160));
    for (const t of deps) rev.get(t).add(rp);
  }
  for (const pkg of pkgs) {
    const seen = new Set(), q = [...rev.get(pkg._rp)];
    while (q.length) { const c = q.pop(); if (!seen.has(c) && c !== pkg._rp) { seen.add(c); q.push(...(rev.get(c) ?? [])); } }
    pkg.depended_by = [...seen].sort().map((d) => sanitizeIdentifier(d, 160));
    delete pkg._rp;
  }
  return { packages: pkgs, hasWorkspaceMarker };
}

function stripComment(line) {
  let q = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (q) { if (ch === q && line[i - 1] !== '\\') q = ''; } else if (ch === "'" || ch === '"') q = ch; else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}
const toRows = (content) => content.split(/\r?\n/).map((raw, i) => ({ line: i + 1, text: stripComment(raw) })).filter((r) => r.text.trim()).map((r) => ({ ...r, ind: indentOf(r.text) }));
function groupByIndent(rows) {
  if (!rows.length) return [];
  const base = rows[0].ind, out = [];
  for (const r of rows) {
    if (r.ind === base && /^(?:['"][.A-Za-z0-9_/-]+['"]|[.A-Za-z0-9_/-]+)\s*:/.test(r.text.trim())) {
      const c = r.text.indexOf(':');
      out.push({ key: cleanVal(r.text.slice(0, c)), inline: r.text.slice(c + 1).trim(), line: r.line, ind: r.ind, rows: [] });
    } else if (out.length) out[out.length - 1].rows.push(r);
  }
  return out;
}
function childSlice(rows, idx) {
  const out = [], base = rows[idx].ind;
  for (let i = idx + 1; i < rows.length && rows[i].ind > base; i += 1) out.push(rows[i]);
  return out;
}
const parseListProp = (rows, idx) => {
  const val = rows[idx].text.replace(/^\s*[A-Za-z0-9_-]+\s*:\s*/, '').trim();
  return val.startsWith('[') ? val.slice(1, -1).split(',').map(cleanVal).filter(Boolean) : (val ? [cleanVal(val)] : childSlice(rows, idx).map((x) => cleanVal(x.text.replace(/^\s*-\s*/, ''))).filter(Boolean));
};
const mkAdder = (findings, file) => { const sf = sanitizeIdentifier(file, 160); return (id, severity, line, message, remediation) => findings.push({ id, severity, file: sf, line, message: sanitizeIdentifier(message, 240), remediation }); };

export function lintGhaWorkflow(file, content) {
  const findings = [], rawLines = content.split(/\r?\n/), add = mkAdder(findings, file);
  const top = new Map(groupByIndent(toRows(content)).filter((b) => b.ind === 0).map((b) => [b.key, b]));
  const blk = (k) => { const b = top.get(k); return b ? `${b.inline}\n${joinRows(b.rows)}` : ''; };
  const onText = blk('on'), permBlk = top.get('permissions'), permText = blk('permissions'), concBlk = top.get('concurrency'), concText = blk('concurrency');
  const hasPr = /\bpull_request(?:_target)?\b/.test(onText), hasPrTarget = /\bpull_request_target\b/.test(onText), hasPushMg = /\b(?:push|merge_group)\b/.test(onText);
  if (!permBlk) add('GHA-NO-PERMISSIONS', 'high', 1, 'Missing top-level permissions: block.', 'Add `permissions: { contents: read }`.');
  else if (/\bwrite-all\b/.test(permText)) add('GHA-NO-PERMISSIONS', 'critical', permBlk.line, 'Broad `permissions: write-all` grants excessive scope.', 'Restrict to `permissions: { contents: read }`.');
  if (!concBlk) add('GHA-NO-CONCURRENCY', 'medium', 1, 'Missing top-level concurrency: block.', 'Add `concurrency:` with `cancel-in-progress`.');
  else if (hasPr && (!/\bcancel-in-progress\s*:/.test(concText) || (!hasPushMg && /cancel-in-progress\s*:\s*['"]?false['"]?\b/.test(concText)))) add('GHA-NO-CONCURRENCY', 'medium', concBlk.line, 'PR concurrency: block lacks cancel-in-progress.', 'Set `cancel-in-progress: ${{ github.event_name == \'pull_request\' }}`.');
  if (!top.get('jobs')) return findings;
  for (const job of groupByIndent(top.get('jobs').rows)) {
    const jt = joinRows(job.rows), pInd = job.rows[0]?.ind ?? job.ind + 2;
    const isReusable = job.rows.some((r) => r.ind === pInd && /^\s*uses\s*:/.test(r.text)) && !/\bsteps\s*:/.test(jt);
    if (!isReusable && !/^\s*timeout-minutes\s*:/m.test(jt)) add('GHA-NO-TIMEOUT', 'medium', job.line, `Job '${job.key}' lacks timeout-minutes.`, 'Set explicit `timeout-minutes:`.');
    const jWriteAll = job.rows.find((r) => r.ind === pInd && /^\s*permissions\s*:\s*['"]?write-all['"]?\s*$/i.test(r.text));
    if (jWriteAll) add('GHA-NO-PERMISSIONS', 'critical', jWriteAll.line, `Job '${job.key}' grants broad permissions: write-all.`, 'Restrict job permissions to least privilege.');
    const hasMatrix = /^\s*matrix\s*:/m.test(jt), jobPrPerm = /pull-requests\s*:\s*['"]?(?:read|write)['"]?/.test(jt);
    job.rows.forEach((r, i) => {
      if (/^\s*max-parallel\s*:\s*['"]?1['"]?\s*$/.test(r.text)) add('GHA-SERIAL-CHAIN', 'medium', r.line, `Job '${job.key}' sets max-parallel: 1.`, 'Remove `max-parallel: 1` to parallelize shards.');
      if (/(?:runs-on|os|runner)\s*:/.test(r.text)) {
        const hit = [r, ...childSlice(job.rows, i)].find((x) => /\b(?:buildjet-[^\s,\]]+|cirrus-runner[^\s,\]]*|cirrus-[a-z0-9-]+)\b/i.test(x.text) || /(?:runs-on\s*:|^\s*-\s*)\s*['"]?cirrus['"]?\s*$/i.test(x.text));
        if (hit) add('GHA-SUNSET-RUNNER', 'high', hit.line, `Job '${job.key}' uses sunset BuildJet/Cirrus runner.`, 'Migrate to `ubuntu-24.04` or `ubuntu-24.04-arm`.');
      }
      if (r.ind === pInd && /^\s*needs\s*:/.test(r.text)) {
        const needs = parseListProp(job.rows, i);
        if (FAST_JOB_RE.test(job.key) && needs.length && needs.every((n) => CHECK_JOB_RE.test(n))) add('GHA-SERIAL-CHAIN', 'medium', r.line, `Job '${job.key}' serially awaits independent check(s): ${needs.join(', ')}.`, 'Remove redundant `needs:`.');
      }
    });
    const svcIdx = job.rows.findIndex((r) => r.ind === pInd && /^\s*services\s*:/.test(r.text));
    if (svcIdx !== -1) for (const svc of groupByIndent(childSlice(job.rows, svcIdx))) {
      const nRow = svc.rows.find((r) => /options\s*:/.test(r.text) && /(?:^|[\s'"])--name(?:=|\s)/.test(r.text));
      if (nRow) add('GHA-SERVICE-PG-BUGS', 'high', nRow.line, `Service '${svc.key}' passes --name in options: (docker create collision).`, 'Remove `--name`; use `${{ job.services.<id>.id }}`.');
      const pgRow = /image\s*:\s*['"]?(?:[^/\s'"]+\/)*postgres:(?:1[89]|[2-9]\d)/i.test(joinRows(svc.rows)) && svc.rows.find((r) => /\/var\/lib\/postgresql\/data\b/.test(r.text));
      if (pgRow) add('GHA-SERVICE-PG-BUGS', 'high', pgRow.line, `PostgreSQL 18+ '${svc.key}' mounts legacy /var/lib/postgresql/data.`, 'Mount `/var/lib/postgresql` with `PGDATA=/var/lib/postgresql/18/docker`.');
    }
    const stIdx = job.rows.findIndex((r) => r.ind === pInd && /^\s*steps\s*:/.test(r.text));
    if (stIdx === -1) continue;
    const steps = [];
    for (let i = stIdx + 1, dInd = null; i < job.rows.length && job.rows[i].ind >= pInd; i += 1) {
      const r = job.rows[i];
      if (r.ind === pInd && !/^\s*-\s/.test(r.text)) break;
      if (/^\s*-\s/.test(r.text) && (dInd === null || r.ind <= dInd)) { dInd = r.ind; const m = r.text.match(/^(\s*-\s+)/); steps.push([{ line: r.line, text: ' '.repeat(m[1].length) + r.text.slice(m[1].length), ind: m[1].length }]); }
      else if (steps.length) steps[steps.length - 1].push(r);
    }
    for (const sRows of steps) {
      const kInd = sRows[0].ind, runIdx = sRows.findIndex((r) => r.ind === kInd && /^\s*run\s*:/.test(r.text));
      if (runIdx !== -1) {
        const first = sRows[runIdx].text.replace(/^\s*run\s*:\s*/, ''), rLine = sRows[runIdx].line, checks = [{ line: rLine, text: rawLines[rLine - 1] ?? first }];
        if (/^[|>][-+]?\s*$/.test(first.trim())) for (let li = rLine; li < rawLines.length; li += 1) { const rl = rawLines[li]; if (!rl.trim()) continue; if (indentOf(rl) <= kInd) break; checks.push({ line: li + 1, text: rl }); }
        for (const rc of checks) {
          if (UNTRUSTED_EXPR_RE.test(rc.text)) add('GHA-EXPR-INJECTION', 'critical', rc.line, 'Untrusted event expression inside run: command.', 'Route through `env:` and quote `"$VAR"`.');
          if (hasPrTarget && /git\s+(?:checkout|fetch).*github\.event\.pull_request\.head/.test(rc.text)) add('GHA-PULL-REQUEST-TARGET', 'critical', rc.line, 'pull_request_target checks out untrusted PR head.', 'Use `pull_request` for untrusted code.');
        }
        if (/@nx\/(?:s3|gcs|azure|shared-fs)-cache\b/.test(checks.map((c) => c.text).join('\n'))) add('GHA-CVE-NX-CACHE', 'critical', rLine, 'Deprecated Nx bucket cache plugin (CVE-2025-36852).', 'Migrate to Nx OpenAPI HTTP remote cache.');
      }
      const uRow = sRows.find((r) => r.ind === kInd && /^\s*uses\s*:/.test(r.text));
      if (!uRow) continue;
      const spec = cleanVal(uRow.text.replace(/^\s*uses\s*:\s*/, ''));
      if (spec.startsWith('./')) continue;
      if (spec.startsWith('docker://')) { if (!spec.includes('@sha256:')) add('GHA-UNPINNED-ACTION', 'medium', uRow.line, `Docker action ${spec} lacks @sha256 digest.`, 'Pin with `@sha256:<digest>`.'); continue; }
      const at = spec.lastIndexOf('@'), repo = at > 0 ? spec.slice(0, at) : spec, ref = at > 0 ? spec.slice(at + 1) : '', isSha = /^[0-9a-f]{40}$/i.test(ref);
      const wIdx = sRows.findIndex((r) => r.ind === kInd && /^\s*with\s*:/.test(r.text));
      const wInline = wIdx !== -1 ? sRows[wIdx].text.replace(/^\s*with\s*:\s*/, '').trim() : '';
      const wRows = wIdx !== -1 ? childSlice(sRows, wIdx) : [], wText = `${wInline}\n${joinRows(wRows)}`;
      if (repo === 'tj-actions/changed-files' && (!isSha || ref.toLowerCase() === '0e58ed8671d6b60d0890c21b07f8835ace038e67' || /^v(?:[1-9]|[1-3]\d|4[0-4])(?:\.|$)|^v45(?:\.0(?:\.[0-7])?)?$/i.test(ref))) add('GHA-CVE-TJ-ACTIONS', 'critical', uRow.line, `tj-actions/changed-files@${ref} hits CVE-2025-30066 or unpinned ref.`, 'Use `git diff` or SHA-pinned `dorny/paths-filter@v4`.');
      else if (BANNED_USES[repo]) add(BANNED_USES[repo][0], BANNED_USES[repo][1], uRow.line, BANNED_USES[repo][2], BANNED_USES[repo][3]);
      else if (repo === 'astral-sh/setup-uv' && /^v(?:[89]|[1-9]\d+)(?:\.\d+)?$/i.test(ref)) add('GHA-SETUP-UV-FLOATING', 'high', uRow.line, `Floating tag astral-sh/setup-uv@${ref} fails on >= v8.0.0.`, 'Pin exact patch tag or 40-char SHA.');
      const core = CORE_ACTIONS[repo], maj = ref.match(/^v(\d+)(?:\.\d+)*$/);
      if (core && maj && Number(maj[1]) < core[0]) add('GHA-OUTDATED-CORE-ACTION', Number(maj[1]) <= core[1] ? 'high' : 'medium', uRow.line, `Outdated ${repo}@${ref} (Node 24 baseline: @v${core[0]}).`, `Upgrade to ${repo}@v${core[0]}.`);
      if (ref && !isSha) add('GHA-UNPINNED-ACTION', 'medium', uRow.line, `Action ${spec} is not pinned to a 40-char SHA.`, 'Pin via `pinact run`.');
      if (repo === 'actions/checkout') {
        if (hasPrTarget && (/\bref\s*:.*github\.event\.pull_request\.head/.test(wText) || /allow-unsafe-pr-checkout\s*:\s*['"]?true['"]?/.test(wText))) add('GHA-PULL-REQUEST-TARGET', 'critical', uRow.line, 'pull_request_target checks out untrusted PR head.', 'Use `pull_request` or skip untrusted checkout.');
        if (/fetch-depth\s*:\s*['"]?0['"]?/.test(wText) && !/filter\s*:\s*['"]?(?:blob:none|tree:0)['"]?/.test(wText)) add('GHA-FULL-CLONE', 'medium', uRow.line, 'Full clone (`fetch-depth: 0`) without `filter: blob:none`.', 'Pair `fetch-depth: 0` with `filter: blob:none`.');
      }
      if (repo.startsWith('actions/cache') && (/(?:^|[\s/'"`])node_modules(?:\b|\/|$)/.test(wText) || /\bkey\s*:.*\$\{\{[^}]*github\.(?:sha|run_id)\b/.test(wText))) add('GHA-CACHE-THRASH', 'high', uRow.line, 'Caching node_modules directly or keying on github.sha/run_id.', 'Cache package-manager store keyed on lockfile hash.');
      if (repo === 'actions/upload-artifact' && /\barchive\s*:\s*['"]?false['"]?/.test(wText) && (wRows.some((r) => /^\s*name\s*:/.test(r.text)) || /[{,]\s*name\s*:/.test(wInline) || (hasMatrix && !/\bpath\s*:[^\n]*\$\{\{[^}]*matrix\./.test(wText)))) add('GHA-ARTIFACT-ARCHIVE-FALSE', 'high', uRow.line, 'upload-artifact `archive: false` ignores `name:` and collides (HTTP 409) in matrices.', 'Omit `with.name` and include `${{ matrix.* }}` in basename.');
      if (repo.startsWith('gradle/actions') && /^v6(?:\.|$)/.test(ref) && !/cache-provider\s*:\s*['"]?basic['"]?/.test(wText)) add('GHA-GRADLE-LICENSE', 'low', uRow.line, 'gradle/actions@v6 defaults to split-licensed caching.', 'Set `cache-provider: basic` (MIT) if strict OSS required.');
      if (repo === 'dorny/paths-filter' && hasPr && permBlk && !/pull-requests\s*:\s*['"]?(?:read|write)['"]?/.test(permText) && !jobPrPerm) add('GHA-MISSING-PR-PERM', 'medium', uRow.line, 'dorny/paths-filter needs `pull-requests: read` under restricted permissions.', 'Grant `pull-requests: read` on the filter job.');
    }
  }
  return findings;
}

export function lintGitLabCi(file, content) {
  const findings = [], rows = toRows(content), blocks = groupByIndent(rows).filter((b) => b.ind === 0), full = joinRows(rows), add = mkAdder(findings, file);
  const jobs = blocks.filter((b) => !b.key.startsWith('.') && !GL_RESERVED.has(b.key) && /\b(?:script|trigger|extends)\s*:/.test(joinRows(b.rows)));
  const stBlk = blocks.find((b) => b.key === 'stages');
  const stageCount = stBlk ? (stBlk.inline.startsWith('[') ? stBlk.inline.slice(1, -1).split(',').filter((s) => s.trim()).length : stBlk.rows.filter((r) => /^\s*-\s+\S/.test(r.text)).length) : new Set(jobs.map((j) => joinRows(j.rows).match(/^\s*stage\s*:\s*(\S+)/m)?.[1]).filter(Boolean)).size;
  if (stageCount >= 2 && jobs.length >= 2 && !/^\s*needs\s*:/m.test(full)) add('GL-NO-NEEDS-DAG', 'medium', stBlk?.line ?? 1, 'Multi-stage pipeline lacks `needs:` DAG shortcuts.', 'Add `needs:` on independent jobs.');
  if (!/^\s*interruptible\s*:\s*['"]?true['"]?\s*$/m.test(full)) add('GL-NO-INTERRUPTIBLE', 'medium', 1, 'Missing `interruptible: true`.', 'Set `default: { interruptible: true }`.');
  const gCache = blocks.filter((b) => b.key === 'cache' || b.key === 'default').map((b) => `${b.key}: ${b.inline}\n${joinRows(b.rows)}`).join('\n');
  const hasGC = /^\s*cache\s*:(?!\s*\[\s*\])/m.test(gCache), gPull = /policy\s*:\s*['"]?pull['"]?(?!-push)/m.test(gCache), gFiles = /\bfiles\s*:/.test(gCache);
  const tplKF = new Set(), tplC = new Set(), tplPull = new Set();
  for (const b of blocks.filter((x) => x.key.startsWith('.'))) {
    const bt = joinRows(b.rows);
    if (/^\s*cache\s*:(?!\s*(?:\[\s*\]|null|~))/m.test(bt)) { tplC.add(b.key); if (/\bfiles\s*:/.test(bt)) tplKF.add(b.key); if (/policy\s*:\s*['"]?pull['"]?(?!-push)/.test(bt)) tplPull.add(b.key); }
  }
  let flaggedKF = false;
  for (const b of blocks) {
    const allRows = [{ line: b.line, text: `${b.key}: ${b.inline}`, ind: 0 }, ...b.rows], bt = joinRows(allRows), pInd = b.rows[0]?.ind ?? 2;
    const isTopKey = (r) => r.ind === 0 || r.ind === pInd;
    const eIdx = allRows.findIndex((r) => r.ind === pInd && /^\s*extends\s*:/.test(r.text));
    const exts = eIdx !== -1 ? parseListProp(allRows, eIdx) : [];
    const inhKF = gFiles || exts.some((e) => tplKF.has(e)), inhC = hasGC || exts.some((e) => tplC.has(e)), inhPull = gPull || exts.some((e) => tplPull.has(e));
    const cIdx = allRows.findIndex((r) => isTopKey(r) && /^\s*cache\s*:(?!\s*(?:\[\s*\]|null|~|!reference))/.test(r.text));
    if (cIdx !== -1 && !flaggedKF) {
      const ct = joinRows([allRows[cIdx], ...childSlice(allRows, cIdx)]);
      if (!(/\bpolicy\s*:/.test(ct) && !/\b(?:paths|key)\s*:/.test(ct) && inhKF) && !/\bfiles\s*:/.test(ct)) {
        add('GL-CACHE-NO-KEY-FILES', 'medium', allRows[cIdx].line, `Cache in '${b.key}' lacks \`key: files:\`.`, 'Key cache on lockfiles via `key: { files: [...] }`.');
        flaggedKF = true;
      }
    }
    const aIdx = allRows.findIndex((r) => isTopKey(r) && /^\s*artifacts\s*:(?!\s*(?:true|false|null|~)\s*$)/i.test(r.text));
    if (aIdx !== -1 && !/\bexpire_in\s*:/.test(joinRows([allRows[aIdx], ...childSlice(allRows, aIdx)]))) add('GL-ARTIFACT-NO-EXPIRE', 'medium', allRows[aIdx].line, `Artifacts in '${b.key}' lack \`expire_in:\`.`, 'Set `expire_in: 1 day`.');
    if (jobs.includes(b) && (/(?:test|lint|check|spec|type|verify)/i.test(b.key) || /^\s*stage\s*:\s*['"]?(?:test|lint|check)/im.test(bt))) {
      if (cIdx !== -1 && !/policy\s*:\s*['"]?pull['"]?(?!-push)/.test(bt)) add('GL-CACHE-PULL-PUSH', 'high', allRows[cIdx].line, `Read-only job '${b.key}' uses pull-push cache.`, 'Set `cache: { policy: pull }`.');
      else if (cIdx === -1 && inhC && !/^\s*cache\s*:\s*\[\s*\]/m.test(bt) && !inhPull) add('GL-CACHE-PULL-PUSH', 'high', b.line, `Read-only job '${b.key}' inherits pull-push cache.`, 'Set `policy: pull` on job or `default:`.');
    }
  }
  if (jobs.length >= 2 && !/^\s*(?:-\s*)?changes\s*:/m.test(full)) add('GL-NO-RULES-CHANGES', 'medium', 1, 'Multi-job pipeline lacks `rules:changes:` path filtering.', 'Add `rules: [{ changes: ... }]`.');
  return findings;
}

export function auditRepo(rootDir, mode = 'all') {
  const absRoot = path.resolve(rootDir);
  let rootSt; try { rootSt = statSync(absRoot); } catch { rootSt = null; }
  if (!rootSt?.isDirectory()) throw new Error(`Root directory does not exist: ${rootDir}`);
  const tools = detectTools(), files = walkRepo(absRoot), ghaFiles = files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(f)), glFiles = files.filter((f) => f === '.gitlab-ci.yml');
  const ciProviders = [ghaFiles.length && 'github-actions', glFiles.length && 'gitlab-ci', files.includes('.circleci/config.yml') && 'circleci', files.some((f) => /^\.buildkite\/pipeline[^/]*\.ya?ml$/i.test(f)) && 'buildkite', files.includes('azure-pipelines.yml') && 'azure-pipelines', files.includes('Jenkinsfile') && 'jenkins'].filter(Boolean);
  const ciTexts = [], allFindings = [];
  for (const f of ghaFiles) { const t = readText(path.join(absRoot, f)); ciTexts.push(t); allFindings.push(...lintGhaWorkflow(f, t)); }
  for (const f of glFiles) { const t = readText(path.join(absRoot, f)); ciTexts.push(t); allFindings.push(...lintGitLabCi(f, t)); }
  const joinedCi = ciTexts.join('\n'), srcFiles = files.filter(isSrc), testFiles = files.filter((f) => TEST_RE.test(f) && SRC_EXT.test(f));
  const loc = srcFiles.slice(0, 2000).reduce((a, f) => a + readText(path.join(absRoot, f)).split(/\r?\n/).length, 0);
  const npmStubTest = /echo\s+["']?Error:\s*no test specified["']?\s*&&\s*exit\s+1/i.test(String(readJson(path.join(absRoot, 'package.json'))?.scripts?.test ?? ''));
  const { packages, hasWorkspaceMarker } = detectPackages(absRoot, files, joinedCi), git = getGitInfo(absRoot), flags = [];
  let tests = 'T0';
  if (testFiles.length) {
    if (packages.length >= 2) { const tiers = packages.map((p) => p.tests); if (new Set(tiers).size >= 2) { tests = 'T1'; flags.push('asymmetric'); } else tests = tiers[0] ?? 'T0'; }
    else tests = srcFiles.length > 0 && testFiles.length * 10 < srcFiles.length ? 'T1' : 'T2';
  }
  const flakeRe = /@pytest\.mark\.flaky|test\.fixme|@Disabled|#\[ignore\]|waitForTimeout|setTimeout\s*\(|time\.sleep\s*\(/g;
  if ((/nick-fields\/retry/.test(joinedCi) ? 2 : 0) + testFiles.slice(0, 300).reduce((a, f) => a + (readText(path.join(absRoot, f)).match(flakeRe) ?? []).length, 0) >= 2) flags.push('flaky:suspected');
  let codebase = 'C1';
  if (packages.length >= 2) codebase = 'C3';
  else if (srcFiles.length <= 2 && !hasWorkspaceMarker) codebase = 'C0';
  else if (git.shallow || git.repo_age_days === null) { if (srcFiles.length >= 250 && (tests === 'T0' || tests === 'T1')) codebase = 'C2'; }
  else if ((srcFiles.length >= 250 || loc >= 50000) && git.repo_age_days > 730) codebase = 'C2';
  let ci = 'P0';
  if (ciProviders.length >= 2) { ci = 'P1'; flags.push('multi-provider'); }
  else if (ciProviders.length === 1) ci = !TEST_CMD_RE.test(joinedCi) || (packages.length >= 2 && packages.some((p) => !p.in_ci)) ? 'P1' : (/(?:concurrency|interruptible)\s*:/.test(joinedCi) && /cache/.test(joinedCi) && /(?:timeout-minutes|expire_in)\s*:/.test(joinedCi) && /(?:merge_group|paths-filter|changes\s*:)/.test(joinedCi) ? 'P3' : 'P2');
  if (allFindings.some((f) => /^GHA-(?:OUTDATED|DELETED|SUNSET|SETUP-UV|ARCHIVED|INACTIVE)/.test(f.id))) flags.push('stale');
  if (allFindings.some((f) => /^GHA-(?:NO-PERMISSIONS|NO-TIMEOUT|UNPINNED|CVE-|PULL-REQUEST-TARGET|EXPR-INJECTION)/.test(f.id))) flags.push('insecure');
  const observability = git.has_remote && ci !== 'P0' && ((ciProviders.includes('github-actions') && tools.gh) || (ciProviders.includes('gitlab-ci') && tools.glab)) ? 'O1' : 'O0';
  const q = [];
  if ((codebase === 'C0' || codebase === 'C1') && tests === 'T0' && ci === 'P0') q.push('bootstrap');
  else { if (flags.includes('flaky')) q.push('stabilize-flakiness'); if (tests === 'T0' || tests === 'T1' || flags.includes('shallow')) q.push('retrofit-tests'); if (ci === 'P0' || ci === 'P1') q.push('retrofit-ci'); if (ci === 'P2' || ci === 'P3' || !q.length) q.push('accelerate-and-cost-tune'); }
  const findings = mode === 'inventory' ? [] : allFindings, summary = { total: findings.length, critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) summary[f.severity] = (summary[f.severity] ?? 0) + 1;
  const repo_state = mode === 'audit' ? null : { axes: { codebase, tests, ci, observability }, flags, ci_providers: ciProviders, metrics: { source_files: srcFiles.length, test_files: testFiles.length, loc, npm_stub_test: npmStubTest, ...git }, packages, routed_modes: { overlay: 'govern-and-harden', primary: q[0], secondary: q[1] ?? null, deferred: q.slice(2) } };
  return { schema_version: 1, confidence: 'heuristic-fallback', provenance: 'Static-Lint', root: toPosix(absRoot), mode, tools_available: tools, repo_state, findings, summary };
}

function formatMd(res) {
  const out = [`## CI Audit Report (\`${res.confidence}\`, \`${res.provenance}\`)`];
  if (res.repo_state) out.push(`- Axes: **${Object.values(res.repo_state.axes).join(' · ')}** | Flags: ${escapeMd(res.repo_state.flags.join(', ') || 'none')} | Primary: \`${escapeMd(res.repo_state.routed_modes.primary)}\`, Secondary: \`${escapeMd(res.repo_state.routed_modes.secondary ?? 'none')}\``);
  out.push(`- Findings: **${res.summary.total}** (critical=${res.summary.critical}, high=${res.summary.high}, medium=${res.summary.medium}, low=${res.summary.low})`);
  for (const f of res.findings) out.push(`  - [${f.severity.toUpperCase()}] \`${escapeMd(f.id)}\` \`${escapeMd(f.file)}:${f.line}\` — ${escapeMd(f.message)}`);
  return `${out.join('\n')}\n`;
}
function main(argv = process.argv.slice(2)) {
  const fmtHint = getFormatHint(argv);
  try {
    const { values } = parseArgs({ args: argv, strict: true, options: { root: { type: 'string', default: '.' }, mode: { type: 'string', default: 'all' }, 'fail-on-error': { type: 'boolean', default: false }, format: { type: 'string', default: 'json' }, help: { type: 'boolean', short: 'h', default: false } } });
    if (values.help) { process.stdout.write(`${USAGE}\n`); return; }
    if (!['inventory', 'audit', 'all'].includes(values.mode)) throw new Error(`Invalid --mode: ${values.mode}`);
    if (!['json', 'md'].includes(values.format)) throw new Error(`Invalid --format: ${values.format}`);
    const res = auditRepo(values.root, values.mode);
    process.stdout.write(values.format === 'md' ? formatMd(res) : `${JSON.stringify(res, null, 2)}\n`);
    if (values['fail-on-error'] && (res.summary.critical > 0 || res.summary.high > 0)) process.exit(2);
  } catch (err) { emitCliError(err.message, fmtHint); process.exit(1); }
}
if (isMainModule(import.meta.url)) main();
