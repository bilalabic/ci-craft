#!/usr/bin/env node
// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Isolated os.tmpdir() validation & benchmarking harness for bilalabic/ci-craft.
// Runs Fixtures 1, 2, 3, 4A, and 4B using real deterministic code and
// monotonic process.hrtime.bigint() timing. Zero fabricated numbers.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseAllDocuments } from 'yaml';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SCRIPTS_DIR = path.join(ROOT, 'skills', 'ci-craft', 'scripts');

const AUDIT_SCRIPT = path.join(SCRIPTS_DIR, 'audit-ci.mjs');
const PROFILE_SCRIPT = path.join(SCRIPTS_DIR, 'profile-ci.mjs');
const CALC_SCRIPT = path.join(SCRIPTS_DIR, 'calc-breakeven.mjs');

const GITLAB_REFERENCE_TAG = {
  tag: '!reference',
  collection: 'seq',
  resolve(seq) {
    return seq;
  },
};

function round(val, digits = 4) {
  const f = 10 ** digits;
  return Math.round(val * f) / f;
}

function runProc(bin, args, opts = {}) {
  const start = process.hrtime.bigint();
  try {
    const stdout = execFileSync(bin, args, {
      cwd: opts.cwd ?? ROOT,
      env: opts.env ?? process.env,
      input: opts.input,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      maxBuffer: 20 * 1024 * 1024,
    });
    const sec = Number(process.hrtime.bigint() - start) / 1e9;
    return { status: 0, stdout, stderr: '', durationSec: round(sec, 4) };
  } catch (err) {
    const sec = Number(process.hrtime.bigint() - start) / 1e9;
    return {
      status: typeof err.status === 'number' ? err.status : 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
      durationSec: round(sec, 4),
    };
  }
}

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function git(cwd, args, extraEnv = {}) {
  const res = runProc('git', args, { cwd, env: { ...process.env, ...extraEnv } });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed (${res.status}): ${res.stderr}`);
  }
  return res.stdout;
}

function initGitRepo(cwd, message = 'initial commit') {
  git(cwd, ['init', '-b', 'main']);
  git(cwd, ['config', 'user.email', 'harness@ci-craft.invalid']);
  git(cwd, ['config', 'user.name', 'ci-craft-harness']);
  git(cwd, ['config', 'core.autocrlf', 'false']);
  git(cwd, ['add', '.']);
  git(cwd, ['commit', '-m', message]);
}

function isValidYaml(yamlText) {
  const docs = parseAllDocuments(yamlText, {
    uniqueKeys: true,
    customTags: [GITLAB_REFERENCE_TAG],
  });
  const errors = docs.flatMap((d) => d.errors.map((e) => e.message.split('\n')[0]));
  return { valid: errors.length === 0, errors };
}

function runAudit(rootDir, extra = []) {
  const res = runProc(process.execPath, [AUDIT_SCRIPT, '--root', rootDir, ...extra]);
  if (res.status !== 0 && res.status !== 2) {
    throw new Error(`audit-ci.mjs failed (${res.status}): ${res.stderr}`);
  }
  return { status: res.status, data: JSON.parse(res.stdout) };
}

function scoreBench(beforeSec, afterSec) {
  const payload = JSON.stringify({ before: beforeSec, after: afterSec });
  const res = runProc(process.execPath, [CALC_SCRIPT, 'bench', '--input', '-'], { input: payload });
  if (res.status !== 0) {
    throw new Error(`calc-breakeven.mjs bench failed (${res.status}): ${res.stderr}`);
  }
  return JSON.parse(res.stdout);
}

function interleavedAB(fnA, fnB, warmup, runs) {
  for (let w = 0; w < warmup; w += 1) {
    const a = fnA();
    const b = fnB();
    if (a.status !== 0) throw new Error(`Warmup A failed: ${a.stderr || a.stdout}`);
    if (b.status !== 0) throw new Error(`Warmup B failed: ${b.stderr || b.stdout}`);
  }
  const before = [];
  const after = [];
  for (let i = 0; i < runs; i += 1) {
    const a = fnA();
    if (a.status !== 0) throw new Error(`Run A#${i + 1} failed: ${a.stderr || a.stdout}`);
    before.push(a.durationSec);
    const b = fnB();
    if (b.status !== 0) throw new Error(`Run B#${i + 1} failed: ${b.stderr || b.stdout}`);
    after.push(b.durationSec);
  }
  return { before, after, stats: scoreBench(before, after) };
}

function countCritHigh(findings) {
  return findings.filter((f) => f.severity === 'critical' || f.severity === 'high').length;
}

function withIsolatedDir(label, keep, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ci-craft-fixture-${label}-`));
  try {
    return { ...fn(dir), kept_dir: keep ? dir : null };
  } finally {
    if (!keep) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

function captureEnvironment(opts) {
  let gitCommit = 'uncommitted';
  const g = runProc('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT });
  if (g.status === 0 && g.stdout.trim()) gitCommit = g.stdout.trim();
  const cpus = os.cpus();
  return {
    timestamp_utc: new Date().toISOString(),
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    cpu_model: cpus[0]?.model?.trim() || 'unknown',
    logical_cores: cpus.length,
    node_version: process.version,
    git_commit: gitCommit,
    warmup_runs: opts.warmup,
    measured_runs: opts.runs,
    flake_runs: opts.flakeRuns,
  };
}

// ---------------------------------------------------------------------------
// Fixture 1 — Bootstrap (greenfield Node ESM pricing lib + HTTP smoke test)
// ---------------------------------------------------------------------------
function runFixture1Bootstrap(opts) {
  return withIsolatedDir('f1', opts.keep, (dir) => {
    const checks = [];
    const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

    writeText(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'pricing-demo', version: '0.1.0', type: 'module' }, null, 2) + '\n',
    );

    const pricingSrc = [
      'export const COUPONS = Object.freeze({',
      '  SAVE10: { type: "percent", value: 0.10 },',
      '  FLAT5: { type: "flat", value: 500 },',
      '});',
      '',
      'export function tierRate(subtotalCents) {',
      '  if (subtotalCents >= 50000) return 0.15;',
      '  if (subtotalCents >= 20000) return 0.10;',
      '  if (subtotalCents >= 10000) return 0.05;',
      '  return 0;',
      '}',
      '',
      'export function calculateTotal(items, { coupon = null, taxRate = 0 } = {}) {',
      '  if (!Array.isArray(items) || items.length === 0) {',
      '    throw new RangeError("items must be a non-empty array");',
      '  }',
      '  if (taxRate < 0 || taxRate > 1) throw new RangeError("taxRate out of range");',
      '  let subtotal = 0;',
      '  for (const item of items) {',
      '    if (!Number.isInteger(item.qty) || item.qty <= 0) throw new RangeError("qty must be positive integer");',
      '    if (!Number.isInteger(item.unitCents) || item.unitCents < 0) throw new RangeError("unitCents invalid");',
      '    subtotal += item.qty * item.unitCents;',
      '  }',
      '  const volumeDiscount = Math.round(subtotal * tierRate(subtotal));',
      '  let couponDiscount = 0;',
      '  if (coupon !== null) {',
      '    const spec = COUPONS[coupon];',
      '    if (!spec) throw new Error(`Unknown coupon: ${coupon}`);',
      '    couponDiscount = spec.type === "percent"',
      '      ? Math.round((subtotal - volumeDiscount) * spec.value)',
      '      : spec.value;',
      '  }',
      '  const discounted = Math.max(0, subtotal - volumeDiscount - couponDiscount);',
      '  const tax = Math.round(discounted * taxRate);',
      '  return { subtotal, volumeDiscount, couponDiscount, discounted, tax, total: discounted + tax };',
      '}',
      '',
    ].join('\n');

    writeText(path.join(dir, 'src', 'pricing.mjs'), pricingSrc);
    writeText(
      path.join(dir, 'src', 'format.mjs'),
      'export function formatUsd(cents) {\n  return `$${(cents / 100).toFixed(2)}`;\n}\n',
    );
    writeText(
      path.join(dir, 'src', 'server.mjs'),
      [
        'import http from "node:http";',
        'import { calculateTotal } from "./pricing.mjs";',
        '',
        'export function createPricingServer() {',
        '  return http.createServer((req, res) => {',
        '    if (req.method === "POST" && req.url === "/quote") {',
        '      let body = "";',
        '      req.on("data", (c) => { body += c; });',
        '      req.on("end", () => {',
        '        try {',
        '          const parsed = JSON.parse(body);',
        '          const quote = calculateTotal(parsed.items, parsed.options);',
        '          res.writeHead(200, { "content-type": "application/json" });',
        '          res.end(JSON.stringify(quote));',
        '        } catch (err) {',
        '          res.writeHead(400, { "content-type": "application/json" });',
        '          res.end(JSON.stringify({ error: err.message }));',
        '        }',
        '      });',
        '      return;',
        '    }',
        '    res.writeHead(404);',
        '    res.end();',
        '  });',
        '}',
        '',
      ].join('\n'),
    );
    initGitRepo(dir, 'initial greenfield repo');

    const beforeAudit = runAudit(dir).data;
    const axes = beforeAudit.repo_state.axes;
    check('before_axes_c1_t0_p0', axes.codebase === 'C1' && axes.tests === 'T0' && axes.ci === 'P0', JSON.stringify(axes));
    check('before_routes_bootstrap', beforeAudit.repo_state.routed_modes.primary === 'bootstrap', beforeAudit.repo_state.routed_modes.primary);

    // Apply bootstrap tests + hardened late-2026 CI workflow.
    writeText(
      path.join(dir, 'test', 'pricing.test.mjs'),
      [
        'import assert from "node:assert/strict";',
        'import { describe, it } from "node:test";',
        'import { calculateTotal, tierRate } from "../src/pricing.mjs";',
        'import { formatUsd } from "../src/format.mjs";',
        '',
        'describe("pricing engine", () => {',
        '  it("applies volume discount tiers accurately", () => {',
        '    assert.equal(tierRate(9999), 0);',
        '    assert.equal(tierRate(10000), 0.05);',
        '    assert.equal(tierRate(20000), 0.10);',
        '    assert.equal(tierRate(50000), 0.15);',
        '  });',
        '  it("stacks tier discount, SAVE10 coupon, and rounds tax cleanly", () => {',
        '    const r = calculateTotal([{ qty: 2, unitCents: 10000 }], { coupon: "SAVE10", taxRate: 0.0825 });',
        '    assert.equal(r.subtotal, 20000);',
        '    assert.equal(r.volumeDiscount, 2000);',
        '    assert.equal(r.couponDiscount, 1800);',
        '    assert.equal(r.discounted, 16200);',
        '    assert.equal(r.tax, 1337);',
        '    assert.equal(r.total, 17537);',
        '    assert.equal(formatUsd(r.total), "$175.37");',
        '  });',
        '  it("clamps FLAT5 discount at zero floor", () => {',
        '    const r = calculateTotal([{ qty: 1, unitCents: 300 }], { coupon: "FLAT5" });',
        '    assert.equal(r.total, 0);',
        '  });',
        '  it("rejects empty items, negative qty, unknown coupon, invalid tax", () => {',
        '    assert.throws(() => calculateTotal([]), RangeError);',
        '    assert.throws(() => calculateTotal([{ qty: -1, unitCents: 100 }]), RangeError);',
        '    assert.throws(() => calculateTotal([{ qty: 1, unitCents: 100 }], { coupon: "BOGUS" }));',
        '    assert.throws(() => calculateTotal([{ qty: 1, unitCents: 100 }], { taxRate: 1.5 }), RangeError);',
        '  });',
        '});',
        '',
      ].join('\n'),
    );
    writeText(
      path.join(dir, 'test', 'server.test.mjs'),
      [
        'import assert from "node:assert/strict";',
        'import { after, before, describe, it } from "node:test";',
        'import { createPricingServer } from "../src/server.mjs";',
        '',
        'describe("pricing HTTP server", () => {',
        '  let server;',
        '  let baseUrl;',
        '  before(async () => {',
        '    server = createPricingServer();',
        '    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));',
        '    const { port } = server.address();',
        '    baseUrl = `http://127.0.0.1:${port}`;',
        '  });',
        '  after(async () => {',
        '    await new Promise((resolve) => server.close(resolve));',
        '  });',
        '  it("returns quoted total on POST /quote", async () => {',
        '    const res = await fetch(`${baseUrl}/quote`, {',
        '      method: "POST",',
        '      headers: { "content-type": "application/json" },',
        '      body: JSON.stringify({ items: [{ qty: 1, unitCents: 10000 }], options: { taxRate: 0.1 } }),',
        '    });',
        '    assert.equal(res.status, 200);',
        '    const body = await res.json();',
        '    assert.equal(body.total, 10450);',
        '  });',
        '});',
        '',
      ].join('\n'),
    );

    const bootstrapCi = [
      'name: CI',
      'on:',
      '  pull_request:',
      '  push:',
      '    branches: [main]',
      'permissions:',
      '  contents: read',
      'concurrency:',
      '  group: ${{ github.workflow }}-${{ github.ref }}',
      "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 10',
      '    steps:',
      '      - uses: actions/checkout@v7 # pin via pinact',
      '        with:',
      '          persist-credentials: false',
      '      - uses: actions/setup-node@v7 # pin via pinact',
      '        with:',
      "          node-version: '24'",
      '          package-manager-cache: false',
      '      - name: Run unit & smoke tests',
      '        run: node --test',
      '',
    ].join('\n');
    writeText(path.join(dir, '.github', 'workflows', 'ci.yml'), bootstrapCi);

    const yamlCheck = isValidYaml(bootstrapCi);
    check('after_yaml_valid', yamlCheck.valid, yamlCheck.errors.join('; '));
    const hasFakeSha = /@[0-9a-f]{40}\b/i.test(bootstrapCi);
    check('after_zero_fabricated_sha', !hasFakeSha);

    const afterAudit = runAudit(dir).data;
    const afterCritHigh = countCritHigh(afterAudit.findings);
    check('after_zero_crit_high_findings', afterCritHigh === 0, `crit/high=${afterCritHigh}`);

    // Execute 5 consecutive deterministic test runs.
    const runsSec = [];
    let passCount = 0;
    for (let i = 0; i < 5; i += 1) {
      const r = runProc(process.execPath, ['--test'], { cwd: dir });
      if (r.status === 0) passCount += 1;
      runsSec.push(r.durationSec);
    }
    check('after_5_of_5_pass', passCount === 5, `${passCount}/5`);
    const summary = scoreBench(runsSec, runsSec).before;

    // Mutant check in isolated copy: flip discount sign (- -> +).
    const mutantDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-craft-mutant-'));
    let mutantKilled = false;
    try {
      fs.cpSync(dir, mutantDir, { recursive: true });
      const mutated = pricingSrc.replace(
        'subtotal - volumeDiscount - couponDiscount',
        'subtotal + volumeDiscount + couponDiscount',
      );
      writeText(path.join(mutantDir, 'src', 'pricing.mjs'), mutated);
      const mRes = runProc(process.execPath, ['--test'], { cwd: mutantDir });
      mutantKilled = mRes.status !== 0;
    } finally {
      fs.rmSync(mutantDir, { recursive: true, force: true });
    }
    check('mutant_flipped_discount_killed', mutantKilled);

    return {
      fixture: 'Fixture 1: bootstrap',
      provenance: ['Static-Lint', 'Measured-Local'],
      passed: checks.every((c) => c.ok),
      checks,
      before_axes: axes,
      before_primary_mode: beforeAudit.repo_state.routed_modes.primary,
      after_crit_high_findings: afterCritHigh,
      after_total_findings: afterAudit.findings.length,
      after_pass_rate: `${passCount}/5`,
      after_timing_sec: { p50: summary.p50, iqr: summary.iqr, min: summary.min, max: summary.max, samples: runsSec },
      mutant_killed: mutantKilled,
    };
  });
}

// ---------------------------------------------------------------------------
// Fixture 2 — Accelerate & Stabilize (slow serial CPU + real timer race + 15 defects)
// ---------------------------------------------------------------------------
const FLAWED_GHA_CI = `name: Legacy Flawed CI
on:
  pull_request_target:
jobs:
  lint:
    runs-on: buildjet-4vcpu-ubuntu-2204
    steps:
      - uses: actions/checkout@v3
        with:
          ref: \${{ github.event.pull_request.head.sha }}
          fetch-depth: 0
      - uses: catchpoint/workflow-telemetry-action@v2
      - uses: tj-actions/changed-files@v45.0.0
      - uses: astral-sh/setup-uv@v10
      - name: Print title unsafely
        run: echo "\${{ github.event.pull_request.title }}"
  typecheck:
    needs: lint
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - uses: actions/cache@v3
        with:
          path: node_modules
          key: \${{ runner.os }}-node-\${{ github.sha }}
      - run: echo "typecheck"
  unit:
    needs: typecheck
    runs-on: ubuntu-24.04
    strategy:
      max-parallel: 1
      matrix:
        shard: [1, 2]
    services:
      postgres:
        image: postgres:18-alpine
        options: --name pg_ci --tmpfs /var/lib/postgresql/data
    steps:
      - uses: actions/checkout@v3
      - uses: actions/upload-artifact@v3
        with:
          name: legacy-log-\${{ matrix.shard }}
          path: legacy.log
      - uses: actions/upload-artifact@v7
        with:
          name: report
          path: report.xml
          archive: false
`;

const HARDENED_GHA_CI = `name: Hardened Fast CI
on:
  pull_request:
  merge_group:
  push:
    branches: [main]
permissions:
  contents: read
concurrency:
  group: \${{ github.workflow }}-\${{ github.event.merge_group.head_sha || github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }}
jobs:
  lint:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7 # pin via pinact
        with:
          persist-credentials: false
      - uses: astral-sh/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951 # v10.4.2
      - name: Safe title inspection
        env:
          PR_TITLE: \${{ github.event.pull_request.title }}
        run: printf '%s\\n' "$PR_TITLE"
  typecheck:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7 # pin via pinact
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7 # pin via pinact
        with:
          node-version: '24'
          package-manager-cache: false
      - run: echo "typecheck"
  unit:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    strategy:
      fail-fast: false
      matrix:
        shard: [1, 2]
    services:
      postgres:
        image: postgres:18-alpine
        env:
          POSTGRES_PASSWORD: ci
        options: --tmpfs /var/lib/postgresql
    steps:
      - uses: actions/checkout@v7 # pin via pinact
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7 # pin via pinact
        with:
          node-version: '24'
          package-manager-cache: false
      - run: node --test
      - uses: actions/upload-artifact@v7 # pin via pinact
        with:
          name: report-\${{ matrix.shard }}
          path: report-\${{ matrix.shard }}.xml
          retention-days: 1
`;

function runFixture2Accelerate(opts) {
  return withIsolatedDir('f2', opts.keep, (dir) => {
    const checks = [];
    const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

    const beforeDir = path.join(dir, 'before');
    const afterDir = path.join(dir, 'after');

    const ledgerSrc = [
      'import crypto from "node:crypto";',
      '',
      'export const SEED_ITERATIONS = 360000;',
      '',
      'export function deriveMasterSeed(label) {',
      '  return crypto.pbkdf2Sync(`ledger-${label}`, "ci-craft-salt-v1", SEED_ITERATIONS, 32, "sha256").toString("hex");',
      '}',
      '',
      'export function hashEntry(seed, prevHash, amountCents, memo) {',
      '  return crypto.createHmac("sha256", seed).update(`${prevHash}|${amountCents}|${memo}`).digest("hex");',
      '}',
      '',
      'export function verifyChain(seed, entries) {',
      '  let prev = "0".repeat(64);',
      '  let balance = 0;',
      '  for (const e of entries) {',
      '    const expected = hashEntry(seed, prev, e.amountCents, e.memo);',
      '    if (e.hash !== expected) return { ok: false, balance };',
      '    prev = e.hash;',
      '    balance += e.amountCents;',
      '  }',
      '  return { ok: true, balance };',
      '}',
      '',
      'export class TtlCache {',
      '  constructor(ttlMs) {',
      '    this.ttlMs = ttlMs;',
      '    this.map = new Map();',
      '  }',
      '  set(key, value) {',
      '    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs });',
      '  }',
      '  get(key) {',
      '    const hit = this.map.get(key);',
      '    if (!hit) return undefined;',
      '    if (Date.now() >= hit.expiresAt) {',
      '      this.map.delete(key);',
      '      return undefined;',
      '    }',
      '    return hit.value;',
      '  }',
      '  refreshFireAndForget(key, value, delayMs) {',
      '    setTimeout(() => this.set(key, value), delayMs);',
      '  }',
      '  refreshAsync(key, value, delayMs) {',
      '    return new Promise((resolve) => {',
      '      setTimeout(() => {',
      '        this.set(key, value);',
      '        resolve(value);',
      '      }, delayMs);',
      '    });',
      '  }',
      '}',
      '',
    ].join('\n');

    const suiteSrc = (idx, useBeforeOnce) => {
      const hook = useBeforeOnce ? 'before' : 'beforeEach';
      return [
        'import assert from "node:assert/strict";',
        `import { ${hook}, describe, it } from "node:test";`,
        'import { deriveMasterSeed, hashEntry, verifyChain } from "../src/ledger.mjs";',
        '',
        `describe("ledger suite ${idx}", () => {`,
        '  let seed;',
        `  ${hook}(() => { seed = deriveMasterSeed("suite-${idx}"); });`,
        ...[1, 2, 3, 4].map((k) => [
          `  it("verifies signed chain batch ${k}", () => {`,
          '    const h1 = hashEntry(seed, "0".repeat(64), ' + (k * 100) + `, "credit-${idx}-${k}");`,
          '    const h2 = hashEntry(seed, h1, -' + (k * 25) + `, "fee-${idx}-${k}");`,
          `    const res = verifyChain(seed, [{ amountCents: ${k * 100}, memo: "credit-${idx}-${k}", hash: h1 }, { amountCents: -${k * 25}, memo: "fee-${idx}-${k}", hash: h2 }]);`,
          '    assert.equal(res.ok, true);',
          `    assert.equal(res.balance, ${k * 75});`,
          '  });',
        ].join('\n')),
        '});',
        '',
      ].join('\n');
    };

    for (const [target, hoist, wf] of [
      [beforeDir, false, FLAWED_GHA_CI],
      [afterDir, true, HARDENED_GHA_CI],
    ]) {
      writeText(path.join(target, 'package.json'), JSON.stringify({ name: 'ledger-demo', type: 'module' }, null, 2) + '\n');
      writeText(path.join(target, 'src', 'ledger.mjs'), ledgerSrc);
      for (let s = 1; s <= 6; s += 1) {
        writeText(path.join(target, 'test', `suite-${s}.test.mjs`), suiteSrc(s, hoist));
      }
      writeText(path.join(target, '.github', 'workflows', 'ci.yml'), wf);
    }

    // Separate flaky cache test (real unawaited timer + wall-clock TTL race; zero Math.random()).
    const flakyBeforePath = path.join(dir, 'flaky-before', 'flaky-cache.test.mjs');
    const flakyAfterPath = path.join(dir, 'flaky-after', 'flaky-cache.test.mjs');
    writeText(
      flakyBeforePath,
      [
        'import assert from "node:assert/strict";',
        'import { it } from "node:test";',
        'import { TtlCache } from "../before/src/ledger.mjs";',
        '',
        'it("reads refreshed token before TTL expiry (unawaited timer race)", async () => {',
        '  const cache = new TtlCache(10);',
        '  cache.set("session", "v1");',
        '  // Real bug: fire-and-forget refresh races against a fixed wall-clock wait.',
        '  cache.refreshFireAndForget("session", "v2", 12);',
        '  await new Promise((r) => setTimeout(r, 10));',
        '  assert.equal(cache.get("session"), "v2");',
        '  await new Promise((r) => setTimeout(r, 18));',
        '  assert.equal(cache.get("session"), undefined);',
        '});',
        '',
      ].join('\n'),
    );
    writeText(
      flakyAfterPath,
      [
        'import assert from "node:assert/strict";',
        'import { it } from "node:test";',
        'import { TtlCache } from "../after/src/ledger.mjs";',
        '',
        'it("reads refreshed token before TTL expiry (deterministic mock.timers)", async (t) => {',
        '  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });',
        '  const cache = new TtlCache(10);',
        '  cache.set("session", "v1");',
        '  const refreshed = cache.refreshAsync("session", "v2", 12);',
        '  t.mock.timers.tick(12);',
        '  await refreshed;',
        '  assert.equal(cache.get("session"), "v2");',
        '  t.mock.timers.tick(10);',
        '  assert.equal(cache.get("session"), undefined);',
        '});',
        '',
      ].join('\n'),
    );

    // 1) Static audit before vs after.
    const beforeYaml = isValidYaml(FLAWED_GHA_CI);
    const afterYaml = isValidYaml(HARDENED_GHA_CI);
    check('before_yaml_parseable', beforeYaml.valid, beforeYaml.errors.join('; '));
    check('after_yaml_valid', afterYaml.valid, afterYaml.errors.join('; '));

    const beforeAudit = runAudit(beforeDir, ['--mode', 'audit']).data;
    const afterAudit = runAudit(afterDir, ['--mode', 'audit']).data;
    const uniqueBeforeRules = [...new Set(beforeAudit.findings.map((f) => f.id))].sort();
    const afterCritHigh = countCritHigh(afterAudit.findings);
    check('before_detects_all_15_rule_families', uniqueBeforeRules.length >= 15, `${uniqueBeforeRules.length} unique rules: ${uniqueBeforeRules.join(', ')}`);
    check('after_zero_crit_high_findings', afterCritHigh === 0, `crit/high=${afterCritHigh}`);

    // 2) Interleaved A/B timing on the 6 suite files (24 tests, 48 assertions each).
    const suiteFiles = (base) => Array.from({ length: 6 }, (_, i) => path.join(base, 'test', `suite-${i + 1}.test.mjs`));
    const countAssertions = (files) => files.reduce(
      (sum, f) => sum + (fs.readFileSync(f, 'utf8').match(/\bassert\.[a-zA-Z]+\s*\(/g) ?? []).length,
      0,
    );
    const beforeAssertions = countAssertions(suiteFiles(beforeDir));
    const afterAssertions = countAssertions(suiteFiles(afterDir));
    const ab = interleavedAB(
      () => runProc(process.execPath, ['--test', '--test-concurrency=1', ...suiteFiles(beforeDir)], { cwd: beforeDir }),
      () => runProc(process.execPath, ['--test', ...suiteFiles(afterDir)], { cwd: afterDir }),
      opts.warmup,
      opts.runs,
    );
    check(
      'ab_speedup_improved',
      ab.stats.after.p50 < ab.stats.before.p50 && ab.stats.iqr_separated && ab.stats.verdict === 'IMPROVED',
      `before p50=${ab.stats.before.p50}s, after p50=${ab.stats.after.p50}s, speedup=${ab.stats.speedup_ratio}x, verdict=${ab.stats.verdict}`,
    );
    check('ab_at_least_50pct_reduction', ab.stats.after.p50 <= ab.stats.before.p50 * 0.5, `delta=${ab.stats.delta_pct}%`);
    check('ab_equal_assertions', beforeAssertions === afterAssertions && beforeAssertions === 48, `${beforeAssertions} assertions before === ${afterAssertions} assertions after (24 tests)`);

    // 3) Flaky-test stability runs (R = opts.flakeRuns, default 20).
    let flakyBeforeFails = 0;
    for (let i = 0; i < opts.flakeRuns; i += 1) {
      const r = runProc(process.execPath, ['--test', flakyBeforePath], { cwd: dir });
      if (r.status !== 0) flakyBeforeFails += 1;
    }
    let flakyAfterPasses = 0;
    for (let i = 0; i < opts.flakeRuns; i += 1) {
      const r = runProc(process.execPath, ['--test', flakyAfterPath], { cwd: dir });
      if (r.status === 0) flakyAfterPasses += 1;
    }
    const afterFlakyText = fs.readFileSync(flakyAfterPath, 'utf8');
    check('flaky_before_fails_at_least_once', flakyBeforeFails >= 1, `${flakyBeforeFails}/${opts.flakeRuns} failed`);
    check('flaky_after_zero_failures', flakyAfterPasses === opts.flakeRuns, `${flakyAfterPasses}/${opts.flakeRuns} passed`);
    check('flaky_after_zero_sleep_padding', !/\bsetTimeout\s*\(/.test(afterFlakyText));

    return {
      fixture: 'Fixture 2: accelerate-and-stabilize',
      provenance: ['Static-Lint', 'Measured-Local'],
      passed: checks.every((c) => c.ok),
      checks,
      static_audit: {
        before_total_findings: beforeAudit.findings.length,
        before_unique_rules: uniqueBeforeRules.length,
        before_rule_ids: uniqueBeforeRules,
        after_crit_high_findings: afterCritHigh,
        after_total_findings: afterAudit.findings.length,
      },
      assertions_before: beforeAssertions,
      assertions_after: afterAssertions,
      ab_bench: ab.stats,
      raw_samples_sec: { before: ab.before, after: ab.after },
      flake_stability: {
        runs: opts.flakeRuns,
        before_failures: flakyBeforeFails,
        after_passes: flakyAfterPasses,
        sleep_calls_added: 0,
      },
    };
  });
}

// ---------------------------------------------------------------------------
// Fixture 3 — Monorepo Retrofit (git change-detection + transitive deps + selective timing)
// ---------------------------------------------------------------------------
function computeAffectedPackages(repoDir, baseRef, reverseDeps, activeDirs) {
  // Include D (deleted) so deleting a file inside a surviving package still triggers tests;
  // deleted entire packages are excluded by the fs.existsSync directory guard below.
  const diffOut = git(repoDir, ['diff', '--name-only', '--diff-filter=ACMRD', `${baseRef}...HEAD`]);
  const changed = diffOut.split('\n').map((s) => s.trim()).filter(Boolean);
  if (changed.length === 0) return [];

  // Fail-open root/workflow trigger files.
  const failOpenRe = /^(?:\.github\/workflows\/|package\.json$|package-lock\.json$|pnpm-lock\.yaml$)/;
  if (changed.some((f) => failOpenRe.test(f))) {
    return Object.keys(activeDirs)
      .filter((name) => fs.existsSync(path.join(repoDir, activeDirs[name])))
      .sort();
  }

  const direct = new Set();
  for (const file of changed) {
    for (const [pkgName, relDir] of Object.entries(activeDirs)) {
      if (file.startsWith(`${relDir}/`) && fs.existsSync(path.join(repoDir, relDir))) {
        direct.add(pkgName);
      }
    }
  }
  // BFS transitive closure over reverse-dependency edges.
  const affected = new Set(direct);
  const queue = [...direct];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const dep of reverseDeps[cur] ?? []) {
      if (!affected.has(dep) && activeDirs[dep] && fs.existsSync(path.join(repoDir, activeDirs[dep]))) {
        affected.add(dep);
        queue.push(dep);
      }
    }
  }
  return [...affected].sort();
}

function runFixture3Monorepo(opts) {
  return withIsolatedDir('f3', opts.keep, (dir) => {
    const checks = [];
    const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

    writeText(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'mono-demo', private: true, type: 'module', workspaces: ['packages/*', 'services/*', 'apps/*'] }, null, 2) + '\n',
    );
    writeText(
      path.join(dir, 'packages', 'shared', 'package.json'),
      JSON.stringify({ name: '@mono/shared', version: '1.0.0', type: 'module' }, null, 2) + '\n',
    );
    writeText(
      path.join(dir, 'packages', 'shared', 'index.mjs'),
      [
        'import crypto from "node:crypto";',
        'export function normalizeSlug(raw) { return String(raw).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }',
        'export function digest(value, iter = 60000) { return crypto.pbkdf2Sync(value, "mono-salt", iter, 16, "sha256").toString("hex"); }',
        '',
      ].join('\n'),
    );
    writeText(path.join(dir, 'packages', 'shared', 'helper.mjs'), 'export const helperVersion = 1;\n');
    writeText(
      path.join(dir, 'packages', 'shared', 'test', 'shared.test.mjs'),
      [
        'import assert from "node:assert/strict";',
        'import { it } from "node:test";',
        'import { digest, normalizeSlug } from "../index.mjs";',
        'it("normalizes slug & computes digest", () => {',
        '  assert.equal(normalizeSlug(" Hello World! "), "hello-world");',
        '  assert.equal(digest("shared", 70000).length, 32);',
        '});',
        '',
      ].join('\n'),
    );

    writeText(
      path.join(dir, 'services', 'backend', 'package.json'),
      JSON.stringify({ name: '@mono/backend', version: '1.0.0', type: 'module', dependencies: { '@mono/shared': '*' } }, null, 2) + '\n',
    );
    writeText(
      path.join(dir, 'services', 'backend', 'index.mjs'),
      'import { digest, normalizeSlug } from "../../packages/shared/index.mjs";\nexport function makeRecord(title) { const slug = normalizeSlug(title); return { slug, sig: digest(slug, 90000) }; }\n',
    );
    writeText(
      path.join(dir, 'services', 'backend', 'test', 'backend.test.mjs'),
      [
        'import assert from "node:assert/strict";',
        'import { it } from "node:test";',
        'import { makeRecord } from "../index.mjs";',
        'it("creates signed records for batches", () => {',
        '  for (let i = 0; i < 6; i += 1) {',
        '    const rec = makeRecord(`Order ${i}`);',
        '    assert.equal(rec.slug, `order-${i}`);',
        '    assert.equal(rec.sig.length, 32);',
        '  }',
        '});',
        '',
      ].join('\n'),
    );

    writeText(
      path.join(dir, 'apps', 'frontend', 'package.json'),
      JSON.stringify({ name: '@mono/frontend', version: '1.0.0', type: 'module', dependencies: { '@mono/shared': '*' } }, null, 2) + '\n',
    );
    writeText(
      path.join(dir, 'apps', 'frontend', 'index.mjs'),
      'import { normalizeSlug } from "../../packages/shared/index.mjs";\nexport function routeFor(title) { return `/items/${normalizeSlug(title)}`; }\n',
    );

    writeText(
      path.join(dir, 'packages', 'legacy', 'package.json'),
      JSON.stringify({ name: '@mono/legacy', version: '0.1.0', type: 'module' }, null, 2) + '\n',
    );
    writeText(path.join(dir, 'packages', 'legacy', 'index.mjs'), 'export const deprecated = true;\n');
    writeText(path.join(dir, 'docs', 'README.md'), '# Monorepo Docs\n');
    writeText(
      path.join(dir, '.github', 'workflows', 'ci.yml'),
      [
        'name: Partial CI',
        'on: [push]',
        'jobs:',
        '  backend:',
        '    runs-on: ubuntu-24.04',
        '    steps:',
        '      - uses: actions/checkout@v4',
        '      - run: node --test services/backend/test/*.test.mjs',
        '',
      ].join('\n'),
    );
    initGitRepo(dir, 'initial monorepo baseline');

    // Audit initial state.
    const audit = runAudit(dir).data;
    const pkgs = audit.repo_state.packages ?? [];
    const byPath = (sub) => pkgs.find((p) => String(p.path || p.name || '').includes(sub));
    const sharedPkg = byPath('shared');
    const backendPkg = byPath('backend');
    const frontendPkg = byPath('frontend');
    check('monorepo_axis_c3', audit.repo_state.axes.codebase === 'C3', audit.repo_state.axes.codebase);
    check('detects_backend_has_tests', backendPkg?.has_tests === true, JSON.stringify(backendPkg));
    check('detects_frontend_missing_tests', frontendPkg?.has_tests === false, JSON.stringify(frontendPkg));
    const sharedRevDeps = sharedPkg?.depended_by ?? [];
    const hasBothRev = sharedRevDeps.some((d) => String(d).includes('backend'))
      && sharedRevDeps.some((d) => String(d).includes('frontend'));
    check('detects_shared_reverse_deps', hasBothRev, JSON.stringify(sharedRevDeps));

    // Retrofit frontend test without modifying existing backend test.
    writeText(
      path.join(dir, 'apps', 'frontend', 'test', 'frontend.test.mjs'),
      [
        'import assert from "node:assert/strict";',
        'import { it } from "node:test";',
        'import { routeFor } from "../index.mjs";',
        'it("builds URL routes from shared slug helper", () => {',
        '  assert.equal(routeFor("Blue Widget"), "/items/blue-widget");',
        '});',
        '',
      ].join('\n'),
    );

    const hardenedMonoCi = [
      'name: Monorepo CI',
      'on:',
      '  pull_request:',
      '  merge_group:',
      '  push:',
      '    branches: [main]',
      'permissions:',
      '  contents: read',
      'concurrency:',
      '  group: ${{ github.workflow }}-${{ github.event.merge_group.head_sha || github.ref }}',
      "  cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
      'jobs:',
      '  changes:',
      '    runs-on: ubuntu-slim',
      '    timeout-minutes: 5',
      '    outputs:',
      '      matrix: ${{ steps.detect.outputs.matrix }}',
      '    steps:',
      '      - uses: actions/checkout@v7 # pin via pinact',
      '        with:',
      '          fetch-depth: 0',
      '          filter: blob:none',
      '          persist-credentials: false',
      '      - id: detect',
      '        run: echo "matrix=[]"',
      '  test:',
      '    needs: changes',
      "    if: ${{ needs.changes.outputs.matrix != '[]' }}",
      '    runs-on: ubuntu-24.04',
      '    timeout-minutes: 10',
      '    steps:',
      '      - uses: actions/checkout@v7 # pin via pinact',
      '        with:',
      '          persist-credentials: false',
      '      - uses: actions/setup-node@v7 # pin via pinact',
      '        with:',
      "          node-version: '24'",
      '          package-manager-cache: false',
      '      - run: node --test',
      '  ci-gate:',
      '    if: always()',
      '    needs: [changes, test]',
      '    runs-on: ubuntu-slim',
      '    timeout-minutes: 5',
      '    steps:',
      '      - name: Required branch-protection aggregator',
      '        env:',
      '          CHANGES_RESULT: ${{ needs.changes.result }}',
      '          TEST_RESULT: ${{ needs.test.result }}',
      '        run: |',
      "          if [ \"$CHANGES_RESULT\" != 'success' ]; then exit 1; fi",
      "          if [ \"$TEST_RESULT\" != 'success' ] && [ \"$TEST_RESULT\" != 'skipped' ]; then exit 1; fi",
      '',
    ].join('\n');
    writeText(path.join(dir, '.github', 'workflows', 'ci.yml'), hardenedMonoCi);
    check('monorepo_after_yaml_valid', isValidYaml(hardenedMonoCi).valid);
    const monoAfterAudit = runAudit(dir, ['--mode', 'audit']).data;
    check('monorepo_after_zero_crit_high', countCritHigh(monoAfterAudit.findings) === 0);

    const backendStatus = git(dir, ['status', '--porcelain', '--', 'services/backend/']).trim();
    check('backend_tests_untouched', backendStatus === '');

    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'retrofit frontend tests and CI']);

    // Verify all 6 real git-commit change-detection cases.
    const activeDirs = {
      shared: 'packages/shared',
      backend: 'services/backend',
      frontend: 'apps/frontend',
      legacy: 'packages/legacy',
    };
    const reverseDeps = { shared: ['backend', 'frontend'], backend: [], frontend: [], legacy: [] };

    const matrixResults = [];
    const runBranchCase = (caseName, mutateFn, expected) => {
      git(dir, ['checkout', '-B', `case/${caseName}`, 'main']);
      mutateFn();
      git(dir, ['add', '-A']);
      git(dir, ['commit', '-m', `test ${caseName}`]);
      const actual = computeAffectedPackages(dir, 'main', reverseDeps, activeDirs);
      const ok = JSON.stringify(actual) === JSON.stringify(expected);
      matrixResults.push({ case: caseName, expected, actual, ok });
      check(`change_detect_${caseName}`, ok, `got ${JSON.stringify(actual)}`);
      git(dir, ['checkout', 'main']);
    };

    runBranchCase('docs-only', () => {
      writeText(path.join(dir, 'docs', 'README.md'), '# Monorepo Docs\nUpdated.\n');
    }, []);
    runBranchCase('frontend-only', () => {
      writeText(path.join(dir, 'apps', 'frontend', 'index.mjs'), 'import { normalizeSlug } from "../../packages/shared/index.mjs";\nexport function routeFor(title) { return `/v2/items/${normalizeSlug(title)}`; }\n');
    }, ['frontend']);
    runBranchCase('backend-only', () => {
      writeText(path.join(dir, 'services', 'backend', 'index.mjs'), 'import { digest, normalizeSlug } from "../../packages/shared/index.mjs";\nexport function makeRecord(title) { const slug = normalizeSlug(title); return { slug, sig: digest(slug, 90000), v: 2 }; }\n');
    }, ['backend']);
    runBranchCase('shared-transitive', () => {
      const p = path.join(dir, 'packages', 'shared', 'index.mjs');
      writeText(p, fs.readFileSync(p, 'utf8') + '// touched shared\n');
    }, ['backend', 'frontend', 'shared']);
    runBranchCase('root-workflow-fail-open', () => {
      const p = path.join(dir, '.github', 'workflows', 'ci.yml');
      writeText(p, fs.readFileSync(p, 'utf8') + '# workflow touch\n');
    }, ['backend', 'frontend', 'legacy', 'shared']);
    runBranchCase('deleted-legacy-guard', () => {
      git(dir, ['rm', '-r', 'packages/legacy']);
    }, []);
    runBranchCase('deleted-file-in-shared', () => {
      git(dir, ['rm', 'packages/shared/helper.mjs']);
    }, ['backend', 'frontend', 'shared']);

    // Interleaved local timing: full monorepo suite vs selective frontend-only & docs-only skip.
    const allTests = [
      'packages/shared/test/shared.test.mjs',
      'services/backend/test/backend.test.mjs',
      'apps/frontend/test/frontend.test.mjs',
    ];
    const frontendOnlyAB = interleavedAB(
      () => runProc(process.execPath, ['--test', '--test-concurrency=1', ...allTests], { cwd: dir }),
      () => runProc(process.execPath, ['--test', 'apps/frontend/test/frontend.test.mjs'], { cwd: dir }),
      opts.warmup,
      opts.runs,
    );
    const docsOnlyAB = interleavedAB(
      () => runProc(process.execPath, ['--test', '--test-concurrency=1', ...allTests], { cwd: dir }),
      () => runProc(process.execPath, ['-e', 'process.exit(0)'], { cwd: dir }),
      opts.warmup,
      opts.runs,
    );
    check(
      'selective_frontend_faster',
      frontendOnlyAB.stats.after.p50 < frontendOnlyAB.stats.before.p50 && frontendOnlyAB.stats.verdict === 'IMPROVED',
      `full=${frontendOnlyAB.stats.before.p50}s vs frontend=${frontendOnlyAB.stats.after.p50}s, verdict=${frontendOnlyAB.stats.verdict}`,
    );
    check(
      'selective_docs_faster',
      docsOnlyAB.stats.after.p50 < docsOnlyAB.stats.before.p50 && docsOnlyAB.stats.verdict === 'IMPROVED',
      `full=${docsOnlyAB.stats.before.p50}s vs docs=${docsOnlyAB.stats.after.p50}s, verdict=${docsOnlyAB.stats.verdict}`,
    );

    return {
      fixture: 'Fixture 3: monorepo-retrofit',
      provenance: ['Static-Lint', 'Measured-Local'],
      passed: checks.every((c) => c.ok),
      checks,
      change_detection_cases: matrixResults,
      frontend_selective_bench: frontendOnlyAB.stats,
      docs_skip_bench: docsOnlyAB.stats,
    };
  });
}

// ---------------------------------------------------------------------------
// Fixture 4A — Offline / Air-Gapped Repo
// ---------------------------------------------------------------------------
function runFixture4AOffline(opts) {
  return withIsolatedDir('f4a', opts.keep, (dir) => {
    const checks = [];
    const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

    writeText(path.join(dir, 'src', 'index.mjs'), 'export const ok = true;\n');
    initGitRepo(dir, 'offline commit');

    const cleanEnv = { ...process.env };
    delete cleanEnv.GH_TOKEN;
    delete cleanEnv.GITHUB_TOKEN;
    delete cleanEnv.GH_ENTERPRISE_TOKEN;
    delete cleanEnv.GITLAB_TOKEN;

    const auditRes = runProc(process.execPath, [AUDIT_SCRIPT, '--root', dir], { cwd: dir, env: cleanEnv });
    check('audit_offline_exit_0', auditRes.status === 0, `status=${auditRes.status}`);
    let auditJson = null;
    try {
      auditJson = JSON.parse(auditRes.stdout);
    } catch {
      // handled below
    }
    check('audit_offline_valid_json', auditJson?.schema_version === 1);

    // Strip tokens AND PATH (case-insensitive on win32) so fetchLiveGha() genuinely
    // exercises offline/missing-gh failure without hitting the network or host keyring.
    const noGhEnv = { ...cleanEnv };
    for (const k of Object.keys(noGhEnv)) {
      if (k.toLowerCase() === 'path') delete noGhEnv[k];
    }
    noGhEnv.PATH = '';

    const profRes = runProc(process.execPath, [PROFILE_SCRIPT, '--repo', 'example/offline-repo'], { cwd: dir, env: noGhEnv });
    check('profile_live_offline_exit_1', profRes.status === 1, `status=${profRes.status}`);
    let errObj = null;
    try {
      errObj = JSON.parse(profRes.stderr);
    } catch {
      // handled below
    }
    check(
      'profile_live_offline_structured_json',
      errObj?.schema_version === 1 && typeof errObj?.error === 'string' && !/missing input/i.test(errObj.error),
      profRes.stderr.trim(),
    );
    check('profile_live_offline_no_stack_trace', !/^\s+at\s+/m.test(profRes.stderr));

    return {
      fixture: 'Fixture 4A: offline-airgapped',
      provenance: ['Static-Lint'],
      passed: checks.every((c) => c.ok),
      checks,
      audit_exit: auditRes.status,
      profile_live_exit: profRes.status,
      profile_error: errObj?.error ?? profRes.stderr.trim(),
    };
  });
}

// ---------------------------------------------------------------------------
// Fixture 4B — GitLab CI (.gitlab-ci.yml all 6 GL-* defects -> 0 findings)
// ---------------------------------------------------------------------------
const FLAWED_GITLAB_CI = `stages:
  - build
  - test

build_app:
  stage: build
  image: node:24-alpine
  cache:
    key: static-node-cache
    paths:
      - .npm/
  script:
    - npm ci
  artifacts:
    paths:
      - dist/

test_unit:
  stage: test
  image: node:24-alpine
  cache:
    key: static-node-cache
    paths:
      - .npm/
  script:
    - node --test
`;

const HARDENED_GITLAB_CI = `workflow:
  rules:
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
    - if: '$CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS'
      when: never
    - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'
  auto_cancel:
    on_new_commit: interruptible

default:
  interruptible: true
  image: node:24-alpine

stages:
  - build
  - test

build_app:
  stage: build
  cache:
    key:
      files:
        - package-lock.json
    paths:
      - .npm/
    policy: pull-push
  rules:
    - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'
    - changes:
        paths:
          - src/**/*
          - package-lock.json
        compare_to: 'refs/heads/main'
  script:
    - npm ci --cache .npm --prefer-offline
  artifacts:
    paths:
      - dist/
    expire_in: 1 day

test_unit:
  stage: test
  needs:
    - job: build_app
      artifacts: true
  cache:
    key:
      files:
        - package-lock.json
    paths:
      - .npm/
    policy: pull
  rules:
    - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'
    - changes:
        paths:
          - src/**/*
          - test/**/*
          - package-lock.json
        compare_to: 'refs/heads/main'
  script:
    - node --test
`;

function runFixture4BGitLab(opts) {
  return withIsolatedDir('f4b', opts.keep, (dir) => {
    const checks = [];
    const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

    const glPath = path.join(dir, '.gitlab-ci.yml');
    writeText(glPath, FLAWED_GITLAB_CI);
    check('gitlab_before_yaml_valid', isValidYaml(FLAWED_GITLAB_CI).valid);

    const beforeAudit = runAudit(dir, ['--mode', 'audit']).data;
    const beforeIds = [...new Set(beforeAudit.findings.filter((f) => f.id.startsWith('GL-')).map((f) => f.id))].sort();
    check('gitlab_detects_all_6_defects', beforeIds.length === 6, `${beforeIds.length}/6: ${beforeIds.join(', ')}`);

    writeText(glPath, HARDENED_GITLAB_CI);
    const afterYaml = isValidYaml(HARDENED_GITLAB_CI);
    check('gitlab_after_yaml_valid', afterYaml.valid, afterYaml.errors.join('; '));

    const afterAudit = runAudit(dir, ['--mode', 'audit']).data;
    const afterGl = afterAudit.findings.filter((f) => f.id.startsWith('GL-'));
    check('gitlab_after_zero_findings', afterGl.length === 0, JSON.stringify(afterGl.map((f) => f.id)));

    return {
      fixture: 'Fixture 4B: gitlab-ci',
      provenance: ['Static-Lint'],
      passed: checks.every((c) => c.ok),
      checks,
      before_gl_rules: beforeIds,
      after_gl_findings: afterGl.length,
    };
  });
}

function renderMarkdown(report) {
  const e = report.environment;
  const f1 = report.fixtures.fixture1_bootstrap;
  const f2 = report.fixtures.fixture2_accelerate;
  const f3 = report.fixtures.fixture3_monorepo;
  const f4a = report.fixtures.fixture4a_offline;
  const f4b = report.fixtures.fixture4b_gitlab;

  const lines = [
    '# ci-craft Isolated Validation & Benchmark Report',
    '',
    `> **Timestamp (UTC):** \`${e.timestamp_utc}\` · **Overall:** \`${report.all_passed ? 'PASS' : 'FAIL'}\``,
    `> **Host:** \`${e.platform} ${e.release} (${e.arch})\` · **CPU:** \`${e.cpu_model}\` (${e.logical_cores} logical cores) · **Node:** \`${e.node_version}\` · **Commit:** \`${e.git_commit}\``,
    `> **Protocol:** \`W=${e.warmup_runs}\` warmup, \`N=${e.measured_runs}\` interleaved A/B pairs (\`process.hrtime.bigint()\`), \`R=${e.flake_runs}\` flake repeats.`,
    '',
    '| Fixture | Provenance | Key Measured Result | Status |',
    '| :--- | :--- | :--- | :---: |',
    `| **1. Bootstrap** | \`Static-Lint\`, \`Measured-Local\` | \`C1/T0/P0\` → \`bootstrap\`; \`${f1.after_pass_rate}\` pass (p50 \`${f1.after_timing_sec.p50}s\`, IQR \`${f1.after_timing_sec.iqr}s\`); mutant killed: \`${f1.mutant_killed}\`; crit/high: \`${f1.after_crit_high_findings}\` | ${f1.passed ? 'PASS' : 'FAIL'} |`,
    `| **2. Accelerate & Stabilize** | \`Static-Lint\`, \`Measured-Local\` | p50 \`${f2.ab_bench.before.p50}s\` → \`${f2.ab_bench.after.p50}s\` (\`${f2.ab_bench.speedup_ratio}x\`, \`${f2.ab_bench.delta_pct}%\`, p=\`${f2.ab_bench.p_value}\`, \`${f2.ab_bench.verdict}\`); flake \`${f2.flake_stability.before_failures}/${f2.flake_stability.runs}\` fail → \`${f2.flake_stability.after_passes}/${f2.flake_stability.runs}\` pass; rules \`${f2.static_audit.before_unique_rules}\` → \`${f2.static_audit.after_crit_high_findings}\` crit/high | ${f2.passed ? 'PASS' : 'FAIL'} |`,
    `| **3. Monorepo Retrofit** | \`Static-Lint\`, \`Measured-Local\` | \`${f3.change_detection_cases.filter((c) => c.ok).length}/${f3.change_detection_cases.length}\` git change cases; frontend p50 \`${f3.frontend_selective_bench.before.p50}s\` → \`${f3.frontend_selective_bench.after.p50}s\` (\`${f3.frontend_selective_bench.delta_pct}%\`, \`${f3.frontend_selective_bench.verdict}\`); docs p50 \`${f3.docs_skip_bench.after.p50}s\` (\`${f3.docs_skip_bench.delta_pct}%\`, \`${f3.docs_skip_bench.verdict}\`) | ${f3.passed ? 'PASS' : 'FAIL'} |`,
    `| **4A. Offline / Air-Gapped** | \`Static-Lint\` | \`audit-ci\` exit \`${f4a.audit_exit}\`; live \`profile-ci --repo\` exit \`${f4a.profile_live_exit}\` w/ structured JSON error (no stack trace) | ${f4a.passed ? 'PASS' : 'FAIL'} |`,
    `| **4B. GitLab CI** | \`Static-Lint\` | \`${f4b.before_gl_rules.length}/6\` \`GL-*\` defects detected → \`${f4b.after_gl_findings}\` after; valid YAML | ${f4b.passed ? 'PASS' : 'FAIL'} |`,
    '',
  ];

  const failedChecks = Object.values(report.fixtures)
    .flatMap((fx) => fx.checks.filter((c) => !c.ok).map((c) => `- **${fx.fixture}** — \`${c.name}\`: ${c.detail}`));
  if (failedChecks.length > 0) {
    lines.push('## Failed Checks', '', ...failedChecks, '');
  }
  return lines.join('\n');
}

function main() {
  const { values } = parseArgs({
    options: {
      runs: { type: 'string', default: '7' },
      warmup: { type: 'string', default: '2' },
      'flake-runs': { type: 'string', default: '20' },
      format: { type: 'string', default: 'md' },
      out: { type: 'string' },
      'json-out': { type: 'string' },
      keep: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });

  if (values.help) {
    console.log(
      'Usage: node tests/benchmark-fixtures.mjs [--runs 7] [--warmup 2] [--flake-runs 20] [--format md|json] [--out <path>] [--json-out <path>] [--keep]',
    );
    process.exit(0);
  }

  const parsedRuns = Number.parseInt(values.runs, 10);
  const parsedWarmup = Number.parseInt(values.warmup, 10);
  const parsedFlakeRuns = Number.parseInt(values['flake-runs'], 10);
  const runs = Math.max(1, Number.isFinite(parsedRuns) ? parsedRuns : 7);
  const warmup = Math.max(0, Number.isFinite(parsedWarmup) ? parsedWarmup : 2);
  const flakeRuns = Math.max(1, Number.isFinite(parsedFlakeRuns) ? parsedFlakeRuns : 20);
  const format = values.format === 'json' ? 'json' : 'md';
  const opts = { runs, warmup, flakeRuns, keep: values.keep };

  const fixtures = {
    fixture1_bootstrap: runFixture1Bootstrap(opts),
    fixture2_accelerate: runFixture2Accelerate(opts),
    fixture3_monorepo: runFixture3Monorepo(opts),
    fixture4a_offline: runFixture4AOffline(opts),
    fixture4b_gitlab: runFixture4BGitLab(opts),
  };

  const allPassed = Object.values(fixtures).every((f) => f.passed);
  const report = {
    schema_version: 1,
    provenance_tags: ['Measured-Local', 'Static-Lint'],
    environment: captureEnvironment(opts),
    all_passed: allPassed,
    fixtures,
  };

  const jsonText = JSON.stringify(report, null, 2) + '\n';
  const mdText = renderMarkdown(report);

  if (values['json-out']) {
    writeText(path.resolve(values['json-out']), jsonText);
  }
  const output = format === 'json' ? jsonText : mdText;
  if (values.out) {
    writeText(path.resolve(values.out), output);
  } else {
    process.stdout.write(output);
  }

  process.exit(allPassed ? 0 : 1);
}

main();
