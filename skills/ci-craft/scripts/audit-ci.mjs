#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Offline read-only 4-axis CI/test repository inventory & workflow linter (zero deps).

import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { getCoreActionMinMajors, loadBaseline } from './lib/baseline.mjs';
import { emitCliError, escapeMd, getFormatHint, isMainModule, readBoundedText, sanitizeIdentifier, toPosix } from './lib/stats.mjs';

const USAGE = 'Usage: audit-ci.mjs [--root <dir>] [--mode inventory|audit|all] [--fail-on-error] [--use-native] [--format json|md] [-h]';
const EXEC_OPTS = { encoding: 'utf8', shell: false, timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] };
const MAX_BYTES = 2 * 1024 * 1024, MAX_DEPTH = 32, MAX_FILES = 50_000, MAX_PKG_JS = 500;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.next', 'vendor', 'coverage', '__pycache__', '.venv']);
const LOCK_RE = /^(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|go\.sum|uv\.lock|poetry\.lock|Gemfile\.lock|packages\.lock\.json)$/;
const SRC_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|rs|go|java|kt|cs|fs|rb|php|c|cc|cpp|h|swift|ex|exs)$/i;
const JS_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx)$/i;
const MANIFEST_RE = /^(?:package\.json|Cargo\.toml|pyproject\.toml|setup\.py|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|Gemfile|composer\.json|BUILD(?:\.bazel)?|[^/]+\.(?:csproj|fsproj|vbproj|gemspec))$/i;
const TEST_RE = /(?:^|\/)(?:__tests__|tests?|spec|src\/test)\/|\.(?:test|spec)\.[a-z0-9]+$|(?:^|\/)(?:test_[^/]+\.py|[^/]+_test\.(?:py|go)|[^/]+Tests?\.(?:cs|java|kt)|[^/]+_spec\.rb)$/i;
const GEN_RE = /(?:^|\/)(?:docs|migrations)\/|\.(?:min\.js|pb\.go|generated\.[a-z0-9]+)$/i;
const TEST_CMD_RE = /\b(?:npm\s+test|pnpm\s+(?:-\w+\s+)*test|yarn\s+test|bun\s+test|node\s+--test|vitest|jest|playwright|pytest|cargo\s+(?:test|nextest)|go\s+test|gotestsum|dotnet\s+test|mvn\s+test|gradle\w*\s+test|rspec|rails\s+test|minitest)\b/i;
const WS_MARKER_RE = /^(?:pnpm-workspace\.yaml|turbo\.json|nx\.json|go\.work|pants\.toml|MODULE\.bazel|WORKSPACE(?:\.bazel)?|settings\.gradle(?:\.kts)?|[^/]+\.sln)$/i;
const NON_CALL_RE = /\b(?:push|pull_request(?:_target)?|merge_group|workflow_dispatch|schedule|release|issues|issue_comment|workflow_run|repository_dispatch)\b/;
const UNTRUSTED_CTX_RE = /\b(?:github\.head_ref|github\.event\.(?:pull_request\.(?:title|body|head\.(?:ref|label|repo\.full_name))|issue\.(?:title|body)|comment\.body|review\.body|review_comment\.body|discussion\.(?:title|body)|head_commit\.(?:message|author\.(?:name|email))|commits\[[^\]]*\]\.message|pages\[[^\]]*\]\.page_name|pages\.[^\s}\])]+\.page_name|workflow_run\.(?:head_branch|head_commit\.message)|release\.body))\b/;
const IMPORT_RE = /\bfrom\s+['"]([^'"\r\n]{1,200})['"]|\b(?:import|require)\s*\(\s*['"]([^'"\r\n]{1,200})['"]|^\s*import\s+['"]([^'"\r\n]{1,200})['"]/gm;
const BLOCK_SCALAR_RE = /^[|>](?:[-+]?\d*|\d*[-+]?)\s*$/;
const CHECK_JOB_RE = /^(?:lint|format|fmt|typecheck|types|check|static|vet|clippy|style)/i;
const PATH_GATE_RE = /^(?:check|detect)[-_](?:changes|paths|files|matrix|skip)\b/i;
const FAST_JOB_RE = /^(?:lint|format|fmt|typecheck|types|check|unit|test|tests|static|vet|clippy|style)/i;
const DEPLOY_JOB_RE = /(?:^|[-_.:/])(?:deploy|release|publish|migrate)(?:$|[-_.:/])/i;
const GL_RO_JOB_RE = /(?:^|[-_.:/])(?:test|tests|spec|specs|lint|check|typecheck|types|verify)(?:$|[-_.:/])/i;
const GENERIC_NAMES = new Set(['test', 'tests', 'build', 'ci', 'lint', 'run', 'check', 'app', 'src']);
const GL_RESERVED = new Set(['stages', 'variables', 'default', 'workflow', 'include', 'image', 'services', 'before_script', 'after_script', 'cache', 'artifacts', 'spec']);
const BANNED_USES = {
  'catchpoint/workflow-telemetry-action': ['GHA-DELETED-CATCHPOINT', 'high', 'Deleted action (HTTP 404).', 'Use step-security/workflow-telemetry-action@v2.'],
  'buildjet/cache': ['GHA-SUNSET-RUNNER', 'high', 'buildjet/cache shut down Mar 31, 2026.', 'Migrate to actions/cache@v6.'],
  'actions/gh-actions-cache': ['GHA-ARCHIVED-ACTION', 'medium', 'Archived action.', 'Use native `gh cache list/delete`.'],
  'earthly/earthly': ['GHA-INACTIVE-EARTHLY', 'medium', 'earthly/earthly shut down.', 'Use docker/bake-action@v7.'],
  'earthly/actions-setup': ['GHA-INACTIVE-EARTHLY', 'medium', 'earthly shut down.', 'Use docker/bake-action@v7.'],
};
const CORE_ACTIONS = getCoreActionMinMajors(loadBaseline());

const readText = (p) => readBoundedText(p, MAX_BYTES, { silent: true, noSymlink: true });
const readJson = (p) => { try { const t = readText(p); return t ? JSON.parse(t) : null; } catch { return null; } };
const indentOf = (s) => s.match(/^\s*/)[0].length;
const cleanVal = (s) => String(s ?? '').trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
const joinRows = (rows) => rows.map((r) => r.text).join('\n');
const isSrc = (f) => SRC_EXT.test(f) && !TEST_RE.test(f) && !GEN_RE.test(f) && !LOCK_RE.test(path.posix.basename(f));
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const countLines = (t) => { if (!t) return 0; const l = t.split(/\r?\n/); return l.at(-1) === '' ? l.length - 1 : l.length; };
const mentionsTok = (t, k) => Boolean(t && k?.length >= 2 && new RegExp(`(?:^|\\./|[^A-Za-z0-9_./-])${escRe(k)}(?:$|[^A-Za-z0-9_-])`).test(t));
const hasUntrustedExpr = (t) => [...t.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].some((m) => UNTRUSTED_CTX_RE.test(m[1]));

function stepQuote(s, i, q, openRe) {
  const ch = s[i];
  if (q === '"') return ch === '\\' ? [q, i + 1] : [ch === '"' ? '' : q, i];
  if (q === "'") return ch === "'" && s[i + 1] === "'" ? [q, i + 1] : [ch === "'" ? '' : q, i];
  return (ch === '"' || ch === "'") && (i === 0 || openRe.test(s[i - 1])) ? [ch, i] : ['', i];
}
export function stripComment(line) {
  let q = '';
  for (let i = 0; i < line.length; i += 1) {
    const pq = q;
    [q, i] = stepQuote(line, i, q, /[\s:,\[{\-=]/);
    if (!pq && !q && line[i] === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}
function splitTop(str, sep = ',', limit = Infinity, openRe = /[\s:,\[{\-(=]/) {
  const out = [];
  let q = '', depth = 0, start = 0;
  for (let i = 0; i < str.length; i += 1) {
    const pq = q;
    [q, i] = stepQuote(str, i, q, openRe);
    if (pq || q) continue;
    const ch = str[i];
    if (ch === '{' || ch === '[' || ch === '(') depth += 1;
    else if (ch === '}' || ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === sep && depth === 0 && out.length < limit) { out.push(str.slice(start, i).trim()); start = i + 1; }
  }
  const tail = str.slice(start).trim();
  if (tail || out.length) out.push(tail);
  return out;
}
function parseFlowMap(text) {
  const t = String(text ?? '').trim();
  if (!t.startsWith('{')) return null;
  const map = new Map();
  for (const part of splitTop(t.endsWith('}') ? t.slice(1, -1) : t.slice(1))) {
    const kv = splitTop(part, ':', 1, /^$/);
    if (kv.length === 2 && kv[0]) map.set(cleanVal(kv[0]), kv[1]);
  }
  return map;
}
const splitFlowArr = (t) => { const s = String(t ?? '').trim(); return s.startsWith('[') ? splitTop(s.endsWith(']') ? s.slice(1, -1) : s.slice(1)).filter(Boolean) : []; };
const toRows = (c) => c.split(/\r?\n/).map((r, i) => ({ line: i + 1, text: stripComment(r) })).filter((r) => r.text.trim()).map((r) => ({ ...r, ind: indentOf(r.text) }));
function groupByIndent(rows) {
  if (!rows.length) return [];
  const base = rows[0].ind, out = [];
  for (const r of rows) {
    if (r.ind === base && /^(?:['"][.A-Za-z0-9_/-]+['"]|[.A-Za-z0-9_/-]+)\s*:/.test(r.text.trim())) {
      const c = r.text.indexOf(':');
      out.push({ key: cleanVal(r.text.slice(0, c)), inline: r.text.slice(c + 1).trim(), line: r.line, ind: r.ind, rows: [] });
    } else if (out.length) out.at(-1).rows.push(r);
  }
  return out;
}
function childSlice(rows, idx) {
  const out = [], base = rows[idx].ind;
  for (let i = idx + 1; i < rows.length && rows[i].ind > base; i += 1) out.push(rows[i]);
  return out;
}
function parseListProp(rows, idx) {
  const val = rows[idx].text.replace(/^\s*[A-Za-z0-9_-]+\s*:\s*/, '').trim();
  if (val.startsWith('[')) return splitFlowArr(val).map(cleanVal).filter(Boolean);
  return val ? [cleanVal(val)] : childSlice(rows, idx).map((x) => cleanVal(x.text.replace(/^\s*-\s*/, ''))).filter(Boolean);
}
const mkAdder = (findings, file) => {
  const sf = sanitizeIdentifier(toPosix(file), 160);
  return (id, severity, line, message, remediation) => findings.push({ id, severity, file: sf, line, message: sanitizeIdentifier(message, 240), remediation });
};

export function detectTools() {
  const probe = process.platform === 'win32' ? 'where' : 'which', out = {};
  for (const b of ['actionlint', 'zizmor', 'ghalint', 'pinact', 'gh', 'glab', 'docker']) {
    try { execFileSync(probe, [b], EXEC_OPTS); out[b] = true; } catch { out[b] = false; }
  }
  return out;
}
function walkRepo(root) {
  const files = [], stack = [['', 0]];
  while (stack.length && files.length < MAX_FILES) {
    const [dir, d] = stack.pop();
    let ents;
    try { ents = d <= MAX_DEPTH ? readdirSync(dir ? path.join(root, dir) : root, { withFileTypes: true }) : []; } catch { continue; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isSymbolicLink()) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory() && !SKIP_DIRS.has(e.name) && d < MAX_DEPTH) stack.push([rel, d + 1]);
      else if (e.isFile()) { files.push(rel); if (files.length >= MAX_FILES) break; }
    }
  }
  return files;
}
function getGitInfo(root) {
  const git = (a) => execFileSync('git', a, { ...EXEC_OPTS, cwd: root }).trim();
  const none = { is_git: false, shallow: false, has_remote: false, repo_age_days: null };
  try {
    if (git(['rev-parse', '--is-inside-work-tree']) !== 'true') return none;
    const shallow = git(['rev-parse', '--is-shallow-repository']) === 'true', has_remote = git(['remote']).length > 0;
    let repo_age_days = null;
    if (!shallow) try {
      const ts = git(['rev-list', '--max-parents=0', '--format=%ct', 'HEAD']).split(/\r?\n/).filter((l) => /^\d+$/.test(l)).map(Number);
      if (ts.length) repo_age_days = Math.max(0, Math.floor((Date.now() / 1000 - Math.min(...ts)) / 86400));
    } catch { /* ignore */ }
    return { is_git: true, shallow, has_remote, repo_age_days };
  } catch { return none; }
}
function isSafeDir(realRoot, abs) {
  try {
    const st = lstatSync(abs);
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    const rel = path.relative(realRoot, realpathSync(abs));
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch { return false; }
}
function expandWs(root, realRoot, pat) {
  const clean = toPosix(String(pat ?? '')).trim().replace(/^\.\//, '').replace(/\/+$/, '');
  if (!clean || /^[!/]|^[A-Za-z]:/.test(clean) || path.isAbsolute(clean) || clean.split('/').includes('..')) return [];
  const deep = clean.endsWith('/**'), star = clean.endsWith('/*');
  if (!deep && !star) return isSafeDir(realRoot, path.resolve(root, clean)) ? [clean] : [];
  const base = clean.slice(0, deep ? -3 : -2), absBase = path.resolve(root, base), found = [], stack = [[base, absBase, 0]];
  if (!isSafeDir(realRoot, absBase)) return [];
  for (let vis = 0; stack.length && vis < 500; vis += 1) {
    const [rel, abs, d] = stack.pop();
    let ents;
    try { ents = readdirSync(abs, { withFileTypes: true }); } catch { continue; }
    if (deep && d > 0 && ents.some((e) => e.isFile() && MANIFEST_RE.test(e.name))) found.push(rel);
    if ((!deep && d >= 1) || d >= 6) continue;
    for (const e of ents) {
      if (!e.isDirectory() || e.isSymbolicLink() || SKIP_DIRS.has(e.name)) continue;
      const ca = path.join(abs, e.name), nx = `${rel}/${e.name}`;
      if (isSafeDir(realRoot, ca)) (deep ? stack.push([nx, ca, d + 1]) : found.push(nx));
    }
  }
  return found.sort();
}
function tomlMembers(text, headerRe) {
  let on = false;
  const body = [];
  for (const l of text.split(/\r?\n/).map(stripComment)) {
    const t = l.trim();
    if (/^\[[^\]]+\]$/.test(t)) { if (on) break; on = headerRe.test(t); continue; }
    if (on) body.push(l);
  }
  const m = body.join('\n').match(/^\s*members\s*=\s*\[([\s\S]{0,8000}?)\]/m);
  return m ? [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1].trim()) : [];
}
function collectWsPatterns(root, files) {
  const pats = [], rp = readJson(path.join(root, 'package.json'));
  const ws = Array.isArray(rp?.workspaces) ? rp.workspaces : rp?.workspaces?.packages;
  if (Array.isArray(ws)) pats.push(...ws);
  const pBlk = groupByIndent(toRows(readText(path.join(root, 'pnpm-workspace.yaml')))).find((b) => b.ind === 0 && b.key === 'packages');
  if (pBlk) {
    if (pBlk.inline.startsWith('[')) pats.push(...splitFlowArr(pBlk.inline).map(cleanVal));
    for (const r of pBlk.rows) { const m = r.text.match(/^\s*-\s+(.+)$/); if (m) pats.push(cleanVal(m[1])); }
  }
  pats.push(...tomlMembers(readText(path.join(root, 'Cargo.toml')), /^\[workspace\]$/),
    ...tomlMembers(readText(path.join(root, 'pyproject.toml')), /^\[tool\.uv\.workspace\]$/));
  let inUse = false;
  for (const raw of readText(path.join(root, 'go.work')).split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (/^use\s*\($/.test(line)) { inUse = true; continue; }
    if (inUse && line === ')') { inUse = false; continue; }
    const cl = cleanVal((inUse ? line : line.match(/^use\s+(.+)$/)?.[1]) ?? '').replace(/^\.\//, '');
    if (cl && /^[A-Za-z0-9._/-]+$/.test(cl)) pats.push(cl);
  }
  for (const sln of files.filter((f) => /^[^/]+\.sln$/i.test(f)))
    for (const m of readText(path.join(root, sln)).matchAll(/Project\([^)]+\)\s*=\s*"[^"]+"\s*,\s*"([^"]+\.(?:cs|fs|vb)proj)"/gi))
      { const d = path.posix.dirname(toPosix(m[1])); if (d && d !== '.') pats.push(d); }
  for (const gf of ['settings.gradle', 'settings.gradle.kts'])
    for (const m of readText(path.join(root, gf)).matchAll(/\binclude\s*\(?\s*([^)\r\n]+)/g))
      for (const q of m[1].matchAll(/['"]:?([A-Za-z0-9._:-]+)['"]/g)) pats.push(q[1].replaceAll(':', '/'));
  return pats.filter(Boolean);
}
const ecoOf = (pj, pf) => (pj ? 'node' : pf.some((f) => f.endsWith('/Cargo.toml')) ? 'rust' : pf.some((f) => f.endsWith('/go.mod')) ? 'go'
  : pf.some((f) => /\/(?:pyproject\.toml|setup\.py)$/.test(f)) ? 'python' : pf.some((f) => /\.(?:cs|fs|vb)proj$/i.test(f)) ? 'dotnet'
  : pf.some((f) => /\/(?:pom\.xml|build\.gradle(?:\.kts)?)$/i.test(f)) ? 'java'
  : pf.some((f) => f.endsWith('/Gemfile') || f.endsWith('.gemspec')) ? 'ruby' : pf.some((f) => f.endsWith('/composer.json')) ? 'php' : 'unknown');

function detectPackages(root, files, ciTxt) {
  let realRoot;
  try { realRoot = realpathSync(root); } catch { realRoot = path.resolve(root); }
  const dirs = new Set(), pats = collectWsPatterns(root, files);
  for (const p of pats) for (const d of expandWs(root, realRoot, p)) dirs.add(d);
  const bp = files.some((f) => /^(?:MODULE\.bazel|WORKSPACE(?:\.bazel)?|pants\.toml)$/.test(f));
  for (const b of bp ? ['packages', 'services', 'apps', 'libs', 'crates', 'modules'] : ['packages', 'services', 'apps'])
    for (const d of expandWs(root, realRoot, `${b}/*`))
      if (files.some((f) => f.startsWith(`${d}/`) && (MANIFEST_RE.test(path.posix.basename(f)) || SRC_EXT.test(f)))) dirs.add(d);
  const hasWorkspaceMarker = pats.length > 0 || files.some((f) => WS_MARKER_RE.test(f)), pkgPaths = [...dirs].sort();
  if (!pkgPaths.length) return { packages: [], hasWorkspaceMarker };
  const expCi = pkgPaths.some((p) => mentionsTok(ciTxt, p)), rootTest = TEST_CMD_RE.test(ciTxt), byName = new Map();
  const pkgs = pkgPaths.map((p) => {
    const pj = readJson(path.join(root, p, 'package.json')), pf = files.filter((f) => f.startsWith(`${p}/`));
    const src = pf.filter(isSrc).length, tst = pf.filter((f) => TEST_RE.test(f) && SRC_EXT.test(f)).length;
    const pn = typeof pj?.name === 'string' && pj.name ? pj.name : '';
    if (pn) byName.set(pn, p);
    const nmHit = Boolean(pn && !GENERIC_NAMES.has(pn.toLowerCase()) && mentionsTok(ciTxt, pn));
    return {
      name: sanitizeIdentifier(pn || path.posix.basename(p), 80), path: sanitizeIdentifier(p, 160), _rp: p,
      ecosystem: ecoOf(pj, pf), source_files: src, test_files: tst, has_tests: tst > 0,
      tests: tst === 0 ? 'T0' : (src > 0 && tst * 10 < src ? 'T1' : 'T2'),
      in_ci: Boolean(ciTxt && (mentionsTok(ciTxt, p) || nmHit || (!expCi && rootTest))), depends_on: [], depended_by: [],
    };
  });
  const rev = new Map(pkgs.map((p) => [p._rp, new Set()]));
  for (const pkg of pkgs) {
    const rp = pkg._rp, deps = new Set(), pj = readJson(path.join(root, rp, 'package.json'));
    for (const s of ['dependencies', 'devDependencies', 'peerDependencies'])
      for (const d of Object.keys(pj?.[s] ?? {})) { const t = byName.get(d); if (t && t !== rp) deps.add(t); }
    for (const rel of files.filter((f) => f.startsWith(`${rp}/`) && JS_EXT.test(f)).slice(0, MAX_PKG_JS))
      for (const m of readText(path.join(root, rel)).matchAll(IMPORT_RE)) {
        const sp = m[1] ?? m[2] ?? m[3];
        if (!sp) continue;
        if (sp.startsWith('.')) {
          const res = path.posix.normalize(path.posix.join(path.posix.dirname(rel), sp));
          const hit = pkgPaths.find((d) => d !== rp && (res === d || res.startsWith(`${d}/`)));
          if (hit) deps.add(hit);
        } else for (const [dn, t] of byName) if (t !== rp && (sp === dn || sp.startsWith(`${dn}/`))) deps.add(t);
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

function parseGhaSteps(jobRows, stIdx, pInd, flowStr, jobLine) {
  const fromFlow = (s, ln) => splitFlowArr(s).map((it) => ({ flow: parseFlowMap(it), line: ln, rows: [] })).filter((x) => x.flow);
  if (flowStr) return fromFlow(flowStr, jobLine);
  const stIn = jobRows[stIdx].text.replace(/^\s*steps\s*:\s*/, '').trim();
  if (stIn.startsWith('[')) return fromFlow(stIn, jobRows[stIdx].line);
  const steps = [];
  for (let i = stIdx + 1, dInd = null; i < jobRows.length && jobRows[i].ind >= pInd; i += 1) {
    const r = jobRows[i];
    if (r.ind === pInd && !/^\s*-(?:\s|$)/.test(r.text)) break;
    if (/^\s*-(?:\s|$)/.test(r.text) && (dInd === null || r.ind <= dInd)) {
      dInd = r.ind;
      const m = r.text.match(/^(\s*-\s*)(.*)$/), rest = m[2].trim();
      if (!rest) steps.push({ flow: null, line: r.line, rows: [] });
      else if (rest.startsWith('{')) steps.push({ flow: parseFlowMap(rest), raw: rest, line: r.line, rows: [] });
      else steps.push({ flow: null, line: r.line, rows: [{ line: r.line, text: ' '.repeat(m[1].length) + m[2], ind: m[1].length, first: true }] });
    } else if (steps.length) {
      const cur = steps.at(-1);
      if (cur.raw && !cur.raw.trim().endsWith('}')) { cur.raw += ` ${r.text.trim()}`; cur.flow = parseFlowMap(cur.raw); }
      else cur.rows.push(r);
    }
  }
  return steps;
}
function getWith(wIn, wRows, key) {
  const fm = wIn?.startsWith('{') ? parseFlowMap(wIn) : null;
  if (fm?.has(key)) return { present: true, inline: fm.get(key), lines: [] };
  if (!wRows.length) return { present: false, inline: '', lines: [] };
  const wi = Math.min(...wRows.map((r) => r.ind)), re = new RegExp(`^\\s*${escRe(key)}\\s*:\\s*(.*)$`);
  const i = wRows.findIndex((r) => r.ind === wi && re.test(r.text));
  return i === -1 ? { present: false, inline: '', lines: [] }
    : { present: true, inline: wRows[i].text.match(re)[1].trim(), lines: childSlice(wRows, i).map((r) => r.text.trim()) };
}
const grantsPr = (t) => /\b(?:read|write)-all\b/.test(t) || /\bpull-requests\s*:\s*['"]?(?:read|write)['"]?/.test(t);
const pinMajOf = (raw, ref) => { const p = raw.indexOf(`@${ref}`), m = p === -1 ? null : raw.slice(p + ref.length + 1).match(/#\s*(?:tag=)?v(\d+)(?:\.\d+)*/i); return m ? Number(m[1]) : null; };
function lintGhaStep(step, c) {
  const { rawLines, hasPr, hasPrTarget, hasMatrix, permBlk, jPermPresent, hasPrPerm, add } = c;
  let runs = [], runLine = step.line, uSpec = '', uLine = step.line, wIn = '', wRows = [];
  if (step.flow) {
    if (step.flow.has('run')) runs = [{ line: step.line, text: step.flow.get('run') }];
    if (step.flow.has('uses')) uSpec = cleanVal(step.flow.get('uses'));
    if (step.flow.has('with')) wIn = step.flow.get('with');
  } else if (step.rows.length) {
    const kInd = Math.min(...step.rows.map((r) => r.ind)), isK = (r, i) => r.ind === kInd || (i === 0 && r.first);
    const ri = step.rows.findIndex((r, i) => isK(r, i) && /^\s*run\s*:/.test(r.text));
    if (ri !== -1) {
      const first = step.rows[ri].text.replace(/^\s*run\s*:\s*/, ''), ft = first.trim();
      const keepRaw = BLOCK_SCALAR_RE.test(ft) || ft.startsWith('"') || ft.startsWith("'");
      runLine = step.rows[ri].line; runs = [{ line: runLine, text: first }];
      for (let li = runLine; li < rawLines.length; li += 1) {
        if (!rawLines[li].trim()) continue;
        if (indentOf(rawLines[li]) <= kInd) break;
        runs.push({ line: li + 1, text: keepRaw ? rawLines[li] : stripComment(rawLines[li]) });
      }
    }
    const ur = step.rows.find((r, i) => isK(r, i) && /^\s*uses\s*:/.test(r.text));
    if (ur) {
      uSpec = cleanVal(ur.text.replace(/^\s*uses\s*:\s*/, '')); uLine = ur.line;
      const wi = step.rows.findIndex((r, i) => isK(r, i) && /^\s*with\s*:/.test(r.text));
      if (wi !== -1) { wIn = step.rows[wi].text.replace(/^\s*with\s*:\s*/, '').trim(); wRows = childSlice(step.rows, wi); }
    }
  }
  if (runs.length) {
    let hit = false;
    for (const rc of runs) {
      if (hasUntrustedExpr(rc.text)) { add('GHA-EXPR-INJECTION', 'critical', rc.line, 'Untrusted expression in run:.', 'Use `env:` + `"$VAR"`.'); hit = true; }
      if (hasPrTarget && /git\s+(?:checkout|fetch).*github\.event\.pull_request\.head/.test(rc.text)) add('GHA-PULL-REQUEST-TARGET', 'critical', rc.line, 'pull_request_target checks out PR head.', 'Use `pull_request`.');
    }
    const jr = runs.map((x) => x.text).join('\n');
    if (!hit && hasUntrustedExpr(jr)) add('GHA-EXPR-INJECTION', 'critical', runLine, 'Untrusted expression in run:.', 'Use `env:` + `"$VAR"`.');
    if (/@nx\/(?:powerpack-)?(?:s3|gcs|azure|shared-fs)-cache\b/.test(jr)) add('GHA-CVE-NX-CACHE', 'critical', runLine, 'Deprecated Nx bucket cache (CVE-2025-36852).', 'Use Nx HTTP remote cache.');
  }
  if (!uSpec || uSpec.startsWith('./')) return;
  if (uSpec.startsWith('docker://')) { if (!uSpec.includes('@sha256:')) add('GHA-UNPINNED-ACTION', 'medium', uLine, `Docker action ${uSpec} lacks @sha256.`, 'Pin `@sha256:<digest>`.'); return; }
  const at = uSpec.lastIndexOf('@'), repo = at > 0 ? uSpec.slice(0, at) : uSpec, ref = at > 0 ? uSpec.slice(at + 1) : '', isSha = /^[0-9a-f]{40}$/i.test(ref);
  const wp = (k) => getWith(wIn, wRows, k);
  if (repo === 'tj-actions/changed-files' && (!isSha || ref.toLowerCase() === '0e58ed8671d6b60d0890c21b07f8835ace038e67' || /^v(?:[1-9]|[1-3]\d|4[0-4])(?:\.|$)|^v45(?:\.0(?:\.[0-7])?)?$/i.test(ref))) add('GHA-CVE-TJ-ACTIONS', 'critical', uLine, `tj-actions/changed-files@${ref} (CVE-2025-30066).`, 'Use `git diff` or SHA-pinned paths-filter.');
  else if (BANNED_USES[repo]) add(...BANNED_USES[repo].slice(0, 2), uLine, ...BANNED_USES[repo].slice(2));
  else if (repo === 'astral-sh/setup-uv' && /^v(?:[89]|[1-9]\d+)(?:\.\d+)?$/i.test(ref)) add('GHA-SETUP-UV-FLOATING', 'high', uLine, `Floating astral-sh/setup-uv@${ref} fails on >=v8.`, 'Pin patch or SHA.');
  const core = CORE_ACTIONS[repo], tm = ref.match(/^v(\d+)(?:\.\d+)*$/), pm = isSha ? pinMajOf(rawLines[uLine - 1] ?? '', ref) : null;
  if (core && tm && Number(tm[1]) < core[0]) add('GHA-OUTDATED-CORE-ACTION', Number(tm[1]) <= core[1] ? 'high' : 'medium', uLine, `Outdated ${repo}@${ref} (baseline: @v${core[0]}).`, `Upgrade to @v${core[0]}.`);
  else if (core && pm !== null && pm < core[0]) add('GHA-OUTDATED-CORE-ACTION', pm <= core[1] ? 'high' : 'medium', uLine, `Outdated ${repo}@v${pm} via pin comment (baseline: @v${core[0]}).`, `Upgrade to @v${core[0]}.`);
  if (ref && !isSha) add('GHA-UNPINNED-ACTION', 'medium', uLine, `Action ${uSpec} is not pinned to a 40-char SHA.`, 'Pin via `pinact run`.');
  if (repo === 'actions/checkout') {
    if (hasPrTarget && (/github\.event\.pull_request\.head/.test(wp('ref').inline) || /^['"]?true['"]?$/i.test(wp('allow-unsafe-pr-checkout').inline))) add('GHA-PULL-REQUEST-TARGET', 'critical', uLine, 'pull_request_target checks out untrusted PR head.', 'Use `pull_request`.');
    if (/^['"]?0['"]?$/.test(wp('fetch-depth').inline) && !/^['"]?(?:blob:none|tree:0)['"]?$/i.test(wp('filter').inline)) add('GHA-FULL-CLONE', 'medium', uLine, 'Full clone (`fetch-depth: 0`) without `filter: blob:none`.', 'Add `filter: blob:none`.');
  }
  if (repo.startsWith('actions/cache')) {
    const pp = wp('path'), kp = wp('key'), ents = pp.lines.map((l) => l.replace(/^-\s+/, ''));
    if (pp.inline && !BLOCK_SCALAR_RE.test(pp.inline)) ents.push(...(pp.inline.startsWith('[') ? splitFlowArr(pp.inline) : [pp.inline]));
    const badP = ents.map((e) => cleanVal(e).trim()).some((e) => e && !e.startsWith('!') && /(?:^|[/'"`\s])node_modules(?:\b|\/|$)/.test(e));
    if (badP || /\$\{\{[^}]*github\.(?:sha|run_id)\b/.test(`${kp.inline}\n${kp.lines.join('\n')}`)) add('GHA-CACHE-THRASH', 'high', uLine, 'Caching node_modules directly or keying on github.sha/run_id.', 'Cache PM store on lockfile.');
  }
  if (repo === 'actions/upload-artifact' && /^['"]?false['"]?$/i.test(wp('archive').inline)) {
    const pp = wp('path');
    if (wp('name').present || (hasMatrix && !/\$\{\{[^}]*matrix\./.test(`${pp.inline}\n${pp.lines.join('\n')}`))) add('GHA-ARTIFACT-ARCHIVE-FALSE', 'high', uLine, 'upload-artifact `archive: false` ignores `name:` / collides.', 'Include `${{ matrix.* }}` in path.');
  }
  if (repo.startsWith('gradle/actions') && (/^v6(?:\.|$)/.test(ref) || pm === 6) && !/^['"]?basic['"]?$/i.test(wp('cache-provider').inline)) add('GHA-GRADLE-LICENSE', 'low', uLine, 'gradle/actions@v6 defaults to split-licensed caching.', 'Set `cache-provider: basic`.');
  if (repo === 'dorny/paths-filter' && hasPr && (jPermPresent || permBlk) && !hasPrPerm) add('GHA-MISSING-PR-PERM', 'medium', uLine, 'dorny/paths-filter needs `pull-requests: read`.', 'Grant `pull-requests: read`.');
}

export function lintGhaWorkflow(file, content) {
  const findings = [], rawLines = content.split(/\r?\n/), add = mkAdder(findings, file);
  const top = new Map(groupByIndent(toRows(content)).filter((b) => b.ind === 0).map((b) => [b.key, b]));
  const blk = (k) => { const b = top.get(k); return b ? `${b.inline}\n${joinRows(b.rows)}` : ''; };
  const onT = blk('on'), permBlk = top.get('permissions'), permT = blk('permissions'), concBlk = top.get('concurrency'), concT = blk('concurrency');
  const hasPr = /\bpull_request(?:_target)?\b/.test(onT), hasPrTarget = /\bpull_request_target\b/.test(onT);
  const isCallOnly = /\bworkflow_call\b/.test(onT) && !NON_CALL_RE.test(onT);
  if (!permBlk) add('GHA-NO-PERMISSIONS', 'high', 1, 'Missing top-level permissions: block.', 'Add `permissions: { contents: read }`.');
  else if (/\bwrite-all\b/.test(permT)) add('GHA-NO-PERMISSIONS', 'critical', permBlk.line, 'Broad `permissions: write-all`.', 'Restrict permissions.');
  const jobs = top.get('jobs') ? groupByIndent(top.get('jobs').rows) : [];
  const allConc = jobs.length > 0 && jobs.every((j) => {
    const pi = j.rows.length ? Math.min(...j.rows.map((r) => r.ind)) : j.ind + 2;
    return parseFlowMap(j.inline)?.has('concurrency') || j.rows.some((r) => r.ind === pi && /^\s*concurrency\s*:/.test(r.text));
  });
  if (!isCallOnly) {
    if (!concBlk && !allConc) add('GHA-NO-CONCURRENCY', 'medium', 1, 'Missing concurrency: block.', 'Add `concurrency:` with `cancel-in-progress`.');
    else if (concBlk && hasPr && (!/\bcancel-in-progress\s*:/.test(concT) || /\bcancel-in-progress\s*:\s*['"]?false['"]?(?=\s*[,}\r\n]|$)/.test(concT))) add('GHA-NO-CONCURRENCY', 'medium', concBlk.line, 'PR concurrency: lacks cancel-in-progress.', 'Set `cancel-in-progress`.');
  }
  for (const job of jobs) {
    const jf = parseFlowMap(job.inline), pi = job.rows.length ? Math.min(...job.rows.map((r) => r.ind)) : job.ind + 2;
    const jUseR = job.rows.find((r) => r.ind === pi && /^\s*uses\s*:/.test(r.text));
    const jUse = jf?.has('uses') ? cleanVal(jf.get('uses')) : (jUseR ? cleanVal(jUseR.text.replace(/^\s*uses\s*:\s*/, '')) : '');
    const stIdx = job.rows.findIndex((r) => r.ind === pi && /^\s*steps\s*:/.test(r.text));
    const hasSteps = stIdx !== -1 || Boolean(jf?.has('steps')), isReusable = Boolean(jUse) && !hasSteps;
    const hasMerge = Boolean(jf?.has('<<')) || job.rows.some((r) => r.ind === pi && /^\s*<<\s*:/.test(r.text));
    const hasTo = Boolean(jf?.has('timeout-minutes')) || job.rows.some((r) => r.ind === pi && /^\s*timeout-minutes\s*:/.test(r.text));
    if (!isReusable && !hasMerge && !hasTo) add('GHA-NO-TIMEOUT', 'medium', job.line, `Job '${job.key}' lacks timeout-minutes.`, 'Set `timeout-minutes:`.');
    if (isReusable && !jUse.startsWith('./') && !/^[0-9a-f]{40}$/i.test(jUse.includes('@') ? jUse.slice(jUse.lastIndexOf('@') + 1) : '')) add('GHA-UNPINNED-ACTION', 'medium', jUseR?.line ?? job.line, `Reusable workflow ${jUse} not SHA-pinned.`, 'Pin via `pinact run`.');
    const jpIdx = job.rows.findIndex((r) => r.ind === pi && /^\s*permissions\s*:/.test(r.text)), jPermPresent = jpIdx !== -1 || Boolean(jf?.has('permissions'));
    const jPermT = jf?.has('permissions') ? jf.get('permissions') : (jpIdx !== -1 ? joinRows([job.rows[jpIdx], ...childSlice(job.rows, jpIdx)]) : '');
    if (jPermPresent && /\bwrite-all\b/.test(jPermT)) add('GHA-NO-PERMISSIONS', 'critical', jpIdx !== -1 ? job.rows[jpIdx].line : job.line, `Job '${job.key}' grants write-all.`, 'Restrict permissions.');
    const hasPrPerm = jPermPresent ? grantsPr(jPermT) : grantsPr(permT), hasMatrix = /^\s*matrix\s*:/m.test(joinRows(job.rows)) || /[{,]\s*matrix\s*:/.test(job.inline);
    const hitSun = (t, ln) => {
      if (!/\b(?:buildjet-[^\s,\]]+|cirrus-runner[^\s,\]]*|cirrus-[a-z0-9-]+)\b/i.test(t) && !/(?:runs-on\s*:|^\s*-\s*)\s*['"]?cirrus['"]?\s*$/i.test(t)) return false;
      add('GHA-SUNSET-RUNNER', 'high', ln, `Job '${job.key}' uses sunset runner.`, 'Migrate to `ubuntu-24.04`.'); return true;
    };
    if (jf?.has('runs-on')) hitSun(`runs-on: ${jf.get('runs-on')}`, job.line);
    job.rows.forEach((r, i) => {
      if (/^\s*max-parallel\s*:\s*['"]?1['"]?\s*$/.test(r.text) && !DEPLOY_JOB_RE.test(job.key)) add('GHA-SERIAL-CHAIN', 'medium', r.line, `Job '${job.key}' sets max-parallel: 1.`, 'Remove `max-parallel: 1`.');
      if (/^\s*(?:-\s*)?(?:runs-on|os|runner)\s*:/.test(r.text)) for (const x of [r, ...childSlice(job.rows, i)]) if (hitSun(x.text, x.line)) break;
      if (r.ind === pi && /^\s*needs\s*:/.test(r.text)) {
        const needs = parseListProp(job.rows, i);
        if (FAST_JOB_RE.test(job.key) && needs.length && needs.every((n) => CHECK_JOB_RE.test(n) && !PATH_GATE_RE.test(n))) add('GHA-SERIAL-CHAIN', 'medium', r.line, `Job '${job.key}' serially awaits: ${needs.join(', ')}.`, 'Remove `needs:`.');
      }
    });
    const svcIdx = job.rows.findIndex((r) => r.ind === pi && /^\s*services\s*:/.test(r.text));
    if (svcIdx !== -1) for (const svc of groupByIndent(childSlice(job.rows, svcIdx))) {
      const nr = svc.rows.find((r) => /^\s*options\s*:/.test(r.text) && /(?:^|[\s'"])--name(?:=|\s)/.test(r.text));
      if (nr) add('GHA-SERVICE-PG-BUGS', 'high', nr.line, `Service '${svc.key}' passes --name.`, 'Remove `--name`.');
      const pg = /image\s*:\s*['"]?(?:[^/\s'"]+\/)*postgres:(?:1[89]|[2-9]\d)/i.test(joinRows(svc.rows)) && svc.rows.find((r) => /\/var\/lib\/postgresql\/data\b/.test(r.text));
      if (pg) add('GHA-SERVICE-PG-BUGS', 'high', pg.line, `PG 18+ '${svc.key}' mounts legacy data path.`, 'Mount `/var/lib/postgresql`.');
    }
    if (hasSteps) for (const s of parseGhaSteps(job.rows, stIdx, pi, jf?.get('steps'), job.line)) lintGhaStep(s, { rawLines, hasPr, hasPrTarget, hasMatrix, permBlk, jPermPresent, hasPrPerm, add });
  }
  return findings;
}

function splitGlCache(rows, ci) {
  const row = rows[ci], inl = row.text.replace(/^\s*cache\s*:\s*/, '').trim();
  if (inl.startsWith('[')) return splitFlowArr(inl).map((text) => ({ line: row.line, text }));
  const kids = childSlice(rows, ci);
  if (!kids.length) return [{ line: row.line, text: inl }];
  const mi = Math.min(...kids.map((r) => r.ind));
  if (!kids.some((r) => r.ind === mi && /^\s*-(?:\s|$)/.test(r.text))) return [{ line: row.line, text: `${inl}\n${joinRows(kids)}` }];
  const out = [];
  for (const r of kids) {
    if (r.ind === mi && /^\s*-(?:\s|$)/.test(r.text)) out.push({ line: r.line, ls: [r.text.replace(/^\s*-\s*/, '')] });
    else if (out.length) out.at(-1).ls.push(r.text);
  }
  return out.map((e) => ({ line: e.line, text: e.ls.join('\n') }));
}
const isGlCache = (t) => /^\s*cache\s*:(?!\s*(?:\[\s*\]|null|~|!reference|\*))/i.test(t);
const isGlPull = (t) => /(?:^|[{,\s])policy\s*:\s*['"]?pull['"]?(?!-push)(?=\s*[,}\r\n]|$)/m.test(t);
const isGlMerge = (t) => /(?:^|[{,\s])<<\s*:/.test(t) || /^\s*\*[\w-]+\s*$/.test(t);

export function lintGitLabCi(file, content) {
  const findings = [], rows = toRows(content), blocks = groupByIndent(rows).filter((b) => b.ind === 0);
  const full = joinRows(rows), add = mkAdder(findings, file);
  const jobs = blocks.filter((b) => !b.key.startsWith('.') && !GL_RESERVED.has(b.key) && /\b(?:script|trigger|extends)\s*:/.test(joinRows(b.rows)));
  const stBlk = blocks.find((b) => b.key === 'stages');
  const stageN = stBlk ? (stBlk.inline.startsWith('[') ? splitFlowArr(stBlk.inline).length : stBlk.rows.filter((r) => /^\s*-\s+\S/.test(r.text)).length)
    : new Set(jobs.map((j) => joinRows(j.rows).match(/^\s*stage\s*:\s*(\S+)/m)?.[1]).filter(Boolean)).size;
  const linDep = stageN === 2 && jobs.length === 2 && jobs.some((j) => DEPLOY_JOB_RE.test(j.key));
  if (stageN >= 2 && jobs.length >= 2 && !linDep && !/^\s*needs\s*:/m.test(full)) add('GL-NO-NEEDS-DAG', 'medium', stBlk?.line ?? 1, 'Multi-stage pipeline lacks `needs:`.', 'Add `needs:` shortcuts.');
  if (!/(?:^|[{,\s])interruptible\s*:\s*['"]?true['"]?(?=\s*[,}\r\n]|$)/m.test(full)) add('GL-NO-INTERRUPTIBLE', 'medium', 1, 'Missing `interruptible: true`.', 'Set `default: { interruptible: true }`.');
  let hasGC = false, gPull = false, gFiles = false;
  const tplC = new Set(), tplKF = new Set(), tplP = new Set();
  for (const b of blocks.filter((x) => x.key === 'cache' || x.key === 'default' || x.key.startsWith('.'))) {
    const ar = [{ line: b.line, text: `${b.key}: ${b.inline}`, ind: 0 }, ...b.rows], pi = b.rows[0]?.ind ?? 2;
    const ci = ar.findIndex((r) => (r.ind === 0 || r.ind === pi) && isGlCache(r.text));
    if (ci === -1) continue;
    const es = splitGlCache(ar, ci), af = es.every((e) => isGlMerge(e.text) || /\bfiles\s*:/.test(e.text)), ap = es.every((e) => isGlMerge(e.text) || isGlPull(e.text));
    if (b.key.startsWith('.')) { tplC.add(b.key); if (af) tplKF.add(b.key); if (ap) tplP.add(b.key); }
    else { hasGC = true; gFiles ||= af; gPull ||= ap; }
  }
  for (const b of blocks) {
    const ar = [{ line: b.line, text: `${b.key}: ${b.inline}`, ind: 0 }, ...b.rows], bt = joinRows(ar), pi = b.rows[0]?.ind ?? 2, isTop = (r) => r.ind === 0 || r.ind === pi;
    const ei = ar.findIndex((r) => r.ind === pi && /^\s*extends\s*:/.test(r.text)), ex = ei !== -1 ? parseListProp(ar, ei) : [];
    const inhKF = gFiles || ex.some((e) => tplKF.has(e)), inhC = hasGC || ex.some((e) => tplC.has(e)), inhP = gPull || ex.some((e) => tplP.has(e));
    const cAlias = ar.some((r) => isTop(r) && /^\s*cache\s*:\s*\*/.test(r.text)), ci = ar.findIndex((r) => isTop(r) && isGlCache(r.text)), es = ci !== -1 ? splitGlCache(ar, ci) : [];
    for (const e of es) if (!isGlMerge(e.text) && !(/\bpolicy\s*:/.test(e.text) && !/\b(?:paths|key)\s*:/.test(e.text) && inhKF) && !/\bfiles\s*:/.test(e.text)) add('GL-CACHE-NO-KEY-FILES', 'medium', e.line, `Cache in '${b.key}' lacks \`key: files:\`.`, 'Use `key: { files: [...] }`.');
    const ai = ar.findIndex((r) => isTop(r) && /^\s*artifacts\s*:(?!\s*(?:true|false|null|~|\*)\s*$)/i.test(r.text));
    if (ai !== -1) { const at = joinRows([ar[ai], ...childSlice(ar, ai)]); if (!isGlMerge(at) && !/\bexpire_in\s*:/.test(at)) add('GL-ARTIFACT-NO-EXPIRE', 'medium', ar[ai].line, `Artifacts in '${b.key}' lack \`expire_in:\`.`, 'Set `expire_in: 1 day`.'); }
    const isRo = jobs.includes(b) && (GL_RO_JOB_RE.test(b.key) || /^\s*stage\s*:\s*['"]?(?:test|lint|check)['"]?\s*$/im.test(bt));
    if (isRo && !cAlias) {
      if (ci !== -1) { for (const e of es) if (!isGlMerge(e.text) && !isGlPull(e.text)) add('GL-CACHE-PULL-PUSH', 'high', e.line, `Read-only job '${b.key}' uses pull-push cache.`, 'Set `policy: pull`.'); }
      else if (inhC && !/^\s*cache\s*:\s*(?:\[\s*\]|null|~)/m.test(bt) && !inhP && !ar.some((r) => r.ind === pi && /^\s*<<\s*:/.test(r.text))) add('GL-CACHE-PULL-PUSH', 'high', b.line, `Read-only job '${b.key}' inherits pull-push cache.`, 'Set `policy: pull`.');
    }
  }
  if (jobs.length >= 2 && !/(?:^|[{,\s-])changes\s*:/m.test(full)) add('GL-NO-RULES-CHANGES', 'medium', 1, 'Multi-job pipeline lacks `rules:changes:`.', 'Add `rules: [{ changes: ... }]`.');
  return findings;
}

function runNative(absRoot, ghaFiles, tools) {
  if (!ghaFiles.length) return { extra: [], ran: false };
  const extra = [], abs = ghaFiles.map((f) => path.join(absRoot, f)), sm = { critical: 'critical', high: 'high', medium: 'medium', low: 'low' };
  let ran = false;
  const execJ = (bin, args) => {
    let raw = null;
    try { raw = execFileSync(bin, args, { ...EXEC_OPTS, cwd: absRoot }); }
    catch (e) { if (typeof e.stdout === 'string' && e.stdout.trim()) raw = e.stdout; }
    if (raw === null) return [];
    ran = true;
    try { return JSON.parse(raw) ?? []; } catch { return []; }
  };
  if (tools.actionlint) for (const d of execJ('actionlint', ['-format', '{{json .}}', ...abs])) extra.push({
    id: sanitizeIdentifier(`ACTIONLINT-${String(d.kind ?? 'CHECK').toUpperCase()}`, 48), severity: 'medium',
    file: sanitizeIdentifier(toPosix(path.relative(absRoot, d.filepath ?? '') || d.filepath || ''), 160),
    line: Number.isInteger(d.line) && d.line >= 1 ? d.line : 1,
    message: sanitizeIdentifier(d.message ?? '', 240), remediation: 'Resolve actionlint diagnostic.',
  });
  if (tools.zizmor) for (const d of execJ('zizmor', ['--format', 'json', '--offline', ...abs])) extra.push({
    id: sanitizeIdentifier(`ZIZMOR-${String(d.ident ?? 'FINDING').toUpperCase()}`, 48),
    severity: sm[String(d.determinations?.severity ?? '').toLowerCase()] ?? 'medium',
    file: sanitizeIdentifier(toPosix(d.locations?.[0]?.symbolic?.key?.Local?.given_path ?? ''), 160),
    line: Number.isInteger(d.locations?.[0]?.concrete?.location?.start_point?.row) ? d.locations[0].concrete.location.start_point.row + 1 : 1,
    message: sanitizeIdentifier(d.desc ?? d.ident ?? '', 240), remediation: 'Resolve zizmor diagnostic.',
  });
  return { extra, ran };
}

function hasActiveCache(s) {
  const c = s.replace(/\b(?:package-manager-|enable-|bundler-)?cache\s*:\s*['"]?false['"]?\b/gi, '').replace(/^\s*cache\s*:\s*(?:\[\s*\]|null|~)\s*$/gim, '');
  return /\b(?:actions\/cache|Swatinem\/rust-cache|gradle\/actions)\b/.test(c) || /(?:^|[{,\s])(?:cache-from|enable-cache|bundler-cache)\s*:\s*(?!['"]?false\b)/m.test(c)
    || /(?:^|[{,\s])cache\s*:\s*['"]?(?:true|npm|pnpm|yarn|pip|poetry|pipenv|uv|gradle|maven|sbt|bundler|cargo)\b/im.test(c) || /^\s*cache\s*:\s*(?:\{|$)/m.test(c);
}
const stripLit = (s) => s.replace(/`(?:\\[\s\S]|[^`\\])*`/g, '""').replace(/"(?:\\.|[^"\\\r\n])*"/g, '""').replace(/'(?:\\.|[^'\\\r\n])*'/g, "''").replace(/\/\/[^\r\n]*/g, '');
export function auditRepo(rootDir, mode = 'all', options = {}) {
  const absRoot = path.resolve(rootDir);
  let st; try { st = statSync(absRoot); } catch { st = null; }
  if (!st?.isDirectory()) throw new Error(`Root directory does not exist: ${rootDir}`);
  const tools = detectTools(), files = walkRepo(absRoot);
  const ghaFiles = files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(f)), glFiles = files.filter((f) => f === '.gitlab-ci.yml');
  const ciProviders = [ghaFiles.length && 'github-actions', glFiles.length && 'gitlab-ci', files.includes('.circleci/config.yml') && 'circleci',
    files.some((f) => /^\.buildkite\/pipeline[^/]*\.ya?ml$/i.test(f)) && 'buildkite', files.includes('azure-pipelines.yml') && 'azure-pipelines', files.includes('Jenkinsfile') && 'jenkins'].filter(Boolean);
  const stripped = [], allFindings = [];
  for (const f of ghaFiles) { const t = readText(path.join(absRoot, f)); stripped.push(joinRows(toRows(t))); allFindings.push(...lintGhaWorkflow(f, t)); }
  for (const f of glFiles) { const t = readText(path.join(absRoot, f)); stripped.push(joinRows(toRows(t))); allFindings.push(...lintGitLabCi(f, t)); }
  let confidence = 'heuristic-fallback';
  if (options.useNative && mode !== 'inventory') { const nat = runNative(absRoot, ghaFiles, tools); if (nat.ran) { confidence = 'native+heuristic'; allFindings.push(...nat.extra); } }
  const ciTxt = stripped.join('\n'), srcFiles = files.filter(isSrc), testFiles = files.filter((f) => TEST_RE.test(f) && SRC_EXT.test(f));
  const loc = srcFiles.slice(0, 2000).reduce((a, f) => a + countLines(readText(path.join(absRoot, f))), 0);
  const npmStubTest = /echo\s+["']?Error:\s*no test specified["']?\s*&&\s*exit\s+1/i.test(String(readJson(path.join(absRoot, 'package.json'))?.scripts?.test ?? ''));
  const { packages, hasWorkspaceMarker } = detectPackages(absRoot, files, ciTxt), git = getGitInfo(absRoot), flags = [];
  let tests = 'T0';
  if (testFiles.length) {
    if (packages.length >= 2) { const tiers = packages.map((p) => p.tests); tests = new Set(tiers).size >= 2 ? (flags.push('asymmetric'), 'T1') : (tiers[0] ?? 'T0'); }
    else tests = srcFiles.length > 0 && testFiles.length * 10 < srcFiles.length ? 'T1' : 'T2';
  }
  const fRe = /@pytest\.mark\.flaky|test\.fixme|@Disabled|#\[ignore\]|waitForTimeout|setTimeout\s*\(|time\.sleep\s*\(/g;
  if ((/nick-fields\/retry/.test(ciTxt) ? 2 : 0) + testFiles.slice(0, 300).reduce((a, f) => a + (stripLit(readText(path.join(absRoot, f))).match(fRe) ?? []).length, 0) >= 2) flags.push('flaky:suspected');
  let codebase = 'C1', ci = 'P0';
  if (packages.length >= 2) codebase = 'C3';
  else if (srcFiles.length <= 2 && !hasWorkspaceMarker) codebase = 'C0';
  else if (git.shallow || git.repo_age_days === null) { if (srcFiles.length >= 250 && (tests === 'T0' || tests === 'T1')) codebase = 'C2'; }
  else if ((srcFiles.length >= 250 || loc >= 50000) && git.repo_age_days > 730) codebase = 'C2';
  const blocksP3 = allFindings.some((f) => f.id === 'GHA-NO-CONCURRENCY' || f.id === 'GHA-NO-TIMEOUT' || f.id === 'GL-NO-INTERRUPTIBLE');
  const hasAdv = /(?:^|[\s\[{,])(?:merge_group|schedule)\b/m.test(ciTxt) || /\bpaths-filter\b/.test(ciTxt) || /(?:^|[{,\s-])changes\s*:/m.test(ciTxt);
  if (ciProviders.length >= 2) { ci = 'P1'; flags.push('multi-provider'); }
  else if (ciProviders.length === 1) ci = !TEST_CMD_RE.test(ciTxt) || (packages.length >= 2 && packages.some((p) => !p.in_ci)) ? 'P1'
    : (!blocksP3 && /(?:^|[{,\s])(?:concurrency|interruptible)\s*:/m.test(ciTxt) && hasActiveCache(ciTxt) && /(?:^|[{,\s])(?:timeout-minutes|expire_in)\s*:/m.test(ciTxt) && hasAdv ? 'P3' : 'P2');
  if (allFindings.some((f) => /^GHA-(?:OUTDATED|DELETED|SUNSET|SETUP-UV|ARCHIVED|INACTIVE)/.test(f.id))) flags.push('stale');
  if (allFindings.some((f) => /^GHA-(?:NO-PERMISSIONS|NO-TIMEOUT|UNPINNED|CVE-|PULL-REQUEST-TARGET|EXPR-INJECTION)/.test(f.id) || (f.id.startsWith('GL-') && (f.severity === 'critical' || f.severity === 'high')))) flags.push('insecure');
  const observability = git.has_remote && ci !== 'P0' && ((ciProviders.includes('github-actions') && tools.gh) || (ciProviders.includes('gitlab-ci') && tools.glab)) ? 'O1' : 'O0';
  const q = [];
  if ((codebase === 'C0' || codebase === 'C1') && tests === 'T0' && ci === 'P0') q.push('bootstrap');
  else { if (tests === 'T0' || tests === 'T1') q.push('retrofit-tests'); if (ci === 'P0' || ci === 'P1') q.push('retrofit-ci'); if (ci === 'P2' || ci === 'P3' || !q.length) q.push('accelerate-and-cost-tune'); }
  const findings = mode === 'inventory' ? [] : allFindings, summary = { total: findings.length, critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) summary[f.severity] = (summary[f.severity] ?? 0) + 1;
  const repo_state = mode === 'audit' ? null : {
    axes: { codebase, tests, ci, observability }, flags, ci_providers: ciProviders,
    metrics: { source_files: srcFiles.length, test_files: testFiles.length, loc, npm_stub_test: npmStubTest, ...git },
    packages, routed_modes: { overlay: 'govern-and-harden', primary: q[0], secondary: q[1] ?? null, deferred: q.slice(2) },
  };
  return { schema_version: 1, confidence, provenance: 'Static-Lint', untrusted_fields: ['file', 'message', 'name', 'path'], root: toPosix(absRoot), mode, tools_available: tools, repo_state, findings, summary };
}
function formatMd(res) {
  const out = [`## CI Audit Report (\`${res.confidence}\`, \`${res.provenance}\`)`], s = res.summary, rs = res.repo_state;
  if (rs) out.push(`- Axes: **${Object.values(rs.axes).join(' · ')}** | Flags: ${escapeMd(rs.flags.join(', ') || 'none')} | Primary: \`${rs.routed_modes.primary}\`, Secondary: \`${rs.routed_modes.secondary ?? 'none'}\``);
  out.push(`- Findings: **${s.total}** (critical=${s.critical}, high=${s.high}, medium=${s.medium}, low=${s.low})`);
  for (const f of res.findings) out.push(`  - [${f.severity.toUpperCase()}] \`${escapeMd(f.id)}\` \`${escapeMd(f.file)}:${f.line}\` — ${escapeMd(f.message)}`);
  return `${out.join('\n')}\n`;
}
function main(argv = process.argv.slice(2)) {
  const fmtHint = getFormatHint(argv);
  const options = {
    root: { type: 'string', default: '.' }, mode: { type: 'string', default: 'all' },
    'fail-on-error': { type: 'boolean', default: false }, 'use-native': { type: 'boolean', default: false },
    format: { type: 'string', default: 'json' }, help: { type: 'boolean', short: 'h', default: false },
  };
  try {
    const { values: v } = parseArgs({ args: argv, strict: true, options });
    if (v.help) { process.stdout.write(`${USAGE}\n`); return; }
    if (!['inventory', 'audit', 'all'].includes(v.mode)) throw new Error(`Invalid --mode: ${v.mode}`);
    if (!['json', 'md'].includes(v.format)) throw new Error(`Invalid --format: ${v.format}`);
    const res = auditRepo(v.root, v.mode, { useNative: v['use-native'] });
    process.stdout.write(v.format === 'md' ? formatMd(res) : `${JSON.stringify(res, null, 2)}\n`);
    if (v['fail-on-error'] && (res.summary.critical > 0 || res.summary.high > 0)) process.exit(2);
  } catch (err) { emitCliError(err.message, fmtHint); process.exit(1); }
}
if (isMainModule(import.meta.url)) main();
