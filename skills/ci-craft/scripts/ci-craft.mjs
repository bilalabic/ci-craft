#!/usr/bin/env node
// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Unified zero-dependency CI/CD decision, work-graph orchestration & <100ms diff verification CLI.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { emitCliError, isMainModule, sanitizeIdentifier } from './lib/stats.mjs';

export const CI_CRAFT_VERSION = '2.0.0';

export const CI_CRAFT_USAGE = [
  'Usage: ci-craft.mjs <plan|diagnose|orchestrate|snapshot|verify|audit|profile|tests|calc> [options]',
  '',
  'Primary v2 Closed-Loop Commands:',
  '  plan          One-shot 4-way causal ROI synthesis & simulateDagDelta counterfactual ranking',
  '  diagnose      Unified C*T*P*O inventory, static/taint findings & joined workflow DAG spine',
  '  orchestrate   Single-agent complexity gate (<=2 files or <1.5x) & Bernstein-disjoint wave compiler',
  '  snapshot      Capture deterministic baseline repository state (--root . [--git-ref HEAD] [--out file])',
  '  verify        Sub-100ms 7-guard post-edit diff verifier (--before HEAD --after . [--claims file])',
  '',
  'Standalone & Delegated Commands:',
  '  audit         Static & cross-job taint workflow auditor (--root . [--fail-on-error] [--format sarif])',
  '  profile       CI run trace & live gh/glab critical-path/retry/billing profiler',
  '  tests         6-format intra-job test timing & flake analyzer (alias: analyze-tests)',
  '  calc          Deterministic breakeven math: cache | split | bench | flake | runner | verify-report',
  '',
  'Common Options: --format json|compact|md|sarif, --help (-h), --version (-v)',
  'Exit Codes:     0 = pass/ok, 1 = CLI/input error, 2 = blocking findings or failed verify guard',
].join('\n');

const AUDIT_USAGE = [
  'Usage: ci-craft.mjs audit [--root <dir>] [--mode inventory|audit|all] [--fail-on-error]',
  '  [--use-native] [--online] [--required-checks <csv>] [--sarif-file <path>]',
  '  [--format json|compact|md|sarif] [-h]',
].join('\n');

function getFormatHint(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if ((argv[i] === '--format' && argv[i + 1] === 'md') || argv[i] === '--format=md') return 'md';
  }
  return 'json';
}

async function runDelegatedAuditCli(argv, io = {}) {
  const writeOut = io.stdout ?? ((s) => process.stdout.write(s));
  const fmtHint = getFormatHint(argv);
  if (argv.includes('-h') || argv.includes('--help')) {
    writeOut(`${AUDIT_USAGE}\n`);
    return 0;
  }

  const forwarded = [];
  let sarifFile = null;
  let rootDir = '.';
  let useNative = false;
  let online = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--required-checks') {
      if (i + 1 >= argv.length) {
        emitCliError('Option --required-checks requires a value', fmtHint);
        return 1;
      }
      i += 1;
      continue;
    }
    if (arg.startsWith('--required-checks=')) continue;
    if (arg === '--sarif-file') {
      if (i + 1 >= argv.length) {
        emitCliError('Option --sarif-file requires a value', fmtHint);
        return 1;
      }
      sarifFile = argv[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith('--sarif-file=')) {
      sarifFile = arg.slice('--sarif-file='.length);
      continue;
    }
    if (arg === '--root' && i + 1 < argv.length) rootDir = argv[i + 1];
    else if (arg.startsWith('--root=')) rootDir = arg.slice('--root='.length);
    else if (arg === '--use-native') useNative = true;
    else if (arg === '--online') online = true;
    forwarded.push(arg);
  }

  const { auditRepo, formatSarif, runAuditCli } = await import('./lib/audit-engine.mjs');
  const rc = await runAuditCli(forwarded, io);
  if (sarifFile && rc !== 1) {
    try {
      const res = await auditRepo(rootDir, 'audit', { useNative, online });
      writeFileSync(path.resolve(sarifFile), `${JSON.stringify(formatSarif(res), null, 2)}\n`, 'utf8');
    } catch (err) {
      if (io.stderr) io.stderr(`${sanitizeIdentifier(err.message, 500)}\n`);
      else emitCliError(err.message, fmtHint);
      return 1;
    }
  }
  return rc;
}

export async function runCiCraftCli(argv = process.argv.slice(2), io = {}) {
  const writeOut = io.stdout ?? ((s) => process.stdout.write(s));
  const fmtHint = getFormatHint(argv);

  if (argv.length === 0 || argv[0] === '-h' || argv[0] === '--help') {
    writeOut(`${CI_CRAFT_USAGE}\n`);
    return argv.length === 0 ? 1 : 0;
  }

  if (argv[0] === '-v' || argv[0] === '--version' || argv[0] === 'version') {
    writeOut(`${CI_CRAFT_VERSION}\n`);
    return 0;
  }

  if (argv[0] === 'help') {
    const sub = String(argv[1] ?? '').trim().toLowerCase();
    if (!sub) {
      writeOut(`${CI_CRAFT_USAGE}\n`);
      return 0;
    }
    return runCiCraftCli([sub, '--help'], io);
  }

  const sub = String(argv[0]).trim().toLowerCase();
  const rest = argv.slice(1);

  switch (sub) {
    case 'plan': {
      const { runPlanCli } = await import('./lib/causal-planner.mjs');
      return runPlanCli(rest, io);
    }
    case 'diagnose': {
      const { runDiagnoseCli } = await import('./lib/causal-planner.mjs');
      return runDiagnoseCli(rest, io);
    }
    case 'orchestrate': {
      const { runOrchestrateCli } = await import('./lib/orchestrator.mjs');
      return runOrchestrateCli(rest, io);
    }
    case 'snapshot': {
      const { runSnapshotCli } = await import('./lib/verifier.mjs');
      return runSnapshotCli(rest, io);
    }
    case 'verify': {
      const { runVerifyCliAsync } = await import('./lib/verifier.mjs');
      return runVerifyCliAsync(rest, io);
    }
    case 'audit':
      return runDelegatedAuditCli(rest, io);
    case 'profile':
    case 'profile-ci': {
      const { runProfileCli } = await import('./lib/profiler.mjs');
      return runProfileCli(rest, io);
    }
    case 'tests':
    case 'analyze-tests': {
      const { runAnalyzeCli } = await import('./lib/test-parsers.mjs');
      return runAnalyzeCli(rest, io);
    }
    case 'calc':
    case 'breakeven':
    case 'calc-breakeven': {
      const { runCalcCli } = await import('./lib/calculators.mjs');
      return runCalcCli(rest, io);
    }
    default: {
      const cleanSub = sanitizeIdentifier(argv[0], 60);
      const msg = `Unknown subcommand "${cleanSub}" (expected plan|diagnose|orchestrate|snapshot|verify|audit|profile|tests|calc)`;
      if (io.stderr) io.stderr(`${msg}\n`);
      else emitCliError(msg, fmtHint);
      return 1;
    }
  }
}

if (isMainModule(import.meta.url)) {
  const exitCode = await runCiCraftCli();
  if (exitCode !== 0) process.exit(exitCode);
}
