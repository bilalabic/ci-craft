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

const AUDIT_SCRIPT = path.join(SCRIPTS_DIR, 'audit-ci.mjs');
const PROFILE_SCRIPT = path.join(SCRIPTS_DIR, 'profile-ci.mjs');
const CALC_SCRIPT = path.join(SCRIPTS_DIR, 'calc-breakeven.mjs');
const STATS_MODULE = path.join(SCRIPTS_DIR, 'lib', 'stats.mjs');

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
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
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
    assert.equal(tiedPartial.method, 'normal-tie-corrected');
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

    const noisy = JSON.parse(runCli(CALC_SCRIPT, [
      'bench',
      '--before', '10.0,10.2,9.8,10.1,9.9,10.3,9.7',
      '--after', '9.9,10.1,9.8,10.0,9.8,10.2,9.6',
    ]).stdout);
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
