#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Zero-dep intra-job test timing & flake analyzer (JUnit, TRX, CTRF, Playwright, Vitest/Jest, go test -json).
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  emitCliError, escapeMd, getFormatHint, isMainModule, maxOf, minOf,
  readBoundedText, round2, roundTo, sanitizeIdentifier as san, summarize, toPosix,
} from './lib/stats.mjs';

const USAGE = 'Usage: analyze-tests.mjs --input <path|glob|-> [--parser auto|junit|ctrf|playwright|go-json|vitest-json|trx]\n'
  + '  [--group-by file|suite|test] [--top 15] [--shards <n>] [--provenance <label>] [--format json|md] [-h]';
const MAX_BYTES = 50 * 1024 * 1024, MAX_FILES = 200, MAX_WARN = 50;
const words = (s) => new Set(s.split(' '));
const SKIP_DIRS = words('node_modules .git'), PARSERS = words('auto junit ctrf playwright go-json vitest-json trx');
const PROVENANCE_SET = words('Measured-Local Measured-CI-Live Replayed-Trace-Fixture Static-Lint Projected-Model Longitudinal-External');
const TRX_PASS = words('passed passedbutrunaborted'), TRX_FAIL = words('failed error timeout aborted disconnected');
const XML_ENT = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }, GO_STATUS = { pass: 'passed', fail: 'failed', skip: 'skipped' };
const XML_SKIP_RE = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, DOCTYPE_RE = /<!(?:DOCTYPE|ENTITY)\b/i;
const FLAKY_TAG_RE = /<(?:flakyfailure|flakyerror)(?=[\s/>])/gi, RERUN_TAG_RE = /<(?:rerunfailure|rerunerror)(?=[\s/>])/gi;
const FAIL_TAG_RE = /<(?:failure|error)(?=[\s/>])/i, SKIP_TAG_RE = /<skipped(?=[\s/>])/i;
const TAG_RE = /<(\/)?(testsuites|testsuite|testcase)(?=[\s/>])((?:[^>"'/]|\/(?!>)|"[^"]*"|'[^']*')*)(\/)?>/gi;
const TRX_TAG_RE = /<(\/)?(testrun|unittest|testmethod|unittestresult)(?=[\s/>])((?:[^>"'/]|\/(?!>)|"[^"]*"|'[^']*')*)(\/)?>/gi;
const AMBIG_COMMA_RE = /^[+-]?[1-9]\d{0,2},\d{3}$/;
const fail = (m) => { throw new Error(m); };
const countTok = (s, re) => s.match(re)?.length ?? 0;
const parseJson = (r) => (typeof r === 'string' ? JSON.parse(r.replace(/^\uFEFF/, '')) : r);
const normStatus = (v) => { const s = String(v ?? '').toLowerCase(); return s === 'passed' ? 'passed' : (s === 'failed' ? 'failed' : 'skipped'); };
const addWarn = (w, m) => {
  if (w instanceof Set) { if (w.size < MAX_WARN) w.add(m); }
  else if (Array.isArray(w) && w.length < MAX_WARN && !w.includes(m)) w.push(m);
};
const truncDisp = (str, max = 80) => {
  const c = san(str, 0), cps = [...c], head = Math.min(35, Math.floor((max - 1) / 2));
  return cps.length <= max ? c : `${cps.slice(0, head).join('')}…${cps.slice(-(max - head - 1)).join('')}`;
};
function safeSec(v, sc = 1, warnings = null) {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v / sc : 0;
  const raw = String(v ?? '').trim();
  if (!raw) return 0;
  let s = raw, ambig = false;
  if (s.includes(',')) {
    if (s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replaceAll('.', '').replace(',', '.') : s.replaceAll(',', '');
    else if (s.indexOf(',') !== s.lastIndexOf(',')) s = s.replaceAll(',', '');
    else { ambig = AMBIG_COMMA_RE.test(s); s = s.replace(',', '.'); }
  }
  const n = Number.parseFloat(s);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (ambig) addWarn(warnings, `Ambiguous duration "${raw}" interpreted as ${roundTo(n / sc, 3)}s (locale decimal comma).`);
  return n / sc;
}
const unescapeXml = (s) => String(s ?? '').replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (m, hx, dc, nm) => {
  if (nm) return XML_ENT[nm.toLowerCase()] ?? m;
  const cp = Number.parseInt(hx ?? dc, hx ? 16 : 10);
  return Number.isInteger(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '';
});
function parseXmlAttrs(tag) {
  const a = Object.create(null);
  for (const m of tag.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) a[m[1].toLowerCase()] = unescapeXml(m[2] ?? m[3] ?? '');
  return a;
}
function sanitizeXmlSource(raw, label) {
  const src = String(raw ?? '').replace(/^\uFEFF/, '').trim();
  if (!src.startsWith('<')) fail(`Malformed ${label} XML: must start with "<"`);
  if (DOCTYPE_RE.test(src)) fail(`Malformed/unsafe ${label} XML: DOCTYPE/ENTITY declarations are not allowed`);
  const clean = src.replace(XML_SKIP_RE, '');
  if (clean.includes('<!--')) fail(`Malformed ${label} XML: unclosed comment`);
  if (clean.includes('<![CDATA[')) fail(`Malformed ${label} XML: unclosed CDATA`);
  if (DOCTYPE_RE.test(clean)) fail(`Malformed/unsafe ${label} XML: DOCTYPE/ENTITY declarations are not allowed`);
  if (clean.lastIndexOf('<') > clean.lastIndexOf('>')) fail(`Malformed ${label} XML: truncated tag`);
  return clean;
}
function mergeRecords(recs) {
  const merged = new Map();
  for (const r of recs) {
    const key = `${san(toPosix(r.file), 0)}\0${san(r.suite, 0)}\0${san(r.name, 0)}`;
    const ir = r.ir ?? 0, hf = Boolean(r.hasFlakyTag), p = merged.get(key);
    if (!p) {
      const hasFail = r.status === 'failed', hasPass = r.status === 'passed';
      merged.set(key, { name: r.name, suite: r.suite, file: r.file, duration_sec: r.duration_sec, status: r.status,
        hasFail, hasPass, flaky: hf || (hasFail && hasPass), attempts: 1 + ir, retries: ir });
    } else {
      p.duration_sec += r.duration_sec; p.attempts += 1 + ir; p.retries = p.attempts - 1;
      p.hasFail ||= r.status === 'failed'; p.hasPass ||= r.status === 'passed';
      p.flaky ||= hf || (p.hasFail && p.hasPass);
      p.status = p.hasPass ? 'passed' : (p.hasFail ? 'failed' : r.status);
    }
  }
  return [...merged.values()];
}
function parseJunitClean(clean, warnings = null) {
  if (!/<(?:testsuites|testsuite|testcase)(?=[\s/>])/i.test(clean)) fail('Malformed JUnit XML: no test elements');
  const recs = [], stack = [];
  let open = null, rootOpen = 0, m;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(clean)) !== null) {
    const close = Boolean(m[1]), tag = m[2].toLowerCase(), attr = m[3] ?? '', self = Boolean(m[4]);
    if (tag === 'testsuites') {
      if (!self && (rootOpen += close ? -1 : 1) < 0) fail('Malformed JUnit XML: unexpected </testsuites>');
    } else if (tag === 'testsuite') {
      if (close) { if (!stack.length) fail('Malformed JUnit XML: unexpected </testsuite>'); stack.pop(); }
      else if (!self) {
        const a = parseXmlAttrs(attr), par = stack.at(-1);
        stack.push({ name: a.name || par?.name || '', file: a.file || par?.file || '' });
      }
    } else if (!close) {
      if (open) fail('Malformed JUnit XML: nested <testcase>');
      const a = parseXmlAttrs(attr), cur = stack.at(-1) ?? { name: '', file: '' };
      const suite = a.classname || cur.name || 'default', file = a.file || cur.file || suite;
      const r = { name: a.name || 'unnamed', suite, file, duration_sec: safeSec(a.time, 1, warnings), status: 'passed', ir: 0, hasFlakyTag: false, at: TAG_RE.lastIndex };
      if (self) recs.push(r); else open = r;
    } else {
      if (!open) fail('Malformed JUnit XML: unexpected </testcase>');
      const body = clean.slice(open.at, m.index), fc = countTok(body, FLAKY_TAG_RE), rc = countTok(body, RERUN_TAG_RE);
      open.ir = fc + rc; open.hasFlakyTag = fc > 0;
      open.status = FAIL_TAG_RE.test(body) ? 'failed' : (SKIP_TAG_RE.test(body) ? 'skipped' : 'passed');
      recs.push(open); open = null;
    }
  }
  if (open || stack.length || rootOpen) fail('Malformed JUnit XML: unclosed tag');
  return mergeRecords(recs);
}
export const parseJunitXml = (raw, warnings = null) => parseJunitClean(sanitizeXmlSource(raw, 'JUnit'), warnings);

export function parseCtrfJson(raw, warnings = null) {
  const obj = parseJson(raw);
  if (!Array.isArray(obj?.results?.tests)) fail('Invalid CTRF JSON: missing results.tests array');
  return obj.results.tests.map((t) => {
    const status = normStatus(t?.status), fp = String(t?.filePath ?? '').trim();
    const rs = Array.isArray(t?.suite) ? t.suite.map((x) => String(x ?? '').trim()).filter(Boolean).join(' / ') : String(t?.suite ?? '').trim();
    const suite = rs || fp || 'default';
    const nr = t?.retries !== '' && t?.retries != null ? Number(t.retries) : NaN;
    const retries = Math.max(0, Number.isFinite(nr) ? Math.floor(nr) : 0, Array.isArray(t?.retryAttempts) ? t.retryAttempts.length : 0);
    return { name: String(t?.name || 'unnamed'), suite, file: fp || suite, duration_sec: safeSec(t?.duration, 1000, warnings),
      status, flaky: t?.flaky === true || (status === 'passed' && retries > 0), attempts: retries + 1, retries };
  });
}
export function parsePlaywrightJson(raw, warnings = null) {
  const obj = parseJson(raw);
  if (!Array.isArray(obj?.suites)) fail('Invalid Playwright JSON: missing suites array');
  const out = [], isFail = (x) => x === 'failed' || x === 'timedout' || x === 'interrupted';
  const walk = (s, pt, pf) => {
    const title = s?.title ? (pt ? `${pt} > ${s.title}` : String(s.title)) : pt, sf = String(s?.file || pf || '');
    for (const sp of s?.specs ?? []) {
      const file = String(sp?.file || sf || title || 'default'), base = String(sp?.title || 'unnamed');
      for (const t of sp?.tests ?? []) {
        const res = Array.isArray(t?.results) ? t.results : [], sts = res.map((r) => String(r?.status ?? '').toLowerCase());
        const dur = res.reduce((a, r) => a + safeSec(r?.duration, 1000, warnings), 0);
        const hasF = sts.some(isFail), hasP = sts.some((x) => x === 'passed');
        const ts = String(t?.status ?? '').trim().toLowerCase(), last = sts.at(-1) ?? '';
        const status = ts === 'unexpected' ? 'failed' : (ts === 'expected' || ts === 'flaky') ? 'passed'
          : (ts === 'skipped' || !sts.length || sts.every((x) => x === 'skipped')) ? 'skipped'
          : isFail(last) ? 'failed' : last === 'passed' ? 'passed' : hasF ? 'failed' : hasP ? 'passed' : (sp?.ok === false ? 'failed' : 'skipped');
        const retries = res.reduce((mx, r) => Math.max(mx, Number.isFinite(r?.retry) ? r.retry : 0), Math.max(0, res.length - 1));
        out.push({ name: t?.projectName ? `${base} [${t.projectName}]` : base, suite: title || file, file,
          duration_sec: dur, status, flaky: ts === 'flaky' || (hasF && hasP), attempts: Math.max(1, res.length, retries + 1), retries });
      }
    }
    for (const ch of s?.suites ?? []) walk(ch, title, sf);
  };
  for (const s of obj.suites) walk(s, '', '');
  return out;
}
export function parseGoTestJson(raw, warnings = null) {
  const lines = String(raw ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) fail('Invalid go-json: empty input');
  const recs = [];
  for (let i = 0; i < lines.length; i += 1) {
    const ev = JSON.parse(lines[i]);
    if (!ev || typeof ev !== 'object' || Array.isArray(ev) || typeof ev.Action !== 'string') fail(`Invalid go-json: line ${i + 1} missing Action`);
    const status = Object.hasOwn(GO_STATUS, ev.Action) ? GO_STATUS[ev.Action] : '';
    const testName = typeof ev.Test === 'string' ? ev.Test.trim() : '';
    if (!status || !testName) continue;
    const pkg = String(ev.Package || 'default').trim() || 'default';
    recs.push({ name: testName, suite: pkg, file: pkg, duration_sec: safeSec(ev.Elapsed, 1, warnings), status });
  }
  return mergeRecords(recs);
}
export function parseVitestJson(raw, warnings = null) {
  const obj = parseJson(raw);
  if (!Array.isArray(obj?.testResults)) fail('Invalid Vitest/Jest JSON: missing testResults array');
  const out = [];
  for (const tr of obj.testResults) {
    const file = String(tr?.name || 'default').trim() || 'default';
    for (const a of tr?.assertionResults ?? []) {
      const status = normStatus(a?.status);
      const anc = Array.isArray(a?.ancestorTitles) ? a.ancestorTitles.map((x) => String(x ?? '').trim()).filter(Boolean) : [];
      const inv = Number.isFinite(Number(a?.invocations)) ? Math.max(0, Math.floor(Number(a.invocations)) - 1) : 0;
      const retries = Math.max(Array.isArray(a?.retryReasons) ? a.retryReasons.length : 0, inv);
      out.push({ name: String(a?.fullName || a?.title || 'unnamed').trim() || 'unnamed', suite: anc.length ? anc.join(' > ') : file,
        file, duration_sec: safeSec(a?.duration, 1000, warnings), status, flaky: status === 'passed' && retries > 0, attempts: retries + 1, retries });
    }
  }
  return out;
}
function parseTrxDuration(raw, start, end, warnings) {
  const s = String(raw ?? '').trim(), m = s.match(/^(?:(\d+)\.)?(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)$/);
  if (m) return Number(m[1] ?? 0) * 86400 + Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]);
  if (s) return safeSec(s, 1, warnings);
  const d = start && end ? (Date.parse(end) - Date.parse(start)) / 1000 : NaN;
  return Number.isFinite(d) && d > 0 ? d : 0;
}
function parseTrxClean(clean, warnings = null) {
  if (!/<testrun(?=[\s/>])/i.test(clean)) fail('Malformed TRX XML: missing <TestRun> element');
  const defs = new Map(), rawRes = [], resStack = [];
  let rootOpen = 0, curDefId = '', m;
  TRX_TAG_RE.lastIndex = 0;
  while ((m = TRX_TAG_RE.exec(clean)) !== null) {
    const close = Boolean(m[1]), tag = m[2].toLowerCase(), attr = m[3] ?? '', self = Boolean(m[4]);
    if (tag === 'testrun') { if (!self && (rootOpen += close ? -1 : 1) < 0) fail('Malformed TRX XML: unexpected </TestRun>'); }
    else if (tag === 'unittest') curDefId = close ? '' : (self ? curDefId : (parseXmlAttrs(attr).id || '').toLowerCase());
    else if (tag === 'testmethod' && !close && curDefId) {
      const cls = (parseXmlAttrs(attr).classname || '').split(',')[0].trim();
      if (cls) defs.set(curDefId, cls);
    } else if (tag === 'unittestresult') {
      if (!close) {
        if (resStack.length) resStack.at(-1).hasChild = true;
        const a = parseXmlAttrs(attr);
        if (self) rawRes.push(a); else resStack.push({ a, hasChild: false });
      } else {
        if (!resStack.length) fail('Malformed TRX XML: unexpected </UnitTestResult>');
        const top = resStack.pop();
        if (!top.hasChild) rawRes.push(top.a);
      }
    }
  }
  if (rootOpen || resStack.length) fail('Malformed TRX XML: unclosed tag');
  return mergeRecords(rawRes.map((a) => {
    const name = a.testname || 'unnamed', head = name.split('(')[0], dot = head.lastIndexOf('.');
    const cls = defs.get((a.testid || '').toLowerCase()) || (dot > 0 ? head.slice(0, dot) : '') || 'default';
    const oc = (a.outcome || '').trim().toLowerCase();
    return { name, suite: cls, file: cls, duration_sec: parseTrxDuration(a.duration, a.starttime, a.endtime, warnings),
      status: TRX_PASS.has(oc) ? 'passed' : (TRX_FAIL.has(oc) ? 'failed' : 'skipped') };
  }));
}
export const parseTrxXml = (raw, warnings = null) => parseTrxClean(sanitizeXmlSource(raw, 'TRX'), warnings);

function splitGlob(pat) {
  const segs = toPosix(pat).split('/'), fw = segs.findIndex((s) => /[*?]/.test(s));
  const rawBase = fw > 0 ? segs.slice(0, fw).join('/') : '.';
  return { base: (rawBase === '' || /^[A-Za-z]:$/.test(rawBase)) ? `${rawBase}/` : rawBase, glob: segs.slice(Math.max(0, fw)).join('/') };
}
function expandPattern(pat, state, allowEmpty = false) {
  if (pat === '-' || !/[*?]/.test(pat) || existsSync(pat)) return [pat];
  const { base, glob } = splitGlob(pat), gMap = { '**/': '(?:.+/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };
  const re = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (t) => gMap[t])}$`);
  const hits = [], stack = [['', 0]];
  let overflow = false;
  while (stack.length && !overflow) {
    const [rel, d] = stack.pop();
    if (d > 8) continue;
    let ents;
    try { ents = readdirSync(rel ? path.join(base, rel) : base, { withFileTypes: true }); } catch { continue; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isSymbolicLink()) continue;
      const nx = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && (glob.includes('**') || glob.includes('/'))) stack.push([nx, d + 1]); }
      else if (e.isFile() && re.test(nx)) {
        if (hits.length >= MAX_FILES) { state.truncated = true; overflow = true; break; }
        hits.push(path.join(base, nx));
      }
    }
  }
  if (!hits.length && !allowEmpty) fail(`No files matched pattern: ${pat}`);
  return hits.sort();
}
function resolveTargets(rawInputs) {
  const state = { truncated: false }, seen = new Set(), targets = [];
  const expandOne = (raw) => {
    if (raw === '-' || existsSync(raw)) return [raw];
    if (!raw.includes(',')) return expandPattern(raw, state);
    if (/[*?]/.test(raw)) {
      const { base } = splitGlob(raw);
      if (base.includes(',') && existsSync(base)) return expandPattern(raw, state);
      const whole = expandPattern(raw, state, true);
      if (whole.length) return whole;
      const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 1 && parts.every((p) => existsSync(p) || /[*?]/.test(p))) return parts.flatMap((p) => expandPattern(p, state));
      fail(`No files matched pattern: ${raw}`);
    }
    const dir = path.dirname(raw);
    return dir.includes(',') && existsSync(dir) ? [raw] : raw.split(',').map((s) => s.trim()).filter(Boolean).flatMap((p) => expandPattern(p, state));
  };
  for (const it of rawInputs) for (const f of expandOne(it)) {
    const key = f === '-' ? '-' : (process.platform === 'win32' ? path.resolve(f).toLowerCase() : path.resolve(f));
    if (seen.has(key)) continue;
    seen.add(key);
    if (targets.length >= MAX_FILES) { state.truncated = true; break; }
    targets.push(f);
  }
  return { targets, truncated: state.truncated,
    warnings: state.truncated ? [`Input file cap reached (${MAX_FILES} files); remaining matched files were skipped.`] : [] };
}
function buildLptPreview(grouped, k) {
  const bins = Array.from({ length: k }, (_, i) => ({ shard: i + 1, total: 0, items: [] }));
  for (const g of grouped) {
    let b = 0;
    for (let i = 1; i < k; i += 1) if (bins[i].total < bins[b].total) b = i;
    bins[b].total += g.duration_sec; bins[b].items.push(truncDisp(g.name));
  }
  const totals = bins.map((b) => round2(b.total)), maxS = maxOf(totals, 0), minS = minOf(totals, 0);
  const meanS = totals.reduce((a, x) => a + x, 0) / k;
  return { shard_count: k, max_shard_sec: round2(maxS), min_shard_sec: round2(minS), mean_shard_sec: round2(meanS),
    imbalance_ratio: meanS > 0 ? roundTo(maxS / meanS, 4) : 1, shard_totals_sec: totals,
    shards: bins.map((b) => ({ shard: b.shard, total_sec: round2(b.total), item_count: b.items.length, items: b.items })) };
}
function detectFormat(tr) {
  if (tr.startsWith('<')) { const clean = sanitizeXmlSource(tr, 'XML'); return { mode: /<testrun(?=[\s/>])/i.test(clean) ? 'trx' : 'junit', clean }; }
  if (tr.startsWith('{')) {
    try {
      const pj = JSON.parse(tr);
      if (Array.isArray(pj?.results?.tests)) return { mode: 'ctrf', pj };
      if (Array.isArray(pj?.suites)) return { mode: 'playwright', pj };
      if (Array.isArray(pj?.testResults)) return { mode: 'vitest-json', pj };
      if (typeof pj?.Action === 'string') return { mode: 'go-json' };
      fail('Unrecognized JSON test report (expected CTRF, Playwright, Vitest/Jest, or go test -json)');
    } catch (err) {
      const nl = tr.indexOf('\n');
      if (nl > 0) try {
        const first = JSON.parse(tr.slice(0, nl).trim());
        if (first && typeof first === 'object' && !Array.isArray(first) && typeof first.Action === 'string') return { mode: 'go-json' };
      } catch { /* rethrow original JSON parse error */ }
      throw err;
    }
  }
  fail('Unrecognized report format (expected JUnit, TRX, CTRF, Playwright, Vitest/Jest, or go test -json)');
}
export function analyzeTestReports(inputs, opts = {}) {
  const { parser = 'auto', groupBy = 'file', top = 15, shards = null, provenance = 'Measured-Local', warnings: initW = [], truncated = false } = opts;
  if (!PARSERS.has(parser)) fail(`Invalid --parser: ${parser}`);
  const warnSet = new Set(initW), used = new Set(), all = [];
  for (const raw of inputs) {
    const tr = String(raw ?? '').replace(/^\uFEFF/, '').trim();
    if (!tr) fail('Empty test report input');
    const det = parser === 'auto' ? detectFormat(tr) : { mode: parser };
    used.add(det.mode);
    const parsed = det.mode === 'junit' ? (det.clean ? parseJunitClean(det.clean, warnSet) : parseJunitXml(tr, warnSet))
      : det.mode === 'trx' ? (det.clean ? parseTrxClean(det.clean, warnSet) : parseTrxXml(tr, warnSet))
      : det.mode === 'ctrf' ? parseCtrfJson(det.pj ?? tr, warnSet)
      : det.mode === 'playwright' ? parsePlaywrightJson(det.pj ?? tr, warnSet)
      : det.mode === 'vitest-json' ? parseVitestJson(det.pj ?? tr, warnSet) : parseGoTestJson(tr, warnSet);
    for (const t of parsed) all.push({ name: san(t.name, 0), suite: san(t.suite, 0), file: san(toPosix(t.file), 0),
      duration_sec: safeSec(t.duration_sec, 1, warnSet), status: t.status, flaky: Boolean(t.flaky), attempts: t.attempts ?? 1, retries: t.retries ?? 0 });
  }
  const byG = new Map();
  let passed = 0, failed = 0, skipped = 0;
  for (const t of all) {
    if (t.status === 'passed') passed += 1; else if (t.status === 'failed') failed += 1; else skipped += 1;
    const rk = groupBy === 'file' ? t.file : (groupBy === 'suite' ? t.suite : (t.suite !== 'default' ? `${t.suite} :: ${t.name}` : t.name));
    const key = san(rk, 0), cur = byG.get(key);
    if (!cur) byG.set(key, { name: key, file: t.file, suite: t.suite, test_count: 1, duration_sec: t.duration_sec });
    else { cur.test_count += 1; cur.duration_sec += t.duration_sec; }
  }
  const grouped = [...byG.values()].sort((a, b) => b.duration_sec - a.duration_sec || a.name.localeCompare(b.name));
  const totalDur = grouped.reduce((a, g) => a + g.duration_sec, 0), maxItem = grouped[0]?.duration_sec ?? 0;
  const dist = summarize(grouped.map((g) => g.duration_sec));
  const flaky = all.filter((t) => t.flaky).sort((a, b) => b.retries - a.retries || b.duration_sec - a.duration_sec || a.name.localeCompare(b.name))
    .map((t) => ({ ...t, name: truncDisp(t.name), suite: truncDisp(t.suite), file: truncDisp(t.file), duration_sec: roundTo(t.duration_sec, 3) }));
  return {
    schema_version: 1, provenance, untrusted_fields: ['name', 'suite', 'file'], group_by: groupBy,
    truncated: Boolean(truncated), warnings: [...warnSet],
    summary: { files_parsed: inputs.length, parser_used: used.size === 1 ? [...used][0] : 'mixed',
      total_tests: all.length, passed, failed, skipped, flaky_count: flaky.length,
      flake_rate_pct: all.length ? round2((flaky.length / all.length) * 100) : 0, total_duration_sec: round2(totalDur),
      max_item_sec: round2(maxItem), p50_sec: round2(dist.p50 ?? 0), p95_sec: round2(dist.p95 ?? 0), amdahl_min_wall_sec: round2(maxItem) },
    slowest_items: grouped.slice(0, top).map((g) => ({ name: truncDisp(g.name), file: truncDisp(g.file), suite: truncDisp(g.suite),
      test_count: g.test_count, duration_sec: round2(g.duration_sec), share_pct: totalDur > 0 ? round2((g.duration_sec / totalDur) * 100) : 0 })),
    flaky_tests: flaky, tasks_csv: grouped.map((g) => round2(g.duration_sec)).join(','),
    shard_preview: shards ? buildLptPreview(grouped, shards) : null,
  };
}
export function formatMd(res) {
  const s = res.summary, sp = res.shard_preview;
  const out = [`## Test Timing & Flake Analysis (\`${s.parser_used}\` · \`${res.provenance}\`)`,
    `- Files: **${s.files_parsed}** | Tests: **${s.total_tests}** (pass=${s.passed}, fail=${s.failed}, skip=${s.skipped}) | Flaky: **${s.flaky_count}** (${s.flake_rate_pct}%)`,
    `- Total: **${s.total_duration_sec}s** | Group: \`${res.group_by}\` | p50: **${s.p50_sec}s** | p95: **${s.p95_sec}s** | Amdahl: **${s.amdahl_min_wall_sec}s**`];
  if (res.slowest_items.length) out.push('', '| Item | Tests | Duration (s) | Share (%) |', '| :--- | ---: | ---: | ---: |',
    ...res.slowest_items.map((i) => `| ${escapeMd(i.name)} | ${i.test_count} | ${i.duration_sec} | ${i.share_pct}% |`));
  if (res.flaky_tests.length) out.push('', '### Flaky Tests', '| Test | Status | Retries | Duration (s) |', '| :--- | :--- | ---: | ---: |',
    ...res.flaky_tests.map((f) => `| ${escapeMd(f.name)} | ${f.status} | ${f.retries} | ${f.duration_sec} |`));
  if (sp) out.push('', `### LPT Shard Preview (${sp.shard_count} shards)`,
    `- Max: **${sp.max_shard_sec}s** | Min: **${sp.min_shard_sec}s** | Mean: **${sp.mean_shard_sec}s** | Imbalance: **${sp.imbalance_ratio}x**`,
    `- Totals (s): \`${sp.shard_totals_sec.join(', ')}\``);
  if (res.warnings?.length) out.push('', '### Warnings', ...res.warnings.map((w) => `- ${escapeMd(w)}`));
  return `${out.join('\n')}\n`;
}
function intFlag(raw, name, min, max) {
  const n = /^\d+$/.test(String(raw ?? '')) ? Number.parseInt(raw, 10) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) fail(`Invalid --${name}: ${raw} (expected ${min}..${max})`);
  return n;
}
function main(argv = process.argv.slice(2)) {
  const fmtHint = getFormatHint(argv);
  const optsSpec = {
    input: { type: 'string', multiple: true }, parser: { type: 'string', default: 'auto' }, 'group-by': { type: 'string', default: 'file' },
    top: { type: 'string', default: '15' }, shards: { type: 'string' }, provenance: { type: 'string', default: 'Measured-Local' },
    format: { type: 'string', default: 'json' }, help: { type: 'boolean', short: 'h', default: false },
  };
  try {
    const { values: v } = parseArgs({ args: argv, strict: true, options: optsSpec });
    if (v.help) { process.stdout.write(`${USAGE}\n`); return; }
    if (!PARSERS.has(v.parser)) fail(`Invalid --parser: ${v.parser}`);
    if (!['file', 'suite', 'test'].includes(v['group-by'])) fail(`Invalid --group-by: ${v['group-by']}`);
    if (!['json', 'md'].includes(v.format)) fail(`Invalid --format: ${v.format}`);
    if (!PROVENANCE_SET.has(v.provenance)) fail(`Invalid --provenance: ${v.provenance}`);
    const top = intFlag(v.top, 'top', 1, 500), shards = v.shards !== undefined ? intFlag(v.shards, 'shards', 1, 256) : null;
    const { targets, truncated, warnings } = resolveTargets(v.input ?? []);
    if (!targets.length) fail('Missing required --input <path|glob|->');
    const res = analyzeTestReports(targets.map((t) => readBoundedText(t, MAX_BYTES, { noSymlink: t !== '-' })),
      { parser: v.parser, groupBy: v['group-by'], top, shards, provenance: v.provenance, truncated, warnings });
    process.stdout.write(v.format === 'md' ? formatMd(res) : `${JSON.stringify(res, null, 2)}\n`);
  } catch (err) { emitCliError(err.message, fmtHint); process.exit(1); }
}
if (isMainModule(import.meta.url)) main();
