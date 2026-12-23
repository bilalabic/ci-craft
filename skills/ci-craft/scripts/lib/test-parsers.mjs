// SPDX-License-Identifier: Apache-2.0
// Zero-dep intra-job test timing & flake parser core (JUnit, TRX, CTRF, Playwright, Vitest/Jest, go test -json).

import { existsSync, lstatSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  emitCliError,
  escapeMd,
  getFormatHint,
  intervalUnionSeconds,
  maxOf,
  minOf,
  round2,
  roundTo,
  sanitizeIdentifier as san,
  summarize,
  toPosix,
} from './stats.mjs';

export const ANALYZE_USAGE = 'Usage: analyze-tests.mjs --input <path|glob|-> [--parser auto|junit|ctrf|playwright|go-json|vitest-json|trx]\n'
  + '  [--group-by file|suite|test] [--top 15] [--shards <n>] [--provenance <label>] [--format json|compact|md] [-h]';

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_FILES = 200;
const MAX_WARN = 50;
const WAIT_BUF = typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null;

const words = (s) => new Set(s.split(' '));
const SKIP_DIRS = words('node_modules .git');
const PARSERS = words('auto junit ctrf playwright go-json vitest-json trx');
const FORMATS = words('json compact md');
const PROVENANCE_SET = words('Measured-Local Measured-CI-Live Replayed-Trace-Fixture Static-Lint Projected-Model Longitudinal-External');
const TRX_PASS = words('passed passedbutrunaborted');
const TRX_FAIL = words('failed error timeout aborted disconnected');

const XML_ENT = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const GO_STATUS = { pass: 'passed', fail: 'failed', skip: 'skipped' };
const XML_SKIP_RE = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g;
const DOCTYPE_RE = /<!(?:DOCTYPE|ENTITY)\b/i;
const FLAKY_TAG_RE = /<(?:flakyfailure|flakyerror)(?=[\s/>])/gi;
const RERUN_TAG_RE = /<(?:rerunfailure|rerunerror)(?=[\s/>])/gi;
const FAIL_TAG_RE = /<(?:failure|error)(?=[\s/>])/i;
const SKIP_TAG_RE = /<skipped(?=[\s/>])/i;
const TAG_RE = /<(\/)?(testsuites|testsuite|testcase)(?=[\s/>])((?:[^>"'/]|\/(?!>)|"[^"]*"|'[^']*')*)(\/)?>/gi;
const TRX_TAG_RE = /<(\/)?(testrun|times|unittest|testmethod|unittestresult)(?=[\s/>])((?:[^>"'/]|\/(?!>)|"[^"]*"|'[^']*')*)(\/)?>/gi;
const AMBIG_COMMA_RE = /^[+-]?[1-9]\d{0,2},\d{3}$/;

const fail = (m) => { throw new Error(m); };
const countTok = (s, re) => s.match(re)?.length ?? 0;

function decodeUtf16Be(buf, offset) {
  const rem = buf.length - offset;
  const evenLen = rem - (rem % 2);
  const swapped = Buffer.allocUnsafe(evenLen);
  for (let i = 0; i < evenLen; i += 2) {
    swapped[i] = buf[offset + i + 1];
    swapped[i + 1] = buf[offset + i];
  }
  return swapped.toString('utf16le').replace(/^\uFEFF/, '');
}

// Decodes UTF-8 (with or without BOM) and UTF-16LE / UTF-16BE (with BOM or NUL-interleaved ASCII header).
export function decodeReportText(raw) {
  if (Buffer.isBuffer(raw) || raw instanceof Uint8Array) {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      return buf.subarray(3).toString('utf8');
    }
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
      const evenEnd = buf.length - ((buf.length - 2) % 2);
      return buf.subarray(2, evenEnd).toString('utf16le').replace(/^\uFEFF/, '');
    }
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      return decodeUtf16Be(buf, 2);
    }
    if (buf.length >= 4 && buf[0] !== 0 && buf[1] === 0 && buf[2] !== 0 && buf[3] === 0) {
      const evenEnd = buf.length - (buf.length % 2);
      return buf.subarray(0, evenEnd).toString('utf16le').replace(/^\uFEFF/, '');
    }
    if (buf.length >= 4 && buf[0] === 0 && buf[1] !== 0 && buf[2] === 0 && buf[3] !== 0) {
      return decodeUtf16Be(buf, 0);
    }
    return buf.toString('utf8').replace(/^\uFEFF/, '');
  }
  return String(raw ?? '').replace(/^\uFEFF/, '');
}

function readBoundedReportBuffer(target, maxBytes = MAX_BYTES, { noSymlink = false } = {}) {
  if (target === '-') {
    const chunks = [];
    const buf = Buffer.allocUnsafe(65536);
    let total = 0;
    let eagain = 0;
    for (;;) {
      let n = 0;
      try {
        n = readSync(0, buf, 0, buf.length, null);
      } catch (e) {
        if (e.code === 'EOF') break;
        if (e.code === 'EINTR') continue;
        if (e.code === 'EAGAIN' || e.code === 'EWOULDBLOCK') {
          if (++eagain > 1000) throw e;
          if (WAIT_BUF) Atomics.wait(WAIT_BUF, 0, 0, 2);
          continue;
        }
        throw e;
      }
      if (n === 0) break;
      eagain = 0;
      total += n;
      if (total > maxBytes) fail(`Stdin input exceeds ${maxBytes} byte limit`);
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks, total);
  }
  const st = noSymlink ? lstatSync(target) : statSync(target);
  if ((noSymlink && st.isSymbolicLink()) || !st.isFile()) fail(`Not a readable regular file: ${target}`);
  if (st.size > maxBytes) fail(`File exceeds ${maxBytes} byte limit: ${target}`);
  return readFileSync(target);
}

const parseJson = (r) => (typeof r === 'string' || Buffer.isBuffer(r) || r instanceof Uint8Array
  ? JSON.parse(decodeReportText(r))
  : r);

const normStatus = (v) => {
  const s = String(v ?? '').toLowerCase();
  return s === 'passed' ? 'passed' : (s === 'failed' ? 'failed' : 'skipped');
};

const addWarn = (w, m) => {
  if (w instanceof Set) { if (w.size < MAX_WARN) w.add(m); }
  else if (Array.isArray(w) && w.length < MAX_WARN && !w.includes(m)) w.push(m);
};

const truncDisp = (str, max = 80) => {
  const c = san(str, 0);
  const cps = [...c];
  const head = Math.min(35, Math.floor((max - 1) / 2));
  return cps.length <= max ? c : `${cps.slice(0, head).join('')}…${cps.slice(-(max - head - 1)).join('')}`;
};

function toEpochMs(v) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v <= 0) return null;
    if (v > 1e11) return v;
    if (v > 1e8) return v * 1000;
    return null;
  }
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t) return null;
    if (/^\d+(?:\.\d+)?$/.test(t)) return toEpochMs(Number(t));
    const ms = Date.parse(t);
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  return null;
}

function safeSec(v, sc = 1, warnings = null) {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v / sc : 0;
  const raw = String(v ?? '').trim();
  if (!raw) return 0;
  let s = raw;
  let ambig = false;
  if (s.includes(',')) {
    if (s.includes('.')) {
      s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replaceAll('.', '').replace(',', '.') : s.replaceAll(',', '');
    } else if (s.indexOf(',') !== s.lastIndexOf(',')) {
      s = s.replaceAll(',', '');
    } else {
      ambig = AMBIG_COMMA_RE.test(s);
      s = s.replace(',', '.');
    }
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
  for (const m of tag.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    a[m[1].toLowerCase()] = unescapeXml(m[2] ?? m[3] ?? '');
  }
  return a;
}

function sanitizeXmlSource(raw, label) {
  const src = decodeReportText(raw).trim();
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
    const ir = r.ir ?? 0;
    const hf = Boolean(r.hasFlakyTag);
    const p = merged.get(key);
    if (!p) {
      const hasFail = r.status === 'failed';
      const hasPass = r.status === 'passed';
      merged.set(key, {
        name: r.name,
        suite: r.suite,
        file: r.file,
        duration_sec: r.duration_sec,
        status: r.status,
        hasFail,
        hasPass,
        flaky: hf || (hasFail && hasPass),
        attempts: 1 + ir,
        retries: ir,
      });
    } else {
      p.duration_sec += r.duration_sec;
      p.attempts += 1 + ir;
      p.retries = p.attempts - 1;
      p.hasFail ||= r.status === 'failed';
      p.hasPass ||= r.status === 'passed';
      p.flaky ||= hf || (p.hasFail && p.hasPass);
      p.status = p.hasPass ? 'passed' : (p.hasFail ? 'failed' : r.status);
    }
  }
  return [...merged.values()];
}

function parseJunitWithMeta(clean, warnings = null) {
  if (!/<(?:testsuites|testsuite|testcase)(?=[\s/>])/i.test(clean)) fail('Malformed JUnit XML: no test elements');
  const recs = [];
  const stack = [];
  let open = null;
  let rootOpen = 0;
  let minStart = Infinity;
  let maxEnd = -Infinity;
  let m;
  TAG_RE.lastIndex = 0;
  while ((m = TAG_RE.exec(clean)) !== null) {
    const close = Boolean(m[1]);
    const tag = m[2].toLowerCase();
    const attr = m[3] ?? '';
    const self = Boolean(m[4]);
    if (tag === 'testsuites') {
      if (!close) {
        const a = parseXmlAttrs(attr);
        const s = toEpochMs(a.starttime ?? a.start);
        const e = toEpochMs(a.stoptime ?? a.endtime ?? a.stop);
        if (s !== null && e !== null && e > s) {
          minStart = Math.min(minStart, s);
          maxEnd = Math.max(maxEnd, e);
        }
      }
      if (!self && (rootOpen += close ? -1 : 1) < 0) fail('Malformed JUnit XML: unexpected </testsuites>');
    } else if (tag === 'testsuite') {
      if (close) {
        if (!stack.length) fail('Malformed JUnit XML: unexpected </testsuite>');
        stack.pop();
      } else {
        const a = parseXmlAttrs(attr);
        const s = toEpochMs(a.starttime ?? a.start);
        const e = toEpochMs(a.stoptime ?? a.endtime ?? a.stop);
        if (s !== null && e !== null && e > s) {
          minStart = Math.min(minStart, s);
          maxEnd = Math.max(maxEnd, e);
        }
        if (!self) {
          const par = stack.at(-1);
          stack.push({ name: a.name || par?.name || '', file: a.file || par?.file || '' });
        }
      }
    } else if (!close) {
      if (open) fail('Malformed JUnit XML: nested <testcase>');
      const a = parseXmlAttrs(attr);
      const cur = stack.at(-1) ?? { name: '', file: '' };
      const suite = a.classname || cur.name || 'default';
      const file = a.file || cur.file || suite;
      const r = {
        name: a.name || 'unnamed',
        suite,
        file,
        duration_sec: safeSec(a.time, 1, warnings),
        status: 'passed',
        ir: 0,
        hasFlakyTag: false,
        at: TAG_RE.lastIndex,
      };
      if (self) recs.push(r);
      else open = r;
    } else {
      if (!open) fail('Malformed JUnit XML: unexpected </testcase>');
      const body = clean.slice(open.at, m.index);
      const fc = countTok(body, FLAKY_TAG_RE);
      const rc = countTok(body, RERUN_TAG_RE);
      open.ir = fc + rc;
      open.hasFlakyTag = fc > 0;
      open.status = FAIL_TAG_RE.test(body) ? 'failed' : (SKIP_TAG_RE.test(body) ? 'skipped' : 'passed');
      recs.push(open);
      open = null;
    }
  }
  if (open || stack.length || rootOpen) fail('Malformed JUnit XML: unclosed tag');
  const wallInterval = Number.isFinite(minStart) && Number.isFinite(maxEnd) && maxEnd > minStart ? [minStart, maxEnd] : null;
  return { records: mergeRecords(recs), wallInterval, wallDurationSec: null };
}

export const parseJunitXml = (raw, warnings = null) =>
  parseJunitWithMeta(sanitizeXmlSource(raw, 'JUnit'), warnings).records;

function parseCtrfWithMeta(raw, warnings = null) {
  const obj = parseJson(raw);
  if (!Array.isArray(obj?.results?.tests)) fail('Invalid CTRF JSON: missing results.tests array');
  const sum = obj.results.summary;
  const startMs = toEpochMs(sum?.start ?? sum?.startTime);
  const stopMs = toEpochMs(sum?.stop ?? sum?.stopTime ?? sum?.end ?? sum?.endTime);
  let wallInterval = null;
  let wallDurationSec = null;
  if (startMs !== null && stopMs !== null && stopMs > startMs) {
    wallInterval = [startMs, stopMs];
  } else if (typeof sum?.duration === 'number' && Number.isFinite(sum.duration) && sum.duration > 0) {
    wallDurationSec = sum.duration / 1000;
  }

  const records = obj.results.tests.map((t) => {
    const status = normStatus(t?.status);
    const fp = String(t?.filePath ?? '').trim();
    const rs = Array.isArray(t?.suite)
      ? t.suite.map((x) => String(x ?? '').trim()).filter(Boolean).join(' / ')
      : String(t?.suite ?? '').trim();
    const suite = rs || fp || 'default';
    const nr = t?.retries !== '' && t?.retries != null ? Number(t.retries) : NaN;
    const retries = Math.max(
      0,
      Number.isFinite(nr) ? Math.floor(nr) : 0,
      Array.isArray(t?.retryAttempts) ? t.retryAttempts.length : 0,
    );
    return {
      name: String(t?.name || 'unnamed'),
      suite,
      file: fp || suite,
      duration_sec: safeSec(t?.duration, 1000, warnings),
      status,
      flaky: t?.flaky === true || (status === 'passed' && retries > 0),
      attempts: retries + 1,
      retries,
    };
  });
  return { records, wallInterval, wallDurationSec };
}

export const parseCtrfJson = (raw, warnings = null) => parseCtrfWithMeta(raw, warnings).records;

function parsePlaywrightWithMeta(raw, warnings = null) {
  const obj = parseJson(raw);
  if (!Array.isArray(obj?.suites)) fail('Invalid Playwright JSON: missing suites array');
  const out = [];
  const isFail = (x) => x === 'failed' || x === 'timedout' || x === 'interrupted';
  let minResStart = Infinity;
  let maxResEnd = -Infinity;

  const walk = (s, pt, pf) => {
    const title = s?.title ? (pt ? `${pt} > ${s.title}` : String(s.title)) : pt;
    const sf = String(s?.file || pf || '');
    for (const sp of s?.specs ?? []) {
      const file = String(sp?.file || sf || title || 'default');
      const base = String(sp?.title || 'unnamed');
      for (const t of sp?.tests ?? []) {
        const res = Array.isArray(t?.results) ? t.results : [];
        const sts = res.map((r) => String(r?.status ?? '').toLowerCase());
        let dur = 0;
        for (const r of res) {
          const dSec = safeSec(r?.duration, 1000, warnings);
          dur += dSec;
          const rs = toEpochMs(r?.startTime);
          const re = toEpochMs(r?.stopTime ?? r?.endTime) ?? (rs !== null && dSec > 0 ? rs + dSec * 1000 : null);
          if (rs !== null && re !== null && re > rs) {
            minResStart = Math.min(minResStart, rs);
            maxResEnd = Math.max(maxResEnd, re);
          }
        }
        const hasF = sts.some(isFail);
        const hasP = sts.some((x) => x === 'passed');
        const ts = String(t?.status ?? '').trim().toLowerCase();
        const last = sts.at(-1) ?? '';
        const status = ts === 'unexpected'
          ? 'failed'
          : (ts === 'expected' || ts === 'flaky')
            ? 'passed'
            : (ts === 'skipped' || !sts.length || sts.every((x) => x === 'skipped'))
              ? 'skipped'
              : isFail(last)
                ? 'failed'
                : last === 'passed'
                  ? 'passed'
                  : hasF
                    ? 'failed'
                    : hasP
                      ? 'passed'
                      : (sp?.ok === false ? 'failed' : 'skipped');
        const retries = res.reduce(
          (mx, r) => Math.max(mx, Number.isFinite(r?.retry) ? r.retry : 0),
          Math.max(0, res.length - 1),
        );
        out.push({
          name: t?.projectName ? `${base} [${t.projectName}]` : base,
          suite: title || file,
          file,
          duration_sec: dur,
          status,
          flaky: ts === 'flaky' || (hasF && hasP),
          attempts: Math.max(1, res.length, retries + 1),
          retries,
        });
      }
    }
    for (const ch of s?.suites ?? []) walk(ch, title, sf);
  };
  for (const s of obj.suites) walk(s, '', '');

  const st = obj.stats;
  const stStart = toEpochMs(st?.startTime ?? obj.startTime);
  const stEnd = toEpochMs(st?.stopTime ?? st?.endTime ?? obj.stopTime ?? obj.endTime);
  let wallInterval = null;
  let wallDurationSec = null;
  if (stStart !== null && stEnd !== null && stEnd > stStart) {
    wallInterval = [stStart, stEnd];
  } else if (typeof st?.duration === 'number' && Number.isFinite(st.duration) && st.duration > 0) {
    if (stStart !== null) wallInterval = [stStart, stStart + st.duration];
    else wallDurationSec = st.duration / 1000;
  } else if (Number.isFinite(minResStart) && Number.isFinite(maxResEnd) && maxResEnd > minResStart) {
    wallInterval = [minResStart, maxResEnd];
  }

  return { records: out, wallInterval, wallDurationSec };
}

export const parsePlaywrightJson = (raw, warnings = null) => parsePlaywrightWithMeta(raw, warnings).records;

function parseGoTestWithMeta(raw, warnings = null) {
  const lines = decodeReportText(raw).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) fail('Invalid go-json: empty input');
  const recs = [];
  let minTime = Infinity;
  let maxTime = -Infinity;
  for (let i = 0; i < lines.length; i += 1) {
    const ev = JSON.parse(lines[i]);
    if (!ev || typeof ev !== 'object' || Array.isArray(ev) || typeof ev.Action !== 'string') {
      fail(`Invalid go-json: line ${i + 1} missing Action`);
    }
    const ts = toEpochMs(ev.Time);
    if (ts !== null) {
      minTime = Math.min(minTime, ts);
      maxTime = Math.max(maxTime, ts);
    }
    const status = Object.hasOwn(GO_STATUS, ev.Action) ? GO_STATUS[ev.Action] : '';
    const testName = typeof ev.Test === 'string' ? ev.Test.trim() : '';
    if (!status || !testName) continue;
    const pkg = String(ev.Package || 'default').trim() || 'default';
    recs.push({ name: testName, suite: pkg, file: pkg, duration_sec: safeSec(ev.Elapsed, 1, warnings), status });
  }
  const wallInterval = Number.isFinite(minTime) && Number.isFinite(maxTime) && maxTime > minTime ? [minTime, maxTime] : null;
  return { records: mergeRecords(recs), wallInterval, wallDurationSec: null };
}

export const parseGoTestJson = (raw, warnings = null) => parseGoTestWithMeta(raw, warnings).records;

function parseVitestWithMeta(raw, warnings = null) {
  const obj = parseJson(raw);
  if (!Array.isArray(obj?.testResults)) fail('Invalid Vitest/Jest JSON: missing testResults array');
  const out = [];
  let minStart = toEpochMs(obj.startTime) ?? Infinity;
  let maxEnd = toEpochMs(obj.stopTime ?? obj.endTime) ?? -Infinity;
  for (const tr of obj.testResults) {
    const file = String(tr?.name || 'default').trim() || 'default';
    const tsStart = toEpochMs(tr?.startTime);
    const tsEnd = toEpochMs(tr?.endTime ?? tr?.stopTime);
    if (tsStart !== null && tsEnd !== null && tsEnd > tsStart) {
      minStart = Math.min(minStart, tsStart);
      maxEnd = Math.max(maxEnd, tsEnd);
    }
    for (const a of tr?.assertionResults ?? []) {
      const status = normStatus(a?.status);
      const anc = Array.isArray(a?.ancestorTitles) ? a.ancestorTitles.map((x) => String(x ?? '').trim()).filter(Boolean) : [];
      const inv = Number.isFinite(Number(a?.invocations)) ? Math.max(0, Math.floor(Number(a.invocations)) - 1) : 0;
      const retries = Math.max(Array.isArray(a?.retryReasons) ? a.retryReasons.length : 0, inv);
      out.push({
        name: String(a?.fullName || a?.title || 'unnamed').trim() || 'unnamed',
        suite: anc.length ? anc.join(' > ') : file,
        file,
        duration_sec: safeSec(a?.duration, 1000, warnings),
        status,
        flaky: status === 'passed' && retries > 0,
        attempts: retries + 1,
        retries,
      });
    }
  }
  const wallInterval = Number.isFinite(minStart) && Number.isFinite(maxEnd) && maxEnd > minStart ? [minStart, maxEnd] : null;
  return { records: out, wallInterval, wallDurationSec: null };
}

export const parseVitestJson = (raw, warnings = null) => parseVitestWithMeta(raw, warnings).records;

function parseTrxDuration(raw, start, end, warnings) {
  const s = String(raw ?? '').trim();
  const m = s.match(/^(?:(\d+)\.)?(\d{1,2}):(\d{2}):(\d{2}(?:\.\d+)?)$/);
  if (m) return Number(m[1] ?? 0) * 86400 + Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]);
  if (s) return safeSec(s, 1, warnings);
  const d = start && end ? (Date.parse(end) - Date.parse(start)) / 1000 : NaN;
  return Number.isFinite(d) && d > 0 ? d : 0;
}

function parseTrxWithMeta(clean, warnings = null) {
  if (!/<testrun(?=[\s/>])/i.test(clean)) fail('Malformed TRX XML: missing <TestRun> element');
  const defs = new Map();
  const rawRes = [];
  const resStack = [];
  let rootOpen = 0;
  let curDefId = '';
  let timesInterval = null;
  let minResStart = Infinity;
  let maxResEnd = -Infinity;
  let m;
  TRX_TAG_RE.lastIndex = 0;
  while ((m = TRX_TAG_RE.exec(clean)) !== null) {
    const close = Boolean(m[1]);
    const tag = m[2].toLowerCase();
    const attr = m[3] ?? '';
    const self = Boolean(m[4]);
    if (tag === 'testrun') {
      if (!close) {
        const a = parseXmlAttrs(attr);
        const s = toEpochMs(a.starttime ?? a.start);
        const e = toEpochMs(a.stoptime ?? a.endtime ?? a.finish ?? a.stop);
        if (s !== null && e !== null && e > s) timesInterval = [s, e];
      }
      if (!self && (rootOpen += close ? -1 : 1) < 0) fail('Malformed TRX XML: unexpected </TestRun>');
    } else if (tag === 'times' && !close) {
      const a = parseXmlAttrs(attr);
      const s = toEpochMs(a.start ?? a.starttime ?? a.queuing ?? a.creation);
      const e = toEpochMs(a.finish ?? a.stoptime ?? a.endtime ?? a.stop);
      if (s !== null && e !== null && e > s) timesInterval = [s, e];
    } else if (tag === 'unittest') {
      curDefId = close ? '' : (self ? curDefId : (parseXmlAttrs(attr).id || '').toLowerCase());
    } else if (tag === 'testmethod' && !close && curDefId) {
      const cls = (parseXmlAttrs(attr).classname || '').split(',')[0].trim();
      if (cls) defs.set(curDefId, cls);
    } else if (tag === 'unittestresult') {
      if (!close) {
        if (resStack.length) resStack.at(-1).hasChild = true;
        const a = parseXmlAttrs(attr);
        if (self) rawRes.push(a);
        else resStack.push({ a, hasChild: false });
      } else {
        if (!resStack.length) fail('Malformed TRX XML: unexpected </UnitTestResult>');
        const top = resStack.pop();
        if (!top.hasChild) rawRes.push(top.a);
      }
    }
  }
  if (rootOpen || resStack.length) fail('Malformed TRX XML: unclosed tag');

  const records = mergeRecords(rawRes.map((a) => {
    const name = a.testname || 'unnamed';
    const head = name.split('(')[0];
    const dot = head.lastIndexOf('.');
    const cls = defs.get((a.testid || '').toLowerCase()) || (dot > 0 ? head.slice(0, dot) : '') || 'default';
    const oc = (a.outcome || '').trim().toLowerCase();
    const rs = toEpochMs(a.starttime);
    const re = toEpochMs(a.endtime ?? a.stoptime);
    if (rs !== null && re !== null && re > rs) {
      minResStart = Math.min(minResStart, rs);
      maxResEnd = Math.max(maxResEnd, re);
    }
    return {
      name,
      suite: cls,
      file: cls,
      duration_sec: parseTrxDuration(a.duration, a.starttime, a.endtime ?? a.stoptime, warnings),
      status: TRX_PASS.has(oc) ? 'passed' : (TRX_FAIL.has(oc) ? 'failed' : 'skipped'),
    };
  }));

  const wallInterval = timesInterval
    ?? (Number.isFinite(minResStart) && Number.isFinite(maxResEnd) && maxResEnd > minResStart ? [minResStart, maxResEnd] : null);
  return { records, wallInterval, wallDurationSec: null };
}

export const parseTrxXml = (raw, warnings = null) =>
  parseTrxWithMeta(sanitizeXmlSource(raw, 'TRX'), warnings).records;

function splitGlob(pat) {
  const segs = toPosix(pat).split('/');
  const fw = segs.findIndex((s) => /[*?]/.test(s));
  const rawBase = fw > 0 ? segs.slice(0, fw).join('/') : '.';
  return {
    base: (rawBase === '' || /^[A-Za-z]:$/.test(rawBase)) ? `${rawBase}/` : rawBase,
    glob: segs.slice(Math.max(0, fw)).join('/'),
  };
}

function expandPattern(pat, state, allowEmpty = false) {
  if (pat === '-' || !/[*?]/.test(pat) || existsSync(pat)) return [pat];
  const { base, glob } = splitGlob(pat);
  const gMap = { '**/': '(?:.+/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };
  const re = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/|\*\*|\*|\?/g, (t) => gMap[t])}$`);
  const hits = [];
  const stack = [['', 0]];
  let overflow = false;
  while (stack.length && !overflow) {
    const [rel, d] = stack.pop();
    if (d > 8) continue;
    let ents;
    try { ents = readdirSync(rel ? path.join(base, rel) : base, { withFileTypes: true }); } catch { continue; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isSymbolicLink()) continue;
      const nx = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && (glob.includes('**') || glob.includes('/'))) stack.push([nx, d + 1]);
      } else if (e.isFile() && re.test(nx)) {
        if (hits.length >= MAX_FILES) { state.truncated = true; overflow = true; break; }
        hits.push(path.join(base, nx));
      }
    }
  }
  if (!hits.length && !allowEmpty) fail(`No files matched pattern: ${pat}`);
  return hits.sort();
}

function resolveTargets(rawInputs) {
  const state = { truncated: false };
  const seen = new Set();
  const targets = [];
  const expandOne = (raw) => {
    if (raw === '-' || existsSync(raw)) return [raw];
    if (!raw.includes(',')) return expandPattern(raw, state);
    if (/[*?]/.test(raw)) {
      const { base } = splitGlob(raw);
      if (base.includes(',') && existsSync(base)) return expandPattern(raw, state);
      const whole = expandPattern(raw, state, true);
      if (whole.length) return whole;
      const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 1 && parts.every((p) => existsSync(p) || /[*?]/.test(p))) {
        return parts.flatMap((p) => expandPattern(p, state));
      }
      fail(`No files matched pattern: ${raw}`);
    }
    const dir = path.dirname(raw);
    return dir.includes(',') && existsSync(dir)
      ? [raw]
      : raw.split(',').map((s) => s.trim()).filter(Boolean).flatMap((p) => expandPattern(p, state));
  };
  for (const it of rawInputs) {
    for (const f of expandOne(it)) {
      const key = f === '-' ? '-' : (process.platform === 'win32' ? path.resolve(f).toLowerCase() : path.resolve(f));
      if (seen.has(key)) continue;
      seen.add(key);
      if (targets.length >= MAX_FILES) { state.truncated = true; break; }
      targets.push(f);
    }
  }
  return {
    targets,
    truncated: state.truncated,
    warnings: state.truncated ? [`Input file cap reached (${MAX_FILES} files); remaining matched files were skipped.`] : [],
  };
}

function buildLptPreview(grouped, k) {
  const bins = Array.from({ length: k }, (_, i) => ({ shard: i + 1, total: 0, items: [] }));
  for (const g of grouped) {
    let b = 0;
    for (let i = 1; i < k; i += 1) if (bins[i].total < bins[b].total) b = i;
    bins[b].total += g.duration_sec;
    bins[b].items.push(truncDisp(g.name));
  }
  const totals = bins.map((b) => round2(b.total));
  const maxS = maxOf(totals, 0);
  const minS = minOf(totals, 0);
  const meanS = totals.reduce((a, x) => a + x, 0) / k;
  return {
    shard_count: k,
    max_shard_sec: round2(maxS),
    min_shard_sec: round2(minS),
    mean_shard_sec: round2(meanS),
    imbalance_ratio: meanS > 0 ? roundTo(maxS / meanS, 4) : 1,
    shard_totals_sec: totals,
    shards: bins.map((b) => ({
      shard: b.shard,
      total_sec: round2(b.total),
      item_count: b.items.length,
      items: b.items,
    })),
  };
}

function detectFormat(tr) {
  if (tr.startsWith('<')) {
    const clean = sanitizeXmlSource(tr, 'XML');
    return { mode: /<testrun(?=[\s/>])/i.test(clean) ? 'trx' : 'junit', clean };
  }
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
      if (nl > 0) {
        try {
          const first = JSON.parse(tr.slice(0, nl).trim());
          if (first && typeof first === 'object' && !Array.isArray(first) && typeof first.Action === 'string') {
            return { mode: 'go-json' };
          }
        } catch {
          // Rethrow original JSON parse error below.
        }
      }
      throw err;
    }
  }
  fail('Unrecognized report format (expected JUnit, TRX, CTRF, Playwright, Vitest/Jest, or go test -json)');
}

export function analyzeTestReports(inputs, opts = {}) {
  const {
    parser = 'auto',
    groupBy = 'file',
    top = 15,
    shards = null,
    provenance = 'Measured-Local',
    warnings: initW = [],
    truncated = false,
  } = opts;
  if (!PARSERS.has(parser)) fail(`Invalid --parser: ${parser}`);
  const warnSet = new Set(initW);
  const used = new Set();
  const all = [];
  const wallIntervals = [];
  let wallExtraSec = 0;
  let filesWithWall = 0;

  for (const raw of inputs) {
    const tr = decodeReportText(raw).trim();
    if (!tr) fail('Empty test report input');
    const det = parser === 'auto' ? detectFormat(tr) : { mode: parser };
    used.add(det.mode);
    const meta = det.mode === 'junit'
      ? parseJunitWithMeta(det.clean ?? sanitizeXmlSource(tr, 'JUnit'), warnSet)
      : det.mode === 'trx'
        ? parseTrxWithMeta(det.clean ?? sanitizeXmlSource(tr, 'TRX'), warnSet)
        : det.mode === 'ctrf'
          ? parseCtrfWithMeta(det.pj ?? tr, warnSet)
          : det.mode === 'playwright'
            ? parsePlaywrightWithMeta(det.pj ?? tr, warnSet)
            : det.mode === 'vitest-json'
              ? parseVitestWithMeta(det.pj ?? tr, warnSet)
              : parseGoTestWithMeta(tr, warnSet);

    if (meta.wallInterval) {
      wallIntervals.push(meta.wallInterval);
      filesWithWall += 1;
    } else if (meta.wallDurationSec !== null && meta.wallDurationSec > 0) {
      wallExtraSec += meta.wallDurationSec;
      filesWithWall += 1;
    }

    for (const t of meta.records) {
      all.push({
        name: san(t.name, 0),
        suite: san(t.suite, 0),
        file: san(toPosix(t.file), 0),
        duration_sec: safeSec(t.duration_sec, 1, warnSet),
        status: t.status,
        flaky: Boolean(t.flaky),
        attempts: t.attempts ?? 1,
        retries: t.retries ?? 0,
      });
    }
  }

  const byG = new Map();
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const t of all) {
    if (t.status === 'passed') passed += 1;
    else if (t.status === 'failed') failed += 1;
    else skipped += 1;
    const rk = groupBy === 'file'
      ? t.file
      : (groupBy === 'suite' ? t.suite : (t.suite !== 'default' ? `${t.suite} :: ${t.name}` : t.name));
    const key = san(rk, 0);
    const cur = byG.get(key);
    if (!cur) byG.set(key, { name: key, file: t.file, suite: t.suite, test_count: 1, duration_sec: t.duration_sec });
    else { cur.test_count += 1; cur.duration_sec += t.duration_sec; }
  }

  const grouped = [...byG.values()].sort((a, b) => b.duration_sec - a.duration_sec || a.name.localeCompare(b.name));
  const totalDur = grouped.reduce((a, g) => a + g.duration_sec, 0);
  const maxItem = grouped[0]?.duration_sec ?? 0;
  const dist = summarize(grouped.map((g) => g.duration_sec));
  const flaky = all
    .filter((t) => t.flaky)
    .sort((a, b) => b.retries - a.retries || b.duration_sec - a.duration_sec || a.name.localeCompare(b.name))
    .map((t) => ({
      ...t,
      name: truncDisp(t.name),
      suite: truncDisp(t.suite),
      file: truncDisp(t.file),
      duration_sec: roundTo(t.duration_sec, 3),
    }));

  const rawWall = filesWithWall > 0 && filesWithWall === inputs.length
    ? intervalUnionSeconds(wallIntervals) + wallExtraSec
    : 0;
  const parallelWallHintSec = rawWall > 0 ? round2(rawWall) : null;
  const amdahlMaxSpeedup = maxItem > 0 ? round2(totalDur / maxItem) : null;

  return {
    schema_version: 1,
    provenance,
    untrusted_fields: ['name', 'suite', 'file'],
    group_by: groupBy,
    truncated: Boolean(truncated),
    warnings: [...warnSet],
    parallel_wall_hint_sec: parallelWallHintSec,
    summary: {
      files_parsed: inputs.length,
      parser_used: used.size === 1 ? [...used][0] : 'mixed',
      total_tests: all.length,
      passed,
      failed,
      skipped,
      flaky_count: flaky.length,
      flake_rate_pct: all.length ? round2((flaky.length / all.length) * 100) : 0,
      total_duration_sec: round2(totalDur),
      parallel_wall_hint_sec: parallelWallHintSec,
      max_item_sec: round2(maxItem),
      p50_sec: round2(dist.p50 ?? 0),
      p95_sec: round2(dist.p95 ?? 0),
      amdahl_min_wall_sec: round2(maxItem),
      amdahl_max_speedup: amdahlMaxSpeedup,
    },
    slowest_items: grouped.slice(0, top).map((g) => ({
      name: truncDisp(g.name),
      file: truncDisp(g.file),
      suite: truncDisp(g.suite),
      test_count: g.test_count,
      duration_sec: round2(g.duration_sec),
      share_pct: totalDur > 0 ? round2((g.duration_sec / totalDur) * 100) : 0,
    })),
    flaky_tests: flaky,
    tasks_csv: grouped.map((g) => round2(g.duration_sec)).join(','),
    shard_preview: shards ? buildLptPreview(grouped, shards) : null,
  };
}

export function formatCompact(res) {
  const sp = res.shard_preview;
  const payload = {
    schema_version: res.schema_version,
    provenance: res.provenance,
    group_by: res.group_by,
    truncated: res.truncated,
    parallel_wall_hint_sec: res.parallel_wall_hint_sec ?? res.summary?.parallel_wall_hint_sec ?? null,
    summary: res.summary,
    slowest_items: res.slowest_items,
    flaky_tests: res.flaky_tests,
    tasks_csv: res.tasks_csv,
    shard_preview: sp
      ? {
          shard_count: sp.shard_count,
          max_shard_sec: sp.max_shard_sec,
          min_shard_sec: sp.min_shard_sec,
          mean_shard_sec: sp.mean_shard_sec,
          imbalance_ratio: sp.imbalance_ratio,
          shard_totals_sec: sp.shard_totals_sec,
        }
      : null,
    warnings: res.warnings ?? [],
  };
  return `${JSON.stringify(payload)}\n`;
}

export function formatMd(res) {
  const s = res.summary;
  const sp = res.shard_preview;
  const wallHint = s.parallel_wall_hint_sec !== null && s.parallel_wall_hint_sec !== undefined
    ? ` (wall hint: **${s.parallel_wall_hint_sec}s**)`
    : '';
  const maxSpd = s.amdahl_max_speedup !== null && s.amdahl_max_speedup !== undefined
    ? `${s.amdahl_max_speedup}x`
    : 'n/a';
  const out = [
    `## Test Timing & Flake Analysis (\`${s.parser_used}\` · \`${res.provenance}\`)`,
    `- Files: **${s.files_parsed}** | Tests: **${s.total_tests}** `
      + `(pass=${s.passed}, fail=${s.failed}, skip=${s.skipped}) `
      + `| Flaky: **${s.flaky_count}** (${s.flake_rate_pct}%)`,
    `- Total: **${s.total_duration_sec}s**${wallHint} | Group: \`${res.group_by}\` `
      + `| p50: **${s.p50_sec}s** | p95: **${s.p95_sec}s** `
      + `| Amdahl: **${s.amdahl_min_wall_sec}s** (\`amdahl_max_speedup\`: **${maxSpd}**)`,
    `- \`tasks_csv\`: \`${res.tasks_csv || 'none'}\``,
  ];
  if (res.slowest_items.length) {
    out.push(
      '',
      '| Item | Tests | Duration (s) | Share (%) |',
      '| :--- | ---: | ---: | ---: |',
      ...res.slowest_items.map((i) => `| ${escapeMd(i.name)} | ${i.test_count} | ${i.duration_sec} | ${i.share_pct}% |`),
    );
  }
  if (res.flaky_tests.length) {
    out.push(
      '',
      '### Flaky Tests',
      '| Test | Status | Retries | Duration (s) |',
      '| :--- | :--- | ---: | ---: |',
      ...res.flaky_tests.map((f) => `| ${escapeMd(f.name)} | ${f.status} | ${f.retries} | ${f.duration_sec} |`),
    );
  }
  if (sp) {
    out.push(
      '',
      `### LPT Shard Preview (${sp.shard_count} shards)`,
      `- Max: **${sp.max_shard_sec}s** | Min: **${sp.min_shard_sec}s** | Mean: **${sp.mean_shard_sec}s** | Imbalance: **${sp.imbalance_ratio}x**`,
      `- Totals (s): \`${sp.shard_totals_sec.join(', ')}\``,
    );
  }
  if (res.warnings?.length) {
    out.push('', '### Warnings', ...res.warnings.map((w) => `- ${escapeMd(w)}`));
  }
  return `${out.join('\n')}\n`;
}

function intFlag(raw, name, min, max) {
  const n = /^\d+$/.test(String(raw ?? '')) ? Number.parseInt(raw, 10) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) fail(`Invalid --${name}: ${raw} (expected ${min}..${max})`);
  return n;
}

export function runAnalyzeCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const fmtHint = getFormatHint(argv);
  const optsSpec = {
    input: { type: 'string', multiple: true },
    parser: { type: 'string', default: 'auto' },
    'group-by': { type: 'string', default: 'file' },
    top: { type: 'string', default: '15' },
    shards: { type: 'string' },
    provenance: { type: 'string', default: 'Measured-Local' },
    format: { type: 'string', default: 'json' },
    help: { type: 'boolean', short: 'h', default: false },
  };
  try {
    const { values: v } = parseArgs({ args: argv, strict: true, options: optsSpec });
    if (v.help) {
      stdout.write(`${ANALYZE_USAGE}\n`);
      return 0;
    }
    if (!PARSERS.has(v.parser)) fail(`Invalid --parser: ${v.parser}`);
    if (!['file', 'suite', 'test'].includes(v['group-by'])) fail(`Invalid --group-by: ${v['group-by']}`);
    if (!FORMATS.has(v.format)) fail(`Invalid --format: ${v.format}`);
    if (!PROVENANCE_SET.has(v.provenance)) fail(`Invalid --provenance: ${v.provenance}`);
    const top = intFlag(v.top, 'top', 1, 500);
    const shards = v.shards !== undefined ? intFlag(v.shards, 'shards', 1, 256) : null;
    const { targets, truncated, warnings } = resolveTargets(v.input ?? []);
    if (!targets.length) fail('Missing required --input <path|glob|->');
    const rawBuffers = targets.map((t) => readBoundedReportBuffer(t, MAX_BYTES, { noSymlink: t !== '-' }));
    const res = analyzeTestReports(rawBuffers, {
      parser: v.parser,
      groupBy: v['group-by'],
      top,
      shards,
      provenance: v.provenance,
      truncated,
      warnings,
    });
    const rendered = v.format === 'md'
      ? formatMd(res)
      : v.format === 'compact'
        ? formatCompact(res)
        : `${JSON.stringify(res, null, 2)}\n`;
    stdout.write(rendered);
    return 0;
  } catch (err) {
    if (io.stderr) {
      const msg = san(err.message, 500);
      const out = fmtHint === 'json' ? JSON.stringify({ schema_version: 1, error: msg }) : `Error: ${escapeMd(msg)}`;
      io.stderr.write(`${out}\n`);
    } else {
      emitCliError(err.message, fmtHint);
    }
    return 1;
  }
}
