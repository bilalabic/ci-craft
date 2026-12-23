// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Runtime H2 section parser & priority-knapsack reference context slicer (zero hardcoded line numbers).

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBoundedText, toPosix } from './stats.mjs';

const DEFAULT_REFS_DIR = fileURLToPath(new URL('../../references', import.meta.url));
const CATALOG_CACHE = new Map();

const FILE_PREFIXES = new Map([
  ['platform-baseline.md', 'PB'],
  ['testing-strategy.md', 'TS'],
  ['gha-patterns.md', 'GP'],
  ['gitlab-and-other-ci.md', 'GL'],
  ['stack-tier1.md', 'S1'],
  ['stack-tier2.md', 'S2'],
  ['mobile-ci.md', 'MB'],
  ['metrics-and-reporting.md', 'MR'],
]);

const FILE_ORDER = [
  'platform-baseline.md',
  'testing-strategy.md',
  'gha-patterns.md',
  'gitlab-and-other-ci.md',
  'stack-tier1.md',
  'stack-tier2.md',
  'mobile-ci.md',
  'metrics-and-reporting.md',
];

const TAINT_AI_RE = /\btaint\b|\bcomposite\s+safety\b|\bai\s+triggers?\b/i;
const hint = (file, match, fallbackIndex, weight) => ({ file, match, fallbackIndex, weight });

export const RULE_SLICE_HINTS = {
  'GHA-EXPR-INJECTION': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-GITHUB-ENV-INJECTION': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-PULL-REQUEST-TARGET': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-ISSUE-COMMENT-UNSAFE': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-WORKFLOW-RUN-ARTIFACT': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-AI-AGENT-UNSAFE': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-TAINT-STEP-OUTPUT': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-TAINT-NEEDS-OUTPUT': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-TAINT-CALL-INPUT': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-TAINT-AI-PROMPT': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-ENV-SHELL-EXEC': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 100)],
  'GHA-LOW-TRUST-CACHE-WRITE': [
    hint('references/gha-patterns.md', /split cache|buildx/i, 4, 95),
    hint('references/platform-baseline.md', /cache v2/i, 3, 75),
  ],
  'GHA-CVE-TJ-ACTIONS': [hint('references/platform-baseline.md', /advisories|sunsets/i, 4, 95)],
  'GHA-CVE-KNOWN-ACTIONS': [hint('references/platform-baseline.md', /advisories|sunsets/i, 4, 95)],
  'GHA-CVE-NX-CACHE': [hint('references/platform-baseline.md', /advisories|sunsets/i, 4, 95)],
  'GHA-DELETED-CATCHPOINT': [hint('references/platform-baseline.md', /advisories|sunsets/i, 4, 90)],
  'GHA-SUNSET-RUNNER': [hint('references/platform-baseline.md', /advisories|sunsets/i, 4, 90)],
  'GHA-ARCHIVED-ACTION': [hint('references/platform-baseline.md', /advisories|sunsets/i, 4, 82)],
  'GHA-INACTIVE-EARTHLY': [hint('references/platform-baseline.md', /advisories|sunsets/i, 4, 82)],
  'GHA-UNPINNED-ACTION': [hint('references/platform-baseline.md', /action majors/i, 1, 88)],
  'GHA-OUTDATED-CORE-ACTION': [hint('references/platform-baseline.md', /action majors/i, 1, 85)],
  'GHA-ARTIFACT-ARCHIVE-FALSE': [hint('references/gha-patterns.md', /build-once|test-many/i, 2, 86)],
  'GHA-SETUP-UV-FLOATING': [
    hint('references/platform-baseline.md', /action majors/i, 1, 88),
    hint('references/stack-tier1.md', /python|setup-uv/i, 3, 72),
  ],
  'GHA-STATIC-PUBLISH-TOKEN': [hint('references/platform-baseline.md', /oidc|cooldown/i, 5, 90)],
  'PKG-COOLDOWN-UNIT-TRAP': [hint('references/platform-baseline.md', /oidc|cooldown/i, 5, 90)],
  'GHA-NO-PERMISSIONS': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 88)],
  'GHA-CHECKOUT-PERSIST-CREDS': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 84)],
  'GHA-SECRETS-INHERIT': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 88)],
  'GHA-MISSING-LOCAL-USES': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 88)],
  'GHA-CALL-CYCLE': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 92)],
  'GHA-DUPLICATE-KEY': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 88)],
  'GHA-DAG-DANGLING-NEEDS': [hint('references/gha-patterns.md', /path filter|fail-closed|gate/i, 3, 92)],
  'GHA-DAG-CYCLE': [hint('references/gha-patterns.md', /path filter|fail-closed|gate/i, 3, 95)],
  'GHA-DAG-UNREACHABLE': [hint('references/gha-patterns.md', /path filter|fail-closed|gate/i, 3, 80)],
  'GHA-GATE-INCOMPLETE': [hint('references/gha-patterns.md', /path filter|fail-closed|gate/i, 3, 92)],
  'GHA-GATE-VACUOUS': [hint('references/gha-patterns.md', /path filter|fail-closed|gate/i, 3, 95)],
  'GHA-GATE-SKIP-HANG': [hint('references/gha-patterns.md', /path filter|fail-closed|gate/i, 3, 86)],
  'GHA-MISSING-PR-PERM': [hint('references/gha-patterns.md', /path filter|fail-closed|gate/i, 3, 85)],
  'GHA-NO-CONCURRENCY': [hint('references/gha-patterns.md', /merge queue/i, 1, 80)],
  'GHA-NO-TIMEOUT': [hint('references/gha-patterns.md', /merge queue/i, 1, 80)],
  'GHA-SERIAL-CHAIN': [hint('references/gha-patterns.md', /build-once|test-many/i, 2, 78)],
  'GHA-FULL-CLONE': [hint('references/gha-patterns.md', /path filter|fail-closed/i, 3, 74)],
  'GHA-RETIRED-RUNNER': [hint('references/platform-baseline.md', /hosted runners|usd\/min/i, 2, 90)],
  'GHA-DEPRECATED-RUNNER': [hint('references/platform-baseline.md', /hosted runners|usd\/min/i, 2, 82)],
  'GHA-UBUNTU-SLIM-LIMIT': [hint('references/platform-baseline.md', /hosted runners|usd\/min/i, 2, 90)],
  'GHA-CACHE-THRASH': [hint('references/gha-patterns.md', /split cache|buildx/i, 4, 82)],
  'GHA-SERVICE-PG-BUGS': [hint('references/stack-tier1.md', /docker|postgres/i, 5, 86)],
  'GHA-GRADLE-LICENSE': [hint('references/stack-tier2.md', /jvm|gradle/i, 1, 84)],
  'GL-NO-NEEDS-DAG': [hint('references/gitlab-and-other-ci.md', /primitives|per-second/i, 1, 86)],
  'GL-NO-INTERRUPTIBLE': [hint('references/gitlab-and-other-ci.md', /primitives|per-second/i, 1, 84)],
  'GL-CACHE-NO-KEY-FILES': [hint('references/gitlab-and-other-ci.md', /primitives|per-second/i, 1, 84)],
  'GL-ARTIFACT-NO-EXPIRE': [hint('references/gitlab-and-other-ci.md', /primitives|per-second/i, 1, 78)],
  'GL-CACHE-PULL-PUSH': [hint('references/gitlab-and-other-ci.md', /hardened|template/i, 2, 82)],
  'GL-NO-RULES-CHANGES': [hint('references/gitlab-and-other-ci.md', /hardened|template/i, 2, 82)],
  'GL-DAG-CYCLE': [hint('references/gitlab-and-other-ci.md', /primitives|per-second/i, 1, 95)],
  'GL-DAG-DANGLING-NEEDS': [hint('references/gitlab-and-other-ci.md', /primitives|per-second/i, 1, 92)],
  'GL-DUPLICATE-KEY': [hint('references/gitlab-and-other-ci.md', /hardened|template/i, 2, 88)],
};

const TAG_SLICE_HINTS = {
  SHARD: [hint('references/testing-strategy.md', /sharding|timing reports/i, 3, 84)],
  SPLIT: [hint('references/testing-strategy.md', /sharding|timing reports/i, 3, 84)],
  'SHARD-PLAYWRIGHT-JS': [
    hint('references/testing-strategy.md', /sharding|timing reports/i, 3, 86),
    hint('references/stack-tier1.md', /js\s*\/\s*ts|node\.js/i, 2, 76),
  ],
  FLAKE: [hint('references/testing-strategy.md', /flake|sprt|pass\^k/i, 4, 88)],
  SPRT: [hint('references/testing-strategy.md', /flake|sprt|pass\^k/i, 4, 88)],
  RETRY: [hint('references/testing-strategy.md', /flake|sprt|pass\^k/i, 4, 85)],
  CONSOLIDATE: [
    hint('references/gha-patterns.md', /build-once|test-many/i, 2, 84),
    hint('references/metrics-and-reporting.md', /causal spine|slack|economics/i, 2, 78),
  ],
  'SLACK-SHADOW': [
    hint('references/metrics-and-reporting.md', /causal spine|slack|economics/i, 2, 84),
    hint('references/gha-patterns.md', /build-once|test-many/i, 2, 78),
  ],
  'MERGE-QUEUE': [hint('references/gha-patterns.md', /merge queue/i, 1, 82)],
  'PATH-FILTER': [hint('references/gha-patterns.md', /path filter|fail-closed/i, 3, 86)],
  'CI-GATE': [hint('references/gha-patterns.md', /path filter|fail-closed|gate/i, 3, 86)],
  'MONOREPO-GATE': [hint('references/gha-patterns.md', /path filter|fail-closed|gate/i, 3, 86)],
  CACHE: [
    hint('references/gha-patterns.md', /split cache|buildx/i, 4, 82),
    hint('references/platform-baseline.md', /cache v2/i, 3, 72),
  ],
  RUNNER: [hint('references/platform-baseline.md', /hosted runners|usd\/min/i, 2, 82)],
  'RUNNER-RIGHTSIZE': [hint('references/platform-baseline.md', /hosted runners|usd\/min/i, 2, 82)],
  TAINT: [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 95)],
  'AI-AGENT': [hint('references/gha-patterns.md', TAINT_AI_RE, 5, 95)],
  'BOOTSTRAP-TESTS': [hint('references/testing-strategy.md', /test shape|coverage|mutation/i, 1, 82)],
  COVERAGE: [hint('references/testing-strategy.md', /test shape|coverage|mutation/i, 1, 74)],
  MUTATION: [hint('references/testing-strategy.md', /test shape|coverage|mutation/i, 1, 74)],
  DB: [hint('references/testing-strategy.md', /ephemeral databases|tiers/i, 2, 78)],
  JS: [hint('references/stack-tier1.md', /js\s*\/\s*ts|node\.js/i, 2, 68)],
  TS: [hint('references/stack-tier1.md', /js\s*\/\s*ts|node\.js/i, 2, 68)],
  JAVASCRIPT: [hint('references/stack-tier1.md', /js\s*\/\s*ts|node\.js/i, 2, 68)],
  TYPESCRIPT: [hint('references/stack-tier1.md', /js\s*\/\s*ts|node\.js/i, 2, 68)],
  NODE: [hint('references/stack-tier1.md', /js\s*\/\s*ts|node\.js/i, 2, 68)],
  PYTHON: [hint('references/stack-tier1.md', /python|setup-uv/i, 3, 68)],
  RUST: [hint('references/stack-tier1.md', /rust|go/i, 4, 68)],
  GO: [hint('references/stack-tier1.md', /rust|go/i, 4, 68)],
  GOLANG: [hint('references/stack-tier1.md', /rust|go/i, 4, 68)],
  DOCKER: [hint('references/stack-tier1.md', /docker|postgres/i, 5, 70)],
  POSTGRES: [hint('references/stack-tier1.md', /docker|postgres/i, 5, 72)],
  JVM: [hint('references/stack-tier2.md', /jvm|gradle|maven/i, 1, 68)],
  JAVA: [hint('references/stack-tier2.md', /jvm|gradle|maven/i, 1, 68)],
  KOTLIN: [hint('references/stack-tier2.md', /jvm|gradle|maven/i, 1, 68)],
  GRADLE: [hint('references/stack-tier2.md', /jvm|gradle|maven/i, 1, 70)],
  MAVEN: [hint('references/stack-tier2.md', /jvm|gradle|maven/i, 1, 68)],
  DOTNET: [hint('references/stack-tier2.md', /\.net|c#/i, 2, 68)],
  CSHARP: [hint('references/stack-tier2.md', /\.net|c#/i, 2, 68)],
  RUBY: [hint('references/stack-tier2.md', /ruby|rails/i, 3, 68)],
  RAILS: [hint('references/stack-tier2.md', /ruby|rails/i, 3, 68)],
  ANDROID: [hint('references/mobile-ci.md', /android|kvm/i, 1, 72)],
  IOS: [hint('references/mobile-ci.md', /ios|apple silicon/i, 2, 72)],
  MACOS: [hint('references/mobile-ci.md', /ios|apple silicon/i, 2, 72)],
  WINDOWS: [hint('references/mobile-ci.md', /windows/i, 3, 70)],
  GITLAB: [hint('references/gitlab-and-other-ci.md', /primitives|per-second/i, 1, 76)],
  VERIFY: [hint('references/metrics-and-reporting.md', /diff gate|verify|statistical/i, 3, 78)],
  CLAIMS: [hint('references/metrics-and-reporting.md', /provenance/i, 1, 76)],
  PROVENANCE: [hint('references/metrics-and-reporting.md', /provenance/i, 1, 76)],
  REPORT: [hint('references/metrics-and-reporting.md', /audit template/i, 4, 72)],
};

function derivePrefix(fileName, usedPrefixes) {
  if (FILE_PREFIXES.has(fileName)) return FILE_PREFIXES.get(fileName);
  const stem = fileName.replace(/\.md$/i, '').replace(/[^A-Za-z0-9]+/g, ' ').trim();
  const parts = stem.split(/\s+/).filter(Boolean);
  const base = parts.length >= 2
    ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
    : (stem.slice(0, 2).toUpperCase() || 'RF');
  let candidate = base;
  let seq = 2;
  while (usedPrefixes.has(candidate)) {
    candidate = `${base[0]}${seq}`;
    seq += 1;
  }
  return candidate;
}

export function parseMarkdownH2Slices(relFile, rawText, prefix = 'RF') {
  const norm = String(rawText ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = norm.split('\n');
  const lineCount = rawLines.length > 0 && rawLines[rawLines.length - 1] === ''
    ? rawLines.length - 1
    : rawLines.length;
  const lines = rawLines.slice(0, lineCount);

  const headings = [];
  let fenceChar = '';
  let fenceLen = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^ {0,3}[`~]+\s*$/.test(line)) {
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }
    if (fenceChar) continue;
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      headings.push({
        heading: h2[1].replace(/\s+#+\s*$/, '').trim(),
        startLine: i + 1,
      });
    }
  }

  const slices = [];
  for (let idx = 0; idx < headings.length; idx += 1) {
    const cur = headings[idx];
    const endLine = idx + 1 < headings.length ? headings[idx + 1].startLine - 1 : lines.length;
    const sectionText = `${lines.slice(cur.startLine - 1, endLine).join('\n')}\n`;
    const bytes = Buffer.byteLength(sectionText, 'utf8');
    slices.push({
      slice_id: `${prefix}-${idx + 1}`,
      section_index: idx + 1,
      file: toPosix(relFile),
      heading: cur.heading,
      start_line: cur.startLine,
      end_line: Math.max(cur.startLine, endLine),
      bytes,
      est_tokens: Math.max(1, Math.ceil(bytes / 4)),
      cons_tokens: Math.max(1, Math.ceil(bytes / 2.8)),
    });
  }
  return slices;
}

function sortReferenceFileNames(names) {
  return names.sort((a, b) => {
    const ia = FILE_ORDER.indexOf(a);
    const ib = FILE_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
}

export function loadReferenceSliceCatalog(opts = {}) {
  const refsDir = path.resolve(
    opts.referencesDir
      ?? (opts.skillDir ? path.join(opts.skillDir, 'references') : DEFAULT_REFS_DIR),
  );
  const cacheKey = `${refsDir}|${Boolean(opts.noCache)}`;
  if (!opts.noCache && CATALOG_CACHE.has(cacheKey)) {
    return CATALOG_CACHE.get(cacheKey);
  }
  if (!existsSync(refsDir)) {
    return { references_dir: toPosix(refsDir), slices: [], by_file: new Map(), by_id: new Map() };
  }

  const rawEntries = readdirSync(refsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && !e.isSymbolicLink() && e.name.toLowerCase().endsWith('.md'))
    .map((e) => e.name);
  const entries = sortReferenceFileNames(rawEntries);

  const slices = [];
  const byFile = new Map();
  const byId = new Map();
  const usedPrefixes = new Set(FILE_PREFIXES.values());

  for (const name of entries) {
    const prefix = derivePrefix(name, usedPrefixes);
    usedPrefixes.add(prefix);
    const relFile = `references/${name}`;
    const text = readBoundedText(path.join(refsDir, name), 1024 * 1024, { silent: true, noSymlink: true });
    const fileSlices = parseMarkdownH2Slices(relFile, text, prefix);
    byFile.set(relFile, fileSlices);
    for (const s of fileSlices) {
      slices.push(s);
      byId.set(s.slice_id, s);
    }
  }

  const catalog = {
    references_dir: toPosix(refsDir),
    total_slices: slices.length,
    total_bytes: slices.reduce((acc, s) => acc + s.bytes, 0),
    total_est_tokens: slices.reduce((acc, s) => acc + s.est_tokens, 0),
    slices,
    by_file: byFile,
    by_id: byId,
  };
  if (!opts.noCache) CATALOG_CACHE.set(cacheKey, catalog);
  return catalog;
}

function resolveHintToSlice(spec, catalog) {
  const inFile = catalog.by_file.get(spec.file) ?? [];
  if (spec.match) {
    const direct = inFile.find((s) => spec.match.test(s.heading));
    if (direct) return direct;
    const crossFile = catalog.slices.find((s) => spec.match.test(s.heading));
    if (crossFile) return crossFile;
  }
  if (Number.isInteger(spec.fallbackIndex) && inFile.length > 0) {
    const clamped = Math.min(inFile.length - 1, Math.max(0, spec.fallbackIndex - 1));
    return inFile[clamped];
  }
  return inFile[0] ?? null;
}

function formatSliceOutput(slice) {
  return {
    slice_id: slice.slice_id,
    file: slice.file,
    heading: slice.heading,
    start_line: slice.start_line,
    end_line: slice.end_line,
    est_tokens: slice.est_tokens,
  };
}

function scoreCandidateSlices(query, catalog) {
  const scores = new Map();
  const addScore = (slice, weight) => {
    if (!slice) return;
    const prev = scores.get(slice.slice_id) ?? { slice, score: 0 };
    prev.score = Math.max(prev.score, weight) + Math.min(18, Math.round(weight * 0.15));
    scores.set(slice.slice_id, prev);
  };

  for (const rawRule of query.ruleIds ?? []) {
    const ruleId = String(rawRule ?? '').trim().toUpperCase();
    if (!ruleId) continue;
    const hints = RULE_SLICE_HINTS[ruleId];
    if (hints) {
      for (const h of hints) addScore(resolveHintToSlice(h, catalog), h.weight);
    } else if (ruleId.startsWith('GL-')) {
      addScore(resolveHintToSlice(TAG_SLICE_HINTS.GITLAB[0], catalog), 75);
    } else if (ruleId.includes('TAINT') || ruleId.includes('INJECTION')) {
      addScore(resolveHintToSlice(TAG_SLICE_HINTS.TAINT[0], catalog), 95);
    }
  }

  for (const rawTag of [...(query.tags ?? []), ...(query.stacks ?? [])]) {
    const normTag = String(rawTag ?? '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!normTag) continue;
    const direct = TAG_SLICE_HINTS[normTag];
    if (direct) {
      for (const h of direct) addScore(resolveHintToSlice(h, catalog), h.weight);
      continue;
    }
    for (const part of normTag.split('-')) {
      if (part && TAG_SLICE_HINTS[part]) {
        for (const h of TAG_SLICE_HINTS[part]) {
          addScore(resolveHintToSlice(h, catalog), Math.max(50, h.weight - 8));
        }
      }
    }
  }

  if (scores.size === 0 && query.defaultFallback !== false) {
    addScore(resolveHintToSlice(TAG_SLICE_HINTS['MERGE-QUEUE'][0], catalog), 60);
  }

  return [...scores.values()]
    .sort(
      (a, b) => b.score - a.score
        || a.slice.est_tokens - b.slice.est_tokens
        || a.slice.slice_id.localeCompare(b.slice.slice_id),
    )
    .slice(0, 12);
}

function solveSliceKnapsack(candidates, tokenBudget, maxSlices) {
  let bestSubset = [];
  let bestScore = -1;
  let bestTokens = Infinity;

  const search = (startIdx, chosen, sumScore, sumTokens) => {
    if (chosen.length > 0) {
      if (sumScore > bestScore || (sumScore === bestScore && sumTokens < bestTokens)) {
        bestScore = sumScore;
        bestTokens = sumTokens;
        bestSubset = chosen.slice();
      }
    }
    if (chosen.length >= maxSlices) return;
    for (let i = startIdx; i < candidates.length; i += 1) {
      const next = candidates[i];
      if (sumTokens + next.slice.est_tokens <= tokenBudget) {
        chosen.push(next.slice);
        search(i + 1, chosen, sumScore + next.score, sumTokens + next.slice.est_tokens);
        chosen.pop();
      }
    }
  };

  search(0, [], 0, 0);
  if (!bestSubset.length && candidates.length > 0) {
    const smallestTop = candidates
      .slice(0, 3)
      .sort((a, b) => a.slice.est_tokens - b.slice.est_tokens)[0];
    if (smallestTop) bestSubset = [smallestTop.slice];
  }
  return bestSubset;
}

export function selectContextSlices(query = {}, opts = {}) {
  const catalog = opts.catalog ?? loadReferenceSliceCatalog(opts);
  if (!catalog.slices.length) return [];

  const budgetRaw = Number(query.tokenBudget ?? opts.tokenBudget ?? 600);
  const tokenBudget = Number.isFinite(budgetRaw) && budgetRaw > 0 ? Math.floor(budgetRaw) : 600;
  const maxRaw = Number(query.maxSlices ?? opts.maxSlices ?? 2);
  const maxSlices = Number.isFinite(maxRaw) && maxRaw >= 1 ? Math.min(4, Math.floor(maxRaw)) : 2;

  const candidates = scoreCandidateSlices(query, catalog);
  if (!candidates.length) return [];
  return solveSliceKnapsack(candidates, tokenBudget, maxSlices).map(formatSliceOutput);
}
