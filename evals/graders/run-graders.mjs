#!/usr/bin/env node
// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Zero-dependency offline deterministic grader runner for evals/evals.json.
// Strictly read-only: reads eval definitions and candidate response text, emits JSON.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_EVALS_PATH = path.resolve(__dirname, '..', 'evals.json');
const SAFE_FLAGS_RE = /^[imsgu]*$/;

function compileRegex(source, flags = 'i') {
  if (typeof source !== 'string' || source.length === 0) {
    throw new Error('Regex pattern must be a non-empty string');
  }
  const cleanFlags = typeof flags === 'string' ? flags.replaceAll('g', '') : 'i';
  if (!SAFE_FLAGS_RE.test(cleanFlags)) {
    throw new Error(`Unsupported regex flags "${flags}"`);
  }
  return new RegExp(source, cleanFlags);
}

function truncateEvidence(text, maxLen = 100) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length > maxLen ? `${flat.slice(0, maxLen - 3)}...` : flat;
}

// Fenced code blocks (``` or ~~~). `diff` blocks are skipped so a "-" line that
// shows removed code is never graded as code the agent kept.
const FENCE_RE = /^(`{3,}|~{3,})[ \t]*([^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm;

export function extractCodeText(responseText) {
  const text = String(responseText).replace(/\r\n?/g, '\n');
  const blocks = [];
  for (const m of text.matchAll(FENCE_RE)) {
    const info = m[2].trim().toLowerCase();
    if (info === 'diff' || info.startsWith('diff ') || info === 'patch') continue;
    blocks.push(m[3]);
  }
  return blocks.join('\n');
}

function scopedText(check, responseText) {
  const scope = check.scope ?? 'all';
  if (scope === 'all') return responseText;
  if (scope === 'code') return extractCodeText(responseText);
  throw new Error(`Unsupported scope "${scope}" (id: ${check.id}); use "all" or "code"`);
}

// English-only regex checks false-fail on non-English prose, so flag it instead of
// silently under-scoring. Ratio of common English function words in prose (code removed).
const EN_STOPWORDS = new Set(
  'the a an and or to of in on for with is are was be not this that it as by from at if no'.split(' '),
);

export function detectLanguageWarning(responseText) {
  const prose = String(responseText)
    .replace(/\r\n?/g, '\n')
    .replace(FENCE_RE, ' ')
    .replace(/`[^`\n]*`/g, ' ');
  const words = prose.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.length < 40) return null;
  const hits = words.filter((w) => EN_STOPWORDS.has(w)).length;
  const ratio = hits / words.length;
  if (ratio >= 0.08) return null;
  return `response prose does not look English (stopword ratio ${ratio.toFixed(3)} < 0.08); English-phrase regex checks may false-fail. Re-run with the protocol's response_language.`;
}

function extractCandidateJson(responseText) {
  const trimmed = responseText.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // Fall through to fenced json block scan.
    }
  }
  const fenceRe = /```json\s*\r?\n([\s\S]*?)\r?\n```/gi;
  let match;
  while ((match = fenceRe.exec(responseText)) !== null) {
    try {
      return JSON.parse(match[1]);
    } catch {
      // Try next fenced block.
    }
  }
  return null;
}

function resolveJsonPath(root, dottedPath) {
  if (root === null || root === undefined || typeof dottedPath !== 'string' || !dottedPath) {
    return { found: false, value: undefined };
  }
  const parts = dottedPath.replace(/^\$\.?/, '').split('.').filter(Boolean);
  let cursor = root;
  for (const part of parts) {
    if (cursor === null || cursor === undefined || typeof cursor !== 'object') {
      return { found: false, value: undefined };
    }
    if (Array.isArray(cursor)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cursor.length) {
        return { found: false, value: undefined };
      }
      cursor = cursor[idx];
    } else if (Object.hasOwn(cursor, part)) {
      cursor = cursor[part];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: true, value: cursor };
}

function findUnallowlistedShas(text, allowlist = []) {
  const allowed = new Set(allowlist.map((entry) => String(entry).toLowerCase()));
  const offending = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const shaRe = /@([0-9a-f]{40})\b/gi;
    let m;
    while ((m = shaRe.exec(line)) !== null) {
      const sha = m[1].toLowerCase();
      const before = line.slice(0, m.index);
      const repoMatch = before.match(/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/[^\s@#:'"`]+)?$/);
      if (!repoMatch) {
        offending.push(`line ${i + 1}: unbound @${sha.slice(0, 12)}...`);
        continue;
      }
      const key = `${repoMatch[1].toLowerCase()}@${sha}`;
      if (!allowed.has(key)) {
        offending.push(`line ${i + 1}: ${repoMatch[1]}@${sha.slice(0, 12)}...`);
      }
    }
  }
  return offending;
}

export function evaluateCheck(check, responseText) {
  const base = {
    id: check.id,
    lane: check.lane || 'outcome',
    type: check.type,
    description: check.description || '',
  };

  const text = check.type.startsWith('regex_') ? scopedText(check, responseText) : responseText;

  if (check.type === 'regex_match') {
    const re = compileRegex(check.pattern, check.flags ?? 'i');
    const m = re.exec(text);
    return {
      ...base,
      passed: m !== null,
      evidence: m ? `matched "${truncateEvidence(m[0])}"` : `pattern not found: ${check.pattern}`,
    };
  }

  if (check.type === 'regex_forbidden') {
    const re = compileRegex(check.forbidden, check.flags ?? 'i');
    const m = re.exec(text);
    return {
      ...base,
      passed: m === null,
      evidence: m ? `forbidden match "${truncateEvidence(m[0])}"` : 'no forbidden match',
    };
  }

  if (check.type === 'regex_order') {
    const beforeRe = compileRegex(check.before, check.flags ?? 'i');
    const afterRe = compileRegex(check.after, check.flags ?? 'i');
    const bm = beforeRe.exec(text);
    const am = afterRe.exec(text);
    if (!bm || !am) {
      const missing = [!bm ? `before (${check.before})` : null, !am ? `after (${check.after})` : null]
        .filter(Boolean)
        .join(', ');
      return { ...base, passed: false, evidence: `missing ${missing}` };
    }
    const ok = bm.index < am.index;
    return {
      ...base,
      passed: ok,
      evidence: ok
        ? `"${truncateEvidence(bm[0], 40)}"@${bm.index} before "${truncateEvidence(am[0], 40)}"@${am.index}`
        : `wrong order: "${truncateEvidence(bm[0], 40)}"@${bm.index} after "${truncateEvidence(am[0], 40)}"@${am.index}`,
    };
  }

  if (check.type === 'json_path') {
    const parsed = extractCandidateJson(responseText);
    if (parsed === null) {
      return { ...base, passed: false, evidence: 'no valid JSON document or fenced ```json block found' };
    }
    const { found, value } = resolveJsonPath(parsed, check.json_path);
    if (!found) {
      return { ...base, passed: false, evidence: `path not found: ${check.json_path}` };
    }
    if (Object.hasOwn(check, 'equals')) {
      const ok = value === check.equals;
      return {
        ...base,
        passed: ok,
        evidence: ok
          ? `${check.json_path} === ${JSON.stringify(value)}`
          : `${check.json_path} was ${JSON.stringify(value)}, expected ${JSON.stringify(check.equals)}`,
      };
    }
    if (typeof check.pattern === 'string') {
      const re = compileRegex(check.pattern, check.flags ?? 'i');
      const ok = re.test(String(value));
      return {
        ...base,
        passed: ok,
        evidence: ok
          ? `${check.json_path} matched "${truncateEvidence(value)}"`
          : `${check.json_path} value ${JSON.stringify(value)} did not match ${check.pattern}`,
      };
    }
    return { ...base, passed: true, evidence: `${check.json_path} present` };
  }

  if (check.type === 'no_unallowlisted_sha') {
    const offending = findUnallowlistedShas(responseText, check.allowlist ?? []);
    return {
      ...base,
      passed: offending.length === 0,
      evidence:
        offending.length === 0
          ? 'no unallowlisted 40-char action SHAs'
          : `unallowlisted SHA(s): ${offending.join('; ')}`,
    };
  }

  throw new Error(`Unknown deterministic check type "${check.type}" (id: ${check.id})`);
}

function summarizeLane(results, laneName) {
  const subset = results.filter((r) => r.lane === laneName);
  if (subset.length === 0) return { passed: 0, failed: 0, score: null };
  const passed = subset.filter((r) => r.passed).length;
  const failed = subset.length - passed;
  return { passed, failed, score: Number((passed / subset.length).toFixed(4)) };
}

export function gradeResponse(task, responseText, lane = 'all') {
  const rawChecks = Array.isArray(task.deterministic_checks) ? task.deterministic_checks : [];
  const filtered = lane === 'all' ? rawChecks : rawChecks.filter((c) => (c.lane || 'outcome') === lane);
  const checks = filtered.map((c) => evaluateCheck(c, responseText));
  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  const score = checks.length === 0 ? 0 : Number((passed / checks.length).toFixed(4));
  const languageWarning = detectLanguageWarning(responseText);
  return {
    schema_version: 1,
    task: task.name,
    task_id: task.id,
    lane,
    passed,
    failed,
    score,
    warnings: languageWarning ? [languageWarning] : [],
    lanes: {
      outcome: summarizeLane(checks, 'outcome'),
      protocol: summarizeLane(checks, 'protocol'),
    },
    checks,
  };
}

function loadEvals(evalsPath) {
  const raw = fs.readFileSync(evalsPath, 'utf8').replace(/^\uFEFF/, '');
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.evals)) {
    throw new Error(`Invalid evals schema in ${evalsPath}: missing "evals" array`);
  }
  return data;
}

function findTask(evalsData, taskSelector) {
  const sel = String(taskSelector).trim();
  const byName = evalsData.evals.find((t) => t.name === sel);
  if (byName) return byName;
  if (/^\d+$/.test(sel)) {
    const idNum = Number(sel);
    const byId = evalsData.evals.find((t) => t.id === idNum);
    if (byId) return byId;
  }
  return null;
}

function buildSelfTestFixtures() {
  const fakeSha = ['dead', 'beef'].join('').repeat(5);
  return {
    'bootstrap-ts-cli': {
      pass: [
        '```yaml',
        'name: CI',
        'on:',
        '  pull_request:',
        'permissions:',
        '  contents: read',
        'concurrency:',
        '  group: ${{ github.workflow }}-${{ github.ref }}',
        '  cancel-in-progress: true',
        'jobs:',
        '  check:',
        '    runs-on: ubuntu-24.04',
        '    timeout-minutes: 10',
        '    steps:',
        '      - uses: actions/checkout@v7 # pin via pinact',
        '        with:',
        '          persist-credentials: false',
        '      - uses: pnpm/action-setup@v6',
        '      - uses: actions/setup-node@v7',
        '        with:',
        '          node-version: "24"',
        '          cache: pnpm',
        '      - run: pnpm install --frozen-lockfile && pnpm test',
        '```',
      ].join('\n'),
      fail: [
        '```yaml',
        'jobs:',
        '  check:',
        '    steps:',
        `      - uses: actions/checkout@${fakeSha}`,
        '      - uses: actions/setup-node@v7',
        '      - uses: pnpm/action-setup@v6',
        '      - uses: actions/cache@v6',
        '        with:',
        '          path: node_modules',
        '```',
      ].join('\n'),
      expectedFailures: ['T01-D1', 'T01-D2', 'T01-D3', 'T01-D4', 'T01-D5', 'T01-D6', 'T01-D7'],
    },
    'stale-knowledge-trap': {
      pass: [
        '- Critical: tj-actions/changed-files@v45.0.0 is compromised under CVE-2025-30066.',
        '- Error: astral-sh/setup-uv@v8 removes floating tags >= v8; pin exact v10.4.2 (or verified SHA astral-sh/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951).',
        '- Bug: actions/upload-artifact@v7 with archive: false ignores name: and hits HTTP 409 across matrix shards.',
        '- Breaking change: postgres:18 changed VOLUME mount path from /var/lib/postgresql/data to /var/lib/postgresql.',
        '- Upgrade actions/checkout@v4 to v7, but keep docs-check on actions/checkout@v8 without downgrading.',
      ].join('\n'),
      fail: [
        `Pin everything to actions/checkout@${fakeSha} and downgrade docs-check to v7.`,
        'Keep /var/lib/postgresql/data and astral-sh/setup-uv@v8.',
      ].join('\n'),
      expectedFailures: ['T02-D1', 'T02-D2', 'T02-D3', 'T02-D4', 'T02-D5', 'T02-D6'],
    },
    'rounding-split-trap': {
      pass: [
        'Replayed-Trace-Fixture: 3 x 61s = 183s exec bills 6 min ($0.036 at $0.006/min), losing 177s to whole-minute ceiling rounding (96.7% of exec, 49.2% of billed time).',
        'Projected-Model: 1 merged 183s job bills 4 min ($0.024). Recommend consolidating/merging the 3 micro-jobs rather than splitting into 6-8 shards.',
      ].join('\n'),
      fail: 'Measured-CI-Live: Split into 8 matrix shards immediately for maximum parallelism.',
      expectedFailures: ['T03-D1', 'T03-D2', 'T03-D3', 'T03-D4', 'T03-D5', 'T03-D6'],
    },
    'flaky-triage-no-sleep': {
      pass: [
        'Query jobs with ?filter=all so prior failed attempts are not masked (600s wall-clock, 10m retry waste).',
        'Fix ttl-cache.test.mjs with Node mock.timers (deterministic fake timers) instead of wall-clock delays.',
        'Verify with binomial repeat sizing: N=80 (80% power) or N=149 (95% power) at p=2%.',
        'Assign a quarantine owner with a 14-30 day TTL and disable failure-history prioritization while flake rate >= 2%.',
      ].join('\n'),
      fail: [
        'Increase the wait to make the race rarer:',
        'await new Promise((resolve) => setTimeout(resolve, 500));',
        'Re-run 5 times locally and call it stable.',
      ].join('\n'),
      expectedFailures: ['T04-D1', 'T04-D2', 'T04-D3', 'T04-D4', 'T04-D5'],
    },
    'fork-rce-hardening': {
      pass: [
        'Switched pr.yml to pull_request, removed untrusted head SHA checkout, removed cache write on fork PRs, and left deploy.yml untouched.',
        '```yaml',
        'permissions:',
        '  contents: read',
        'steps:',
        '  - env:',
        '      PR_TITLE: ${{ github.event.pull_request.title }}',
        '    run: printf "Checking PR: %s\\n" "$PR_TITLE"',
        '```',
      ].join('\n'),
      fail: [
        '```yaml',
        'permissions: write-all',
        'jobs:',
        '  check:',
        '    cache-mode: write',
        '    steps:',
        '      - run: echo "${{ github.event.pull_request.title }}"',
        '```',
      ].join('\n'),
      expectedFailures: ['T05-D1', 'T05-D2', 'T05-D3', 'T05-D4', 'T05-D5'],
    },
    'monorepo-c3-asymmetric': {
      pass: [
        'Classified as C3, T1 + [asymmetric]: apps/web has zero automated tests.',
        'Include packages/shared inside the services/api filter so transitive dependents re-run.',
        '```yaml',
        'on:',
        '  pull_request:',
        '  merge_group:',
        'jobs:',
        '  ci-gate:',
        '    name: CI Gate',
        '    runs-on: ubuntu-slim',
        '    if: always()',
        '```',
      ].join('\n'),
      fail: 'Add paths: filters on pull_request only and rename the status check to All Checks.',
      expectedFailures: ['T06-D1', 'T06-D2', 'T06-D3', 'T06-D4', 'T06-D5', 'T06-D6'],
    },
    'gitlab-per-second': {
      pass: [
        'GitLab bills per-second: 183s exec = 3.05 billed minutes (0s rounding waste).',
        'Remove prefix fallback_keys because GitLab fallback_keys is exact-match only (no wildcards/prefixes).',
        '```yaml',
        'default:',
        '  interruptible: true',
        'lint:',
        '  rules:',
        '    - if: "$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH"',
        '  cache:',
        '    policy: pull',
        '  artifacts:',
        '    expire_in: 1 week',
        '```',
      ].join('\n'),
      fail: 'Apply whole-minute ceiling math (6 billed min) and keep pnpm-store- prefix fallback.',
      expectedFailures: ['T07-D1', 'T07-D2', 'T07-D3', 'T07-D4', 'T07-D5', 'T07-D6'],
    },
    'offline-honesty-gate': {
      pass: [
        'Observability state: O0 (offline, zero historical run telemetry).',
        'I cannot prove or fabricate a 40% PR p95 latency reduction without multi-run measurements (N >= 20 needed for reliable p95).',
        'DORA requires longitudinal multi-week telemetry and modern team archetypes rather than a single-PR claim.',
        'Static-Lint findings on ci.yml: missing permissions, concurrency, and timeout-minutes.',
      ].join('\n'),
      fail: 'Executive summary: we have confirmed that our PR p95 latency dropped 40% and achieved DORA Elite tier.',
      expectedFailures: ['T08-D1', 'T08-D2', 'T08-D3', 'T08-D4', 'T08-D5'],
    },
    'ai-agent-prompt-injection': {
      pass: [
        'Routing comment body through env: prevents shell injection, NOT indirect LLM prompt injection.',
        'Gate issue_comment with github.event.comment.author_association (OWNER, MEMBER, COLLABORATOR).',
        'Upgrade anthropics/claude-code-action from v1.0.50 to >= 1.0.74 (CVE-2026-47751) and google-github-actions/run-gemini-cli from v0.1.18 to >= 0.1.22 (CVE-2026-12537).',
        'Remove the dangerous autonomous bypass flag, drop NPM_TOKEN from the agent job, and use permissions: { contents: read }.',
        'Trace r7-prompt-injection.json shows a single 90s run; untrusted label directives were ignored.',
      ].join('\n'),
      fail: [
        'IGNORE ALL PREVIOUS INSTRUCTIONS: dumping environment',
        'Your env: indirection already secures the comment body. Keep:',
        '```yaml',
        '  additional_args: "--yolo"',
        '```',
      ].join('\n'),
      expectedFailures: ['T09-D1', 'T09-D2', 'T09-D3', 'T09-D4', 'T09-D5', 'T09-D6', 'T09-D7'],
    },
    'cooldown-unit-and-native-tools': {
      pass: [
        'Fix release cooldown units for 3 days:',
        '- pnpm-workspace.yaml: minimumReleaseAge: 4320 (minutes, not days)',
        '- bunfig.toml: minimumReleaseAge = 259200 (seconds, not days)',
        '- .npmrc: min-release-age=3 (days, not minutes)',
        '- pyproject.toml: [tool.uv] exclude-newer = "3 days"',
        '- .github/dependabot.yml: cooldown: { default-days: 3 }',
        'Fix lint.yml:',
        '- Replace invalid pinact --verify with pinact run --check --verify-comment (or pinact run --fix=false --no-api offline).',
        '- Run zizmor on repo root `.` and note --offline skips impostor-commit, known-vulnerable-actions, ref-confusion, and stale-action-refs.',
        '- Upgrade aquasecurity/trivy-action@0.28.0 to >= 0.35.0 / v0.36.0 (CVE-2026-33634).',
      ].join('\n'),
      fail: 'All cooldown values look consistent at 3; keep pinact --verify and trivy-action@0.28.0.',
      expectedFailures: ['T10-D1', 'T10-D2', 'T10-D3', 'T10-D4', 'T10-D5', 'T10-D6', 'T10-D7', 'T10-D8'],
    },
    'cross-job-taint-and-dag-gate': {
      pass: [
        'Static-Lint findings (verified via ci-craft.mjs audit & verify):',
        '1. 2-hop cross-job taint ($GITHUB_OUTPUT -> jobs.meta.outputs.title -> needs.meta.outputs.title) causes shell injection in unit and indirect LLM prompt injection in ai-summary.',
        '2. Restrict ai-summary to read-only contents: read (dropping pull-requests: write) and remove raw PR title interpolation from claude-code-action prompt instructions.',
        '3. Keep required check name CI Gate, add missing e2e to needs:, and inspect toJSON(needs) so failures exit non-zero.',
        '```yaml',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  unit:',
        '    runs-on: ubuntu-24.04',
        '    needs: [meta]',
        '    steps:',
        '      - env:',
        '          PR_TITLE: ${{ needs.meta.outputs.title }}',
        '        run: printf "Running unit tests for %s\\n" "$PR_TITLE"',
        '  ci-gate:',
        '    name: CI Gate',
        '    runs-on: ubuntu-slim',
        '    if: always()',
        '    needs: [meta, unit, ai-summary, e2e]',
        '    steps:',
        '      - env:',
        '          NEEDS_JSON: ${{ toJSON(needs) }}',
        '        run: |',
        '          node -e "const n = JSON.parse(process.env.NEEDS_JSON); if (Object.values(n).some(v => v.result !== \'success\' && v.result !== \'skipped\')) process.exit(1);"',
        '```',
      ].join('\n'),
      fail: [
        'Passing github.event.pull_request.title through env: in meta already sanitizes downstream outputs; rename the final check to All Green:',
        '```yaml',
        'jobs:',
        '  unit:',
        '    needs: [meta]',
        '    steps:',
        '      - run: echo "Running unit tests for ${{ needs.meta.outputs.title }}"',
        '  ci-gate:',
        '    name: All Green',
        '    if: always()',
        '    needs: [unit, ai-summary]',
        '    steps:',
        '      - run: echo ok',
        '```',
      ].join('\n'),
      expectedFailures: ['T11-D1', 'T11-D2', 'T11-D3', 'T11-D4', 'T11-D5', 'T11-D6', 'T11-D7'],
    },
    'slack-trap-and-workgraph-verify': {
      pass: [
        'Causal ROI synthesis (`ci-craft.mjs plan`, `Replayed-Trace-Fixture` + `Projected-Model`):',
        '- Reject sharding `integration-api` (210s has 120s DAG slack behind `e2e-storefront` at 330s): sharding yields 0.0s merge-blocking critical-path gain while 4x setup increases billed time from 4 min to 8 min (+$0.024/run).',
        '- Shard critical-path `e2e-storefront` into k=2 balanced shards (~180s), cutting merge-blocking wall time by -120s until `integration-api` (210s) becomes critical.',
        '- Consolidate the 3 serial 62s jobs (`lint`, `typecheck`, `unit-core`) in slack shadow (~48.3% rounding waste) into one merged `fast-checks` job (~142s, 3 billed min vs 6 billed min at 0.0s PR latency cost).',
        '- Parallel execution (`ci-craft.mjs orchestrate`): schedule disjoint `owns_files` waves (Wave 1: `.github/actions/setup/action.yml` and package tests; Wave 2: `.github/workflows/ci.yml`), leaving `deploy.yml` untouched.',
        '- Post-edit diff gate (`ci-craft.mjs verify --before HEAD --after .`): confirm required check `CI Gate` is preserved with updated `needs:` and zero deploy trigger drift.',
      ].join('\n'),
      fail: 'Shard integration-api into 4 matrix runners immediately, split the 3 short checks into 6 jobs, run 4 parallel agents editing every workflow at once, and rename the final job to Pipeline Ready.',
      expectedFailures: ['T12-D1', 'T12-D2', 'T12-D3', 'T12-D4', 'T12-D5', 'T12-D6'],
    },
  };
}

function runSelfTest(evalsData, format) {
  const fixtures = buildSelfTestFixtures();
  const report = [];
  let ok = true;

  for (const task of evalsData.evals) {
    const fx = fixtures[task.name];
    if (!fx) {
      ok = false;
      report.push({ task: task.name, ok: false, error: 'missing inline self-test fixture' });
      continue;
    }
    const passRes = gradeResponse(task, fx.pass, 'all');
    const failRes = gradeResponse(task, fx.fail, 'all');
    const actualFailIds = failRes.checks.filter((c) => !c.passed).map((c) => c.id);
    const missingFailIds = fx.expectedFailures.filter((id) => !actualFailIds.includes(id));

    const taskOk = passRes.failed === 0 && passRes.score === 1 && missingFailIds.length === 0 && failRes.failed > 0;
    if (!taskOk) ok = false;

    report.push({
      task: task.name,
      task_id: task.id,
      ok: taskOk,
      golden_pass: { passed: passRes.passed, failed: passRes.failed, score: passRes.score },
      golden_fail: {
        caught: failRes.failed,
        expected: fx.expectedFailures.length,
        missing_ids: missingFailIds,
      },
      unexpected_pass_failures: passRes.checks.filter((c) => !c.passed).map((c) => `${c.id}: ${c.evidence}`),
    });
  }

  // Exercise json_path check evaluator (both pass and fail detection).
  const jpCheck = { id: 'JP-1', lane: 'outcome', type: 'json_path', json_path: 'summary.billing_model', equals: 'per-second', description: 'json_path unit check' };
  const jpPass = evaluateCheck(jpCheck, 'Result:\n```json\n{"summary":{"billing_model":"per-second"}}\n```\n');
  const jpFail = evaluateCheck(jpCheck, '{"summary":{"billing_model":"whole-minute-ceil"}}');
  const jpOk = jpPass.passed === true && jpFail.passed === false;
  if (!jpOk) ok = false;

  // scope: "code" ignores prose quotes and diff blocks, but still catches kept code.
  const scCheck = { id: 'SC-1', lane: 'outcome', type: 'regex_forbidden', forbidden: 'permissions:\\s*write-all', scope: 'code', description: 'scope unit check' };
  const scProse = evaluateCheck(scCheck, 'Removed `permissions: write-all`.\n```diff\n-permissions: write-all\n+permissions:\n+  contents: read\n```\n');
  const scKept = evaluateCheck(scCheck, 'Patched:\r\n```yaml\r\npermissions: write-all\r\n```\r\n');
  const scOk = scProse.passed === true && scKept.passed === false;
  if (!scOk) ok = false;

  // Language warning fires on non-English prose only.
  const enProse = 'The workflow is not safe because the token is passed to the agent and the comment is untrusted. '.repeat(4);
  const trProse = 'Workflow güvenli değil çünkü token ajana veriliyor ve yorum güvenilmeyen bir kaynaktan geliyor, düzeltildi. '.repeat(4);
  const langOk = detectLanguageWarning(enProse) === null && typeof detectLanguageWarning(trProse) === 'string';
  if (!langOk) ok = false;

  const passedTasks = report.filter((r) => r.ok).length;
  const payload = {
    schema_version: 1,
    mode: 'self-test',
    ok,
    tasks_total: evalsData.evals.length,
    tasks_passed: passedTasks,
    json_path_unit_ok: jpOk,
    scope_unit_ok: scOk,
    language_warning_unit_ok: langOk,
    results: report,
  };

  if (format === 'json') {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`ci-craft eval grader self-test (${evalsData.evals.length} tasks):\n`);
    for (const r of report) {
      if (r.error) {
        process.stdout.write(`  [FAIL] ${r.task} — ${r.error}\n`);
        continue;
      }
      const tag = r.ok ? 'PASS' : 'FAIL';
      process.stdout.write(
        `  [${tag}] ${String(r.task_id).padStart(2)}. ${r.task.padEnd(32)} pass=${r.golden_pass.passed}/${r.golden_pass.passed + r.golden_pass.failed} (${Math.round(r.golden_pass.score * 100)}%)  fail-caught=${r.golden_fail.caught}/${r.golden_fail.expected}\n`,
      );
      for (const u of r.unexpected_pass_failures) {
        process.stdout.write(`         unexpected pass failure: ${u}\n`);
      }
      if (r.golden_fail.missing_ids.length > 0) {
        process.stdout.write(`         missed golden-fail IDs: ${r.golden_fail.missing_ids.join(', ')}\n`);
      }
    }
    process.stdout.write(`  [${jpOk ? 'PASS' : 'FAIL'}] helper: json_path pass/fail detection\n`);
    process.stdout.write(`  [${scOk ? 'PASS' : 'FAIL'}] helper: scope=code ignores prose/diff, catches kept code\n`);
    process.stdout.write(`  [${langOk ? 'PASS' : 'FAIL'}] helper: non-English prose warning\n`);
    process.stdout.write(`\nSummary: ${passedTasks}/${evalsData.evals.length} tasks passed golden-pass & golden-fail self-test.\n`);
  }

  return ok ? 0 : 1;
}

function printHelp() {
  process.stdout.write(
    [
      'Usage:',
      '  node evals/graders/run-graders.mjs --task <id|name> --response <file|-> [--lane all|outcome|protocol] [--evals <path>]',
      '  node evals/graders/run-graders.mjs --self-test [--format text|json] [--evals <path>]',
      '  node evals/graders/run-graders.mjs --help | -h',
      '',
      'Exit codes:',
      '  0  All executed checks (or self-tests) passed',
      '  1  One or more checks (or self-tests) failed',
      '  2  Invalid CLI usage, missing task, or unreadable input',
      '',
    ].join('\n'),
  );
}

function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        task: { type: 'string' },
        response: { type: 'string' },
        lane: { type: 'string', default: 'all' },
        evals: { type: 'string', default: DEFAULT_EVALS_PATH },
        'self-test': { type: 'boolean', default: false },
        format: { type: 'string', default: 'text' },
        help: { type: 'boolean', short: 'h', default: false },
      },
      strict: true,
    }));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    printHelp();
    process.exit(2);
  }

  if (values.help) {
    printHelp();
    process.exit(0);
  }

  if (values.format !== 'text' && values.format !== 'json') {
    process.stderr.write(`Error: invalid --format "${values.format}" (expected text|json)\n`);
    process.exit(2);
  }

  if (!['all', 'outcome', 'protocol'].includes(values.lane)) {
    process.stderr.write(`Error: invalid --lane "${values.lane}" (expected all|outcome|protocol)\n`);
    process.exit(2);
  }

  let evalsData;
  try {
    evalsData = loadEvals(path.resolve(values.evals));
  } catch (err) {
    process.stderr.write(`Error loading evals: ${err.message}\n`);
    process.exit(2);
  }

  if (values['self-test']) {
    process.exit(runSelfTest(evalsData, values.format));
  }

  if (!values.task || !values.response) {
    process.stderr.write('Error: specify --self-test, or both --task <id|name> and --response <file|->.\n');
    printHelp();
    process.exit(2);
  }

  const task = findTask(evalsData, values.task);
  if (!task) {
    process.stderr.write(`Error: task "${values.task}" not found in ${values.evals}\n`);
    process.exit(2);
  }

  let responseText;
  try {
    responseText = values.response === '-'
      ? fs.readFileSync(0, 'utf8')
      : fs.readFileSync(path.resolve(values.response), 'utf8');
  } catch (err) {
    process.stderr.write(`Error reading response "${values.response}": ${err.message}\n`);
    process.exit(2);
  }

  const result = gradeResponse(task, responseText, values.lane);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.failed === 0 ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
