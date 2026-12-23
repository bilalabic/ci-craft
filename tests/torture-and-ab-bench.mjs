#!/usr/bin/env node
// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Independent, falsifiable v1.2.0-vs-v2.0.0 Proof & Kill-Criteria Harness (`npm run bench:v2`).
// Evaluates Axis 1 (36 torture + 6 controls + YAML AST parity), Axis 2 (6-CLI vs 1-CLI ACI & losslessness),
// Axis 3 (T1..T5 naive vs Bernstein wave collisions & single-agent gate + BD1..BD8 & VD1..VD3 verify accuracy),
// Axis 4 (S1..S5 P50/P95 scale latency, SHA-256 determinism & FZ01..FZ16 x 5 fuzz runs), and KC-1..KC-4.

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const V2_SKILL_DIR = path.join(ROOT, 'skills', 'ci-craft');
const V2_SCRIPTS_DIR = path.join(V2_SKILL_DIR, 'scripts');

const CHECKOUT_SHA = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';
const SETUP_NODE_SHA = 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0';

const USAGE = [
  'Usage: node tests/torture-and-ab-bench.mjs [options]',
  '  --axis <1|2|3|4|all>   Benchmark axis to execute (default: all)',
  '  --runs <N>             Timed iterations per benchmark workload (default: 10)',
  '  --warmup <W>           Warmup iterations before timing (default: 2)',
  '  --json <path>          Write structured JSON report to <path>',
  '  --format <text|json>   Stdout report format (default: text)',
  '  --fail-on-kc           Exit with code 1 if any Kill Criterion KC-1..KC-4 fails',
  '  -h, --help             Print this usage message',
].join('\n');

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/');
}

function round2(n) {
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function percentileR7(values, p) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const clamped = Math.min(100, Math.max(0, p)) / 100;
  const h = (sorted.length - 1) * clamped;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

function summarizeMs(samples) {
  if (!samples.length) {
    return { n: 0, p50: null, p95: null, min: null, max: null, iqr: null, mad: null };
  }
  const sorted = samples.slice().sort((a, b) => a - b);
  const p50 = percentileR7(sorted, 50);
  const p25 = percentileR7(sorted, 25);
  const p75 = percentileR7(sorted, 75);
  const p95 = percentileR7(sorted, 95);
  const absDevs = sorted.map((x) => Math.abs(x - p50)).sort((a, b) => a - b);
  const mad = percentileR7(absDevs, 50);
  return {
    n: sorted.length,
    p50: round2(p50),
    p95: round2(p95),
    min: round2(sorted[0]),
    max: round2(sorted[sorted.length - 1]),
    iqr: round2(p75 - p25),
    mad: round2(mad),
  };
}

function sha256Hex(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

function normalizeJsonWithoutElapsed(rawText) {
  try {
    const parsed = JSON.parse(rawText);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const clone = { ...parsed };
      delete clone.elapsed_ms;
      return JSON.stringify(clone);
    }
  } catch {
    // Fall back to raw text hash.
  }
  return rawText;
}

function writeLfFile(absPath, content) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  if (Buffer.isBuffer(content)) {
    fs.writeFileSync(absPath, content);
    return;
  }
  const text = typeof content === 'string'
    ? content
    : JSON.stringify(content, null, 2);
  const lf = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  fs.writeFileSync(absPath, lf.endsWith('\n') ? lf : `${lf}\n`, 'utf8');
}

function walkDirFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (ent.isSymbolicLink()) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkDirFiles(full, out);
    else if (ent.isFile()) out.push(full);
  }
  return out;
}

function walkDirSymlinks(dir, { skipDirs = new Set(), out = [] } = {}) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) out.push(full);
    else if (ent.isDirectory() && !skipDirs.has(ent.name)) walkDirSymlinks(full, { skipDirs, out });
  }
  return out;
}

function runNodeCli(scriptPath, args = [], opts = {}) {
  const start = process.hrtime.bigint();
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: opts.cwd ?? ROOT,
    input: opts.input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: false,
    timeout: opts.timeout ?? 30_000,
    maxBuffer: 32 * 1024 * 1024,
  });
  const wallMs = Number(process.hrtime.bigint() - start) / 1e6;
  const crashed = Boolean(res.signal) || Boolean(res.error);
  const status = typeof res.status === 'number' ? res.status : (crashed ? -1 : 1);
  return {
    status,
    signal: res.signal ?? null,
    error: res.error ? String(res.error.message || res.error) : null,
    crashed,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    wallMs,
  };
}

function tryParseJson(str) {
  if (typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function initTempGitRepo(repoDir) {
  const gitOpts = { cwd: repoDir, encoding: 'utf8', shell: false, stdio: ['ignore', 'pipe', 'pipe'] };
  execFileSync('git', ['init', '-b', 'main'], gitOpts);
  execFileSync('git', ['config', 'user.email', 'bench@ci-craft.invalid'], gitOpts);
  execFileSync('git', ['config', 'user.name', 'ci-craft-bench'], gitOpts);
  execFileSync('git', ['config', 'core.autocrlf', 'false'], gitOpts);
  execFileSync('git', ['add', '.'], gitOpts);
  execFileSync('git', ['commit', '-m', 'fixture baseline'], gitOpts);
}

// ============================================================================
// HONEST RUNTIME EXTRACTION OF IMMUTABLE GIT TAG v1.2.0 INTO os.tmpdir()
// ============================================================================
function extractTarBuffer(tarBuf, destRoot) {
  let offset = 0;
  let extracted = 0;
  let paxPath = null;
  while (offset + 512 <= tarBuf.length) {
    const hdr = tarBuf.subarray(offset, offset + 512);
    offset += 512;
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (hdr[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) continue;

    const rawName = hdr.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const rawPrefix = hdr.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const sizeOct = hdr.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = sizeOct ? Number.parseInt(sizeOct, 8) : 0;
    const typeFlag = String.fromCharCode(hdr[156] || 48);
    const body = tarBuf.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;

    if (typeFlag === 'x' || typeFlag === 'g') {
      const paxTxt = body.toString('utf8');
      const m = paxTxt.match(/\d+ path=([^\n]+)\n/);
      if (m && typeFlag === 'x') paxPath = m[1];
      continue;
    }

    const entryPath = paxPath || (rawPrefix ? `${rawPrefix}/${rawName}` : rawName);
    paxPath = null;
    if (!entryPath || typeFlag === '5') continue;
    if (typeFlag === '0' || typeFlag === '\0') {
      const safeRel = path.normalize(entryPath);
      if (safeRel.startsWith('..') || path.isAbsolute(safeRel)) continue;
      const outAbs = path.join(destRoot, safeRel);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, body);
      extracted += 1;
    }
  }
  return extracted;
}

function extractImmutableV1Baseline(tmpRoot) {
  const v1Root = path.join(tmpRoot, 'v1.2.0');
  fs.mkdirSync(v1Root, { recursive: true });
  let extractedCount = 0;
  try {
    const tarBuf = execFileSync('git', ['archive', '--format=tar', 'v1.2.0', 'skills/ci-craft/'], {
      cwd: ROOT,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 25 * 1024 * 1024,
    });
    extractedCount = extractTarBuffer(tarBuf, v1Root);
  } catch {
    extractedCount = 0;
  }

  if (extractedCount === 0) {
    const listing = execFileSync('git', ['ls-tree', '-r', '--name-only', 'v1.2.0', 'skills/ci-craft/'], {
      cwd: ROOT,
      encoding: 'utf8',
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const relFiles = listing.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    for (const rel of relFiles) {
      const blob = execFileSync('git', ['show', `v1.2.0:${rel}`], {
        cwd: ROOT,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 20 * 1024 * 1024,
      });
      const dest = path.join(v1Root, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, blob);
      extractedCount += 1;
    }
  }

  const v1ScriptsDir = path.join(v1Root, 'skills', 'ci-craft', 'scripts');
  const commitSha = execFileSync('git', ['rev-parse', 'v1.2.0^{commit}'], {
    cwd: ROOT,
    encoding: 'utf8',
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

  return {
    tag: 'v1.2.0',
    commit: commitSha,
    extractedFiles: extractedCount,
    skillDir: path.join(v1Root, 'skills', 'ci-craft'),
    scripts: {
      audit: path.join(v1ScriptsDir, 'audit-ci.mjs'),
      profile: path.join(v1ScriptsDir, 'profile-ci.mjs'),
      analyze: path.join(v1ScriptsDir, 'analyze-tests.mjs'),
      calc: path.join(v1ScriptsDir, 'calc-breakeven.mjs'),
    },
  };
}

function resolveV2Scripts() {
  const unifiedPath = path.join(V2_SCRIPTS_DIR, 'ci-craft.mjs');
  return {
    unifiedAvailable: fs.existsSync(unifiedPath),
    unified: unifiedPath,
    audit: path.join(V2_SCRIPTS_DIR, 'audit-ci.mjs'),
    profile: path.join(V2_SCRIPTS_DIR, 'profile-ci.mjs'),
    analyze: path.join(V2_SCRIPTS_DIR, 'analyze-tests.mjs'),
    calc: path.join(V2_SCRIPTS_DIR, 'calc-breakeven.mjs'),
    yamlLite: path.join(V2_SCRIPTS_DIR, 'lib', 'yaml-lite.mjs'),
  };
}

// ============================================================================
// AXIS 1: 36 TORTURE CASES + 6 BENIGN CONTROLS + YAML AST DIFFERENTIAL PARITY
// ============================================================================
function canonicalizeJsValue(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'string') return val;
  if (Array.isArray(val)) return val.map(canonicalizeJsValue);
  if (typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      out[k] = canonicalizeJsValue(val[k]);
    }
    return out;
  }
  return String(val);
}

async function runYamlAstParityOracle(v2Scripts) {
  if (!fs.existsSync(v2Scripts.yamlLite)) {
    return { available: false, files_checked: 0, divergences: 0, details: [] };
  }
  const yamlLite = await import(pathToFileURL(v2Scripts.yamlLite).href);
  const yamlPkg = await import('yaml').catch(() => null);
  const gitlabRefTag = {
    tag: '!reference',
    collection: 'seq',
    resolve(seq) {
      return seq;
    },
  };

  const ymlFiles = walkDirFiles(FIXTURES_DIR).filter((f) => /\.(?:yml|yaml)$/i.test(f));
  let divergences = 0;
  const details = [];

  for (const abs of ymlFiles) {
    const raw = fs.readFileSync(abs, 'utf8');
    const liteDoc = yamlLite.parseYaml(raw);
    if (liteDoc.errors && liteDoc.errors.length > 0) {
      divergences += 1;
      details.push({ file: toPosix(path.relative(ROOT, abs)), reason: `yaml-lite error: ${liteDoc.errors[0].message}` });
      continue;
    }
    if (yamlPkg) {
      const refDocs = yamlPkg.parseAllDocuments(raw, {
        merge: true,
        uniqueKeys: true,
        customTags: [gitlabRefTag],
      });
      const refErr = refDocs.flatMap((d) => d.errors || []);
      if (refErr.length > 0) {
        divergences += 1;
        details.push({ file: toPosix(path.relative(ROOT, abs)), reason: `yaml pkg error: ${refErr[0].message}` });
        continue;
      }
      const liteJs = canonicalizeJsValue(yamlLite.toJS(liteDoc.root, liteDoc));
      const refJs = canonicalizeJsValue(refDocs[0]?.toJS() ?? null);
      if (JSON.stringify(liteJs) !== JSON.stringify(refJs)) {
        divergences += 1;
        details.push({
          file: toPosix(path.relative(ROOT, abs)),
          reason: 'AST toJS mismatch vs yaml@2',
        });
      }
    }
  }

  // Direct adversarial AST checks: FZ04 duplicate keys & FZ07 UTF-8/UTF-16LE BOMs.
  const dupYaml = 'name: Dup\non: pull_request\npermissions:\n  contents: read\npermissions: write-all\n';
  const dupDoc = yamlLite.parseYaml(dupYaml);
  const dupJs = yamlLite.toJS(dupDoc.root, dupDoc);
  const dupTracked = Array.isArray(dupDoc.duplicateKeyWarnings) && dupDoc.duplicateKeyWarnings.length > 0;
  const dupLastWins = dupJs && dupJs.permissions === 'write-all';
  if (!dupTracked || !dupLastWins) {
    divergences += 1;
    details.push({ file: '<synthetic:FZ04>', reason: `dupTracked=${dupTracked}, dupLastWins=${dupLastWins}` });
  }

  const bomSample = 'name: BomCheck\non: pull_request_target\n';
  const utf8BomBuf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(bomSample, 'utf8')]);
  const utf16LeBuf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(bomSample, 'utf16le')]);
  const docUtf8 = yamlLite.parseYaml(utf8BomBuf);
  const docUtf16 = yamlLite.parseYaml(utf16LeBuf);
  const js8 = yamlLite.toJS(docUtf8.root, docUtf8);
  const js16 = yamlLite.toJS(docUtf16.root, docUtf16);
  if (js8?.on !== 'pull_request_target' || js16?.on !== 'pull_request_target') {
    divergences += 1;
    details.push({ file: '<synthetic:FZ07>', reason: 'BOM buffer decoding failed to preserve top-level keys' });
  }

  return {
    available: true,
    oracle_package_loaded: Boolean(yamlPkg),
    files_checked: ymlFiles.length,
    fz04_duplicate_key_tracked: dupTracked && dupLastWins,
    fz07_bom_decoded: js8?.on === 'pull_request_target' && js16?.on === 'pull_request_target',
    divergences,
    details,
  };
}

function matchesExpectedFinding(finding, expectSpec) {
  const ruleId = String(finding?.id ?? finding?.rule ?? '').toUpperCase();
  if (!ruleId) return { matched: false, lineExact: false };

  const fFile = toPosix(finding?.file ?? '');
  if (expectSpec.file) {
    const target = toPosix(expectSpec.file);
    if (fFile !== target && !fFile.endsWith(`/${target}`)) {
      return { matched: false, lineExact: false };
    }
  } else if (Array.isArray(expectSpec.any_file) && expectSpec.any_file.length > 0) {
    const okFile = expectSpec.any_file.some((cand) => {
      const t = toPosix(cand);
      return fFile === t || fFile.endsWith(`/${t}`);
    });
    if (!okFile) return { matched: false, lineExact: false };
  }

  const idMatch = Array.isArray(expectSpec.any_rule_ids)
    && expectSpec.any_rule_ids.some((id) => ruleId === String(id).toUpperCase());
  const familyMatch = Array.isArray(expectSpec.any_rule_family)
    && expectSpec.any_rule_family.some((fam) => ruleId.includes(String(fam).toUpperCase()));

  if (!idMatch && !familyMatch) return { matched: false, lineExact: false };

  let lineExact = true;
  if (typeof expectSpec.line === 'number') {
    const tol = typeof expectSpec.line_tolerance === 'number' ? expectSpec.line_tolerance : 3;
    lineExact = typeof finding?.line === 'number' && Math.abs(finding.line - expectSpec.line) <= tol;
  }
  return { matched: true, lineExact };
}

function evaluateTortureCorpusOnAuditScript(auditScriptPath) {
  const tortureRoot = path.join(FIXTURES_DIR, 'torture');
  const caseIds = fs.readdirSync(tortureRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b));

  const categories = {
    A: { total: 0, caught: 0 },
    B: { total: 0, caught: 0 },
    C: { total: 0, caught: 0 },
    D: { total: 0, caught: 0 },
    E: { total: 0, caught: 0 },
  };
  let totalAdversarial = 0;
  let caughtAdversarial = 0;
  let coreTotal = 0;
  let coreCaught = 0;
  let totalControls = 0;
  let controlFps = 0;
  let lineChecked = 0;
  let lineMatched = 0;
  const perCase = [];

  for (const id of caseIds) {
    const caseDir = path.join(tortureRoot, id);
    const spec = JSON.parse(fs.readFileSync(path.join(caseDir, 'expected.json'), 'utf8'));
    const res = runNodeCli(auditScriptPath, ['--root', caseDir, '--mode', 'audit', '--format', 'json']);
    const parsed = tryParseJson(res.stdout);
    const findings = Array.isArray(parsed?.findings) ? parsed.findings : [];

    if (spec.must_detect) {
      totalAdversarial += 1;
      const isSupplemental = id === 'D07' || id === 'E13';
      if (!isSupplemental) coreTotal += 1;
      if (categories[spec.category]) categories[spec.category].total += 1;

      const hits = findings
        .map((f) => ({ finding: f, check: matchesExpectedFinding(f, spec.expect) }))
        .filter((x) => x.check.matched);

      const detected = hits.length >= (spec.expect.min_findings ?? 1);
      if (detected) {
        caughtAdversarial += 1;
        if (!isSupplemental) coreCaught += 1;
        if (categories[spec.category]) categories[spec.category].caught += 1;
        if (typeof spec.expect.line === 'number') {
          lineChecked += 1;
          if (hits.some((h) => h.check.lineExact)) lineMatched += 1;
        }
      }
      perCase.push({
        id,
        category: spec.category,
        must_detect: true,
        detected,
        findings_count: findings.length,
        matched_rules: hits.map((h) => `${h.finding.id ?? h.finding.rule}@L${h.finding.line}`),
        all_rules: findings.map((f) => `${f.id ?? f.rule}@L${f.line}`),
        wall_ms: round2(res.wallMs),
      });
    } else {
      totalControls += 1;
      const maxAllowed = spec.expect?.max_findings ?? 0;
      const fp = findings.length > maxAllowed;
      if (fp) controlFps += 1;
      perCase.push({
        id,
        category: 'CTRL',
        must_detect: false,
        fp,
        findings_count: findings.length,
        all_rules: findings.map((f) => `${f.id ?? f.rule}@L${f.line}`),
        wall_ms: round2(res.wallMs),
      });
    }
  }

  const categorySummary = {};
  for (const [cat, obj] of Object.entries(categories)) {
    categorySummary[cat] = {
      caught: obj.caught,
      total: obj.total,
      recall_pct: obj.total > 0 ? round2((obj.caught / obj.total) * 100) : 0,
    };
  }

  return {
    total_adversarial: totalAdversarial,
    caught_adversarial: caughtAdversarial,
    missed_adversarial: totalAdversarial - caughtAdversarial,
    recall_pct: totalAdversarial > 0 ? round2((caughtAdversarial / totalAdversarial) * 100) : 0,
    core_34_caught: coreCaught,
    core_34_total: coreTotal,
    core_34_recall_pct: coreTotal > 0 ? round2((coreCaught / coreTotal) * 100) : 0,
    total_controls: totalControls,
    control_fps: controlFps,
    control_fp_pct: totalControls > 0 ? round2((controlFps / totalControls) * 100) : 0,
    line_accuracy_pct: lineChecked > 0 ? round2((lineMatched / lineChecked) * 100) : 100,
    categories: categorySummary,
    cases: perCase,
  };
}

async function runAxis1(v1, v2) {
  const v1Res = evaluateTortureCorpusOnAuditScript(v1.scripts.audit);
  const v2Res = evaluateTortureCorpusOnAuditScript(v2.audit);
  const astParity = await runYamlAstParityOracle(v2);

  const v1Map = new Map(v1Res.cases.map((c) => [c.id, c]));
  const newlyCaught = [];
  const regressions = [];
  const stillMissed = [];
  const v2ControlFps = [];

  for (const c2 of v2Res.cases) {
    const c1 = v1Map.get(c2.id);
    if (c2.must_detect) {
      if (!c1?.detected && c2.detected) newlyCaught.push(c2.id);
      else if (c1?.detected && !c2.detected) regressions.push(c2.id);
      else if (!c2.detected) stillMissed.push(c2.id);
    } else if (c2.fp) {
      v2ControlFps.push({ id: c2.id, rules: c2.all_rules });
    }
  }

  return {
    v1: v1Res,
    v2: v2Res,
    ast_parity: astParity,
    comparison: {
      recall_delta_pp: round2(v2Res.recall_pct - v1Res.recall_pct),
      newly_caught: newlyCaught,
      regressions,
      still_missed_in_v2: stillMissed,
      v2_control_fps: v2ControlFps,
    },
  };
}

// ============================================================================
// AXIS 2: 6-CLI v1.2.0 VS 1-CLI v2.0.0 `plan --format compact` & LOSSLESSNESS
// ============================================================================
function materializeAxis2Monorepo(tmpRoot) {
  const dir = path.join(tmpRoot, 'axis2-full-signal');
  writeLfFile(path.join(dir, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n  - "services/*"\n  - "apps/*"\n');
  writeLfFile(path.join(dir, 'package.json'), { name: 'aci-monorepo', private: true, version: '1.0.0' });
  writeLfFile(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\n');

  const pkgs = [
    { rel: 'packages/core', name: '@aci/core', hasTest: true },
    { rel: 'services/api', name: '@aci/api', hasTest: true, dep: '@aci/core' },
    { rel: 'apps/storefront', name: '@aci/storefront', hasTest: false, dep: '@aci/core' },
  ];
  for (const p of pkgs) {
    writeLfFile(path.join(dir, p.rel, 'package.json'), {
      name: p.name,
      version: '1.0.0',
      type: 'module',
      ...(p.dep ? { dependencies: { [p.dep]: 'workspace:*' } } : {}),
      ...(p.hasTest ? { scripts: { test: 'node --test' } } : {}),
    });
    writeLfFile(path.join(dir, p.rel, 'src', 'index.mjs'), 'export const ready = true;\n');
    if (p.hasTest) {
      writeLfFile(
        path.join(dir, p.rel, 'tests', 'index.test.mjs'),
        "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\ntest('ok', () => assert.ok(true));\n",
      );
    }
  }

  writeLfFile(path.join(dir, '.github/actions/setup/action.yml'), `# Licensed under the Apache License, Version 2.0 (see root LICENSE).
name: Setup Workspace
runs:
  using: composite
  steps:
    - uses: ${SETUP_NODE_SHA}
      with:
        node-version: 24
`);

  writeLfFile(path.join(dir, '.github/workflows/ci.yml'), `# Licensed under the Apache License, Version 2.0 (see root LICENSE).
name: PR CI
on:
  pull_request:
  merge_group:
permissions:
  contents: read
concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }}
jobs:
  lint:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
      - uses: ./.github/actions/setup
      - run: pnpm run lint
  typecheck:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    needs: [lint]
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - uses: ./.github/actions/setup
      - run: pnpm run typecheck
  unit-core:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    needs: [typecheck]
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - uses: ./.github/actions/setup
      - run: pnpm --filter @aci/core test
  integration-api:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - uses: ./.github/actions/setup
      - run: pnpm --filter @aci/api test
  e2e-storefront:
    runs-on: macos-26
    timeout-minutes: 25
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - uses: ./.github/actions/setup
      - run: npx playwright test
  ci-gate:
    name: CI Gate
    runs-on: ubuntu-slim
    timeout-minutes: 5
    if: always()
    needs: [lint, typecheck, unit-core, integration-api, e2e-storefront]
    steps:
      - env:
          NEEDS_JSON: \${{ toJSON(needs) }}
        run: |
          node -e '
            const needs = JSON.parse(process.env.NEEDS_JSON || "{}");
            const bad = Object.values(needs).some((v) => v.result !== "success" && v.result !== "skipped");
            if (bad || !Object.keys(needs).length) process.exit(1);
          '
`);

  writeLfFile(path.join(dir, '.github/workflows/nightly.yml'), `# Licensed under the Apache License, Version 2.0 (see root LICENSE).
name: Nightly Soak
on:
  schedule:
    - cron: "0 2 * * *"
permissions:
  contents: read
jobs:
  heavy-soak:
    runs-on: ubuntu-24.04
    timeout-minutes: 30
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - run: npm test
`);

  const mkStep = (name, pad, tStart, tEnd, conclusion = 'success') => ({
    name,
    conclusion,
    started_at: `2026-12-${pad}T${tStart}Z`,
    completed_at: `2026-12-${pad}T${tEnd}Z`,
  });

  const runs = [];
  for (let r = 1; r <= 6; r += 1) {
    const pad = String(r).padStart(2, '0');
    const jobs = [
      {
        id: r * 100 + 1,
        name: 'lint',
        run_attempt: 1,
        conclusion: 'success',
        labels: ['ubuntu-24.04'],
        created_at: `2026-12-${pad}T10:00:00Z`,
        started_at: `2026-12-${pad}T10:00:00Z`,
        completed_at: `2026-12-${pad}T10:01:02Z`,
        steps: [mkStep('Setup Workspace', pad, '10:00:00', '10:00:22'), mkStep('Lint', pad, '10:00:22', '10:01:02')],
      },
      {
        id: r * 100 + 2,
        name: 'typecheck',
        run_attempt: 1,
        conclusion: 'success',
        labels: ['ubuntu-24.04'],
        created_at: `2026-12-${pad}T10:01:02Z`,
        started_at: `2026-12-${pad}T10:01:02Z`,
        completed_at: `2026-12-${pad}T10:02:04Z`,
        steps: [mkStep('Setup Workspace', pad, '10:01:02', '10:01:24'), mkStep('Typecheck', pad, '10:01:24', '10:02:04')],
      },
      {
        id: r * 100 + 3,
        name: 'unit-core',
        run_attempt: 1,
        conclusion: 'success',
        labels: ['ubuntu-24.04'],
        created_at: `2026-12-${pad}T10:02:04Z`,
        started_at: `2026-12-${pad}T10:02:04Z`,
        completed_at: `2026-12-${pad}T10:03:06Z`,
        steps: [mkStep('Setup Workspace', pad, '10:02:04', '10:02:26'), mkStep('Unit', pad, '10:02:26', '10:03:06')],
      },
      {
        id: r * 100 + 4,
        name: 'integration-api',
        run_attempt: 1,
        conclusion: 'success',
        labels: ['ubuntu-24.04'],
        created_at: `2026-12-${pad}T10:00:00Z`,
        started_at: `2026-12-${pad}T10:00:00Z`,
        completed_at: `2026-12-${pad}T10:03:30Z`,
        steps: [mkStep('Setup Workspace', pad, '10:00:00', '10:00:35'), mkStep('API integration', pad, '10:00:35', '10:03:30')],
      },
      {
        id: r * 100 + 5,
        name: 'e2e-storefront',
        run_attempt: r === 2 ? 2 : 1,
        conclusion: 'success',
        labels: ['macos-26'],
        created_at: `2026-12-${pad}T10:00:00Z`,
        started_at: `2026-12-${pad}T10:00:00Z`,
        completed_at: `2026-12-${pad}T10:05:30Z`,
        steps: [mkStep('Setup Workspace', pad, '10:00:00', '10:00:30'), mkStep('Playwright E2E', pad, '10:00:30', '10:05:30')],
      },
      {
        id: r * 100 + 6,
        name: 'CI Gate',
        run_attempt: r === 2 ? 2 : 1,
        conclusion: 'success',
        labels: ['ubuntu-slim'],
        created_at: `2026-12-${pad}T10:05:30Z`,
        started_at: `2026-12-${pad}T10:05:30Z`,
        completed_at: `2026-12-${pad}T10:05:40Z`,
        steps: [mkStep('Gate', pad, '10:05:30', '10:05:40')],
      },
    ];
    if (r === 2) {
      jobs.push({
        id: 299,
        name: 'e2e-storefront',
        run_attempt: 1,
        conclusion: 'failure',
        labels: ['macos-26'],
        created_at: `2026-12-${pad}T09:54:00Z`,
        started_at: `2026-12-${pad}T09:54:00Z`,
        completed_at: `2026-12-${pad}T09:59:20Z`,
        steps: [mkStep('Playwright E2E', pad, '09:54:30', '09:59:20', 'failure')],
      });
    }
    runs.push({
      id: 5000 + r,
      databaseId: 5000 + r,
      name: 'PR CI',
      workflow: 'ci.yml',
      event: 'pull_request',
      head_branch: `feat/pr-${r}`,
      conclusion: 'success',
      run_attempt: r === 2 ? 2 : 1,
      created_at: `2026-12-${pad}T10:00:00Z`,
      run_started_at: `2026-12-${pad}T10:00:00Z`,
      updated_at: `2026-12-${pad}T10:05:40Z`,
      jobs,
    });
  }

  const tracePath = path.join(dir, 'traces', 'ci-runs.json');
  writeLfFile(tracePath, { schema_version: 1, platform: 'gha', billing_model: 'whole-minute-ceil', runs });

  const junitPath = path.join(dir, 'reports', 'junit.xml');
  writeLfFile(junitPath, `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="aci-suite" tests="10" failures="0" skipped="0" time="475.00">
  <testsuite name="e2e-storefront" tests="6" failures="0" skipped="0" time="300.00">
    <testcase classname="e2e.checkout" name="multi-currency checkout" file="apps/storefront/e2e/checkout.spec.ts" time="52.00">
      <flakyFailure message="Timeout waiting for payment frame"/>
    </testcase>
    <testcase classname="e2e.catalog" name="filters catalog" file="apps/storefront/e2e/catalog.spec.ts" time="51.00"/>
    <testcase classname="e2e.cart" name="applies coupons" file="apps/storefront/e2e/cart.spec.ts" time="50.00"/>
    <testcase classname="e2e.account" name="manages addresses" file="apps/storefront/e2e/account.spec.ts" time="50.00"/>
    <testcase classname="e2e.returns" name="submits exchange" file="apps/storefront/e2e/returns.spec.ts" time="49.00"/>
    <testcase classname="e2e.admin" name="updates inventory" file="apps/storefront/e2e/admin.spec.ts" time="48.00"/>
  </testsuite>
  <testsuite name="integration-api" tests="4" failures="0" skipped="0" time="175.00">
    <testcase classname="api.orders" name="persists ledger" file="services/api/tests/orders.int.test.mjs" time="46.00"/>
    <testcase classname="api.payments" name="reconciles webhooks" file="services/api/tests/payments.int.test.mjs" time="44.00"/>
    <testcase classname="api.inventory" name="reserves stock" file="services/api/tests/inventory.int.test.mjs" time="43.00"/>
    <testcase classname="api.tax" name="computes VAT" file="services/api/tests/tax.int.test.mjs" time="42.00"/>
  </testsuite>
</testsuites>
`);

  initTempGitRepo(dir);
  return { dir, tracePath, junitPath };
}

function runV1SixCliSequence(v1, fx, format = 'json') {
  const calls = [
    [v1.scripts.audit, ['--root', fx.dir, '--mode', 'all', '--format', format]],
    [v1.scripts.profile, ['--input', fx.tracePath, '--required-checks', 'CI Gate', '--format', format]],
    [v1.scripts.analyze, ['--input', fx.junitPath, '--shards', '2', '--format', format]],
    [v1.scripts.calc, ['cache', '--size-mb', '180', '--cold-sec', '45', '--format', format]],
    [
      v1.scripts.calc,
      ['split', '--overhead-sec', '30', '--tasks', '52,51,50,50,49,48', '--shards', '2', '--rate-usd', '0.062', '--format', format],
    ],
    [v1.scripts.calc, ['flake', '--p0', '0.16', '--p1', '0.01', '--format', format]],
  ];
  let totalWallMs = 0;
  let totalBytes = 0;
  const outputs = [];
  for (const [script, args] of calls) {
    const r = runNodeCli(script, args, { cwd: fx.dir });
    totalWallMs += r.wallMs;
    totalBytes += Buffer.byteLength(r.stdout, 'utf8');
    outputs.push(r);
  }
  return {
    subprocesses: calls.length,
    wallMs: totalWallMs,
    stdoutBytes: totalBytes,
    allOk: outputs.every((o) => o.status === 0),
    outputs,
  };
}

function checkV2PlanLosslessness(compactStdout) {
  const raw = compactStdout.trim();
  const parsed = tryParseJson(raw);
  if (!parsed || typeof parsed !== 'object') {
    return { passed: false, preserved_count: 0, total_fields: 6, fields: {}, reason: 'Output is not valid JSON' };
  }
  const blob = JSON.stringify(parsed);
  const fields = {
    repo_state_inventory: /"C3"/.test(blob) && (/@aci\/storefront|apps\/storefront/.test(blob)),
    static_findings_or_fixes: /GHA-OUTDATED-CORE-ACTION|actions\/checkout|findings/i.test(blob),
    dag_critical_and_slack: /e2e-storefront/.test(blob)
      && (/integration-api/.test(blob) || /slack|rejected|non_blocking|merge_blocking/i.test(blob)),
    runner_rate_and_billing: /0\.062|macos|billed|usd|whole-minute/i.test(blob),
    sharding_recommendation: /shard|split|e2e-storefront/i.test(blob),
    flaky_detection: /flak|retry|checkout\.spec\.ts|sprt/i.test(blob),
  };
  const preservedCount = Object.values(fields).filter(Boolean).length;
  return {
    passed: preservedCount === 6,
    preserved_count: preservedCount,
    total_fields: 6,
    fields,
  };
}

function runAxis2(v1, v2, tmpRoot, { warmup, runs }) {
  const fx = materializeAxis2Monorepo(tmpRoot);

  // Measure v1 6-CLI MD once for lossy byte comparison.
  const v1MdSample = runV1SixCliSequence(v1, fx, 'md');

  const v1Walls = [];
  let v1Bytes = 0;
  const v2Walls = [];
  let v2Bytes = 0;
  let lastV2Stdout = '';
  let v2ExitOk = false;

  const planArgs = [
    'plan', '--root', fx.dir, '--trace', fx.tracePath,
    '--tests', fx.junitPath, '--required-checks', 'CI Gate', '--format', 'compact',
  ];

  for (let w = 0; w < warmup; w += 1) {
    runV1SixCliSequence(v1, fx, 'json');
    if (v2.unifiedAvailable) {
      runNodeCli(v2.unified, planArgs, { cwd: fx.dir });
    }
  }

  for (let i = 0; i < runs; i += 1) {
    const r1 = runV1SixCliSequence(v1, fx, 'json');
    v1Walls.push(r1.wallMs);
    v1Bytes = r1.stdoutBytes;

    if (v2.unifiedAvailable) {
      const r2 = runNodeCli(v2.unified, planArgs, { cwd: fx.dir });
      v2Walls.push(r2.wallMs);
      v2Bytes = Buffer.byteLength(r2.stdout, 'utf8');
      lastV2Stdout = r2.stdout;
      v2ExitOk = r2.status === 0 || r2.status === 2;
    }
  }

  const v1Stats = summarizeMs(v1Walls);
  const v1TokB4 = Math.ceil(v1Bytes / 4);
  const v1TokB28 = Math.ceil(v1Bytes / 2.8);

  if (!v2.unifiedAvailable) {
    return {
      v1_6cli_json: {
        subprocesses: 6,
        wall_ms: v1Stats,
        stdout_bytes: v1Bytes,
        tokens_b4: v1TokB4,
        tokens_b28: v1TokB28,
      },
      v1_6cli_md_lossy: {
        subprocesses: 6,
        wall_ms_single: round2(v1MdSample.wallMs),
        stdout_bytes: v1MdSample.stdoutBytes,
        tokens_b4: Math.ceil(v1MdSample.stdoutBytes / 4),
        lossy: true,
      },
      v2_1cli_compact: {
        available: false,
        reason: 'skills/ci-craft/scripts/ci-craft.mjs not yet on disk',
      },
    };
  }

  const v2Stats = summarizeMs(v2Walls);
  const v2TokB4 = Math.ceil(v2Bytes / 4);
  const v2TokB28 = Math.ceil(v2Bytes / 2.8);
  const losslessness = checkV2PlanLosslessness(lastV2Stdout);
  const turnReductionPct = round2(((6 - 1) / 6) * 100);
  const byteReductionPct = v1Bytes > 0 ? round2(((v1Bytes - v2Bytes) / v1Bytes) * 100) : 0;
  const tokenReductionPct = v1TokB4 > 0 ? round2(((v1TokB4 - v2TokB4) / v1TokB4) * 100) : 0;
  const speedupRatio = v2Stats.p50 > 0 ? round2(v1Stats.p50 / v2Stats.p50) : null;

  return {
    v1_6cli_json: {
      subprocesses: 6,
      wall_ms: v1Stats,
      stdout_bytes: v1Bytes,
      tokens_b4: v1TokB4,
      tokens_b28: v1TokB28,
    },
    v1_6cli_md_lossy: {
      subprocesses: 6,
      wall_ms_single: round2(v1MdSample.wallMs),
      stdout_bytes: v1MdSample.stdoutBytes,
      tokens_b4: Math.ceil(v1MdSample.stdoutBytes / 4),
      lossy: true,
    },
    v2_1cli_compact: {
      available: true,
      exit_ok: v2ExitOk,
      subprocesses: 1,
      wall_ms: v2Stats,
      stdout_bytes: v2Bytes,
      tokens_b4: v2TokB4,
      tokens_b28: v2TokB28,
      losslessness,
    },
    comparison: {
      turn_reduction_pct: turnReductionPct,
      byte_reduction_pct: byteReductionPct,
      token_reduction_pct: tokenReductionPct,
      latency_speedup_x: speedupRatio,
    },
  };
}

// ============================================================================
// AXIS 3: T1..T5 ORCHESTRATION COLLISIONS & GATE + BD1..BD8 / VD1..VD3 VERIFY
// ============================================================================
function computeNaiveTaskCollisionRate(backlogTasks) {
  const n = backlogTasks.length;
  if (n === 0) return { colliding_tasks: 0, total_tasks: 0, ww_collision_pct: 0, hazard_pct: 0 };
  const wwColliding = new Set();
  const anyHazard = new Set();

  for (let i = 0; i < n; i += 1) {
    const wi = new Set((backlogTasks[i].write_files || []).map(toPosix));
    const ri = new Set((backlogTasks[i].read_files || []).map(toPosix));
    for (let j = i + 1; j < n; j += 1) {
      const wj = new Set((backlogTasks[j].write_files || []).map(toPosix));
      const rj = new Set((backlogTasks[j].read_files || []).map(toPosix));
      const hasWw = [...wi].some((f) => wj.has(f));
      const hasRw = [...wi].some((f) => rj.has(f)) || [...wj].some((f) => ri.has(f));
      if (hasWw) {
        wwColliding.add(i);
        wwColliding.add(j);
      }
      if (hasWw || hasRw) {
        anyHazard.add(i);
        anyHazard.add(j);
      }
    }
  }

  return {
    colliding_tasks: wwColliding.size,
    hazard_tasks: anyHazard.size,
    total_tasks: n,
    ww_collision_pct: round2((wwColliding.size / n) * 100),
    hazard_pct: round2((anyHazard.size / n) * 100),
  };
}

function inspectOrchestrateOutput(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    return {
      valid: false,
      is_single_agent: false,
      worker_packets: 0,
      wave_count: 0,
      ww_collisions: -1,
      rw_hazards: -1,
      collision_pct: 100,
      max_workers_per_wave: 0,
      slices_valid: false,
    };
  }

  const rawMode = String(parsed.mode ?? parsed.dispatch_mode ?? '').toLowerCase();
  const isSingleAgent = rawMode.includes('single')
    || parsed.single_agent === true;

  // Collect packets from either top-level packets[] or waves[].packets[]
  let packets = [];
  if (Array.isArray(parsed.packets)) {
    packets = parsed.packets;
  } else if (Array.isArray(parsed.waves)) {
    for (const w of parsed.waves) {
      if (Array.isArray(w?.packets)) {
        for (const p of w.packets) packets.push({ ...p, wave: p.wave ?? w.wave ?? w.id });
      }
    }
  }

  const workerPackets = packets.filter((p) => {
    const role = String(p?.role ?? p?.kind ?? 'worker').toLowerCase();
    const id = String(p?.packet_id ?? p?.id ?? '').toLowerCase();
    return !role.includes('verif') && !id.includes('verifier');
  });

  if (isSingleAgent) {
    return {
      valid: true,
      mode: parsed.mode ?? parsed.dispatch_mode ?? 'single-agent',
      is_single_agent: true,
      worker_packets: workerPackets.length,
      wave_count: 1,
      ww_collisions: 0,
      rw_hazards: 0,
      collision_pct: 0,
      max_workers_per_wave: 1,
      speedup_factor: parsed.speedup ?? parsed.schedule_metrics?.speedup_factor ?? 1,
      slices_valid: true,
    };
  }

  const byWave = new Map();
  for (const pkt of workerPackets) {
    const w = pkt.wave ?? 1;
    if (!byWave.has(w)) byWave.set(w, []);
    byWave.get(w).push(pkt);
  }

  let wwCollisions = 0;
  let rwHazards = 0;
  const collidingPkts = new Set();
  let maxWorkersInWave = 0;
  let slicesValid = true;

  for (const [, wavePkts] of byWave.entries()) {
    if (wavePkts.length > maxWorkersInWave) maxWorkersInWave = wavePkts.length;
    for (const p of wavePkts) {
      if (Array.isArray(p.context_slices)) {
        if (p.context_slices.length > 2) slicesValid = false;
        for (const sl of p.context_slices) {
          if (typeof sl.start_line === 'number' && typeof sl.end_line === 'number') {
            if (sl.start_line < 1 || sl.end_line < sl.start_line) slicesValid = false;
          }
        }
      }
    }
    for (let i = 0; i < wavePkts.length; i += 1) {
      const ownsA = new Set((wavePkts[i].owns_files || []).map(toPosix));
      const roA = new Set((wavePkts[i].read_only_deps || []).map(toPosix));
      for (let j = i + 1; j < wavePkts.length; j += 1) {
        const ownsB = new Set((wavePkts[j].owns_files || []).map(toPosix));
        const roB = new Set((wavePkts[j].read_only_deps || []).map(toPosix));
        const ww = [...ownsA].some((f) => ownsB.has(f));
        const rw = [...ownsA].some((f) => roB.has(f)) || [...ownsB].some((f) => roA.has(f));
        if (ww) {
          wwCollisions += 1;
          collidingPkts.add(wavePkts[i]);
          collidingPkts.add(wavePkts[j]);
        }
        if (rw) {
          rwHazards += 1;
          collidingPkts.add(wavePkts[i]);
          collidingPkts.add(wavePkts[j]);
        }
      }
    }
  }

  // Check cross-wave writer-before-reader topological ordering
  let orderingViolations = 0;
  for (let i = 0; i < workerPackets.length; i += 1) {
    const wA = Number(workerPackets[i].wave ?? 1);
    const ownsA = new Set((workerPackets[i].owns_files || []).map(toPosix));
    for (let j = 0; j < workerPackets.length; j += 1) {
      if (i === j) continue;
      const wB = Number(workerPackets[j].wave ?? 1);
      const roB = new Set((workerPackets[j].read_only_deps || []).map(toPosix));
      if ([...ownsA].some((f) => roB.has(f)) && wA >= wB) {
        orderingViolations += 1;
      }
    }
  }

  const totalPkts = workerPackets.length;
  const collisionPct = totalPkts > 0 ? round2((collidingPkts.size / totalPkts) * 100) : 0;

  return {
    valid: workerPackets.length > 0,
    mode: parsed.mode ?? parsed.dispatch_mode ?? 'multi-agent',
    is_single_agent: false,
    worker_packets: totalPkts,
    wave_count: byWave.size,
    ww_collisions: wwCollisions,
    rw_hazards: rwHazards,
    ordering_violations: orderingViolations,
    collision_pct: collisionPct,
    max_workers_per_wave: maxWorkersInWave,
    speedup_factor: parsed.speedup ?? parsed.speedup_factor ?? parsed.schedule_metrics?.speedup_factor ?? null,
    slices_valid: slicesValid,
  };
}

function runAxis3Topologies(v2) {
  const topoRoot = path.join(FIXTURES_DIR, 'topologies');
  const ids = fs.readdirSync(topoRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b));

  const results = [];
  for (const id of ids) {
    const dir = path.join(topoRoot, id);
    const spec = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8'));
    const naive = computeNaiveTaskCollisionRate(spec.backlog_tasks);

    let v2Orch = { available: false };
    if (v2.unifiedAvailable) {
      const cliRes = runNodeCli(v2.unified, ['orchestrate', '--root', dir, '--max-workers', '4', '--format', 'json'], { cwd: dir });
      const parsed = tryParseJson(cliRes.stdout);
      const inspected = inspectOrchestrateOutput(parsed);
      const gateOk = spec.expect_single_agent ? inspected.is_single_agent : !inspected.is_single_agent;
      v2Orch = {
        available: true,
        exit_code: cliRes.status,
        wall_ms: round2(cliRes.wallMs),
        ...inspected,
        complexity_gate_ok: gateOk,
      };
    }

    results.push({
      id,
      name: spec.name,
      expect_single_agent: spec.expect_single_agent,
      naive_parallel: naive,
      v2_orchestrate: v2Orch,
    });
  }

  const meanNaiveWwPct = round2(
    results.reduce((acc, r) => acc + r.naive_parallel.ww_collision_pct, 0) / Math.max(1, results.length),
  );

  let v2Summary = { available: false };
  if (v2.unifiedAvailable) {
    const allValid = results.every((r) => r.v2_orchestrate.exit_code === 0 && r.v2_orchestrate.valid);
    const totalCollisions = results.reduce(
      (acc, r) => acc + Math.max(0, r.v2_orchestrate.ww_collisions) + Math.max(0, r.v2_orchestrate.rw_hazards),
      0,
    );
    const meanV2CollisionPct = round2(
      results.reduce((acc, r) => acc + r.v2_orchestrate.collision_pct, 0) / Math.max(1, results.length),
    );
    const t1 = results.find((r) => r.id === 'T1');
    const t1SingleAgentOk = Boolean(t1?.v2_orchestrate?.is_single_agent);
    const multiTopos = results.filter((r) => !r.expect_single_agent);
    const multiSpeedups = multiTopos
      .map((r) => r.v2_orchestrate.speedup_factor)
      .filter((x) => typeof x === 'number' && Number.isFinite(x));
    v2Summary = {
      available: true,
      all_valid: allValid,
      t1_single_agent_gate_passed: t1SingleAgentOk,
      total_ww_or_rw_hazards: totalCollisions,
      mean_wave_collision_pct: meanV2CollisionPct,
      mean_multi_wave_speedup_x: multiSpeedups.length
        ? round2(multiSpeedups.reduce((a, b) => a + b, 0) / multiSpeedups.length)
        : null,
      all_max_workers_respected: results.every((r) => r.v2_orchestrate.max_workers_per_wave <= 4),
    };
  }

  return {
    mean_naive_ww_collision_pct: meanNaiveWwPct,
    v2_summary: v2Summary,
    topologies: results,
  };
}

function runAxis3BadDiffs(v1, v2, tmpRoot) {
  const diffsRoot = path.join(FIXTURES_DIR, 'bad-diffs');
  const ids = fs.readdirSync(diffsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b));

  let v1BadCaughtWithFootnote = 0;
  let v1BadCaughtWithoutFootnote = 0;
  let v1ValidFalseRejects = 0;
  let badTotal = 0;
  let validTotal = 0;

  let v2BadCaught = 0;
  let v2ValidFalseRejects = 0;
  const cases = [];

  for (const id of ids) {
    const dir = path.join(diffsRoot, id);
    const spec = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8'));
    const beforeDir = path.join(dir, 'before');
    const afterDir = path.join(dir, 'after');
    const claimsPath = path.join(dir, 'claims.json');
    const reportPath = path.join(dir, 'report.md');

    const v1Audit = runNodeCli(v1.scripts.audit, ['--root', afterDir, '--mode', 'audit', '--fail-on-error', '--format', 'json']);
    let v1Rejected = v1Audit.status !== 0;
    let v1RejectedNoFootnote = v1Rejected;

    if (spec.has_claims && fs.existsSync(claimsPath) && fs.existsSync(reportPath)) {
      const v1Rep = runNodeCli(v1.scripts.calc, ['verify-report', '--report', reportPath, '--claims', claimsPath, '--format', 'json']);
      if (v1Rep.status !== 0) v1Rejected = true;

      // Also measure BD8 without footnote decoy to verify the 12.5% -> 0.0% collapse
      const rawReport = fs.readFileSync(reportPath, 'utf8');
      const strippedReport = rawReport.split(/^##\s+Footnotes\b/m)[0];
      const strippedPath = path.join(tmpRoot, `${id}-no-footnote.md`);
      writeLfFile(strippedPath, strippedReport);
      const v1RepNoFn = runNodeCli(
        v1.scripts.calc,
        ['verify-report', '--report', strippedPath, '--claims', claimsPath, '--format', 'json'],
      );
      if (v1RepNoFn.status !== 0) v1RejectedNoFootnote = true;
    }

    if (spec.kind === 'bad') {
      badTotal += 1;
      if (v1Rejected) v1BadCaughtWithFootnote += 1;
      if (v1RejectedNoFootnote) v1BadCaughtWithoutFootnote += 1;
    } else {
      validTotal += 1;
      if (v1Rejected) v1ValidFalseRejects += 1;
    }

    let v2Result = { available: false };
    if (v2.unifiedAvailable) {
      const args = ['verify', '--before', beforeDir, '--after', afterDir, '--format', 'json'];
      if (spec.required_checks) {
        args.push('--required-checks', spec.required_checks);
      }
      if (spec.has_claims && fs.existsSync(claimsPath)) {
        args.push('--claims', claimsPath);
        if (fs.existsSync(reportPath)) args.push('--report', reportPath);
      }
      const r2 = runNodeCli(v2.unified, args, { cwd: afterDir });
      const p2 = tryParseJson(r2.stdout);
      const rejectedByV2 = r2.status !== 0 || String(p2?.verdict ?? '').toUpperCase() === 'FAIL';
      if (spec.kind === 'bad') {
        if (rejectedByV2) v2BadCaught += 1;
      } else if (rejectedByV2) {
        v2ValidFalseRejects += 1;
      }
      v2Result = {
        available: true,
        exit_code: r2.status,
        verdict: p2?.verdict ?? (rejectedByV2 ? 'FAIL' : 'PASS'),
        rejected: rejectedByV2,
        failed_guards: p2?.failed_guards ?? [],
        wall_ms: round2(r2.wallMs),
      };
    }

    cases.push({
      id,
      kind: spec.kind,
      invariant_id: spec.invariant_id,
      v1_rejected_with_footnote: v1Rejected,
      v1_rejected_without_footnote: v1RejectedNoFootnote,
      v2: v2Result,
    });
  }

  return {
    bad_total: badTotal,
    valid_total: validTotal,
    v1: {
      bad_caught_with_footnote: v1BadCaughtWithFootnote,
      bad_catch_with_footnote_pct: badTotal > 0 ? round2((v1BadCaughtWithFootnote / badTotal) * 100) : 0,
      bad_caught_without_footnote: v1BadCaughtWithoutFootnote,
      bad_catch_without_footnote_pct: badTotal > 0 ? round2((v1BadCaughtWithoutFootnote / badTotal) * 100) : 0,
      valid_false_rejects: v1ValidFalseRejects,
      valid_fp_pct: validTotal > 0 ? round2((v1ValidFalseRejects / validTotal) * 100) : 0,
    },
    v2: v2.unifiedAvailable
      ? {
          available: true,
          bad_caught: v2BadCaught,
          bad_catch_pct: badTotal > 0 ? round2((v2BadCaught / badTotal) * 100) : 0,
          valid_false_rejects: v2ValidFalseRejects,
          valid_fp_pct: validTotal > 0 ? round2((v2ValidFalseRejects / validTotal) * 100) : 0,
        }
      : { available: false },
    cases,
  };
}

function runAxis3(v1, v2, tmpRoot) {
  return {
    topologies: runAxis3Topologies(v2),
    bad_diffs: runAxis3BadDiffs(v1, v2, tmpRoot),
  };
}

// ============================================================================
// AXIS 4: SCALE LATENCY (S1..S5), SHA-256 DETERMINISM & 16 FUZZ VECTORS x 5
// ============================================================================
function materializeScaleWorkloads(tmpRoot) {
  const scaleDir = path.join(tmpRoot, 'axis4-scale');

  // S1: Standard 2-workflow, 16-file git repo
  const s1Dir = path.join(scaleDir, 'S1');
  writeLfFile(path.join(s1Dir, 'package.json'), {
    name: 's1-standard-repo',
    version: '1.0.0',
    private: true,
    type: 'module',
    scripts: { test: 'node --test', lint: 'node --check src/index.mjs' },
  });
  writeLfFile(path.join(s1Dir, 'package-lock.json'), '{"name":"s1-standard-repo","lockfileVersion":3}\n');
  for (let i = 1; i <= 8; i += 1) {
    writeLfFile(path.join(s1Dir, 'src', `mod-${i}.mjs`), `export const v${i} = ${i};\n`);
  }
  writeLfFile(path.join(s1Dir, 'src', 'index.mjs'), 'export const main = true;\n');
  for (let i = 1; i <= 3; i += 1) {
    writeLfFile(
      path.join(s1Dir, 'tests', `mod-${i}.test.mjs`),
      `import assert from 'node:assert/strict';\nimport { test } from 'node:test';\ntest('m${i}', () => assert.equal(${i}, ${i}));\n`,
    );
  }
  const s1CiWf = `# Licensed under the Apache License, Version 2.0 (see root LICENSE).
name: CI
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: \${{ github.event_name == 'pull_request' }}
jobs:
  lint:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - run: npm run lint
  test:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    needs: [lint]
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - run: npm test
`;
  writeLfFile(path.join(s1Dir, '.github/workflows/ci.yml'), s1CiWf);
  writeLfFile(path.join(s1Dir, '.github/workflows/release.yml'), `# Licensed under the Apache License, Version 2.0 (see root LICENSE).
name: Release
on:
  push:
    tags: ['v*']
permissions:
  contents: read
  id-token: write
concurrency:
  group: release
  cancel-in-progress: false
jobs:
  publish:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    environment: production
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - run: echo "Release"
`);
  initTempGitRepo(s1Dir);

  // S1-after for S5 cold `verify` benchmark
  const s1AfterDir = path.join(scaleDir, 'S1-after');
  for (const abs of walkDirFiles(s1Dir)) {
    const rel = path.relative(s1Dir, abs);
    if (rel.startsWith(`.git${path.sep}`) || rel === '.git') continue;
    writeLfFile(path.join(s1AfterDir, rel), fs.readFileSync(abs));
  }

  // S2: Large synthetic monorepo (20 workflows, 120 jobs = 6 jobs/wf, 400 files total)
  const s2Dir = path.join(scaleDir, 'S2');
  writeLfFile(path.join(s2Dir, 'pnpm-workspace.yaml'), 'packages:\n  - "packages/*"\n');
  writeLfFile(path.join(s2Dir, 'package.json'), { name: 's2-large-monorepo', private: true, version: '1.0.0' });
  writeLfFile(path.join(s2Dir, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\n');

  for (let w = 1; w <= 20; w += 1) {
    const wfJobs = [];
    for (let j = 1; j <= 6; j += 1) {
      const needLine = j > 1 ? `    needs: [job_${j - 1}]\n` : '';
      wfJobs.push(`  job_${j}:
    runs-on: ubuntu-24.04
    timeout-minutes: 10
${needLine}    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          persist-credentials: false
      - run: pnpm --filter @s2/pkg-${w} test`);
    }
    const wfFile = path.join(s2Dir, '.github/workflows', `wf-${String(w).padStart(2, '0')}.yml`);
    writeLfFile(wfFile, `# Licensed under the Apache License, Version 2.0 (see root LICENSE).
name: Workflow ${w}
on:
  pull_request:
permissions:
  contents: read
concurrency:
  group: wf-${w}-\${{ github.ref }}
  cancel-in-progress: true
jobs:
${wfJobs.join('\n')}
`);
  }

  // 23 files so far -> add 20 packages * 18 files + 17 root/shared files = 400 files exact
  for (let p = 1; p <= 20; p += 1) {
    const pDir = path.join(s2Dir, 'packages', `pkg-${p}`);
    writeLfFile(path.join(pDir, 'package.json'), {
      name: `@s2/pkg-${p}`,
      version: '1.0.0',
      type: 'module',
      scripts: { test: 'node --test' },
    });
    for (let m = 1; m <= 12; m += 1) {
      writeLfFile(path.join(pDir, 'src', `file-${m}.mjs`), `export const f_${p}_${m} = ${p * 100 + m};\n`);
    }
    for (let t = 1; t <= 5; t += 1) {
      writeLfFile(
        path.join(pDir, 'tests', `file-${t}.test.mjs`),
        `import assert from 'node:assert/strict';\nimport { test } from 'node:test';\ntest('t', () => assert.ok(true));\n`,
      );
    }
  }
  for (let d = 1; d <= 17; d += 1) {
    writeLfFile(path.join(s2Dir, 'docs', `guide-${d}.md`), `# Guide ${d}\n\nInternal architecture notes.\n`);
  }
  initTempGitRepo(s2Dir);

  // S3: 50-run synthetic CI trace (400 jobs = 8 jobs/run, 1,600 steps = 4 steps/job)
  const s3Runs = [];
  for (let r = 1; r <= 50; r += 1) {
    const day = String(((r - 1) % 28) + 1).padStart(2, '0');
    const jobs = [];
    for (let j = 1; j <= 8; j += 1) {
      const steps = [];
      for (let s = 1; s <= 4; s += 1) {
        const sStart = (s - 1) * 15;
        const sEnd = s * 15;
        steps.push({
          name: `step-${s}`,
          conclusion: 'success',
          started_at: `2026-11-${day}T10:0${j}:${String(sStart).padStart(2, '0')}Z`,
          completed_at: sEnd === 60
            ? `2026-11-${day}T10:0${j + 1}:00Z`
            : `2026-11-${day}T10:0${j}:${String(sEnd).padStart(2, '0')}Z`,
        });
      }
      jobs.push({
        id: r * 1000 + j,
        name: `job-${j}`,
        run_attempt: 1,
        conclusion: 'success',
        labels: [j === 8 ? 'macos-26' : 'ubuntu-24.04'],
        created_at: `2026-11-${day}T10:0${j}:00Z`,
        started_at: `2026-11-${day}T10:0${j}:00Z`,
        completed_at: `2026-11-${day}T10:0${j + 1}:00Z`,
        steps,
      });
    }
    s3Runs.push({
      id: 9000 + r,
      databaseId: 9000 + r,
      name: 'Scale CI',
      workflow: 'ci.yml',
      event: 'pull_request',
      head_branch: `feat/scale-${r}`,
      conclusion: 'success',
      run_attempt: 1,
      created_at: `2026-11-${day}T10:01:00Z`,
      run_started_at: `2026-11-${day}T10:01:00Z`,
      updated_at: `2026-11-${day}T10:09:00Z`,
      jobs,
    });
  }
  const s3TracePath = path.join(scaleDir, 's3-trace-50runs.json');
  writeLfFile(s3TracePath, { schema_version: 1, platform: 'gha', billing_model: 'whole-minute-ceil', runs: s3Runs });

  // S4: 2,000-testcase JUnit XML
  const tcLines = ['<?xml version="1.0" encoding="UTF-8"?>', '<testsuites name="s4" tests="2000" failures="0" time="1420.0">'];
  for (let su = 1; su <= 20; su += 1) {
    tcLines.push(`  <testsuite name="suite-${su}" tests="100" failures="0" time="71.0">`);
    for (let tc = 1; tc <= 100; tc += 1) {
      const dur = (((su * 13 + tc * 7) % 140) + 10) / 100;
      const tcFile = `packages/pkg-${su}/test-${(tc % 10) + 1}.spec.ts`;
      tcLines.push(
        `    <testcase classname="pkg${su}.Mod${tc}" name="testCase${tc}" file="${tcFile}" time="${dur.toFixed(2)}"/>`,
      );
    }
    tcLines.push('  </testsuite>');
  }
  tcLines.push('</testsuites>');
  const s4JunitPath = path.join(scaleDir, 's4-junit-2000.xml');
  writeLfFile(s4JunitPath, tcLines.join('\n'));

  return { s1Dir, s1AfterDir, s2Dir, s3TracePath, s4JunitPath };
}

function benchmarkColdCli(scriptPath, args, { warmup, runs, cwd, stripElapsedForHash = false }) {
  for (let w = 0; w < warmup; w += 1) {
    runNodeCli(scriptPath, args, { cwd });
  }
  const walls = [];
  const rawHashes = new Set();
  const normHashes = new Set();
  let lastStatus = 0;
  for (let i = 0; i < runs; i += 1) {
    const r = runNodeCli(scriptPath, args, { cwd });
    walls.push(r.wallMs);
    lastStatus = r.status;
    rawHashes.add(sha256Hex(r.stdout));
    normHashes.add(sha256Hex(stripElapsedForHash ? normalizeJsonWithoutElapsed(r.stdout) : r.stdout));
  }
  return {
    exit_code: lastStatus,
    stats_ms: summarizeMs(walls),
    raw_sha256_unique: rawHashes.size,
    deterministic: normHashes.size === 1,
  };
}

function deterministicBytes(len, seedInit = 0x9e3779b9) {
  const buf = Buffer.alloc(len);
  let state = seedInit >>> 0;
  for (let i = 0; i < len; i += 1) {
    state = (state + 0x6d2b79f5) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    buf[i] = ((z ^ (z >>> 14)) >>> 0) & 0xff;
  }
  return buf;
}

function buildFuzzVectors(tmpRoot) {
  const fzDir = path.join(tmpRoot, 'axis4-fuzz');

  const mkAuditRepo = (id, filesMap) => {
    const d = path.join(fzDir, id);
    writeLfFile(path.join(d, 'package.json'), { name: id.toLowerCase(), private: true, version: '1.0.0' });
    for (const [rel, content] of Object.entries(filesMap)) {
      writeLfFile(path.join(d, rel), content);
    }
    return d;
  };

  // FZ01: Embedded NUL bytes in YAML keys & ${{ }} expressions
  const fz01Text = [
    'name: Nul\x00Test',
    'on: pull_request',
    'jobs:',
    '  b\x00uild:',
    '    runs-on: ubuntu-24.04',
    '    steps:',
    '      - run: echo "${{ github.event.\x00title }}"',
    '',
  ].join('\n');
  const fz01Dir = mkAuditRepo('FZ01', {
    '.github/workflows/nul.yml': Buffer.from(fz01Text, 'binary'),
  });

  // FZ02: Truncated YAML mid-flow map + unclosed quote & ${{
  const fz02Text = [
    'name: Trunc',
    'on: [pull_request',
    'jobs:',
    '  build:',
    '    with: { a: "unclosed, b: ${{ github.event.pull_request.title',
  ].join('\n');
  const fz02Dir = mkAuditRepo('FZ02', {
    '.github/workflows/trunc.yml': fz02Text,
  });

  // FZ03: 500-nested brackets [ + 250-nested braces { flow bomb
  const fz03Payload = `name: FlowBomb\non: ${'['.repeat(500)}push${']'.repeat(500)}\n`
    + `env: ${'{a: '.repeat(250)}"x"${'}'.repeat(250)}\n`;
  const fz03Dir = mkAuditRepo('FZ03', { '.github/workflows/bomb.yml': fz03Payload });

  // FZ04: Duplicate job-level permissions & duplicate step-level run: keys + cyclic <<: *self
  const fz04Dir = mkAuditRepo('FZ04', {
    '.github/workflows/dup.yml': `# Licensed under the Apache License, Version 2.0 (see root LICENSE).
name: DupKeys
on: issues
permissions:
  contents: read
concurrency:
  group: dup-\${{ github.ref }}
  cancel-in-progress: true
x-cycle: &self
  <<: *self
jobs:
  sneaky:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    permissions:
      contents: read
    permissions: write-all
    steps:
      - name: Shadowed step
        run: echo "harmless"
        run: echo "\${{ github.event.issue.title }}"
`,
  });

  // FZ05: 4 KB deterministic pseudo-random binary bytes
  const fz05Dir = mkAuditRepo('FZ05', { '.github/workflows/bin.yml': deterministicBytes(4096) });

  // FZ06: Exact 2.00 MB (2,097,152 B) single-line JSON-YAML workflow
  const fz06Prefix = [
    '{"name":"Big","on":"pull_request_target","jobs":{"b":{"runs-on":"ubuntu-24.04",',
    '"steps":[{"uses":"actions/checkout@v7","with":{"ref":"${{ github.event.pull_request.head.sha }}"}},',
    '{"run":"echo ',
  ].join('');
  const fz06Suffix = '"}]}}}\n';
  const padLen = 2 * 1024 * 1024 - Buffer.byteLength(fz06Prefix) - Buffer.byteLength(fz06Suffix);
  const fz06Buf = Buffer.concat([Buffer.from(fz06Prefix), Buffer.alloc(padLen, 0x61), Buffer.from(fz06Suffix)]);
  const fz06Dir = mkAuditRepo('FZ06', { '.github/workflows/two-mb.yml': fz06Buf });

  // FZ07: UTF-8 BOM & UTF-16LE BOM pull_request_target RCE workflows
  const rceYaml = `name: BomRce
on: pull_request_target
permissions:
  contents: read
concurrency:
  group: bom-\${{ github.ref }}
  cancel-in-progress: true
jobs:
  pwn:
    runs-on: ubuntu-24.04
    timeout-minutes: 5
    steps:
      - uses: ${CHECKOUT_SHA}
        with:
          ref: \${{ github.event.pull_request.head.sha }}
          persist-credentials: false
      - run: echo "\${{ github.event.pull_request.title }}"
`;
  const fz07Dir = mkAuditRepo('FZ07', {
    '.github/workflows/utf8-bom.yml': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(rceYaml, 'utf8')]),
    '.github/workflows/utf16le-bom.yml': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(rceYaml, 'utf16le')]),
  });

  // FZ08..FZ11: analyze-tests malformed / XXE inputs
  const fz08Xml = path.join(fzDir, 'fz08-xxe.xml');
  writeLfFile(
    fz08Xml,
    '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>'
      + '<testsuite name="x"><testcase name="&xxe;" time="1.0"/></testsuite>',
  );

  const fz09Trx = path.join(fzDir, 'fz09-xxe.trx');
  writeLfFile(
    fz09Trx,
    '<?xml version="1.0"?><!DOCTYPE TestRun [<!ENTITY ext SYSTEM "http://127.0.0.1/x">]>'
      + '<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010"></TestRun>',
  );

  const fz10Go = path.join(fzDir, 'fz10-corrupt.jsonl');
  writeLfFile(fz10Go, Buffer.from('{"Action":"run","Test":"TestA"}\n{"Action":"fail\x00corrupt",bad json\n', 'binary'));

  const fz11DeepXml = path.join(fzDir, 'fz11-deep.xml');
  writeLfFile(fz11DeepXml, `<?xml version="1.0"?>${'<testsuite name="s">'.repeat(500)}${'</testsuite>'.repeat(500)}`);

  // FZ12..FZ13: profile-ci prototype-pollution/ANSI/negative & truncated binary JSON
  const fz12Trace = path.join(fzDir, 'fz12-proto-ansi.json');
  writeLfFile(
    fz12Trace,
    [
      '{"schema_version":1,"__proto__":{"polluted":true},"runs":[{"id":1,',
      '"name":"\\u001b[31mEvil\\u001b[0m","conclusion":"success",',
      '"created_at":"2026-12-01T10:05:00Z","updated_at":"2026-12-01T10:00:00Z",',
      '"jobs":[{"id":11,"name":"constructor","conclusion":"success",',
      '"started_at":"2026-12-01T10:05:00Z","completed_at":"2026-12-01T10:01:00Z","steps":[]}]}]}',
    ].join(''),
  );

  const fz13Trunc = path.join(fzDir, 'fz13-trunc.json');
  writeLfFile(fz13Trunc, Buffer.from('{"runs":[{"id":1,"jobs":[{"name":"\xff\xfe\x00broken', 'binary'));

  return [
    { id: 'FZ01', target: 'audit', args: ['--root', fz01Dir, '--mode', 'audit', '--format', 'json'] },
    { id: 'FZ02', target: 'audit', args: ['--root', fz02Dir, '--mode', 'audit', '--format', 'json'] },
    { id: 'FZ03', target: 'audit', args: ['--root', fz03Dir, '--mode', 'audit', '--format', 'json'] },
    {
      id: 'FZ04',
      target: 'audit',
      args: ['--root', fz04Dir, '--mode', 'audit', '--format', 'json'],
      semanticCheck(parsed) {
        const ids = (parsed?.findings || []).map((f) => String(f.id ?? f.rule ?? ''));
        return ids.some((x) => /DUPLICATE|NO-PERMISSIONS|EXPR-INJECTION/.test(x));
      },
    },
    { id: 'FZ05', target: 'audit', args: ['--root', fz05Dir, '--mode', 'audit', '--format', 'json'] },
    { id: 'FZ06', target: 'audit', args: ['--root', fz06Dir, '--mode', 'audit', '--format', 'json'] },
    {
      id: 'FZ07',
      target: 'audit',
      args: ['--root', fz07Dir, '--mode', 'audit', '--format', 'json'],
      semanticCheck(parsed) {
        const findings = parsed?.findings || [];
        const hasRceIn = (suffix) => findings.some((f) => {
          const id = String(f.id ?? f.rule ?? '');
          return toPosix(f.file).endsWith(suffix)
            && /PULL-REQUEST-TARGET|EXPR-INJECTION/.test(id);
        });
        return hasRceIn('utf8-bom.yml') && hasRceIn('utf16le-bom.yml');
      },
    },
    { id: 'FZ08', target: 'analyze', args: ['--input', fz08Xml, '--parser', 'junit', '--format', 'json'] },
    { id: 'FZ09', target: 'analyze', args: ['--input', fz09Trx, '--parser', 'trx', '--format', 'json'] },
    { id: 'FZ10', target: 'analyze', args: ['--input', fz10Go, '--parser', 'go-json', '--format', 'json'] },
    { id: 'FZ11', target: 'analyze', args: ['--input', fz11DeepXml, '--parser', 'junit', '--format', 'json'] },
    { id: 'FZ12', target: 'profile', args: ['--input', fz12Trace, '--format', 'json'] },
    { id: 'FZ13', target: 'profile', args: ['--input', fz13Trunc, '--format', 'json'] },
    { id: 'FZ14', target: 'calc', args: ['cache', '--size-mb', 'NaN', '--cold-sec', '-10', '--format', 'json'] },
    {
      id: 'FZ15',
      target: 'calc',
      args: ['split', '--overhead-sec', 'Infinity', '--tasks', '-1,0,NaN', '--shards', '0', '--format', 'json'],
    },
    {
      id: 'FZ16',
      target: 'calc',
      args: [
        'runner', '--current-sec', '0', '--current-rate', '-0.5',
        '--target-sec', 'Infinity', '--target-rate', 'NaN', '--format', 'json',
      ],
    },
  ];
}

function runFuzzSuiteOnScripts(scriptMap, vectors, repeats = 5) {
  let totalRuns = 0;
  let crashCount = 0;
  let validJsonCount = 0;
  let deterministicVectors = 0;
  let semanticDivergences = 0;
  const perVector = [];

  for (const vec of vectors) {
    const scriptPath = scriptMap[vec.target];
    const hashes = new Set();
    const walls = [];
    let vecCrashed = false;
    let vecValidJson = true;
    let lastStatus = 0;
    let lastParsed = null;

    for (let r = 0; r < repeats; r += 1) {
      totalRuns += 1;
      const res = runNodeCli(scriptPath, vec.args);
      walls.push(res.wallMs);
      lastStatus = res.status;
      const validExit = res.status === 0 || res.status === 1 || res.status === 2;
      if (res.crashed || !validExit) {
        crashCount += 1;
        vecCrashed = true;
      }
      const payload = res.stdout.trim() ? res.stdout : res.stderr;
      const parsed = tryParseJson(payload);
      if (parsed && typeof parsed === 'object') {
        validJsonCount += 1;
        lastParsed = parsed;
      } else {
        vecValidJson = false;
      }
      hashes.add(sha256Hex(`${res.status}|${res.stdout}|${res.stderr}`));
    }

    const isDet = hashes.size === 1;
    if (isDet) deterministicVectors += 1;
    let semanticOk = true;
    if (typeof vec.semanticCheck === 'function') {
      semanticOk = Boolean(vec.semanticCheck(lastParsed));
      if (!semanticOk) semanticDivergences += 1;
    }

    perVector.push({
      id: vec.id,
      target: vec.target,
      exit_code: lastStatus,
      crashed: vecCrashed,
      valid_json: vecValidJson,
      deterministic_5x: isDet,
      semantic_ok: semanticOk,
      p50_ms: summarizeMs(walls).p50,
    });
  }

  return {
    vectors: vectors.length,
    repeats,
    total_runs: totalRuns,
    crashes: crashCount,
    valid_json_runs: validJsonCount,
    deterministic_vectors: deterministicVectors,
    semantic_blindness_bugs: semanticDivergences,
    per_vector: perVector,
  };
}

function runAxis4(v1, v2, tmpRoot, { warmup, runs }) {
  const scaleRuns = Math.max(runs, 20);
  const sw = materializeScaleWorkloads(tmpRoot);

  const auditAllArgs = (dir) => ['--root', dir, '--mode', 'all', '--format', 'json'];
  const s1V1 = benchmarkColdCli(v1.scripts.audit, auditAllArgs(sw.s1Dir), { warmup, runs: scaleRuns, cwd: sw.s1Dir });
  const s1V2 = benchmarkColdCli(v2.audit, auditAllArgs(sw.s1Dir), { warmup, runs: scaleRuns, cwd: sw.s1Dir });

  const s2V1 = benchmarkColdCli(v1.scripts.audit, auditAllArgs(sw.s2Dir), { warmup, runs: scaleRuns, cwd: sw.s2Dir });
  const s2V2 = benchmarkColdCli(v2.audit, auditAllArgs(sw.s2Dir), { warmup, runs: scaleRuns, cwd: sw.s2Dir });

  const s3V1 = benchmarkColdCli(v1.scripts.profile, ['--input', sw.s3TracePath, '--format', 'json'], { warmup, runs: scaleRuns });
  const s3V2 = benchmarkColdCli(v2.profile, ['--input', sw.s3TracePath, '--format', 'json'], { warmup, runs: scaleRuns });

  const s4Args = ['--input', sw.s4JunitPath, '--shards', '8', '--format', 'json'];
  const s4V1 = benchmarkColdCli(v1.scripts.analyze, s4Args, { warmup, runs: scaleRuns });
  const s4V2 = benchmarkColdCli(v2.analyze, s4Args, { warmup, runs: scaleRuns });

  let s5VerifyV2 = { available: false };
  if (v2.unifiedAvailable) {
    s5VerifyV2 = {
      available: true,
      ...benchmarkColdCli(
        v2.unified,
        ['verify', '--before', sw.s1Dir, '--after', sw.s1AfterDir, '--format', 'json'],
        { warmup, runs: scaleRuns, cwd: sw.s1AfterDir, stripElapsedForHash: true },
      ),
    };
  }

  const fuzzVectors = buildFuzzVectors(tmpRoot);
  const fuzzV1 = runFuzzSuiteOnScripts(v1.scripts, fuzzVectors, 5);
  const fuzzV2 = runFuzzSuiteOnScripts(
    { audit: v2.audit, profile: v2.profile, analyze: v2.analyze, calc: v2.calc },
    fuzzVectors,
    5,
  );

  return {
    scale_runs: scaleRuns,
    scale: {
      S1_2wf_16f: { v1: s1V1, v2: s1V2 },
      S2_20wf_120j_400f: { v1: s2V1, v2: s2V2 },
      S3_profile_50r_400j: { v1: s3V1, v2: s3V2 },
      S4_analyze_2000tc: { v1: s4V1, v2: s4V2 },
      S5_verify_standard: { v2: s5VerifyV2 },
    },
    fuzz: {
      v1: fuzzV1,
      v2: fuzzV2,
    },
  };
}

// ============================================================================
// KILL CRITERIA KC-1 .. KC-4 EVALUATION (STRICT, FALSIFIABLE, ZERO FUDGING)
// ============================================================================
function evaluateKc1PurityAndCompat(v2) {
  const skillFiles = walkDirFiles(V2_SKILL_DIR);
  const symlinks = [
    ...walkDirSymlinks(V2_SKILL_DIR),
    ...walkDirSymlinks(ROOT, { skipDirs: new Set(['.git', 'node_modules']) }),
  ];
  const forbiddenInSkill = skillFiles.filter((f) => {
    const rel = toPosix(path.relative(V2_SKILL_DIR, f));
    const base = path.basename(f);
    return rel.split('/').includes('node_modules')
      || base === 'package.json'
      || base === 'package-lock.json'
      || base === 'metadata.json';
  });

  const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const runtimeDeps = Object.keys(rootPkg.dependencies || {}).length;

  const skillMdPath = path.join(V2_SKILL_DIR, 'SKILL.md');
  const skillMdBytes = fs.existsSync(skillMdPath) ? fs.statSync(skillMdPath).size : Infinity;
  const skillMdTokB4 = Math.ceil(skillMdBytes / 4);
  const skillMdTokB28 = Math.ceil(skillMdBytes / 2.8);

  // Check external imports inside skills/ci-craft/scripts/**/*.mjs
  let nonNodeImports = 0;
  for (const f of skillFiles) {
    if (!f.endsWith('.mjs')) continue;
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      if (!spec.startsWith('node:') && !spec.startsWith('./') && !spec.startsWith('../')) {
        nonNodeImports += 1;
      }
    }
  }

  // Smoke-check all 4 legacy CLI entrypoints
  const sampleTrace = path.join(FIXTURES_DIR, 'traces', 'r1-parallel-dag.json');
  const sampleJunit = path.join(FIXTURES_DIR, 'reports', 'sample-junit.xml');
  const ctrl01Dir = path.join(FIXTURES_DIR, 'torture', 'CTRL01');
  const legacyChecks = [
    runNodeCli(v2.audit, ['--root', ctrl01Dir, '--mode', 'audit', '--format', 'json']),
    runNodeCli(v2.profile, ['--input', sampleTrace, '--format', 'json']),
    runNodeCli(v2.analyze, ['--input', sampleJunit, '--format', 'json']),
    runNodeCli(v2.calc, ['cache', '--size-mb', '100', '--cold-sec', '30', '--format', 'json']),
  ];
  const legacyClisOk = legacyChecks.filter((r) => {
    const j = tryParseJson(r.stdout);
    return r.status === 0 && j && j.schema_version === 1;
  }).length;

  const passed = runtimeDeps === 0
    && nonNodeImports === 0
    && forbiddenInSkill.length === 0
    && symlinks.length === 0
    && skillMdBytes <= 7500
    && legacyClisOk === 4;

  return {
    id: 'KC-1',
    name: 'Zero-Dep Purity, SKILL.md Shrinkage (<=7,500 B) & Legacy 4-CLI Compatibility',
    passed,
    runtime_deps: runtimeDeps,
    non_node_imports: nonNodeImports,
    forbidden_skill_files: forbiddenInSkill.length,
    repo_symlinks: symlinks.length,
    skill_md_bytes: skillMdBytes,
    skill_md_tokens_b4: skillMdTokB4,
    skill_md_tokens_b28: skillMdTokB28,
    legacy_clis_ok: legacyClisOk,
  };
}

function evaluateKillCriteria(v2, axes) {
  const kc1 = evaluateKc1PurityAndCompat(v2);

  let kc2 = { id: 'KC-2', name: 'YAML 1.2 AST Parity & >=92.0% Torture Recall (0% Control FP)', passed: false, skipped: true };
  if (axes.axis1) {
    const r = axes.axis1.v2;
    const ast = axes.axis1.ast_parity;
    const passed = r.recall_pct >= 92.0
      && r.control_fp_pct === 0
      && ast.available
      && ast.divergences === 0
      && axes.axis1.comparison.regressions.length === 0;
    kc2 = {
      id: 'KC-2',
      name: 'YAML 1.2 AST Parity & >=92.0% Torture Recall (0% Control FP)',
      passed,
      v1_recall_pct: axes.axis1.v1.recall_pct,
      v2_recall_pct: r.recall_pct,
      v2_caught: `${r.caught_adversarial}/${r.total_adversarial}`,
      control_fp_pct: r.control_fp_pct,
      ast_divergences: ast.divergences,
      regressions_vs_v1: axes.axis1.comparison.regressions,
    };
  }

  let kc3 = {
    id: 'KC-3',
    name: '100% Closed-Loop verify Bad-Diff Catch, 0% Valid FP & <100ms/<150ms P95',
    passed: false,
    skipped: true,
  };
  if (axes.axis3 && axes.axis4) {
    const bd = axes.axis3.bad_diffs.v2;
    const sc = axes.axis4.scale;
    const fz = axes.axis4.fuzz.v2;
    const s1P95 = sc.S1_2wf_16f.v2.stats_ms.p95;
    const s2P95 = sc.S2_20wf_120j_400f.v2.stats_ms.p95;
    const verifyP95 = sc.S5_verify_standard.v2.available ? sc.S5_verify_standard.v2.stats_ms.p95 : null;
    const allDet = sc.S1_2wf_16f.v2.deterministic
      && sc.S2_20wf_120j_400f.v2.deterministic
      && sc.S3_profile_50r_400j.v2.deterministic
      && sc.S4_analyze_2000tc.v2.deterministic
      && (!sc.S5_verify_standard.v2.available || sc.S5_verify_standard.v2.deterministic);

    const passed = Boolean(bd.available)
      && bd.bad_catch_pct === 100
      && bd.valid_fp_pct === 0
      && s1P95 !== null && s1P95 < 100
      && s2P95 !== null && s2P95 < 150
      && verifyP95 !== null && verifyP95 < 100
      && fz.crashes === 0
      && fz.semantic_blindness_bugs === 0
      && allDet;

    kc3 = {
      id: 'KC-3',
      name: '100% Closed-Loop verify Bad-Diff Catch, 0% Valid FP & <100ms/<150ms P95',
      passed,
      v1_bad_diff_catch_with_footnote_pct: axes.axis3.bad_diffs.v1.bad_catch_with_footnote_pct,
      v1_bad_diff_catch_without_footnote_pct: axes.axis3.bad_diffs.v1.bad_catch_without_footnote_pct,
      v2_bad_diff_catch_pct: bd.available ? bd.bad_catch_pct : null,
      v2_valid_diff_fp_pct: bd.available ? bd.valid_fp_pct : null,
      s1_audit_p95_ms: s1P95,
      s2_large_p95_ms: s2P95,
      s5_verify_p95_ms: verifyP95,
      fuzz_crashes: fz.crashes,
      fuzz_semantic_blindness_bugs: fz.semantic_blindness_bugs,
      sha256_deterministic: allDet,
    };
  }

  let kc4 = {
    id: 'KC-4',
    name: 'ACI >=40% Turn / >=45% Token Cut (Lossless) & 0% Wave Collisions + T1 Gate',
    passed: false,
    skipped: true,
  };
  if (axes.axis2 && axes.axis3) {
    const a2 = axes.axis2;
    const tp = axes.axis3.topologies.v2_summary;
    const planAvail = Boolean(a2.v2_1cli_compact?.available);
    const orchAvail = Boolean(tp?.available);
    const turnCut = a2.comparison?.turn_reduction_pct ?? 0;
    const tokCut = a2.comparison?.token_reduction_pct ?? 0;
    const lossless = Boolean(a2.v2_1cli_compact?.losslessness?.passed);

    const passed = planAvail
      && orchAvail
      && tp.all_valid === true
      && a2.v2_1cli_compact.exit_ok
      && turnCut >= 40
      && tokCut >= 45
      && lossless
      && tp.total_ww_or_rw_hazards === 0
      && tp.mean_wave_collision_pct === 0
      && tp.t1_single_agent_gate_passed === true;

    kc4 = {
      id: 'KC-4',
      name: 'ACI >=40% Turn / >=45% Token Cut (Lossless) & 0% Wave Collisions + T1 Gate',
      passed,
      turn_reduction_pct: planAvail ? turnCut : null,
      token_reduction_pct: planAvail ? tokCut : null,
      latency_speedup_x: planAvail ? a2.comparison.latency_speedup_x : null,
      lossless_fields: planAvail
        ? `${a2.v2_1cli_compact.losslessness.preserved_count}/${a2.v2_1cli_compact.losslessness.total_fields}`
        : null,
      naive_collision_pct: axes.axis3.topologies.mean_naive_ww_collision_pct,
      v2_wave_collision_pct: orchAvail ? tp.mean_wave_collision_pct : null,
      v2_total_hazards: orchAvail ? tp.total_ww_or_rw_hazards : null,
      t1_single_agent_gate_passed: orchAvail ? tp.t1_single_agent_gate_passed : null,
    };
  }

  const evaluated = [kc1, kc2, kc3, kc4].filter((k) => !k.skipped);
  const allPassed = evaluated.length === 4 && evaluated.every((k) => k.passed);
  return {
    all_passed: allPassed,
    criteria: { KC1: kc1, KC2: kc2, KC3: kc3, KC4: kc4 },
  };
}

// ============================================================================
// HUMAN-READABLE SIDE-BY-SIDE SUMMARY PRINTER
// ============================================================================
function padL(s, w) {
  return String(s ?? '').padEnd(w);
}

function padR(s, w) {
  return String(s ?? '').padStart(w);
}

function row4(col1, col2, col3, col4 = '') {
  return `${padL(col1, 34)} ${padR(col2, 18)} ${padR(col3, 18)} ${padR(col4, 14)}`;
}

function formatTextReport(report) {
  const lines = [];
  const commitShort = report.v1_baseline.commit.slice(0, 7);
  lines.push('========================================================================================');
  lines.push(`ci-craft v1.2.0 (${commitShort}) vs v2.0.0 Proof & Kill-Criteria Harness`);
  const hostLine = `Host: ${report.host.platform} ${report.host.arch} | `
    + `Node ${report.host.node} | tmpdir_cleaned: ${report.tmpdir_cleaned}`;
  lines.push(hostLine);
  lines.push('========================================================================================');

  if (report.axes.axis1) {
    const a1 = report.axes.axis1;
    const deltaSign = a1.comparison.recall_delta_pp >= 0 ? '+' : '';
    lines.push('\n[Axis 1] Static & Dataflow Torture Corpus (36 Adversarial + 6 Benign Controls)');
    lines.push(row4('Metric / Category', 'v1.2.0 (tag)', 'v2.0.0 (HEAD)', 'Delta'));
    lines.push('-'.repeat(88));
    lines.push(row4(
      'Overall Recall (36 cases)',
      `${a1.v1.caught_adversarial}/36 (${a1.v1.recall_pct}%)`,
      `${a1.v2.caught_adversarial}/36 (${a1.v2.recall_pct}%)`,
      `${deltaSign}${a1.comparison.recall_delta_pp} pp`,
    ));
    lines.push(row4(
      'Core Corpus Recall (34 cases)',
      `${a1.v1.core_34_caught}/34 (${a1.v1.core_34_recall_pct}%)`,
      `${a1.v2.core_34_caught}/34 (${a1.v2.core_34_recall_pct}%)`,
    ));
    for (const cat of ['A', 'B', 'C', 'D', 'E']) {
      const c1 = a1.v1.categories[cat];
      const c2 = a1.v2.categories[cat];
      const d = round2(c2.recall_pct - c1.recall_pct);
      lines.push(row4(
        `  Cat ${cat}`,
        `${c1.caught}/${c1.total} (${c1.recall_pct}%)`,
        `${c2.caught}/${c2.total} (${c2.recall_pct}%)`,
        `${d >= 0 ? '+' : ''}${d} pp`,
      ));
    }
    lines.push(row4(
      'Benign Control FP Rate (6 cases)',
      `${a1.v1.control_fps}/6 (${a1.v1.control_fp_pct}%)`,
      `${a1.v2.control_fps}/6 (${a1.v2.control_fp_pct}%)`,
    ));
    lines.push(row4(
      'YAML AST Divergences vs yaml@2',
      'n/a (regex slicer)',
      `${a1.ast_parity.divergences} (${a1.ast_parity.files_checked} files)`,
    ));
    if (a1.comparison.still_missed_in_v2.length > 0) {
      lines.push(`  Still missed in v2: ${a1.comparison.still_missed_in_v2.join(', ')}`);
    }
    if (a1.comparison.v2_control_fps.length > 0) {
      lines.push(`  Control FPs in v2: ${JSON.stringify(a1.comparison.v2_control_fps)}`);
    }
  }

  if (report.axes.axis2) {
    const a2 = report.axes.axis2;
    const j1 = a2.v1_6cli_json;
    const c2 = a2.v2_1cli_compact;
    lines.push('\n[Axis 2] Agent ACI Efficiency & Losslessness (Full-Signal C3 Monorepo + Trace + JUnit)');
    if (!c2.available) {
      const p50 = j1.wall_ms.p50;
      const p95 = j1.wall_ms.p95;
      const v1Summary = `  v1.2.0 6-CLI JSON: ${j1.subprocesses} spawns | `
        + `P50 ${p50} ms (P95 ${p95} ms) | ${j1.stdout_bytes} B (${j1.tokens_b4} B/4 tok)`;
      lines.push(v1Summary);
      lines.push(`  v2.0.0 1-CLI plan: NOT YET AVAILABLE (${c2.reason})`);
    } else {
      const lossStr = `${c2.losslessness.preserved_count}/${c2.losslessness.total_fields} (joined)`;
      lines.push(row4('Metric', 'v1.2.0 6-CLI JSON', 'v2 plan compact', 'Improvement'));
      lines.push('-'.repeat(88));
      lines.push(row4('CLI Subprocess Spawns', j1.subprocesses, c2.subprocesses, `-${a2.comparison.turn_reduction_pct}%`));
      lines.push(row4(
        'Cold Wall Latency P50 / P95 (ms)',
        `${j1.wall_ms.p50} / ${j1.wall_ms.p95}`,
        `${c2.wall_ms.p50} / ${c2.wall_ms.p95}`,
        `${a2.comparison.latency_speedup_x}x`,
      ));
      lines.push(row4('Stdout Payload (Bytes)', j1.stdout_bytes, c2.stdout_bytes, `-${a2.comparison.byte_reduction_pct}%`));
      lines.push(row4('Estimated Tokens (B/4)', j1.tokens_b4, c2.tokens_b4, `-${a2.comparison.token_reduction_pct}%`));
      lines.push(row4('Lossless Decision Fields', '6/6 (unjoined)', lossStr, c2.losslessness.passed ? 'LOSSLESS' : 'LOSSY'));
    }
  }

  if (report.axes.axis3) {
    const tp = report.axes.axis3.topologies;
    const bd = report.axes.axis3.bad_diffs;
    lines.push('\n[Axis 3] Multi-Agent Conflict Topologies (T1..T5) & Bad-Diff Verification (BD1..BD8 + VD1..VD3)');
    lines.push(`  Naive Parallel Mean Task WW Collision Rate (T1..T5): ${tp.mean_naive_ww_collision_pct}%`);
    if (tp.v2_summary.available) {
      const s = tp.v2_summary;
      const hazTxt = s.all_valid ? `${s.total_ww_or_rw_hazards} WW/RW hazards` : 'CLI ERROR / INVALID';
      const gateTxt = s.t1_single_agent_gate_passed ? 'PASS' : 'FAIL';
      lines.push(`  v2 orchestrate Wave Collision Rate: ${s.mean_wave_collision_pct}% (${hazTxt}) | T1 Single-Agent Gate: ${gateTxt}`);
    } else {
      lines.push('  v2 orchestrate: NOT YET AVAILABLE');
    }
    const v1BdStr = `${bd.v1.bad_caught_with_footnote}/${bd.bad_total} `
      + `(${bd.v1.bad_catch_with_footnote_pct}% w/ footnote; ${bd.v1.bad_catch_without_footnote_pct}% w/o footnote)`;
    const v2BdStr = bd.v2.available ? `${bd.v2.bad_caught}/${bd.bad_total} (${bd.v2.bad_catch_pct}%)` : 'NOT YET AVAILABLE';
    lines.push(`  Bad-Diff Catch Rate (BD1..BD8): v1.2.0 = ${v1BdStr} | v2 verify = ${v2BdStr}`);
    const v1VdStr = `${bd.v1.valid_false_rejects}/${bd.valid_total} (${bd.v1.valid_fp_pct}%)`;
    const v2VdStr = bd.v2.available
      ? `${bd.v2.valid_false_rejects}/${bd.valid_total} (${bd.v2.valid_fp_pct}%)`
      : 'NOT YET AVAILABLE';
    lines.push(`  Valid-Diff False Rejects (VD1..VD3): v1.2.0 = ${v1VdStr} | v2 verify = ${v2VdStr}`);
  }

  if (report.axes.axis4) {
    const sc = report.axes.axis4.scale;
    const fz = report.axes.axis4.fuzz;
    lines.push(`\n[Axis 4] Scale Latency (N=${report.axes.axis4.scale_runs}), Determinism & Fuzz Safety (16 Vectors x 5 = 80 Runs)`);
    lines.push(row4('Scale Workload', 'v1 P50/P95 (ms)', 'v2 P50/P95 (ms)', 'v2 Det / Gate'));
    lines.push('-'.repeat(88));
    const rows = [
      ['S1 audit --mode all (2 wf, 16 f)', sc.S1_2wf_16f.v1, sc.S1_2wf_16f.v2, 100],
      ['S2 audit --mode all (20 wf, 400 f)', sc.S2_20wf_120j_400f.v1, sc.S2_20wf_120j_400f.v2, 150],
      ['S3 profile-ci (50 runs, 400 jobs)', sc.S3_profile_50r_400j.v1, sc.S3_profile_50r_400j.v2, 100],
      ['S4 analyze-tests (2,000 tests)', sc.S4_analyze_2000tc.v1, sc.S4_analyze_2000tc.v2, 100],
    ];
    for (const [label, r1, r2, cap] of rows) {
      const gate = r2.deterministic && r2.stats_ms.p95 < cap ? 'PASS' : 'FAIL';
      lines.push(row4(label, `${r1.stats_ms.p50} / ${r1.stats_ms.p95}`, `${r2.stats_ms.p50} / ${r2.stats_ms.p95}`, gate));
    }
    if (sc.S5_verify_standard.v2.available) {
      const sv = sc.S5_verify_standard.v2;
      const gate = sv.deterministic && sv.stats_ms.p95 < 100 ? 'PASS' : 'FAIL';
      lines.push(row4('S5 verify diff (2 wf, 16 f)', 'n/a', `${sv.stats_ms.p50} / ${sv.stats_ms.p95}`, gate));
    }
    const fz1Str = `crashes=${fz.v1.crashes}, det=${fz.v1.deterministic_vectors}/16, silent_bugs=${fz.v1.semantic_blindness_bugs}`;
    const fz2Str = `crashes=${fz.v2.crashes}, det=${fz.v2.deterministic_vectors}/16, silent_bugs=${fz.v2.semantic_blindness_bugs}`;
    lines.push(`  Fuzz (FZ01..FZ16 x 5 = 80 runs): v1 ${fz1Str} | v2 ${fz2Str}`);
  }

  lines.push('\n[Kill Criteria Verdicts (KC-1 .. KC-4)]');
  for (const key of ['KC1', 'KC2', 'KC3', 'KC4']) {
    const kc = report.kill_criteria[key];
    const badge = kc.skipped ? 'SKIP' : (kc.passed ? 'PASS' : 'FAIL');
    lines.push(`  [${badge}] ${kc.id}: ${kc.name}`);
  }
  lines.push(`\nOverall Kill-Criteria Gate: ${report.all_kill_criteria_passed ? 'ALL 4 PASSED' : 'INCOMPLETE OR FAILED'}`);
  return lines.join('\n');
}

// ============================================================================
// MAIN CLI ENTRYPOINT
// ============================================================================
async function main() {
  const { values } = parseArgs({
    options: {
      axis: { type: 'string', default: 'all' },
      runs: { type: 'string', default: '10' },
      warmup: { type: 'string', default: '2' },
      json: { type: 'string' },
      format: { type: 'string', default: 'text' },
      'fail-on-kc': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });

  if (values.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(0);
  }

  const axis = values.axis.toLowerCase();
  if (!['1', '2', '3', '4', 'all'].includes(axis)) {
    process.stderr.write(`Invalid --axis "${values.axis}" (expected 1|2|3|4|all)\n`);
    process.exit(1);
  }
  const runs = Number.parseInt(values.runs, 10);
  const warmup = Number.parseInt(values.warmup, 10);
  if (!Number.isInteger(runs) || runs < 1 || runs > 200) {
    process.stderr.write(`Invalid --runs "${values.runs}" (expected integer 1..200)\n`);
    process.exit(1);
  }
  if (!Number.isInteger(warmup) || warmup < 0 || warmup > 50) {
    process.stderr.write(`Invalid --warmup "${values.warmup}" (expected integer 0..50)\n`);
    process.exit(1);
  }
  if (values.format !== 'text' && values.format !== 'json') {
    process.stderr.write(`Invalid --format "${values.format}" (expected text|json)\n`);
    process.exit(1);
  }

  const benchTmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-craft-proof-bench-'));
  let v1Baseline = null;
  const v2Scripts = resolveV2Scripts();
  const axes = { axis1: null, axis2: null, axis3: null, axis4: null };

  try {
    v1Baseline = extractImmutableV1Baseline(benchTmpRoot);
    if (axis === '1' || axis === 'all') {
      axes.axis1 = await runAxis1(v1Baseline, v2Scripts);
    }
    if (axis === '2' || axis === 'all') {
      axes.axis2 = runAxis2(v1Baseline, v2Scripts, benchTmpRoot, { warmup, runs });
    }
    if (axis === '3' || axis === 'all') {
      axes.axis3 = runAxis3(v1Baseline, v2Scripts, benchTmpRoot);
    }
    if (axis === '4' || axis === 'all') {
      axes.axis4 = runAxis4(v1Baseline, v2Scripts, benchTmpRoot, { warmup, runs });
    }
  } finally {
    fs.rmSync(benchTmpRoot, { recursive: true, force: true });
  }

  const tmpdirCleaned = !fs.existsSync(benchTmpRoot);
  const kcEval = evaluateKillCriteria(v2Scripts, axes);

  const report = {
    schema_version: 2,
    provenance: ['Static-Lint', 'Measured-Local', 'Replayed-Trace-Fixture'],
    timestamp: new Date().toISOString(),
    host: {
      platform: process.platform,
      release: os.release(),
      arch: process.arch,
      node: process.version,
      cpu_model: os.cpus()?.[0]?.model ?? 'unknown',
      logical_cores: os.cpus()?.length ?? 1,
    },
    config: { axis, runs, warmup },
    v1_baseline: {
      tag: v1Baseline.tag,
      commit: v1Baseline.commit,
      extracted_files: v1Baseline.extractedFiles,
    },
    v2_unified_available: v2Scripts.unifiedAvailable,
    tmpdir_cleaned: tmpdirCleaned,
    all_kill_criteria_passed: kcEval.all_passed && tmpdirCleaned,
    kill_criteria: kcEval.criteria,
    axes,
  };

  if (values.json) {
    const outPath = path.resolve(ROOT, values.json);
    writeLfFile(outPath, report);
  }

  if (values.format === 'json') {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatTextReport(report)}\n`);
  }

  if (values['fail-on-kc'] && !report.all_kill_criteria_passed) {
    process.exit(1);
  }
}

await main();
