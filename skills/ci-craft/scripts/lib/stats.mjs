// SPDX-License-Identifier: Apache-2.0
// Pure deterministic statistics, bounded reads & identifier sanitization (zero deps).

import { lstatSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function roundTo(value, decimals = 2) {
  if (!Number.isFinite(value)) return 0;
  const f = 10 ** decimals, r = Math.round((value + Math.sign(value) * 1e-12) * f) / f;
  return Object.is(r, -0) ? 0 : r;
}
export const round2 = (value) => roundTo(value, 2);
export const toPosix = (filePath) => String(filePath).replaceAll('\\', '/');
export const escapeMd = (str) => String(str ?? '').replace(/[`|<>]/g, (c) => ({ '`': '\\`', '|': '\\|', '<': '&lt;', '>': '&gt;' }[c]));

export function readBoundedText(target, maxBytes = 2 * 1024 * 1024, { silent = false, noSymlink = false } = {}) {
  try {
    if (target === '-') {
      const chunks = [], buf = Buffer.allocUnsafe(65536);
      let total = 0;
      for (;;) {
        let n = 0;
        try { n = readSync(0, buf, 0, buf.length, null); } catch (e) { if (e.code === 'EOF') break; throw e; }
        if (n === 0) break;
        total += n;
        if (total > maxBytes) throw new Error(`Stdin input exceeds ${maxBytes} byte limit`);
        chunks.push(Buffer.from(buf.subarray(0, n)));
      }
      return Buffer.concat(chunks, total).toString('utf8');
    }
    const st = noSymlink ? lstatSync(target) : statSync(target);
    if ((noSymlink && st.isSymbolicLink()) || !st.isFile()) { if (silent) return ''; throw new Error(`Not a readable regular file: ${target}`); }
    if (st.size > maxBytes) { if (silent) return ''; throw new Error(`File exceeds ${maxBytes} byte limit: ${target}`); }
    return readFileSync(target, 'utf8');
  } catch (err) { if (silent) return ''; throw err; }
}

export function isMainModule(metaUrl) {
  const entry = process.argv[1];
  if (!entry) return false;
  try { return metaUrl === pathToFileURL(realpathSync(entry)).href; } catch { return metaUrl === pathToFileURL(entry).href; }
}
export function getFormatHint(argv) {
  const i = argv.indexOf('--format');
  return argv.includes('--format=md') || (i !== -1 && argv[i + 1] === 'md') ? 'md' : 'json';
}
export function emitCliError(message, format = 'json') {
  const msg = sanitizeIdentifier(message, 500);
  process.stderr.write(`${format === 'json' ? JSON.stringify({ schema_version: 1, error: msg }) : `Error: ${escapeMd(msg)}`}\n`);
}
const finiteSorted = (vals) => (Array.isArray(vals) ? vals : []).filter((v) => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
// Linear interpolation matching standard R-7 / Excel PERCENTILE.INC.
export function percentile(sorted, p) {
  if (!Array.isArray(sorted) || !sorted.length || !Number.isFinite(p)) return null;
  if (sorted.length === 1) return sorted[0];
  const idx = (Math.max(0, Math.min(100, p)) / 100) * (sorted.length - 1), lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export const median = (values) => percentile(finiteSorted(values), 50);
export const iqr = (values) => { const s = finiteSorted(values); return s.length ? percentile(s, 75) - percentile(s, 25) : null; };
export function mad(values) {
  const s = finiteSorted(values);
  if (!s.length) return null;
  const med = percentile(s, 50);
  return percentile(s.map((v) => Math.abs(v - med)).sort((a, b) => a - b), 50);
}
export function summarize(values) {
  const s = finiteSorted(values), n = s.length;
  if (!n) return { n: 0, min: null, p25: null, p50: null, p75: null, p90: null, p95: null, max: null, iqr: null, mad: null, low_sample_warning: true, p95_unreliable: true };
  const p25 = percentile(s, 25), p50 = percentile(s, 50), p75 = percentile(s, 75);
  const devs = s.map((v) => Math.abs(v - p50)).sort((a, b) => a - b);
  return {
    n, min: roundTo(s[0], 4), p25: roundTo(p25, 4), p50: roundTo(p50, 4), p75: roundTo(p75, 4),
    p90: roundTo(percentile(s, 90), 4), p95: roundTo(percentile(s, 95), 4), max: roundTo(s[n - 1], 4),
    iqr: roundTo(p75 - p25, 4), mad: roundTo(percentile(devs, 50), 4), low_sample_warning: n < 10, p95_unreliable: n < 20,
  };
}

// Abramowitz & Stegun 7.1.26 complementary error function (|err| <= 1.5e-7).
function erfc(x) {
  const ax = Math.abs(x), t = 1 / (1 + 0.3275911 * ax);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const r = poly * Math.exp(-ax * ax);
  return x >= 0 ? r : 2 - r;
}

// Deterministic two-sided Mann-Whitney U: exact DP for n1,n2 <= 20 untied; tie-corrected normal otherwise.
export function mannWhitneyU(a, b) {
  const xs = finiteSorted(a), ys = finiteSorted(b), n1 = xs.length, n2 = ys.length;
  if (!n1 || !n2) return { u: null, p_value: null, method: 'insufficient' };
  const all = [...xs.map((v) => [v, 0]), ...ys.map((v) => [v, 1])].sort((p, q) => p[0] - q[0]);
  let r1 = 0, tieSum = 0, hasTies = false;
  for (let i = 0; i < all.length;) {
    let j = i + 1;
    while (j < all.length && all[j][0] === all[i][0]) j += 1;
    const c = j - i;
    if (c > 1) { hasTies = true; tieSum += c * (c * c - 1); }
    const avg = (i + 1 + j) / 2;
    for (let k = i; k < j; k += 1) if (all[k][1] === 0) r1 += avg;
    i = j;
  }
  const u1 = r1 - (n1 * (n1 + 1)) / 2, u = Math.min(u1, n1 * n2 - u1);
  if (n1 <= 20 && n2 <= 20 && !hasTies) {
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
    return { u: round2(u), p_value: roundTo(Math.min(1, (2 * tail) / total), 6), method: 'exact-dp' };
  }
  const N = n1 + n2, mu = (n1 * n2) / 2;
  const v = N > 1 ? ((n1 * n2) / 12) * (N + 1 - tieSum / (N * (N - 1))) : 0;
  const p = v > 0 ? erfc((Math.max(0, Math.abs(u1 - mu) - 0.5) / Math.sqrt(v)) / Math.SQRT2) : 1;
  return { u: round2(u), p_value: roundTo(Math.min(1, p), 6), method: 'normal-tie-corrected' };
}

export function intervalUnionSeconds(intervals) {
  const valid = [];
  for (const p of intervals ?? []) if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > p[0]) valid.push(p);
  if (!valid.length) return 0;
  valid.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let totalMs = 0, [curS, curE] = valid[0];
  for (let i = 1; i < valid.length; i += 1) {
    if (valid[i][0] <= curE) curE = Math.max(curE, valid[i][1]);
    else { totalMs += curE - curS; [curS, curE] = valid[i]; }
  }
  return (totalMs + (curE - curS)) / 1000;
}

const ANSI_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g;
const CTRL_RE = /[\x00-\x1f\x7f-\x9f]+/g;
const BIDI_ZW_RE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

export function sanitizeIdentifier(str, maxLen = 80) {
  if (str === null || str === undefined) return '';
  const cleaned = String(str).replace(ANSI_RE, '').replace(BIDI_ZW_RE, '').replace(CTRL_RE, ' ').replace(/\s+/g, ' ').trim();
  if (maxLen < 1 || cleaned.length <= maxLen) return cleaned;
  return maxLen === 1 ? '…' : `${cleaned.slice(0, maxLen - 1)}…`;
}
