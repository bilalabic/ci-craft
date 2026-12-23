// SPDX-License-Identifier: Apache-2.0
// Pure deterministic statistics, bounded reads & identifier sanitization (zero deps).

import { lstatSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MD_ESC = {
  '\\': '\\\\', '`': '\\`', '|': '\\|', '<': '&lt;', '>': '&gt;', '[': '\\[', ']': '\\]', '*': '\\*', '_': '\\_',
};
const WAIT_BUF = typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null;
const UTF16LE_DEC = new TextDecoder('utf-16le', { ignoreBOM: true });
const UTF16BE_DEC = new TextDecoder('utf-16be', { ignoreBOM: true });

export function roundTo(value, decimals = 2) {
  if (!Number.isFinite(value)) return 0;
  const f = 10 ** decimals, eps = decimals <= 10 ? Math.sign(value) * 1e-12 : 0, r = Math.round((value + eps) * f) / f;
  return Object.is(r, -0) ? 0 : r;
}
export const round2 = (value) => roundTo(value, 2);
export const toPosix = (filePath) => String(filePath).replaceAll('\\', '/');
export const escapeMd = (str) => String(str ?? '').replace(/[\\`|<>\[\]*_]/g, (c) => MD_ESC[c]);

export function billWholeMinutes(durationSec) {
  return Number.isFinite(durationSec) && durationSec > 1e-9 ? Math.ceil((durationSec - 1e-9) / 60) : 0;
}

export function maxOf(arr, fallback = -Infinity) {
  if (!arr || !arr.length) return fallback;
  let m = -Infinity;
  for (let i = 0; i < arr.length; i += 1) { if (Number.isNaN(arr[i])) return NaN; if (arr[i] > m) m = arr[i]; }
  return m;
}
export function minOf(arr, fallback = Infinity) {
  if (!arr || !arr.length) return fallback;
  let m = Infinity;
  for (let i = 0; i < arr.length; i += 1) { if (Number.isNaN(arr[i])) return NaN; if (arr[i] < m) m = arr[i]; }
  return m;
}

export function decodeTextBuffer(buf) {
  if (buf === null || buf === undefined) return '';
  if (typeof buf === 'string') return buf.charCodeAt(0) === 0xfeff ? buf.slice(1) : buf;
  const b = Buffer.isBuffer(buf)
    ? buf
    : (buf instanceof Uint8Array ? Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength) : Buffer.from(String(buf), 'utf8'));
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.subarray(3).toString('utf8');
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return UTF16LE_DEC.decode(b.subarray(2));
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return UTF16BE_DEC.decode(b.subarray(2));
  return b.toString('utf8');
}

function readBoundedStdin(maxBytes) {
  const chunks = [], buf = Buffer.allocUnsafe(65536);
  let total = 0, eagain = 0;
  for (;;) {
    let n = 0;
    try { n = readSync(0, buf, 0, buf.length, null); } catch (e) {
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
    if (total > maxBytes) throw new Error(`Stdin input exceeds ${maxBytes} byte limit`);
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return decodeTextBuffer(Buffer.concat(chunks, total));
}

export function readBoundedText(filePath, maxBytes = 10 * 1024 * 1024, opts = {}) {
  const { silent = false, noSymlink = false } = opts;
  try {
    if (filePath === '-') return readBoundedStdin(maxBytes);
    const st = noSymlink ? lstatSync(filePath) : statSync(filePath);
    if ((noSymlink && st.isSymbolicLink()) || !st.isFile()) {
      if (silent) return '';
      throw new Error(`Not a readable regular file: ${filePath}`);
    }
    if (st.size > maxBytes) {
      if (silent) return '';
      throw new Error(`File exceeds ${maxBytes} byte limit: ${filePath}`);
    }
    return decodeTextBuffer(readFileSync(filePath));
  } catch (err) { if (silent) return ''; throw err; }
}

export function isMainModule(metaUrl) {
  const entry = process.argv[1];
  if (!entry) return false;
  try { return metaUrl === pathToFileURL(realpathSync(entry)).href; }
  catch { return metaUrl === pathToFileURL(entry).href; }
}

export function getFormatHint(argv) {
  let fmt = 'json';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--format' && i + 1 < argv.length) fmt = argv[++i] === 'md' ? 'md' : 'json';
    else if (argv[i].startsWith('--format=')) fmt = argv[i].slice(9) === 'md' ? 'md' : 'json';
  }
  return fmt;
}

export function emitCliError(message, format = 'json') {
  const msg = sanitizeIdentifier(message, 500);
  const out = format === 'json' ? JSON.stringify({ schema_version: 1, error: msg }) : `Error: ${escapeMd(msg)}`;
  process.stderr.write(`${out}\n`);
}

const finiteSorted = (vals) => (Array.isArray(vals) ? vals : [])
  .filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);

// Linear interpolation matching standard R-7 / Excel PERCENTILE.INC.
export function percentile(sorted, p) {
  if (!Array.isArray(sorted) || !sorted.length || !Number.isFinite(p)) return null;
  if (sorted.length === 1) return sorted[0];
  const idx = (Math.max(0, Math.min(100, p)) / 100) * (sorted.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export const median = (values) => percentile(finiteSorted(values), 50);
export function iqr(values) {
  const s = finiteSorted(values);
  return s.length ? percentile(s, 75) - percentile(s, 25) : null;
}
export function mad(values) {
  const s = finiteSorted(values);
  if (!s.length) return null;
  const med = percentile(s, 50);
  return percentile(s.map((v) => Math.abs(v - med)).sort((a, b) => a - b), 50);
}

export function summarize(values) {
  const s = finiteSorted(values), n = s.length;
  if (!n) return {
    n: 0, min: null, p25: null, p50: null, p75: null, p90: null, p95: null, max: null,
    iqr: null, mad: null, low_sample_warning: true, p95_unreliable: true,
  };
  const p25 = percentile(s, 25), p50 = percentile(s, 50), p75 = percentile(s, 75);
  const devs = s.map((v) => Math.abs(v - p50)).sort((a, b) => a - b);
  return {
    n, min: roundTo(s[0], 4), p25: roundTo(p25, 4), p50: roundTo(p50, 4), p75: roundTo(p75, 4),
    p90: roundTo(percentile(s, 90), 4), p95: roundTo(percentile(s, 95), 4), max: roundTo(s[n - 1], 4),
    iqr: roundTo(p75 - p25, 4), mad: roundTo(percentile(devs, 50), 4),
    low_sample_warning: n < 10, p95_unreliable: n < 20,
  };
}

// Abramowitz & Stegun 7.1.26 complementary error function (|err| <= 1.5e-7).
function erfc(x) {
  const ax = Math.abs(x), t = 1 / (1 + 0.3275911 * ax);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741
    + t * (-1.453152027 + t * 1.061405429))));
  const r = poly * Math.exp(-ax * ax);
  return x >= 0 ? r : 2 - r;
}

// Preserve precision for tiny positive p-values (avoid rounding 0 < p < 5e-7 to 0).
const roundP = (p) => (!Number.isFinite(p) || p <= 0 ? 0 : (p >= 1 ? 1 : (p < 1e-4 ? Number(p.toPrecision(4)) : roundTo(p, 6))));

function exactUntiedP(n1, n2, u) {
  const maxU = n1 * n2, dp = Array.from({ length: n1 + 1 }, () => new Float64Array(maxU + 1));
  dp[0][0] = 1;
  for (let m = 1; m <= n1 + n2; m += 1) {
    for (let i = Math.min(m, n1); i >= 1; i -= 1) {
      const bCnt = m - i;
      if (bCnt > n2) continue;
      for (let k = 0, lim = (i - 1) * bCnt; k <= lim; k += 1) if (dp[i - 1][k]) dp[i][k + bCnt] += dp[i - 1][k];
    }
  }
  let total = 0, tail = 0;
  const uFloor = Math.floor(u + 1e-9);
  for (let k = 0; k <= maxU; k += 1) { total += dp[n1][k]; if (k <= uFloor) tail += dp[n1][k]; }
  return roundP((2 * tail) / total);
}

// Exact permutation two-sided p-value via integer doubled-rank (2 * midrank) DP.
function exactTiedP(ranks2, n1, obsDR) {
  const N = ranks2.length, meanDR = n1 * (N + 1), dev = Math.abs(obsDR - meanDR);
  if (dev === 0) return 1;
  let maxSum = 0, curMax = 0, total = 0, tail = 0;
  for (let k = N - n1; k < N; k += 1) maxSum += ranks2[k];
  const dp = Array.from({ length: n1 + 1 }, () => new Float64Array(maxSum + 1));
  dp[0][0] = 1;
  for (let idx = 0; idx < N; idx += 1) {
    const dr = ranks2[idx];
    for (let i = Math.min(idx + 1, n1); i >= 1; i -= 1) {
      for (let s = 0, lim = Math.min(curMax, maxSum - dr); s <= lim; s += 1) {
        if (dp[i - 1][s]) dp[i][s + dr] += dp[i - 1][s];
      }
    }
    curMax = Math.min(maxSum, curMax + dr);
  }
  for (let s = 0; s <= maxSum; s += 1) {
    if (!dp[n1][s]) continue;
    total += dp[n1][s];
    if (Math.abs(s - meanDR) >= dev) tail += dp[n1][s];
  }
  return total > 0 ? roundP(tail / total) : 1;
}

// Two-sided Mann-Whitney U: exact-dp (untied <=20), exact-dp-tied (<=10 or N<=14), normal else.
export function mannWhitneyU(a, b) {
  const xs = finiteSorted(a), ys = finiteSorted(b), n1 = xs.length, n2 = ys.length;
  if (!n1 || !n2) return { u: null, p_value: null, method: 'insufficient' };
  const N = n1 + n2, ranks2 = new Int32Array(N);
  const all = [...xs.map((v) => [v, 0]), ...ys.map((v) => [v, 1])].sort((p, q) => p[0] - q[0]);
  let obsDR = 0, tieSum = 0, hasTies = false;
  for (let i = 0; i < N;) {
    let j = i + 1;
    while (j < N && all[j][0] === all[i][0]) j += 1;
    const c = j - i, dr = i + 1 + j;
    if (c > 1) { hasTies = true; tieSum += c * (c * c - 1); }
    for (let k = i; k < j; k += 1) { ranks2[k] = dr; if (all[k][1] === 0) obsDR += dr; }
    i = j;
  }
  const u1 = obsDR / 2 - (n1 * (n1 + 1)) / 2, u = Math.min(u1, n1 * n2 - u1);
  if (n1 <= 20 && n2 <= 20 && !hasTies) return { u: round2(u), p_value: exactUntiedP(n1, n2, u), method: 'exact-dp' };
  if (hasTies && ((n1 <= 10 && n2 <= 10) || N <= 14)) {
    return { u: round2(u), p_value: exactTiedP(ranks2, n1, obsDR), method: 'exact-dp-tied' };
  }
  const mu = (n1 * n2) / 2, v = N > 1 ? ((n1 * n2) / 12) * (N + 1 - tieSum / (N * (N - 1))) : 0;
  const p = v > 0 ? erfc((Math.max(0, Math.abs(u1 - mu) - 0.5) / Math.sqrt(v)) / Math.SQRT2) : 1;
  return { u: round2(u), p_value: roundP(p), method: 'normal-tie-corrected' };
}

export function intervalUnionSeconds(intervals) {
  const valid = (intervals ?? []).filter((p) => Array.isArray(p) && Number.isFinite(p[0])
    && Number.isFinite(p[1]) && p[1] > p[0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (!valid.length) return 0;
  let totalMs = 0, [curS, curE] = valid[0];
  for (let i = 1; i < valid.length; i += 1) {
    if (valid[i][0] <= curE) curE = Math.max(curE, valid[i][1]);
    else { totalMs += curE - curS; [curS, curE] = valid[i]; }
  }
  return (totalMs + (curE - curS)) / 1000;
}

const ANSI_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g;
const CTRL_RE = /[\x00-\x1f\x7f-\x9f]+/g;
const BIDI_ZW_RE = /[\p{Cf}\u034f\u180b-\u180f\ufe00-\ufe0f\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;
const ZALGO_RE = /\p{M}{3,}/gu;
export function sanitizeIdentifier(str, maxLen = 80) {
  if (str === null || str === undefined) return '';
  const cleaned = String(str)
    .replace(ANSI_RE, '').replace(BIDI_ZW_RE, '').replace(ZALGO_RE, '').replace(CTRL_RE, ' ').replace(/\s+/g, ' ').trim();
  if (maxLen <= 0 || maxLen === Infinity || maxLen < 1) return cleaned;
  const cps = [...cleaned];
  if (cps.length <= maxLen) return cleaned;
  return maxLen === 1 ? '…' : `${cps.slice(0, maxLen - 1).join('')}…`;
}
