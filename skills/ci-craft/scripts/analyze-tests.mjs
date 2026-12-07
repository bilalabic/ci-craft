#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Zero-dep intra-job test timing & flake analyzer (JUnit XML, CTRF JSON, Playwright JSON).

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  emitCliError, escapeMd, getFormatHint, isMainModule,
  readBoundedText, round2, roundTo, sanitizeIdentifier, summarize, toPosix,
} from './lib/stats.mjs';

const USAGE = 'Usage: analyze-tests.mjs --input <path|glob|-> [--parser auto|junit|ctrf|playwright]\n'
  + '  [--group-by file|suite|test] [--top 15] [--shards <n>] [--provenance <label>] [--format json|md] [-h]';
const MAX_BYTES = 50 * 1024 * 1024;
const PROVENANCE_SET = new Set([
  'Measured-Local', 'Measured-CI-Live', 'Replayed-Trace-Fixture',
  'Static-Lint', 'Projected-Model', 'Longitudinal-External',
]);
const XML_ENT = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const FLAKY_RE = /<(?:flakyfailure|flakyerror|rerunfailure|rerunerror)\b/gi;
const TAG_RE = /<(\/)?(testsuites|testsuite|testcase)\b((?:[^>"'/]|\/(?!>)|"[^"]*"|'[^']*')*)(\/)?>/gi;
const countTok = (s, re) => s.match(re)?.length ?? 0;
const safeSec = (v, sc = 1) => {
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? '').replaceAll(',', ''));
  return Number.isFinite(n) && n > 0 ? n / sc : 0;
};
const unescapeXml = (s) => String(s ?? '').replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (m, hx, dc, nm) => {
  if (nm) return XML_ENT[nm.toLowerCase()] ?? m;
  const cp = Number.parseInt(hx ?? dc, hx ? 16 : 10);
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
});
function parseXmlAttrs(tag) {
  const a = Object.create(null);
  for (const m of tag.matchAll(/\b([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) a[m[1].toLowerCase()] = unescapeXml(m[2] ?? m[3] ?? '');
  return a;
}

export function parseJunitXml(raw) {
  const src = String(raw ?? '').replace(/^\uFEFF/, '').trim();
  if (!src.startsWith('<')) throw new Error('Malformed JUnit XML: must start with "<"');
  const noCdata = src.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  if (/<!\[CDATA\[/.test(noCdata)) throw new Error('Malformed JUnit XML: unclosed CDATA');
  const clean = noCdata.replace(/<!--[\s\S]*?-->/g, '');
  if (/<!--/.test(clean)) throw new Error('Malformed JUnit XML: unclosed comment');
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(clean)) {
    throw new Error('Malformed/unsafe JUnit XML: DOCTYPE/ENTITY declarations are not allowed');
  }
  if (!/<(?:testsuites|testsuite|testcase)\b/i.test(clean)) throw new Error('Malformed JUnit XML: no test elements');
  if (clean.lastIndexOf('<') > clean.lastIndexOf('>')) throw new Error('Malformed JUnit XML: truncated tag');
  const recs = [], stack = [];
  let open = null, rootOpen = 0, m;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(clean)) !== null) {
    const close = Boolean(m[1]), tag = m[2].toLowerCase(), attr = m[3] ?? '', self = Boolean(m[4]);
    if (tag === 'testsuites') { if (!self) rootOpen += close ? -1 : 1; continue; }
    if (tag === 'testsuite') {
      if (close) { if (!stack.length) throw new Error('Malformed JUnit XML: unexpected </testsuite>'); stack.pop(); }
      else if (!self) { const a = parseXmlAttrs(attr); stack.push({ name: a.name ?? '', file: a.file ?? '' }); }
      continue;
    }
    if (!close) {
      if (open) throw new Error('Malformed JUnit XML: nested <testcase>');
      const a = parseXmlAttrs(attr), cur = stack.at(-1) ?? { name: '', file: '' };
      const suite = a.classname || cur.name || 'default', file = a.file || cur.file || suite;
      const r = { name: a.name || 'unnamed', suite, file, duration_sec: safeSec(a.time), status: 'passed', ir: 0, at: TAG_RE.lastIndex };
      if (self) recs.push(r); else open = r;
    } else {
      if (!open) throw new Error('Malformed JUnit XML: unexpected </testcase>');
      const body = clean.slice(open.at, m.index);
      open.ir = countTok(body, FLAKY_RE);
      open.status = /<(?:failure|error)\b/i.test(body) ? 'failed' : (/<skipped\b/i.test(body) ? 'skipped' : 'passed');
      recs.push(open);
      open = null;
    }
  }
  if (open || stack.length || rootOpen) throw new Error('Malformed JUnit XML: unclosed tag');
  const merged = new Map();
  for (const r of recs) {
    const key = `${r.file}\0${r.suite}\0${r.name}`, p = merged.get(key);
    if (!p) merged.set(key, {
      name: r.name, suite: r.suite, file: r.file, duration_sec: r.duration_sec, status: r.status,
      hasFail: r.status === 'failed', hasPass: r.status === 'passed', flaky: r.ir > 0, attempts: 1 + r.ir, retries: r.ir,
    });
    else {
      p.duration_sec += r.duration_sec; p.attempts += 1 + r.ir; p.retries = p.attempts - 1;
      p.hasFail ||= r.status === 'failed'; p.hasPass ||= r.status === 'passed';
      p.flaky ||= r.ir > 0 || (p.hasFail && p.hasPass);
      p.status = p.hasPass ? 'passed' : (p.hasFail ? 'failed' : r.status);
    }
  }
  return [...merged.values()];
}

export function parseCtrfJson(raw) {
  const obj = typeof raw === 'string' ? JSON.parse(raw.replace(/^\uFEFF/, '')) : raw;
  if (!Array.isArray(obj?.results?.tests)) throw new Error('Invalid CTRF JSON: missing results.tests array');
  return obj.results.tests.map((t) => {
    const rs = String(t?.status ?? 'other').toLowerCase();
    const status = rs === 'passed' ? 'passed' : (rs === 'failed' ? 'failed' : 'skipped');
    const suite = Array.isArray(t?.suite) ? t.suite.join(' / ') : String(t?.suite || t?.filePath || 'default');
    const retries = Number.isFinite(Number(t?.retries)) ? Math.max(0, Math.floor(Number(t.retries))) : 0;
    return {
      name: String(t?.name || 'unnamed'), suite, file: String(t?.filePath || suite),
      duration_sec: safeSec(t?.duration, 1000), status,
      flaky: Boolean(t?.flaky) || (status === 'passed' && retries > 0), attempts: retries + 1, retries,
    };
  });
}

export function parsePlaywrightJson(raw) {
  const obj = typeof raw === 'string' ? JSON.parse(raw.replace(/^\uFEFF/, '')) : raw;
  if (!Array.isArray(obj?.suites)) throw new Error('Invalid Playwright JSON: missing suites array');
  const out = [];
  const walk = (s, pt, pf) => {
    const title = s?.title ? (pt ? `${pt} > ${s.title}` : String(s.title)) : pt;
    const sf = String(s?.file || pf || '');
    for (const sp of s?.specs ?? []) {
      const file = String(sp?.file || sf || title || 'default'), base = String(sp?.title || 'unnamed');
      for (const t of sp?.tests ?? []) {
        const res = Array.isArray(t?.results) ? t.results : [], sts = res.map((r) => String(r?.status ?? ''));
        const dur = res.reduce((a, r) => a + safeSec(r?.duration, 1000), 0);
        const hasF = sts.some((x) => x === 'failed' || x === 'timedOut' || x === 'interrupted');
        const hasP = sts.some((x) => x === 'passed'), ts = String(t?.status ?? '');
        const flaky = ts === 'flaky' || (hasF && hasP);
        const status = (ts === 'skipped' || (sts.length > 0 && sts.every((x) => x === 'skipped'))) ? 'skipped'
          : ((ts === 'expected' || flaky || hasP) ? 'passed' : ((ts === 'unexpected' || hasF || sp?.ok === false) ? 'failed' : 'passed'));
        const retries = res.reduce((mx, r) => Math.max(mx, Number.isFinite(r?.retry) ? r.retry : 0), Math.max(0, res.length - 1));
        out.push({
          name: t?.projectName ? `${base} [${t.projectName}]` : base, suite: title || file, file,
          duration_sec: dur, status, flaky, attempts: Math.max(1, res.length, retries + 1), retries,
        });
      }
    }
    for (const ch of s?.suites ?? []) walk(ch, title, sf);
  };
  for (const s of obj.suites) walk(s, '', '');
  return out;
}

function expandPattern(pat) {
  if (pat === '-' || !/[*?]/.test(pat) || existsSync(pat)) return [pat];
  const segs = toPosix(pat).split('/'), fw = segs.findIndex((s) => /[*?]/.test(s));
  const base = fw > 0 ? segs.slice(0, fw).join('/') : '.', glob = segs.slice(Math.max(0, fw)).join('/');
  const gMap = { '**/': '(?:.+/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };
  const re = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (t) => gMap[t])}$`);
  const hits = [], stack = [['', 0]];
  while (stack.length && hits.length < 200) {
    const [rel, d] = stack.pop();
    if (d > 8) continue;
    let ents;
    try { ents = readdirSync(rel ? path.join(base, rel) : base, { withFileTypes: true }); } catch { continue; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (hits.length >= 200) break;
      if (e.isSymbolicLink()) continue;
      const nx = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory() && (glob.includes('**') || glob.includes('/'))) stack.push([nx, d + 1]);
      else if (e.isFile() && re.test(nx)) hits.push(path.join(base, nx));
    }
  }
  if (!hits.length) throw new Error(`No files matched pattern: ${pat}`);
  return hits.sort();
}

function buildLptPreview(grouped, k) {
  const bins = Array.from({ length: k }, (_, i) => ({ shard: i + 1, total: 0, items: [] }));
  for (const g of grouped) {
    let b = 0;
    for (let i = 1; i < k; i += 1) if (bins[i].total < bins[b].total) b = i;
    bins[b].total += g.duration_sec; bins[b].items.push(g.name);
  }
  const totals = bins.map((b) => round2(b.total)), maxS = Math.max(...totals), minS = Math.min(...totals);
  const meanS = totals.reduce((a, x) => a + x, 0) / k;
  return {
    shard_count: k, max_shard_sec: round2(maxS), min_shard_sec: round2(minS), mean_shard_sec: round2(meanS),
    imbalance_ratio: meanS > 0 ? roundTo(maxS / meanS, 4) : 1, shard_totals_sec: totals,
    shards: bins.map((b) => ({
      shard: b.shard, total_sec: round2(b.total), item_count: b.items.length, items: b.items,
    })),
  };
}
export function analyzeTestReports(inputs, opts = {}) {
  const { parser = 'auto', groupBy = 'file', top = 15, shards = null, provenance = 'Measured-Local' } = opts;
  const used = new Set(), all = [];
  for (const raw of inputs) {
    const tr = String(raw ?? '').replace(/^\uFEFF/, '').trim();
    if (!tr) throw new Error('Empty test report input');
    let mode = parser, pj = null;
    if (mode === 'auto') {
      if (tr.startsWith('<')) mode = 'junit';
      else if (tr.startsWith('{')) {
        pj = JSON.parse(tr);
        mode = Array.isArray(pj?.results?.tests) ? 'ctrf' : (Array.isArray(pj?.suites) ? 'playwright' : '');
        if (!mode) throw new Error('Unrecognized JSON test report (expected CTRF or Playwright)');
      } else throw new Error('Unrecognized report format (expected JUnit XML, CTRF, or Playwright JSON)');
    }
    used.add(mode);
    const parsed = mode === 'junit' ? parseJunitXml(tr) : (mode === 'ctrf' ? parseCtrfJson(pj ?? tr) : parsePlaywrightJson(pj ?? tr));
    for (const t of parsed) all.push({
      name: sanitizeIdentifier(t.name, 80), suite: sanitizeIdentifier(t.suite, 80),
      file: sanitizeIdentifier(toPosix(t.file), 80), duration_sec: safeSec(t.duration_sec),
      status: t.status, flaky: Boolean(t.flaky), attempts: t.attempts ?? 1, retries: t.retries ?? 0,
    });
  }
  const byG = new Map();
  let passed = 0, failed = 0, skipped = 0;
  for (const t of all) {
    if (t.status === 'passed') passed += 1; else if (t.status === 'failed') failed += 1; else skipped += 1;
    const rk = groupBy === 'file' ? t.file : (groupBy === 'suite' ? t.suite : (t.suite !== 'default' ? `${t.suite} :: ${t.name}` : t.name));
    const key = sanitizeIdentifier(rk, 80), cur = byG.get(key);
    if (!cur) byG.set(key, { name: key, file: t.file, suite: t.suite, test_count: 1, duration_sec: t.duration_sec });
    else { cur.test_count += 1; cur.duration_sec += t.duration_sec; }
  }
  const grouped = [...byG.values()].sort((a, b) => b.duration_sec - a.duration_sec || a.name.localeCompare(b.name));
  const totalDur = grouped.reduce((a, g) => a + g.duration_sec, 0), maxItem = grouped[0]?.duration_sec ?? 0;
  const dist = summarize(grouped.map((g) => g.duration_sec));
  const flaky = all.filter((t) => t.flaky)
    .sort((a, b) => b.retries - a.retries || b.duration_sec - a.duration_sec || a.name.localeCompare(b.name))
    .map((t) => ({ ...t, duration_sec: roundTo(t.duration_sec, 3) }));
  return {
    schema_version: 1, provenance, untrusted_fields: ['name', 'suite', 'file'], group_by: groupBy,
    summary: {
      files_parsed: inputs.length, parser_used: used.size === 1 ? [...used][0] : 'mixed',
      total_tests: all.length, passed, failed, skipped, flaky_count: flaky.length,
      flake_rate_pct: all.length ? round2((flaky.length / all.length) * 100) : 0,
      total_duration_sec: round2(totalDur), max_item_sec: round2(maxItem),
      p50_sec: round2(dist.p50 ?? 0), p95_sec: round2(dist.p95 ?? 0), amdahl_min_wall_sec: round2(maxItem),
    },
    slowest_items: grouped.slice(0, top).map((g) => ({
      name: g.name, file: g.file, suite: g.suite, test_count: g.test_count,
      duration_sec: round2(g.duration_sec), share_pct: totalDur > 0 ? round2((g.duration_sec / totalDur) * 100) : 0,
    })),
    flaky_tests: flaky, tasks_csv: grouped.map((g) => round2(g.duration_sec)).join(','),
    shard_preview: shards ? buildLptPreview(grouped, shards) : null,
  };
}

function formatMd(res) {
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
  return `${out.join('\n')}\n`;
}
function intFlag(raw, name, min, max) {
  const n = /^\d+$/.test(String(raw ?? '')) ? Number.parseInt(raw, 10) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Invalid --${name}: ${raw} (expected ${min}..${max})`);
  return n;
}

function main(argv = process.argv.slice(2)) {
  const fmtHint = getFormatHint(argv);
  const optsSpec = {
    input: { type: 'string', multiple: true }, parser: { type: 'string', default: 'auto' },
    'group-by': { type: 'string', default: 'file' }, top: { type: 'string', default: '15' },
    shards: { type: 'string' }, provenance: { type: 'string', default: 'Measured-Local' },
    format: { type: 'string', default: 'json' }, help: { type: 'boolean', short: 'h', default: false },
  };
  try {
    const { values: v } = parseArgs({ args: argv, strict: true, options: optsSpec });
    if (v.help) { process.stdout.write(`${USAGE}\n`); return; }
    if (!['auto', 'junit', 'ctrf', 'playwright'].includes(v.parser)) throw new Error(`Invalid --parser: ${v.parser}`);
    if (!['file', 'suite', 'test'].includes(v['group-by'])) throw new Error(`Invalid --group-by: ${v['group-by']}`);
    if (!['json', 'md'].includes(v.format)) throw new Error(`Invalid --format: ${v.format}`);
    if (!PROVENANCE_SET.has(v.provenance)) throw new Error(`Invalid --provenance: ${v.provenance}`);
    const top = intFlag(v.top, 'top', 1, 500), shards = v.shards !== undefined ? intFlag(v.shards, 'shards', 1, 256) : null;
    const targets = (v.input ?? []).flatMap((it) => ((it === '-' || existsSync(it)) ? [it] : it.split(',').map((s) => s.trim()).filter(Boolean)).flatMap(expandPattern));
    if (!targets.length) throw new Error('Missing required --input <path|glob|->');
    const res = analyzeTestReports(targets.map((t) => readBoundedText(t, MAX_BYTES, { noSymlink: t !== '-' })),
      { parser: v.parser, groupBy: v['group-by'], top, shards, provenance: v.provenance });
    process.stdout.write(v.format === 'md' ? formatMd(res) : `${JSON.stringify(res, null, 2)}\n`);
  } catch (err) { emitCliError(err.message, fmtHint); process.exit(1); }
}
if (isMainModule(import.meta.url)) main();
