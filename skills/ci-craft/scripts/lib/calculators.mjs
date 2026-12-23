// SPDX-License-Identifier: Apache-2.0
// Deterministic CI cache breakeven, job-split/LPT sharding, A/B bench, flake SPRT, runner sizing & report verifier core.

import { parseArgs } from 'node:util';
import { getDefaultGhaRates } from './baseline.mjs';
import {
  emitCliError,
  escapeMd,
  getFormatHint,
  mannWhitneyU,
  maxOf,
  readBoundedText,
  round2,
  roundTo,
  sanitizeIdentifier,
  summarize,
} from './stats.mjs';

export const CALC_USAGE = [
  'Usage: calc-breakeven.mjs <cache|split|bench|flake|runner|verify-report> [options]',
  '  cache          --size-mb <n> --cold-sec <n> [--miss-rate 0.25] [--dl-mb-per-sec 70] [--ul-mb-per-sec 70]',
  '                 [--dl-mbps 70] [--ul-mbps 70] [--extract-sec 0] [--compress-sec 0] [--relink-sec 0] [--api-sec 2]',
  '  split          --overhead-sec <n> (--tasks <csv> | --parallel-sec <n> --shards <n>) [--shards <n>]',
  '                 [--var-overhead-sec 0] [--merge-sec 0] [--merged-cores <n>] [--merged-exec-sec <n>]',
  '                 [--merged-rate-usd <n>] [--billing-model whole-minute-ceil|per-second|flat-concurrency] [--rate-usd 0.006]',
  '  bench          (--before <csv> --after <csv> | --input <file.json|->) [--provenance <canonical-label>]',
  '  flake          --p0 <rate> [--p1 0] [--alpha 0.05] [--beta 0.05] [--max-n 1000] [--k 1,4,8] [--pass-rate <p>]',
  '  runner         --current-sec <n> (--current-rate <usd/m>|--current-preset <id>) --target-sec <n>',
  '                 (--target-rate <usd/m>|--target-preset <id>) [--runs-per-month 200] [--billing-model whole-minute-ceil|per-second] [--target-min-hours 0]',
  '  verify-report  --report <file.md> --claims <file.json>',
  'Common:          --format json|compact|md (default: json), --help, -h',
].join('\n');

const EPS = 1e-9;
const BILLING_SET = new Set(['whole-minute-ceil', 'per-second', 'flat-concurrency']);
const RUNNER_BILLING_SET = new Set(['whole-minute-ceil', 'per-second']);
const FORMAT_SET = new Set(['json', 'compact', 'md']);
const PROV_LIST = [
  'Measured-Local',
  'Measured-CI-Live',
  'Replayed-Trace-Fixture',
  'Static-Lint',
  'Projected-Model',
  'Longitudinal-External',
];
const PROV_SET = new Set(PROV_LIST);
const OFFLINE_PROV_SET = new Set(['Replayed-Trace-Fixture', 'Projected-Model', 'Static-Lint']);

const SUB_FLAGS = {
  cache: ['size-mb', 'cold-sec', 'miss-rate', 'dl-mb-per-sec', 'ul-mb-per-sec', 'dl-mbps', 'ul-mbps', 'extract-sec', 'compress-sec', 'relink-sec', 'api-sec'],
  split: ['overhead-sec', 'var-overhead-sec', 'merge-sec', 'merged-cores', 'merged-exec-sec', 'merged-rate-usd', 'tasks', 'parallel-sec', 'shards', 'billing-model', 'rate-usd'],
  bench: ['before', 'after', 'input', 'provenance'],
  flake: ['p0', 'p1', 'alpha', 'beta', 'max-n', 'k', 'pass-rate'],
  runner: ['current-sec', 'current-rate', 'current-preset', 'target-sec', 'target-rate', 'target-preset', 'runs-per-month', 'billing-model', 'target-min-hours'],
  'verify-report': ['report', 'claims'],
};

const NUM_RE = /(?<!\d)(?<!\d\.)(?:(?<![A-Za-z0-9_])([+-])\$?|\$)?(\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.(\d+))?(?!\d)(?!\.\d)/g;
const LINUX_SKU_RE = /^(?:ubuntu(?:-(?:latest|\d+\.\d+))?|linux)(?:-(arm(?:64)?|x64))?-(\d{1,3})[-_]?(?:cores?|vcpus?|c)$/;
const WIN_SKU_RE = /^windows(?:-(?:latest|11|\d{4}))?(?:-(arm(?:64)?|x64))?-(\d{1,3})[-_]?(?:cores?|vcpus?|c)$/;
const MAC_SKU_RE = /^(macos|xcode)-(?:latest|\d+(?:\.\d+)?)(?:-(arm(?:64)?|intel))?-(\d{1,2})[-_]?(?:cores?|vcpus?|c)$/;
const NEGATION_PREFIX_RE = /\b(?:no|not|never|without|cannot|can't|lack(?:s|ing)?|non|neither|nor|zero|absent|missing|forbid(?:s|den)?)\b[^.!?;|\n]{0,36}$/i;

const isPlainObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
export const billWholeMinutes = (d) => (d > EPS ? Math.ceil((d - EPS) / 60) : 0);
const billMin = (d, m) => (m === 'whole-minute-ceil' ? billWholeMinutes(d) : (d > 0 ? d / 60 : 0));

function parseNum(val, name, { min = -Infinity, max = Infinity, gt = -Infinity, lt = Infinity, int = false, fallback } = {}) {
  if (val === undefined) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required option --${name}`);
  }
  if (val === null || typeof val === 'boolean' || (typeof val === 'string' && val.trim() === '')) {
    throw new Error(`Invalid numeric value for --${name}: ${val}`);
  }
  const n = Number(val);
  if (!Number.isFinite(n) || (int && !Number.isInteger(n)) || n < min || n > max || !(n > gt) || !(n < lt)) {
    throw new Error(`Invalid numeric value for --${name}: ${val}`);
  }
  return n;
}

function parseCsvNumbers(raw, name) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    throw new Error(`--${name} requires at least one number`);
  }
  return String(raw).split(',').map((part) => {
    const s = part.trim();
    const n = Number(s);
    if (!s) throw new Error(`Empty numeric value in --${name}`);
    if (!Number.isFinite(n)) throw new Error(`Non-numeric value in --${name}: ${s}`);
    return n;
  });
}

function validateSamples(arr, name) {
  if (!Array.isArray(arr) || !arr.length) throw new Error(`bench requires non-empty numeric ${name} array`);
  for (let i = 0; i < arr.length; i += 1) {
    if (typeof arr[i] !== 'number' || !Number.isFinite(arr[i])) {
      throw new Error(`Invalid non-finite value in ${name}[${i}]: ${arr[i]}`);
    }
  }
}

function resolveSpeed(canonical, alias, cName, aName, fallback) {
  if (canonical !== undefined && alias !== undefined) {
    const a = parseNum(canonical, cName, { gt: 0 });
    const b = parseNum(alias, aName, { gt: 0 });
    if (a !== b) throw new Error(`Conflicting --${cName} (${a}) and alias --${aName} (${b})`);
    return a;
  }
  return canonical !== undefined
    ? parseNum(canonical, cName, { gt: 0 })
    : (alias !== undefined ? parseNum(alias, aName, { gt: 0 }) : fallback);
}

function lptAssign(tasks, buckets) {
  const sorted = tasks.slice().sort((a, b) => b - a);
  const loads = new Array(buckets).fill(0);
  if (buckets >= sorted.length) {
    for (let i = 0; i < sorted.length; i += 1) loads[i] = sorted[i];
    return loads;
  }
  for (let k = 0; k < sorted.length; k += 1) {
    let idx = 0;
    for (let i = 1; i < buckets; i += 1) if (loads[i] < loads[idx]) idx = i;
    loads[idx] += sorted[k];
  }
  return loads;
}

function summarizePlan(durations, billingModel, rateUsd, mergeSec = 0, splitMeta = false) {
  let execSum = 0;
  let billedMin = 0;
  let wasteSec = 0;
  const add = (d) => {
    execSum += d;
    const bm = billMin(d, billingModel);
    billedMin += bm;
    if (billingModel === 'whole-minute-ceil') wasteSec += Math.max(0, bm * 60 - d);
  };
  for (let i = 0; i < durations.length; i += 1) add(durations[i]);
  if (mergeSec > 0) add(mergeSec);
  return {
    jobs: durations.length,
    job_durations_sec: durations.map(round2),
    wall_clock_sec: round2((durations.length ? maxOf(durations, 0) : 0) + mergeSec),
    exec_sum_sec: round2(execSum),
    billed_min: round2(billedMin),
    rounding_waste_sec: round2(wasteSec),
    est_usd: roundTo(billingModel === 'flat-concurrency' ? 0 : billedMin * rateUsd, 4),
    ...(splitMeta || mergeSec > 0
      ? {
          shard_jobs: durations.length,
          merge_job_sec: round2(mergeSec),
          total_jobs: durations.length + (mergeSec > 0 ? 1 : 0),
        }
      : {}),
  };
}

export function calcCache(opts = {}) {
  const sizeMb = parseNum(opts.sizeMb, 'size-mb', { min: 0 });
  const coldSec = parseNum(opts.coldSec, 'cold-sec', { gt: 0 });
  const missRate = parseNum(opts.missRate, 'miss-rate', { min: 0, max: 1, fallback: 0.25 });
  const dl = resolveSpeed(opts.dlMbPerSec, opts.dlMbps, 'dl-mb-per-sec', 'dl-mbps', 70);
  const ul = resolveSpeed(opts.ulMbPerSec, opts.ulMbps, 'ul-mb-per-sec', 'ul-mbps', 70);
  const extractSec = parseNum(opts.extractSec, 'extract-sec', { min: 0, fallback: 0 });
  const compressSec = parseNum(opts.compressSec, 'compress-sec', { min: 0, fallback: 0 });
  const relinkSec = parseNum(opts.relinkSec, 'relink-sec', { min: 0, fallback: 0 });
  const apiSec = parseNum(opts.apiSec, 'api-sec', { min: 0, fallback: 2 });

  const hitSec = apiSec + sizeMb / dl + extractSec + relinkSec;
  const missSec = apiSec + coldSec + compressSec + sizeMb / ul;
  const expectedSec = (1 - missRate) * hitSec + missRate * missSec;
  const deltaSec = expectedSec - coldSec;
  const deltaPct = round2((deltaSec / coldSec) * 100);
  const denom = missSec - hitSec;
  const breakeven = hitSec >= coldSec ? 0 : (denom > 0 ? Math.min(1, (coldSec - hitSec) / denom) : 1);

  return {
    schema_version: 1,
    subcommand: 'cache',
    provenance: 'Projected-Model',
    units: 'MB/s',
    inputs: {
      size_mb: sizeMb,
      cold_sec: coldSec,
      miss_rate: missRate,
      dl_mb_per_sec: dl,
      ul_mb_per_sec: ul,
      dl_mbps: dl,
      ul_mbps: ul,
      extract_sec: extractSec,
      compress_sec: compressSec,
      relink_sec: relinkSec,
      api_sec: apiSec,
    },
    hit_sec: round2(hitSec),
    miss_sec: round2(missSec),
    expected_sec: round2(expectedSec),
    cold_sec: round2(coldSec),
    delta_sec: round2(deltaSec),
    delta_pct: deltaPct,
    breakeven_miss_rate: roundTo(breakeven, 4),
    recommendation: deltaPct <= -10 ? 'CACHE' : (deltaPct >= 5 ? 'DO_NOT_CACHE' : 'MARGINAL'),
  };
}

export function calcSplit(opts = {}) {
  if (opts.tasks !== undefined && opts.parallelSec !== undefined) {
    throw new Error('Conflicting options: provide either --tasks or --parallel-sec, not both');
  }
  if (opts.mergedExecSec !== undefined && opts.mergedCores !== undefined) {
    throw new Error('Conflicting options: provide either --merged-exec-sec or --merged-cores, not both');
  }
  const overheadSec = parseNum(opts.overheadSec, 'overhead-sec', { min: 0 });
  const varOverheadSec = parseNum(opts.varOverheadSec, 'var-overhead-sec', { min: 0, fallback: 0 });
  const mergeSec = parseNum(opts.mergeSec, 'merge-sec', { min: 0, fallback: 0 });
  const rateUsd = parseNum(opts.rateUsd, 'rate-usd', { min: 0, fallback: 0.006 });
  const mergedRateUsd = opts.mergedRateUsd !== undefined ? parseNum(opts.mergedRateUsd, 'merged-rate-usd', { min: 0 }) : rateUsd;
  const billingModel = opts.billingModel ?? 'whole-minute-ceil';
  if (!BILLING_SET.has(billingModel)) throw new Error(`Invalid --billing-model: ${billingModel}`);

  let tasks;
  let shards;
  let totalPar = null;
  if (opts.tasks !== undefined) {
    tasks = Array.isArray(opts.tasks) ? opts.tasks : parseCsvNumbers(opts.tasks, 'tasks');
    if (!tasks.length || tasks.some((t) => typeof t !== 'number' || !Number.isFinite(t) || t < 0)) {
      throw new Error('--tasks requires non-empty finite numbers >= 0');
    }
    shards = opts.shards !== undefined ? parseNum(opts.shards, 'shards', { min: 1, max: 10000, int: true }) : tasks.length;
  } else if (opts.parallelSec !== undefined) {
    totalPar = parseNum(opts.parallelSec, 'parallel-sec', { gt: 0 });
    shards = parseNum(opts.shards, 'shards', { min: 2, max: 10000, int: true });
    tasks = new Array(shards).fill(totalPar / shards);
  } else {
    throw new Error('Provide either --tasks <csv> or --parallel-sec <n> --shards <n>');
  }

  let mergedWork = totalPar !== null ? totalPar : tasks.reduce((a, b) => a + b, 0);
  if (opts.mergedExecSec !== undefined) {
    mergedWork = parseNum(opts.mergedExecSec, 'merged-exec-sec', { min: 0 });
  } else if (opts.mergedCores !== undefined) {
    const cores = parseNum(opts.mergedCores, 'merged-cores', { min: 1, max: 10000, int: true });
    mergedWork = totalPar !== null ? totalPar / cores : maxOf(lptAssign(tasks, cores), 0);
  }

  const merged = summarizePlan([overheadSec + mergedWork], billingModel, mergedRateUsd);
  const merged2Core = summarizePlan(
    [overheadSec + (totalPar !== null ? totalPar / 2 : maxOf(lptAssign(tasks, 2), 0))],
    billingModel,
    rateUsd,
  );
  const split = summarizePlan(
    lptAssign(tasks, shards).map((w) => overheadSec + varOverheadSec + w),
    billingModel,
    rateUsd,
    mergeSec,
    true,
  );
  const wallDeltaPct = merged.wall_clock_sec > 0
    ? round2(((split.wall_clock_sec - merged.wall_clock_sec) / merged.wall_clock_sec) * 100)
    : (split.wall_clock_sec > 0 ? null : 0);
  const costDeltaPct = merged.est_usd > 0
    ? round2(((split.est_usd - merged.est_usd) / merged.est_usd) * 100)
    : (split.est_usd > 0 ? null : 0);
  const recommendation = split.wall_clock_sec >= merged.wall_clock_sec
    ? 'MERGE'
    : ((costDeltaPct === null || costDeltaPct > 50) && (wallDeltaPct === null || wallDeltaPct > -30)
        ? 'MERGE_OR_VERTICAL_SCALE'
        : 'SPLIT');

  return {
    schema_version: 1,
    subcommand: 'split',
    provenance: 'Projected-Model',
    billing_model: billingModel,
    rate_usd_per_min: rateUsd,
    merged_rate_usd_per_min: mergedRateUsd,
    var_overhead_sec: varOverheadSec,
    amdahl_ceiling_sec: round2(overheadSec + varOverheadSec + maxOf(tasks, 0) + mergeSec),
    lpt_bound_ratio: roundTo(4 / 3 - 1 / (3 * shards), 4),
    merged,
    merged_2core: merged2Core,
    split,
    wall_clock_delta_sec: round2(split.wall_clock_sec - merged.wall_clock_sec),
    wall_clock_delta_pct: wallDeltaPct,
    cost_delta_usd: roundTo(split.est_usd - merged.est_usd, 4),
    cost_delta_pct: costDeltaPct,
    recommendation,
  };
}

export function calcBench(beforeValues, afterValues, opts = {}) {
  const provenance = opts.provenance ?? 'Measured-Local';
  if (typeof provenance !== 'string' || !PROV_SET.has(provenance)) throw new Error(`Invalid --provenance: ${provenance}`);
  validateSamples(beforeValues, 'before');
  validateSamples(afterValues, 'after');
  const before = summarize(beforeValues);
  const after = summarize(afterValues);
  const deltaSec = roundTo(after.p50 - before.p50, 4);
  const deltaPct = before.p50 === 0 ? null : round2(((after.p50 - before.p50) / Math.abs(before.p50)) * 100);
  const speedupRatio = before.p50 > 0 && after.p50 > 0 ? roundTo(before.p50 / after.p50, 4) : null;
  const iqrSeparated = after.p75 < before.p25 || before.p75 < after.p25;
  const mw = mannWhitneyU(beforeValues, afterValues);
  const noiseFloorSec = roundTo(Math.max(0.1 * Math.abs(before.p50), 2 * before.mad), 4);
  const passesPracticalGate = Math.abs(deltaSec) > noiseFloorSec;
  const lowSampleWarning = before.n < 10 || after.n < 10;

  let verdict = 'NO_SIGNIFICANT_CHANGE';
  if (before.n < 5 || after.n < 5) verdict = 'INCONCLUSIVE_LOW_N';
  else if (mw.p_value !== null && mw.p_value < 0.05 && passesPracticalGate) verdict = deltaSec < 0 ? 'IMPROVED' : 'REGRESSED';
  else if (lowSampleWarning && iqrSeparated && passesPracticalGate) verdict = 'INCONCLUSIVE_LOW_N';

  return {
    schema_version: 1,
    subcommand: 'bench',
    provenance,
    before,
    after,
    speedup_ratio: speedupRatio,
    delta_sec: deltaSec,
    delta_pct: deltaPct,
    iqr_separated: iqrSeparated,
    mann_whitney_u: mw.u,
    p_value: mw.p_value,
    mw_method: mw.method,
    noise_floor_sec: noiseFloorSec,
    passes_practical_gate: passesPracticalGate,
    low_sample_warning: lowSampleWarning,
    verdict,
  };
}

function binomFixed(p0, p1, alpha, beta, maxSearch = 25000) {
  const logFac = [0];
  const lf = (k) => {
    while (logFac.length <= k) logFac.push(logFac[logFac.length - 1] + Math.log(logFac.length));
    return logFac[k];
  };
  let ops = 0;
  let prevN = 1;
  const cdf = (n, p, c) => {
    const lp = Math.log(p);
    const lq = Math.log(1 - p);
    const lfn = lf(n);
    let s = 0;
    for (let k = 0; k <= c; k += 1) {
      ops += 1;
      s += Math.exp(lfn - lf(k) - lf(n - k) + k * lp + (n - k) * lq);
    }
    return s;
  };
  for (let c = 0; c <= 1500 && ops < 400_000; c += 1) {
    let lo = Math.max(c + 1, prevN);
    let hi = maxSearch;
    let ans = -1;
    if (lo > hi || cdf(hi, p0, c) > alpha) break;
    while (lo <= hi && ops < 400_000) {
      const mid = (lo + hi) >> 1;
      if (cdf(mid, p0, c) <= alpha) { ans = mid; hi = mid - 1; }
      else lo = mid + 1;
    }
    if (ans === -1) break;
    prevN = ans;
    const betaAct = Math.max(0, 1 - cdf(ans, p1, c));
    if (betaAct <= beta) return { n: ans, c, alpha: cdf(ans, p0, c), beta: betaAct };
  }
  return null;
}

// Exact discrete-time Markov DP on integer failure count f for truncated Wald SPRT (H0: p=p0 vs H1: p=p1).
function sprtMarkovDp(sp, sf, A, B, maxN, p) {
  const q = 1 - p;
  const aLim = A - 1e-12;
  const bLim = B + 1e-12;
  let cur = new Float64Array(maxN + 2);
  let nxt = new Float64Array(maxN + 2);
  let lo = 0;
  let hi = 0;
  let asn = 0;
  let pH1 = 0;
  let pH0 = 0;
  let pTrunc = 0;
  cur[0] = 1;
  for (let m = 1; m <= maxN && lo <= hi; m += 1) {
    let nLo = maxN + 2;
    let nHi = -1;
    for (let f = lo; f <= hi; f += 1) {
      const pr = cur[f];
      cur[f] = 0;
      if (pr < 1e-18) continue;
      const prP = pr * q;
      const prF = pr * p;
      if (prP > 0) {
        const s = f * sf + (m - f) * sp;
        if (s >= aLim) { pH1 += prP; asn += m * prP; }
        else if (s <= bLim) { pH0 += prP; asn += m * prP; }
        else { nxt[f] += prP; if (f < nLo) nLo = f; if (f > nHi) nHi = f; }
      }
      if (prF > 0) {
        const f1 = f + 1;
        const s = f1 * sf + (m - f1) * sp;
        if (s >= aLim) { pH1 += prF; asn += m * prF; }
        else if (s <= bLim) { pH0 += prF; asn += m * prF; }
        else { nxt[f1] += prF; if (f1 < nLo) nLo = f1; if (f1 > nHi) nHi = f1; }
      }
    }
    const tmp = cur;
    cur = nxt;
    nxt = tmp;
    lo = nLo;
    hi = nHi;
  }
  for (let f = lo; f <= hi; f += 1) {
    if (!cur[f]) continue;
    pTrunc += cur[f];
    asn += maxN * cur[f];
    if (f * sf + (maxN - f) * sp >= 0) pH1 += cur[f];
    else pH0 += cur[f];
  }
  return { asn, pH1, pH0, pTrunc };
}

export function calcFlake(opts = {}) {
  const hasP0 = opts.p0 !== undefined;
  const hasPass = opts.passRate !== undefined;
  if (!hasP0 && (!hasPass || opts.p1 !== undefined)) throw new Error('Missing required option --p0');
  const alpha = parseNum(opts.alpha, 'alpha', { gt: 0, lt: 1, fallback: 0.05 });
  const beta = parseNum(opts.beta, 'beta', { gt: 0, lt: 1, fallback: 0.05 });
  if (alpha + beta >= 1) throw new Error('--alpha + --beta must be strictly less than 1');
  const maxN = parseNum(opts.maxN, 'max-n', { min: 1, max: 5000, int: true, fallback: 1000 });
  const passOpt = hasPass ? parseNum(opts.passRate, 'pass-rate', { min: 0, max: 1 }) : null;
  const p0 = hasP0
    ? parseNum(opts.p0, 'p0', { gt: 0, lt: 1 })
    : (passOpt > 0 && passOpt < 1 ? roundTo(1 - passOpt, 12) : null);
  const p1 = parseNum(opts.p1, 'p1', { min: 0, lt: 1, fallback: 0 });
  if (p0 !== null && p1 >= p0) throw new Error(`--p1 (${p1}) must be strictly less than --p0 (${p0})`);
  const kList = opts.k !== undefined ? (Array.isArray(opts.k) ? opts.k : parseCsvNumbers(opts.k, 'k')) : [1, 4, 8];
  if (!kList.length || kList.some((k) => typeof k !== 'number' || !Number.isInteger(k) || k < 1 || k > 10000)) {
    throw new Error('--k requires positive integer values <= 10000');
  }
  const passRate = passOpt !== null ? passOpt : roundTo(1 - p0, 12);
  const nZero = p0 !== null ? Math.ceil(Math.log(alpha) / Math.log(1 - p0) - 1e-12) : null;
  const expFF = nZero !== null ? round2((1 - (1 - p0) ** nZero) / p0) : null;
  const falseAlarm = nZero !== null ? (p1 > 0 ? 1 - (1 - p1) ** nZero : 0) : null;
  let fixedTwo = null;
  let sprt = null;
  if (p0 !== null && p1 > 0) {
    const fx = binomFixed(p0, p1, alpha, beta);
    if (fx) {
      fixedTwo = {
        n_fixed: fx.n,
        max_fail: fx.c,
        actual_alpha: roundTo(fx.alpha, 4),
        actual_beta: roundTo(fx.beta, 4),
      };
    }
    const A = Math.log((1 - beta) / alpha);
    const B = Math.log(beta / (1 - alpha));
    const sp = Math.log((1 - p1) / (1 - p0));
    const sf = Math.log(p1 / p0);
    const r0 = sprtMarkovDp(sp, sf, A, B, maxN, 0);
    const r1 = sprtMarkovDp(sp, sf, A, B, maxN, p1);
    const rP0 = sprtMarkovDp(sp, sf, A, B, maxN, p0);
    const r50 = sprtMarkovDp(sp, sf, A, B, maxN, 0.5);
    const sav = (v) => round2((1 - v / fx.n) * 100);
    sprt = {
      max_n: maxN,
      bound_a: roundTo(A, 4),
      bound_b: roundTo(B, 4),
      step_pass: roundTo(sp, 4),
      step_fail: roundTo(sf, 4),
      llr_fail: roundTo(Math.log(p0 / p1), 4),
      llr_pass: roundTo(Math.log((1 - p0) / (1 - p1)), 4),
      min_zero_fail_runs: Math.ceil((A - 1e-12) / sp),
      asn_at_0: round2(r0.asn),
      asn_at_p1: round2(r1.asn),
      asn_at_p0: round2(rP0.asn),
      asn_at_50: round2(r50.asn),
      actual_alpha: roundTo(rP0.pH1, 4),
      actual_beta: roundTo(r1.pH0, 4),
      truncated_prob_at_p1: roundTo(r1.pTrunc, 6),
      truncated_prob_at_p0: roundTo(rP0.pTrunc, 6),
      savings_vs_fixed_pct: fx ? { at_0: sav(r0.asn), at_p1: sav(r1.asn), at_p0: sav(rP0.asn), at_50: sav(r50.asn) } : null,
    };
  }
  return {
    schema_version: 1,
    subcommand: 'flake',
    provenance: 'Projected-Model',
    inputs: { p0, p1, alpha, beta, max_n: maxN, pass_rate: passRate, k: kList },
    n_zero_fail: nZero,
    expected_runs_fail_fast_at_p0: expFF,
    false_alarm_at_p1: falseAlarm !== null ? roundTo(falseAlarm, 4) : null,
    false_alarm_at_p1_pct: falseAlarm !== null ? round2(falseAlarm * 100) : null,
    fixed_two_point: fixedTwo,
    sprt,
    pass_k: kList.map((k) => ({
      k,
      pass_at_k: roundTo(1 - (1 - passRate) ** k, 4),
      pass_pow_k: roundTo(passRate ** k, 4),
    })),
  };
}

function buildRunnerPresets(gha) {
  const lx = gha.linux_x64_larger;
  const la = gha.linux_arm64_larger;
  const wx = gha.windows_x64_larger;
  const wa = gha.windows_arm64_larger;
  return {
    // Canonical short presets
    'ubuntu-2c': { rate: gha.linux_x64_2 },
    'ubuntu-arm-2c': { rate: gha.linux_arm64_2 },
    'ubuntu-4c': { rate: lx[4] },
    'ubuntu-8c': { rate: lx[8] },
    'ubuntu-16c': { rate: lx[16] },
    'ubuntu-32c': { rate: lx[32] },
    'ubuntu-64c': { rate: lx[64] },
    'ubuntu-96c': { rate: lx[96] },
    'ubuntu-arm-4c': { rate: la[4] },
    'ubuntu-arm-8c': { rate: la[8] },
    'ubuntu-arm-16c': { rate: la[16] },
    'ubuntu-arm-32c': { rate: la[32] },
    'ubuntu-arm-64c': { rate: la[64] },
    'ubuntu-slim': { rate: gha.ubuntu_slim, maxMin: 15, note: 'Container runner (15-min max job timeout)' },
    'windows-2c': { rate: gha.windows_x64_2 },
    'windows-4c': { rate: wx[4] },
    'windows-8c': { rate: wx[8] },
    'windows-16c': { rate: wx[16] },
    'windows-32c': { rate: wx[32] },
    'windows-64c': { rate: wx[64] },
    'windows-96c': { rate: wx[96] },
    'windows-11-arm': { rate: gha.windows_11_arm_standard },
    'windows-arm-2c': { rate: gha.windows_arm64_2 },
    'windows-arm-4c': { rate: wa[4] },
    'windows-arm-8c': { rate: wa[8] },
    'windows-arm-16c': { rate: wa[16] },
    'windows-arm-32c': { rate: wa[32] },
    'windows-arm-64c': { rate: wa[64] },
    'macos-26': { rate: gha.macos_standard },
    'macos-large': { rate: gha.macos_large },
    'macos-xlarge': { rate: gha.macos_xlarge },
    'xcode-27': { rate: gha.xcode_standard },
    'xcode-27-xlarge': { rate: gha.xcode_xlarge },
    'ec2-mac-m4-metal': { rate: 0.0205, minHours: 24, note: 'AWS EC2 Dedicated Host 24h min allocation (~$1.23/hr)' },
    'self-hosted': { rate: gha.self_hosted_fee ?? 0 },
    // Standard GitHub Actions workflow runs-on labels (AG-4)
    'ubuntu-latest': { rate: gha.linux_x64_2 },
    'ubuntu-22.04': { rate: gha.linux_x64_2 },
    'ubuntu-24.04': { rate: gha.linux_x64_2 },
    'ubuntu-26.04': { rate: gha.linux_x64_2 },
    'ubuntu-latest-arm': { rate: gha.linux_arm64_2 },
    'ubuntu-22.04-arm': { rate: gha.linux_arm64_2 },
    'ubuntu-24.04-arm': { rate: gha.linux_arm64_2 },
    'ubuntu-26.04-arm': { rate: gha.linux_arm64_2 },
    'ubuntu-24.04-arm64': { rate: gha.linux_arm64_2 },
    'ubuntu-26.04-arm64': { rate: gha.linux_arm64_2 },
    'windows-latest': { rate: gha.windows_x64_2 },
    'windows-2022': { rate: gha.windows_x64_2 },
    'windows-2025': { rate: gha.windows_x64_2 },
    'macos-latest': { rate: gha.macos_standard },
    'macos-14': { rate: gha.macos_standard },
    'macos-15': { rate: gha.macos_standard },
    'macos-15-intel': { rate: gha.macos_standard },
    'macos-15-large': { rate: gha.macos_large },
    'macos-26-large': { rate: gha.macos_large },
    'macos-latest-large': { rate: gha.macos_large },
    'macos-15-xlarge': { rate: gha.macos_xlarge },
    'macos-26-xlarge': { rate: gha.macos_xlarge },
    'macos-latest-xlarge': { rate: gha.macos_xlarge },
    'xcode-26': { rate: gha.xcode_standard },
    'xcode-26-xlarge': { rate: gha.xcode_xlarge },
    'gpu-t4': { rate: gha.gpu_t4_linux_4 },
    'ubuntu-24.04-t4': { rate: gha.gpu_t4_linux_4 },
    'ubuntu-26.04-t4': { rate: gha.gpu_t4_linux_4 },
    'windows-2025-t4': { rate: gha.gpu_t4_windows_4 },
  };
}

// Resolves both short runner presets ("ubuntu-4c") and workflow runs-on labels ("ubuntu-24.04-16vcpus").
export function resolveRunnerPreset(rawPreset, gha = getDefaultGhaRates()) {
  const key = String(rawPreset ?? '').trim().toLowerCase();
  const presets = buildRunnerPresets(gha);
  if (Object.hasOwn(presets, key)) return { key, meta: presets[key], presets };

  const linM = key.match(LINUX_SKU_RE);
  if (linM) {
    const isArm = Boolean(linM[1] && linM[1].startsWith('arm'));
    const c = Number(linM[2]);
    if (c === 2) return { key, meta: { rate: isArm ? gha.linux_arm64_2 : gha.linux_x64_2 }, presets };
    const tier = isArm ? gha.linux_arm64_larger : gha.linux_x64_larger;
    if (Object.hasOwn(tier, c)) return { key, meta: { rate: tier[c] }, presets };
  }

  const winM = key.match(WIN_SKU_RE);
  if (winM) {
    const isArm = Boolean(winM[1] && winM[1].startsWith('arm'));
    const c = Number(winM[2]);
    if (c === 2) return { key, meta: { rate: isArm ? gha.windows_arm64_2 : gha.windows_x64_2 }, presets };
    const tier = isArm ? gha.windows_arm64_larger : gha.windows_x64_larger;
    if (Object.hasOwn(tier, c)) return { key, meta: { rate: tier[c] }, presets };
  }

  const macM = key.match(MAC_SKU_RE);
  if (macM) {
    const isXcode = macM[1] === 'xcode';
    const isIntel = macM[2] === 'intel';
    const c = Number(macM[3]);
    const std = isXcode ? gha.xcode_standard : gha.macos_standard;
    const xl = isXcode ? gha.xcode_xlarge : gha.macos_xlarge;
    if (c >= 3 && c <= 6) return { key, meta: { rate: std }, presets };
    if (c === 12 && !isXcode) return { key, meta: { rate: gha.macos_large }, presets };
    if (c >= 8 && c <= 16) return { key, meta: { rate: isIntel && !isXcode && c < 16 ? gha.macos_large : xl }, presets };
  }

  return { key, meta: null, presets };
}

function resolveRunnerSide(rateVal, presetVal, side, gha) {
  if (presetVal === undefined) {
    return { rate: parseNum(rateVal, `${side}-rate`, { min: 0 }), preset: null, meta: null };
  }
  const { key, meta, presets } = resolveRunnerPreset(presetVal, gha);
  if (!meta) {
    throw new Error(`Unknown --${side}-preset: ${presetVal}. Known: ${Object.keys(presets).join(', ')}`);
  }
  if (rateVal !== undefined) {
    const r = parseNum(rateVal, `${side}-rate`, { min: 0 });
    if (Math.abs(r - meta.rate) > 1e-12) {
      throw new Error(`Conflicting --${side}-rate (${r}) and --${side}-preset ${key} (${meta.rate})`);
    }
  }
  return { rate: meta.rate, preset: key, meta };
}

export function calcRunner(opts = {}) {
  const gha = getDefaultGhaRates();
  const billingModel = opts.billingModel ?? 'whole-minute-ceil';
  if (!RUNNER_BILLING_SET.has(billingModel)) throw new Error(`Invalid --billing-model: ${billingModel}`);
  const curSec = parseNum(opts.currentSec, 'current-sec', { gt: 0 });
  const tgtSec = parseNum(opts.targetSec, 'target-sec', { gt: 0 });
  const cur = resolveRunnerSide(opts.currentRate, opts.currentPreset, 'current', gha);
  const tgt = resolveRunnerSide(opts.targetRate, opts.targetPreset, 'target', gha);
  const runsPerMonth = parseNum(opts.runsPerMonth, 'runs-per-month', { min: 0, fallback: 200 });
  const minHours = parseNum(opts.targetMinHours, 'target-min-hours', { min: 0, fallback: tgt.meta?.minHours ?? 0 });

  const curBm = billMin(curSec, billingModel);
  const tgtBm = billMin(tgtSec, billingModel);
  const curRun = curBm * cur.rate;
  const tgtRun = tgtBm * tgt.rate;
  const curMo = curRun * runsPerMonth;
  const tgtRawMo = tgtRun * runsPerMonth;
  const floorUsd = minHours * 60 * tgt.rate;
  const tgtMo = runsPerMonth > 0 && minHours > 0 ? Math.max(tgtRawMo, floorUsd) : tgtRawMo;
  const cont30d = minHours > 0 ? round2(30 * 24 * 60 * tgt.rate) : null;
  const beRuns = minHours > 0 && curRun > 0 ? round2(floorUsd / curRun) : null;
  const beUtilPct = minHours > 0 && curRun > 0 ? round2((((tgtSec / 60) * tgt.rate) / curRun) * 100) : null;

  const wallDelta = round2(tgtSec - curSec);
  const wallPct = round2(((tgtSec - curSec) / curSec) * 100);
  const costDeltaRun = roundTo(tgtRun - curRun, 4);
  const costDeltaMo = roundTo(tgtMo - curMo, 4);
  const baseC = runsPerMonth > 0 ? curMo : curRun;
  const tgtC = runsPerMonth > 0 ? tgtMo : tgtRun;
  const costDeltaPct = baseC > 0 ? round2(((tgtC - baseC) / baseC) * 100) : (tgtC > 0 ? null : 0);
  const refCost = runsPerMonth > 0 ? costDeltaMo : costDeltaRun;
  const faster = wallDelta < 0;
  const slower = wallDelta > 0;
  const cheaper = refCost < 0;
  const costlier = refCost > 0;
  const verdict = faster && cheaper
    ? 'FASTER_AND_CHEAPER'
    : faster && !costlier
      ? 'FASTER_SAME_COST'
      : !slower && cheaper
        ? 'CHEAPER_SAME_SPEED'
        : faster && costlier
          ? 'FASTER_COSTLIER'
          : slower && cheaper
            ? 'SLOWER_CHEAPER'
            : (slower || costlier ? 'WORSE' : 'NEUTRAL');

  const warnings = [];
  if (cur.meta?.maxMin && curSec > cur.meta.maxMin * 60) {
    warnings.push(`current exceeds ${cur.preset} ${cur.meta.maxMin}m max job limit`);
  }
  if (tgt.meta?.maxMin && tgtSec > tgt.meta.maxMin * 60) {
    warnings.push(`target exceeds ${tgt.preset} ${tgt.meta.maxMin}m max job limit`);
  }
  if (minHours > 0) {
    warnings.push(`Target enforces ${minHours}h min allocation ($${round2(floorUsd)}/block; continuous 30d host = $${cont30d}/mo).`);
  }

  return {
    schema_version: 1,
    subcommand: 'runner',
    provenance: 'Projected-Model',
    billing_model: billingModel,
    runs_per_month: runsPerMonth,
    rates_effective_date: gha.effective_date,
    current: {
      preset: cur.preset,
      sec: round2(curSec),
      rate_usd_per_min: cur.rate,
      billed_min: round2(curBm),
      usd_per_run: roundTo(curRun, 4),
      monthly_usd: roundTo(curMo, 4),
    },
    target: {
      preset: tgt.preset,
      sec: round2(tgtSec),
      rate_usd_per_min: tgt.rate,
      billed_min: round2(tgtBm),
      usd_per_run: roundTo(tgtRun, 4),
      raw_monthly_usd: roundTo(tgtRawMo, 4),
      monthly_usd: roundTo(tgtMo, 4),
      min_allocation_hours: minHours,
      ...(tgt.meta?.note ? { note: tgt.meta.note } : {}),
    },
    speedup_ratio: roundTo(curSec / tgtSec, 4),
    wall_clock_delta_sec: wallDelta,
    wall_clock_delta_pct: wallPct,
    cost_delta_per_run_usd: costDeltaRun,
    cost_delta_monthly_usd: costDeltaMo,
    cost_delta_pct: costDeltaPct,
    min_allocation_floor_usd: roundTo(floorUsd, 4),
    monthly_continuous_30d_usd: cont30d,
    breakeven_runs_per_allocation: beRuns,
    breakeven_utilization_pct: beUtilPct,
    warnings,
    verdict,
  };
}

function extractLineNumbers(normLine) {
  const nums = [];
  NUM_RE.lastIndex = 0;
  for (let m; (m = NUM_RE.exec(normLine)) !== null;) {
    const n = Number(`${m[1] ?? ''}${m[2].replaceAll(',', '')}${m[3] !== undefined ? `.${m[3]}` : ''}`);
    if (Number.isFinite(n)) nums.push(Object.is(n, -0) ? 0 : n);
  }
  return nums;
}

function extractLineProvenances(rawLine) {
  const mentioned = [];
  const asserted = [];
  for (const p of PROV_LIST) {
    const re = new RegExp(`(?<![A-Za-z0-9-])${p}(?![A-Za-z0-9-])`, 'g');
    let m;
    let found = false;
    let nonNegated = false;
    while ((m = re.exec(rawLine)) !== null) {
      found = true;
      const before = rawLine.slice(0, m.index);
      if (!NEGATION_PREFIX_RE.test(before)) nonNegated = true;
    }
    if (found) mentioned.push(p);
    if (nonNegated) asserted.push(p);
  }
  return { mentioned, asserted };
}

function buildMetricKeyRegex(metricKey) {
  const escaped = metricKey.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = escaped.replace(/(?:\\_|[\s-])+/g, '[\\s_-]+');
  return new RegExp(pattern, 'i');
}

function parseReportLines(reportText) {
  const rawLines = reportText.split(/\r?\n/);
  const headings = [];
  const parsed = [];
  let fenceMarker = '';
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    const fenceM = raw.match(/^\s*(`{3,}|~{3,})/);
    if (fenceM) {
      const ch = fenceM[1][0];
      if (!fenceMarker) fenceMarker = ch;
      else if (ch === fenceMarker) fenceMarker = '';
    }
    if (!fenceMarker) {
      const hm = raw.match(/^\s*(#{1,6})\s+(.+?)\s*$/);
      if (hm) {
        const level = hm[1].length;
        const title = hm[2].replace(/\s*#+\s*$/, '').trim();
        const titleNorm = title.toLowerCase();
        const { mentioned, asserted } = extractLineProvenances(title);
        while (headings.length && headings[headings.length - 1].level >= level) headings.pop();
        headings.push({ level, title, titleNorm, mentionedProvs: mentioned, assertedProvs: asserted });
      }
    }
    const norm = raw.replaceAll('\u2212', '-');
    const isFootnoteDef = !fenceMarker && /^\s*(?:\[\^[^\]]+\]:|(?:footnote|disclaimer)s?\s*:)/i.test(raw);
    const isAppendixHeading = headings.some((h) => /^(?:appendix|appendices|footnotes?|disclaimers?)\b/i.test(h.titleNorm));
    const { mentioned, asserted } = extractLineProvenances(raw);
    parsed.push({
      lineNo: i + 1,
      raw,
      norm,
      nums: extractLineNumbers(norm),
      mentionedProvs: mentioned,
      assertedProvs: asserted,
      headings: headings.slice(),
      isFootnoteOrAppendix: isFootnoteDef || isAppendixHeading,
    });
  }
  return parsed;
}

function effectiveAssertedProvs(pl) {
  if (pl.assertedProvs.length) return pl.assertedProvs;
  for (let i = pl.headings.length - 1; i >= 0; i -= 1) {
    if (pl.headings[i].assertedProvs.length) return pl.headings[i].assertedProvs;
  }
  return [];
}

export function verifyReport(reportText, claimsPayload) {
  if (typeof reportText !== 'string') throw new Error('Report content must be a string');
  const list = Array.isArray(claimsPayload)
    ? claimsPayload
    : (isPlainObj(claimsPayload) && Array.isArray(claimsPayload.claims) ? claimsPayload.claims : null);
  if (!list) throw new Error('Claims JSON must be an array or an object with a "claims" array');

  const globalForbidContra = isPlainObj(claimsPayload) && claimsPayload.forbid_contradicting_provenance === true;
  const anyClaimIsLive = list.some((x) => isPlainObj(x) && x.provenance === 'Measured-CI-Live');
  const parsedLines = parseReportLines(reportText);

  let verified = 0;
  let mismatched = 0;
  const results = list.map((c, idx) => {
    if (!isPlainObj(c)) throw new Error(`Invalid claim entry at index ${idx}: expected object`);
    const id = sanitizeIdentifier(c.id ?? `claim-${idx + 1}`, 80) || `claim-${idx + 1}`;
    if (typeof c.value !== 'number' || !Number.isFinite(c.value)) {
      throw new Error(`Claim "${id}" requires a finite numeric "value"`);
    }
    const val = Object.is(c.value, -0) ? 0 : c.value;
    const tol = c.tolerance !== undefined ? parseNum(c.tolerance, `claims[${idx}].tolerance`, { min: 0 }) : 0;

    const sectionRaw = typeof c.section === 'string' && c.section.trim() ? c.section.trim() : null;
    const sectionTarget = sectionRaw ? sectionRaw.replace(/^#+\s*/, '').trim().toLowerCase() : null;
    const allowFootnotes = c.allow_footnotes === true
      || (sectionTarget !== null && /^(?:appendix|appendices|footnotes?|disclaimers?)\b/i.test(sectionTarget));
    const rawKey = c.metric_key ?? c.metricKey;
    const metricKeyRaw = typeof rawKey === 'string' && rawKey.trim() ? rawKey.trim() : null;
    const metricKeyRe = metricKeyRaw ? buildMetricKeyRegex(metricKeyRaw) : null;

    const inSection = sectionTarget
      ? parsedLines.filter((pl) => pl.headings.some((h) => h.titleNorm.includes(sectionTarget)))
      : parsedLines;
    const bodySection = allowFootnotes ? inSection : inSection.filter((pl) => !pl.isFootnoteOrAppendix);
    const footnoteSection = inSection.filter((pl) => pl.isFootnoteOrAppendix);
    const scopedLines = metricKeyRe ? bodySection.filter((pl) => metricKeyRe.test(pl.raw)) : bodySection;

    let best = null;
    let bestDiff = Infinity;
    const matchingValLines = [];
    for (const pl of scopedLines) {
      let lineMatched = false;
      for (const n of pl.nums) {
        const d = Math.abs(n - val);
        if (d <= tol + 1e-12) {
          lineMatched = true;
          if (d < bestDiff) { bestDiff = d; best = n; }
        }
      }
      if (lineMatched) matchingValLines.push(pl);
    }

    const valInFootnoteOnly = best === null
      && !allowFootnotes
      && footnoteSection.some((pl) => pl.nums.some((n) => Math.abs(n - val) <= tol + 1e-12));
    const valOk = best !== null;

    const hasProv = c.provenance !== undefined && c.provenance !== null;
    const provValid = !hasProv || (typeof c.provenance === 'string' && PROV_SET.has(c.provenance));
    const provInBody = !hasProv || (provValid && bodySection.some(
      (pl) => pl.mentionedProvs.includes(c.provenance)
        || pl.headings.some((h) => h.mentionedProvs.includes(c.provenance)),
    ));
    const provInFootnoteOnly = hasProv && provValid && !provInBody && footnoteSection.some(
      (pl) => pl.mentionedProvs.includes(c.provenance),
    );
    const provFound = !hasProv || provInBody;

    let contradictingProv = null;
    if (hasProv && provValid) {
      const forbidContra = c.forbid_contradicting_provenance !== undefined
        ? Boolean(c.forbid_contradicting_provenance)
        : globalForbidContra;
      const autoForbidLive = OFFLINE_PROV_SET.has(c.provenance) && c.forbid_contradicting_provenance !== false;
      const checkLines = matchingValLines.length ? matchingValLines : (metricKeyRe ? scopedLines : []);

      if (autoForbidLive && checkLines.length > 0) {
        const allTagLiveWithoutTruth = checkLines.every((pl) => {
          const eff = effectiveAssertedProvs(pl);
          return eff.includes('Measured-CI-Live') && !eff.includes(c.provenance);
        });
        if (allTagLiveWithoutTruth) {
          contradictingProv = 'Measured-CI-Live';
        } else if (!anyClaimIsLive && checkLines.some((pl) => pl.assertedProvs.includes('Measured-CI-Live') && !pl.assertedProvs.includes(c.provenance))) {
          contradictingProv = 'Measured-CI-Live';
        }
      }
      if (!contradictingProv && forbidContra) {
        if (checkLines.length > 0) {
          const contraCandidates = [];
          const allContradict = checkLines.every((pl) => {
            const eff = effectiveAssertedProvs(pl);
            if (!eff.length || eff.includes(c.provenance)) return false;
            contraCandidates.push(eff[0]);
            return true;
          });
          if (allContradict && contraCandidates.length) contradictingProv = contraCandidates[0];
        }
        if (!contradictingProv && OFFLINE_PROV_SET.has(c.provenance) && !anyClaimIsLive) {
          const liveSpoof = bodySection.some((pl) => pl.assertedProvs.includes('Measured-CI-Live'));
          if (liveSpoof) contradictingProv = 'Measured-CI-Live';
        }
      }
    }

    const reasons = [];
    if (!valOk) {
      if (sectionTarget && !inSection.length) {
        reasons.push(`section "${sanitizeIdentifier(sectionRaw, 60)}" not found in report`);
      } else if (metricKeyRaw && !scopedLines.length) {
        const secNote = sectionRaw ? ` in section "${sanitizeIdentifier(sectionRaw, 60)}"` : '';
        reasons.push(`metric_key "${sanitizeIdentifier(metricKeyRaw, 60)}" not found${secNote}`);
      } else if (valInFootnoteOnly) {
        reasons.push(`value ${val} (±${tol}) found only in footnote/appendix (spoofing guard)`);
      } else {
        const scopeNote = `${sectionRaw ? ` in section "${sanitizeIdentifier(sectionRaw, 60)}"` : ''}${metricKeyRaw ? ` for metric "${sanitizeIdentifier(metricKeyRaw, 60)}"` : ''}`;
        reasons.push(`value ${val} (±${tol}) not found in report${scopeNote}`);
      }
    }
    if (hasProv && !provValid) {
      reasons.push(`invalid provenance label: ${sanitizeIdentifier(c.provenance, 40)}`);
    } else if (hasProv && !provFound) {
      if (provInFootnoteOnly) {
        reasons.push(`provenance "${c.provenance}" found only in footnote/appendix (spoofing guard)`);
      } else {
        reasons.push(`provenance "${c.provenance}" not mentioned in report`);
      }
    }
    if (contradictingProv) {
      reasons.push(`metric line claims "${contradictingProv}" contradicting ground-truth provenance "${c.provenance}"`);
    }

    const ok = valOk && provValid && provFound && !contradictingProv;
    if (ok) verified += 1;
    else mismatched += 1;

    return {
      id,
      value: val,
      ...(c.unit !== undefined ? { unit: sanitizeIdentifier(c.unit, 32) } : {}),
      ...(sectionRaw ? { section: sanitizeIdentifier(sectionRaw, 60) } : {}),
      ...(metricKeyRaw ? { metric_key: sanitizeIdentifier(metricKeyRaw, 60) } : {}),
      tolerance: tol,
      value_matched: valOk,
      matched_value: best,
      ...(hasProv
        ? {
            provenance: sanitizeIdentifier(c.provenance, 40),
            provenance_valid: provValid,
            provenance_found: provFound,
            ...(contradictingProv ? { contradicting_provenance: contradictingProv } : {}),
          }
        : {}),
      status: ok ? 'PASS' : 'FAIL',
      ...(reasons.length ? { reason: reasons.join('; ') } : {}),
    };
  });

  return {
    schema_version: 1,
    subcommand: 'verify-report',
    verified,
    mismatched,
    total: list.length,
    verdict: mismatched === 0 ? 'PASS' : 'FAIL',
    results,
  };
}

export function formatCompact(res) {
  return `${JSON.stringify(res)}\n`;
}

export function formatMd(res) {
  if (res.subcommand === 'cache') {
    const s = res.delta_pct >= 0 ? '+' : '';
    return `## Cache Breakeven (${res.recommendation})\n`
      + `- Cold: **${res.cold_sec}s** | Hit: **${res.hit_sec}s** | Miss: **${res.miss_sec}s** | Expected: **${res.expected_sec}s** (${s}${res.delta_pct}%)\n`
      + `- Provenance: \`${res.provenance}\` | Units: \`${res.units ?? 'MB/s'}\` | Breakeven miss rate: \`${res.breakeven_miss_rate}\`\n`;
  }
  if (res.subcommand === 'split') {
    const row = (l, p) => `| ${l} | ${p.merge_job_sec > 0 ? `${p.shard_jobs}+1 (${p.total_jobs})` : p.jobs} | ${p.wall_clock_sec} | ${p.billed_min} | ${p.rounding_waste_sec} | $${p.est_usd} |`;
    return `## Job Split (${res.recommendation})\n`
      + '| Plan | Jobs | Wall (s) | Billed Min | Waste (s) | Est USD |\n'
      + '| :--- | :---: | :---: | :---: | :---: | :---: |\n'
      + `${row('Merged', res.merged)}\n${row('Merged (2-core)', res.merged_2core)}\n${row('Split', res.split)}\n`;
  }
  if (res.subcommand === 'flake') {
    const ls = [`## Flake Verification & Reliability (\`${res.provenance}\`)`];
    if (res.n_zero_fail !== null) {
      ls.push(`- 0-Fail Binomial: **N=${res.n_zero_fail}** | Fail-fast E[N|p0]: **${res.expected_runs_fail_fast_at_p0}** | False alarm @ p1: **${res.false_alarm_at_p1_pct}%**`);
    }
    if (res.fixed_two_point) {
      ls.push(`- Equal-Power Fixed: **N=${res.fixed_two_point.n_fixed}** (max_fail <= ${res.fixed_two_point.max_fail})`);
    }
    if (res.sprt) {
      const s = res.sprt;
      ls.push(`- Wald SPRT (max=${s.max_n}): ASN@0 **${s.asn_at_0}** | ASN@p1 **${s.asn_at_p1}** | ASN@p0 **${s.asn_at_p0}** | ASN@0.5 **${s.asn_at_50}** (α=${s.actual_alpha}, β=${s.actual_beta})`);
    }
    ls.push(`- \`pass@k / pass^k\` (p=${res.inputs.pass_rate}): ${res.pass_k.map((x) => `k=${x.k}: ${x.pass_at_k}/${x.pass_pow_k}`).join(' | ')}`);
    return `${ls.join('\n')}\n`;
  }
  if (res.subcommand === 'runner') {
    const c = res.current;
    const t = res.target;
    const cPct = res.cost_delta_pct !== null ? `${res.cost_delta_pct > 0 ? '+' : ''}${res.cost_delta_pct}%` : 'n/a';
    const fl = res.min_allocation_floor_usd > 0
      ? `\n- Floor: **$${res.min_allocation_floor_usd}** (${t.min_allocation_hours}h min) `
        + `| Breakeven util: **${res.breakeven_utilization_pct ?? 'n/a'}%** `
        + `(${res.breakeven_runs_per_allocation ?? 'n/a'} runs/block)`
      : '';
    return `## Runner Comparison (${res.verdict})\n`
      + `- Current (${escapeMd(c.preset ?? 'custom')}): **${c.sec}s** (${c.billed_min}m @ $${c.rate_usd_per_min}/m) -> **$${c.usd_per_run}/run**, **$${c.monthly_usd}/mo**\n`
      + `- Target (${escapeMd(t.preset ?? 'custom')}): **${t.sec}s** (${t.billed_min}m @ $${t.rate_usd_per_min}/m) -> **$${t.usd_per_run}/run**, **$${t.monthly_usd}/mo**\n`
      + `- Delta: **${res.wall_clock_delta_sec}s** (${res.wall_clock_delta_pct}%, ${res.speedup_ratio}x) | Monthly: **$${res.cost_delta_monthly_usd}** (${cPct})${fl}\n`;
  }
  if (res.subcommand === 'verify-report') {
    const rows = res.results.map(
      (r) => `| ${escapeMd(r.id)} | ${r.value} | ${r.matched_value ?? 'none'} | ${escapeMd(r.provenance ?? '-')} | ${r.status} |`,
    );
    return `## Report Claim Verification (${res.verdict}: ${res.verified}/${res.total})\n`
      + '| Claim | Expected | Matched | Provenance | Status |\n'
      + '| :--- | :---: | :---: | :--- | :---: |\n'
      + `${rows.join('\n')}${rows.length ? '\n' : ''}`;
  }
  const dPct = res.delta_pct !== null ? `${res.delta_pct > 0 ? '+' : ''}${res.delta_pct}%` : 'n/a';
  const spd = res.speedup_ratio !== null ? `${res.speedup_ratio}x` : 'n/a';
  const b = res.before;
  const a = res.after;
  return `## Benchmark A/B (${res.verdict})\n`
    + `- Before (n=${b.n}): p50 **${b.p50}s**, IQR **${b.iqr}s**, MAD **${b.mad}s**, p95 **${b.p95}s**\n`
    + `- After (n=${a.n}): p50 **${a.p50}s**, IQR **${a.iqr}s**, MAD **${a.mad}s**, p95 **${a.p95}s**\n`
    + `- Delta: **${res.delta_sec}s** (${dPct}) | Speedup: **${spd}** | U=${res.mann_whitney_u}, p=${res.p_value} | Noise: ${res.noise_floor_sec}s | \`${res.provenance}\`\n`;
}

export function runCalcCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const fmtHint = getFormatHint(argv);
  try {
    if (!argv.length || argv[0] === '--help' || argv[0] === '-h') {
      stdout.write(`${CALC_USAGE}\n`);
      return 0;
    }
    const sub = argv[0];
    if (!Object.hasOwn(SUB_FLAGS, sub)) {
      throw new Error(`Unknown subcommand: ${sub}. Expected cache, split, bench, flake, runner, or verify-report.`);
    }
    const options = {
      format: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    };
    for (const k of SUB_FLAGS[sub]) options[k] = { type: 'string' };
    const { values: v } = parseArgs({ args: argv.slice(1), strict: true, options });
    if (v.help) {
      stdout.write(`${CALC_USAGE}\n`);
      return 0;
    }
    const fmt = v.format ?? 'json';
    if (!FORMAT_SET.has(fmt)) throw new Error(`Invalid --format: ${fmt}`);

    let res;
    if (sub === 'cache') {
      res = calcCache({
        sizeMb: v['size-mb'],
        coldSec: v['cold-sec'],
        missRate: v['miss-rate'],
        dlMbPerSec: v['dl-mb-per-sec'],
        ulMbPerSec: v['ul-mb-per-sec'],
        dlMbps: v['dl-mbps'],
        ulMbps: v['ul-mbps'],
        extractSec: v['extract-sec'],
        compressSec: v['compress-sec'],
        relinkSec: v['relink-sec'],
        apiSec: v['api-sec'],
      });
    } else if (sub === 'split') {
      res = calcSplit({
        overheadSec: v['overhead-sec'],
        varOverheadSec: v['var-overhead-sec'],
        mergeSec: v['merge-sec'],
        mergedCores: v['merged-cores'],
        mergedExecSec: v['merged-exec-sec'],
        mergedRateUsd: v['merged-rate-usd'],
        tasks: v.tasks,
        parallelSec: v['parallel-sec'],
        shards: v.shards,
        billingModel: v['billing-model'],
        rateUsd: v['rate-usd'],
      });
    } else if (sub === 'bench') {
      if (v.input !== undefined && (v.before !== undefined || v.after !== undefined)) {
        throw new Error('Conflicting options: provide either --input or --before/--after, not both');
      }
      if (v.input !== undefined) {
        const p = JSON.parse(readBoundedText(v.input, 50 * 1024 * 1024));
        if (!isPlainObj(p)) throw new Error('bench --input JSON must be an object with "before" and "after" arrays');
        res = calcBench(p.before, p.after, { provenance: v.provenance ?? p.provenance });
      } else {
        res = calcBench(parseCsvNumbers(v.before, 'before'), parseCsvNumbers(v.after, 'after'), { provenance: v.provenance });
      }
    } else if (sub === 'flake') {
      res = calcFlake({
        p0: v.p0,
        p1: v.p1,
        alpha: v.alpha,
        beta: v.beta,
        maxN: v['max-n'],
        k: v.k,
        passRate: v['pass-rate'],
      });
    } else if (sub === 'runner') {
      res = calcRunner({
        currentSec: v['current-sec'],
        currentRate: v['current-rate'],
        currentPreset: v['current-preset'],
        targetSec: v['target-sec'],
        targetRate: v['target-rate'],
        targetPreset: v['target-preset'],
        runsPerMonth: v['runs-per-month'],
        billingModel: v['billing-model'],
        targetMinHours: v['target-min-hours'],
      });
    } else {
      if (!v.report || !v.claims) throw new Error(`Missing required option --${v.report ? 'claims' : 'report'}`);
      if (v.report === '-' && v.claims === '-') throw new Error('Cannot read both --report and --claims from stdin (-)');
      res = verifyReport(
        readBoundedText(v.report, 10 * 1024 * 1024),
        JSON.parse(readBoundedText(v.claims, 10 * 1024 * 1024)),
      );
    }

    const rendered = fmt === 'md'
      ? formatMd(res)
      : fmt === 'compact'
        ? formatCompact(res)
        : `${JSON.stringify(res, null, 2)}\n`;
    stdout.write(rendered);
    return sub === 'verify-report' && res.verdict === 'FAIL' ? 1 : 0;
  } catch (err) {
    if (io.stderr) {
      const msg = sanitizeIdentifier(err.message, 500);
      const out = fmtHint === 'json' ? JSON.stringify({ schema_version: 1, error: msg }) : `Error: ${escapeMd(msg)}`;
      io.stderr.write(`${out}\n`);
    } else {
      emitCliError(err.message, fmtHint);
    }
    return 1;
  }
}
