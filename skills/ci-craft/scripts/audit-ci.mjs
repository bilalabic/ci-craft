#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Offline read-only 4-axis CI/test repository inventory & workflow linter (zero deps).

import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { getCoreActionMinMajors, loadAdvisories, loadBaseline, loadCoreActions, loadRunnerImages, loadSunsets } from './lib/baseline.mjs';
import { emitCliError, escapeMd, getFormatHint, isMainModule, minOf, readBoundedText, sanitizeIdentifier, toPosix } from './lib/stats.mjs';

const USAGE = 'Usage: audit-ci.mjs [--root <dir>] [--mode inventory|audit|all] [--fail-on-error] [--use-native] [--online] [--format json|md|sarif] [-h]';
const EXEC_OPTS = { encoding: 'utf8', shell: false, timeout: 15_000, maxBuffer: 20 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
const MAX_BYTES = 2 * 1024 * 1024, MAX_DEPTH = 32, MAX_FILES = 50_000, MAX_PKG_JS = 500, MAX_ANCHORS = 200, MAX_ANCHOR_ROWS = 200, MAX_EXP_ROWS = 10_000, MAX_EXP_CHARS = 512 * 1024;
const ALL_TOOLS = ['actionlint', 'zizmor', 'poutine', 'ghalint', 'pinact', 'gh', 'glab', 'docker'], AI_AGENTS = ['anthropics/claude-code-action', 'google-github-actions/run-gemini-cli', 'openai/codex-action'];
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.next', 'vendor', 'coverage', '__pycache__', '.venv']), FIXTURE_DIR_RE = /(?:^|\/)(?:evals|tests?|spec|__tests__)\/fixtures\//i;
const LOCK_RE = /^(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|deno\.lock|Cargo\.lock|go\.sum|uv\.lock|poetry\.lock|Gemfile\.lock|packages\.lock\.json)$/;
const SRC_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|rs|go|java|kt|cs|fs|rb|php|c|cc|cpp|h|swift|ex|exs)$/i, JS_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx)$/i;
const MANIFEST_RE = /^(?:package\.json|deno\.jsonc?|Cargo\.toml|pyproject\.toml|setup\.py|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|Gemfile|composer\.json|BUILD(?:\.bazel)?|[^/]+\.(?:csproj|fsproj|vbproj|gemspec))$/i;
const TEST_RE = /(?:^|\/)(?:__tests__|tests?|spec|src\/test)\/|\.(?:test|spec)\.[a-z0-9]+$|(?:^|\/)(?:test_[^/]+\.py|[^/]+_test\.(?:py|go)|[^/]+Tests?\.(?:cs|java|kt)|[^/]+_spec\.rb)$/i;
const GEN_RE = /(?:^|\/)(?:docs|migrations)\/|\.(?:min\.js|pb\.go|generated\.[a-z0-9]+)$/i;
const TEST_CMD_RE = /\b(?:npm\s+test|pnpm\s+(?:-\w+\s+)*test|yarn\s+test|bun\s+test|deno\s+test|node\s+--test|vitest|jest|playwright|pytest|cargo\s+(?:test|nextest)|go\s+test|gotestsum|dotnet\s+test|mvn\s+test|gradle\w*\s+test|rspec|rails\s+test|minitest)\b/i;
const WS_MARKER_RE = /^(?:pnpm-workspace\.yaml|turbo\.json|nx\.json|go\.work|pants\.toml|MODULE\.bazel|WORKSPACE(?:\.bazel)?|settings\.gradle(?:\.kts)?|[^/]+\.slnx?)$/i;
const NON_CALL_RE = /^(?:push|pull_request(?:_target|_review|_review_comment)?|merge_group|workflow_dispatch|schedule|release|issues|issue_comment|discussion|discussion_comment|workflow_run|repository_dispatch|check_run|check_suite|create|delete|deployment(?:_status)?|fork|gollum|label|milestone|page_build|public|registry_package|status|watch|branch_protection_rule)$/i;
const UNTRUSTED_CTX_RE = /\b(?:github\.head_ref|github\.event\.(?:pull_request\.(?:title|body|head\.(?:ref|label|repo\.(?:full_name|default_branch)))|issue\.(?:title|body)|comment\.body|review\.body|review_comment\.body|discussion\.(?:title|body)|discussion_comment\.body|head_commit\.(?:message|author\.(?:name|email))|commits\.(?:\*|\d+|[a-z0-9_]+)\.(?:message|author\.(?:name|email))|pages\.(?:\*|\d+|[a-z0-9_]+)\.page_name|workflow_run\.(?:head_branch|display_title|head_commit\.(?:message|author\.(?:name|email)))|release\.(?:name|body|tag_name)|client_payload(?:\.[a-z0-9_*]+)*))\b/i;
const UNTRUSTED_INPUTS_RE = /\b(?:github\.event\.)?inputs\.[a-z0-9_-]+\b/i, BLOCK_SCALAR_RE = /^[|>](?:[-+]?\d*|\d*[-+]?)\s*$/, ANCHOR_RE = /^&([^\s,\[\]{}]+)(?:\s+([\s\S]*))?$/;
const UNTRUSTED_TRIGS = new Set(['pull_request_target', 'issue_comment', 'issues', 'discussion', 'discussion_comment', 'workflow_run', 'repository_dispatch', 'workflow_dispatch']);
const AI_UNTRUSTED_TRIGS = new Set(['issue_comment', 'issues', 'pull_request_target', 'discussion_comment', 'discussion']);
const AI_YOLO_RE = /(?:^|[\s'"=])(?:--yolo|--dangerously-skip-permissions)(?=$|[\s'"=,}\]])/i, AI_CLI_YOLO_RE = /\b(?:claude|gemini|codex)\b[^\r\n]*(?:--yolo|--dangerously-skip-permissions)(?=$|[\s'"=])/i;
const PUBLISH_CMD_RE = /\b(?:(?:npm|pnpm|bun)\s+publish|yarn\s+(?:npm\s+)?publish|twine\s+upload|(?:uv|poetry|flit|hatch|pdm)\s+publish|semantic-release|changeset\s+publish)\b/i;
const STATIC_TOK_KEY_RE = /^(?:NPM_TOKEN|NODE_AUTH_TOKEN|PYPI_API_TOKEN)$/, STATIC_TOK_RUN_RE = /\b(?:NPM_TOKEN|NODE_AUTH_TOKEN|PYPI_API_TOKEN)\s*=\s*["']?\$\{\{\s*secrets\./i;
const GH_ENV_WRITE_RE = /(?:>>|\|\s*tee\s+(?:-[a-z]*a[a-z]*\s+)*|Out-File\b[^\r\n]*)\s*["']?(?:\$\{?GITHUB_(?:ENV|PATH)\}?|\$env:GITHUB_(?:ENV|PATH))["']?/i;
const IMPORT_RE = /\bfrom\s+['"]([^'"\r\n]{1,200})['"]|\b(?:import|require)\s*\(\s*['"]([^'"\r\n]{1,200})['"]|^\s*import\s+['"]([^'"\r\n]{1,200})['"]/gm;
const CHECK_JOB_RE = /^(?:lint|format|fmt|typecheck|types|check|static|vet|clippy|style)/i, PATH_GATE_RE = /^(?:check|detect)[-_](?:changes|paths|files|matrix|skip)\b/i;
const FAST_JOB_RE = /^(?:lint|format|fmt|typecheck|types|check|unit|test|tests|static|vet|clippy|style)/i, DEPLOY_JOB_RE = /(?:^|[-_.:/\s])(?:deploy|release|publish|migrate)(?:$|[-_.:/\s])/i;
const GL_RO_JOB_RE = /(?:^|[-_.:/\s])(?:test|tests|spec|specs|lint|check|typecheck|types|verify)(?:$|[-_.:/\s])/i, GENERIC_NAMES = new Set(['test', 'tests', 'build', 'ci', 'lint', 'run', 'check', 'app', 'src']);
const GL_RESERVED = new Set(['stages', 'variables', 'default', 'workflow', 'include', 'image', 'services', 'before_script', 'after_script', 'cache', 'artifacts', 'spec']);
const NATIVE_SEV = new Map([['critical', 'critical'], ['high', 'high'], ['error', 'high'], ['medium', 'medium'], ['moderate', 'medium'], ['warning', 'medium'], ['low', 'low'], ['informational', 'low'], ['info', 'low'], ['note', 'low'], ['unknown', 'low']]);
const BASELINE = loadBaseline(), SUNSETS = loadSunsets(BASELINE);
const CORE_MAJORS = new Map(Object.entries(getCoreActionMinMajors(BASELINE)).map(([k, v]) => [k.toLowerCase(), v])), CORE_META = new Map(Object.entries(loadCoreActions(BASELINE)).map(([k, v]) => [k.toLowerCase(), v]));
const BANNED_USES = new Map([
  ['catchpoint/workflow-telemetry-action', ['GHA-DELETED-CATCHPOINT', 'high', 'Deleted action (HTTP 404).', `Use ${Object.hasOwn(SUNSETS, 'catchpoint') && SUNSETS.catchpoint?.replacement ? SUNSETS.catchpoint.replacement : 'step-security/workflow-telemetry-action@v2'}.`]],
  ['buildjet/cache', ['GHA-SUNSET-RUNNER', 'high', 'buildjet/cache shut down Mar 31, 2026.', 'Migrate to actions/cache@v6.']],
  ['actions/gh-actions-cache', ['GHA-ARCHIVED-ACTION', 'medium', 'Archived action.', 'Use native `gh cache list/delete`.']],
  ['earthly/earthly', ['GHA-INACTIVE-EARTHLY', 'medium', 'earthly/earthly shut down.', 'Use docker/bake-action@v7.']],
  ['earthly/actions-setup', ['GHA-INACTIVE-EARTHLY', 'medium', 'earthly shut down.', 'Use docker/bake-action@v7.']],
]);
const ACTION_ADVISORIES = new Map(), PKG_ADVISORIES = [], escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
for (const adv of loadAdvisories(BASELINE)) {
  if (adv.kind === 'action' && typeof adv.target === 'string') {
    const k = adv.target.toLowerCase(), list = ACTION_ADVISORIES.get(k) ?? [];
    list.push({ ...adv, _shas: new Set((Array.isArray(adv.compromised_shas) ? adv.compromised_shas : []).map((s) => String(s).toLowerCase())) });
    ACTION_ADVISORIES.set(k, list);
  } else if (adv.kind === 'package' && Array.isArray(adv.packages) && adv.packages.length) {
    const pkgs = adv.packages.map((p) => String(p).toLowerCase()).filter(Boolean);
    PKG_ADVISORIES.push({ ...adv, _pkgs: new Set(pkgs), _re: new RegExp(`(?:^|[^A-Za-z0-9_@/-])(${pkgs.slice().sort((a, b) => b.length - a.length).map(escRe).join('|')})(?=$|[^A-Za-z0-9_-])`, 'i') });
  }
}
const RUNNER_INFO = loadRunnerImages(BASELINE), RETIRED_IMG = new Map(['ubuntu-20.04', 'ubuntu-18.04', 'windows-2019', 'macos-12', 'macos-11'].map((r) => [r, {}])), DEPRECATED_IMG = new Map();
for (const [dst, src] of [[RETIRED_IMG, RUNNER_INFO.retired], [DEPRECATED_IMG, RUNNER_INFO.deprecated]])
  for (const [k, v] of Object.entries(src ?? {})) { dst.set(k.toLowerCase(), v); for (const vr of Array.isArray(v?.variants) ? v.variants : []) dst.set(String(vr).toLowerCase(), v); }
const readText = (p) => readBoundedText(p, MAX_BYTES, { silent: true, noSymlink: true }), readJson = (p) => { try { const t = readText(p); return t ? JSON.parse(t) : null; } catch { return null; } };
const indentOf = (s) => s.match(/^\s*/)[0].length, joinRows = (rows) => rows.map((r) => r.text).join('\n'), isRepo = (repo, base) => repo === base || repo.startsWith(`${base}/`);
const cleanVal = (s) => { const t = String(s ?? '').trim(); return t.length >= 2 && t[0] === '"' && t.at(-1) === '"' ? t.slice(1, -1) : (t.length >= 2 && t[0] === "'" && t.at(-1) === "'" ? t.slice(1, -1).replaceAll("''", "'") : t); };
const unescapeDq = (s) => String(s ?? '').replace(/(?<!\\)((?:\\\\)*)\\\r?\n[ \t]*/g, '$1');
const normExpr = (e) => unescapeDq(e).replace(/\[\s*['"]([A-Za-z0-9_]+)['"]\s*\]/g, '.$1').replace(/\[\s*(?:\*|\d+|[^\]]{1,40})\s*\]/g, '.*');
const isSrc = (f) => SRC_EXT.test(f) && !TEST_RE.test(f) && !GEN_RE.test(f) && !LOCK_RE.test(path.posix.basename(f));
const countLines = (t) => { if (!t) return 0; const l = t.split(/\r?\n/); return l.at(-1) === '' ? l.length - 1 : l.length; };
const mentionsTok = (t, k) => Boolean(t && k?.length >= 2 && new RegExp(`(?:^|\\./|[^A-Za-z0-9_./-])${escRe(k)}(?:$|[^A-Za-z0-9_-])`).test(t));
const hasUntrustedExpr = (t, ci = false) => [...unescapeDq(t).matchAll(/\$\{\{([\s\S]*?)\}\}/g)].some((m) => { const n = normExpr(m[1]); return UNTRUSTED_CTX_RE.test(n) || (ci && UNTRUSTED_INPUTS_RE.test(n)); });
const hasPrHead = (t) => /github\.event\.pull_request\.head\b/i.test(normExpr(t));
const parseSemver = (s) => { const m = String(s ?? '').trim().match(/^(?:release\/)?v?(\d{1,6})(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?(?:[-+].*)?$/i); return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null; };
const cmpSemver = (a, b) => (a[0] !== b[0] ? Math.sign(a[0] - b[0]) : a[1] !== b[1] ? Math.sign(a[1] - b[1]) : Math.sign(a[2] - b[2]));
const stripAnchor = (s) => { const m = String(s ?? '').trim().match(ANCHOR_RE); return m ? { name: m[1], rest: (m[2] ?? '').trim() } : null; }, stripAnchorVal = (s) => stripAnchor(s)?.rest ?? String(s ?? '').trim();
const stepQuote = (s, i, q, openRe) => (q === '"' ? (s[i] === '\\' ? [q, i + 1] : [s[i] === '"' ? '' : q, i]) : q === "'" ? (s[i] === "'" && s[i + 1] === "'" ? [q, i + 1] : [s[i] === "'" ? '' : q, i]) : ((s[i] === '"' || s[i] === "'") && (i === 0 || openRe.test(s[i - 1])) ? [s[i], i] : ['', i]));
function scanQuote(line, initQ = '') {
  for (let i = 0, q = initQ; i < line.length; i += 1) { const pq = q; [q, i] = stepQuote(line, i, q, /[\s:,\[{\-=]/); if (!pq && !q && line[i] === '#' && (i === 0 || /\s/.test(line[i - 1]))) return { endQ: '', stripped: line.slice(0, i) }; if (i + 1 >= line.length) return { endQ: q, stripped: line }; }
  return { endQ: initQ, stripped: line };
}
export const stripComment = (line) => scanQuote(line).stripped;
function splitTop(str, sep = ',', limit = Infinity, openRe = /[\s:,\[{\-(=]/) {
  const out = []; let q = '', depth = 0, start = 0;
  for (let i = 0; i < str.length; i += 1) {
    const pq = q; [q, i] = stepQuote(str, i, q, openRe); if (pq || q) continue;
    const ch = str[i];
    if (ch === '{' || ch === '[' || ch === '(') depth += 1; else if (ch === '}' || ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === sep && depth === 0 && out.length < limit) { out.push(str.slice(start, i).trim()); start = i + 1; }
  }
  const tail = str.slice(start).trim(); if (tail || out.length) out.push(tail); return out;
}
function flowBalance(str) {
  let q = '', d = 0;
  for (let i = 0; i < str.length; i += 1) { const pq = q; [q, i] = stepQuote(str, i, q, /[\s:,\[{\-(=]/); if (!pq && !q) d += str[i] === '{' || str[i] === '[' ? 1 : (str[i] === '}' || str[i] === ']' ? -1 : 0); }
  return d;
}
function joinFlow(startText, rows, from = 0) { let s = startText, i = from; if (!s && i < rows.length) s = rows[i++].text.trim(); for (; i < rows.length && flowBalance(s) > 0 && i - from < 2000; i += 1) s += `\n${rows[i].text.trim()}`; return s; }
function parseFlowMap(text) {
  const t = stripAnchorVal(text); if (!t.startsWith('{')) return null;
  const map = new Map();
  for (const part of splitTop(t.endsWith('}') ? t.slice(1, -1) : t.slice(1))) { const kv = splitTop(part, ':', 1, /^$/); if (kv.length === 2 && kv[0]) map.set(cleanVal(kv[0]), stripAnchorVal(kv[1])); }
  return map;
}
const splitFlowArr = (t) => { const s = stripAnchorVal(t); return s.startsWith('[') ? splitTop(s.endsWith(']') ? s.slice(1, -1) : s.slice(1)).filter(Boolean) : []; };
function splitMapKey(tr) {
  if (!tr || tr === '-' || tr.startsWith('- ') || tr[0] === '[' || tr[0] === '{' || tr[0] === '?') return null;
  if (tr[0] === "'" || tr[0] === '"') {
    let q = tr[0], i = 1; for (; i < tr.length && q; i += 1) [q, i] = stepQuote(tr, i, q, /^$/);
    const m = !q ? tr.slice(i).match(/^\s*:(?=\s|$)([\s\S]*)$/) : null; return m ? { key: cleanVal(tr.slice(0, i)), inline: m[1].trim() } : null;
  }
  for (let i = 0; i < tr.length; i += 1) {
    if (tr[i] === '#' && i > 0 && /\s/.test(tr[i - 1])) return null;
    if (tr[i] === ':' && (i + 1 === tr.length || /\s/.test(tr[i + 1]))) { const key = tr.slice(0, i).trim(); return key ? { key, inline: tr.slice(i + 1).trim() } : null; }
  }
  return null;
}
function splitYamlDocs(content) {
  const all = content.split(/\r?\n/), docs = []; let cur = null, startLine = 1;
  const flush = () => { if (cur?.some((l) => l.trim() && !l.trim().startsWith('#'))) docs.push({ startLine, lines: cur }); cur = null; };
  for (let i = 0; i < all.length; i += 1) {
    const l = all[i];
    if (/^---(?:\s|$)/.test(l)) { flush(); const r = l.slice(3).trim(); startLine = r && !r.startsWith('#') ? i + 1 : i + 2; cur = r && !r.startsWith('#') ? [r] : []; }
    else if (/^\.\.\.(?:\s|$)/.test(l)) flush();
    else if (cur !== null || !/^(?:%(?:YAML|TAG)\b|\s*(?:#.*)?$)/.test(l)) { if (cur === null) { startLine = i + 1; cur = []; } cur.push(l); }
  }
  flush(); return docs;
}
function parseDocRows(lines, startLine = 1) {
  const out = []; let blkInd = -1, inQ = '', qKeyInd = -1;
  for (let k = 0; k < lines.length; k += 1) {
    const raw = lines[k], line = startLine + k; if (!raw.trim()) continue;
    const ind = indentOf(raw);
    if (blkInd >= 0) { if (ind > blkInd) { out.push({ line, raw, text: raw, ind, inBlock: true, inQuote: false }); continue; } blkInd = -1; }
    if (inQ) { const sc = scanQuote(raw, inQ); out.push({ line, raw, text: sc.stripped, ind: Math.max(ind, qKeyInd + 1), inBlock: false, inQuote: true }); inQ = sc.endQ; continue; }
    const sc = scanQuote(raw); if (!sc.stripped.trim()) continue;
    const dm = sc.stripped.match(/^(\s*-\s+)(.*)$/), body = dm ? dm[2].trim() : sc.stripped.trim(), keyCol = dm ? dm[1].length : ind;
    const mk = splitMapKey(body), vp = stripAnchorVal(mk ? mk.inline : (dm ? body : ''));
    if (vp && BLOCK_SCALAR_RE.test(vp)) blkInd = mk ? keyCol : ind;
    else if (sc.endQ && (vp[0] === '"' || vp[0] === "'")) { inQ = sc.endQ; qKeyInd = mk ? keyCol : ind; }
    out.push({ line, raw, text: sc.stripped, ind, inBlock: false, inQuote: false });
  }
  return out;
}
const toRows = (c) => parseDocRows(c.split(/\r?\n/), 1);
function expandAnchors(rows) {
  const anchors = new Map(), out = []; let expChars = 0;
  const cap = (name, rest, idx, col, isSeq = false) => {
    if (anchors.size >= MAX_ANCHORS) return;
    if (!rest || BLOCK_SCALAR_RE.test(rest)) {
      const kids = [];
      for (let j = idx + 1; j < rows.length && kids.length < MAX_ANCHOR_ROWS; j += 1) { const x = rows[j]; if (rest ? (!x.inBlock || x.ind <= col) : (x.ind < col || (x.ind === col && (isSeq || !/^\s*-(?:\s|$)/.test(x.text))))) break; kids.push(x); }
      anchors.set(name, { kind: 'block', header: rest, baseInd: kids[0]?.ind ?? col + 2, rows: kids });
    } else anchors.set(name, { kind: 'scalar', val: rest[0] === '{' || rest[0] === '[' ? joinFlow(rest, rows, idx + 1) : rest });
  };
  const emitBlk = (a, base, ln) => { for (const kr of a.rows) { if (out.length >= MAX_EXP_ROWS || expChars >= MAX_EXP_CHARS) break; const ni = Math.max(0, kr.ind + base - a.baseInd), txt = `${' '.repeat(ni)}${kr.text.trimStart()}`; expChars += txt.length; out.push({ ...kr, line: ln, text: txt, ind: ni }); } };
  for (let i = 0; i < rows.length && out.length < MAX_EXP_ROWS; i += 1) {
    const r = rows[i]; if (r.inBlock || r.inQuote) { out.push(r); continue; }
    const dm = r.text.match(/^(\s*-\s+)(.*)$/), pre = dm ? dm[1] : ' '.repeat(r.ind), body = dm ? dm[2].trim() : r.text.trim();
    const mk = splitMapKey(body), col = mk ? (dm ? dm[1].length : r.ind) : r.ind, head = mk ? `${pre}${body.slice(0, body.length - mk.inline.length).trimEnd()}` : (dm ? pre : null), val = mk ? mk.inline : (dm ? body : null);
    if (head === null) { out.push(r); continue; }
    const an = stripAnchor(val);
    if (an) { cap(an.name, an.rest, i, col, Boolean(dm && !mk)); out.push({ ...r, text: an.rest ? `${head}${mk ? ' ' : ''}${an.rest}` : head.trimEnd() }); continue; }
    if (mk?.key === '<<' && expChars < MAX_EXP_CHARS) {
      out.push(r);
      for (const rf of val.startsWith('[') ? splitFlowArr(val) : [val]) {
        const am = rf.trim().match(/^\*([^\s,\[\]{}]+)$/), a = am ? anchors.get(am[1]) : null;
        if (a?.kind === 'block') emitBlk(a, col, r.line);
        else if (a?.kind === 'scalar' && a.val.startsWith('{')) for (const [fk, fv] of parseFlowMap(a.val) ?? []) { if (out.length >= MAX_EXP_ROWS || expChars >= MAX_EXP_CHARS) break; const txt = `${' '.repeat(col)}${fk}: ${fv}`; expChars += txt.length; out.push({ line: r.line, raw: txt, text: txt, ind: col, inBlock: false, inQuote: false }); }
      }
      continue;
    }
    const am = val.match(/^\*([^\s,\[\]{}]+)$/), a = am && expChars < MAX_EXP_CHARS ? anchors.get(am[1]) : null;
    if (a) { if (a.kind === 'scalar') { expChars += a.val.length; out.push({ ...r, text: `${head}${mk ? ' ' : ''}${a.val}` }); } else { out.push({ ...r, text: mk && a.header ? `${head} ${a.header}` : head.trimEnd() }); emitBlk(a, col + 2, r.line); } continue; }
    out.push(r);
  }
  return { rows: out, anchors };
}
function groupByIndent(rows) {
  if (!rows.length) return [];
  const base = rows[0].ind, out = [];
  for (const r of rows) { const mk = !r.inBlock && !r.inQuote && r.ind === base ? splitMapKey(r.text.trim()) : null; if (mk) out.push({ key: mk.key, inline: mk.inline, line: r.line, ind: r.ind, raw: r.raw, rows: [] }); else if (out.length) out.at(-1).rows.push(r); }
  return out;
}
function childSlice(rows, idx) { const out = [], base = rows[idx].ind; for (let i = idx + 1; i < rows.length && rows[i].ind > base; i += 1) out.push(rows[i]); return out; }
function readScalar(inline, kids = []) {
  const t = stripAnchorVal(inline);
  if (BLOCK_SCALAR_RE.test(t)) return t[0] === '>' ? kids.map((r) => r.text.trim()).filter(Boolean).join(' ') : kids.map((r) => r.text).join('\n');
  if (!t && kids.length) { const f = kids[0].text.trim(); return /^-(?:\s|$)/.test(f) || splitMapKey(f) ? '' : cleanVal(unescapeDq(kids.map((r) => r.text.trim()).join(f[0] === '"' || f[0] === "'" ? '\n' : ' '))); }
  if ((t[0] === '"' || t[0] === "'") && kids.length) return cleanVal(unescapeDq(`${t}\n${kids.map((r) => r.text).join('\n')}`));
  if (t && kids.length && t[0] !== '{' && t[0] !== '[' && kids.every((r) => !/^\s*-(?:\s|$)/.test(r.text) && !splitMapKey(r.text.trim()))) return cleanVal(unescapeDq(`${t} ${kids.map((r) => r.text.trim()).join(' ')}`));
  return cleanVal(unescapeDq(t));
}
function parseListProp(rows, idx) {
  const val = stripAnchorVal(splitMapKey(rows[idx].text.trim())?.inline ?? ''), kids = childSlice(rows, idx);
  if (val.startsWith('[')) return splitFlowArr(joinFlow(val, kids)).map(cleanVal).filter(Boolean);
  if (!val && kids[0]?.text.trim().startsWith('[')) return splitFlowArr(joinFlow('', kids)).map(cleanVal).filter(Boolean);
  return val ? [cleanVal(val)] : kids.map((x) => cleanVal(x.text.replace(/^\s*-\s*/, ''))).filter(Boolean);
}
const mkAdder = (findings, file) => { const sf = sanitizeIdentifier(toPosix(file), 160); return (id, severity, line, message, remediation) => findings.push({ id, severity, file: sf, line, message: sanitizeIdentifier(message, 240), remediation }); };

const probeTool = (name) => { try { if (process.platform === 'win32') return execFileSync('where', [name], { ...EXEC_OPTS, cwd: path.parse(process.cwd()).root }).trim().length > 0; execFileSync('which', [name], EXEC_OPTS); return true; } catch { return false; } };
export function detectTools(names = ALL_TOOLS) { const out = {}; for (const b of names) if (ALL_TOOLS.includes(b)) out[b] = probeTool(b); return out; }
function walkRepo(root) {
  const files = [], stack = [['', 0]];
  while (stack.length && files.length < MAX_FILES) {
    const [dir, d] = stack.pop(); let ents; try { ents = d <= MAX_DEPTH ? readdirSync(dir ? path.join(root, dir) : root, { withFileTypes: true }) : []; } catch { continue; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) { if (e.isSymbolicLink()) continue; const rel = dir ? `${dir}/${e.name}` : e.name; if (e.isDirectory() && !SKIP_DIRS.has(e.name) && d < MAX_DEPTH) stack.push([rel, d + 1]); else if (e.isFile()) { files.push(rel); if (files.length >= MAX_FILES) break; } }
  }
  return files;
}
function getGitInfo(root) {
  const git = (a) => execFileSync('git', a, { ...EXEC_OPTS, cwd: root }).trim(), none = { is_git: false, shallow: false, has_remote: false, repo_age_days: null };
  try {
    if (git(['rev-parse', '--is-inside-work-tree']) !== 'true') return none;
    const shallow = git(['rev-parse', '--is-shallow-repository']) === 'true', has_remote = git(['remote']).length > 0; let repo_age_days = null;
    if (!shallow) try { const ts = git(['rev-list', '--max-parents=0', '--format=%ct', 'HEAD']).split(/\r?\n/).filter((l) => /^\d+$/.test(l)).map(Number); if (ts.length) repo_age_days = Math.max(0, Math.floor((Date.now() / 1000 - minOf(ts)) / 86400)); } catch { /* ignore */ }
    return { is_git: true, shallow, has_remote, repo_age_days };
  } catch { return none; }
}
const isSafeDir = (rr, abs) => { try { const st = lstatSync(abs); if (st.isSymbolicLink() || !st.isDirectory()) return false; const rel = path.relative(rr, realpathSync(abs)); return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel); } catch { return false; } };
const globToRe = (p) => new RegExp(`^${toPosix(String(p ?? '')).trim().replace(/^\.\//, '').replace(/\/+$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '(?:.+/)?').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`);
function expandWs(root, realRoot, pat) {
  const clean = toPosix(String(pat ?? '')).trim().replace(/^\.\//, '').replace(/\/+$/, '');
  if (!clean || /^[!/]|^[A-Za-z]:/.test(clean) || path.isAbsolute(clean) || clean.split('/').includes('..')) return [];
  if (!clean.includes('*')) return isSafeDir(realRoot, path.resolve(root, clean)) ? [clean] : [];
  const segs = clean.split('/'), deep = clean.endsWith('/**') && !segs.slice(0, -1).some((s) => s.includes('*')), found = [], stack = deep ? [[clean.slice(0, -3), path.resolve(root, clean.slice(0, -3)), 0]] : [['', root, 0]];
  if (deep && !isSafeDir(realRoot, stack[0][1])) return [];
  for (let vis = 0; stack.length && vis < 500; vis += 1) {
    const [rel, abs, si] = stack.pop();
    if (!deep && si >= segs.length) { if (rel && isSafeDir(realRoot, abs)) found.push(rel); continue; }
    if (!deep && !segs[si].includes('*')) { const ca = path.join(abs, segs[si]); if (isSafeDir(realRoot, ca)) stack.push([rel ? `${rel}/${segs[si]}` : segs[si], ca, si + 1]); continue; }
    let ents; try { ents = readdirSync(abs, { withFileTypes: true }); } catch { continue; }
    if (deep && si > 0 && ents.some((e) => e.isFile() && MANIFEST_RE.test(e.name))) found.push(rel);
    if (deep && si >= 6) continue;
    const sre = deep ? null : new RegExp(`^${escRe(segs[si]).replaceAll('\\*', '[^/]*')}$`);
    for (const e of ents) if (e.isDirectory() && !e.isSymbolicLink() && !SKIP_DIRS.has(e.name) && (!sre || sre.test(e.name))) { const ca = path.join(abs, e.name); if (isSafeDir(realRoot, ca)) stack.push([rel ? `${rel}/${e.name}` : e.name, ca, si + 1]); }
  }
  return found.sort();
}
const tomlArr = (t, k) => { const m = t.match(new RegExp(`(?:^|[,{\\n])\\s*${escRe(k)}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm')); return m ? [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1].trim()).filter(Boolean) : []; };
function tomlWs(text, dotted) {
  if (!text) return { inc: [], exc: [] };
  const s = text.split(/\r?\n/).map(stripComment).join('\n'), p = dotted.split('.').map(escRe).join('\\s*\\.\\s*'), hRe = new RegExp(`^\\[\\s*${p}\\s*\\]$`), body = [], inc = [], exc = []; let on = false;
  for (const l of s.split('\n')) { const t = l.trim(); if (/^\[[^\]]+\]$/.test(t)) { if (on) break; on = hRe.test(t); continue; } if (on) body.push(l); }
  if (body.length) { const b = body.join('\n'); inc.push(...tomlArr(b, 'members')); exc.push(...tomlArr(b, 'exclude')); }
  const inl = s.match(new RegExp(`^\\s*${p}\\s*=\\s*\\{([\\s\\S]*?)\\}`, 'm')); if (inl) { inc.push(...tomlArr(inl[1], 'members')); exc.push(...tomlArr(inl[1], 'exclude')); }
  for (const [k, dst] of [['members', inc], ['exclude', exc]]) { const dm = s.match(new RegExp(`^\\s*${p}\\s*\\.\\s*${k}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm')); if (dm) dst.push(...[...dm[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1].trim()).filter(Boolean)); }
  return { inc, exc };
}
function collectWsPatterns(root, files) {
  const inc = [], exc = [], push = (raw) => { const s = String(raw ?? '').trim(); if (s) (s.startsWith('!') ? exc : inc).push(s.startsWith('!') ? s.slice(1).trim() : s); };
  const rp = readJson(path.join(root, 'package.json')), ws = Array.isArray(rp?.workspaces) ? rp.workspaces : rp?.workspaces?.packages;
  if (Array.isArray(ws)) ws.forEach(push);
  const pBlk = groupByIndent(toRows(readText(path.join(root, 'pnpm-workspace.yaml')))).find((b) => b.ind === 0 && b.key === 'packages');
  if (pBlk) { if (pBlk.inline.startsWith('[')) splitFlowArr(joinFlow(pBlk.inline, pBlk.rows)).map(cleanVal).forEach(push); for (const r of pBlk.rows) { const m = r.text.match(/^\s*-\s+(.+)$/); if (m) push(cleanVal(m[1])); } }
  for (const tw of [tomlWs(readText(path.join(root, 'Cargo.toml')), 'workspace'), tomlWs(readText(path.join(root, 'pyproject.toml')), 'tool.uv.workspace')]) { tw.inc.forEach(push); exc.push(...tw.exc); }
  let inUse = false;
  for (const raw of readText(path.join(root, 'go.work')).split(/\r?\n/)) { const l = raw.replace(/\/\/.*$/, '').trim(); if (/^use\s*\($/.test(l)) { inUse = true; continue; } if (inUse && l === ')') { inUse = false; continue; } const cl = cleanVal((inUse ? l : l.match(/^use\s+(.+)$/)?.[1]) ?? '').replace(/^\.\//, ''); if (cl && /^[A-Za-z0-9._/-]+$/.test(cl)) inc.push(cl); }
  for (const sln of files.filter((f) => /\.slnx?$/i.test(f) && !FIXTURE_DIR_RE.test(f))) { const sd = path.posix.dirname(sln), re = sln.toLowerCase().endsWith('.slnx') ? /<Project\b[^>]*\bPath\s*=\s*["']([^"']+\.(?:cs|fs|vb)proj)["']/gi : /Project\([^)]+\)\s*=\s*"[^"]+"\s*,\s*"([^"]+\.(?:cs|fs|vb)proj)"/gi; for (const m of readText(path.join(root, sln)).matchAll(re)) { const d = path.posix.dirname(path.posix.normalize(sd === '.' ? toPosix(m[1]) : path.posix.join(sd, toPosix(m[1])))); if (d && d !== '.' && !d.startsWith('..')) inc.push(d); } }
  for (const gf of ['settings.gradle', 'settings.gradle.kts']) for (const m of readText(path.join(root, gf)).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\r\n]*/g, '').matchAll(/\binclude\s*\(([\s\S]*?)\)|\binclude\s+([^(\r\n]+)/g)) for (const q of (m[1] ?? m[2] ?? '').matchAll(/['"]:?([A-Za-z0-9._:-]+)['"]/g)) inc.push(q[1].replaceAll(':', '/'));
  for (const mm of readText(path.join(root, 'pom.xml')).replace(/<!--[\s\S]*?-->/g, '').matchAll(/<modules\b[^>]*>([\s\S]*?)<\/modules>/gi)) for (const m of mm[1].matchAll(/<module\b[^>]*>\s*([^<\s][^<]*?)\s*<\/module>/gi)) inc.push(toPosix(m[1].trim()));
  for (const df of ['deno.json', 'deno.jsonc']) { const raw = readText(path.join(root, df)); if (!raw) continue; try { const dj = JSON.parse(df.endsWith('c') ? raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\r\n]*/g, '$1') : raw), dw = Array.isArray(dj?.workspace) ? dj.workspace : dj?.workspace?.members; if (Array.isArray(dw)) dw.forEach(push); break; } catch { /* ignore */ } }
  return { includes: inc.filter(Boolean), excludes: exc.filter(Boolean) };
}
const ecoOf = (pj, pf) => (pj ? 'node' : pf.some((f) => /\/deno\.jsonc?$/i.test(f)) ? 'deno' : pf.some((f) => f.endsWith('/Cargo.toml')) ? 'rust' : pf.some((f) => f.endsWith('/go.mod')) ? 'go'
  : pf.some((f) => /\/(?:pyproject\.toml|setup\.py)$/.test(f)) ? 'python' : pf.some((f) => /\.(?:cs|fs|vb)proj$/i.test(f)) ? 'dotnet'
  : pf.some((f) => /\/(?:pom\.xml|build\.gradle(?:\.kts)?)$/i.test(f)) ? 'java' : pf.some((f) => f.endsWith('/Gemfile') || f.endsWith('.gemspec')) ? 'ruby' : pf.some((f) => f.endsWith('/composer.json')) ? 'php' : 'unknown');

function detectPackages(root, files, ciTxt) {
  let realRoot; try { realRoot = realpathSync(root); } catch { realRoot = path.resolve(root); }
  const dirs = new Set(), { includes, excludes } = collectWsPatterns(root, files);
  for (const p of includes) for (const d of expandWs(root, realRoot, p)) dirs.add(d);
  const bp = files.some((f) => /^(?:MODULE\.bazel|WORKSPACE(?:\.bazel)?|pants\.toml)$/.test(f));
  for (const b of bp ? ['packages', 'services', 'apps', 'libs', 'crates', 'modules'] : ['packages', 'services', 'apps'])
    for (const d of expandWs(root, realRoot, `${b}/*`)) if (files.some((f) => f.startsWith(`${d}/`) && (MANIFEST_RE.test(path.posix.basename(f)) || SRC_EXT.test(f)))) dirs.add(d);
  if (excludes.length) {
    const exS = new Set(excludes.flatMap((e) => expandWs(root, realRoot, e))), exR = excludes.map(globToRe);
    for (const d of [...dirs]) if (exS.has(d) || exR.some((re) => re.test(d))) dirs.delete(d);
  }
  const hasWorkspaceMarker = includes.length > 0 || files.some((f) => WS_MARKER_RE.test(f)), pkgPaths = [...dirs].sort();
  if (!pkgPaths.length) return { packages: [], hasWorkspaceMarker };
  const expCi = pkgPaths.some((p) => mentionsTok(ciTxt, p)), rootTest = TEST_CMD_RE.test(ciTxt), byName = new Map();
  const pkgs = pkgPaths.map((p) => {
    const pj = readJson(path.join(root, p, 'package.json')), pf = files.filter((f) => f.startsWith(`${p}/`));
    const src = pf.filter(isSrc).length, tst = pf.filter((f) => TEST_RE.test(f) && SRC_EXT.test(f)).length, pn = typeof pj?.name === 'string' && pj.name ? pj.name : '';
    if (pn) byName.set(pn, p);
    const nmHit = Boolean(pn && !GENERIC_NAMES.has(pn.toLowerCase()) && mentionsTok(ciTxt, pn));
    return {
      name: sanitizeIdentifier(pn || path.posix.basename(p), 80), path: sanitizeIdentifier(p, 160), _rp: p, ecosystem: ecoOf(pj, pf),
      source_files: src, test_files: tst, has_tests: tst > 0, tests: tst === 0 ? 'T0' : (src > 0 && tst * 10 < src ? 'T1' : 'T2'),
      in_ci: Boolean(ciTxt && (mentionsTok(ciTxt, p) || nmHit || (!expCi && rootTest))), depends_on: [], depended_by: [],
    };
  });
  const rev = new Map(pkgs.map((p) => [p._rp, new Set()]));
  for (const pkg of pkgs) {
    const rp = pkg._rp, deps = new Set(), pj = readJson(path.join(root, rp, 'package.json'));
    for (const s of ['dependencies', 'devDependencies', 'peerDependencies']) for (const d of Object.keys(pj?.[s] ?? {})) { const t = byName.get(d); if (t && t !== rp) deps.add(t); }
    for (const rel of files.filter((f) => f.startsWith(`${rp}/`) && JS_EXT.test(f)).slice(0, MAX_PKG_JS)) for (const m of readText(path.join(root, rel)).matchAll(IMPORT_RE)) {
      const sp = m[1] ?? m[2] ?? m[3]; if (!sp) continue;
      if (sp.startsWith('.')) { const res = path.posix.normalize(path.posix.join(path.posix.dirname(rel), sp)), h = pkgPaths.find((d) => d !== rp && (res === d || res.startsWith(`${d}/`))); if (h) deps.add(h); }
      else for (const [dn, t] of byName) if (t !== rp && (sp === dn || sp.startsWith(`${dn}/`))) deps.add(t);
    }
    pkg.depends_on = [...deps].sort().map((d) => sanitizeIdentifier(d, 160)); for (const t of deps) rev.get(t).add(rp);
  }
  for (const pkg of pkgs) { const seen = new Set(), q = [...rev.get(pkg._rp)]; while (q.length) { const c = q.pop(); if (!seen.has(c) && c !== pkg._rp) { seen.add(c); q.push(...(rev.get(c) ?? [])); } } pkg.depended_by = [...seen].sort().map((d) => sanitizeIdentifier(d, 160)); delete pkg._rp; }
  return { packages: pkgs, hasWorkspaceMarker };
}

function parseGhaSteps(jobRows, stIdx, pInd, flowStr, jobLine, anchors = new Map()) {
  const fromFlow = (s, ln) => splitFlowArr(s).map((it) => {
    const tr = it.trim(), am = tr.match(/^\*([^\s,\[\]{}]+)$/), a = am ? anchors.get(am[1]) : null;
    return a ? (a.kind === 'scalar' ? { flow: parseFlowMap(a.val), line: ln, rows: [] } : { flow: null, line: ln, rows: a.rows.map((r) => ({ ...r, line: ln })) }) : { flow: parseFlowMap(tr), line: ln, rows: [] };
  }).filter((x) => x.flow || x.rows.length);
  if (flowStr) return fromFlow(flowStr, jobLine);
  const stIn = stripAnchorVal(jobRows[stIdx].text.replace(/^\s*steps\s*:\s*/, '')), nx = jobRows[stIdx + 1];
  if (stIn.startsWith('[')) return fromFlow(joinFlow(stIn, jobRows, stIdx + 1), jobRows[stIdx].line);
  if (!stIn && nx && nx.ind > pInd && nx.text.trim().startsWith('[')) return fromFlow(joinFlow('', jobRows, stIdx + 1), nx.line);
  const steps = [];
  for (let i = stIdx + 1, dInd = null; i < jobRows.length && jobRows[i].ind >= pInd; i += 1) {
    const r = jobRows[i], ctrl = !r.inBlock && !r.inQuote;
    if (ctrl && r.ind === pInd && !/^\s*-(?:\s|$)/.test(r.text)) break;
    if (ctrl && /^\s*-(?:\s|$)/.test(r.text) && (dInd === null || r.ind <= dInd)) {
      dInd = r.ind; const m = r.text.match(/^(\s*-\s*)(.*)$/), rest = m[2].trim();
      steps.push(!rest ? { flow: null, line: r.line, rows: [] } : rest.startsWith('{') ? { flow: parseFlowMap(rest), raw: rest, line: r.line, rows: [] }
        : { flow: null, line: r.line, rows: [{ line: r.line, raw: r.raw, text: ' '.repeat(m[1].length) + m[2], ind: m[1].length, inBlock: false, inQuote: false, first: true }] });
    } else if (steps.length) {
      const cur = steps.at(-1);
      if (cur.raw && flowBalance(cur.raw) > 0) { cur.raw += `\n${r.text.trim()}`; cur.flow = parseFlowMap(cur.raw); } else cur.rows.push(r);
    }
  }
  return steps;
}
function getWith(wIn, wRows, key) {
  const lk = key.toLowerCase(), fm = wIn?.startsWith('{') ? parseFlowMap(wIn) : null;
  if (fm) for (const [fk, fv] of fm) if (fk.toLowerCase() === lk) return { present: true, inline: fv, lines: [], rows: [], val: cleanVal(unescapeDq(fv)), line: 0 };
  if (!wRows.length) return { present: false, inline: '', lines: [], rows: [], val: '', line: 0 };
  const wi = minOf(wRows.map((r) => r.ind)), i = wRows.findIndex((r) => !r.inBlock && !r.inQuote && r.ind === wi && splitMapKey(r.text.trim())?.key.toLowerCase() === lk);
  if (i === -1) return { present: false, inline: '', lines: [], rows: [], val: '', line: 0 };
  const inl = splitMapKey(wRows[i].text.trim()).inline, kids = childSlice(wRows, i);
  return { present: true, inline: inl, lines: kids.map((r) => r.text.trim()), rows: kids, val: readScalar(inl, kids), line: wRows[i].line };
}
function scanEnvMap(envIn, envRows, ci) {
  const untrusted = new Set(); let staticTok = false;
  const chk = (k, v) => { if (hasUntrustedExpr(v, ci)) untrusted.add(k); if (STATIC_TOK_KEY_RE.test(k) && /\$\{\{\s*secrets\./i.test(v)) staticTok = true; };
  for (const [k, v] of (envIn?.startsWith('{') ? parseFlowMap(envIn) : null) ?? []) chk(k, v);
  for (const b of groupByIndent(envRows)) chk(b.key, readScalar(b.inline, b.rows));
  return { untrusted, staticTok };
}
const pinVerOf = (raw, ref) => { const p = raw.toLowerCase().indexOf(`@${ref.toLowerCase()}`), m = p === -1 ? null : raw.slice(p + ref.length + 1).match(/#\s*(?:tag=|[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+@)?(?:v(\d+(?:\.\d+)*)|(\d+\.\d+(?:\.\d+)*))\b/i); return m ? (m[1] ?? m[2]) : null; };
function checkActionAdvisories(repo, ref, isSha, pinVer, uLine, add) {
  const list = ACTION_ADVISORIES.get(repo); if (!list) return false;
  let hit = false; const rSv = !isSha ? parseSemver(ref) : (pinVer ? parseSemver(pinVer) : null);
  for (const adv of list) {
    const shaHit = isSha && adv._shas.has(ref.toLowerCase()), lt = adv.affected_lt ? parseSemver(adv.affected_lt) : null, gte = adv.affected_gte ? parseSemver(adv.affected_gte) : null;
    const verHit = rSv && lt ? cmpSemver(rSv, lt) < 0 && (!gte || cmpSemver(rSv, gte) >= 0) : (!isSha && Boolean(ref) && !rSv && adv.id === 'CVE-2025-30066');
    if (!shaHit && !verHit) continue;
    const tj = adv.id === 'CVE-2025-30066';
    add(tj ? 'GHA-CVE-TJ-ACTIONS' : 'GHA-CVE-KNOWN-ACTIONS', tj ? 'critical' : (NATIVE_SEV.get(String(adv.severity ?? '').toLowerCase()) ?? 'high'), uLine, `${repo}@${ref}${isSha && pinVer ? ` (# v${pinVer})` : ''} affected by ${adv.id} (${adv.affected ?? adv.ghsa}).`, adv.replacement || (adv.fixed ? `Upgrade & SHA-pin >= ${adv.fixed}.` : 'Upgrade & SHA-pin.'));
    hit = true;
  }
  return hit;
}

function lintGhaStep(step, c) {
  const { file, jobKey, hasPr, hasPrTarget, hasIssueComment, hasAiUntrusted, hasIssueTrig, hasWfRun, hasLowTrust, checkInputs,
    hasMatrix, hasWritePerm, hasIdTokenWrite, jobAuthGuard, jobSafeWfRun, permBlk, jPermPresent, hasPrPerm, jobEnvUntrusted, jobStaticTok, seenLowCache, add, onCache } = c;
  let runs = [], runLine = step.line, uSpec = '', uLine = step.line, uRaw = '', wIn = '', wRows = [], stepIf = '', eIn = '', eRows = [];
  if (step.flow) {
    if (step.flow.has('run')) runs = [{ line: step.line, text: unescapeDq(step.flow.get('run')) }];
    if (step.flow.has('uses')) uSpec = cleanVal(unescapeDq(step.flow.get('uses'))).trim();
    wIn = step.flow.get('with') ?? ''; stepIf = step.flow.get('if') ?? ''; eIn = step.flow.get('env') ?? '';
  } else if (step.rows.length) {
    const kInd = minOf(step.rows.filter((r) => !r.inBlock && !r.inQuote).map((r) => r.ind), step.rows[0].ind);
    const findK = (nm) => step.rows.findIndex((r, i) => !r.inBlock && !r.inQuote && (r.ind === kInd || (i === 0 && r.first)) && splitMapKey(r.text.trim())?.key === nm);
    const ii = findK('if'), ei = findK('env'), ri = findK('run'), ui = findK('uses');
    if (ii !== -1) stepIf = readScalar(splitMapKey(step.rows[ii].text.trim()).inline, childSlice(step.rows, ii));
    if (ei !== -1) { const re = splitMapKey(step.rows[ei].text.trim()).inline; eRows = childSlice(step.rows, ei); eIn = re.startsWith('{') ? joinFlow(re, eRows) : re; }
    if (ri !== -1) { runLine = step.rows[ri].line; runs = [{ line: runLine, text: splitMapKey(step.rows[ri].text.trim()).inline }, ...childSlice(step.rows, ri).map((x) => ({ line: x.line, text: x.text }))]; }
    if (ui !== -1) {
      const ur = step.rows[ui], uk = childSlice(step.rows, ui), wi = findK('with');
      uSpec = readScalar(splitMapKey(ur.text.trim()).inline, uk).trim(); uLine = ur.line; uRaw = [ur.raw ?? ur.text, ...uk.map((x) => x.raw ?? x.text)].join('\n');
      if (wi !== -1) { const rw = splitMapKey(step.rows[wi].text.trim()).inline; wRows = childSlice(step.rows, wi); wIn = rw.startsWith('{') ? joinFlow(rw, wRows) : (!rw && wRows[0]?.text.trim().startsWith('{') ? joinFlow('', wRows) : rw); }
    }
  }
  const sEnv = scanEnvMap(eIn, eRows, checkInputs), allUntrEnv = new Set([...jobEnvUntrusted, ...sEnv.untrusted]);
  const hasAuthGuard = jobAuthGuard || /\bauthor_association\b/i.test(stepIf), hasSafeWfRun = jobSafeWfRun || /\bhead_repository\b|workflow_run\.event\s*(?:==\s*['"]push['"]|!=\s*['"]pull_request['"])/i.test(stepIf);
  if (runs.length) {
    let hit = false, envHit = false;
    for (const rc of runs) {
      if (hasUntrustedExpr(rc.text, checkInputs)) { add('GHA-EXPR-INJECTION', 'critical', rc.line, 'Untrusted expression in run:.', 'Use `env:` + `"$VAR"`.'); hit = true; }
      if (hasPrTarget && /git\s+(?:checkout|fetch)/i.test(rc.text) && hasPrHead(rc.text)) add('GHA-PULL-REQUEST-TARGET', 'critical', rc.line, 'pull_request_target checks out PR head.', 'Use `pull_request`.');
      if (hasIssueComment && !hasAuthGuard && /\b(?:gh\s+pr\s+checkout|git\s+(?:fetch|checkout)[^\r\n]*\bpull\/)/i.test(rc.text)) add('GHA-ISSUE-COMMENT-UNSAFE', 'high', rc.line, 'issue_comment checks out PR code without author_association guard.', 'Gate with `author_association`.');
      if (GH_ENV_WRITE_RE.test(rc.text) && (hasUntrustedExpr(rc.text, checkInputs) || (!/<</.test(rc.text) && [...allUntrEnv].some((v) => new RegExp(`(?:\\$\\{?${escRe(v)}\\}?|\\$env:${escRe(v)})\\b`).test(rc.text))))) { add('GHA-GITHUB-ENV-INJECTION', 'high', rc.line, 'Untrusted value written to GITHUB_ENV/GITHUB_PATH.', 'Validate input and use random heredoc delimiter.'); envHit = true; }
      if (hasLowTrust && /\bACTIONS_CACHE_MODE\s*=\s*['"]?write['"]?(?=$|[\s;'"&|])/i.test(rc.text) && !seenLowCache.has(rc.line)) { seenLowCache.add(rc.line); add('GHA-LOW-TRUST-CACHE-WRITE', 'high', rc.line, 'Cache write enabled on low-trust trigger.', 'Keep default `read` cache mode.'); }
      if (AI_CLI_YOLO_RE.test(rc.text)) add('GHA-AI-AGENT-UNSAFE', 'high', rc.line, 'AI coding CLI passes permission-bypass flag.', 'Remove `--yolo` / `--dangerously-skip-permissions`.');
    }
    const jr = unescapeDq(runs.map((x) => x.text).join('\n'));
    if (!hit && hasUntrustedExpr(jr, checkInputs)) add('GHA-EXPR-INJECTION', 'critical', runLine, 'Untrusted expression in run:.', 'Use `env:` + `"$VAR"`.');
    if (!envHit && GH_ENV_WRITE_RE.test(jr) && hasUntrustedExpr(jr, checkInputs)) add('GHA-GITHUB-ENV-INJECTION', 'high', runLine, 'Untrusted value written to GITHUB_ENV/GITHUB_PATH.', 'Validate input and use random heredoc delimiter.');
    for (const pa of PKG_ADVISORIES) if (pa._re.test(jr)) add(pa.id === 'CVE-2025-36852' ? 'GHA-CVE-NX-CACHE' : 'GHA-CVE-KNOWN-ACTIONS', NATIVE_SEV.get(pa.severity) ?? 'critical', runLine, `Deprecated/vulnerable package (${pa.id}).`, pa.replacement ?? 'Migrate to supported remote cache.');
    if (!hasIdTokenWrite && PUBLISH_CMD_RE.test(jr) && (jobStaticTok || sEnv.staticTok || STATIC_TOK_RUN_RE.test(jr))) add('GHA-STATIC-PUBLISH-TOKEN', 'medium', runLine, 'Static publish token without OIDC `id-token: write` (npm classic tokens revoked 2025-12-09).', 'Use OIDC Trusted Publishing (`id-token: write`).');
  }
  if (!uSpec || uSpec.startsWith('./')) return;
  if (uSpec.toLowerCase().startsWith('docker://')) { if (!/@sha256:/i.test(uSpec)) add('GHA-UNPINNED-ACTION', 'medium', uLine, `Docker action ${uSpec} lacks @sha256.`, 'Pin `@sha256:<digest>`.'); return; }
  const at = uSpec.lastIndexOf('@'), repo = (at > 0 ? uSpec.slice(0, at) : uSpec).toLowerCase(), ref = at > 0 ? uSpec.slice(at + 1) : '';
  const isSha = /^[0-9a-f]{40}$/i.test(ref), pinVer = isSha ? pinVerOf(uRaw, ref) : null, pm = pinVer ? Number(pinVer.split('.')[0]) : null, wp = (k) => getWith(wIn, wRows, k);
  const advHit = checkActionAdvisories(repo, ref, isSha, pinVer, uLine, add), banned = BANNED_USES.get(repo);
  if (!advHit && banned) add(banned[0], banned[1], uLine, banned[2], banned[3]);
  else if (repo === 'astral-sh/setup-uv' && /^v(?:[89]|[1-9]\d+)(?:\.\d+)?$/i.test(ref)) add('GHA-SETUP-UV-FLOATING', 'high', uLine, `Floating astral-sh/setup-uv@${ref} fails on >=v8.`, 'Pin patch or SHA.');
  const core = CORE_MAJORS.get(repo) ?? (isRepo(repo, 'gradle/actions') ? CORE_MAJORS.get('gradle/actions') : null), tm = ref.match(/^v(\d+)(?:\.\d+)*$/i);
  if (core && tm && Number(tm[1]) < core[0]) add('GHA-OUTDATED-CORE-ACTION', Number(tm[1]) <= core[1] ? 'high' : 'medium', uLine, `Outdated ${repo}@${ref} (baseline: @v${core[0]}).`, `Upgrade to @v${core[0]} (${CORE_META.get(repo)?.latest ?? `v${core[0]}`}).`);
  else if (core && pm !== null && pm < core[0]) add('GHA-OUTDATED-CORE-ACTION', pm <= core[1] ? 'high' : 'medium', uLine, `Outdated ${repo}@v${pm} via pin comment (baseline: @v${core[0]}).`, `Upgrade to @v${core[0]} (${CORE_META.get(repo)?.latest ?? `v${core[0]}`}).`);
  if (ref && !isSha) add('GHA-UNPINNED-ACTION', 'medium', uLine, `Action ${uSpec} is not pinned to a 40-char SHA.`, 'Pin via `pinact run`.');
  if (isRepo(repo, 'actions/setup-go') && !/^false$/i.test(wp('cache').val)) onCache?.();
  if (hasLowTrust && /^write$/i.test(wp('cache-mode').val)) { const cl = wp('cache-mode').line || uLine; if (!seenLowCache.has(cl)) { seenLowCache.add(cl); add('GHA-LOW-TRUST-CACHE-WRITE', 'high', cl, 'cache-mode: write enabled on low-trust trigger.', 'Keep default `read` cache mode.'); } }
  if (isRepo(repo, 'actions/checkout')) {
    const rv = wp('ref').val;
    if (hasPrTarget && (hasPrHead(rv) || /^true$/i.test(wp('allow-unsafe-pr-checkout').val))) add('GHA-PULL-REQUEST-TARGET', 'critical', uLine, 'pull_request_target checks out untrusted PR head.', 'Use `pull_request`.');
    if (hasIssueComment && !hasAuthGuard && /(?:refs\/)?pull\/|head_ref|head\.(?:sha|ref)|(?:steps|needs)\.[^\s}]+\.outputs\./i.test(normExpr(rv))) add('GHA-ISSUE-COMMENT-UNSAFE', 'high', uLine, 'issue_comment checks out PR head without author_association guard.', 'Gate with `author_association`.');
    if (/^0$/.test(wp('fetch-depth').val) && !/^(?:blob:none|tree:0)$/i.test(wp('filter').val)) add('GHA-FULL-CLONE', 'medium', uLine, 'Full clone (`fetch-depth: 0`) without `filter: blob:none`.', 'Add `filter: blob:none`.');
    if (!/^false$/i.test(wp('persist-credentials').val)) add('GHA-CHECKOUT-PERSIST-CREDS', 'low', uLine, 'actions/checkout lacks `persist-credentials: false`.', 'Set `persist-credentials: false`.');
  }
  if (isRepo(repo, 'actions/github-script')) { const sp = wp('script'); if (sp.present && hasUntrustedExpr(sp.val, checkInputs)) add('GHA-EXPR-INJECTION', 'critical', sp.line || uLine, 'Untrusted expression in actions/github-script `with.script`.', 'Pass via `env:` and read from the environment.'); }
  if (isRepo(repo, 'actions/cache')) {
    const pp = wp('path'), kp = wp('key'), ents = pp.lines.map((l) => l.replace(/^-\s+/, ''));
    if (pp.inline && !BLOCK_SCALAR_RE.test(pp.inline)) ents.push(...(pp.inline.startsWith('[') ? splitFlowArr(pp.inline) : [pp.inline]));
    if (ents.map((e) => cleanVal(e).trim()).some((e) => e && !e.startsWith('!') && /(?:^|[/'"`\s])node_modules(?:\b|\/|$)/i.test(e)) || /\$\{\{[^}]*github\.(?:sha|run_id)\b/i.test(`${kp.inline}\n${kp.lines.join('\n')}`)) add('GHA-CACHE-THRASH', 'high', uLine, 'Caching node_modules directly or keying on github.sha/run_id.', 'Cache PM store on lockfile.');
  }
  if (isRepo(repo, 'actions/upload-artifact') && /^false$/i.test(wp('archive').val)) { const pp = wp('path'); if (wp('name').present || (hasMatrix && !/\$\{\{[^}]*matrix\./i.test(`${pp.inline}\n${pp.lines.join('\n')}`))) add('GHA-ARTIFACT-ARCHIVE-FALSE', 'high', uLine, 'upload-artifact `archive: false` ignores `name:` / collides.', 'Include `${{ matrix.* }}` in path.'); }
  if (isRepo(repo, 'actions/download-artifact') && hasWfRun && !hasSafeWfRun) add('GHA-WORKFLOW-RUN-ARTIFACT', 'high', uLine, 'actions/download-artifact inside workflow_run without same-repo guard.', 'Treat artifacts as untrusted or guard on `head_repository`.');
  if (isRepo(repo, 'gradle/actions') && (/^v6(?:\.|$)/i.test(ref) || pm === 6) && !/^basic$/i.test(wp('cache-provider').val)) add('GHA-GRADLE-LICENSE', 'low', uLine, 'gradle/actions@v6 defaults to split-licensed caching.', 'Set `cache-provider: basic`.');
  if (repo === 'dorny/paths-filter' && hasPr && (jPermPresent || permBlk) && !hasPrPerm) add('GHA-MISSING-PR-PERM', 'medium', uLine, 'dorny/paths-filter needs `pull-requests: read`.', 'Grant `pull-requests: read`.');
  if (repo === 'pypa/gh-action-pypi-publish' && !hasIdTokenWrite && /\$\{\{\s*secrets\./i.test(wp('password').val)) add('GHA-STATIC-PUBLISH-TOKEN', 'medium', uLine, 'PyPI publish uses static secret password without OIDC `id-token: write`.', 'Use PyPI Trusted Publishing (`id-token: write`).');
  if (AI_AGENTS.some((a) => isRepo(repo, a))) {
    if (hasAiUntrusted && !hasAuthGuard) add('GHA-AI-AGENT-UNSAFE', 'high', uLine, `AI agent ${repo} runs on untrusted trigger without author_association guard.`, 'Gate with `author_association`.');
    const allW = `${wIn}\n${joinRows(wRows)}`;
    if (AI_YOLO_RE.test(allW)) add('GHA-AI-AGENT-UNSAFE', 'high', uLine, `AI agent ${repo} passes permission-bypass flag.`, 'Remove `--yolo` / `--dangerously-skip-permissions`.');
    let pHit = false;
    for (const pk of ['prompt', 'direct_prompt', 'custom_instructions']) { const pv = wp(pk); if (pv.present && hasUntrustedExpr(pv.val, checkInputs)) { add('GHA-AI-AGENT-UNSAFE', 'high', pv.line || uLine, `Untrusted expression in ${repo} \`with.${pk}\` (LLM prompt injection).`, 'Avoid interpolating untrusted text into prompts.'); pHit = true; } }
    if (isRepo(repo, 'google-github-actions/run-gemini-cli') && hasWritePerm && (hasIssueTrig || /triage/i.test(`${file} ${jobKey}`)) && (pHit || hasUntrustedExpr(allW, checkInputs) || sEnv.untrusted.size > 0)) add('GHA-AI-AGENT-UNSAFE', 'critical', uLine, 'run-gemini-cli issue-triage pattern with write perms & untrusted input (CVE-2026-85259).', 'Patch copied triage workflow YAML.');
  }
}

function extractTriggers(onBlk) {
  const trigs = new Set(); if (!onBlk) return trigs;
  const inl = stripAnchorVal(onBlk.inline), f = onBlk.rows[0]?.text.trim() ?? '', flow = inl[0] === '[' || inl[0] === '{' ? joinFlow(inl, onBlk.rows) : (!inl && (f[0] === '[' || f[0] === '{') ? joinFlow('', onBlk.rows) : '');
  if (flow[0] === '[') { for (const x of splitFlowArr(flow)) trigs.add(cleanVal(x).toLowerCase()); return trigs; }
  if (flow[0] === '{') { for (const k of parseFlowMap(flow)?.keys() ?? []) trigs.add(k.toLowerCase()); return trigs; }
  if (inl) { trigs.add(cleanVal(inl).toLowerCase()); return trigs; }
  if (!onBlk.rows.length) return trigs;
  if (/^-(?:\s|$)/.test(f)) { const b = onBlk.rows[0].ind; for (const r of onBlk.rows) if (!r.inBlock && r.ind === b && /^\s*-\s+/.test(r.text)) trigs.add(cleanVal(r.text.replace(/^\s*-\s+/, '')).toLowerCase()); }
  else for (const b of groupByIndent(onBlk.rows)) trigs.add(b.key.toLowerCase());
  return trigs;
}
const extractToks = (text) => { const s = stripAnchorVal(text); return !s ? [] : s[0] === '[' ? splitFlowArr(s).flatMap(extractToks) : s[0] === '{' ? [...(parseFlowMap(s)?.values() ?? [])].flatMap(extractToks) : (cleanVal(s).trim() ? [cleanVal(s).trim()] : []); };
function checkRunnerTok(tok, jobKey, ln, seen, add) {
  const lo = tok.toLowerCase(); if (!lo || lo.includes('${{')) return lo === 'ubuntu-slim';
  const emit = (id, sev, msg, rem) => { const k = `${ln}:${id}`; if (!seen.has(k)) { seen.add(k); add(id, sev, ln, msg, rem); } }, base = lo.replace(/-(?:large|xlarge|xl)$/, '');
  if (/^(?:buildjet-|cirrus-runner|cirrus-)/.test(lo) || lo === 'cirrus') emit('GHA-SUNSET-RUNNER', 'high', `Job '${jobKey}' uses sunset runner '${tok}'.`, 'Migrate to `ubuntu-24.04`.');
  if (RETIRED_IMG.has(lo) || RETIRED_IMG.has(base)) emit('GHA-RETIRED-RUNNER', 'high', `Job '${jobKey}' uses retired runner image '${tok}'.`, 'Migrate to `ubuntu-24.04`, `macos-26`, or `windows-2025`.');
  else if (DEPRECATED_IMG.has(lo) || DEPRECATED_IMG.has(base)) emit('GHA-DEPRECATED-RUNNER', 'low', `Job '${jobKey}' uses deprecated runner image '${tok}' (retires ${(DEPRECATED_IMG.get(lo) ?? DEPRECATED_IMG.get(base))?.retired ?? 'soon'}).`, 'Plan migration to current runner image.');
  return lo === 'ubuntu-slim';
}
const concLacksCancel = (t) => !/\bcancel-in-progress\s*:/i.test(t) || /\bcancel-in-progress\s*:\s*['"]?false['"]?(?=\s*[,}\r\n]|$)/i.test(t);

function lintGhaDoc(file, docLines, startLine, add, onCache) {
  const { rows, anchors } = expandAnchors(parseDocRows(docLines, startLine));
  if (!rows.length) return;
  const top = new Map();
  if (rows[0].text.trim().startsWith('{')) { for (const [k, v] of parseFlowMap(joinFlow('', rows)) ?? []) top.set(k, { key: k, inline: v, line: rows[0].line, ind: 0, rows: [] }); }
  else for (const b of groupByIndent(rows)) if (b.ind === 0) top.set(b.key, b);
  const blk = (k) => { const b = top.get(k); return b ? `${b.inline}\n${joinRows(b.rows)}` : ''; };
  const trigs = extractTriggers(top.get('on')), hasPr = trigs.has('pull_request') || trigs.has('pull_request_target'), hasPrTarget = trigs.has('pull_request_target');
  const hasIssueComment = trigs.has('issue_comment'), hasWfRun = trigs.has('workflow_run'), hasIssueTrig = trigs.has('issues') || hasIssueComment;
  const hasLowTrust = hasPrTarget || hasWfRun || hasIssueComment, hasAiUntrusted = [...trigs].some((t) => AI_UNTRUSTED_TRIGS.has(t));
  const checkInputs = [...trigs].some((t) => UNTRUSTED_TRIGS.has(t)), isCallOnly = trigs.has('workflow_call') && [...trigs].every((t) => t === 'workflow_call' && !NON_CALL_RE.test(t));
  const permBlk = top.get('permissions'), permT = blk('permissions'), concBlk = top.get('concurrency'), concT = blk('concurrency');
  if (!permBlk) add('GHA-NO-PERMISSIONS', 'high', startLine, 'Missing top-level permissions: block.', 'Add `permissions: { contents: read }`.');
  else if (/\bwrite-all\b/i.test(permT)) add('GHA-NO-PERMISSIONS', 'critical', permBlk.line, 'Broad `permissions: write-all`.', 'Restrict permissions.');
  const seenLowCache = new Set();
  if (hasLowTrust) for (const r of rows) if (!r.inBlock && /\b(?:cache-mode|ACTIONS_CACHE_MODE)\s*:\s*['"]?write['"]?(?=\s*[,}\r\n]|$)/i.test(r.text) && !seenLowCache.has(r.line)) { seenLowCache.add(r.line); add('GHA-LOW-TRUST-CACHE-WRITE', 'high', r.line, 'Cache write enabled on low-trust trigger.', 'Keep default `read` cache mode.'); }
  const te = top.get('env'), topEnv = te ? scanEnvMap(te.inline.startsWith('{') ? joinFlow(te.inline, te.rows) : te.inline, te.rows, checkInputs) : { untrusted: new Set(), staticTok: false };
  const jb = top.get('jobs'), ji = jb ? stripAnchorVal(jb.inline) : '';
  const jFlow = jb ? (ji.startsWith('{') ? joinFlow(ji, jb.rows) : (!ji && jb.rows[0]?.text.trim().startsWith('{') ? joinFlow('', jb.rows) : '')) : '';
  const jobs = !jb ? [] : jFlow ? [...(parseFlowMap(jFlow)?.entries() ?? [])].map(([k, v]) => ({ key: k, inline: v, line: jb.line, ind: 2, rows: [] })) : groupByIndent(jb.rows);
  const jConc = jobs.map((j) => {
    const jf = parseFlowMap(j.inline), pi = j.rows.length ? minOf(j.rows.map((r) => r.ind)) : j.ind + 2;
    if (jf?.has('concurrency')) return { has: true, text: jf.get('concurrency'), line: j.line };
    const ci = j.rows.findIndex((r) => !r.inBlock && !r.inQuote && r.ind === pi && splitMapKey(r.text.trim())?.key === 'concurrency');
    return ci === -1 ? { has: false, text: '', line: j.line } : { has: true, text: joinRows([j.rows[ci], ...childSlice(j.rows, ci)]), line: j.rows[ci].line };
  });
  const allConc = jobs.length > 0 && jConc.every((x) => x.has);
  if (!isCallOnly) {
    if (!concBlk && !allConc) add('GHA-NO-CONCURRENCY', 'medium', startLine, 'Missing concurrency: block.', 'Add `concurrency:` with `cancel-in-progress`.');
    else if (concBlk && hasPr && concLacksCancel(concT)) add('GHA-NO-CONCURRENCY', 'medium', concBlk.line, 'PR concurrency: lacks cancel-in-progress.', 'Set `cancel-in-progress`.');
    if (hasPr && (concBlk || allConc)) jobs.forEach((j, idx) => { if (jConc[idx].has && !DEPLOY_JOB_RE.test(j.key) && concLacksCancel(jConc[idx].text)) add('GHA-NO-CONCURRENCY', 'medium', jConc[idx].line, `Job '${j.key}' PR concurrency: lacks cancel-in-progress.`, 'Set `cancel-in-progress`.'); });
  }
  for (const job of jobs) {
    const jf = parseFlowMap(job.inline), pi = job.rows.length ? minOf(job.rows.filter((r) => !r.inBlock && !r.inQuote).map((r) => r.ind), job.ind + 2) : job.ind + 2;
    const findJK = (nm) => job.rows.findIndex((r) => !r.inBlock && !r.inQuote && r.ind === pi && splitMapKey(r.text.trim())?.key === nm);
    const scalarJK = (nm, idx) => (jf?.has(nm) ? cleanVal(jf.get(nm)) : (idx !== -1 ? readScalar(splitMapKey(job.rows[idx].text.trim()).inline, childSlice(job.rows, idx)) : ''));
    const jUseIdx = findJK('uses'), jUse = scalarJK('uses', jUseIdx), stIdx = findJK('steps'), hasSteps = stIdx !== -1 || Boolean(jf?.has('steps')), isReusable = Boolean(jUse) && !hasSteps;
    const hasMerge = Boolean(jf?.has('<<')) || findJK('<<') !== -1, toIdx = findJK('timeout-minutes'), toRaw = scalarJK('timeout-minutes', toIdx), toNum = /^\d+(?:\.\d+)?$/.test(toRaw) ? Number(toRaw) : null;
    if (!isReusable && !hasMerge && !jf?.has('timeout-minutes') && toIdx === -1) add('GHA-NO-TIMEOUT', 'medium', job.line, `Job '${job.key}' lacks timeout-minutes.`, 'Set `timeout-minutes:`.');
    if (isReusable && !jUse.startsWith('./') && !/^[0-9a-f]{40}$/i.test(jUse.includes('@') ? jUse.slice(jUse.lastIndexOf('@') + 1) : '')) add('GHA-UNPINNED-ACTION', 'medium', jUseIdx !== -1 ? job.rows[jUseIdx].line : job.line, `Reusable workflow ${jUse} not SHA-pinned.`, 'Pin via `pinact run`.');
    const secIdx = findJK('secrets');
    if (/^inherit$/i.test(scalarJK('secrets', secIdx))) add('GHA-SECRETS-INHERIT', 'medium', secIdx !== -1 ? job.rows[secIdx].line : job.line, `Job '${job.key}' uses \`secrets: inherit\`.`, 'Pass only required secrets explicitly.');
    const jpIdx = findJK('permissions'), jPermPresent = jpIdx !== -1 || Boolean(jf?.has('permissions'));
    const jPermT = jf?.has('permissions') ? jf.get('permissions') : (jpIdx !== -1 ? joinRows([job.rows[jpIdx], ...childSlice(job.rows, jpIdx)]) : '');
    if (jPermPresent && /\bwrite-all\b/i.test(jPermT)) add('GHA-NO-PERMISSIONS', 'critical', jpIdx !== -1 ? job.rows[jpIdx].line : job.line, `Job '${job.key}' grants write-all.`, 'Restrict permissions.');
    const effP = jPermPresent ? jPermT : permT, jobIf = scalarJK('if', findJK('if')), jeIdx = findJK('env');
    const jEnv = jf?.has('env') ? scanEnvMap(jf.get('env'), [], checkInputs) : (jeIdx !== -1 ? scanEnvMap(splitMapKey(job.rows[jeIdx].text.trim()).inline, childSlice(job.rows, jeIdx), checkInputs) : { untrusted: new Set(), staticTok: false });
    const seenRun = new Set(); let usesSlim = false;
    const scanToks = (txt, ln) => { for (const tok of extractToks(txt)) if (checkRunnerTok(tok, job.key, ln, seenRun, add)) usesSlim = true; };
    if (jf?.has('runs-on')) scanToks(jf.get('runs-on'), job.line);
    const roIdx = findJK('runs-on');
    if (roIdx !== -1) { const ri = splitMapKey(job.rows[roIdx].text.trim()).inline, rk = childSlice(job.rows, roIdx); if (ri) scanToks(ri[0] === '[' || ri[0] === '{' ? joinFlow(ri, rk) : readScalar(ri, rk), job.rows[roIdx].line); else for (const kr of rk) if (!kr.inBlock) scanToks(kr.text.replace(/^\s*-\s+/, ''), kr.line); }
    const stratIdx = findJK('strategy'), stratF = jf?.has('strategy') ? parseFlowMap(jf.get('strategy')) : null;
    let hasMatrix = Boolean(stratF?.has('matrix'));
    if (stratF) { if (/^['"]?1['"]?$/.test(String(stratF.get('max-parallel') ?? '').trim()) && !DEPLOY_JOB_RE.test(job.key)) add('GHA-SERIAL-CHAIN', 'medium', job.line, `Job '${job.key}' sets max-parallel: 1.`, 'Remove `max-parallel: 1`.'); if (stratF.has('matrix')) scanToks(stratF.get('matrix'), job.line); }
    if (stratIdx !== -1) {
      const sk = childSlice(job.rows, stratIdx), si = sk.length ? minOf(sk.map((r) => r.ind)) : pi + 2;
      for (let k = 0; k < sk.length; k += 1) {
        const sr = sk[k], smk = !sr.inBlock && !sr.inQuote && sr.ind === si ? splitMapKey(sr.text.trim()) : null; if (!smk) continue;
        if (smk.key === 'max-parallel' && /^['"]?1['"]?$/.test(smk.inline) && !DEPLOY_JOB_RE.test(job.key)) add('GHA-SERIAL-CHAIN', 'medium', sr.line, `Job '${job.key}' sets max-parallel: 1.`, 'Remove `max-parallel: 1`.');
        if (smk.key === 'matrix') { hasMatrix = true; if (smk.inline) scanToks(joinFlow(smk.inline, sk, k + 1), sr.line); for (const mr of childSlice(sk, k)) if (!mr.inBlock && !mr.inQuote) { const mt = mr.text.replace(/^\s*-\s+/, '').trim(), mmk = splitMapKey(mt); scanToks(mmk ? mmk.inline : mt, mr.line); } }
      }
    }
    const ndIdx = findJK('needs'), needs = jf?.has('needs') ? extractToks(jf.get('needs')) : (ndIdx !== -1 ? parseListProp(job.rows, ndIdx) : []);
    if (FAST_JOB_RE.test(job.key) && needs.length && needs.every((n) => CHECK_JOB_RE.test(n) && !PATH_GATE_RE.test(n))) add('GHA-SERIAL-CHAIN', 'medium', ndIdx !== -1 ? job.rows[ndIdx].line : job.line, `Job '${job.key}' serially awaits: ${needs.join(', ')}.`, 'Remove `needs:`.');
    const svcIdx = findJK('services');
    if (usesSlim && (svcIdx !== -1 || jf?.has('services'))) add('GHA-UBUNTU-SLIM-LIMIT', 'medium', svcIdx !== -1 ? job.rows[svcIdx].line : job.line, `Job '${job.key}' uses \`services:\` on \`ubuntu-slim\` (unsupported).`, 'Use `ubuntu-24.04` or remove `services:`.');
    if (usesSlim && toNum !== null && toNum > 15) add('GHA-UBUNTU-SLIM-LIMIT', 'medium', toIdx !== -1 ? job.rows[toIdx].line : job.line, `Job '${job.key}' sets \`timeout-minutes: ${toNum}\` on \`ubuntu-slim\` (max 15).`, 'Keep `timeout-minutes <= 15` or use `ubuntu-24.04`.');
    if (svcIdx !== -1) for (const svc of groupByIndent(childSlice(job.rows, svcIdx))) {
      const nr = svc.rows.find((r) => !r.inBlock && /^\s*options\s*:/.test(r.text) && /(?:^|[\s'"])--name(?:=|\s)/.test(r.text));
      if (nr) add('GHA-SERVICE-PG-BUGS', 'high', nr.line, `Service '${svc.key}' passes --name.`, 'Remove `--name`.');
      const pg = /image\s*:\s*['"]?(?:[^/\s'"]+\/)*postgres:(?:1[89]|[2-9]\d)/i.test(joinRows(svc.rows)) && svc.rows.find((r) => /\/var\/lib\/postgresql\/data\b/.test(r.text));
      if (pg) add('GHA-SERVICE-PG-BUGS', 'high', pg.line, `PG 18+ '${svc.key}' mounts legacy data path.`, 'Mount `/var/lib/postgresql`.');
    }
    if (hasSteps) {
      const ctx = { file, jobKey: job.key, hasPr, hasPrTarget, hasIssueComment, hasAiUntrusted, hasIssueTrig, hasWfRun, hasLowTrust, checkInputs, hasMatrix, hasWritePerm: grantsWrite(effP), hasIdTokenWrite: grantsIdToken(effP), jobAuthGuard: /\bauthor_association\b/i.test(jobIf), jobSafeWfRun: /\bhead_repository\b|workflow_run\.event\s*(?:==\s*['"]push['"]|!=\s*['"]pull_request['"])/i.test(jobIf), permBlk, jPermPresent, hasPrPerm: grantsPr(effP), jobEnvUntrusted: new Set([...topEnv.untrusted, ...jEnv.untrusted]), jobStaticTok: topEnv.staticTok || jEnv.staticTok, seenLowCache, add, onCache };
      for (const s of parseGhaSteps(job.rows, stIdx, pi, jf?.get('steps'), job.line, anchors)) lintGhaStep(s, ctx);
    }
  }
}
export function lintGhaWorkflow(file, content, hooks = {}) { const f = [], add = mkAdder(f, file); for (const d of splitYamlDocs(content)) lintGhaDoc(file, d.lines, d.startLine, add, hooks.onCache); return f; }
export function lintCompositeAction(file, content) {
  const f = [], add = mkAdder(f, file);
  for (const d of splitYamlDocs(content)) {
    const { rows, anchors } = expandAnchors(parseDocRows(d.lines, d.startLine)), rb = groupByIndent(rows).find((b) => b.ind === 0 && b.key === 'runs'); if (!rb) continue;
    const rf = rb.inline.startsWith('{') ? parseFlowMap(joinFlow(rb.inline, rb.rows)) : null, pi = rb.rows.length ? minOf(rb.rows.filter((r) => !r.inBlock && !r.inQuote).map((r) => r.ind), 2) : 2;
    const fk = (nm) => rb.rows.findIndex((r) => !r.inBlock && r.ind === pi && splitMapKey(r.text.trim())?.key === nm), ui = fk('using'), si = fk('steps');
    const using = rf ? cleanVal(rf.get('using')) : (ui !== -1 ? readScalar(splitMapKey(rb.rows[ui].text.trim()).inline, childSlice(rb.rows, ui)) : '');
    if (!/^composite$/i.test(using) || (si === -1 && !rf?.has('steps'))) continue;
    const ctx = { file, jobKey: 'composite', hasPr: false, hasPrTarget: false, hasIssueComment: false, hasAiUntrusted: false, hasIssueTrig: false, hasWfRun: false, hasLowTrust: false, checkInputs: true, hasMatrix: false, hasWritePerm: false, hasIdTokenWrite: false, jobAuthGuard: false, jobSafeWfRun: false, permBlk: null, jPermPresent: false, hasPrPerm: false, jobEnvUntrusted: new Set(), jobStaticTok: false, seenLowCache: new Set(), add };
    for (const s of parseGhaSteps(rb.rows, si, pi, rf?.get('steps'), rb.line, anchors)) lintGhaStep(s, ctx);
  }
  return f;
}
function splitGlCache(rows, ci) {
  const row = rows[ci], inl = row.text.replace(/^\s*cache\s*:\s*/, '').trim(); if (inl.startsWith('[')) return splitFlowArr(joinFlow(inl, rows, ci + 1)).map((text) => ({ line: row.line, text }));
  const kids = childSlice(rows, ci); if (!kids.length) return [{ line: row.line, text: inl }];
  const mi = minOf(kids.map((r) => r.ind)); if (!kids.some((r) => r.ind === mi && /^\s*-(?:\s|$)/.test(r.text))) return [{ line: row.line, text: `${inl}\n${joinRows(kids)}` }];
  const out = []; for (const r of kids) { if (!r.inBlock && r.ind === mi && /^\s*-(?:\s|$)/.test(r.text)) out.push({ line: r.line, ls: [r.text.replace(/^\s*-\s*/, '')] }); else if (out.length) out.at(-1).ls.push(r.text); }
  return out.map((e) => ({ line: e.line, text: e.ls.join('\n') }));
}
const isGlCache = (t) => /^\s*cache\s*:(?!\s*(?:\[\s*\]|null|~|!reference|\*))/i.test(t), isGlPull = (t) => /(?:^|[{,\s])policy\s*:\s*['"]?pull['"]?(?!-push)(?=\s*[,}\r\n]|$)/m.test(t), isGlMerge = (t) => /(?:^|[{,\s])<<\s*:/.test(t) || /^\s*\*[\w-]+\s*$/.test(t);
export function lintGitLabCi(file, content) {
  const findings = [], rows = toRows(content), blocks = groupByIndent(rows).filter((b) => b.ind === 0), full = joinRows(rows), add = mkAdder(findings, file);
  const jobs = blocks.filter((b) => !b.key.startsWith('.') && !GL_RESERVED.has(b.key) && /\b(?:script|trigger|extends)\s*:/.test(`${b.inline}\n${joinRows(b.rows)}`));
  const stBlk = blocks.find((b) => b.key === 'stages');
  const stageN = stBlk ? (stBlk.inline.startsWith('[') ? splitFlowArr(joinFlow(stBlk.inline, stBlk.rows)).length : stBlk.rows.filter((r) => /^\s*-\s+\S/.test(r.text)).length)
    : new Set(jobs.map((j) => `${j.inline}\n${joinRows(j.rows)}`.match(/(?:^|[{,\s])stage\s*:\s*['"]?([^\s,}'"]+)/m)?.[1]).filter(Boolean)).size;
  if (stageN >= 2 && jobs.length >= 2 && !(stageN === 2 && jobs.length === 2 && jobs.some((j) => DEPLOY_JOB_RE.test(j.key))) && !/(?:^|[{,\s])needs\s*:/m.test(full)) add('GL-NO-NEEDS-DAG', 'medium', stBlk?.line ?? 1, 'Multi-stage pipeline lacks `needs:`.', 'Add `needs:` shortcuts.');
  if (!/(?:^|[{,\s])interruptible\s*:\s*['"]?true['"]?(?=\s*[,}\r\n]|$)/m.test(full)) add('GL-NO-INTERRUPTIBLE', 'medium', 1, 'Missing `interruptible: true`.', 'Set `default: { interruptible: true }`.');
  let hasGC = false, gPull = false, gFiles = false; const tplC = new Set(), tplKF = new Set(), tplP = new Set();
  for (const b of blocks.filter((x) => x.key === 'cache' || x.key === 'default' || x.key.startsWith('.'))) {
    const ar = [{ line: b.line, text: `${b.key}: ${b.inline}`, ind: 0 }, ...b.rows], pi = b.rows[0]?.ind ?? 2, ci = ar.findIndex((r) => !r.inBlock && (r.ind === 0 || r.ind === pi) && isGlCache(r.text));
    if (ci === -1) continue;
    const es = splitGlCache(ar, ci), af = es.every((e) => isGlMerge(e.text) || /\bfiles\s*:/.test(e.text)), ap = es.every((e) => isGlMerge(e.text) || isGlPull(e.text));
    if (b.key.startsWith('.')) { tplC.add(b.key); if (af) tplKF.add(b.key); if (ap) tplP.add(b.key); } else { hasGC = true; gFiles ||= af; gPull ||= ap; }
  }
  for (const b of blocks) {
    const ar = [{ line: b.line, text: `${b.key}: ${b.inline}`, ind: 0 }, ...b.rows], bt = joinRows(ar), pi = b.rows[0]?.ind ?? 2, isTop = (r) => !r.inBlock && (r.ind === 0 || r.ind === pi);
    const ei = ar.findIndex((r) => !r.inBlock && r.ind === pi && /^\s*extends\s*:/.test(r.text)), ex = ei !== -1 ? parseListProp(ar, ei) : [];
    const inhKF = gFiles || ex.some((e) => tplKF.has(e)), inhC = hasGC || ex.some((e) => tplC.has(e)), inhP = gPull || ex.some((e) => tplP.has(e));
    const cAlias = ar.some((r) => isTop(r) && /^\s*cache\s*:\s*\*/.test(r.text)), ci = ar.findIndex((r) => isTop(r) && isGlCache(r.text)), es = ci !== -1 ? splitGlCache(ar, ci) : [];
    for (const e of es) if (!isGlMerge(e.text) && !(/\bpolicy\s*:/.test(e.text) && !/\b(?:paths|key)\s*:/.test(e.text) && inhKF) && !/\bfiles\s*:/.test(e.text)) add('GL-CACHE-NO-KEY-FILES', 'medium', e.line, `Cache in '${b.key}' lacks \`key: files:\`.`, 'Use `key: { files: [...] }`.');
    const ai = ar.findIndex((r) => isTop(r) && /^\s*artifacts\s*:(?!\s*(?:true|false|null|~|\*)\s*$)/i.test(r.text));
    if (ai !== -1) { const at = joinRows([ar[ai], ...childSlice(ar, ai)]); if (!isGlMerge(at) && !/\bexpire_in\s*:/.test(at)) add('GL-ARTIFACT-NO-EXPIRE', 'medium', ar[ai].line, `Artifacts in '${b.key}' lack \`expire_in:\`.`, 'Set `expire_in: 1 day`.'); }
    if (jobs.includes(b) && (GL_RO_JOB_RE.test(b.key) || /^\s*stage\s*:\s*['"]?(?:test|lint|check)['"]?\s*$/im.test(bt)) && !cAlias) {
      if (ci !== -1) { for (const e of es) if (!isGlMerge(e.text) && !isGlPull(e.text)) add('GL-CACHE-PULL-PUSH', 'high', e.line, `Read-only job '${b.key}' uses pull-push cache.`, 'Set `policy: pull`.'); }
      else if (inhC && !/^\s*cache\s*:\s*(?:\[\s*\]|null|~)/m.test(bt) && !inhP && !ar.some((r) => r.ind === pi && /^\s*<<\s*:/.test(r.text))) add('GL-CACHE-PULL-PUSH', 'high', b.line, `Read-only job '${b.key}' inherits pull-push cache.`, 'Set `policy: pull`.');
    }
  }
  if (jobs.length >= 2 && !/(?:^|[{,\s-])changes\s*:/m.test(full)) add('GL-NO-RULES-CHANGES', 'medium', 1, 'Multi-job pipeline lacks `rules:changes:`.', 'Add `rules: [{ changes: ... }]`.');
  return findings;
}

function scanPkgAndCooldown(absRoot, files, allFindings) {
  const lineOf = (raw, n) => { const i = raw.split(/\r?\n/).findIndex((l) => l.toLowerCase().includes(n.toLowerCase())); return i === -1 ? 1 : i + 1; };
  for (const f of files.filter((x) => !FIXTURE_DIR_RE.test(x) && (/^(?:package|nx)\.json$/i.test(x) || /\/package\.json$/i.test(x))).slice(0, 500)) {
    const raw = readText(path.join(absRoot, f)); if (!raw || !PKG_ADVISORIES.some((pa) => pa._re.test(raw))) continue;
    let obj; try { obj = JSON.parse(raw); } catch { continue; }
    const add = mkAdder(allFindings, f), isNx = f.toLowerCase() === 'nx.json';
    for (const pa of PKG_ADVISORIES) {
      const hits = new Set();
      if (isNx) for (const x of JSON.stringify(obj).match(new RegExp(pa._re.source, 'gi')) ?? []) { const nm = x.match(pa._re)?.[1]?.toLowerCase(); if (nm) hits.add(nm); }
      else {
        for (const sec of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions']) if (obj?.[sec] && typeof obj[sec] === 'object') for (const k of Object.keys(obj[sec])) if (pa._pkgs.has(k.toLowerCase())) hits.add(k.toLowerCase());
        if (obj?.scripts && typeof obj.scripts === 'object') for (const v of Object.values(obj.scripts)) { const m = typeof v === 'string' ? v.match(pa._re) : null; if (m?.[1]) hits.add(m[1].toLowerCase()); }
      }
      for (const pkg of hits) add(pa.id === 'CVE-2025-36852' ? 'GHA-CVE-NX-CACHE' : 'GHA-CVE-KNOWN-ACTIONS', NATIVE_SEV.get(String(pa.severity ?? '').toLowerCase()) ?? 'critical', lineOf(raw, pkg), `Deprecated/vulnerable package \`${pkg}\` (${pa.id}).`, pa.replacement ?? 'Migrate to supported remote cache.');
    }
  }
  for (const f of files.filter((x) => /^pnpm-workspace\.ya?ml$/i.test(x))) {
    const raw = readText(path.join(absRoot, f)); if (!raw) continue;
    const add = mkAdder(allFindings, f);
    for (const r of toRows(raw)) { const m = !r.inBlock && !r.inQuote ? r.text.match(/(?:^|[{,\s])minimumReleaseAge\s*:\s*['"]?(\d+(?:\.\d+)?)['"]?(?=\s*[,}\r\n]|$)/) : null; const val = m ? Number(m[1]) : NaN; if (Number.isFinite(val) && val > 0 && val < 60) add('PKG-COOLDOWN-UNIT-TRAP', 'medium', r.line, `pnpm \`minimumReleaseAge: ${val}\` is in minutes (${val}m), not days.`, `Set \`minimumReleaseAge: ${Math.round(val * 1440)}\` for ${val} day(s) (4320 = 3d).`); }
  }
}
const relNative = (absRoot, p) => { const s = String(p ?? '').trim(); return s ? sanitizeIdentifier(toPosix(path.isAbsolute(s) ? path.relative(absRoot, s) : s).replace(/^\.\//, ''), 160) : ''; };
function execNativeLiteral(tool, args, absRoot, warnings) {
  const opts = { ...EXEC_OPTS, cwd: absRoot }; let raw = null, ok0 = false;
  try {
    switch (tool) {
      case 'actionlint': raw = execFileSync('actionlint', args, opts); ok0 = true; break;
      case 'zizmor': raw = execFileSync('zizmor', args, opts); ok0 = true; break;
      case 'poutine': raw = execFileSync('poutine', args, opts); ok0 = true; break;
      default: return { ok: false, data: null };
    }
  } catch (e) { if (e?.code === 'ETIMEDOUT' || e?.killed) { warnings.push(`${tool} timed out`); return { ok: false, data: null }; } if (typeof e?.stdout === 'string' && e.stdout.trim()) raw = e.stdout; else { warnings.push(`${tool} failed: ${sanitizeIdentifier(e?.message ?? 'error', 120)}`); return { ok: false, data: null }; } }
  if (raw === null) return { ok: false, data: null };
  if (!raw.trim()) return ok0 ? { ok: true, data: [] } : { ok: false, data: null };
  try { return { ok: true, data: JSON.parse(raw) }; } catch { warnings.push(`${tool} emitted invalid JSON`); return { ok: false, data: null }; }
}
function runNative(absRoot, ghaFiles, actionFiles, glFiles, hasDependabot, tools, online = false) {
  const extra = [], warnings = [], toolsRan = [];
  if (tools.actionlint && ghaFiles.length) {
    const r = execNativeLiteral('actionlint', ['-format', '{{json .}}', ...ghaFiles], absRoot, warnings);
    if (r.ok && Array.isArray(r.data)) { toolsRan.push('actionlint'); for (const d of r.data) extra.push({ id: sanitizeIdentifier(`ACTIONLINT-${String(d?.kind ?? 'CHECK').toUpperCase()}`, 48), severity: 'medium', file: relNative(absRoot, d?.filepath), line: Number.isInteger(d?.line) && d.line >= 1 ? d.line : 1, message: sanitizeIdentifier(d?.message ?? '', 240), remediation: 'Resolve actionlint diagnostic.' }); } else if (r.ok) warnings.push('actionlint returned non-array JSON');
  }
  if (tools.zizmor && (ghaFiles.length || actionFiles.length || hasDependabot)) {
    const r = execNativeLiteral('zizmor', online ? ['--format', 'json', '.'] : ['--format', 'json', '--offline', '.'], absRoot, warnings);
    if (r.ok && Array.isArray(r.data)) { toolsRan.push('zizmor'); for (const d of r.data) { const locs = Array.isArray(d?.locations) ? d.locations : [], loc = locs.find((l) => l?.symbolic?.kind === 'Primary') ?? locs[0], row = loc?.concrete?.location?.start_point?.row; extra.push({ id: sanitizeIdentifier(`ZIZMOR-${String(d?.ident ?? 'FINDING').toUpperCase()}`, 48), severity: NATIVE_SEV.get(String(d?.determinations?.severity ?? '').toLowerCase()) ?? 'low', file: relNative(absRoot, loc?.symbolic?.key?.Local?.given_path), line: Number.isInteger(row) && row >= 0 ? row + 1 : 1, message: sanitizeIdentifier(d?.desc ?? d?.ident ?? '', 240), remediation: 'Resolve zizmor diagnostic.' }); } } else if (r.ok) warnings.push('zizmor returned non-array JSON');
  }
  if (tools.poutine && (ghaFiles.length || actionFiles.length || glFiles.length)) {
    const r = execNativeLiteral('poutine', ['analyze_local', '.', '--format', 'json'], absRoot, warnings), items = r.ok ? (Array.isArray(r.data?.findings) ? r.data.findings : (Array.isArray(r.data) ? r.data : null)) : null;
    if (items !== null) { toolsRan.push('poutine'); const rules = r.data?.rules && typeof r.data.rules === 'object' ? r.data.rules : null; for (const d of items) { const rid = String(d?.rule_id ?? d?.id ?? 'FINDING'), rm = rules && Object.hasOwn(rules, rid) ? rules[rid] : null; extra.push({ id: sanitizeIdentifier(`POUTINE-${rid.toUpperCase()}`, 48), severity: NATIVE_SEV.get(String(d?.level ?? d?.severity ?? rm?.level ?? '').toLowerCase()) ?? 'medium', file: relNative(absRoot, d?.meta?.path ?? d?.path ?? d?.file), line: Number.isInteger(d?.meta?.line) && d.meta.line >= 1 ? d.meta.line : (Number.isInteger(d?.line) && d.line >= 1 ? d.line : 1), message: sanitizeIdentifier(d?.meta?.details ?? d?.message ?? rm?.title ?? rid, 240), remediation: 'Resolve poutine diagnostic.' }); } } else if (r.ok) warnings.push('poutine returned unexpected JSON shape');
  }
  return { extra, ran: toolsRan.length > 0, toolsRan, warnings };
}

function hasActiveCache(s, stepCache = false) {
  if (stepCache) return true;
  const c = s.replace(/\b(?:package-manager-|enable-|bundler-)?cache\s*:\s*['"]?false['"]?\b/gi, '').replace(/^\s*cache\s*:\s*(?:\[\s*\]|null|~)\s*$/gim, '');
  return /\b(?:actions\/cache|swatinem\/rust-cache|gradle\/actions)\b/i.test(c) || /(?:^|[{,\s])(?:cache-from|enable-cache|bundler-cache)\s*:\s*(?!['"]?false\b)/im.test(c)
    || /(?:^|[{,\s])cache\s*:\s*['"]?(?:true|npm|pnpm|yarn|bun|pip|poetry|pipenv|uv|gradle|maven|sbt|bundler|cargo|go|nuget|composer)\b/im.test(c) || /^\s*cache\s*:\s*(?:\{|$)/m.test(c);
}
const stripLit = (s, f = '') => s.replace(/\.(?:py|rb)$/i.test(f) ? /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|#[^\r\n]*/g : /`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, (m) => (m[0] === '/' || m[0] === '#' ? '' : '""'));
const grantsPr = (t) => /\b(?:read|write)-all\b/i.test(t) || /\bpull-requests\s*:\s*['"]?(?:read|write)['"]?/i.test(t), grantsWrite = (t) => /\bwrite-all\b/i.test(t) || /:\s*['"]?write['"]?(?=\s*[,}\r\n]|$)/i.test(t), grantsIdToken = (t) => /\bwrite-all\b/i.test(t) || /\bid-token\s*:\s*['"]?write['"]?(?=\s*[,}\r\n]|$)/i.test(t);

export function auditRepo(rootDir, mode = 'all', options = {}) {
  const absRoot = path.resolve(rootDir); let st; try { st = statSync(absRoot); } catch { st = null; }
  if (!st?.isDirectory()) throw new Error(`Root directory does not exist: ${rootDir}`);
  const files = walkRepo(absRoot), ghaFiles = files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(f));
  const actionFiles = files.filter((f) => /^\.github\/actions\/(?:.+\/)?action\.ya?ml$/i.test(f)), glFiles = files.filter((f) => f === '.gitlab-ci.yml');
  const ciProviders = [ghaFiles.length && 'github-actions', glFiles.length && 'gitlab-ci', files.includes('.circleci/config.yml') && 'circleci',
    files.some((f) => /^\.buildkite\/pipeline[^/]*\.ya?ml$/i.test(f)) && 'buildkite', files.includes('azure-pipelines.yml') && 'azure-pipelines', files.includes('Jenkinsfile') && 'jenkins'].filter(Boolean);
  const stripped = [], allFindings = []; let stepCache = false;
  for (const f of ghaFiles) { const t = readText(path.join(absRoot, f)); stripped.push(joinRows(toRows(t))); allFindings.push(...lintGhaWorkflow(f, t, { onCache: () => { stepCache = true; } })); }
  for (const f of actionFiles) allFindings.push(...lintCompositeAction(f, readText(path.join(absRoot, f))));
  for (const f of glFiles) { const t = readText(path.join(absRoot, f)); stripped.push(joinRows(toRows(t))); allFindings.push(...lintGitLabCi(f, t)); }
  if (mode !== 'inventory') scanPkgAndCooldown(absRoot, files, allFindings);
  const tools = Object.fromEntries(ALL_TOOLS.map((k) => [k, null])), wantNative = Boolean(options.useNative && mode !== 'inventory');
  let confidence = 'heuristic-fallback', natMeta = null;
  if (wantNative) {
    Object.assign(tools, detectTools(['actionlint', 'zizmor', 'poutine']));
    const nat = runNative(absRoot, ghaFiles, actionFiles, glFiles, files.some((f) => /^\.github\/dependabot\.ya?ml$/i.test(f)), tools, Boolean(options.online));
    if (nat.ran) { confidence = 'native+heuristic'; allFindings.push(...nat.extra); }
    natMeta = { native_tools_ran: nat.toolsRan, warnings: nat.warnings };
  }
  let repo_state = null;
  if (mode !== 'audit') {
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
    if ((/nick-fields\/retry/i.test(ciTxt) ? 2 : 0) + testFiles.slice(0, 300).reduce((a, f) => a + (stripLit(readText(path.join(absRoot, f)), f).match(fRe) ?? []).length, 0) >= 2) flags.push('flaky:suspected');
    let codebase = 'C1', ci = 'P0';
    if (packages.length >= 2) codebase = 'C3';
    else if (srcFiles.length <= 2 && !hasWorkspaceMarker) codebase = 'C0';
    else if (git.shallow || git.repo_age_days === null) { if (srcFiles.length >= 250 && (tests === 'T0' || tests === 'T1')) codebase = 'C2'; }
    else if ((srcFiles.length >= 250 || loc >= 50000) && git.repo_age_days > 730) codebase = 'C2';
    const blocksP3 = allFindings.some((f) => f.id === 'GHA-NO-CONCURRENCY' || f.id === 'GHA-NO-TIMEOUT' || f.id === 'GL-NO-INTERRUPTIBLE');
    const hasAdv = /(?:^|[\s\[{,])(?:merge_group|schedule)\b/m.test(ciTxt) || /\bpaths-filter\b/.test(ciTxt) || /(?:^|[{,\s-])changes\s*:/m.test(ciTxt);
    if (ciProviders.length >= 2) { ci = 'P1'; flags.push('multi-provider'); }
    else if (ciProviders.length === 1) ci = !TEST_CMD_RE.test(ciTxt) || (packages.length >= 2 && packages.some((p) => !p.in_ci)) ? 'P1'
      : (!blocksP3 && /(?:^|[{,\s])(?:concurrency|interruptible)\s*:/m.test(ciTxt) && hasActiveCache(ciTxt, stepCache) && /(?:^|[{,\s])(?:timeout-minutes|expire_in)\s*:/m.test(ciTxt) && hasAdv ? 'P3' : 'P2');
    if (allFindings.some((f) => /^GHA-(?:OUTDATED|DELETED|SUNSET|RETIRED|SETUP-UV|ARCHIVED|INACTIVE)/.test(f.id))) flags.push('stale');
    if (allFindings.some((f) => /^GHA-(?:NO-PERMISSIONS|NO-TIMEOUT|UNPINNED|CVE-|PULL-REQUEST-TARGET|EXPR-INJECTION|GITHUB-ENV-INJECTION|SECRETS-INHERIT|AI-AGENT-UNSAFE|LOW-TRUST-CACHE-WRITE|WORKFLOW-RUN-ARTIFACT|ISSUE-COMMENT-UNSAFE|STATIC-PUBLISH-TOKEN)/.test(f.id) || f.id === 'PKG-COOLDOWN-UNIT-TRAP' || (f.id.startsWith('GL-') && (f.severity === 'critical' || f.severity === 'high')))) flags.push('insecure');
    if (git.has_remote && ci !== 'P0') { if (ciProviders.includes('github-actions')) tools.gh = probeTool('gh'); if (ciProviders.includes('gitlab-ci')) tools.glab = probeTool('glab'); }
    const observability = git.has_remote && ci !== 'P0' && ((ciProviders.includes('github-actions') && tools.gh) || (ciProviders.includes('gitlab-ci') && tools.glab)) ? 'O1' : 'O0', q = [];
    if ((codebase === 'C0' || codebase === 'C1') && tests === 'T0' && ci === 'P0') q.push('bootstrap');
    else { if (tests === 'T0' || tests === 'T1') q.push('retrofit-tests'); if (ci === 'P0' || ci === 'P1') q.push('retrofit-ci'); if (ci === 'P2' || ci === 'P3' || !q.length) q.push('accelerate-and-cost-tune'); }
    repo_state = { axes: { codebase, tests, ci, observability }, flags, ci_providers: ciProviders, metrics: { source_files: srcFiles.length, test_files: testFiles.length, loc, npm_stub_test: npmStubTest, ...git }, packages, routed_modes: { overlay: 'govern-and-harden', primary: q[0], secondary: q[1] ?? null, deferred: q.slice(2) } };
  }
  const findings = mode === 'inventory' ? [] : allFindings, summary = { total: findings.length, critical: 0, high: 0, medium: 0, low: 0 };
  for (const f of findings) if (Object.hasOwn(summary, f.severity)) summary[f.severity] += 1;
  return { schema_version: 1, confidence, provenance: 'Static-Lint', untrusted_fields: ['file', 'message', 'name', 'path'], root: toPosix(absRoot), mode, tools_available: tools, ...(natMeta ?? {}), repo_state, findings, summary };
}
export function formatSarif(res) {
  const lvl = (s) => (s === 'critical' || s === 'high' ? 'error' : s === 'medium' ? 'warning' : 'note'), ruleMap = new Map(), results = [];
  for (const f of res.findings) {
    if (!ruleMap.has(f.id)) ruleMap.set(f.id, { id: f.id, shortDescription: { text: f.remediation || f.id }, defaultConfiguration: { level: lvl(f.severity) }, ...(f.remediation ? { help: { text: f.remediation } } : {}), properties: { severity: f.severity } });
    const uri = toPosix(String(f.file ?? '')).replace(/^\/+/, ''), startLine = Number.isInteger(f.line) && f.line >= 1 ? f.line : 1;
    results.push({ ruleId: f.id, level: lvl(f.severity), message: { text: f.remediation ? `${f.message} Remediation: ${f.remediation}` : f.message }, locations: uri ? [{ physicalLocation: { artifactLocation: { uri }, region: { startLine } } }] : [], properties: { severity: f.severity } });
  }
  return { $schema: 'https://json.schemastore.org/sarif-2.1.0.json', version: '2.1.0', runs: [{ tool: { driver: { name: 'ci-craft/audit-ci', version: '1.2.0', informationUri: 'https://github.com/bilalabic/ci-craft', rules: [...ruleMap.values()] } }, results, properties: { schema_version: res.schema_version, confidence: res.confidence, provenance: res.provenance, summary: res.summary } }] };
}
function formatMd(res) {
  const out = [`## CI Audit Report (\`${res.confidence}\`, \`${res.provenance}\`)`], s = res.summary, rs = res.repo_state;
  if (rs) out.push(`- Axes: **${Object.values(rs.axes).join(' · ')}** | Flags: ${escapeMd(rs.flags.join(', ') || 'none')} | Primary: \`${rs.routed_modes.primary}\`, Secondary: \`${rs.routed_modes.secondary ?? 'none'}\``);
  out.push(`- Findings: **${s.total}** (critical=${s.critical}, high=${s.high}, medium=${s.medium}, low=${s.low})`, ...res.findings.map((f) => `  - [${f.severity.toUpperCase()}] \`${escapeMd(f.id)}\` \`${escapeMd(f.file)}:${f.line}\` — ${escapeMd(f.message)}`));
  return `${out.join('\n')}\n`;
}
function main(argv = process.argv.slice(2)) {
  const fmtHint = getFormatHint(argv), options = { root: { type: 'string', default: '.' }, mode: { type: 'string', default: 'all' }, 'fail-on-error': { type: 'boolean', default: false }, 'use-native': { type: 'boolean', default: false }, online: { type: 'boolean', default: false }, format: { type: 'string', default: 'json' }, help: { type: 'boolean', short: 'h', default: false } };
  try {
    const { values: v } = parseArgs({ args: argv, strict: true, options });
    if (v.help) { process.stdout.write(`${USAGE}\n`); return; }
    if (!['inventory', 'audit', 'all'].includes(v.mode)) throw new Error(`Invalid --mode: ${v.mode}`);
    if (!['json', 'md', 'sarif'].includes(v.format)) throw new Error(`Invalid --format: ${v.format}`);
    const res = auditRepo(v.root, v.mode, { useNative: v['use-native'], online: v.online });
    process.stdout.write(v.format === 'md' ? formatMd(res) : `${JSON.stringify(v.format === 'sarif' ? formatSarif(res) : res, null, 2)}\n`);
    if (v['fail-on-error'] && (res.summary.critical > 0 || res.summary.high > 0)) process.exit(2);
  } catch (err) { emitCliError(err.message, fmtHint); process.exit(1); }
}
if (isMainModule(import.meta.url)) main();
