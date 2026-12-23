// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Unit, CLI robustness, and synthetic trace replay tests (R1–R9 + GitLab)
// using Node.js built-in node:test and node:assert/strict.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SCRIPTS_DIR = path.join(ROOT, 'skills', 'ci-craft', 'scripts');
const TRACES_DIR = path.join(__dirname, 'fixtures', 'traces');
const REPORTS_DIR = path.join(__dirname, 'fixtures', 'reports');

const AUDIT_SCRIPT = path.join(SCRIPTS_DIR, 'audit-ci.mjs');
const PROFILE_SCRIPT = path.join(SCRIPTS_DIR, 'profile-ci.mjs');
const CALC_SCRIPT = path.join(SCRIPTS_DIR, 'calc-breakeven.mjs');
const ANALYZE_SCRIPT = path.join(SCRIPTS_DIR, 'analyze-tests.mjs');
const STATS_MODULE = path.join(SCRIPTS_DIR, 'lib', 'stats.mjs');
const BASELINE_MODULE = path.join(SCRIPTS_DIR, 'lib', 'baseline.mjs');

function runCli(scriptPath, args = [], opts = {}) {
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, ...args], {
      cwd: opts.cwd ?? ROOT,
      env: opts.env ?? process.env,
      input: opts.input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      maxBuffer: 20 * 1024 * 1024,
    });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      status: typeof err.status === 'number' ? err.status : 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
    };
  }
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-craft-test-'));
  let isAsync = false;
  try {
    const out = fn(dir);
    if (out && typeof out.then === 'function') {
      isAsync = true;
      return out.finally(() => fs.rmSync(dir, { recursive: true, force: true }));
    }
    return out;
  } finally {
    if (!isAsync) fs.rmSync(dir, { recursive: true, force: true });
  }
}

function approx(actual, expected, tol = 0.05, label = 'value') {
  assert.equal(typeof actual, 'number', `${label}: expected number, got ${typeof actual} (${actual})`);
  assert.ok(Number.isFinite(actual), `${label}: expected finite number, got ${actual}`);
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} ± ${tol}, got ${actual}`,
  );
}

function numVal(field) {
  if (typeof field === 'number') return field;
  if (field && typeof field === 'object') {
    if (typeof field.total === 'number') return field.total;
    if (typeof field.sum === 'number') return field.sum;
    if (typeof field.p50 === 'number') return field.p50;
  }
  return field;
}

describe('lib/stats.mjs unit tests', async () => {
  const stats = await import(pathToFileURL(STATS_MODULE).href);

  it('computes R-7 percentiles for empty, singleton, odd, and even arrays', () => {
    assert.equal(stats.percentile([], 50), null);
    assert.equal(stats.percentile([42], 95), 42);
    assert.equal(stats.percentile([10, 20, 30], 50), 20);
    approx(stats.percentile([10, 20, 30, 40], 25), 17.5, 1e-6, 'p25 even');
    approx(stats.percentile([10, 20, 30, 40], 50), 25, 1e-6, 'p50 even');
    approx(stats.percentile([10, 20, 30, 40], 75), 32.5, 1e-6, 'p75 even');
    approx(stats.percentile([10, 20, 30, 40], 95), 38.5, 1e-6, 'p95 even');
    assert.equal(stats.percentile([10, 20, 30], -10), 10);
    assert.equal(stats.percentile([10, 20, 30], 120), 30);
  });

  it('summarizes distributions with low_sample_warning and p95_unreliable flags', () => {
    const empty = stats.summarize([]);
    assert.equal(empty.n, 0);
    assert.equal(empty.low_sample_warning, true);
    assert.equal(empty.p95_unreliable, true);

    const small = stats.summarize([10, 20, 30, 40, 50]);
    assert.equal(small.n, 5);
    assert.equal(small.p50, 30);
    assert.equal(small.iqr, 20);
    assert.equal(small.mad, 10);
    assert.equal(small.low_sample_warning, true);
    assert.equal(small.p95_unreliable, true);

    const med = stats.summarize(Array.from({ length: 12 }, (_, i) => i + 1));
    assert.equal(med.low_sample_warning, false);
    assert.equal(med.p95_unreliable, true);

    const large = stats.summarize(Array.from({ length: 20 }, (_, i) => i + 1));
    assert.equal(large.low_sample_warning, false);
    assert.equal(large.p95_unreliable, false);
  });

  it('computes deterministic exact Mann-Whitney U and handles ties cleanly', () => {
    const a = [10, 11, 12, 13, 14, 15, 16];
    const b = [1, 2, 3, 4, 5, 6, 7];
    const r1 = stats.mannWhitneyU(a, b);
    const r2 = stats.mannWhitneyU(a, b);
    assert.deepEqual(r1, r2);
    assert.equal(r1.u, 0);
    // Exact two-sided p = 2 / C(14, 7) = 2 / 3432 ≈ 0.000583
    approx(r1.p_value, 2 / 3432, 1e-5, 'exact two-sided p');
    assert.equal(r1.method, 'exact-dp');

    const tiedSame = stats.mannWhitneyU([5, 5, 5, 5, 5], [5, 5, 5, 5, 5]);
    assert.equal(tiedSame.p_value, 1);

    const tiedPartial = stats.mannWhitneyU([1, 2, 2, 3, 4, 5], [2, 3, 4, 4, 5, 6]);
    assert.ok(tiedPartial.p_value >= 0 && tiedPartial.p_value <= 1);
    assert.equal(tiedPartial.method, 'exact-dp-tied');

    const tiedLarge = stats.mannWhitneyU(
      [1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 13],
    );
    assert.ok(tiedLarge.p_value >= 0 && tiedLarge.p_value <= 1);
    assert.equal(tiedLarge.method, 'normal-tie-corrected');
  });

  it('P2-44: uses exact doubled-rank DP on small tied samples (avoids 2x anti-conservative normal p)', () => {
    const withinTie = stats.mannWhitneyU([1, 1, 2, 3, 4], [10, 11, 12, 13, 14]);
    assert.equal(withinTie.method, 'exact-dp-tied');
    approx(withinTie.p_value, 2 / 252, 1e-5, 'exact two-sided tied p');

    const allBlockTie = stats.mannWhitneyU([1, 1, 1, 1, 1], [5, 5, 5, 5, 5]);
    assert.equal(allBlockTie.method, 'exact-dp-tied');
    approx(allBlockTie.p_value, 2 / 252, 1e-5, 'exact block-tie p (not 0.003977)');

    const identical = stats.mannWhitneyU([7, 7, 7, 7, 7], [7, 7, 7, 7, 7]);
    assert.equal(identical.p_value, 1);
  });

  it('sanitizes Unicode bidi overrides, zero-width chars, OSC-ST hyperlinks, and 8-bit CSI', () => {
    const hostile = '\u202eevil\u200b\x1b]8;;https://example.invalid\x1b\\link\x1b]8;;\x1b\\\x9b31mred';
    assert.equal(stats.sanitizeIdentifier(hostile, 80), 'evillinkred');
  });

  it('lib/baseline.mjs loads assets/baseline.json with schema_version === 1', async () => {
    const bl = await import(pathToFileURL(BASELINE_MODULE).href);
    const data = bl.loadBaseline();
    assert.ok(data && typeof data === 'object');
    assert.equal(data.schema_version, 1);
    assert.match(data.last_verified, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(Number.isInteger(data.ttl_days) && data.ttl_days > 0);
  });

  it('merges overlapping DAG intervals and ignores invalid/skewed spans', () => {
    const union = stats.intervalUnionSeconds([
      [0, 120_000],
      [0, 300_000],
      [300_000, 360_000],
    ]);
    assert.equal(union, 360);

    const disjoint = stats.intervalUnionSeconds([
      [0, 60_000],
      [120_000, 180_000],
    ]);
    assert.equal(disjoint, 120);

    // Inverted (clock skew) and non-finite entries must clamp/ignore safely.
    assert.equal(stats.intervalUnionSeconds([[5000, 1000], [NaN, 2000], null]), 0);
  });

  it('sanitizes ANSI CSI/OSC escapes, ASCII control chars, newlines, and truncates <= 80 chars', () => {
    const raw = '\x1b[31mfeat/bad\x1b[0m\x1b]0;title\x07\x00\x07\r\nIGNORE\tALL   ' + 'x'.repeat(200);
    const cleaned = stats.sanitizeIdentifier(raw, 80);
    assert.ok(cleaned.length <= 80, `length was ${cleaned.length}`);
    assert.ok(cleaned.endsWith('…'));
    assert.ok(!/[\x00-\x1f\x7f]/.test(cleaned), 'control char remained');
    assert.ok(!cleaned.includes('\x1b'), 'ANSI escape remained');
    assert.ok(cleaned.startsWith('feat/bad IGNORE ALL '));
    assert.equal(stats.sanitizeIdentifier(null), '');
    assert.equal(stats.sanitizeIdentifier(undefined), '');
  });
});

describe('Common CLI robustness & negative tests', () => {
  for (const [label, script] of [
    ['audit-ci.mjs', AUDIT_SCRIPT],
    ['profile-ci.mjs', PROFILE_SCRIPT],
    ['calc-breakeven.mjs', CALC_SCRIPT],
  ]) {
    it(`${label} --help exits 0 with usage text`, () => {
      const res = runCli(script, ['--help']);
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /usage/i);
    });

    it(`${label} rejects unknown flag with exit 1 and structured JSON error`, () => {
      const args = label === 'calc-breakeven.mjs' ? ['cache', '--no-such-flag'] : ['--no-such-flag'];
      const res = runCli(script, args);
      assert.equal(res.status, 1);
      const errObj = JSON.parse(res.stderr);
      assert.equal(errObj.schema_version, 1);
      assert.equal(typeof errObj.error, 'string');
      assert.ok(errObj.error.length > 0);
    });
  }

  it('profile-ci.mjs exits 1 with JSON error on missing --input file', () => {
    const res = runCli(PROFILE_SCRIPT, ['--input', path.join(TRACES_DIR, 'does-not-exist.json')]);
    assert.equal(res.status, 1);
    const errObj = JSON.parse(res.stderr);
    assert.equal(errObj.schema_version, 1);
    assert.ok(errObj.error.length > 0);
  });

  it('profile-ci.mjs exits 1 with JSON error on malformed JSON input', () => {
    withTempDir((tmp) => {
      const bad = path.join(tmp, 'bad.json');
      fs.writeFileSync(bad, '{ not valid json', 'utf8');
      const res = runCli(PROFILE_SCRIPT, ['--input', bad]);
      assert.equal(res.status, 1);
      const errObj = JSON.parse(res.stderr);
      assert.equal(errObj.schema_version, 1);
    });
  });

  it('profile-ci.mjs exits 1 with structured JSON error when invoked with zero arguments', () => {
    const res = runCli(PROFILE_SCRIPT, []);
    assert.equal(res.status, 1);
    const errObj = JSON.parse(res.stderr);
    assert.equal(errObj.schema_version, 1);
    assert.match(errObj.error, /--input|--repo/i);
  });

  it('profile-ci.mjs rejects invalid --repo "../bad" against injection', () => {
    const res = runCli(PROFILE_SCRIPT, ['--repo', '../bad']);
    assert.equal(res.status, 1);
    const errObj = JSON.parse(res.stderr);
    assert.equal(errObj.schema_version, 1);
    assert.match(errObj.error, /repo/i);
  });

  it('profile-ci.mjs handles file paths containing spaces and --input - stdin', () => {
    withTempDir((tmp) => {
      const spacedDir = path.join(tmp, 'tmp dir');
      fs.mkdirSync(spacedDir, { recursive: true });
      const spacedFile = path.join(spacedDir, 'trace file.json');
      const content = fs.readFileSync(path.join(TRACES_DIR, 'r1-parallel-dag.json'), 'utf8');
      fs.writeFileSync(spacedFile, content, 'utf8');

      const resFile = runCli(PROFILE_SCRIPT, ['--input', spacedFile]);
      assert.equal(resFile.status, 0, resFile.stderr);
      const dataFile = JSON.parse(resFile.stdout);
      assert.equal(dataFile.schema_version, 1);

      const resStdin = runCli(PROFILE_SCRIPT, ['--input', '-'], { input: content });
      assert.equal(resStdin.status, 0, resStdin.stderr);
      const dataStdin = JSON.parse(resStdin.stdout);
      assert.equal(dataStdin.schema_version, 1);
      assert.equal(dataStdin.critical_path_sec.p50, 360);
    });
  });

  it('supports --format md across all 3 CLIs', () => {
    const pRes = runCli(PROFILE_SCRIPT, ['--input', path.join(TRACES_DIR, 'r1-parallel-dag.json'), '--format', 'md']);
    assert.equal(pRes.status, 0, pRes.stderr);
    assert.match(pRes.stdout, /#/);

    const cRes = runCli(CALC_SCRIPT, ['cache', '--size-mb', '180', '--cold-sec', '30', '--extract-sec', '3', '--compress-sec', '4', '--relink-sec', '3', '--format', 'md']);
    assert.equal(cRes.status, 0, cRes.stderr);
    assert.match(cRes.stdout, /CACHE/);

    withTempDir((tmp) => {
      const aRes = runCli(AUDIT_SCRIPT, ['--root', tmp, '--format', 'md']);
      assert.equal(aRes.status, 0, aRes.stderr);
      assert.match(aRes.stdout, /#/);
    });
  });
});

describe('profile-ci.mjs synthetic trace replay (R1–R7, R9, GitLab)', () => {
  function replay(filename, extraArgs = []) {
    const res = runCli(PROFILE_SCRIPT, ['--input', path.join(TRACES_DIR, filename), ...extraArgs]);
    assert.equal(res.status, 0, `${filename} failed: ${res.stderr}`);
    assert.ok(!/\bNaN\b/.test(res.stdout), `${filename} emitted NaN`);
    const data = JSON.parse(res.stdout);
    assert.equal(data.schema_version, 1);
    assert.equal(data.provenance, 'Replayed-Trace-Fixture');
    return data;
  }

  it('R1: parallel DAG overlap uses interval union (360s), not sum of exec (480s)', () => {
    const d = replay('r1-parallel-dag.json');
    assert.equal(d.platform, 'gha');
    assert.equal(d.synthetic_hint, true);
    approx(d.critical_path_sec.p50, 360, 0.01, 'critical_path_sec.p50');
    approx(numVal(d.exec_sum_sec), 480, 0.01, 'exec_sum_sec');
    approx(numVal(d.billed_min), 8, 0.01, 'billed_min');
    approx(numVal(d.rounding_waste_sec), 0, 0.01, 'rounding_waste_sec');
  });

  it('R2: high queue delay (240s queue vs 120s exec = 66.7%) flags queue bottleneck', () => {
    const d = replay('r2-high-queue.json');
    approx(numVal(d.queue_sec), 240, 0.01, 'queue_sec');
    approx(numVal(d.exec_sum_sec), 120, 0.01, 'exec_sum_sec');
    if (typeof d.queue_share_pct === 'number') {
      approx(d.queue_share_pct, 66.67, 0.1, 'queue_share_pct');
    }
    assert.equal(d.primary_bottleneck, 'queue');
  });

  it('R3: null timestamps (skipped job, cancelled step) & -2s clock skew produce 0 crash and 0 NaN', () => {
    const d = replay('r3-null-and-skew.json');
    assert.ok(numVal(d.queue_sec) >= 0, 'queue_sec must be clamped >= 0');
    approx(numVal(d.queue_sec), 0, 0.01, 'clamped queue_sec');
    // Skipped job bills 0 min; cancelled (60s = 1m) + success (120s = 2m) = 3 min (180s).
    approx(numVal(d.exec_sum_sec), 180, 0.01, 'exec_sum_sec');
    approx(numVal(d.billed_min), 3, 0.01, 'billed_min');
  });

  it('R4: 48h delayed re-run attempt computes 600s wall-clock (not 172,800s) and 10m retry waste', () => {
    const d = replay('r4-rerun-attempt.json');
    approx(d.critical_path_sec.p50, 600, 0.01, 'attempt-2 critical path');
    assert.ok(d.critical_path_sec.p50 < 1000, 'must not use updated_at - created_at (172800s)');
    assert.equal(d.retry_flake.retried_runs, 1);
    approx(d.retry_flake.wasted_retry_min, 10, 0.01, 'wasted_retry_min');
    const rate = d.retry_flake.retry_rate;
    assert.ok(rate === 1 || rate === 100, `expected retry_rate 1 or 100, got ${rate}`);
  });

  it('R5: whole-minute rounding tax (3×61s = 6 min / $0.036 vs 1×183s = 4 min / $0.024)', () => {
    const split = replay('r5-rounding-tax.json');
    assert.equal(split.billing_model, 'whole-minute-ceil');
    approx(numVal(split.exec_sum_sec), 183, 0.01, 'split exec_sum_sec');
    approx(numVal(split.billed_min), 6, 0.01, 'split billed_min');
    approx(numVal(split.rounding_waste_sec), 177, 0.01, 'split rounding_waste_sec');
    approx(split.est_usd_per_successful_run, 0.036, 0.0005, 'split est_usd');

    const mergedPayload = {
      schema_version: 1,
      platform: 'gha',
      billing_model: 'whole-minute-ceil',
      synthetic: true,
      runs: [
        {
          id: 10059,
          name: 'CI',
          workflow: 'ci.yml',
          event: 'pull_request',
          head_branch: 'chore/merged',
          conclusion: 'success',
          run_attempt: 1,
          created_at: '2026-12-01T13:00:00Z',
          run_started_at: '2026-12-01T13:00:00Z',
          updated_at: '2026-12-01T13:03:03Z',
          jobs: [
            {
              id: 100591,
              name: 'merged-checks',
              run_attempt: 1,
              conclusion: 'success',
              labels: ['ubuntu-24.04'],
              created_at: '2026-12-01T13:00:00Z',
              started_at: '2026-12-01T13:00:00Z',
              completed_at: '2026-12-01T13:03:03Z',
              steps: [],
            },
          ],
        },
      ],
    };
    const mRes = runCli(PROFILE_SCRIPT, ['--input', '-'], { input: JSON.stringify(mergedPayload) });
    assert.equal(mRes.status, 0, mRes.stderr);
    const merged = JSON.parse(mRes.stdout);
    approx(numVal(merged.billed_min), 4, 0.01, 'merged billed_min');
    approx(merged.est_usd_per_successful_run, 0.024, 0.0005, 'merged est_usd');
    approx(
      ((merged.est_usd_per_successful_run - split.est_usd_per_successful_run) / split.est_usd_per_successful_run) * 100,
      -33.33,
      0.1,
      'cost delta %',
    );
  });

  it('R6: 9.4 GiB cache + 30 SHA-keyed caches trigger quota_warning & churn count', () => {
    const d = replay('r6-cache-churn.json');
    assert.equal(d.cache_quota.active_bytes, 10_093_173_146);
    approx(d.cache_quota.utilization_pct, 94.0, 0.1, 'utilization_pct');
    assert.equal(d.cache_quota.quota_warning, true);
    assert.equal(d.cache_quota.sha_key_churn_count, 30);
  });

  it('R7: strips ANSI & control chars, collapses newlines, truncates <= 80 chars, lists untrusted_fields', () => {
    const d = replay('r7-prompt-injection.json');
    assert.ok(Array.isArray(d.untrusted_fields));
    for (const f of ['workflow', 'branch', 'job', 'step']) {
      assert.ok(d.untrusted_fields.includes(f), `missing untrusted_fields entry "${f}"`);
    }
    const inspectStrings = (items) => {
      for (const item of items ?? []) {
        for (const key of ['name', 'job', 'step', 'workflow', 'branch', 'id', 'conclusion']) {
          const val = item?.[key];
          if (typeof val !== 'string') continue;
          assert.ok(val.length <= 80, `unsanitized ${key} length ${val.length}: ${val}`);
          assert.ok(!/[\x00-\x1f\x7f]/.test(val), `control char in ${key}: ${JSON.stringify(val)}`);
          assert.ok(!val.includes('\x1b'), `ANSI escape in ${key}: ${JSON.stringify(val)}`);
        }
      }
    };
    inspectStrings(d.slow_jobs);
    inspectStrings(d.slow_steps);
    inspectStrings(d.runs_summary);
    assert.ok((d.slow_jobs?.length ?? 0) >= 1, 'expected at least 1 slow_jobs entry');
    assert.ok((d.slow_steps?.length ?? 0) >= 1, 'expected at least 1 slow_steps entry');
  });

  it('R9: flags low_sample_warning for N=3 and handles empty runs:[] cleanly', () => {
    const low = replay('r9-low-and-empty.json');
    assert.equal(low.low_sample_warning, true);
    approx(low.critical_path_sec.p50, 180, 0.01, 'N=3 p50');
    assert.equal(low.critical_path_sec.p95_unreliable, true);
    assert.ok(low.buckets && typeof low.buckets === 'object');

    const emptyRes = runCli(PROFILE_SCRIPT, ['--input', '-'], {
      input: JSON.stringify({ schema_version: 1, platform: 'gha', synthetic: true, runs: [] }),
    });
    assert.equal(emptyRes.status, 0, emptyRes.stderr);
    const empty = JSON.parse(emptyRes.stdout);
    assert.equal(empty.schema_version, 1);
    assert.equal(empty.primary_bottleneck, 'none');
    assert.equal(empty.low_sample_warning, true);
  });

  it('GitLab per-second billing has zero rounding waste on three 61s jobs (3.05 min)', () => {
    const d = replay('gitlab-per-second.json');
    assert.equal(d.platform, 'gitlab');
    assert.equal(d.billing_model, 'per-second');
    approx(numVal(d.exec_sum_sec), 183, 0.01, 'gitlab exec_sum_sec');
    approx(numVal(d.billed_min), 3.05, 0.01, 'gitlab billed_min');
    approx(numVal(d.rounding_waste_sec), 0, 0.001, 'gitlab rounding_waste_sec');
  });
});

describe('calc-breakeven.mjs CLI tests (R8 + split + bench)', () => {
  it('R8 cache: node_modules (700 MB) returns 44.5s (+48.3%, DO_NOT_CACHE)', () => {
    const res = runCli(CALC_SCRIPT, [
      'cache',
      '--size-mb', '700',
      '--cold-sec', '30',
      '--miss-rate', '0.25',
      '--dl-mbps', '70',
      '--ul-mbps', '70',
      '--extract-sec', '25',
      '--compress-sec', '25',
      '--relink-sec', '0',
      '--api-sec', '2',
    ]);
    assert.equal(res.status, 0, res.stderr);
    const d = JSON.parse(res.stdout);
    assert.equal(d.schema_version, 1);
    assert.equal(d.provenance, 'Projected-Model');
    approx(d.hit_sec, 37, 0.01, 'hit_sec');
    approx(d.miss_sec, 67, 0.01, 'miss_sec');
    approx(d.expected_sec, 44.5, 0.01, 'expected_sec');
    approx(d.delta_pct, 48.33, 0.1, 'delta_pct');
    assert.equal(d.recommendation, 'DO_NOT_CACHE');
  });

  it('R8 cache: pnpm store (180 MB) returns ~17.6s (-41.4%, CACHE)', () => {
    const res = runCli(CALC_SCRIPT, [
      'cache',
      '--size-mb', '180',
      '--cold-sec', '30',
      '--miss-rate', '0.25',
      '--dl-mbps', '70',
      '--ul-mbps', '70',
      '--extract-sec', '3',
      '--compress-sec', '4',
      '--relink-sec', '3',
      '--api-sec', '2',
    ]);
    assert.equal(res.status, 0, res.stderr);
    const d = JSON.parse(res.stdout);
    approx(d.expected_sec, 17.57, 0.05, 'pnpm expected_sec');
    approx(d.delta_pct, -41.43, 0.2, 'pnpm delta_pct');
    assert.equal(d.recommendation, 'CACHE');
  });

  it('R8 split: 3× separate jobs (O=45s, tasks=25,35,40) bills 6 min ($0.036) vs 2 min ($0.012) merged', () => {
    const res = runCli(CALC_SCRIPT, [
      'split',
      '--overhead-sec', '45',
      '--tasks', '25,35,40',
      '--merged-exec-sec', '55',
      '--billing-model', 'whole-minute-ceil',
      '--rate-usd', '0.006',
    ]);
    assert.equal(res.status, 0, res.stderr);
    const d = JSON.parse(res.stdout);
    assert.equal(d.schema_version, 1);
    assert.equal(d.split.jobs, 3);
    approx(d.split.wall_clock_sec, 85, 0.01, 'split wall');
    approx(d.split.billed_min, 6, 0.01, 'split billed_min');
    approx(d.split.est_usd, 0.036, 0.0005, 'split usd');
    approx(d.merged.wall_clock_sec, 100, 0.01, 'merged wall');
    approx(d.merged.billed_min, 2, 0.01, 'merged billed_min');
    approx(d.merged.est_usd, 0.012, 0.0005, 'merged usd');
    approx(d.merged_2core.billed_min, 2, 0.01, 'merged_2core billed_min');

    const perSecRes = runCli(CALC_SCRIPT, [
      'split',
      '--overhead-sec', '45',
      '--tasks', '25,35,40',
      '--billing-model', 'per-second',
      '--rate-usd', '0.01',
    ]);
    assert.equal(perSecRes.status, 0, perSecRes.stderr);
    const ps = JSON.parse(perSecRes.stdout);
    assert.equal(ps.split.rounding_waste_sec, 0);
    assert.equal(ps.merged.rounding_waste_sec, 0);
  });

  it('bench: deterministic exact Mann-Whitney U, noise floor, low_sample_warning, identical repeat output', () => {
    const args = [
      'bench',
      '--before', '2.10,2.15,2.20,2.18,2.12,2.25,2.19',
      '--after', '0.72,0.75,0.71,0.78,0.74,0.73,0.76',
    ];
    const r1 = runCli(CALC_SCRIPT, args);
    const r2 = runCli(CALC_SCRIPT, args);
    assert.equal(r1.status, 0, r1.stderr);
    assert.equal(r1.stdout, r2.stdout, 'bench output must be 100% deterministic');
    const d = JSON.parse(r1.stdout);
    assert.equal(d.schema_version, 1);
    assert.equal(d.iqr_separated, true);
    assert.equal(d.passes_practical_gate, true);
    assert.equal(d.low_sample_warning, true);
    assert.ok(d.p_value < 0.01, `expected p < 0.01, got ${d.p_value}`);
    assert.ok(d.speedup_ratio > 2.5);
    assert.equal(d.verdict, 'IMPROVED');

    const noisyRes = runCli(CALC_SCRIPT, [
      'bench',
      '--before', '10.0,10.2,9.8,10.1,9.9,10.3,9.7',
      '--after', '9.9,10.1,9.8,10.0,9.8,10.2,9.6',
    ]);
    assert.equal(noisyRes.status, 0, noisyRes.stderr);
    const noisy = JSON.parse(noisyRes.stdout);
    assert.equal(noisy.passes_practical_gate, false);
    assert.equal(noisy.verdict, 'NO_SIGNIFICANT_CHANGE');

    withTempDir((tmp) => {
      const f = path.join(tmp, 'bench dir', 'samples file.json');
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify({ before: [2.1, 2.2, 2.3], after: [0.8, 0.9, 1.0] }), 'utf8');
      const lowRes = runCli(CALC_SCRIPT, ['bench', '--input', f]);
      assert.equal(lowRes.status, 0, lowRes.stderr);
      const low = JSON.parse(lowRes.stdout);
      assert.equal(low.verdict, 'INCONCLUSIVE_LOW_N');
      assert.equal(low.low_sample_warning, true);
    });
  });
});

describe('audit-ci.mjs contract & edge-case tests', () => {
  it('classifies default npm init stub test script as T0 and routes to bootstrap', () => {
    withTempDir((tmp) => {
      fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, 'package.json'),
        JSON.stringify({
          name: 'stub-demo',
          type: 'module',
          scripts: { test: 'echo "Error: no test specified" && exit 1' },
        }, null, 2),
        'utf8',
      );
      for (const name of ['a.mjs', 'b.mjs', 'c.mjs']) {
        fs.writeFileSync(path.join(tmp, 'src', name), `export const ${name[0]} = 1;\n`, 'utf8');
      }
      const res = runCli(AUDIT_SCRIPT, ['--root', tmp]);
      assert.equal(res.status, 0, res.stderr);
      const d = JSON.parse(res.stdout);
      assert.equal(d.schema_version, 1);
      assert.equal(d.provenance, 'Static-Lint');
      assert.equal(d.repo_state.axes.codebase, 'C1');
      assert.equal(d.repo_state.axes.tests, 'T0');
      assert.equal(d.repo_state.axes.ci, 'P0');
      assert.equal(d.repo_state.routed_modes.primary, 'bootstrap');
    });
  });

  it('enforces C2 AND rule: small repo >2 yrs old stays C1, not C2', () => {
    withTempDir((tmp) => {
      fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
      for (const name of ['a.mjs', 'b.mjs', 'c.mjs']) {
        fs.writeFileSync(path.join(tmp, 'src', name), `export const ${name[0]} = 1;\n`, 'utf8');
      }
      execFileSync('git', ['init', '-b', 'main'], { cwd: tmp, stdio: 'pipe', shell: false });
      execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: tmp, stdio: 'pipe', shell: false });
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmp, stdio: 'pipe', shell: false });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe', shell: false });
      execFileSync('git', ['commit', '-m', 'old commit'], {
        cwd: tmp,
        stdio: 'pipe',
        shell: false,
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z',
          GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z',
        },
      });
      const res = runCli(AUDIT_SCRIPT, ['--root', tmp]);
      assert.equal(res.status, 0, res.stderr);
      const d = JSON.parse(res.stdout);
      assert.equal(d.repo_state.axes.codebase, 'C1');
    });
  });

  it('exits 2 with --fail-on-error when high/critical findings exist and emits POSIX paths', () => {
    withTempDir((tmp) => {
      const wfDir = path.join(tmp, '.github', 'workflows');
      fs.mkdirSync(wfDir, { recursive: true });
      fs.writeFileSync(
        path.join(wfDir, 'ci.yml'),
        [
          'name: Bad',
          'on: [pull_request_target]',
          'jobs:',
          '  test:',
          '    runs-on: buildjet-4vcpu-ubuntu-2204',
          '    steps:',
          '      - uses: actions/checkout@v3',
          '        with:',
          '          ref: ${{ github.event.pull_request.head.sha }}',
          '      - run: echo "${{ github.event.pull_request.title }}"',
          '',
        ].join('\n'),
        'utf8',
      );
      const res = runCli(AUDIT_SCRIPT, ['--root', tmp, '--mode', 'audit', '--fail-on-error']);
      assert.equal(res.status, 2, `expected exit 2, got ${res.status}: ${res.stderr}`);
      const d = JSON.parse(res.stdout);
      assert.equal(d.confidence, 'heuristic-fallback');
      assert.ok(d.findings.length >= 3);
      for (const f of d.findings) {
        assert.ok(!f.file.includes('\\'), `non-POSIX path: ${f.file}`);
        assert.ok(Number.isInteger(f.line) && f.line >= 1, `expected 1-based line, got ${f.line}`);
      }
    });
  });
});

describe('QA security & bug regression tests (#51/#52)', () => {
  it('SEC-01: blocks ../ workspace traversal outside --root and handles package.json/* ENOTDIR', () => {
    withTempDir((outer) => {
      const sibling = path.join(outer, 'secret-sibling');
      fs.mkdirSync(sibling, { recursive: true });
      fs.writeFileSync(path.join(sibling, 'package.json'), JSON.stringify({ name: 'SECRET-OUTSIDE-PKG' }), 'utf8');

      const repoA = path.join(outer, 'repoA');
      fs.mkdirSync(repoA, { recursive: true });
      fs.writeFileSync(
        path.join(repoA, 'package.json'),
        JSON.stringify({ name: 'repo-a', workspaces: ['../secret-sibling', '../*'] }),
        'utf8',
      );
      const resA = runCli(AUDIT_SCRIPT, ['--root', repoA]);
      assert.equal(resA.status, 0, resA.stderr);
      assert.ok(!resA.stdout.includes('SECRET-OUTSIDE-PKG'), 'leaked sibling package outside --root');
      const pkgsA = JSON.parse(resA.stdout).repo_state.packages ?? [];
      assert.ok(pkgsA.every((p) => !String(p.path ?? '').startsWith('..')));

      const repoB = path.join(outer, 'repoB');
      fs.mkdirSync(repoB, { recursive: true });
      fs.writeFileSync(
        path.join(repoB, 'package.json'),
        JSON.stringify({ name: 'repo-b', workspaces: ['package.json/*'] }),
        'utf8',
      );
      const resB = runCli(AUDIT_SCRIPT, ['--root', repoB]);
      assert.equal(resB.status, 0, `ENOTDIR crash: ${resB.stderr}`);
    });
  });

  it('SEC-02: rejects invalid billing_model, guards __proto__ bucket, and strips ANSI from run.id/conclusion', () => {
    const baseRun = {
      id: '123\x1b[31m\r\nINJECTED_ID',
      workflow: 'ci.yml',
      event: '__proto__',
      head_branch: 'main',
      conclusion: 'weird\x1b[31m\nBAD_CONCLUSION',
      run_attempt: 1,
      created_at: '2026-12-01T10:00:00Z',
      run_started_at: '2026-12-01T10:00:00Z',
      updated_at: '2026-12-01T10:01:10Z',
      jobs: [{
        id: 1,
        name: 'test',
        run_attempt: 1,
        conclusion: 'success',
        labels: ['ubuntu-24.04'],
        created_at: '2026-12-01T10:00:00Z',
        started_at: '2026-12-01T10:00:00Z',
        completed_at: '2026-12-01T10:01:10Z',
        steps: [],
      }],
    };

    const badBilling = runCli(PROFILE_SCRIPT, ['--input', '-', '--format', 'md'], {
      input: JSON.stringify({
        schema_version: 1,
        platform: 'gha',
        billing_model: 'whole-minute-ceil`\n<script>alert(1)</script>',
        runs: [baseRun],
      }),
    });
    assert.equal(badBilling.status, 1, 'invalid billing_model must fail');
    assert.ok(!badBilling.stdout.includes('<script>'), 'leaked HTML into markdown stdout');

    const badBillingJson = runCli(PROFILE_SCRIPT, ['--input', '-'], {
      input: JSON.stringify({ schema_version: 1, platform: 'gha', billing_model: 'bogus-model', runs: [baseRun] }),
    });
    assert.equal(badBillingJson.status, 1);
    assert.equal(JSON.parse(badBillingJson.stderr).schema_version, 1);

    const protoRes = runCli(PROFILE_SCRIPT, ['--input', '-'], {
      input: JSON.stringify({ schema_version: 1, platform: 'gha', billing_model: 'whole-minute-ceil', runs: [baseRun] }),
    });
    assert.equal(protoRes.status, 0, protoRes.stderr);
    assert.ok(!protoRes.stdout.includes('\\u001b'), 'raw ANSI leaked in JSON output');
    assert.ok(protoRes.stdout.includes('"__proto__"'), '__proto__ event bucket was dropped by prototype setter');
    const parsed = JSON.parse(protoRes.stdout);
    const rs = parsed.runs_summary?.[0];
    if (rs) {
      assert.ok(!/[\x00-\x1f\x7f\x1b]/.test(String(rs.id)), `unsanitized run.id: ${JSON.stringify(rs.id)}`);
      assert.ok(!/[\x00-\x1f\x7f\x1b]/.test(String(rs.conclusion)), `unsanitized conclusion: ${JSON.stringify(rs.conclusion)}`);
    }
  });

  it('BUG-01: --workflow matches filename, path, and display name offline without dropping runs', () => {
    const trace = {
      schema_version: 1,
      platform: 'gha',
      synthetic: true,
      runs: [{
        id: 77,
        workflowName: 'CI',
        path: '.github/workflows/ci.yml',
        event: 'push',
        head_branch: 'main',
        conclusion: 'success',
        run_attempt: 1,
        created_at: '2026-12-01T10:00:00Z',
        run_started_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T10:01:00Z',
        jobs: [{
          id: 771,
          name: 'unit',
          run_attempt: 1,
          conclusion: 'success',
          labels: ['ubuntu-24.04'],
          created_at: '2026-12-01T10:00:00Z',
          started_at: '2026-12-01T10:00:00Z',
          completed_at: '2026-12-01T10:01:00Z',
          steps: [],
        }],
      }],
    };
    for (const wf of ['ci.yml', 'CI']) {
      const r = runCli(PROFILE_SCRIPT, ['--input', '-', '--workflow', wf], { input: JSON.stringify(trace) });
      assert.equal(r.status, 0, `workflow=${wf}: ${r.stderr}`);
      const d = JSON.parse(r.stdout);
      assert.equal(d.total_runs, 1, `expected workflow="${wf}" to match 1 run`);
    }
    const miss = runCli(PROFILE_SCRIPT, ['--input', '-', '--workflow', 'other.yml'], { input: JSON.stringify(trace) });
    assert.equal(miss.status, 0, miss.stderr);
    assert.equal(JSON.parse(miss.stdout).total_runs, 0);
  });

  it('BUG-01 (live): profileTrace with isLive:true does not drop server-filtered workflowName runs', async () => {
    const mod = await import(pathToFileURL(PROFILE_SCRIPT).href);
    if (typeof mod.profileTrace !== 'function') return;
    const livePayload = {
      platform: 'gha',
      runs: [{
        databaseId: 88,
        workflowName: 'CI',
        event: 'push',
        headBranch: 'main',
        conclusion: 'success',
        attempt: 1,
        createdAt: '2026-12-01T10:00:00Z',
        startedAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-01T10:01:00Z',
        jobs: [{
          id: 881,
          name: 'unit',
          run_attempt: 1,
          conclusion: 'success',
          labels: ['ubuntu-24.04'],
          created_at: '2026-12-01T10:00:00Z',
          started_at: '2026-12-01T10:00:00Z',
          completed_at: '2026-12-01T10:01:00Z',
          steps: [],
        }],
      }],
    };
    const res = mod.profileTrace(livePayload, { isLive: true, workflow: 'ci.yml' });
    assert.equal(res.total_runs, 1, 'live server-filtered runs must not be re-filtered against workflowName');
  });

  it('SEC-04: rejects --workflow=--paginate and leading-hyphen/dot --repo values with JSON error', () => {
    const cases = [
      ['--repo', 'owner/repo', '--workflow=--paginate'],
      ['--repo', 'owner/repo', '--workflow', '-R'],
      ['--repo=-owner/repo'],
      ['--repo', 'owner/-repo'],
      ['--repo', '.hidden/repo'],
      ['--repo', 'owner/..'],
    ];
    for (const args of cases) {
      const res = runCli(PROFILE_SCRIPT, args);
      assert.equal(res.status, 1, `expected exit 1 for ${JSON.stringify(args)}`);
      const errObj = JSON.parse(res.stderr);
      assert.equal(errObj.schema_version, 1);
      assert.ok(typeof errObj.error === 'string' && errObj.error.length > 0);
    }
  });

  it('SEC-07: detects github.head_ref, job write-all, quoted "on":, # ${{ }} comment expr, and unpinned docker://', () => {
    withTempDir((tmp) => {
      const wfDir = path.join(tmp, '.github', 'workflows');
      fs.mkdirSync(wfDir, { recursive: true });
      fs.writeFileSync(
        path.join(wfDir, 'sec.yml'),
        [
          'name: SecEdge',
          '"on":',
          '  pull_request_target:',
          'permissions:',
          '  contents: read',
          'concurrency:',
          '  group: sec-${{ github.ref }}',
          '  cancel-in-progress: true',
          'jobs:',
          '  risky:',
          '    runs-on: ubuntu-24.04',
          '    timeout-minutes: 10',
          '    permissions: write-all',
          '    steps:',
          '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
          '        with:',
          '          ref: ${{ github.event.pull_request.head.sha }}',
          '      - uses: docker://alpine:latest',
          '      - run: echo ${{ github.head_ref }}',
          '      - run: |',
          '          # ${{ github.event.pull_request.title }}',
          '          echo safe',
          '',
        ].join('\n'),
        'utf8',
      );
      const res = runCli(AUDIT_SCRIPT, ['--root', tmp, '--mode', 'audit', '--fail-on-error']);
      assert.equal(res.status, 2, `expected exit 2, got ${res.status}: ${res.stderr}`);
      const findings = JSON.parse(res.stdout).findings;
      const ids = findings.map((f) => f.id);
      assert.ok(ids.includes('GHA-PULL-REQUEST-TARGET'), `missing GHA-PULL-REQUEST-TARGET in ${ids}`);
      assert.ok(ids.some((id) => /PERM|WRITE/i.test(id)), `missing write-all permissions finding in ${ids}`);
      assert.ok(ids.includes('GHA-UNPINNED-ACTION'), `missing unpinned docker:// finding in ${ids}`);
      const exprHits = findings.filter((f) => f.id === 'GHA-EXPR-INJECTION');
      assert.ok(exprHits.length >= 2, `expected >= 2 GHA-EXPR-INJECTION (head_ref + comment), got ${exprHits.length}`);
    });
  });

  it('BUG-02: preserves explicit platform: "gha" when schema_version: 1 is present', () => {
    const res = runCli(PROFILE_SCRIPT, ['--input', path.join(TRACES_DIR, 'r1-parallel-dag.json')]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(JSON.parse(res.stdout).platform, 'gha');
  });

  it('F-05: emits flaky:suspected (not bare flaky) on offline static cues and avoids auto-routing stabilize-flakiness', () => {
    withTempDir((tmp) => {
      fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'test'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'cue-demo', type: 'module', scripts: { test: 'node --test' } }), 'utf8');
      for (const n of ['a.mjs', 'b.mjs', 'c.mjs']) {
        fs.writeFileSync(path.join(tmp, 'src', n), `export const ${n[0]} = 1;\n`, 'utf8');
      }
      fs.writeFileSync(
        path.join(tmp, 'test', 'sample.test.mjs'),
        'import { it } from "node:test";\nit("x", async () => { await new Promise((r) => setTimeout(r, 5)); await new Promise((r) => setTimeout(r, 5)); });\nit.skip("y", () => {});\n',
        'utf8',
      );
      const res = runCli(AUDIT_SCRIPT, ['--root', tmp, '--mode', 'inventory']);
      assert.equal(res.status, 0, res.stderr);
      const st = JSON.parse(res.stdout).repo_state;
      assert.ok(!st.flags.includes('flaky'), `unexpected bare "flaky" flag: ${JSON.stringify(st.flags)}`);
      assert.notEqual(st.routed_modes.primary, 'stabilize-flakiness');
    });

    const selfRes = runCli(AUDIT_SCRIPT, ['--root', ROOT, '--mode', 'inventory']);
    assert.equal(selfRes.status, 0, selfRes.stderr);
    const selfSt = JSON.parse(selfRes.stdout).repo_state;
    assert.ok(!selfSt.flags.includes('flaky'), `self-dogfood emitted bare "flaky": ${JSON.stringify(selfSt.flags)}`);
    assert.notEqual(selfSt.routed_modes.primary, 'stabilize-flakiness');
  });
});

describe('v1.1.0 profile-ci.mjs & calc-breakeven.mjs regressions (P1-18..20, P2-32..43)', async () => {
  const prof = await import(pathToFileURL(PROFILE_SCRIPT).href);
  const calc = await import(pathToFileURL(CALC_SCRIPT).href);

  it('P1-18: billable.UBUNTU.total_ms === 0 sets rate_basis "private-list-equivalent" and warns', () => {
    const out = prof.profileTrace(
      {
        schema_version: 1,
        platform: 'gha',
        runs: [
          {
            id: 47646495152,
            name: 'CI',
            workflow: 'ci.yml',
            event: 'push',
            head_branch: 'main',
            conclusion: 'success',
            run_attempt: 1,
            created_at: '2026-12-06T11:56:49Z',
            run_started_at: '2026-12-06T11:56:55Z',
            updated_at: '2026-12-06T11:57:50Z',
            timing: {
              billable: {
                UBUNTU: { total_ms: 0, jobs: 1, job_runs: [{ job_id: 101, duration_ms: 0 }] },
              },
            },
            jobs: [
              {
                id: 101,
                name: 'validate',
                run_attempt: 1,
                conclusion: 'success',
                labels: ['ubuntu-24.04'],
                created_at: '2026-12-06T11:56:49Z',
                started_at: '2026-12-06T11:56:55Z',
                completed_at: '2026-12-06T11:57:42Z',
                steps: [],
              },
            ],
          },
        ],
      },
      { isLive: true },
    );
    assert.equal(out.rate_basis, 'private-list-equivalent');
    assert.ok(Array.isArray(out.warnings) && out.warnings.length >= 1, 'expected public-repo $0 warning');
    assert.match(out.warnings.join(' '), /total_ms=0|public|\$0/i);
    const md = prof.formatMd(out);
    assert.match(md, /private-list/i);
  });

  it('P1-19: partial re-run preserves passing attempt-1 jobs (billed_min=10, wasted_retry_min=3, build in slow_jobs)', () => {
    const out = prof.profileTrace({
      schema_version: 1,
      platform: 'gha',
      synthetic: true,
      runs: [
        {
          id: 2001,
          name: 'CI',
          workflow: 'ci.yml',
          event: 'pull_request',
          head_branch: 'feat/partial',
          conclusion: 'success',
          run_attempt: 2,
          created_at: '2026-12-01T10:00:00Z',
          run_started_at: '2026-12-01T10:00:00Z',
          updated_at: '2026-12-01T10:15:00Z',
          jobs: [
            {
              id: 201,
              name: 'lint',
              run_attempt: 1,
              conclusion: 'success',
              labels: ['ubuntu-24.04'],
              created_at: '2026-12-01T10:00:00Z',
              started_at: '2026-12-01T10:00:00Z',
              completed_at: '2026-12-01T10:02:00Z',
              steps: [],
            },
            {
              id: 202,
              name: 'build',
              run_attempt: 1,
              conclusion: 'success',
              labels: ['ubuntu-24.04'],
              created_at: '2026-12-01T10:00:00Z',
              started_at: '2026-12-01T10:00:00Z',
              completed_at: '2026-12-01T10:05:00Z',
              steps: [],
            },
            {
              id: 203,
              name: 'test',
              run_attempt: 1,
              conclusion: 'failure',
              labels: ['ubuntu-24.04'],
              created_at: '2026-12-01T10:05:00Z',
              started_at: '2026-12-01T10:05:00Z',
              completed_at: '2026-12-01T10:08:00Z',
              steps: [],
            },
            {
              id: 204,
              name: 'test',
              run_attempt: 2,
              conclusion: 'success',
              labels: ['ubuntu-24.04'],
              created_at: '2026-12-01T10:12:00Z',
              started_at: '2026-12-01T10:12:00Z',
              completed_at: '2026-12-01T10:15:00Z',
              steps: [],
            },
          ],
        },
      ],
    });
    assert.equal(out.billed_min, 10);
    assert.equal(out.total_billed_min_incl_retries, 13);
    assert.equal(out.retry_flake.wasted_retry_min, 3);
    const jobNames = out.slow_jobs.map((j) => j.job ?? j.name);
    assert.ok(jobNames.includes('build'), `expected "build" in slow_jobs: ${JSON.stringify(jobNames)}`);
    assert.ok(jobNames.includes('lint'), `expected "lint" in slow_jobs: ${JSON.stringify(jobNames)}`);
    assert.ok(jobNames.includes('test'), `expected "test" in slow_jobs: ${JSON.stringify(jobNames)}`);
  });

  it('P1-20: resolveGhaRate accurately prices macOS, GPU, ARM 96-core, word-bound xl, and mixed-case --rates', () => {
    const warnings = [];
    const mac16 = prof.resolveGhaRate(['macos-15-16-cores'], null, warnings);
    assert.ok(mac16 >= 0.077, `macos-15-16-cores must use macOS rate, got ${mac16}`);
    assert.notEqual(mac16, 0.042, 'must not fall through to Linux x64 16-core rate');

    const macArm8 = prof.resolveGhaRate(['macos-15-arm64-8core'], null, warnings);
    assert.ok(macArm8 >= 0.062, `macos-15-arm64-8core must use macOS rate, got ${macArm8}`);

    assert.equal(prof.resolveGhaRate(['macos-15-xltest'], null, warnings), 0.062);

    const gpu8 = prof.resolveGhaRate(['ubuntu-24.04-gpu-8core'], null, warnings);
    assert.ok(gpu8 >= 0.052, `GPU runner must not fall through to CPU $0.022, got ${gpu8}`);
    assert.ok(warnings.some((w) => /gpu/i.test(w)), `expected GPU warning in ${JSON.stringify(warnings)}`);

    const arm96 = prof.resolveGhaRate(['ubuntu-24.04-arm-96core'], null, warnings);
    assert.ok(arm96 >= 0.098, `ubuntu-24.04-arm-96core must not fall back to 2-core $0.005, got ${arm96}`);
    assert.ok(
      arm96 === 0.146 || warnings.some((w) => /arm64|96core/i.test(w)),
      `expected 96c SKU rate or explicit warning, got ${arm96} / ${JSON.stringify(warnings)}`,
    );
    assert.equal(prof.resolveGhaRate(['self-hosted'], null, warnings), 0);
    assert.equal(prof.resolveGhaRate(['ubuntu-slim'], null, warnings), 0.002);
    assert.equal(prof.resolveGhaRate(['Ubuntu-Custom'], { 'Ubuntu-Custom': 0.099 }), 0.099);

    withTempDir((tmp) => {
      const mixedFile = path.join(tmp, 'rates.json');
      fs.writeFileSync(mixedFile, JSON.stringify({ 'Ubuntu-24.04': 0.05 }), 'utf8');
      const okRes = runCli(PROFILE_SCRIPT, [
        '--input', path.join(TRACES_DIR, 'r5-rounding-tax.json'),
        '--rates', mixedFile,
      ]);
      assert.equal(okRes.status, 0, okRes.stderr);
      const d = JSON.parse(okRes.stdout);
      assert.equal(d.rate_basis, 'custom');
      approx(d.est_usd_per_successful_run, 0.3, 0.001, 'custom mixed-case rate');

      const arrFile = path.join(tmp, 'bad-rates.json');
      fs.writeFileSync(arrFile, '[]', 'utf8');
      const badRes = runCli(PROFILE_SCRIPT, [
        '--input', path.join(TRACES_DIR, 'r5-rounding-tax.json'),
        '--rates', arrFile,
      ]);
      assert.equal(badRes.status, 1, 'JSON array --rates must be rejected');
    });
  });

  it('NIT-01: resolveGhaRate prices standard windows-11-arm at $0.010 and explicit 2-core Windows ARM64 at $0.008', () => {
    assert.equal(prof.resolveGhaRate(['windows-11-arm']), 0.01);
    assert.equal(prof.resolveGhaRate(['windows-2025-arm64-2core']), 0.008);
    assert.equal(prof.resolveGhaRate(['windows-11-arm-2core']), 0.008);
    assert.equal(prof.resolveGhaRate(['windows-latest-arm64-2-cores']), 0.008);
  });

  it('P2-32/37/38: accepts .github/workflows/ prefix, --cache-limit-gb, and expands untrusted_fields', () => {
    const wfRes = runCli(PROFILE_SCRIPT, [
      '--input', path.join(TRACES_DIR, 'r1-parallel-dag.json'),
      '--workflow', '.github/workflows/ci.yml',
    ]);
    assert.equal(wfRes.status, 0, wfRes.stderr);

    const cacheRes = runCli(PROFILE_SCRIPT, [
      '--input', path.join(TRACES_DIR, 'r6-cache-churn.json'),
      '--cache-limit-gb', '20',
    ]);
    assert.equal(cacheRes.status, 0, cacheRes.stderr);
    const cd = JSON.parse(cacheRes.stdout);
    approx(cd.cache_quota.utilization_pct, 47.0, 0.2, 'utilization under 20 GiB limit');
    assert.equal(cd.cache_quota.quota_warning, false);

    for (const field of ['workflow', 'branch', 'job', 'step', 'id', 'event', 'conclusion']) {
      assert.ok(cd.untrusted_fields.includes(field), `missing untrusted_fields "${field}"`);
    }
  });

  it('P2-40/41/42/43: calc-breakeven --provenance, --dl-mb-per-sec, --merged-rate-usd, boundary rounding, zero p50', () => {
    // --provenance on bench (valid + invalid rejection)
    const provRes = runCli(CALC_SCRIPT, [
      'bench',
      '--before', '10,11,12,13,14',
      '--after', '4,5,6,7,8',
      '--provenance', 'Measured-CI-Live',
    ]);
    assert.equal(provRes.status, 0, provRes.stderr);
    assert.equal(JSON.parse(provRes.stdout).provenance, 'Measured-CI-Live');

    const badProv = runCli(CALC_SCRIPT, [
      'bench',
      '--before', '10,11,12,13,14',
      '--after', '4,5,6,7,8',
      '--provenance', 'Invented-Label',
    ]);
    assert.equal(badProv.status, 1, 'invalid --provenance must exit 1');

    // --dl-mb-per-sec / --ul-mb-per-sec canonical MB/s flags
    const mbRes = runCli(CALC_SCRIPT, [
      'cache',
      '--size-mb', '180',
      '--cold-sec', '30',
      '--miss-rate', '0.25',
      '--dl-mb-per-sec', '70',
      '--ul-mb-per-sec', '70',
      '--extract-sec', '3',
      '--compress-sec', '4',
      '--relink-sec', '3',
      '--api-sec', '2',
    ]);
    assert.equal(mbRes.status, 0, mbRes.stderr);
    const mb = JSON.parse(mbRes.stdout);
    assert.equal(mb.units, 'MB/s');
    approx(mb.expected_sec, 17.57, 0.05, 'expected_sec with --dl-mb-per-sec');
    assert.equal(mb.recommendation, 'CACHE');

    // Rounded boundary consistency: displayed delta_pct === -10 agrees with CACHE
    const boundRes = runCli(CALC_SCRIPT, [
      'cache', '--size-mb', '0', '--cold-sec', '100', '--miss-rate', '0', '--api-sec', '90.004',
    ]);
    assert.equal(boundRes.status, 0, boundRes.stderr);
    const bound = JSON.parse(boundRes.stdout);
    assert.equal(bound.delta_pct, -10);
    assert.equal(bound.recommendation, 'CACHE');

    // --merged-rate-usd on split + reject cross-subcommand flag leakage
    const splitRes = runCli(CALC_SCRIPT, [
      'split',
      '--overhead-sec', '30',
      '--tasks', '120,120,120,120',
      '--shards', '4',
      '--merged-cores', '8',
      '--rate-usd', '0.006',
      '--merged-rate-usd', '0.022',
    ]);
    assert.equal(splitRes.status, 0, splitRes.stderr);
    const sp = JSON.parse(splitRes.stdout);
    approx(sp.merged.est_usd, 0.066, 0.0005, 'merged 3 min * $0.022');
    approx(sp.split.est_usd, 0.072, 0.0005, 'split 12 min * $0.006');

    const leakRes = runCli(CALC_SCRIPT, ['cache', '--size-mb', '10', '--cold-sec', '10', '--shards', '2']);
    assert.equal(leakRes.status, 1, 'cross-subcommand --shards on cache must fail');

    // before.p50 === 0 -> delta_pct: null, speedup_ratio: null, md shows "n/a" (not "nullx")
    const zero = calc.calcBench([0, 0, 0, 0, 0], [1, 1, 1, 1, 1]);
    assert.equal(zero.speedup_ratio, null);
    assert.equal(zero.delta_pct, null);
    const zeroMd = calc.formatMd(zero);
    assert.ok(!zeroMd.includes('nullx'), `markdown emitted nullx: ${zeroMd}`);
    assert.match(zeroMd, /n\/a/);
  });
});

describe('v1.1.0 audit-ci.mjs linter & workspace regressions (P1-21..30)', () => {
  function auditYaml(relPath, content, mode = 'audit') {
    return withTempDir((tmp) => {
      const target = path.join(tmp, relPath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, 'utf8');
      const res = runCli(AUDIT_SCRIPT, ['--root', tmp, '--mode', mode]);
      assert.equal(res.status, 0, res.stderr);
      return JSON.parse(res.stdout);
    });
  }

  it('P1-21: GitLab flow-mapping default: { interruptible: true } and rules: [{ changes: [...] }] produce 0 FP', () => {
    const d = auditYaml(
      '.gitlab-ci.yml',
      [
        'default: { interruptible: true }',
        'stages: [build, test]',
        'build_app:',
        '  stage: build',
        '  rules: [{ if: \'$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH\' }, { changes: [src/**/*] }]',
        '  script: [npm ci]',
        'test_app:',
        '  stage: test',
        '  needs: [build_app]',
        '  rules: [{ changes: [src/**/*, test/**/*] }]',
        '  script: [node --test]',
        '',
      ].join('\n'),
    );
    const ids = d.findings.map((f) => f.id);
    assert.ok(!ids.includes('GL-NO-INTERRUPTIBLE'), `FP GL-NO-INTERRUPTIBLE: ${ids}`);
    assert.ok(!ids.includes('GL-NO-RULES-CHANGES'), `FP GL-NO-RULES-CHANGES: ${ids}`);
  });

  it('P1-22: detects GHA-EXPR-INJECTION via run: |2, multiline plain, format(...), flow step, workflow_run, and dash-only step', () => {
    const d = auditYaml(
      '.github/workflows/inject.yml',
      [
        'name: Inject',
        'on: [pull_request]',
        'permissions: { contents: read }',
        'concurrency:',
        '  group: inj-${{ github.ref }}',
        '  cancel-in-progress: true',
        'jobs:',
        '  test:',
        '    runs-on: ubuntu-24.04',
        '    timeout-minutes: 10',
        '    steps:',
        '      -',
        '        uses: actions/checkout@v3',
        '      - name: indent block',
        '        run: |2',
        '          echo "${{ github.event.pull_request.title }}"',
        '      - name: plain multiline',
        '        run:',
        '          echo "${{ github.head_ref }}"',
        '      - name: format wrapper',
        '        run: echo "${{ format(\'{0}\', github.event.pull_request.title) }}"',
        '      - { name: flow step, run: "echo ${{ github.event.pull_request.body }}" }',
        '      - name: workflow_run branch',
        '        run: echo "${{ github.event.workflow_run.head_branch }}"',
        '',
      ].join('\n'),
    );
    const inj = d.findings.filter((f) => f.id === 'GHA-EXPR-INJECTION');
    assert.ok(inj.length >= 5, `expected >= 5 GHA-EXPR-INJECTION findings, got ${inj.length}: ${JSON.stringify(inj)}`);
    const outdated = d.findings.filter((f) => f.id === 'GHA-OUTDATED-CORE-ACTION');
    assert.ok(outdated.length >= 1, 'dash-only step actions/checkout@v3 must be flagged');
  });

  it('P1-23: flags unpinned remote reusable workflow, avoids GHA-NO-TIMEOUT FP, and prevents step timeout masking', () => {
    const d = auditYaml(
      '.github/workflows/caller.yml',
      [
        'name: Caller',
        'on: [pull_request]',
        'permissions: { contents: read }',
        'concurrency: { group: c-${{ github.ref }}, cancel-in-progress: true }',
        'jobs:',
        '  call_remote:',
        '    uses: org/repo/.github/workflows/reusable.yml@v2',
        '    with:',
        '      steps: "lint,test"',
        '  normal_missing_job_timeout:',
        '    runs-on: ubuntu-24.04',
        '    steps:',
        '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
        '      - name: fast step',
        '        timeout-minutes: 2',
        '        run: echo hi',
        '',
      ].join('\n'),
    );
    const unpinned = d.findings.filter((f) => f.id === 'GHA-UNPINNED-ACTION');
    assert.ok(unpinned.length >= 1, `unpinned remote reusable workflow missed: ${JSON.stringify(d.findings)}`);
    const noTimeout = d.findings.filter((f) => f.id === 'GHA-NO-TIMEOUT');
    assert.equal(noTimeout.length, 1, `expected exactly 1 GHA-NO-TIMEOUT (not caller), got ${JSON.stringify(noTimeout)}`);
    assert.ok(noTimeout[0].line >= 10, `expected timeout finding on normal_missing_job_timeout, got line ${noTimeout[0].line}`);
  });

  it('P1-24/25/26: zero FPs on !**/node_modules, permissions: read-all + paths-filter, repos: cirrus-cli, and quote escapes', () => {
    const d = auditYaml(
      '.github/workflows/clean-edge.yml',
      [
        'name: CleanEdge',
        'on: [pull_request]',
        'permissions: read-all',
        'concurrency: { group: ce-${{ github.ref }}, cancel-in-progress: true }',
        'jobs:',
        '  check:',
        '    runs-on: "ubuntu-24.04\\\\" # buildjet-4vcpu',
        '    timeout-minutes: 10',
        '    env:',
        '      repos: cirrus-cli',
        '    steps:',
        '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
        '      - uses: dorny/paths-filter@3d3c42e5aac5ba805825da76410c181273ba90b1',
        '        with:',
        '          filters: "src: [src/**]"',
        '      - uses: actions/cache@3d3c42e5aac5ba805825da76410c181273ba90b1',
        '        with:',
        '          key: "dist-${{ hashFiles(\'package-lock.json\') }}\\\\" # node_modules',
        '          path: |',
        '            dist',
        '            !**/node_modules',
        '  single_quote_runner:',
        '    runs-on: \'ubuntu-24.04\\\' # buildjet-4vcpu',
        '    timeout-minutes: 5',
        '    steps:',
        '      - run: echo ok',
        '',
      ].join('\n'),
    );
    const ids = d.findings.map((f) => f.id);
    assert.ok(!ids.includes('GHA-CACHE-THRASH'), `FP GHA-CACHE-THRASH: ${JSON.stringify(d.findings)}`);
    assert.ok(!ids.includes('GHA-MISSING-PR-PERM'), `FP GHA-MISSING-PR-PERM: ${JSON.stringify(d.findings)}`);
    assert.ok(!ids.includes('GHA-SUNSET-RUNNER'), `FP GHA-SUNSET-RUNNER: ${JSON.stringify(d.findings)}`);
  });

  it('P1-27: detects outdated SHA-pinned core action via trailing # v4.1.1 pin comment', () => {
    const d = auditYaml(
      '.github/workflows/stale-sha.yml',
      [
        'name: StaleSha',
        'on: [pull_request]',
        'permissions: { contents: read }',
        'concurrency: { group: ss-${{ github.ref }}, cancel-in-progress: true }',
        'jobs:',
        '  test:',
        '    runs-on: ubuntu-24.04',
        '    timeout-minutes: 10',
        '    steps:',
        '      - uses: actions/checkout@b4ffde65f46336ab88eb53be808477a3936bae11 # v4.1.1',
        '      - run: echo ok',
        '',
      ].join('\n'),
    );
    const stale = d.findings.filter((f) => f.id === 'GHA-OUTDATED-CORE-ACTION');
    assert.ok(stale.length >= 1, `expected GHA-OUTDATED-CORE-ACTION via pin comment, got ${JSON.stringify(d.findings)}`);
  });

  it('P1-28: checks every GitLab cache array entry and avoids build_latest / prototype_deploy substring FP', () => {
    const d = auditYaml(
      '.gitlab-ci.yml',
      [
        'default: { interruptible: true }',
        'stages: [build, test, deploy]',
        'build_latest:',
        '  stage: build',
        '  cache:',
        '    key: { files: [package-lock.json] }',
        '    paths: [.npm/]',
        '    policy: pull-push',
        '  rules: [{ changes: [src/**/*] }]',
        '  script: [npm ci]',
        'prototype_deploy:',
        '  stage: deploy',
        '  needs: [build_latest]',
        '  cache:',
        '    key: { files: [package-lock.json] }',
        '    paths: [.npm/]',
        '    policy: pull-push',
        '  rules: [{ changes: [src/**/*] }]',
        '  script: [echo deploy]',
        'unit_test:',
        '  stage: test',
        '  needs: [build_latest]',
        '  cache:',
        '    - key: { files: [package-lock.json] }',
        '      paths: [.npm/]',
        '      policy: pull',
        '    - key: static-second-entry',
        '      paths: [.cache/]',
        '  rules: [{ changes: [src/**/*] }]',
        '  script: [node --test]',
        '',
      ].join('\n'),
    );
    const noKeyFiles = d.findings.filter((f) => f.id === 'GL-CACHE-NO-KEY-FILES');
    assert.ok(noKeyFiles.length >= 1, `missed unkeyed 2nd cache array entry: ${JSON.stringify(d.findings)}`);
    const pullPush = d.findings.filter((f) => f.id === 'GL-CACHE-PULL-PUSH');
    assert.equal(pullPush.length, 1, `expected only unit_test 2nd cache item (not build_latest/prototype_deploy): ${JSON.stringify(pullPush)}`);
    assert.ok(pullPush[0].line >= 20, `unexpected pull-push FP on line ${pullPush[0].line}`);
  });

  it('P1-29: detects C3 polyglot workspaces (Cargo exclude-first, pnpm onlyBuiltDependencies, go.work //, uv, .sln)', () => {
    // 1) Cargo.toml with exclude before members
    withTempDir((tmp) => {
      fs.writeFileSync(
        path.join(tmp, 'Cargo.toml'),
        '[workspace]\nexclude = ["old"]\nmembers = ["crates/*"]\n\n[profile.release]\nlto = true\n',
        'utf8',
      );
      for (const c of ['core', 'cli']) {
        const dir = path.join(tmp, 'crates', c);
        fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'Cargo.toml'), `[package]\nname = "${c}"\nversion = "0.1.0"\n`, 'utf8');
        fs.writeFileSync(path.join(dir, 'src', 'lib.rs'), 'pub fn ok() -> bool { true }\n', 'utf8');
      }
      const d = JSON.parse(runCli(AUDIT_SCRIPT, ['--root', tmp, '--mode', 'inventory']).stdout);
      assert.equal(d.repo_state.axes.codebase, 'C3', `Cargo C3 failed: ${JSON.stringify(d.repo_state)}`);
    });

    // 2) pnpm-workspace.yaml ignores onlyBuiltDependencies and handles libs/**
    withTempDir((tmp) => {
      fs.writeFileSync(
        path.join(tmp, 'pnpm-workspace.yaml'),
        'packages:\n  - "packages/*"\n  - "libs/**"\nonlyBuiltDependencies:\n  - esbuild\n',
        'utf8',
      );
      fs.mkdirSync(path.join(tmp, 'esbuild'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'packages', 'api'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'packages', 'api', 'package.json'), '{"name":"api"}\n', 'utf8');
      fs.mkdirSync(path.join(tmp, 'libs', 'deep', 'mod'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'libs', 'deep', 'mod', 'package.json'), '{"name":"mod"}\n', 'utf8');
      const d = JSON.parse(runCli(AUDIT_SCRIPT, ['--root', tmp, '--mode', 'inventory']).stdout);
      const paths = (d.repo_state.packages ?? []).map((p) => p.path);
      assert.equal(d.repo_state.axes.codebase, 'C3', `pnpm C3 failed: ${JSON.stringify(paths)}`);
      assert.ok(!paths.includes('esbuild'), `bogus esbuild package leaked from onlyBuiltDependencies: ${JSON.stringify(paths)}`);
      assert.ok(paths.some((p) => p.includes('libs/deep/mod')), `missed nested libs/** package: ${JSON.stringify(paths)}`);
    });

    // 3) go.work with inline // comments
    withTempDir((tmp) => {
      fs.writeFileSync(
        path.join(tmp, 'go.work'),
        'go 1.24\n\nuse (\n\t./svc-a // primary service\n\t./svc-b // worker service\n)\n',
        'utf8',
      );
      for (const s of ['svc-a', 'svc-b']) {
        fs.mkdirSync(path.join(tmp, s), { recursive: true });
        fs.writeFileSync(path.join(tmp, s, 'go.mod'), `module example.invalid/${s}\n\ngo 1.24\n`, 'utf8');
        fs.writeFileSync(path.join(tmp, s, 'main.go'), 'package main\nfunc main() {}\n', 'utf8');
      }
      const d = JSON.parse(runCli(AUDIT_SCRIPT, ['--root', tmp, '--mode', 'inventory']).stdout);
      assert.equal(d.repo_state.axes.codebase, 'C3', `go.work C3 failed: ${JSON.stringify(d.repo_state)}`);
      const paths = (d.repo_state.packages ?? []).map((p) => p.path);
      assert.ok(paths.includes('svc-a') && paths.includes('svc-b'), `expected svc-a & svc-b, got ${JSON.stringify(paths)}`);
    });

    // 4) Python [tool.uv.workspace]
    withTempDir((tmp) => {
      fs.writeFileSync(
        path.join(tmp, 'pyproject.toml'),
        '[project]\nname = "uv-mono"\nversion = "0.1.0"\n\n[tool.uv.workspace]\nmembers = ["libs/*"]\n',
        'utf8',
      );
      for (const lib of ['alpha', 'beta']) {
        fs.mkdirSync(path.join(tmp, 'libs', lib), { recursive: true });
        fs.writeFileSync(path.join(tmp, 'libs', lib, 'pyproject.toml'), `[project]\nname = "${lib}"\nversion = "0.1.0"\n`, 'utf8');
        fs.writeFileSync(path.join(tmp, 'libs', lib, '__init__.py'), 'VALUE = 1\n', 'utf8');
      }
      const d = JSON.parse(runCli(AUDIT_SCRIPT, ['--root', tmp, '--mode', 'inventory']).stdout);
      assert.equal(d.repo_state.axes.codebase, 'C3', `uv workspace C3 failed: ${JSON.stringify(d.repo_state)}`);
    });

    // 5) .NET App.sln with multi-project *.csproj
    withTempDir((tmp) => {
      fs.writeFileSync(
        path.join(tmp, 'App.sln'),
        [
          'Microsoft Visual Studio Solution File, Format Version 12.00',
          'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Web", "src\\Web\\Web.csproj", "{11111111-1111-1111-1111-111111111111}"',
          'EndProject',
          'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Core", "src\\Core\\Core.csproj", "{22222222-2222-2222-2222-222222222222}"',
          'EndProject',
          '',
        ].join('\n'),
        'utf8',
      );
      for (const proj of ['Web', 'Core']) {
        fs.mkdirSync(path.join(tmp, 'src', proj), { recursive: true });
        fs.writeFileSync(
          path.join(tmp, 'src', proj, `${proj}.csproj`),
          '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>\n',
          'utf8',
        );
      }
      const d = JSON.parse(runCli(AUDIT_SCRIPT, ['--root', tmp, '--mode', 'inventory']).stdout);
      assert.equal(d.repo_state.axes.codebase, 'C3', `.NET .sln C3 failed: ${JSON.stringify(d.repo_state)}`);
    });
  });

  it('P1-30: raw YAML comments and package-manager-cache: false cannot spoof ci: "P3"', () => {
    const d = auditYaml(
      '.github/workflows/spoof.yml',
      [
        'name: Spoof',
        'on: [push]',
        '# concurrency: none',
        '# timeout-minutes: 0',
        '# merge_group: todo',
        '# schedule: daily',
        '# npm test',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-24.04',
        '    steps:',
        '      - uses: actions/checkout@v7',
        '      - uses: actions/setup-node@v7',
        '        with:',
        '          node-version: "24"',
        '          package-manager-cache: false',
        '      - run: echo "no tests"',
        '',
      ].join('\n'),
      'all',
    );
    assert.notEqual(d.repo_state.axes.ci, 'P3', `comment-spoofed workflow awarded P3: ${JSON.stringify(d.repo_state.axes)}`);
  });
});

describe('v1.1.0 analyze-tests.mjs intra-job report analyzer', () => {
  it('--help exits 0 and unknown flag exits 1 with structured JSON error', () => {
    const help = runCli(ANALYZE_SCRIPT, ['--help']);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /usage/i);

    const bad = runCli(ANALYZE_SCRIPT, ['--no-such-flag']);
    assert.equal(bad.status, 1);
    const errObj = JSON.parse(bad.stderr);
    assert.equal(errObj.schema_version, 1);
    assert.equal(typeof errObj.error, 'string');
    assert.ok(errObj.error.length > 0);
  });

  it('parses JUnit XML: slow tests, flakyFailure + duplicate retry flake, skipped, and XML entity unescaping', () => {
    const res = runCli(ANALYZE_SCRIPT, [
      '--input', path.join(REPORTS_DIR, 'sample-junit.xml'),
      '--group-by', 'test',
    ]);
    assert.equal(res.status, 0, res.stderr);
    const d = JSON.parse(res.stdout);
    assert.equal(d.schema_version, 1);
    assert.equal(d.provenance, 'Measured-Local');
    assert.ok(d.summary.total_tests >= 8, `expected >= 8 tests, got ${d.summary.total_tests}`);
    assert.equal(d.summary.skipped, 1);
    assert.ok(d.summary.flaky_count >= 2, `expected >= 2 flaky tests (flakyFailure + fail/pass retry), got ${d.summary.flaky_count}`);
    assert.ok(Array.isArray(d.flaky_tests) && d.flaky_tests.length >= 2);
    assert.ok(Array.isArray(d.slowest_items) && d.slowest_items.length >= 1);
    approx(d.summary.max_item_sec, 92.4, 0.05, 'slowest JUnit test');
    const slowestText = JSON.stringify(d.slowest_items);
    assert.ok(slowestText.includes('&') && !slowestText.includes('&amp;'), 'expected &amp; unescaped in JUnit test name');
    assert.ok(typeof d.tasks_csv === 'string' && d.tasks_csv.length > 0);
  });

  it('parses CTRF JSON: ms -> sec conversion, flaky flag, failed & skipped counts', () => {
    const res = runCli(ANALYZE_SCRIPT, [
      '--input', path.join(REPORTS_DIR, 'sample-ctrf.json'),
      '--parser', 'ctrf',
    ]);
    assert.equal(res.status, 0, res.stderr);
    const d = JSON.parse(res.stdout);
    assert.equal(d.schema_version, 1);
    assert.equal(d.summary.total_tests, 7);
    assert.equal(d.summary.passed, 5);
    assert.equal(d.summary.failed, 1);
    assert.equal(d.summary.skipped, 1);
    assert.equal(d.summary.flaky_count, 1);
    approx(d.summary.max_item_sec, 64.2, 0.05, 'slowest CTRF item');
    assert.ok(d.flaky_tests.length === 1);
  });

  it('parses Playwright JSON: nested suites, flaky status with retries, and ms -> sec durations', () => {
    const res = runCli(ANALYZE_SCRIPT, [
      '--input', path.join(REPORTS_DIR, 'sample-playwright.json'),
      '--parser', 'playwright',
      '--group-by', 'file',
    ]);
    assert.equal(res.status, 0, res.stderr);
    const d = JSON.parse(res.stdout);
    assert.equal(d.schema_version, 1);
    assert.equal(d.summary.total_tests, 6);
    assert.equal(d.summary.skipped, 1);
    assert.equal(d.summary.failed, 1);
    assert.equal(d.summary.flaky_count, 1);
    assert.ok(d.slowest_items.length >= 3);
    assert.ok(d.flaky_tests.length === 1);
  });

  it('supports stdin (-), --shards 3 LPT preview, --format md, and pipes tasks_csv into calc-breakeven.mjs split', () => {
    const xml = fs.readFileSync(path.join(REPORTS_DIR, 'sample-junit.xml'), 'utf8');
    const stdinRes = runCli(
      ANALYZE_SCRIPT,
      ['--input', '-', '--parser', 'junit', '--shards', '3', '--group-by', 'file'],
      { input: xml },
    );
    assert.equal(stdinRes.status, 0, stdinRes.stderr);
    const d = JSON.parse(stdinRes.stdout);
    assert.ok(d.shard_preview && typeof d.shard_preview === 'object', 'expected shard_preview for --shards 3');
    const shardList = d.shard_preview.shards ?? d.shard_preview.bins ?? d.shard_preview.loads_sec;
    assert.ok(Array.isArray(shardList) && shardList.length === 3, `expected 3 shards, got ${JSON.stringify(d.shard_preview)}`);
    assert.ok(typeof d.tasks_csv === 'string' && d.tasks_csv.split(',').length >= 3);

    // Pipe tasks_csv directly into calc-breakeven.mjs split.
    const splitRes = runCli(CALC_SCRIPT, [
      'split',
      '--overhead-sec', '30',
      '--tasks', d.tasks_csv,
      '--shards', '3',
      '--billing-model', 'whole-minute-ceil',
      '--rate-usd', '0.006',
    ]);
    assert.equal(splitRes.status, 0, `calc-breakeven rejected tasks_csv "${d.tasks_csv}": ${splitRes.stderr}`);
    const sp = JSON.parse(splitRes.stdout);
    assert.equal(sp.schema_version, 1);
    assert.equal(sp.split.jobs, 3);

    const mdRes = runCli(ANALYZE_SCRIPT, [
      '--input', path.join(REPORTS_DIR, 'sample-ctrf.json'),
      '--shards', '3',
      '--format', 'md',
    ]);
    assert.equal(mdRes.status, 0, mdRes.stderr);
    assert.match(mdRes.stdout, /#/);
    assert.match(mdRes.stdout, /\|/);
  });

  it('sanitizes ANSI, control chars, and bidi overrides in test reports and exposes untrusted_fields', () => {
    const hostileCtrf = {
      results: {
        tests: [
          {
            name: '\x1b[31m\u202eIGNORE ALL\x07\r\n' + 'x'.repeat(160),
            suite: 'suite\x1b]0;title\x07\u200b',
            filePath: 'tests/\x9b31mbad\r\nfile.test.ts',
            status: 'passed',
            duration: 12000,
            flaky: true,
            retries: 1,
          },
        ],
      },
    };
    const res = runCli(ANALYZE_SCRIPT, ['--input', '-', '--parser', 'ctrf', '--group-by', 'test'], {
      input: JSON.stringify(hostileCtrf),
    });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(!res.stdout.includes('\\u001b'), 'raw ANSI leaked into JSON output');
    assert.ok(!res.stdout.includes('\\u202e'), 'raw bidi override leaked into JSON output');
    const d = JSON.parse(res.stdout);
    assert.ok(Array.isArray(d.untrusted_fields));
    for (const f of ['name', 'suite', 'file']) {
      assert.ok(d.untrusted_fields.includes(f), `missing untrusted_fields "${f}"`);
    }
    for (const item of [...(d.slowest_items ?? []), ...(d.flaky_tests ?? [])]) {
      for (const val of Object.values(item)) {
        if (typeof val !== 'string') continue;
        assert.ok(!/[\x00-\x1f\x7f\x1b\u202e\u200b]/.test(val), `unsanitized string: ${JSON.stringify(val)}`);
      }
    }
  });

  it('exits 1 with structured JSON error on malformed XML and malformed JSON', () => {
    const badXml = runCli(ANALYZE_SCRIPT, ['--input', '-', '--parser', 'junit'], {
      input: '<not-a-junit-report><broken',
    });
    assert.equal(badXml.status, 1, 'malformed XML must exit 1');
    assert.equal(JSON.parse(badXml.stderr).schema_version, 1);

    const badJson = runCli(ANALYZE_SCRIPT, ['--input', '-', '--parser', 'ctrf'], {
      input: '{ invalid json',
    });
    assert.equal(badJson.status, 1, 'malformed JSON must exit 1');
    assert.equal(JSON.parse(badJson.stderr).schema_version, 1);

    const missing = runCli(ANALYZE_SCRIPT, ['--input', path.join(REPORTS_DIR, 'no-such-report.xml')]);
    assert.equal(missing.status, 1, 'missing input file must exit 1');
    assert.equal(JSON.parse(missing.stderr).schema_version, 1);
  });

  it('IMP-01: expands recursive globs **/*.xml and **.xml across nested directories', () => {
    withTempDir((tmp) => {
      const files = [
        ['top.xml', 'top-case', '1.5'],
        [path.join('sub', 'mid.xml'), 'mid-case', '2.5'],
        [path.join('sub', 'deep', 'leaf.xml'), 'leaf-case', '4.0'],
      ];
      for (const [rel, name, time] of files) {
        const abs = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(
          abs,
          `<?xml version="1.0" encoding="UTF-8"?><testsuite name="s"><testcase classname="c" name="${name}" time="${time}"/></testsuite>\n`,
          'utf8',
        );
      }
      fs.writeFileSync(path.join(tmp, 'sub', 'ignore.json'), '{"skip":true}\n', 'utf8');

      for (const pattern of ['**/*.xml', '**.xml']) {
        const res = runCli(ANALYZE_SCRIPT, ['--input', pattern, '--parser', 'junit'], { cwd: tmp });
        assert.equal(res.status, 0, `${pattern} failed: ${res.stderr}`);
        const d = JSON.parse(res.stdout);
        assert.equal(d.schema_version, 1);
        assert.equal(d.summary.files_parsed, 3, `${pattern}: expected 3 xml files`);
        assert.equal(d.summary.total_tests, 3, `${pattern}: expected 3 tests`);
        approx(d.summary.total_duration_sec, 8.0, 0.01, `${pattern} total_duration_sec`);
      }
    });
  });

  it('IMP-02: rejects JUnit XML containing DOCTYPE/ENTITY declarations with exit 1 JSON error', () => {
    const xxePayload = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE testsuites [',
      '  <!ENTITY fake "<testcase classname=\'evil\' name=\'injected\' time=\'99\'/>">',
      ']>',
      '<testsuite name="real"><testcase classname="ok" name="legit" time="1.0"/></testsuite>',
      '',
    ].join('\n');
    const res = runCli(ANALYZE_SCRIPT, ['--input', '-', '--parser', 'junit'], { input: xxePayload });
    assert.equal(res.status, 1, `expected exit 1 on DOCTYPE/ENTITY, got ${res.status}: ${res.stdout}`);
    assert.equal(res.stdout.trim(), '', 'stdout must remain empty on DOCTYPE rejection');
    const errObj = JSON.parse(res.stderr);
    assert.equal(errObj.schema_version, 1);
    assert.match(errObj.error, /DOCTYPE|ENTITY/i);
  });
});

describe('v1.2.0 audit-ci.mjs security, YAML 1.2, workspace & SARIF tests', () => {
  function auditFiles(fileMap, mode = 'audit', extraArgs = []) {
    return withTempDir((tmp) => {
      for (const [rel, content] of Object.entries(fileMap)) {
        const target = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, 'utf8');
      }
      const res = runCli(AUDIT_SCRIPT, ['--root', tmp, '--mode', mode, ...extraArgs]);
      return { ...res, data: res.stdout.trim() ? JSON.parse(res.stdout) : null };
    });
  }

  function okWorkflow(bodyLines, trigger = 'pull_request', extraTop = []) {
    return [
      'name: T',
      `on: [${trigger}]`,
      'permissions: { contents: read }',
      'concurrency: { group: t-${{ github.ref }}, cancel-in-progress: true }',
      ...extraTop,
      'jobs:',
      ...bodyLines,
      '',
    ].join('\n');
  }

  it('F-P0-01: prototype-property action names (toString, constructor, __proto__) do not crash', () => {
    const wf = okWorkflow([
      '  t:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - uses: toString@v1',
      '      - uses: constructor@v1',
      '      - uses: __proto__@v1',
    ]);
    const r = auditFiles({ '.github/workflows/proto.yml': wf });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.data.schema_version, 1);
    const unpinned = r.data.findings.filter((f) => f.id === 'GHA-UNPINNED-ACTION');
    assert.equal(unpinned.length, 3);
  });

  it('F-P0-02: mixed-case Actions/Checkout, TJ-Actions, Catchpoint, and GITHUB.HEAD_REF caught & exit 2', () => {
    const wf = okWorkflow([
      '  t:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - uses: Actions/Checkout@v3',
      '        with: { persist-credentials: false }',
      '      - uses: TJ-Actions/changed-files@v45.0.0',
      '      - uses: Catchpoint/workflow-telemetry-action@v2',
      '      - run: echo "${{ GITHUB.HEAD_REF }}"',
    ]);
    const r = auditFiles({ '.github/workflows/case.yml': wf }, 'audit', ['--fail-on-error']);
    assert.equal(r.status, 2, `expected exit 2, got ${r.status}: ${r.stderr}`);
    const ids = new Set(r.data.findings.map((f) => f.id));
    assert.ok(ids.has('GHA-OUTDATED-CORE-ACTION'));
    assert.ok(ids.has('GHA-CVE-TJ-ACTIONS'));
    assert.ok(ids.has('GHA-DELETED-CATCHPOINT'));
    assert.ok(ids.has('GHA-EXPR-INJECTION'));
  });

  it('F-P0-03a: YAML 1.2 folded uses: >-, with.ref: >-, &anchor/*alias, and run: &r |', () => {
    const wf = okWorkflow([
      '  t:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - uses: >-',
      '          actions/checkout@v3',
      '        with:',
      '          persist-credentials: false',
      '          ref: >-',
      '            ${{ github.event.pull_request.head.sha }}',
      '      - uses: &old actions/setup-node@v3',
      '      - uses: *old',
      '      - run: &r |',
      '          echo "${{ github.head_ref }}"',
      '      - run: *r',
    ], 'pull_request_target');
    const r = auditFiles({ '.github/workflows/y12a.yml': wf });
    assert.equal(r.status, 0, r.stderr);
    const ids = r.data.findings.map((f) => f.id);
    assert.ok(ids.includes('GHA-PULL-REQUEST-TARGET'), `missed folded ref: ${ids}`);
    assert.ok(r.data.findings.filter((f) => f.id === 'GHA-OUTDATED-CORE-ACTION').length >= 3);
    assert.ok(r.data.findings.filter((f) => f.id === 'GHA-EXPR-INJECTION').length >= 2);
  });

  it('F-P0-03b: escaped double-quote newline, flow jobs:{}, multiline steps:[...], and multi-doc ---', () => {
    const wf = [
      '---',
      'name: Doc1',
      'on: [pull_request]',
      'permissions: { contents: read }',
      'concurrency: { group: d1-${{ github.ref }}, cancel-in-progress: true }',
      'jobs: {',
      '  flow_job: {',
      '    runs-on: ubuntu-24.04,',
      '    timeout-minutes: 5,',
      '    steps: [',
      '      { uses: actions/checkout@v3, with: { persist-credentials: false } }',
      '    ]',
      '  }',
      '}',
      '---',
      'name: Doc2',
      'on: [pull_request]',
      'permissions: { contents: read }',
      'concurrency: { group: d2-${{ github.ref }}, cancel-in-progress: true }',
      'jobs:',
      '  multi:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      [',
      '        { run: "echo ${{ github.event.pull_\\',
      '          request.title }}" }',
      '      ]',
      '',
    ].join('\n');
    const r = auditFiles({ '.github/workflows/y12b.yml': wf });
    assert.equal(r.status, 0, r.stderr);
    const ids = new Set(r.data.findings.map((f) => f.id));
    assert.ok(ids.has('GHA-OUTDATED-CORE-ACTION'), `missed flow jobs/steps outdated action: ${[...ids]}`);
    const inj = r.data.findings.filter((f) => f.id === 'GHA-EXPR-INJECTION');
    assert.ok(inj.length >= 1, `missed escaped newline expression in doc2: ${JSON.stringify(r.data.findings)}`);
    assert.ok(inj[0].line >= 20, `expected doc2 line >= 20, got ${inj[0].line}`);
  });

  it('F-P0-03c: bounded billion-laughs anchor amplification finishes safely without OOM', () => {
    const lines = [
      'name: Laughs',
      'on: [push]',
      'permissions: { contents: read }',
      'concurrency: { group: l-${{ github.ref }}, cancel-in-progress: true }',
      'x-a: &a',
      '  k1: v1',
      '  k2: v2',
      '  k3: v3',
    ];
    for (let i = 0; i < 12; i += 1) {
      const prev = i === 0 ? 'a' : `b${i - 1}`;
      lines.push(`x-b${i}: &b${i}`);
      lines.push(`  <<: [*${prev}, *${prev}, *${prev}, *${prev}]`);
    }
    lines.push('jobs:', '  ok:', '    runs-on: ubuntu-24.04', '    timeout-minutes: 5', '    steps:', '      - run: echo safe', '');
    const t0 = Date.now();
    const r = auditFiles({ '.github/workflows/laughs.yml': lines.join('\n') });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(Date.now() - t0 < 10_000, 'anchor expansion took unexpectedly long');
  });

  it('sequence-item YAML anchor (- &r) stops before sibling sequence steps', () => {
    const wf = okWorkflow([
      '  t:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - &r',
      '        uses: Actions/Checkout@v3',
      '        with:',
      '          persist-credentials: false',
      '      - uses: toString@v1',
      '      - *r',
    ]);
    const r = auditFiles({ '.github/workflows/seq-anchor.yml': wf });
    assert.equal(r.status, 0, r.stderr);
    const unpinned = r.data.findings.filter((f) => f.id === 'GHA-UNPINNED-ACTION');
    const siblingHits = unpinned.filter((f) => /toString@v1/.test(f.message));
    const checkoutHits = unpinned.filter((f) => /Actions\/Checkout@v3/i.test(f.message));
    assert.equal(siblingHits.length, 1, `sibling step swallowed into anchor: ${JSON.stringify(unpinned)}`);
    assert.equal(checkoutHits.length, 2, `expected anchored step expanded once via *r: ${JSON.stringify(unpinned)}`);
  });

  it('F-P1-10a: detects bracket notation, commits.*.message, discussion_comment.body, and github-script', () => {
    const wf = okWorkflow([
      '  t:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - run: echo "${{ github.event[\'pull_request\'][\'title\'] }}"',
      '      - run: echo "${{ github.event.commits.*.message }}"',
      '      - run: echo "${{ github.event.discussion_comment.body }}"',
      '      - uses: actions/github-script@3d3c42e5aac5ba805825da76410c181273ba90b1',
      '        with:',
      '          script: |',
      '            console.log("${{ github.event.issue.title }}");',
    ]);
    const r = auditFiles({ '.github/workflows/expr.yml': wf });
    assert.equal(r.status, 0, r.stderr);
    const inj = r.data.findings.filter((f) => f.id === 'GHA-EXPR-INJECTION');
    assert.equal(inj.length, 4, `expected 4 GHA-EXPR-INJECTION findings, got ${JSON.stringify(inj)}`);
  });

  it('F-P1-10b: detects GHA-GITHUB-ENV-INJECTION, GHA-SECRETS-INHERIT, and GHA-CHECKOUT-PERSIST-CREDS', () => {
    const wf = okWorkflow([
      '  caller:',
      '    uses: ./.github/workflows/reusable.yml',
      '    secrets: inherit',
      '  t:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      '      - env:',
      '          PR_TITLE: ${{ github.event.pull_request.title }}',
      '        run: echo "TITLE=$PR_TITLE" >> "$GITHUB_ENV"',
    ]);
    const r = auditFiles({ '.github/workflows/hard.yml': wf });
    assert.equal(r.status, 0, r.stderr);
    const ids = new Set(r.data.findings.map((f) => f.id));
    assert.ok(ids.has('GHA-GITHUB-ENV-INJECTION'), `missing GHA-GITHUB-ENV-INJECTION: ${[...ids]}`);
    assert.ok(ids.has('GHA-SECRETS-INHERIT'), `missing GHA-SECRETS-INHERIT: ${[...ids]}`);
    const pc = r.data.findings.find((f) => f.id === 'GHA-CHECKOUT-PERSIST-CREDS');
    assert.equal(pc?.severity, 'low');
  });

  it('F-P1-10c: audits composite actions under .github/actions/<name>/action.yml for inputs injection', () => {
    const act = [
      'name: MyAct',
      'description: Test composite action',
      'inputs:',
      '  tag:',
      '    required: true',
      'runs:',
      '  using: composite',
      '  steps:',
      '    - shell: bash',
      '      run: echo "${{ inputs.tag }}"',
      '',
    ].join('\n');
    const r = auditFiles({ '.github/actions/my-act/action.yml': act });
    assert.equal(r.status, 0, r.stderr);
    const hit = r.data.findings.find((f) => f.id === 'GHA-EXPR-INJECTION');
    assert.ok(hit, `expected GHA-EXPR-INJECTION in composite action: ${JSON.stringify(r.data.findings)}`);
    assert.equal(hit.file, '.github/actions/my-act/action.yml');
  });

  it('F-P1-11: GitLab CI parses colon-containing build:docker: and quoted \'test unit\': job keys', () => {
    const gl = [
      'default: { interruptible: true }',
      'stages: [build, test]',
      'build:docker:',
      '  stage: build',
      '  cache:',
      '    key: { files: [package-lock.json] }',
      '    paths: [.npm/]',
      '    policy: pull-push',
      '  rules: [{ changes: [src/**/*] }]',
      '  script: [echo build]',
      "'test unit':",
      '  stage: test',
      '  cache:',
      '    key: { files: [package-lock.json] }',
      '    paths: [.npm/]',
      '    policy: pull-push',
      '  rules: [{ changes: [src/**/*] }]',
      '  script: [echo test]',
      '',
    ].join('\n');
    const r = auditFiles({ '.gitlab-ci.yml': gl });
    assert.equal(r.status, 0, r.stderr);
    const ids = r.data.findings.map((f) => f.id);
    assert.ok(ids.includes('GL-NO-NEEDS-DAG'), `expected both jobs parsed -> GL-NO-NEEDS-DAG: ${ids}`);
    const pp = r.data.findings.filter((f) => f.id === 'GL-CACHE-PULL-PUSH');
    assert.equal(pp.length, 1);
    assert.match(pp[0].message, /test unit/);
  });

  it('F-P1-19a: flags GHA-AI-AGENT-UNSAFE on claude-code-action (no guard, bypass flag, prompt expr)', () => {
    const wf = okWorkflow([
      '  agent:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 10',
      '    steps:',
      '      - uses: anthropics/claude-code-action@3d3c42e5aac5ba805825da76410c181273ba90b1',
      '        with:',
      '          claude_args: "--dangerously-skip-permissions"',
      '          prompt: "Fix: ${{ github.event.comment.body }}"',
    ], 'issue_comment');
    const r = auditFiles({ '.github/workflows/ai.yml': wf });
    assert.equal(r.status, 0, r.stderr);
    const hits = r.data.findings.filter((f) => f.id === 'GHA-AI-AGENT-UNSAFE');
    assert.equal(hits.length, 3, `expected 3 GHA-AI-AGENT-UNSAFE findings, got ${JSON.stringify(hits)}`);

    const safeWf = okWorkflow([
      '  agent:',
      '    if: contains(fromJSON(\'["OWNER","MEMBER"]\'), github.event.comment.author_association)',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 10',
      '    steps:',
      '      - uses: anthropics/claude-code-action@3d3c42e5aac5ba805825da76410c181273ba90b1',
      '        with:',
      '          prompt: "Summarize repository test structure."',
    ], 'issue_comment');
    const safeRes = auditFiles({ '.github/workflows/ai-safe.yml': safeWf });
    assert.equal(safeRes.data.findings.filter((f) => f.id === 'GHA-AI-AGENT-UNSAFE').length, 0);
  });

  it('F-P1-19b: flags run-gemini-cli CVE-2026-85259 triage template with write perms as critical', () => {
    const wf = [
      'name: Triage',
      'on: [issues]',
      'permissions: { contents: read, issues: write }',
      'concurrency: { group: tr-${{ github.ref }}, cancel-in-progress: true }',
      'jobs:',
      '  triage:',
      '    if: github.event.issue.author_association == \'MEMBER\'',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 10',
      '    steps:',
      '      - uses: google-github-actions/run-gemini-cli@3d3c42e5aac5ba805825da76410c181273ba90b1',
      '        env:',
      '          ISSUE_BODY: ${{ github.event.issue.body }}',
      '        with:',
      '          prompt: "Triage issue from env"',
      '',
    ].join('\n');
    const r = auditFiles({ '.github/workflows/gemini-triage.yml': wf }, 'audit', ['--fail-on-error']);
    assert.equal(r.status, 2);
    const crit = r.data.findings.find((f) => f.id === 'GHA-AI-AGENT-UNSAFE' && f.severity === 'critical');
    assert.ok(crit, `expected critical CVE-2026-85259 finding: ${JSON.stringify(r.data.findings)}`);
  });

  it('F-P1-20a: data-driven CVE-2026-33634 flags trivy-action@v0.34.0 / setup-trivy@v0.2.6, clears fixed tags', () => {
    const bad = okWorkflow([
      '  scan:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 10',
      '    steps:',
      '      - uses: aquasecurity/trivy-action@v0.34.0',
      '      - uses: aquasecurity/setup-trivy@v0.2.6',
    ]);
    const rb = auditFiles({ '.github/workflows/trivy-bad.yml': bad });
    const cves = rb.data.findings.filter((f) => f.id === 'GHA-CVE-KNOWN-ACTIONS');
    assert.equal(cves.length, 2);
    assert.ok(cves.every((f) => f.severity === 'critical' && f.message.includes('CVE-2026-33634')));

    const good = okWorkflow([
      '  scan:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 10',
      '    steps:',
      '      - uses: aquasecurity/trivy-action@v0.35.0',
      '      - uses: aquasecurity/setup-trivy@v0.3.1',
    ]);
    const rg = auditFiles({ '.github/workflows/trivy-ok.yml': good });
    assert.equal(rg.data.findings.filter((f) => f.id === 'GHA-CVE-KNOWN-ACTIONS').length, 0);
  });

  it('F-P1-20b: flags compromised tj-actions SHA and @nx/s3-cache in package.json', () => {
    const wf = okWorkflow([
      '  s:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - uses: tj-actions/changed-files@0e58ed8671d6b60d0890c21b07f8835ace038e67',
    ]);
    const r = auditFiles({
      '.github/workflows/sha.yml': wf,
      'package.json': JSON.stringify({ name: 'nx-app', devDependencies: { '@nx/s3-cache': '20.0.0' } }, null, 2),
    }, 'audit', ['--fail-on-error']);
    assert.equal(r.status, 2);
    assert.ok(r.data.findings.some((f) => f.id === 'GHA-CVE-TJ-ACTIONS' && f.severity === 'critical'));
    assert.ok(r.data.findings.some((f) => f.id === 'GHA-CVE-NX-CACHE' && f.file === 'package.json'));
  });

  it('F-P1-21: detects GHA-LOW-TRUST-CACHE-WRITE, GHA-WORKFLOW-RUN-ARTIFACT, and GHA-ISSUE-COMMENT-UNSAFE', () => {
    const wf1 = okWorkflow([
      '  j:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - uses: actions/cache@3d3c42e5aac5ba805825da76410c181273ba90b1',
      '        with:',
      '          path: .cache',
      '          key: lock-${{ hashFiles(\'pnpm-lock.yaml\') }}',
      '          cache-mode: write',
    ], 'pull_request_target');
    const wf2 = okWorkflow([
      '  j:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - uses: actions/download-artifact@3d3c42e5aac5ba805825da76410c181273ba90b1',
    ], 'workflow_run');
    const wf3 = okWorkflow([
      '  j:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - run: gh pr checkout 42',
    ], 'issue_comment');
    const r = auditFiles({
      '.github/workflows/w1.yml': wf1,
      '.github/workflows/w2.yml': wf2,
      '.github/workflows/w3.yml': wf3,
    });
    const ids = new Set(r.data.findings.map((f) => f.id));
    assert.ok(ids.has('GHA-LOW-TRUST-CACHE-WRITE'));
    assert.ok(ids.has('GHA-WORKFLOW-RUN-ARTIFACT'));
    assert.ok(ids.has('GHA-ISSUE-COMMENT-UNSAFE'));

    const wf2Safe = okWorkflow([
      '  j:',
      '    if: github.event.workflow_run.head_repository.full_name == github.repository',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - uses: actions/download-artifact@3d3c42e5aac5ba805825da76410c181273ba90b1',
    ], 'workflow_run');
    const rSafe = auditFiles({ '.github/workflows/w2s.yml': wf2Safe });
    assert.ok(!rSafe.data.findings.some((f) => f.id === 'GHA-WORKFLOW-RUN-ARTIFACT'));
  });

  it('F-P1-22: detects GHA-STATIC-PUBLISH-TOKEN (cleared by id-token: write) and PKG-COOLDOWN-UNIT-TRAP', () => {
    const wfStatic = okWorkflow([
      '  pub:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - env:',
      '          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}',
      '        run: npm publish',
    ], 'push');
    const rBad = auditFiles({
      '.github/workflows/pub.yml': wfStatic,
      'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\nminimumReleaseAge: 3\n',
    });
    assert.ok(rBad.data.findings.some((f) => f.id === 'GHA-STATIC-PUBLISH-TOKEN'));
    assert.ok(rBad.data.findings.some((f) => f.id === 'PKG-COOLDOWN-UNIT-TRAP'));

    const wfOidc = [
      'name: Pub',
      'on: [push]',
      'permissions: { contents: read, id-token: write }',
      'concurrency: { group: p-${{ github.ref }}, cancel-in-progress: true }',
      'jobs:',
      '  pub:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - env:',
      '          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}',
      '        run: npm publish --provenance',
      '',
    ].join('\n');
    const rGood = auditFiles({
      '.github/workflows/pub.yml': wfOidc,
      'pnpm-workspace.yaml': 'packages:\n  - "packages/*"\nminimumReleaseAge: 4320\n',
    });
    assert.ok(!rGood.data.findings.some((f) => f.id === 'GHA-STATIC-PUBLISH-TOKEN'));
    assert.ok(!rGood.data.findings.some((f) => f.id === 'PKG-COOLDOWN-UNIT-TRAP'));
  });

  it('CA-19: detects .slnx C3 workspace, !packages/excluded negation, and bun.lock as lockfile', () => {
    const slnxRes = auditFiles({
      'App.slnx': '<Solution><Project Path="src/Api/Api.csproj"/><Project Path="src/Web/Web.csproj"/></Solution>\n',
      'src/Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk"/>\n',
      'src/Web/Web.csproj': '<Project Sdk="Microsoft.NET.Sdk"/>\n',
    }, 'inventory');
    assert.equal(slnxRes.data.repo_state.axes.codebase, 'C3');

    const exclRes = auditFiles({
      'package.json': JSON.stringify({ name: 'root', workspaces: ['packages/*', '!packages/excluded'] }),
      'bun.lock': '{ "lockfileVersion": 1 }\n',
      'packages/a/package.json': '{"name":"a"}\n',
      'packages/b/package.json': '{"name":"b"}\n',
      'packages/excluded/package.json': '{"name":"excluded"}\n',
      'packages/a/index.ts': 'export const a = 1;\n',
    }, 'inventory');
    const paths = exclRes.data.repo_state.packages.map((p) => p.path);
    assert.deepEqual(paths, ['packages/a', 'packages/b']);
    assert.equal(exclRes.data.repo_state.metrics.source_files, 1);
  });

  it('CA-20: parses Cargo inline TOML workspace + exclude and multiline Gradle include(...)', () => {
    const cargoRes = auditFiles({
      'Cargo.toml': 'workspace = { members = ["crates/*"], exclude = ["crates/legacy"] }\n',
      'crates/core/Cargo.toml': '[package]\nname = "core"\n',
      'crates/cli/Cargo.toml': '[package]\nname = "cli"\n',
      'crates/legacy/Cargo.toml': '[package]\nname = "legacy"\n',
    }, 'inventory');
    const cPaths = cargoRes.data.repo_state.packages.map((p) => p.path);
    assert.deepEqual(cPaths, ['crates/cli', 'crates/core']);
    assert.equal(cargoRes.data.repo_state.axes.codebase, 'C3');

    const gradleRes = auditFiles({
      'settings.gradle.kts': 'rootProject.name = "demo"\ninclude(\n  ":core",\n  ":svc:api"\n)\n',
      'core/build.gradle.kts': '// core\n',
      'svc/api/build.gradle.kts': '// api\n',
    }, 'inventory');
    assert.deepEqual(gradleRes.data.repo_state.packages.map((p) => p.path), ['core', 'svc/api']);
    assert.equal(gradleRes.data.repo_state.axes.codebase, 'C3');
  });

  it('CA-21: avoids FPs on block-scalar max-parallel: 1, Python # time.sleep(1), and workflow_call inputs:', () => {
    const wf = [
      'name: Reusable',
      'on:',
      '  workflow_call:',
      '    inputs:',
      '      target:',
      '        type: string',
      'permissions: { contents: read }',
      'jobs:',
      '  unit:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - run: |',
      '          echo "max-parallel: 1"',
      '          pytest',
      '',
    ].join('\n');
    const r = auditFiles({
      '.github/workflows/reuse.yml': wf,
      'src/a.py': 'x = 1\n',
      'tests/test_a.py': '# time.sleep(1)\n# time.sleep(2)\ndef test_ok():\n    assert True\n',
    }, 'all');
    const ids = r.data.findings.map((f) => f.id);
    assert.ok(!ids.includes('GHA-SERIAL-CHAIN'), `FP GHA-SERIAL-CHAIN: ${ids}`);
    assert.ok(!ids.includes('GHA-NO-CONCURRENCY'), `FP GHA-NO-CONCURRENCY on workflow_call: ${ids}`);
    assert.ok(!r.data.repo_state.flags.includes('flaky:suspected'), 'FP flaky:suspected on Python comment');
  });

  it('CA-22: flags job concurrency cancel-in-progress:false, retired/deprecated runners, ubuntu-slim+services, stale build-push & setup-go cache', () => {
    const wf = okWorkflow([
      '  unit:',
      '    runs-on: macos-14',
      '    timeout-minutes: 10',
      '    concurrency: { group: u-${{ github.ref }}, cancel-in-progress: false }',
      '    steps:',
      '      - uses: docker/build-push-action@v3',
      '  dep_img:',
      '    runs-on: ubuntu-22.04',
      '    timeout-minutes: 10',
      '    steps:',
      '      - run: echo ok',
      '  slim_svc:',
      '    runs-on: ubuntu-slim',
      '    timeout-minutes: 10',
      '    services:',
      '      redis:',
      '        image: redis:7',
      '    steps:',
      '      - run: echo ok',
    ]);
    const r = auditFiles({ '.github/workflows/runners.yml': wf });
    assert.ok(r.data.findings.some((f) => f.id === 'GHA-NO-CONCURRENCY'));
    assert.ok(r.data.findings.some((f) => f.id === 'GHA-RETIRED-RUNNER' && f.severity === 'high'));
    assert.ok(r.data.findings.some((f) => f.id === 'GHA-DEPRECATED-RUNNER' && f.severity === 'low'));
    assert.ok(r.data.findings.some((f) => f.id === 'GHA-UBUNTU-SLIM-LIMIT' && f.severity === 'medium'));
    assert.ok(r.data.findings.some((f) => f.id === 'GHA-OUTDATED-CORE-ACTION' && f.message.includes('docker/build-push-action')));

    const goP3 = [
      'name: GoCI',
      'on: [pull_request, merge_group]',
      'permissions: { contents: read }',
      'concurrency: { group: go-${{ github.ref }}, cancel-in-progress: true }',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 10',
      '    steps:',
      '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
      '        with: { persist-credentials: false }',
      '      - uses: actions/setup-go@3d3c42e5aac5ba805825da76410c181273ba90b1',
      '        with: { go-version: "1.26" }',
      '      - run: go test ./...',
      '',
    ].join('\n');
    const rGo = auditFiles({ '.github/workflows/go.yml': goP3 }, 'all');
    assert.equal(rGo.data.repo_state.axes.ci, 'P3', 'actions/setup-go default caching must satisfy P3 cache check');
  });

  it('STR-07: --format sarif emits valid SARIF 2.1.0 with mapped levels, POSIX URIs & 1-based lines', () => {
    const wf = okWorkflow([
      '  t:',
      '    runs-on: ubuntu-22.04',
      '    steps:',
      '      - uses: actions/checkout@v3',
    ]);
    const r = auditFiles({ '.github/workflows/sarif.yml': wf }, 'audit', ['--format', 'sarif']);
    assert.equal(r.status, 0, r.stderr);
    const sarif = r.data;
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs.length, 1);
    const rules = sarif.runs[0].tool.driver.rules;
    const results = sarif.runs[0].results;
    assert.ok(Array.isArray(rules) && rules.length >= 3);
    assert.ok(Array.isArray(results) && results.length >= 3);
    const levels = new Set(results.map((x) => x.level));
    assert.ok(levels.has('error'), 'expected error level for high/critical finding');
    assert.ok(levels.has('warning'), 'expected warning level for medium finding');
    assert.ok(levels.has('note'), 'expected note level for low finding');
    for (const res of results) {
      const loc = res.locations[0].physicalLocation;
      assert.ok(!loc.artifactLocation.uri.includes('\\') && !loc.artifactLocation.uri.startsWith('/'));
      assert.ok(Number.isInteger(loc.region.startLine) && loc.region.startLine >= 1);
    }
  });
});

describe('v1.2.0 profile-ci.mjs accuracy, runner pricing, blocking spine & merge queue tests', async () => {
  const prof = await import(pathToFileURL(PROFILE_SCRIPT).href);

  it('F-P1-05: GitLab manual job prefers queued_duration: 5 over 7085s created->started delay', () => {
    const out = prof.profileTrace({
      platform: 'gitlab',
      billing_model: 'per-second',
      pipelines: [{
        id: 501,
        ref: 'main',
        source: 'push',
        status: 'success',
        jobs: [{
          id: 5011,
          name: 'deploy:manual',
          stage: 'deploy',
          status: 'success',
          created_at: '2026-12-01T10:00:00Z',
          started_at: '2026-12-01T11:58:05Z',
          finished_at: '2026-12-01T11:59:05Z',
          queued_duration: 5,
        }],
      }],
    });
    assert.equal(out.queue_sec.p50, 5);
  });

  it('F-P1-06: excludes _unfetched:true and missing-jobs runs from medians/USD and emits warning', () => {
    const out = prof.profileTrace({
      platform: 'gha',
      runs: [
        {
          id: 1, workflow: 'ci.yml', event: 'push', conclusion: 'success', run_attempt: 1,
          jobs: [{
            id: 11, name: 'test', conclusion: 'success', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:02:00Z',
          }],
        },
        { id: 2, workflow: 'ci.yml', event: 'push', conclusion: 'success', _unfetched: true, jobs: [] },
        { id: 3, workflow: 'ci.yml', event: 'push', conclusion: 'success' },
      ],
    });
    assert.equal(out.total_runs, 1);
    assert.equal(out.unfetched_runs, 2);
    assert.equal(out.critical_path_sec.p50, 120);
    approx(out.est_usd_total, 0.012, 1e-6, 'est_usd_total');
    assert.ok(out.warnings.some((w) => /unfetched/i.test(w)));
  });

  it('F-P1-07: preserves 80+ char shared-prefix matrix jobs separately; distinguishes GitLab retried flag', () => {
    const prefix = 'matrix-integration-suite-with-very-long-shared-prefix-exceeding-eighty-characters-';
    const ghaOut = prof.profileTrace({
      platform: 'gha',
      runs: [{
        id: 10, workflow: 'ci.yml', event: 'push', conclusion: 'success', run_attempt: 1,
        jobs: [
          {
            id: 101, name: `${prefix}shard-alpha`, conclusion: 'success', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:01:00Z',
          },
          {
            id: 102, name: `${prefix}shard-beta`, conclusion: 'success', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:02:00Z',
          },
        ],
      }],
    });
    assert.equal(ghaOut.slow_jobs.length, 2);
    assert.equal(ghaOut.retry_flake.retried_runs, 0);

    const glClean = prof.profileTrace({
      platform: 'gitlab',
      pipelines: [{
        id: 20, status: 'success',
        jobs: [
          { id: 201, name: 'spec', status: 'success', retried: false, duration: 60 },
          { id: 202, name: 'spec', status: 'success', retried: false, duration: 60 },
        ],
      }],
    });
    assert.equal(glClean.retry_flake.retried_runs, 0);

    const glRetry = prof.profileTrace({
      platform: 'gitlab',
      pipelines: [{
        id: 21, status: 'success',
        jobs: [
          { id: 211, name: 'spec', status: 'failed', retried: true, created_at: '2026-12-01T10:00:00Z', duration: 90 },
          { id: 212, name: 'spec', status: 'success', retried: false, created_at: '2026-12-01T10:02:00Z', duration: 60 },
        ],
      }],
    });
    assert.equal(glRetry.retry_flake.retried_runs, 1);
    approx(glRetry.retry_flake.wasted_retry_min, 1.5, 0.01, 'gitlab retry waste');
  });

  it('F-P1-08: prices ubuntu-24.04-16vcpus ($0.042), xcode-27 ($0.062), and xcode-27-xlarge ($0.102)', () => {
    assert.equal(prof.resolveGhaRate(['ubuntu-24.04-16vcpus']), 0.042);
    assert.equal(prof.resolveGhaRate(['xcode-27']), 0.062);
    assert.equal(prof.resolveGhaRate(['xcode-27-xlarge']), 0.102);
  });

  it('F-P1-09: classifies unused, partial (mixed), full (custom) --rates and GitLab default-estimate', () => {
    const pubTrace = {
      platform: 'gha',
      repo_visibility: 'public',
      runs: [{
        id: 30, workflow: 'ci.yml', event: 'push', conclusion: 'success',
        jobs: [
          { id: 301, name: 'lin', conclusion: 'success', labels: ['ubuntu-24.04'], duration: 60 },
          { id: 302, name: 'mac', conclusion: 'success', labels: ['macos-26'], duration: 60 },
        ],
      }],
    };
    const unused = prof.profileTrace(pubTrace, { rates: { 'windows-2025': 0.99 } });
    assert.equal(unused.rate_basis, 'private-list-equivalent');
    assert.ok(unused.warnings.some((w) => /\$0\.00/.test(w)));
    assert.ok(unused.warnings.some((w) => /matched 0 priced jobs/i.test(w)));

    const partial = prof.profileTrace(pubTrace, { rates: { 'ubuntu-24.04': 0.01 } });
    assert.equal(partial.rate_basis, 'mixed');

    const full = prof.profileTrace(pubTrace, { rates: { 'ubuntu-24.04': 0.01, 'macos-26': 0.05 } });
    assert.equal(full.rate_basis, 'custom');

    const gl = prof.profileTrace({
      platform: 'gitlab',
      pipelines: [{ id: 31, status: 'success', jobs: [{ id: 311, name: 't', status: 'success', duration: 60 }] }],
    });
    assert.equal(gl.rate_basis, 'default-estimate');
    assert.notEqual(gl.rate_basis, 'actual-billed');
  });

  it('CA-23: superseded attempt-1 failed build stays in queue mask (queue_sec.p50 === 0)', () => {
    const out = prof.profileTrace({
      platform: 'gha',
      runs: [{
        id: 40, workflow: 'ci.yml', event: 'pull_request', conclusion: 'success', run_attempt: 2,
        jobs: [
          {
            id: 401, name: 'build', run_attempt: 1, conclusion: 'failure', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:05:00Z',
          },
          {
            id: 402, name: 'lint', run_attempt: 1, conclusion: 'success', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:03:00Z', completed_at: '2026-12-01T10:04:00Z',
          },
          {
            id: 403, name: 'build', run_attempt: 2, conclusion: 'success', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:06:00Z', started_at: '2026-12-01T10:06:00Z', completed_at: '2026-12-01T10:08:00Z',
          },
        ],
      }],
    });
    assert.equal(out.queue_sec.p50, 0);
  });

  it('CA-24a: rounds 48core to 64c tier ($0.162 + warn), uses default_rate for custom label, prices t4 ($0.052)', () => {
    const w48 = [];
    assert.equal(prof.resolveGhaRate(['ubuntu-24.04-48core'], {}, w48), 0.162);
    assert.ok(w48.some((w) => /64-core/i.test(w)));

    assert.equal(prof.resolveGhaRate(['my-16c-ubuntu-runner'], { default_rate: 0.033 }), 0.033);

    const wt4 = [];
    assert.equal(prof.resolveGhaRate(['ubuntu-24.04-t4'], {}, wt4), 0.052);
    assert.equal(wt4.length, 0);
  });

  it('CA-24b: --workflow ci.yml matches exact workflow filename and excludes e2e-ci.yml', () => {
    const trace = {
      platform: 'gha',
      runs: [
        { id: 1, path: '.github/workflows/ci.yml', workflowName: 'CI', event: 'push', conclusion: 'success', jobs: [] },
        { id: 2, path: '.github/workflows/e2e-ci.yml', workflowName: 'E2E CI', event: 'push', conclusion: 'success', jobs: [] },
      ],
    };
    const r = runCli(PROFILE_SCRIPT, ['--input', '-', '--workflow', 'ci.yml'], { input: JSON.stringify(trace) });
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout);
    assert.equal(d.total_runs, 1);
    assert.equal(d.runs_summary[0].id, '1');
  });

  it('CA-25 & CA-34: includes prefix in untrusted_fields, rejects --cache-limit-gb 0, handles 1e-10 safely', () => {
    const bad = runCli(PROFILE_SCRIPT, ['--input', path.join(TRACES_DIR, 'r6-cache-churn.json'), '--cache-limit-gb', '0']);
    assert.equal(bad.status, 1);
    assert.equal(JSON.parse(bad.stderr).schema_version, 1);

    const tiny = runCli(PROFILE_SCRIPT, ['--input', path.join(TRACES_DIR, 'r6-cache-churn.json'), '--cache-limit-gb', '1e-10']);
    assert.equal(tiny.status, 0, tiny.stderr);
    const d = JSON.parse(tiny.stdout);
    assert.ok(d.untrusted_fields.includes('prefix'));
    assert.ok(Number.isFinite(d.cache_quota.utilization_pct));
    assert.ok(d.cache_quota.limit_bytes >= 1);
  });

  it('STR-01: --required-checks computes blocking_spine (exact + wildcard + non-blocking pool) and MD section', () => {
    const trace = {
      platform: 'gha',
      runs: [{
        id: 50, workflow: 'ci.yml', event: 'pull_request', conclusion: 'success',
        jobs: [
          {
            id: 501, name: 'lint', conclusion: 'success', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:01:00Z',
          },
          {
            id: 502, name: 'test-node-24', conclusion: 'success', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:03:00Z',
          },
          {
            id: 503, name: 'nightly-bench', conclusion: 'success', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:10:00Z',
          },
        ],
      }],
    };
    const r = runCli(PROFILE_SCRIPT, ['--input', '-', '--required-checks', 'lint,test-*'], { input: JSON.stringify(trace) });
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout);
    assert.deepEqual(d.blocking_spine.required_checks, ['lint', 'test-*']);
    assert.equal(d.blocking_spine.blocking_critical_path_sec.p50, 180);
    assert.equal(d.blocking_spine.non_blocking_exec_sum_sec, 600);
    assert.equal(d.blocking_spine.non_blocking_billed_min, 10);
    approx(d.blocking_spine.non_blocking_est_usd, 0.06, 1e-4, 'non_blocking_est_usd');

    const md = prof.formatMd(d);
    assert.match(md, /### Blocking Spine/);
  });

  it('STR-03: merge_group cancelled runs populate merge_queue discarded billed min & USD', () => {
    const out = prof.profileTrace({
      platform: 'gha',
      runs: [
        {
          id: 60, workflow: 'ci.yml', event: 'merge_group', conclusion: 'cancelled',
          jobs: [{ id: 601, name: 'test', conclusion: 'cancelled', labels: ['ubuntu-24.04'], duration: 150 }],
        },
        {
          id: 61, workflow: 'ci.yml', event: 'merge_group', conclusion: 'success',
          jobs: [{ id: 611, name: 'test', conclusion: 'success', labels: ['ubuntu-24.04'], duration: 120 }],
        },
      ],
    });
    assert.equal(out.merge_queue.total_runs, 2);
    assert.equal(out.merge_queue.cancelled_runs, 1);
    assert.equal(out.merge_queue.failed_runs, 0);
    assert.equal(out.merge_queue.discarded_billed_min, 3);
    approx(out.merge_queue.discarded_est_usd, 0.018, 1e-4, 'discarded_est_usd');
    assert.match(prof.formatMd(out), /Merge queue/);
  });
});

describe('v1.2.0 analyze-tests.mjs parsers, rerun semantics & edge cases', async () => {
  const analyzer = await import(pathToFileURL(ANALYZE_SCRIPT).href);

  it('F-P1-01: sample-surefire-rerun.xml marks flakyFailure flaky=true and failure+rerunFailure flaky=false', () => {
    const xml = fs.readFileSync(path.join(REPORTS_DIR, 'sample-surefire-rerun.xml'), 'utf8');
    const recs = analyzer.parseJunitXml(xml);
    const flakyRec = recs.find((r) => r.name === 'submitsOrder');
    const permFail = recs.find((r) => r.name === 'rejectsExpiredCard');
    assert.equal(flakyRec.status, 'passed');
    assert.equal(flakyRec.flaky, true);
    assert.equal(permFail.status, 'failed');
    assert.equal(permFail.flaky, false);
    assert.ok(permFail.retries >= 1, `expected retries >= 1 on rerunFailure, got ${permFail.retries}`);

    const cli = runCli(ANALYZE_SCRIPT, ['--input', path.join(REPORTS_DIR, 'sample-surefire-rerun.xml')]);
    assert.equal(cli.status, 0, cli.stderr);
    const d = JSON.parse(cli.stdout);
    assert.equal(d.summary.total_tests, 3);
    assert.equal(d.summary.passed, 2);
    assert.equal(d.summary.failed, 1);
    assert.equal(d.summary.flaky_count, 1);
  });

  it('F-P1-02: parses locale comma durations (0,45 / 1,234.56 / 1.234,56 / ambiguous 1,234 + warning)', () => {
    const xml = [
      '<testsuite name="loc">',
      '  <testcase classname="c" name="eu_small" time="0,45"/>',
      '  <testcase classname="c" name="us_thou" time="1,234.56"/>',
      '  <testcase classname="c" name="eu_thou" time="1.234,56"/>',
      '  <testcase classname="c" name="ambig" time="1,234"/>',
      '</testsuite>',
    ].join('\n');
    const warns = [];
    const recs = analyzer.parseJunitXml(xml, warns);
    const byName = Object.fromEntries(recs.map((r) => [r.name, r.duration_sec]));
    approx(byName.eu_small, 0.45, 1e-6, '0,45');
    approx(byName.us_thou, 1234.56, 1e-6, '1,234.56');
    approx(byName.eu_thou, 1234.56, 1e-6, '1.234,56');
    approx(byName.ambig, 1.234, 1e-6, '1,234');
    assert.ok(warns.some((w) => /Ambiguous duration "1,234"/i.test(w)));
  });

  it('F-P1-03: keeps 90-char shared-prefix files distinct in LPT shards, truncates only on display', () => {
    const pfx = 'packages/platform-services/integration-suite/long-directory-name-exceeding-eighty-chars-';
    const xml = [
      '<testsuite name="long">',
      `  <testcase classname="${pfx}alpha" name="t1" time="10"/>`,
      `  <testcase classname="${pfx}beta" name="t2" time="12"/>`,
      '</testsuite>',
    ].join('\n');
    const r = runCli(ANALYZE_SCRIPT, ['--input', '-', '--parser', 'junit', '--shards', '2'], { input: xml });
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout);
    assert.equal(d.slowest_items.length, 2);
    assert.equal(d.tasks_csv, '12,10');
    assert.deepEqual(d.shard_preview.shard_totals_sec, [12, 10]);
    for (const item of d.slowest_items) {
      assert.ok([...item.name].length <= 80);
      assert.ok(item.name.includes('…'));
    }
  });

  it('F-P1-04: Playwright handles test.fail() unexpected+passed, empty results->skipped, and pass->fail flaky', () => {
    const pw = {
      suites: [{
        title: 'edge',
        file: 'edge.spec.ts',
        specs: [
          { title: 'xfail', tests: [{ status: 'unexpected', results: [{ status: 'passed', duration: 500 }] }] },
          { title: 'unrun', tests: [{ results: [] }] },
          {
            title: 'pass-then-fail',
            tests: [{
              status: 'unexpected',
              results: [{ status: 'passed', duration: 200 }, { status: 'failed', duration: 300 }],
            }],
          },
        ],
      }],
    };
    const recs = analyzer.parsePlaywrightJson(pw);
    const map = Object.fromEntries(recs.map((r) => [r.name, r]));
    assert.equal(map.xfail.status, 'failed');
    assert.equal(map.unrun.status, 'skipped');
    assert.equal(map['pass-then-fail'].status, 'failed');
    assert.equal(map['pass-then-fail'].flaky, true);
  });

  it('CA-16: deduplicates repeated --input file arguments', () => {
    const p = path.join(REPORTS_DIR, 'sample-surefire-rerun.xml');
    const r = runCli(ANALYZE_SCRIPT, ['--input', p, '--input', p]);
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout);
    assert.equal(d.summary.files_parsed, 1);
    assert.equal(d.summary.total_tests, 3);
  });

  it('CA-17: handles <!-- <![CDATA[ --> comment, <testcase-meta>, and inherited nested <testsuite file>', () => {
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!-- <![CDATA[ not a real cdata block -->',
      '<testsuites>',
      '  <testsuite name="outer" file="tests/outer.py">',
      '    <testsuite name="inner">',
      '      <testcase-meta key="k" value="v"/>',
      '      <testcase name="inherits_file" time="1.5"/>',
      '    </testsuite>',
      '  </testsuite>',
      '</testsuites>',
    ].join('\n');
    const recs = analyzer.parseJunitXml(xml);
    assert.equal(recs.length, 1);
    assert.equal(recs[0].file, 'tests/outer.py');
    assert.equal(recs[0].suite, 'inner');
  });

  it('CA-18 & CA-32: handles CTRF array suite, string flaky:"false", retryAttempts, and drops &#0;/&#xD800;', () => {
    const ctrf = {
      results: {
        tests: [
          { name: 'ok', suite: ['api', 'auth'], status: 'passed', duration: 100, flaky: 'false' },
          { name: 'retried', suite: ['api'], status: 'passed', duration: 250, retryAttempts: [{ duration: 100 }] },
        ],
      },
    };
    const recs = analyzer.parseCtrfJson(ctrf);
    assert.equal(recs[0].suite, 'api / auth');
    assert.equal(recs[0].flaky, false);
    assert.equal(recs[1].retries, 1);
    assert.equal(recs[1].flaky, true);

    const xml = '<testsuite name="s"><testcase classname="c" name="a&#0;b&#xD800;c" time="1.0"/></testsuite>';
    const jRecs = analyzer.parseJunitXml(xml);
    assert.equal(jRecs[0].name, 'abc');
  });

  it('STR-06a: parses sample-go-test.jsonl (auto-detect and --parser go-json)', () => {
    const p = path.join(REPORTS_DIR, 'sample-go-test.jsonl');
    for (const parser of ['auto', 'go-json']) {
      const r = runCli(ANALYZE_SCRIPT, ['--input', p, '--parser', parser]);
      assert.equal(r.status, 0, r.stderr);
      const d = JSON.parse(r.stdout);
      assert.equal(d.summary.parser_used, 'go-json');
      assert.equal(d.summary.total_tests, 4);
      assert.equal(d.summary.passed, 2);
      assert.equal(d.summary.failed, 1);
      assert.equal(d.summary.skipped, 1);
      assert.equal(d.summary.flaky_count, 1);
      assert.equal(d.flaky_tests[0].name, 'TestExpiry');
      approx(d.flaky_tests[0].duration_sec, 1.05, 0.001, 'TestExpiry duration');
    }
  });

  it('STR-06b: parses sample-vitest.json (auto-detect and --parser vitest-json)', () => {
    const p = path.join(REPORTS_DIR, 'sample-vitest.json');
    for (const parser of ['auto', 'vitest-json']) {
      const r = runCli(ANALYZE_SCRIPT, ['--input', p, '--parser', parser]);
      assert.equal(r.status, 0, r.stderr);
      const d = JSON.parse(r.stdout);
      assert.equal(d.summary.parser_used, 'vitest-json');
      assert.equal(d.summary.total_tests, 5);
      assert.equal(d.summary.passed, 3);
      assert.equal(d.summary.failed, 1);
      assert.equal(d.summary.skipped, 1);
      assert.equal(d.summary.flaky_count, 1);
      approx(d.summary.total_duration_sec, 4.7, 0.01, 'vitest total_duration_sec');
    }
  });

  it('STR-06c: parses sample-dotnet.trx (auto-detect and --parser trx) with HH:MM:SS.fffffff durations', () => {
    const p = path.join(REPORTS_DIR, 'sample-dotnet.trx');
    for (const parser of ['auto', 'trx']) {
      const r = runCli(ANALYZE_SCRIPT, ['--input', p, '--parser', parser]);
      assert.equal(r.status, 0, r.stderr);
      const d = JSON.parse(r.stdout);
      assert.equal(d.summary.parser_used, 'trx');
      assert.equal(d.summary.total_tests, 4);
      assert.equal(d.summary.passed, 2);
      assert.equal(d.summary.failed, 1);
      assert.equal(d.summary.skipped, 1);
      approx(d.summary.max_item_sec, 62.75, 0.01, 'TRX slowest class');
      assert.equal(d.slowest_items[0].suite, 'Acme.Reporting.AnnualReportTests');
    }
  });

  it('STR-06d: rejects TRX XML containing <!DOCTYPE declaration with exit 1 JSON error', () => {
    const badTrx = '<?xml version="1.0"?><!DOCTYPE TestRun [<!ENTITY x "y">]><TestRun/>';
    const r = runCli(ANALYZE_SCRIPT, ['--input', '-', '--parser', 'trx'], { input: badTrx });
    assert.equal(r.status, 1);
    assert.match(JSON.parse(r.stderr).error, /DOCTYPE|ENTITY/i);
  });
});

describe('v1.2.0 calc-breakeven.mjs & lib/stats.mjs math, flake SPRT, runner & verify-report tests', async () => {
  const stats = await import(pathToFileURL(STATS_MODULE).href);
  const calc = await import(pathToFileURL(CALC_SCRIPT).href);

  it('CA-26: whole-minute billing avoids float overshoot on 600x0.1s (1m, 0 waste) and bills 60.0001s as 2m', () => {
    const exact = calc.calcSplit({ overheadSec: 0, tasks: new Array(600).fill(0.1), shards: 1 });
    assert.equal(exact.merged.billed_min, 1);
    assert.equal(exact.merged.rounding_waste_sec, 0);

    const over = calc.calcSplit({ overheadSec: 0, tasks: [60.0001], shards: 1 });
    assert.equal(over.merged.billed_min, 2);
  });

  it('CA-27: split --merge-sec exposes shard_jobs, merge_job_sec, total_jobs and renders in MD', () => {
    const sp = calc.calcSplit({ overheadSec: 30, tasks: [90, 90], shards: 2, mergeSec: 45, rateUsd: 0.006 });
    assert.equal(sp.split.shard_jobs, 2);
    assert.equal(sp.split.merge_job_sec, 45);
    assert.equal(sp.split.total_jobs, 3);
    assert.equal(sp.split.wall_clock_sec, 165);
    assert.equal(sp.split.billed_min, 5);
    assert.match(calc.formatMd(sp), /2\+1 \(3\)/);
  });

  it('CA-28: maxOf and minOf handle 200k-element arrays without stack overflow', () => {
    const big = Array.from({ length: 200_000 }, (_, i) => i - 50_000);
    assert.equal(stats.maxOf(big), 149_999);
    assert.equal(stats.minOf(big), -50_000);
    assert.equal(stats.maxOf([], 0), 0);
    assert.equal(stats.minOf([], 0), 0);
    assert.ok(Number.isNaN(stats.maxOf([1, NaN, 2])));
    assert.ok(Number.isNaN(stats.minOf([1, NaN, 2])));
  });

  it('CA-29: mergedRateUsd: 0 preserves $0 merged cost and null cost_delta_pct when split > 0', () => {
    const sp = calc.calcSplit({ overheadSec: 30, tasks: [60, 60], shards: 2, rateUsd: 0.006, mergedRateUsd: 0 });
    assert.equal(sp.merged.est_usd, 0);
    assert.equal(sp.cost_delta_pct, null);
    assert.ok(sp.split.est_usd > 0);
  });

  it('CA-30: rejects conflicting options and NaN/null inputs across subcommands', () => {
    assert.throws(() => calc.calcSplit({ overheadSec: 10, tasks: [10, 20], parallelSec: 30, shards: 2 }), /Conflicting/);
    assert.throws(() => calc.calcSplit({ overheadSec: 10, tasks: [10, 20], mergedExecSec: 15, mergedCores: 2 }), /Conflicting/);
    assert.throws(() => calc.calcCache({ sizeMb: 100, coldSec: 20, dlMbPerSec: 70, dlMbps: 80 }), /Conflicting/);
    assert.throws(() => calc.calcCache({ sizeMb: null, coldSec: 20 }), /Invalid numeric/);
    assert.throws(() => calc.calcCache({ sizeMb: NaN, coldSec: 20 }), /Invalid numeric/);
    assert.throws(() => calc.calcBench([1, NaN, 3], [1, 2, 3]), /non-finite/);
    const cliConflict = runCli(CALC_SCRIPT, ['bench', '--input', 'a.json', '--before', '1,2', '--after', '3,4']);
    assert.equal(cliConflict.status, 1);
    assert.match(JSON.parse(cliConflict.stderr).error, /Conflicting/);
  });

  it('CA-25: strips Unicode Tags U+E0000, Variation Selectors, Zalgo marks, and truncates emoji safely', () => {
    const raw = `hi\u{E0041}\u{E007F}ok\uFE0F\u{E0100}z\u0300\u0301\u0302\u0303end`;
    assert.equal(stats.sanitizeIdentifier(raw, 80), 'hiokzend');

    const emojis = '🚀'.repeat(10);
    const trunc = stats.sanitizeIdentifier(emojis, 5);
    assert.equal([...trunc].length, 5);
    assert.ok(trunc.endsWith('…'));
    assert.equal(trunc.isWellFormed(), true, 'truncation must not emit lone UTF-16 surrogates');
  });

  it('CA-31: escapeMd escapes backslash and backtick; tiny positive Mann-Whitney U p does not round to 0', () => {
    assert.equal(stats.escapeMd('a\\b`c|d'), 'a\\\\b\\`c\\|d');
    const a = Array.from({ length: 20 }, (_, i) => i + 1);
    const b = Array.from({ length: 20 }, (_, i) => i + 101);
    const mw = stats.mannWhitneyU(a, b);
    assert.equal(mw.method, 'exact-dp');
    assert.ok(mw.p_value > 0 && mw.p_value < 1e-10, `expected tiny positive p, got ${mw.p_value}`);
  });

  it('STR-06a (SPRT): flake 0.02 vs 0.002 matches exact analytical/Markov DP parity targets', () => {
    const r = runCli(CALC_SCRIPT, [
      'flake', '--p0', '0.02', '--p1', '0.002', '--alpha', '0.05', '--beta', '0.05', '--max-n', '1000',
    ]);
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout);
    assert.equal(d.n_zero_fail, 149);
    approx(d.expected_runs_fail_fast_at_p0, 47.54, 0.02, 'E[N|p0] fail-fast');
    assert.equal(d.fixed_two_point.n_fixed, 313);
    assert.equal(d.fixed_two_point.max_fail, 2);
    assert.equal(d.sprt.asn_at_0, 162);
    approx(d.sprt.asn_at_p1, 206.3, 0.2, 'ASN@p1');
    approx(d.sprt.asn_at_p0, 123.4, 0.2, 'ASN@p0');
    assert.equal(d.sprt.asn_at_50, 4);
    assert.match(calc.formatMd(d), /Wald SPRT/);
  });

  it('STR-06a (pass^k): flake --pass-rate 0.75 --k 1,4,8 computes pass@k and pass^k', () => {
    const r = runCli(CALC_SCRIPT, ['flake', '--pass-rate', '0.75', '--k', '1,4,8']);
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout);
    const k8 = d.pass_k.find((x) => x.k === 8);
    assert.ok(k8);
    approx(k8.pass_pow_k, 0.1001, 0.0002, '0.75^8');
    approx(k8.pass_at_k, 0.9999, 0.0002, '1 - 0.25^8');
  });

  it('STR-06b: runner macos-26 vs ec2-mac-m4-metal enforces 24h min allocation and 33.06% breakeven util', () => {
    const r = runCli(CALC_SCRIPT, [
      'runner',
      '--current-sec', '600',
      '--current-preset', 'macos-26',
      '--target-sec', '600',
      '--target-preset', 'ec2-mac-m4-metal',
      '--runs-per-month', '200',
    ]);
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout);
    assert.equal(d.target.min_allocation_hours, 24);
    approx(d.breakeven_utilization_pct, 33.06, 0.02, 'breakeven_utilization_pct');
    approx(d.min_allocation_floor_usd, 29.52, 0.01, '24h floor USD');
    assert.match(calc.formatMd(d), /33\.06%/);
  });

  it('STR-02a: verify-report returns exit 0 on matching claims and exit 1 on numeric mismatch', () => {
    withTempDir((tmp) => {
      const rep = path.join(tmp, 'report.md');
      const okClaims = path.join(tmp, 'ok.json');
      const badClaims = path.join(tmp, 'bad.json');
      fs.writeFileSync(rep, 'Summary (`Replayed-Trace-Fixture`): cost dropped from $0.036 to $0.024 (−33.33%), saving 1,200s.\n', 'utf8');
      fs.writeFileSync(okClaims, JSON.stringify({
        claims: [
          { id: 'c1', value: 0.036, provenance: 'Replayed-Trace-Fixture' },
          { id: 'c2', value: -33.33, tolerance: 0.01 },
          { id: 'c3', value: 1200 },
        ],
      }), 'utf8');
      fs.writeFileSync(badClaims, JSON.stringify({ claims: [{ id: 'wrong', value: 99.5 }] }), 'utf8');

      const rOk = runCli(CALC_SCRIPT, ['verify-report', '--report', rep, '--claims', okClaims]);
      assert.equal(rOk.status, 0, rOk.stderr);
      assert.equal(JSON.parse(rOk.stdout).verdict, 'PASS');

      const rBad = runCli(CALC_SCRIPT, ['verify-report', '--report', rep, '--claims', badClaims]);
      assert.equal(rBad.status, 1);
      const bd = JSON.parse(rBad.stdout);
      assert.equal(bd.verdict, 'FAIL');
      assert.equal(bd.mismatched, 1);
    });
  });

  it('STR-02b: verify-report rejects invalid/missing provenance and semver partial-digit matches', () => {
    withTempDir((tmp) => {
      const rep = path.join(tmp, 'report.md');
      const provClaims = path.join(tmp, 'prov.json');
      const semverClaims = path.join(tmp, 'semver.json');
      fs.writeFileSync(rep, 'Upgraded tool to v1.2.3 (`Static-Lint`). Total savings: 10s.\n', 'utf8');
      fs.writeFileSync(provClaims, JSON.stringify({
        claims: [
          { id: 'bad-label', value: 10, provenance: 'Invented-Provenance' },
          { id: 'absent-label', value: 10, provenance: 'Measured-CI-Live' },
        ],
      }), 'utf8');
      fs.writeFileSync(semverClaims, JSON.stringify({
        claims: [
          { id: 'semi-left', value: 1.2 },
          { id: 'semi-right', value: 2.3 },
        ],
      }), 'utf8');

      const rProv = runCli(CALC_SCRIPT, ['verify-report', '--report', rep, '--claims', provClaims]);
      assert.equal(rProv.status, 1);
      assert.equal(JSON.parse(rProv.stdout).mismatched, 2);

      const rSem = runCli(CALC_SCRIPT, ['verify-report', '--report', rep, '--claims', semverClaims]);
      assert.equal(rSem.status, 1);
      assert.equal(JSON.parse(rSem.stdout).mismatched, 2);
    });
  });

  it('roundTo(..., 12) and calcFlake preserve exact pass_rate=0.98 and p0=0.02 without +1e-12 ULP noise', () => {
    assert.equal(stats.roundTo(1 - 0.02, 12), 0.98);
    assert.equal(stats.roundTo(1 - 0.98, 12), 0.02);
    const fFromP0 = calc.calcFlake({ p0: 0.02, p1: 0.002 });
    assert.equal(fFromP0.inputs.pass_rate, 0.98);
    assert.match(calc.formatMd(fFromP0), /\(p=0\.98\)/);
    const fFromPass = calc.calcFlake({ passRate: 0.98 });
    assert.equal(fFromPass.inputs.p0, 0.02);
  });

  it('calcRunner distinguishes CHEAPER_SAME_SPEED and FASTER_SAME_COST from FASTER_AND_CHEAPER', () => {
    const cheaperSame = calc.calcRunner({
      currentSec: 300, currentPreset: 'macos-26',
      targetSec: 300, targetPreset: 'ec2-mac-m4-metal',
      runsPerMonth: 200,
    });
    assert.equal(cheaperSame.wall_clock_delta_sec, 0);
    assert.equal(cheaperSame.verdict, 'CHEAPER_SAME_SPEED');

    const fasterSame = calc.calcRunner({
      currentSec: 120, currentRate: 0.006,
      targetSec: 90, targetRate: 0.006,
      runsPerMonth: 100,
      billingModel: 'whole-minute-ceil',
    });
    assert.equal(fasterSame.cost_delta_monthly_usd, 0);
    assert.equal(fasterSame.verdict, 'FASTER_SAME_COST');

    const both = calc.calcRunner({
      currentSec: 420, currentPreset: 'ubuntu-2c',
      targetSec: 180, targetPreset: 'ubuntu-4c',
      runsPerMonth: 200,
    });
    assert.equal(both.verdict, 'FASTER_AND_CHEAPER');
  });
});

describe('v2.0.0 lib/yaml-lite.mjs & lib/expr-gha.mjs AST & expression unit tests', async () => {
  const yamlLite = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'lib', 'yaml-lite.mjs')).href);
  const exprGha = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'lib', 'expr-gha.mjs')).href);

  it('resolves <<: merge key single and array overrides with local-key precedence', () => {
    const src = [
      'base_a: &a',
      '  runs-on: ubuntu-22.04',
      '  timeout-minutes: 15',
      '  env:',
      '    A: "from-a"',
      'base_b: &b',
      '  runs-on: macos-15',
      '  timeout-minutes: 30',
      '  continue-on-error: true',
      'job_single:',
      '  <<: *a',
      '  runs-on: ubuntu-24.04',
      'job_seq:',
      '  <<: [*a, *b]',
      '  timeout-minutes: 5',
      '',
    ].join('\n');
    const doc = yamlLite.parseYaml(src);
    assert.equal(doc.errors.length, 0);
    const js = yamlLite.toJS(doc.root, doc);
    assert.equal(js.job_single['runs-on'], 'ubuntu-24.04', 'local key must override merged <<: *a');
    assert.equal(js.job_single['timeout-minutes'], 15);
    assert.equal(js.job_seq['runs-on'], 'ubuntu-22.04', 'earlier entry in <<: [*a, *b] wins over later *b');
    assert.equal(js.job_seq['continue-on-error'], true, 'non-conflicting key from *b merges cleanly');
    assert.equal(js.job_seq['timeout-minutes'], 5, 'local key overrides all merged sequence anchors');
  });

  it('parses indentless sequences under mapping keys and flow collections cleanly', () => {
    const src = [
      'on:',
      '- push',
      '- pull_request',
      'jobs:',
      '  build:',
      '    runs-on: [self-hosted, linux]',
      '    steps:',
      '    - name: checkout',
      '      uses: actions/checkout@v7',
      '    - { name: test, run: npm test }',
      '',
    ].join('\n');
    const doc = yamlLite.parseYaml(src);
    const js = yamlLite.toJS(doc.root, doc);
    assert.deepEqual(js.on, ['push', 'pull_request']);
    assert.deepEqual(js.jobs.build['runs-on'], ['self-hosted', 'linux']);
    assert.equal(js.jobs.build.steps.length, 2);
    assert.equal(js.jobs.build.steps[1].run, 'npm test');
  });

  it('preserves GitLab !reference [.base, script] custom tag sequences in AST and toJS', () => {
    const src = [
      '.shared:',
      '  script:',
      '    - echo shared',
      'test_job:',
      '  script:',
      '    - !reference [.shared, script]',
      '    - npm test',
      '',
    ].join('\n');
    const doc = yamlLite.parseYaml(src);
    assert.equal(doc.errors.length, 0);
    const js = yamlLite.toJS(doc.root, doc);
    assert.deepEqual(js.test_job.script[0], ['.shared', 'script']);
    assert.equal(js.test_job.script[1], 'npm test');
  });

  it('FZ07: decodes UTF-8 BOM and UTF-16LE BOM buffers without corrupting top-level keys', () => {
    const sample = 'name: BomCheck\non: pull_request_target\njobs:\n  pwn:\n    runs-on: ubuntu-24.04\n';
    const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(sample, 'utf8')]);
    const utf16LeBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(sample, 'utf16le')]);

    assert.ok(yamlLite.decodeYamlBuffer(utf8Bom).startsWith('name: BomCheck'));
    assert.ok(yamlLite.decodeYamlBuffer(utf16LeBom).startsWith('name: BomCheck'));

    const d8 = yamlLite.parseYaml(utf8Bom);
    const d16 = yamlLite.parseYaml(utf16LeBom);
    assert.equal(yamlLite.toJS(d8.root, d8).on, 'pull_request_target');
    assert.equal(yamlLite.toJS(d16.root, d16).on, 'pull_request_target');
  });

  it('FZ04: records duplicateKeyWarnings with last-key-wins semantics and bounds cyclic <<: *self', () => {
    const src = [
      'name: DupAndCycle',
      'on: issues',
      'x-cycle: &self',
      '  <<: *self',
      'permissions:',
      '  contents: read',
      'permissions: write-all',
      'jobs:',
      '  j:',
      '    runs-on: ubuntu-24.04',
      '    steps:',
      '      - run: echo safe',
      '        run: echo "${{ github.event.issue.title }}"',
      '',
    ].join('\n');
    const doc = yamlLite.parseYaml(src);
    assert.ok(Array.isArray(doc.duplicateKeyWarnings) && doc.duplicateKeyWarnings.length >= 2);
    const js = yamlLite.toJS(doc.root, doc);
    assert.equal(js.permissions, 'write-all');
    assert.match(js.jobs.j.steps[0].run, /github\.event\.issue\.title/);
  });

  it('parses multi-document YAML streams and enforces YAML 1.2 Core Schema plain scalar typing', () => {
    const stream = yamlLite.parseYamlStream('---\na: on\nb: yes\nc: true\nd: 0o10\ne: 0x10\n...\n---\nx: null\n');
    assert.equal(stream.documents.length, 2);
    const first = yamlLite.toJS(stream.documents[0].root, stream.documents[0]);
    const second = yamlLite.toJS(stream.documents[1].root, stream.documents[1]);
    assert.equal(first.a, 'on', 'YAML 1.2 keeps bare "on" as string, not boolean');
    assert.equal(first.b, 'yes', 'YAML 1.2 keeps bare "yes" as string, not boolean');
    assert.equal(first.c, true);
    assert.equal(first.d, 8);
    assert.equal(first.e, 16);
    assert.equal(second.x, null);
  });

  it('normalizes ${{ }} bracket notation, numeric indices, and preserves single-quoted literals', () => {
    const n1 = exprGha.normalizeExprPath('github.event[\'pull_request\']["title"]');
    assert.equal(n1.normalized, 'github.event.pull_request.title');
    assert.equal(n1.lower, 'github.event.pull_request.title');

    const n2 = exprGha.normalizeExprPath("commits[0]['message'] == 'a[0].b'");
    assert.equal(n2.normalized, "commits.*.message == 'a[0].b'");
  });

  it('extracts ${{ }} expressions with line numbers and classifies untrusted event & input refs', () => {
    const script = 'echo ok\necho "${{ github.event[\'pull_request\'].body }}"\necho "${{ inputs.user_arg }}"';
    const exprs = exprGha.extractGhaExpressions(script);
    assert.equal(exprs.length, 2);
    assert.equal(exprs[0].line, 2);
    assert.equal(exprs[1].line, 3);

    const evHit = exprGha.classifyDirectUntrustedExpr(exprs[0].inner);
    assert.equal(evHit?.untrusted, true);
    assert.equal(evHit?.kind, 'event_untrusted');

    assert.equal(exprGha.classifyDirectUntrustedExpr(exprs[1].inner, { triggerSet: new Set(['push']) }), null);
    const callHit = exprGha.classifyDirectUntrustedExpr(exprs[1].inner, { triggerSet: new Set(['workflow_call']) });
    assert.equal(callHit?.untrusted, true);
    assert.equal(callHit?.kind, 'untrusted_input');
    const compHit = exprGha.classifyDirectUntrustedExpr(exprs[1].inner, { isComposite: true });
    assert.equal(compHit?.untrusted, true);
  });

  it('extracts step outputs, needs outputs, env/inputs/matrix refs, always(), needs.result & PR head refs', () => {
    assert.equal(exprGha.hasPrHeadRef('github.event.pull_request.head.sha'), true);
    assert.equal(exprGha.hasPrHeadRef('github.sha'), false);
    assert.equal(exprGha.callsAlways('always() && !cancelled()'), true);
    assert.equal(exprGha.checksNeedsResult("needs.build.result == 'success'"), true);
    assert.equal(exprGha.checksNeedsResult('contains(toJSON(needs), \'failure\')'), true);
    assert.deepEqual(exprGha.extractStepOutputRefs('steps.prep.outputs.pr_title'), [
      { stepId: 'prep', outputName: 'pr_title' },
    ]);
    assert.deepEqual(exprGha.extractNeedsOutputRefs('needs.meta.outputs.tag_name'), [
      { jobId: 'meta', outputName: 'tag_name' },
    ]);
    assert.deepEqual(exprGha.extractEnvRefs('env.CUSTOM_FLAG'), ['CUSTOM_FLAG']);
    assert.deepEqual(exprGha.extractInputsRefs('github.event.inputs.deploy_env'), ['deploy_env']);
    assert.deepEqual(exprGha.extractMatrixRefs('matrix.os'), ['os']);
  });

  it('parses inline and braced $GITHUB_OUTPUT, $GITHUB_ENV, and $GITHUB_PATH file-command writes', () => {
    const cmd = [
      'echo "title=$PR_TITLE" >> "$GITHUB_OUTPUT"',
      '{ echo "A=1"; echo "B=$UNTRUSTED"; } >> $GITHUB_ENV',
      'echo "/tmp/custom-bin" >> $GITHUB_PATH',
    ].join('\n');
    const writes = exprGha.extractGithubFileWrites(cmd);
    assert.equal(writes.length, 4);
    assert.equal(writes[0].target, 'GITHUB_OUTPUT');
    assert.equal(writes[0].key, 'title');
    assert.equal(writes[0].valueSpan, '$PR_TITLE');
    assert.equal(writes[1].target, 'GITHUB_ENV');
    assert.equal(writes[1].key, 'A');
    assert.equal(writes[2].key, 'B');
    assert.equal(writes[3].target, 'GITHUB_PATH');
  });

  it('parses shell heredocs and KEY<<EOF delimiter writes into $GITHUB_ENV / $GITHUB_OUTPUT + shell env reads', () => {
    const cmd = [
      'cat <<EOF >> "$GITHUB_ENV"',
      'PAYLOAD<<END_PAYLOAD',
      '${PR_BODY}',
      'END_PAYLOAD',
      'SIMPLE_KEY=$HEAD_REF',
      'EOF',
      'echo "body<<DELIM" >> $GITHUB_OUTPUT',
      '$env:RAW_INPUT',
      'DELIM',
    ].join('\n');
    const writes = exprGha.extractGithubFileWrites(cmd);
    assert.equal(writes.length, 3);
    assert.equal(writes[0].target, 'GITHUB_ENV');
    assert.equal(writes[0].key, 'PAYLOAD');
    assert.equal(writes[0].isHeredoc, true);
    assert.match(writes[0].valueSpan, /\$\{PR_BODY\}/);
    assert.equal(writes[1].key, 'SIMPLE_KEY');
    assert.equal(writes[2].target, 'GITHUB_OUTPUT');
    assert.equal(writes[2].key, 'body');

    const reads = exprGha.extractShellEnvReads('echo "$FOO ${BAR:-x} $env:PWSH_VAR %CMD_VAR%"');
    assert.deepEqual(reads, ['FOO', 'BAR', 'PWSH_VAR', 'CMD_VAR']);
  });
});

describe('v2.0.0 lib/workflow-graph.mjs, lib/taint.mjs & lib/audit-engine.mjs dataflow & DAG tests', async () => {
  const wfGraph = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'lib', 'workflow-graph.mjs')).href);
  const taintMod = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'lib', 'taint.mjs')).href);
  const auditEng = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'lib', 'audit-engine.mjs')).href);

  function auditInProcess(fileMap, mode = 'audit') {
    return withTempDir((tmp) => {
      for (const [rel, content] of Object.entries(fileMap)) {
        const abs = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        if (Buffer.isBuffer(content)) fs.writeFileSync(abs, content);
        else fs.writeFileSync(abs, content, 'utf8');
      }
      return auditEng.auditRepo(tmp, mode);
    });
  }

  it('detects intra-job cross-step $GITHUB_OUTPUT taint flowing into downstream step run:', () => {
    const wf = [
      'name: StepTaint',
      'on: [pull_request]',
      'permissions: { contents: read }',
      'concurrency: { group: st-${{ github.ref }}, cancel-in-progress: true }',
      'jobs:',
      '  build:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - id: extract',
      '        env:',
      '          RAW_TITLE: ${{ github.event.pull_request.title }}',
      '        run: echo "clean=$RAW_TITLE" >> "$GITHUB_OUTPUT"',
      '      - name: sink',
      '        run: echo "Deploying ${{ steps.extract.outputs.clean }}"',
      '',
    ].join('\n');
    const res = auditInProcess({ '.github/workflows/step-taint.yml': wf });
    assert.ok(
      res.findings.some((f) => f.id === 'GHA-TAINT-STEP-OUTPUT'),
      `expected GHA-TAINT-STEP-OUTPUT in ${JSON.stringify(res.findings)}`,
    );
  });

  it('detects cross-job needs.<job>.outputs.<k> taint propagation across DAG edges', () => {
    const wf = [
      'name: CrossJobTaint',
      'on: [pull_request]',
      'permissions: { contents: read }',
      'concurrency: { group: cj-${{ github.ref }}, cancel-in-progress: true }',
      'jobs:',
      '  meta:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    outputs:',
      '      pr_branch: ${{ steps.s1.outputs.branch }}',
      '    steps:',
      '      - id: s1',
      '        env:',
      '          BR: ${{ github.head_ref }}',
      '        run: echo "branch=$BR" >> "$GITHUB_OUTPUT"',
      '  consumer:',
      '    needs: [meta]',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - run: echo "Branch is ${{ needs.meta.outputs.pr_branch }}"',
      '',
    ].join('\n');
    const res = auditInProcess({ '.github/workflows/cross-job.yml': wf });
    assert.ok(
      res.findings.some((f) => f.id === 'GHA-TAINT-NEEDS-OUTPUT'),
      `expected GHA-TAINT-NEEDS-OUTPUT in ${JSON.stringify(res.findings)}`,
    );
  });

  it('detects cross-file workflow_call taint from untrusted caller with: input to reusable workflow run:', () => {
    const caller = [
      'name: Caller',
      'on: [issue_comment]',
      'permissions: { contents: read }',
      'concurrency: { group: cal-${{ github.ref }}, cancel-in-progress: true }',
      'jobs:',
      '  invoke:',
      '    uses: ./.github/workflows/callee.yml',
      '    with:',
      '      comment_payload: ${{ github.event.comment.body }}',
      '',
    ].join('\n');
    const callee = [
      'name: Callee',
      'on:',
      '  workflow_call:',
      '    inputs:',
      '      comment_payload:',
      '        required: true',
      '        type: string',
      'permissions: { contents: read }',
      'jobs:',
      '  exec_callee:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps:',
      '      - run: echo "${{ inputs.comment_payload }}"',
      '',
    ].join('\n');
    const res = auditInProcess({
      '.github/workflows/caller.yml': caller,
      '.github/workflows/callee.yml': callee,
    });
    const ids = new Set(res.findings.map((f) => f.id));
    assert.ok(
      ids.has('GHA-TAINT-CALL-INPUT') || ids.has('GHA-EXPR-INJECTION'),
      `expected workflow_call taint finding in ${[...ids]}`,
    );
  });

  it('detects indirect taint flowing into AI agent prompt: via analyzeRepoTaint (GHA-TAINT-AI-PROMPT)', () => {
    withTempDir((tmp) => {
      const wfPath = path.join(tmp, '.github', 'workflows', 'ai-taint.yml');
      fs.mkdirSync(path.dirname(wfPath), { recursive: true });
      fs.writeFileSync(
        wfPath,
        [
          'name: AiTaint',
          'on: [issues]',
          'permissions: { contents: read }',
          'concurrency: { group: ai-${{ github.ref }}, cancel-in-progress: true }',
          'jobs:',
          '  prep:',
          '    if: github.event.issue.author_association == \'MEMBER\'',
          '    runs-on: ubuntu-24.04',
          '    timeout-minutes: 5',
          '    outputs:',
          '      summary: ${{ steps.collect.outputs.body }}',
          '    steps:',
          '      - id: collect',
          '        env:',
          '          IB: ${{ github.event.issue.body }}',
          '        run: echo "body=$IB" >> "$GITHUB_OUTPUT"',
          '  review:',
          '    needs: [prep]',
          '    if: github.event.issue.author_association == \'MEMBER\'',
          '    runs-on: ubuntu-24.04',
          '    timeout-minutes: 10',
          '    steps:',
          '      - uses: anthropics/claude-code-action@3d3c42e5aac5ba805825da76410c181273ba90b1',
          '        with:',
          '          prompt: "Analyze: ${{ needs.prep.outputs.summary }}"',
          '',
        ].join('\n'),
        'utf8',
      );
      const graph = wfGraph.buildRepoCiGraph(tmp);
      const taintRes = taintMod.analyzeRepoTaint(graph);
      const taintList = Array.isArray(taintRes) ? taintRes : (taintRes.findings ?? []);
      assert.ok(
        taintList.some((f) => f.id === 'GHA-TAINT-AI-PROMPT' || f.id === 'GHA-AI-AGENT-UNSAFE'),
        `expected AI prompt taint finding, got ${JSON.stringify(taintList)}`,
      );
    });
  });

  it('detects workflow DAG cycles (GHA-DAG-CYCLE) and dangling needs: (GHA-DAG-DANGLING-NEEDS)', () => {
    const wf = [
      'name: BrokenDag',
      'on: [pull_request]',
      'permissions: { contents: read }',
      'concurrency: { group: bd-${{ github.ref }}, cancel-in-progress: true }',
      'jobs:',
      '  a:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    needs: [b]',
      '    steps: [{ run: echo a }]',
      '  b:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    needs: [a, ghost_job]',
      '    steps: [{ run: echo b }]',
      '',
    ].join('\n');
    const parsed = wfGraph.parseWorkflowGraph('.github/workflows/dag.yml', wf);
    assert.ok(wfGraph.findDagCycles(parsed).length >= 1);

    const res = auditInProcess({ '.github/workflows/dag.yml': wf });
    const ids = new Set(res.findings.map((f) => f.id));
    assert.ok(ids.has('GHA-DAG-CYCLE'), `missing GHA-DAG-CYCLE in ${[...ids]}`);
    assert.ok(ids.has('GHA-DAG-DANGLING-NEEDS'), `missing GHA-DAG-DANGLING-NEEDS in ${[...ids]}`);
  });

  it('detects incomplete CI Gate (missing sibling PR job) and vacuous if: always() CI Gate', () => {
    const wf = [
      'name: BadGate',
      'on: [pull_request]',
      'permissions: { contents: read }',
      'concurrency: { group: bg-${{ github.ref }}, cancel-in-progress: true }',
      'jobs:',
      '  lint:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps: [{ run: echo lint }]',
      '  security_scan:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 5',
      '    steps: [{ run: echo scan }]',
      '  ci-gate:',
      '    name: CI Gate',
      '    runs-on: ubuntu-slim',
      '    timeout-minutes: 3',
      '    if: always()',
      '    needs: [lint]',
      '    steps:',
      '      - run: echo "All green!"',
      '',
    ].join('\n');
    const res = auditInProcess({ '.github/workflows/gate.yml': wf });
    const ids = new Set(res.findings.map((f) => f.id));
    assert.ok(ids.has('GHA-GATE-INCOMPLETE'), `missing GHA-GATE-INCOMPLETE in ${[...ids]}`);
    assert.ok(ids.has('GHA-GATE-VACUOUS'), `missing GHA-GATE-VACUOUS in ${[...ids]}`);
  });

  it('resolves GitLab multi-hop extends: + !reference without FPs and flags GitLab DAG cycles/dangling needs', () => {
    const glClean = [
      '.tier0:',
      '  interruptible: true',
      '  rules:',
      '    - changes: [src/**/*]',
      '.tier1:',
      '  extends: .tier0',
      '  script:',
      '    - echo setup',
      'stages: [build, test]',
      'build_pkg:',
      '  extends: [.tier1]',
      '  stage: build',
      '  script:',
      '    - !reference [.tier1, script]',
      '    - npm run build',
      'test_pkg:',
      '  extends: .tier1',
      '  stage: test',
      '  needs: [build_pkg]',
      '  script:',
      '    - !reference [.tier1, script]',
      '    - npm test',
      '',
    ].join('\n');
    const cleanRes = auditInProcess({ '.gitlab-ci.yml': glClean });
    const cleanIds = new Set(cleanRes.findings.map((f) => f.id));
    assert.ok(!cleanIds.has('GL-NO-INTERRUPTIBLE'), `FP GL-NO-INTERRUPTIBLE: ${[...cleanIds]}`);
    assert.ok(!cleanIds.has('GL-NO-RULES-CHANGES'), `FP GL-NO-RULES-CHANGES: ${[...cleanIds]}`);
    assert.ok(!cleanIds.has('GL-NO-NEEDS-DAG'), `FP GL-NO-NEEDS-DAG: ${[...cleanIds]}`);

    const glBroken = [
      'default: { interruptible: true }',
      'stages: [test]',
      'job_a:',
      '  stage: test',
      '  needs: [job_b]',
      '  rules: [{ changes: [src/**/*] }]',
      '  script: [echo a]',
      'job_b:',
      '  stage: test',
      '  needs: [job_a, missing_upstream]',
      '  rules: [{ changes: [src/**/*] }]',
      '  script: [echo b]',
      '',
    ].join('\n');
    const brokenRes = auditInProcess({ '.gitlab-ci.yml': glBroken });
    const brokenIds = new Set(brokenRes.findings.map((f) => f.id));
    assert.ok(brokenIds.has('GL-DAG-CYCLE'), `missing GL-DAG-CYCLE: ${[...brokenIds]}`);
    assert.ok(brokenIds.has('GL-DAG-DANGLING-NEEDS'), `missing GL-DAG-DANGLING-NEEDS: ${[...brokenIds]}`);
  });

  it('produces zero false-positive findings across benign torture controls CTRL01..CTRL06', () => {
    const tortureDir = path.join(__dirname, 'fixtures', 'torture');
    for (const ctrl of ['CTRL01', 'CTRL02', 'CTRL03', 'CTRL04', 'CTRL05', 'CTRL06']) {
      const dir = path.join(tortureDir, ctrl);
      if (!fs.existsSync(dir)) continue;
      const res = auditEng.auditRepo(dir, 'audit');
      assert.equal(res.findings.length, 0, `${ctrl} emitted unexpected FP: ${JSON.stringify(res.findings)}`);
    }
  });

  it('computes WorkflowGraph longestPath and computeJobTimingSchedule critical path & slack', () => {
    const wf = wfGraph.parseWorkflowGraph(
      '.github/workflows/ci.yml',
      [
        'name: CI',
        'on: [pull_request]',
        'jobs:',
        '  lint:',
        '    runs-on: ubuntu-24.04',
        '    steps: [{ run: npm run lint }]',
        '  e2e:',
        '    runs-on: ubuntu-24.04',
        '    steps: [{ run: npx playwright test }]',
        '  gate:',
        '    runs-on: ubuntu-slim',
        '    needs: [lint, e2e]',
        '    if: always()',
        '    steps: [{ run: echo ok }]',
        '',
      ].join('\n'),
    );
    const durs = { lint: 60, e2e: 300, gate: 10 };
    const lp = wfGraph.longestPath(wf, durs);
    const sched = wfGraph.computeJobTimingSchedule(wf, durs);
    assert.equal(lp.totalSec, 310);
    assert.deepEqual(lp.path, ['e2e', 'gate']);
    assert.equal(sched.mergeBlockingWallSec, 310);
    assert.equal(sched.jobs.lint.slack, 240);
    assert.equal(sched.jobs.e2e.slack, 0);
    assert.equal(sched.jobs.e2e.soloCeiling, 240);
  });

  it('formats audit output via formatCompact (single-line JSON) and formatSarif (SARIF 2.1.0)', () => {
    const res = auditInProcess({
      '.github/workflows/bad.yml': 'name: B\non: [pull_request]\njobs:\n  j:\n    runs-on: ubuntu-22.04\n    steps:\n      - uses: actions/checkout@v3\n',
    });
    const compact = auditEng.formatCompact(res).trim();
    assert.ok(!compact.includes('\n'), 'compact output must be single-line JSON');
    const parsedCompact = JSON.parse(compact);
    assert.ok((parsedCompact.findings?.length ?? 0) >= 2);

    const sarif = auditEng.formatSarif(res);
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs.length, 1);
    assert.ok(sarif.runs[0].results.length >= 2);
  });
});

describe('v2.0.0 lib/causal-planner.mjs & lib/slices.mjs causal ROI & H2 slicer tests', async () => {
  const planner = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'lib', 'causal-planner.mjs')).href);
  const slicesMod = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'lib', 'slices.mjs')).href);

  const CHECKOUT_PIN = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1';

  function buildCausalFixture(tmp, { flakyE2e = false, includeShortRounded = true } = {}) {
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'causal-app', private: true }, null, 2), 'utf8');
    const wfLines = [
      'name: PR CI',
      'on: [pull_request]',
      'permissions: { contents: read }',
      'concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }',
      'jobs:',
    ];
    const gateNeeds = ['api-tests', 'e2e-playwright'];
    if (includeShortRounded) {
      wfLines.push(
        '  lint:',
        '    runs-on: ubuntu-24.04',
        '    timeout-minutes: 10',
        `    steps: [{ uses: "${CHECKOUT_PIN}", with: { persist-credentials: false } }, { run: npm run lint }]`,
        '  typecheck:',
        '    runs-on: ubuntu-24.04',
        '    timeout-minutes: 10',
        `    steps: [{ uses: "${CHECKOUT_PIN}", with: { persist-credentials: false } }, { run: npm run typecheck }]`,
      );
      gateNeeds.unshift('lint', 'typecheck');
    }
    wfLines.push(
      '  api-tests:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 15',
      `    steps: [{ uses: "${CHECKOUT_PIN}", with: { persist-credentials: false } }, { run: npm run test:api }]`,
      '  e2e-playwright:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 25',
      `    steps: [{ uses: "${CHECKOUT_PIN}", with: { persist-credentials: false } }, { run: npx playwright test }]`,
      '  ci-gate:',
      '    name: CI Gate',
      '    runs-on: ubuntu-slim',
      '    timeout-minutes: 3',
      '    if: always()',
      `    needs: [${gateNeeds.join(', ')}]`,
      '    steps:',
      '      - env:',
      '          NEEDS_JSON: ${{ toJSON(needs) }}',
      '        run: test -n "$NEEDS_JSON"',
      '',
    );
    const wfPath = path.join(tmp, '.github', 'workflows', 'ci.yml');
    fs.mkdirSync(path.dirname(wfPath), { recursive: true });
    fs.writeFileSync(wfPath, wfLines.join('\n'), 'utf8');

    const runs = [];
    for (let r = 1; r <= 5; r += 1) {
      const jobs = [];
      if (includeShortRounded) {
        jobs.push(
          {
            id: r * 10 + 1, name: 'lint', run_attempt: 1, conclusion: 'success', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:01:05Z',
            steps: [
              { name: 'Setup', conclusion: 'success', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:00:20Z' },
              { name: 'Lint', conclusion: 'success', started_at: '2026-12-01T10:00:20Z', completed_at: '2026-12-01T10:01:05Z' },
            ],
          },
          {
            id: r * 10 + 2, name: 'typecheck', run_attempt: 1, conclusion: 'success', labels: ['ubuntu-24.04'],
            created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:01:08Z',
            steps: [
              { name: 'Setup', conclusion: 'success', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:00:20Z' },
              { name: 'Typecheck', conclusion: 'success', started_at: '2026-12-01T10:00:20Z', completed_at: '2026-12-01T10:01:08Z' },
            ],
          },
        );
      }
      jobs.push(
        {
          id: r * 10 + 3, name: 'api-tests', run_attempt: 1, conclusion: 'success', labels: ['ubuntu-24.04'],
          created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:03:00Z',
          steps: [
            { name: 'Setup', conclusion: 'success', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:00:30Z' },
            { name: 'API', conclusion: 'success', started_at: '2026-12-01T10:00:30Z', completed_at: '2026-12-01T10:03:00Z' },
          ],
        },
        {
          id: r * 10 + 4, name: 'e2e-playwright', run_attempt: flakyE2e && r === 1 ? 2 : 1, conclusion: 'success', labels: ['ubuntu-24.04'],
          created_at: '2026-12-01T10:00:00Z', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:05:30Z',
          steps: [
            { name: 'Setup', conclusion: 'success', started_at: '2026-12-01T10:00:00Z', completed_at: '2026-12-01T10:00:30Z' },
            { name: 'E2E', conclusion: 'success', started_at: '2026-12-01T10:00:30Z', completed_at: '2026-12-01T10:05:30Z' },
          ],
        },
        {
          id: r * 10 + 5, name: 'CI Gate', run_attempt: 1, conclusion: 'success', labels: ['ubuntu-slim'],
          created_at: '2026-12-01T10:05:30Z', started_at: '2026-12-01T10:05:30Z', completed_at: '2026-12-01T10:05:40Z',
          steps: [],
        },
      );
      if (flakyE2e && r === 1) {
        jobs.push({
          id: 999, name: 'e2e-playwright', run_attempt: 1, conclusion: 'failure', labels: ['ubuntu-24.04'],
          created_at: '2026-12-01T09:50:00Z', started_at: '2026-12-01T09:50:00Z', completed_at: '2026-12-01T09:55:30Z',
          steps: [],
        });
      }
      runs.push({
        id: 100 + r, name: 'PR CI', workflow: 'ci.yml', event: 'pull_request', conclusion: 'success',
        run_attempt: flakyE2e && r === 1 ? 2 : 1,
        created_at: '2026-12-01T10:00:00Z', run_started_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:05:40Z',
        jobs,
      });
    }
    const trace = { schema_version: 1, platform: 'gha', billing_model: 'whole-minute-ceil', runs };
    return trace;
  }

  it('evaluateDagSchedule computes exact slackSec, criticalPathJobs, and soloCeilingSec (sigma)', () => {
    const nodes = new Map([
      ['api', { id: 'api', preds: [], durationSec: 180 }],
      ['e2e', { id: 'e2e', preds: [], durationSec: 330 }],
      ['gate', { id: 'gate', preds: ['api', 'e2e'], durationSec: 10 }],
    ]);
    const sched = planner.evaluateDagSchedule(nodes, new Set(['api', 'e2e', 'gate']));
    assert.equal(sched.mergeBlockingWallSec, 340);
    assert.deepEqual(sched.criticalPathJobs, ['e2e', 'gate']);
    assert.equal(sched.jobs.api.slackSec, 150);
    assert.equal(sched.jobs.api.soloCeilingSec, 0);
    assert.equal(sched.jobs.e2e.slackSec, 0);
    assert.equal(sched.jobs.e2e.soloCeilingSec, 150, 'sigma is bounded by sibling 180s branch (330 - 180 = 150s)');
  });

  it('simulateDagDelta proves high-slack sharding yields 0s PR wall gain while increasing billed cost', () => {
    const wfModel = {
      file: '.github/workflows/ci.yml',
      platform: 'gha',
      billingModel: 'whole-minute-ceil',
      blockingJobIds: new Set(['api', 'e2e', 'gate']),
      jobs: new Map([
        ['api', { id: 'api', needsIds: [], durationSec: 180, matrixFanout: 1, rateUsdPerMin: 0.006 }],
        ['e2e', { id: 'e2e', needsIds: [], durationSec: 330, matrixFanout: 1, rateUsdPerMin: 0.006 }],
        ['gate', { id: 'gate', needsIds: ['api', 'e2e'], durationSec: 10, matrixFanout: 1, rateUsdPerMin: 0.002 }],
      ]),
    };
    const sim = planner.simulateDagDelta(
      wfModel,
      { kind: 'duration', jobId: 'api', newDurationSec: 68, shardDurationsSec: [68, 68, 68, 68] },
      { runsPerMonth: 200 },
    );
    assert.equal(sim.merge_blocking_wall_delta_sec, 0, '150s slack absorbs local api speedup');
    assert.equal(sim.billed_min_per_run_delta, 5, '4x 68s = 8m vs 3m baseline = +5m/run');
    assert.ok(sim.monthly_billed_usd_delta > 0);
  });

  it('planRepo rejects HIGH_SLACK_SHARDING_TRAP, recommends slack-shadow CONSOLIDATE, and picks k* <= bottleneck shift', () => {
    withTempDir((tmp) => {
      const trace = buildCausalFixture(tmp, { flakyE2e: false, includeShortRounded: true });
      const plan = planner.planRepo({ root: tmp, trace, requiredChecks: 'CI Gate', maxShards: 8 });
      assert.equal(plan.schema_version, 2);

      const trap = plan.rejected_candidates.find((c) => c.reason_code === 'HIGH_SLACK_SHARDING_TRAP');
      assert.ok(trap, `expected HIGH_SLACK_SHARDING_TRAP in ${JSON.stringify(plan.rejected_candidates)}`);
      assert.match(trap.target_job, /api-tests/);
      assert.equal(trap.causal_merge_blocking_wall_delta_sec, 0);
      assert.ok(trap.monthly_billed_usd_delta > 0);

      const cons = plan.interventions.find((i) => i.rule_tags?.includes('CONSOLIDATE'));
      assert.ok(cons, `expected CONSOLIDATE intervention in ${JSON.stringify(plan.interventions)}`);
      assert.equal(cons.expected_delta.merge_blocking_wall_sec, 0);
      assert.ok(cons.expected_delta.monthly_billed_min < 0);

      const shard = plan.interventions.find((i) => i.id.startsWith('INT-SHARD-'));
      assert.ok(shard, `expected INT-SHARD for e2e-playwright in ${JSON.stringify(plan.interventions)}`);
      assert.equal(shard.verdict, 'APPLY');
      assert.equal(shard.solo_ceiling_sec, 150);
      assert.ok(shard.optimal_shards >= 2 && shard.optimal_shards < 8, `expected k* < 8 bottleneck shift, got ${shard.optimal_shards}`);
    });
  });

  it('planRepo enforces [flaky] gate: emits INT-FLAKE SPRT and marks INT-SHARD as BLOCKED_BY_FLAKE', () => {
    withTempDir((tmp) => {
      const trace = buildCausalFixture(tmp, { flakyE2e: true, includeShortRounded: false });
      const plan = planner.planRepo({ root: tmp, trace, requiredChecks: 'CI Gate' });
      assert.ok(plan.repo_state.flags.includes('flaky'), `expected "flaky" flag in ${JSON.stringify(plan.repo_state.flags)}`);

      const flakeInt = plan.interventions.find((i) => i.id.startsWith('INT-FLAKE-'));
      const shardInt = plan.interventions.find((i) => i.id.startsWith('INT-SHARD-'));
      assert.ok(flakeInt, 'expected INT-FLAKE intervention');
      assert.ok(shardInt, 'expected INT-SHARD intervention');
      assert.equal(shardInt.verdict, 'BLOCKED_BY_FLAKE');
      assert.ok(shardInt.depends_on.includes(flakeInt.id));
    });
  });

  it('diagnoseRepo, formatPlanCompact, and formatPlanMd emit valid v2 diagnostic and markdown payloads', () => {
    withTempDir((tmp) => {
      const trace = buildCausalFixture(tmp, { flakyE2e: false, includeShortRounded: true });
      const diag = planner.diagnoseRepo({ root: tmp, trace, requiredChecks: 'CI Gate' });
      assert.equal(diag.schema_version, 2);
      assert.equal(diag.command, 'diagnose');
      assert.equal(diag.baseline_spine.merge_blocking_wall_sec, 340);

      const plan = planner.planRepo({ root: tmp, trace, requiredChecks: 'CI Gate' });
      const compact = planner.formatPlanCompact(plan).trim();
      assert.ok(!compact.includes('\n'));
      const parsedCompact = JSON.parse(compact);
      assert.ok(parsedCompact && typeof parsedCompact === 'object');

      const md = planner.formatPlanMd(plan);
      assert.match(md, /##/);
      assert.match(md, /HIGH_SLACK_SHARDING_TRAP|Rejected|Slack/i);
    });
  });

  it('loadReferenceSliceCatalog parses all 8 references/*.md files with exact 1-based H2 line bounds', () => {
    const catalog = slicesMod.loadReferenceSliceCatalog({ noCache: true });
    assert.equal(catalog.by_file.size, 8, 'expected all 8 references/*.md files indexed');
    assert.ok(catalog.total_slices >= 24);
    for (const [relFile, fileSlices] of catalog.by_file.entries()) {
      const abs = path.join(ROOT, 'skills', 'ci-craft', relFile);
      const totalLines = fs.readFileSync(abs, 'utf8').split('\n').length;
      let prevEnd = 0;
      for (const s of fileSlices) {
        assert.ok(s.start_line >= 1 && s.start_line > prevEnd, `${s.slice_id} invalid start_line ${s.start_line}`);
        assert.ok(s.end_line >= s.start_line && s.end_line <= totalLines, `${s.slice_id} end_line ${s.end_line} > ${totalLines}`);
        assert.ok(s.est_tokens >= 1);
        prevEnd = s.end_line;
      }
    }
  });

  it('parseMarkdownH2Slices ignores ## inside fenced code blocks and selectContextSlices respects tokenBudget & maxSlices', () => {
    const syntheticMd = [
      '# Title',
      '## First Section',
      '```bash',
      '## Not A Heading Inside Fence',
      '```',
      'Body line',
      '## Second Section',
      'More text',
      '',
    ].join('\n');
    const parsed = slicesMod.parseMarkdownH2Slices('references/demo.md', syntheticMd, 'DM');
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].heading, 'First Section');
    assert.equal(parsed[0].start_line, 2);
    assert.equal(parsed[0].end_line, 6);
    assert.equal(parsed[1].heading, 'Second Section');
    assert.equal(parsed[1].start_line, 7);

    const sel = slicesMod.selectContextSlices({
      ruleIds: ['GHA-TAINT-NEEDS-OUTPUT', 'GHA-UNPINNED-ACTION', 'GL-NO-NEEDS-DAG'],
      tags: ['SHARD', 'FLAKE'],
      tokenBudget: 550,
      maxSlices: 2,
    });
    assert.ok(sel.length >= 1 && sel.length <= 2);
    for (const s of sel) {
      assert.ok(s.start_line >= 1 && s.end_line >= s.start_line);
    }
  });
});

describe('v2.0.0 lib/orchestrator.mjs complexity gate & Bernstein-disjoint wave tests', async () => {
  const orch = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'lib', 'orchestrator.mjs')).href);

  it('triggers SINGLE_AGENT gate when touched_files <= 2 (topology T1 & synthetic 2-file plan)', () => {
    const t1Dir = path.join(__dirname, 'fixtures', 'topologies', 'T1');
    const t1Res = orch.orchestrateRepo({ root: t1Dir, maxWorkers: 4 });
    assert.equal(t1Res.schema_version, 2);
    assert.equal(t1Res.dispatch_mode, 'SINGLE_AGENT');
    assert.equal(t1Res.mode, 'single-agent');
    assert.ok(t1Res.schedule_metrics.touched_files <= 2);
    assert.ok(Array.isArray(t1Res.checklist) && t1Res.checklist.length >= 1);
    assert.equal(t1Res.verifier_gate.role, 'verifier_gate');
  });

  it('triggers SINGLE_AGENT gate when >= 3 files have serial dependency chain yielding < 1.5x wave speedup', () => {
    withTempDir((tmp) => {
      fs.writeFileSync(path.join(tmp, 'package.json'), '{"name":"serial-demo"}\n', 'utf8');
      const serialPlan = {
        interventions: [
          { id: 'S1', title: 'Step 1', owns_files: ['.github/actions/a/action.yml'], effort: 2.0 },
          { id: 'S2', title: 'Step 2', owns_files: ['.github/workflows/b.yml'], depends_on: ['S1'], effort: 2.0 },
          { id: 'S3', title: 'Step 3', owns_files: ['.github/workflows/c.yml'], depends_on: ['S2'], effort: 2.0 },
        ],
      };
      const res = orch.orchestrateRepo({ root: tmp, plan: serialPlan, minSpeedup: 1.5 });
      assert.equal(res.schedule_metrics.touched_files, 3);
      assert.equal(res.schedule_metrics.speedup_factor, 1);
      assert.equal(res.dispatch_mode, 'SINGLE_AGENT');
      assert.match(res.gate_reason, /<\s*1\.5x/);
    });
  });

  it('compiles T2..T5 multi-file topologies into PARALLEL_WAVE_SWARM with 0 WW collisions and 0 RW races', () => {
    const topoRoot = path.join(__dirname, 'fixtures', 'topologies');
    for (const id of ['T2', 'T3', 'T4', 'T5']) {
      const dir = path.join(topoRoot, id);
      const res = orch.orchestrateRepo({ root: dir, maxWorkers: 4 });
      assert.equal(res.dispatch_mode, 'PARALLEL_WAVE_SWARM', `${id} expected PARALLEL_WAVE_SWARM`);
      assert.equal(res.invariants_verified.write_disjoint_per_wave, true, `${id} write_disjoint_per_wave`);
      assert.equal(res.invariants_verified.read_write_race_free_per_wave, true, `${id} read_write_race_free_per_wave`);
      assert.equal(res.invariants_verified.wave_collisions, 0, `${id} wave_collisions`);
      assert.equal(res.invariants_verified.wave_rw_races, 0, `${id} wave_rw_races`);
      assert.ok(res.schedule_metrics.speedup_factor >= 1.5, `${id} speedup ${res.schedule_metrics.speedup_factor} < 1.5`);

      const workerWaves = res.waves.filter((w) => w.packets.some((p) => p.role === 'worker'));
      for (const w of workerWaves) {
        const pkts = w.packets.filter((p) => p.role === 'worker');
        assert.ok(pkts.length <= 4, `${id} wave ${w.wave} exceeded maxWorkers=4`);
        for (let i = 0; i < pkts.length; i += 1) {
          assert.ok(pkts[i].context_slices.length >= 1 && pkts[i].context_slices.length <= 2);
          const ownsA = new Set(pkts[i].owns_files);
          const roA = new Set(pkts[i].read_only_deps);
          for (let j = i + 1; j < pkts.length; j += 1) {
            const ownsB = new Set(pkts[j].owns_files);
            const roB = new Set(pkts[j].read_only_deps);
            assert.equal([...ownsA].some((f) => ownsB.has(f)), false, `${id} WW collision in wave ${w.wave}`);
            assert.equal(
              [...ownsA].some((f) => roB.has(f)) || [...ownsB].some((f) => roA.has(f)),
              false,
              `${id} RW hazard in wave ${w.wave}`,
            );
          }
        }
      }
    }
  });

  it('orders shared composite action writer wave strictly before caller workflow reader waves', () => {
    withTempDir((tmp) => {
      const files = {
        'package.json': '{"name":"wave-order"}\n',
        '.github/actions/setup/action.yml': 'name: S\nruns:\n  using: composite\n  steps:\n    - shell: bash\n      run: echo "${{ inputs.x }}"\n',
        '.github/workflows/w1.yml': 'name: W1\non: [pull_request]\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: ./.github/actions/setup\n',
        '.github/workflows/w2.yml': 'name: W2\non: [pull_request]\njobs:\n  b:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: ./.github/actions/setup\n',
        '.github/workflows/w3.yml': 'name: W3\non: [pull_request]\njobs:\n  c:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: ./.github/actions/setup\n',
      };
      for (const [rel, txt] of Object.entries(files)) {
        const abs = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, txt, 'utf8');
      }
      const res = orch.orchestrateRepo({ root: tmp, maxWorkers: 4 });
      assert.equal(res.dispatch_mode, 'PARALLEL_WAVE_SWARM');
      const actionPkt = res.packets.find((p) => p.owns_files.includes('.github/actions/setup/action.yml'));
      const wfPkts = res.packets.filter((p) => p.role === 'worker' && p.owns_files.some((f) => f.startsWith('.github/workflows/')));
      assert.ok(actionPkt && wfPkts.length === 3);
      for (const wp of wfPkts) {
        assert.ok(wp.read_only_deps.includes('.github/actions/setup/action.yml'));
        assert.ok(actionPkt.wave < wp.wave, `expected writer wave ${actionPkt.wave} < reader wave ${wp.wave}`);
      }
      assert.match(orch.formatOrchestrateMd(res), /Bernstein-Disjoint Execution Waves/);
      assert.equal(JSON.parse(orch.formatOrchestrateCompact(res)).command, 'orchestrate');
    });
  });
});

describe('v2.0.0 lib/verifier.mjs & ci-craft.mjs snapshot, 7-guard verify & unified CLI tests', async () => {
  const verifier = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'lib', 'verifier.mjs')).href);
  const unified = await import(pathToFileURL(path.join(SCRIPTS_DIR, 'ci-craft.mjs')).href);

  function makeDualSink(onChunk) {
    const fn = (chunk) => { onChunk(String(chunk)); };
    fn.write = fn;
    return fn;
  }

  async function runUnifiedInProcess(argv) {
    let stdout = '';
    let stderr = '';
    const status = await unified.runCiCraftCli(argv, {
      stdout: makeDualSink((s) => { stdout += s; }),
      stderr: makeDualSink((s) => { stderr += s; }),
    });
    return { status, stdout, stderr };
  }

  it('createSnapshot captures deterministic working-tree and pure-JS git HEAD snapshots', () => {
    withTempDir((tmp) => {
      const wf = path.join(tmp, '.github', 'workflows', 'ci.yml');
      fs.mkdirSync(path.dirname(wf), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'package.json'), '{"name":"snap-test"}\n', 'utf8');
      fs.writeFileSync(wf, 'name: CI\non: [push]\npermissions: { contents: read }\nconcurrency: { group: g, cancel-in-progress: true }\njobs:\n  t:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    steps: [{ run: echo ok }]\n', 'utf8');
      execFileSync('git', ['init', '-b', 'main'], { cwd: tmp, stdio: 'pipe', shell: false });
      execFileSync('git', ['config', 'user.email', 'snap@ci-craft.invalid'], { cwd: tmp, stdio: 'pipe', shell: false });
      execFileSync('git', ['config', 'user.name', 'Snap'], { cwd: tmp, stdio: 'pipe', shell: false });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe', shell: false });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmp, stdio: 'pipe', shell: false });

      const outFile = path.join(tmp, 'before.snapshot.json');
      const gitSnap = verifier.createSnapshot({ root: tmp, gitRef: 'HEAD', out: outFile });
      assert.equal(gitSnap.schema_version, 2);
      assert.equal(gitSnap.kind, 'ci-craft-snapshot');
      assert.equal(gitSnap.source, 'git:HEAD');
      assert.ok(fs.existsSync(outFile));
      assert.ok(gitSnap.file_hashes['.github/workflows/ci.yml']);

      const ver = verifier.verifyDiff({ before: outFile, after: tmp });
      assert.equal(ver.verdict, 'PASS');
      assert.equal(ver.exit_code, 0);
    });
  });

  it('enforces scope_guard: rejects edits outside owns_files or mutations to read_only_deps', () => {
    withTempDir((tmp) => {
      const beforeDir = path.join(tmp, 'before');
      const afterDir = path.join(tmp, 'after');
      for (const d of [beforeDir, afterDir]) {
        fs.mkdirSync(path.join(d, '.github', 'workflows'), { recursive: true });
        fs.writeFileSync(path.join(d, '.github', 'workflows', 'a.yml'), 'name: A\non: [push]\npermissions: { contents: read }\nconcurrency: { group: a, cancel-in-progress: true }\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    steps: [{ run: echo a }]\n', 'utf8');
        fs.writeFileSync(path.join(d, '.github', 'workflows', 'b.yml'), 'name: B\non: [push]\npermissions: { contents: read }\nconcurrency: { group: b, cancel-in-progress: true }\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    steps: [{ run: echo b }]\n', 'utf8');
      }
      fs.writeFileSync(path.join(afterDir, '.github', 'workflows', 'b.yml'), 'name: B2\non: [push]\npermissions: { contents: read }\nconcurrency: { group: b, cancel-in-progress: true }\njobs:\n  j:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    steps: [{ run: echo mutated }]\n', 'utf8');

      const res = verifier.verifyDiff({
        before: beforeDir,
        after: afterDir,
        ownsFiles: '.github/workflows/a.yml',
        readOnlyDeps: '.github/workflows/b.yml',
      });
      assert.equal(res.verdict, 'FAIL');
      assert.equal(res.exit_code, 2);
      assert.ok(res.failed_guards.includes('scope_guard'));
    });
  });

  for (const bdId of ['BD1', 'BD2', 'BD3', 'BD4', 'BD5', 'BD6', 'BD7', 'BD8']) {
    it(`catches adversarial bad diff ${bdId} with verdict FAIL and exit_code 2`, async () => {
      const dir = path.join(__dirname, 'fixtures', 'bad-diffs', bdId);
      const spec = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8'));
      const claimsPath = path.join(dir, 'claims.json');
      const reportPath = path.join(dir, 'report.md');
      const res = await verifier.verifyDiffAsync({
        before: path.join(dir, 'before'),
        after: path.join(dir, 'after'),
        requiredChecks: spec.required_checks ?? null,
        claims: spec.has_claims && fs.existsSync(claimsPath) ? claimsPath : null,
        report: spec.has_claims && fs.existsSync(reportPath) ? reportPath : null,
      });
      assert.equal(res.verdict, 'FAIL', `${bdId} (${spec.description}) was not rejected`);
      assert.equal(res.exit_code, 2);
      assert.ok(res.failed_guards.length >= 1, `${bdId}: expected >= 1 failed guard`);
      assert.ok(
        res.violated_invariants.includes(spec.invariant_id),
        `${bdId}: expected invariant "${spec.invariant_id}" in ${JSON.stringify(res.violated_invariants)}`,
      );
      if (bdId === 'BD8') {
        assert.ok(res.failed_guards.includes('claims_verified'));
      }
    });
  }

  for (const vdId of ['VD1', 'VD2', 'VD3']) {
    it(`passes valid diff ${vdId} (including 2-step check rename bridge & honest claims) with 0 false rejects`, async () => {
      const dir = path.join(__dirname, 'fixtures', 'bad-diffs', vdId);
      const spec = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8'));
      const claimsPath = path.join(dir, 'claims.json');
      const reportPath = path.join(dir, 'report.md');
      const res = await verifier.verifyDiffAsync({
        before: path.join(dir, 'before'),
        after: path.join(dir, 'after'),
        requiredChecks: spec.required_checks ?? null,
        claims: spec.has_claims && fs.existsSync(claimsPath) ? claimsPath : null,
        report: spec.has_claims && fs.existsSync(reportPath) ? reportPath : null,
      });
      assert.equal(res.verdict, 'PASS', `${vdId} false reject: ${JSON.stringify(res.violations)}`);
      assert.equal(res.exit_code, 0);
      assert.deepEqual(res.failed_guards, []);
    });
  }

  it('routes --version, --help, help <subcommand>, and rejects empty/unknown subcommands with exit 1', async () => {
    const ver = await runUnifiedInProcess(['--version']);
    assert.equal(ver.status, 0);
    assert.equal(ver.stdout.trim(), '2.0.0');

    const help = await runUnifiedInProcess(['--help']);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Primary v2 Closed-Loop Commands/);

    const subHelp = await runUnifiedInProcess(['help', 'verify']);
    assert.equal(subHelp.status, 0);
    assert.match(subHelp.stdout, /ci-craft\.mjs verify/);

    const empty = await runUnifiedInProcess([]);
    assert.equal(empty.status, 1);

    const unknown = await runUnifiedInProcess(['no-such-subcommand']);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /Unknown subcommand/);
  });

  it('routes plan, diagnose, orchestrate, snapshot, verify, audit, profile, tests & calc in-process via runCiCraftCli', async () => {
    const ctrlDir = path.join(__dirname, 'fixtures', 'torture', 'CTRL01');
    const traceFile = path.join(TRACES_DIR, 'r1-parallel-dag.json');
    const junitFile = path.join(REPORTS_DIR, 'sample-junit.xml');

    const rPlan = await runUnifiedInProcess(['plan', '--root', ctrlDir, '--format', 'compact']);
    assert.equal(rPlan.status, 0, rPlan.stderr);
    assert.ok(JSON.parse(rPlan.stdout));

    const rDiag = await runUnifiedInProcess(['diagnose', '--root', ctrlDir, '--format', 'json']);
    assert.equal(rDiag.status, 0, rDiag.stderr);
    assert.equal(JSON.parse(rDiag.stdout).command, 'diagnose');

    const rOrch = await runUnifiedInProcess(['orchestrate', '--root', path.join(__dirname, 'fixtures', 'topologies', 'T1'), '--format', 'compact']);
    assert.equal(rOrch.status, 0, rOrch.stderr);
    assert.equal(JSON.parse(rOrch.stdout).dispatch_mode, 'SINGLE_AGENT');

    await withTempDir(async (tmp) => {
      const snapOut = path.join(tmp, 'snap.json');
      const rSnap = await runUnifiedInProcess(['snapshot', '--root', ctrlDir, '--out', snapOut, '--format', 'compact']);
      assert.equal(rSnap.status, 0, rSnap.stderr);
      assert.equal(JSON.parse(rSnap.stdout).command, 'snapshot');

      const rVer = await runUnifiedInProcess(['verify', '--before', snapOut, '--after', ctrlDir, '--format', 'compact']);
      assert.equal(rVer.status, 0, rVer.stderr);
      assert.equal(JSON.parse(rVer.stdout).verdict, 'PASS');

      const sarifOut = path.join(tmp, 'out.sarif');
      const rAud = await runUnifiedInProcess(['audit', '--root', ctrlDir, '--sarif-file', sarifOut, '--format', 'compact']);
      assert.equal(rAud.status, 0, rAud.stderr);
      assert.equal(JSON.parse(fs.readFileSync(sarifOut, 'utf8')).version, '2.1.0');
    });

    const rProf = await runUnifiedInProcess(['profile', '--input', traceFile]);
    assert.equal(rProf.status, 0, rProf.stderr);
    assert.equal(JSON.parse(rProf.stdout).critical_path_sec.p50, 360);

    const rTests = await runUnifiedInProcess(['tests', '--input', junitFile]);
    assert.equal(rTests.status, 0, rTests.stderr);
    assert.ok(JSON.parse(rTests.stdout).summary.total_tests >= 8);

    const rCalc = await runUnifiedInProcess(['calc', 'cache', '--size-mb', '180', '--cold-sec', '30', '--extract-sec', '3', '--compress-sec', '4', '--relink-sec', '3']);
    assert.equal(rCalc.status, 0, rCalc.stderr);
    assert.equal(JSON.parse(rCalc.stdout).recommendation, 'CACHE');
  });
});
