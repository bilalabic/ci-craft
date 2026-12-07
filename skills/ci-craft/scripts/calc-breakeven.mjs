#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Deterministic CI cache breakeven, job-split/LPT sharding, and A/B benchmark comparator.
import { parseArgs } from 'node:util';
import {
  emitCliError, getFormatHint, isMainModule, mannWhitneyU,
  readBoundedText, round2, roundTo, summarize,
} from './lib/stats.mjs';

const USAGE = [
  'Usage: calc-breakeven.mjs <cache|split|bench> [options]',
  '  cache  --size-mb <n> --cold-sec <n> [--miss-rate 0.25]',
  '         [--dl-mb-per-sec 70] [--ul-mb-per-sec 70] (MB/s = megabytes/sec, NOT Mbps)',
  '         [--dl-mbps 70] [--ul-mbps 70]             (compat aliases, also MB/s)',
  '         [--extract-sec 0] [--compress-sec 0] [--relink-sec 0] [--api-sec 2]',
  '  split  --overhead-sec <n> (--tasks <csv> | --parallel-sec <n> --shards <n>)',
  '         [--shards <n>] [--var-overhead-sec 0] [--merge-sec 0] [--merged-cores <n>]',
  '         [--merged-exec-sec <n>] [--merged-rate-usd <n>]',
  '         [--billing-model whole-minute-ceil|per-second|flat-concurrency] [--rate-usd 0.006]',
  '  bench  (--before <csv> --after <csv> | --input <file.json|->)',
  '         [--provenance Measured-Local|Measured-CI-Live|Replayed-Trace-Fixture|',
  '                       Static-Lint|Projected-Model|Longitudinal-External]',
  'Common:  --format json|md (default: json), --help, -h',
].join('\n');
const BILLING_SET = new Set(['whole-minute-ceil', 'per-second', 'flat-concurrency']);
const PROV_SET = new Set([
  'Measured-Local', 'Measured-CI-Live', 'Replayed-Trace-Fixture',
  'Static-Lint', 'Projected-Model', 'Longitudinal-External',
]);
const SUB_FLAGS = {
  cache: [
    'size-mb', 'cold-sec', 'miss-rate', 'dl-mb-per-sec', 'ul-mb-per-sec',
    'dl-mbps', 'ul-mbps', 'extract-sec', 'compress-sec', 'relink-sec', 'api-sec',
  ],
  split: [
    'overhead-sec', 'var-overhead-sec', 'merge-sec', 'merged-cores', 'merged-exec-sec',
    'merged-rate-usd', 'tasks', 'parallel-sec', 'shards', 'billing-model', 'rate-usd',
  ],
  bench: ['before', 'after', 'input', 'provenance'],
};

function parseNum(val, name, { min = -Infinity, max = Infinity, gt = -Infinity, int = false, fallback } = {}) {
  if (val === undefined) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required option --${name}`);
  }
  if (typeof val === 'string' && val.trim() === '') throw new Error(`Empty numeric value for --${name}`);
  const n = Number(val);
  if (!Number.isFinite(n) || (int && !Number.isInteger(n)) || n < min || n > max || !(n > gt)) {
    throw new Error(`Invalid numeric value for --${name}: ${val}`);
  }
  return n;
}

function parseCsvNumbers(raw, name) {
  const parts = String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) throw new Error(`--${name} requires at least one number`);
  return parts.map((s) => {
    const n = Number(s);
    if (!Number.isFinite(n)) throw new Error(`Non-numeric value in --${name}: ${s}`);
    return n;
  });
}

function resolveSpeed(canonical, alias, cName, aName, fallback) {
  if (canonical !== undefined && alias !== undefined) {
    const a = parseNum(canonical, cName, { gt: 0 }), b = parseNum(alias, aName, { gt: 0 });
    if (a !== b) throw new Error(`Conflicting --${cName} (${a}) and alias --${aName} (${b})`);
    return a;
  }
  if (canonical !== undefined) return parseNum(canonical, cName, { gt: 0 });
  return alias !== undefined ? parseNum(alias, aName, { gt: 0 }) : fallback;
}

function lptAssign(tasks, buckets) {
  const loads = new Array(buckets).fill(0);
  for (const t of [...tasks].sort((a, b) => b - a)) {
    let idx = 0;
    for (let i = 1; i < buckets; i += 1) if (loads[i] < loads[idx]) idx = i;
    loads[idx] += t;
  }
  return loads;
}

function summarizePlan(durations, billingModel, rateUsd, mergeSec = 0) {
  let execSum = 0, billedMin = 0, wasteSec = 0;
  for (const d of (mergeSec > 0 ? [...durations, mergeSec] : durations)) {
    execSum += d;
    const bm = billingModel === 'whole-minute-ceil' ? (d > 0 ? Math.ceil(d / 60) : 0) : d / 60;
    billedMin += bm;
    if (billingModel === 'whole-minute-ceil') wasteSec += bm * 60 - d;
  }
  return {
    jobs: durations.length, job_durations_sec: durations.map(round2),
    wall_clock_sec: round2((durations.length ? Math.max(...durations) : 0) + mergeSec),
    exec_sum_sec: round2(execSum), billed_min: round2(billedMin), rounding_waste_sec: round2(wasteSec),
    est_usd: roundTo(billingModel === 'flat-concurrency' ? 0 : billedMin * rateUsd, 4),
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
  const deltaSec = expectedSec - coldSec, deltaPct = round2((deltaSec / coldSec) * 100);
  const denom = missSec - hitSec;
  const breakeven = hitSec >= coldSec ? 0 : (denom > 0 ? Math.min(1, (coldSec - hitSec) / denom) : 1);
  const recommendation = deltaPct <= -10 ? 'CACHE' : (deltaPct >= 5 ? 'DO_NOT_CACHE' : 'MARGINAL');
  return {
    schema_version: 1, subcommand: 'cache', provenance: 'Projected-Model', units: 'MB/s',
    inputs: {
      size_mb: sizeMb, cold_sec: coldSec, miss_rate: missRate, dl_mb_per_sec: dl, ul_mb_per_sec: ul,
      dl_mbps: dl, ul_mbps: ul, extract_sec: extractSec, compress_sec: compressSec,
      relink_sec: relinkSec, api_sec: apiSec,
    },
    hit_sec: round2(hitSec), miss_sec: round2(missSec), expected_sec: round2(expectedSec),
    cold_sec: round2(coldSec), delta_sec: round2(deltaSec), delta_pct: deltaPct,
    breakeven_miss_rate: roundTo(breakeven, 4), recommendation,
  };
}

export function calcSplit(opts = {}) {
  const overheadSec = parseNum(opts.overheadSec, 'overhead-sec', { min: 0 });
  const varOverheadSec = parseNum(opts.varOverheadSec, 'var-overhead-sec', { min: 0, fallback: 0 });
  const mergeSec = parseNum(opts.mergeSec, 'merge-sec', { min: 0, fallback: 0 });
  const rateUsd = parseNum(opts.rateUsd, 'rate-usd', { min: 0, fallback: 0.006 });
  const mergedRateUsd = parseNum(opts.mergedRateUsd, 'merged-rate-usd', { min: 0, fallback: rateUsd });
  const billingModel = opts.billingModel ?? 'whole-minute-ceil';
  if (!BILLING_SET.has(billingModel)) throw new Error(`Invalid --billing-model: ${billingModel}`);
  let tasks, shards;
  if (opts.tasks !== undefined) {
    tasks = Array.isArray(opts.tasks) ? opts.tasks : parseCsvNumbers(opts.tasks, 'tasks');
    if (!tasks.length || tasks.some((t) => typeof t !== 'number' || !Number.isFinite(t) || t < 0)) {
      throw new Error('--tasks requires non-empty finite numbers >= 0');
    }
    shards = opts.shards !== undefined
      ? parseNum(opts.shards, 'shards', { min: 1, max: 10000, int: true }) : tasks.length;
  } else if (opts.parallelSec !== undefined) {
    const total = parseNum(opts.parallelSec, 'parallel-sec', { gt: 0 });
    shards = parseNum(opts.shards, 'shards', { min: 2, max: 10000, int: true });
    tasks = new Array(shards).fill(total / shards);
  } else throw new Error('Provide either --tasks <csv> or --parallel-sec <n> --shards <n>');
  let mergedWork = tasks.reduce((a, b) => a + b, 0);
  if (opts.mergedExecSec !== undefined) mergedWork = parseNum(opts.mergedExecSec, 'merged-exec-sec', { min: 0 });
  else if (opts.mergedCores !== undefined) {
    const cores = parseNum(opts.mergedCores, 'merged-cores', { min: 1, max: 10000, int: true });
    mergedWork = Math.max(...lptAssign(tasks, cores));
  }
  const merged = summarizePlan([overheadSec + mergedWork], billingModel, mergedRateUsd);
  const merged2Core = summarizePlan([overheadSec + Math.max(...lptAssign(tasks, 2))], billingModel, rateUsd);
  const split = summarizePlan(
    lptAssign(tasks, shards).map((w) => overheadSec + varOverheadSec + w), billingModel, rateUsd, mergeSec,
  );
  const wallDeltaPct = merged.wall_clock_sec > 0
    ? round2(((split.wall_clock_sec - merged.wall_clock_sec) / merged.wall_clock_sec) * 100) : 0;
  const costDeltaPct = merged.est_usd > 0
    ? round2(((split.est_usd - merged.est_usd) / merged.est_usd) * 100) : 0;
  const recommendation = split.wall_clock_sec >= merged.wall_clock_sec ? 'MERGE'
    : (costDeltaPct > 50 && wallDeltaPct > -30 ? 'MERGE_OR_VERTICAL_SCALE' : 'SPLIT');
  return {
    schema_version: 1, subcommand: 'split', provenance: 'Projected-Model',
    billing_model: billingModel, rate_usd_per_min: rateUsd, merged_rate_usd_per_min: mergedRateUsd,
    var_overhead_sec: varOverheadSec,
    amdahl_ceiling_sec: round2(overheadSec + varOverheadSec + Math.max(...tasks) + mergeSec),
    lpt_bound_ratio: roundTo(4 / 3 - 1 / (3 * shards), 4), merged, merged_2core: merged2Core, split,
    wall_clock_delta_sec: round2(split.wall_clock_sec - merged.wall_clock_sec), wall_clock_delta_pct: wallDeltaPct,
    cost_delta_usd: roundTo(split.est_usd - merged.est_usd, 4), cost_delta_pct: costDeltaPct, recommendation,
  };
}

export function calcBench(beforeValues, afterValues, opts = {}) {
  const provenance = opts.provenance ?? 'Measured-Local';
  if (typeof provenance !== 'string' || !PROV_SET.has(provenance)) {
    throw new Error(`Invalid --provenance: ${provenance}`);
  }
  const before = summarize(beforeValues), after = summarize(afterValues);
  if (!before.n || !after.n) throw new Error('bench requires non-empty numeric before and after arrays');
  const deltaSec = roundTo(after.p50 - before.p50, 4);
  const deltaPct = before.p50 === 0 ? null : round2(((after.p50 - before.p50) / Math.abs(before.p50)) * 100);
  const speedupRatio = before.p50 > 0 && after.p50 > 0 ? roundTo(before.p50 / after.p50, 4) : null;
  const iqrSeparated = after.p75 < before.p25 || before.p75 < after.p25;
  const mw = mannWhitneyU(beforeValues, afterValues);
  const noiseFloorSec = roundTo(Math.max(0.1 * Math.abs(before.p50), 2 * before.mad), 4);
  const passesPracticalGate = Math.abs(deltaSec) > noiseFloorSec;
  const lowSampleWarning = before.n < 10 || after.n < 10;
  const statSig = mw.p_value !== null && mw.p_value < 0.05;
  let verdict = 'NO_SIGNIFICANT_CHANGE';
  if (before.n < 5 || after.n < 5) verdict = 'INCONCLUSIVE_LOW_N';
  else if (statSig && passesPracticalGate) verdict = deltaSec < 0 ? 'IMPROVED' : 'REGRESSED';
  else if (lowSampleWarning && iqrSeparated && passesPracticalGate) verdict = 'INCONCLUSIVE_LOW_N';
  return {
    schema_version: 1, subcommand: 'bench', provenance, before, after,
    speedup_ratio: speedupRatio, delta_sec: deltaSec, delta_pct: deltaPct, iqr_separated: iqrSeparated,
    mann_whitney_u: mw.u, p_value: mw.p_value, mw_method: mw.method, noise_floor_sec: noiseFloorSec,
    passes_practical_gate: passesPracticalGate, low_sample_warning: lowSampleWarning, verdict,
  };
}

export function formatMd(res) {
  if (res.subcommand === 'cache') {
    const s = res.delta_pct >= 0 ? '+' : '';
    return `## Cache Breakeven (${res.recommendation})\n` +
      `- Cold: **${res.cold_sec}s** | Hit: **${res.hit_sec}s** | Miss: **${res.miss_sec}s** | ` +
      `Expected: **${res.expected_sec}s** (${s}${res.delta_pct}%)\n` +
      `- Provenance: \`${res.provenance}\` | Units: \`${res.units ?? 'MB/s'}\` | ` +
      `Breakeven miss rate: \`${res.breakeven_miss_rate}\`\n`;
  }
  if (res.subcommand === 'split') {
    const row = (l, p) =>
      `| ${l} | ${p.jobs} | ${p.wall_clock_sec} | ${p.billed_min} | ${p.rounding_waste_sec} | $${p.est_usd} |`;
    return `## Job Split (${res.recommendation})\n` +
      '| Plan | Jobs | Wall (s) | Billed Min | Waste (s) | Est USD |\n' +
      '| :--- | :---: | :---: | :---: | :---: | :---: |\n' +
      `${row('Merged', res.merged)}\n${row('Merged (2-core)', res.merged_2core)}\n${row('Split', res.split)}\n`;
  }
  const dPct = res.delta_pct !== null ? `${res.delta_pct > 0 ? '+' : ''}${res.delta_pct}%` : 'n/a';
  const spd = res.speedup_ratio !== null ? `${res.speedup_ratio}x` : 'n/a';
  const b = res.before, a = res.after;
  return `## Benchmark A/B (${res.verdict})\n` +
    `- Before (n=${b.n}): p50 **${b.p50}s**, IQR **${b.iqr}s**, MAD **${b.mad}s**, p95 **${b.p95}s**\n` +
    `- After (n=${a.n}): p50 **${a.p50}s**, IQR **${a.iqr}s**, MAD **${a.mad}s**, p95 **${a.p95}s**\n` +
    `- Delta: **${res.delta_sec}s** (${dPct}) | Speedup: **${spd}** | ` +
    `U=${res.mann_whitney_u}, p=${res.p_value} | Noise: ${res.noise_floor_sec}s | \`${res.provenance}\`\n`;
}

function main(argv = process.argv.slice(2)) {
  const fmtHint = getFormatHint(argv);
  try {
    if (!argv.length || argv[0] === '--help' || argv[0] === '-h') { process.stdout.write(`${USAGE}\n`); return; }
    const sub = argv[0];
    if (!Object.hasOwn(SUB_FLAGS, sub)) {
      throw new Error(`Unknown subcommand: ${sub}. Expected cache, split, or bench.`);
    }
    const options = { format: { type: 'string' }, help: { type: 'boolean', short: 'h', default: false } };
    for (const k of SUB_FLAGS[sub]) options[k] = { type: 'string' };
    const { values: v } = parseArgs({ args: argv.slice(1), strict: true, options });
    if (v.help) { process.stdout.write(`${USAGE}\n`); return; }
    const fmt = v.format ?? 'json';
    if (fmt !== 'json' && fmt !== 'md') throw new Error(`Invalid --format: ${fmt}`);
    let res;
    if (sub === 'cache') {
      res = calcCache({
        sizeMb: v['size-mb'], coldSec: v['cold-sec'], missRate: v['miss-rate'],
        dlMbPerSec: v['dl-mb-per-sec'], ulMbPerSec: v['ul-mb-per-sec'], dlMbps: v['dl-mbps'],
        ulMbps: v['ul-mbps'], extractSec: v['extract-sec'], compressSec: v['compress-sec'],
        relinkSec: v['relink-sec'], apiSec: v['api-sec'],
      });
    } else if (sub === 'split') {
      res = calcSplit({
        overheadSec: v['overhead-sec'], varOverheadSec: v['var-overhead-sec'], mergeSec: v['merge-sec'],
        mergedCores: v['merged-cores'], mergedExecSec: v['merged-exec-sec'], mergedRateUsd: v['merged-rate-usd'],
        tasks: v.tasks, parallelSec: v['parallel-sec'], shards: v.shards,
        billingModel: v['billing-model'], rateUsd: v['rate-usd'],
      });
    } else if (v.input !== undefined) {
      const p = JSON.parse(readBoundedText(v.input, 50 * 1024 * 1024));
      res = calcBench(p?.before, p?.after, { provenance: v.provenance ?? p?.provenance });
    } else {
      res = calcBench(parseCsvNumbers(v.before, 'before'), parseCsvNumbers(v.after, 'after'), {
        provenance: v.provenance,
      });
    }
    process.stdout.write(fmt === 'md' ? formatMd(res) : `${JSON.stringify(res, null, 2)}\n`);
  } catch (err) { emitCliError(err.message, fmtHint); process.exit(1); }
}

if (isMainModule(import.meta.url)) main();
