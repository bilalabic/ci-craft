#!/usr/bin/env node
// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Static spec, budget, link, YAML, security, license, freshness, SVG, and
// baseline/eval schema validator for bilalabic/ci-craft. Runs strictly read-only.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parse as parseYaml, parseAllDocuments } from 'yaml';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SKILL_NAME = 'ci-craft';
const SKILL_DIR = path.join(ROOT, 'skills', SKILL_NAME);

const ALLOWED_FRONTMATTER_KEYS = new Set([
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
  'allowed-tools',
]);

const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA40_RE = /^[0-9a-f]{40}$/i;
const DOCKER_PIN_RE = /^docker:\/\/[^\s@]+@sha256:[0-9a-f]{64}$/i;
const ACTION_SHA_RE = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/[^\s@]+)?@([0-9a-f]{40})$/i;

// v2.0.0 per-file hard budgets (lines + conservative YAML/table tokens B/2.8).
// Keeps all 9 Markdown caps + assets/baseline.json identical to v1.1.0/v1.2.0; registers all 22 .mjs files.
const SKILL_BUNDLE_MAX_BYTES = 850_000;

const SKILL_BUDGETS = [
  { file: 'SKILL.md', maxLines: 250, maxConsTok: 3300 },
  { file: 'assets/baseline.json', maxLines: 220, maxConsTok: null },
  { file: 'references/platform-baseline.md', maxLines: 160, maxConsTok: 2200 },
  { file: 'references/testing-strategy.md', maxLines: 130, maxConsTok: 1500 },
  { file: 'references/gha-patterns.md', maxLines: 185, maxConsTok: 2350 },
  { file: 'references/gitlab-and-other-ci.md', maxLines: 150, maxConsTok: 1900 },
  { file: 'references/stack-tier1.md', maxLines: 200, maxConsTok: 2500 },
  { file: 'references/stack-tier2.md', maxLines: 130, maxConsTok: 1650 },
  { file: 'references/mobile-ci.md', maxLines: 100, maxConsTok: 1150 },
  { file: 'references/metrics-and-reporting.md', maxLines: 125, maxConsTok: 1550 },
  { file: 'scripts/ci-craft.mjs', maxLines: 230, maxConsTok: null },
  { file: 'scripts/audit-ci.mjs', maxLines: 80, maxConsTok: null },
  { file: 'scripts/profile-ci.mjs', maxLines: 80, maxConsTok: null },
  { file: 'scripts/analyze-tests.mjs', maxLines: 80, maxConsTok: null },
  { file: 'scripts/calc-breakeven.mjs', maxLines: 80, maxConsTok: null },
  { file: 'scripts/lib/stats.mjs', maxLines: 300, maxConsTok: null },
  { file: 'scripts/lib/baseline.mjs', maxLines: 280, maxConsTok: null },
  { file: 'scripts/lib/yaml-lite.mjs', maxLines: 900, maxConsTok: null },
  { file: 'scripts/lib/expr-gha.mjs', maxLines: 420, maxConsTok: null },
  { file: 'scripts/lib/workspace.mjs', maxLines: 700, maxConsTok: null },
  { file: 'scripts/lib/workflow-graph.mjs', maxLines: 2300, maxConsTok: null },
  { file: 'scripts/lib/taint.mjs', maxLines: 1150, maxConsTok: null },
  { file: 'scripts/lib/rules-gha.mjs', maxLines: 1850, maxConsTok: null },
  { file: 'scripts/lib/rules-gitlab.mjs', maxLines: 540, maxConsTok: null },
  { file: 'scripts/lib/audit-engine.mjs', maxLines: 1550, maxConsTok: null },
  { file: 'scripts/lib/profiler.mjs', maxLines: 1450, maxConsTok: null },
  { file: 'scripts/lib/test-parsers.mjs', maxLines: 1150, maxConsTok: null },
  { file: 'scripts/lib/calculators.mjs', maxLines: 1350, maxConsTok: null },
  { file: 'scripts/lib/slices.mjs', maxLines: 500, maxConsTok: null },
  { file: 'scripts/lib/causal-planner.mjs', maxLines: 2450, maxConsTok: null },
  { file: 'scripts/lib/orchestrator.mjs', maxLines: 1100, maxConsTok: null },
  { file: 'scripts/lib/verifier.mjs', maxLines: 2450, maxConsTok: null },
];

// Live-verified 40-char commit SHAs strictly bound to owner/repo (lowercase key).
// Verified via read-only `gh api` (2026-12-06 / 2026-12-07); evil/repo@<good-sha> is rejected.
const ALLOWLISTED_ACTION_SHAS = new Map([
  ['astral-sh/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951', 'astral-sh/setup-uv v10.4.2'],
  ['astral-sh/setup-uv@1db35dd8eee11c5894872e0b383ae6c406cf738d', 'astral-sh/setup-uv v10.4.0'],
  ['actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1', 'actions/checkout v7.0.1'],
  ['actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce', 'actions/setup-node v7.2.0'],
  ['zizmorcore/zizmor-action@1b4550e929643b8b26a62303c6bd64814271a4f1', 'zizmorcore/zizmor-action v0.9.2'],
  ['taiki-e/install-action@b4a0145386adfac90a0e85917a881f5755a52721', 'taiki-e/install-action v2.90.15'],
  ['taiki-e/install-action@ba5e746c23a7afe3397118297613968c6e2d46e6', 'taiki-e/install-action v2.90.16'],
  ['zizmorcore/zizmor@0af0be985a4cae71ecfaa64ef574a94b35dc722a', 'zizmorcore/zizmor v1.33.1'],
]);

const EXPECTED_EVAL_NAMES = [
  'bootstrap-ts-cli',
  'stale-knowledge-trap',
  'rounding-split-trap',
  'flaky-triage-no-sleep',
  'fork-rce-hardening',
  'monorepo-c3-asymmetric',
  'gitlab-per-second',
  'offline-honesty-gate',
  'ai-agent-prompt-injection',
  'cooldown-unit-and-native-tools',
  'cross-job-taint-and-dag-gate',
  'slack-trap-and-workgraph-verify',
];

const PERMISSIVE_LICENSES = new Set([
  'MIT',
  'Apache-2.0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'CC0-1.0',
  'BlueOak-1.0.0',
]);

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.mjs',
  '.yml',
  '.yaml',
  '.json',
  '.jsonl',
  '.sh',
  '.svg',
  '.xml',
  '.trx',
  '.toml',
  '.txt',
]);
const TEXT_BASENAMES = new Set(['.editorconfig', '.gitattributes', '.gitignore', 'LICENSE']);
const SKIP_DIRS = new Set(['node_modules', '.git']);

// Custom YAML tag so GitLab CI `!reference [.base, script]` parses cleanly.
const GITLAB_REFERENCE_TAG = {
  tag: '!reference',
  collection: 'seq',
  resolve(seq) {
    return seq;
  },
};

// Construct secret regexes dynamically to avoid literal prefix push-protection hits.
const SECRET_PATTERNS = [
  { label: 'GitHub classic token', re: new RegExp(['gh', 'p_[A-Za-z0-9]{20,}'].join('')) },
  { label: 'GitHub OAuth token', re: new RegExp(['gh', 'o_[A-Za-z0-9]{20,}'].join('')) },
  { label: 'GitHub fine-grained PAT', re: new RegExp(['github', '_pat_[A-Za-z0-9_]{20,}'].join('')) },
  { label: 'GitLab PAT', re: new RegExp(['gl', 'pat-[A-Za-z0-9_-]{15,}'].join('')) },
  { label: 'AWS access key ID', re: new RegExp(['AK', 'IA[0-9A-Z]{16}'].join('')) },
  {
    label: 'Private key block',
    re: new RegExp(['-----BEGIN ', '[A-Z0-9 ]*PRIVATE ', 'KEY-----'].join('')),
  },
];

const BANNED_YAML_PATTERNS = [
  { label: 'Deleted catchpoint/workflow-telemetry-action', re: /catchpoint\/workflow-telemetry-action/i },
  { label: 'Shutdown BuildJet runner/cache', re: /\bbuildjet[-/]/i },
  { label: 'Deprecated Cirrus runner/action', re: /\bcirruslabs\/|\bghcr\.io\/cirruslabs\b|\bcirrus-runners?\b/i },
  { label: 'Sunset Earthly action', re: /\bearthly\/actions-/i },
  { label: 'Deprecated @nx/*-cache bucket plugin (CVE-2025-36852)', re: /@nx\/(?:s3|gcs|azure)-cache\b/i },
  {
    label: 'Compromised tj-actions/changed-files@<=v45',
    re: /tj-actions\/changed-files@v(?:45(?:\.\d+\.\d+)?|[1-3]?\d(?:\.\d+\.\d+)?|4[0-4](?:\.\d+\.\d+)?)\b/i,
  },
  { label: 'Archived actions/gh-actions-cache', re: /actions\/gh-actions-cache/i },
  {
    label: 'Floating astral-sh/setup-uv tag (>= v8 requires exact semver or SHA)',
    re: /astral-sh\/setup-uv@v\d+(?:\.\d+)?(?=\s|$|#)/i,
  },
];

const PIPE_TO_SHELL_RE = /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|a)?sh\b/i;
const INVISIBLE_CODEPOINT_RE = /[\u202A-\u202E\u2066-\u2069\u200B-\u200D\u{E0000}-\u{E007F}]/u;
const BASELINE_LOADERS = [
  'getCoreActionMinMajors',
  'loadCoreActions',
  'getDefaultGhaRates',
  'loadAdvisories',
  'loadRunnerImages',
  'loadSunsets',
];

const FORBIDDEN_SVG_TAGS = new Set([
  'script',
  'foreignobject',
  'lineargradient',
  'radialgradient',
  'filter',
]);

const ALLOWED_XML_ENTITIES_RE = /^&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/;

function toPosix(p) {
  return p.replaceAll('\\', '/');
}

function relPosix(absPath) {
  return toPosix(path.relative(ROOT, absPath));
}

function countLines(text) {
  if (text.length === 0) return 0;
  const parts = text.split('\n');
  return text.endsWith('\n') ? parts.length - 1 : parts.length;
}

function walkFiles(dir, { skipDirs = SKIP_DIRS, out = [], symlinks = [] } = {}) {
  if (!fs.existsSync(dir)) return { files: out, symlinks };
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      symlinks.push(full);
      continue;
    }
    if (stat.isDirectory()) {
      if (skipDirs.has(entry)) continue;
      walkFiles(full, { skipDirs, out, symlinks });
    } else if (stat.isFile()) {
      out.push(full);
    }
  }
  return { files: out, symlinks };
}

function existsExactCase(absTarget, stopRoot = ROOT) {
  const rel = path.relative(stopRoot, absTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  if (!rel) return fs.existsSync(stopRoot);
  const parts = rel.split(path.sep).filter(Boolean);
  let cursor = stopRoot;
  for (const part of parts) {
    if (!fs.existsSync(cursor)) return false;
    const stat = fs.lstatSync(cursor);
    if (!stat.isDirectory()) return false;
    const entries = fs.readdirSync(cursor);
    if (!entries.includes(part)) return false;
    cursor = path.join(cursor, part);
  }
  return true;
}

function slugifyHeading(raw) {
  let s = raw.trim();
  s = s.replace(/\s+#+\s*$/, '');
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  // Preserve literal underscores inside inline code spans (matches github-slugger).
  const codeTokens = [];
  s = s.replace(/`([^`]+)`/g, (_, inner) => {
    const idx = codeTokens.push(inner) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  s = s.replace(/[*~]/g, '');
  s = s.replace(/(^|[\s(])_+([^_]+?)_+(?=$|[\s),.!?:;])/g, '$1$2');
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeTokens[Number(i)]);
  s = s.toLowerCase();
  // GitHub-style slug: keep Unicode letters, marks, numbers, spaces, hyphens, underscores.
  s = s.replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '');
  s = s.replace(/ /g, '-');
  return s;
}

function extractHeadingSlugs(mdText) {
  const slugs = new Set();
  const counts = new Map();
  const lines = mdText.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const line of lines) {
    const fm = line.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      const marker = fm[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        /^\s*(`{3,}|~{3,})\s*$/.test(line)
      ) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;

    // Capture explicit HTML anchor ids/names outside code fences.
    for (const am of line.matchAll(/<a\b[^>]*\b(?:id|name)=["']([^"']+)["']/gi)) {
      slugs.add(am[1]);
      slugs.add(am[1].toLowerCase());
    }

    const hm = line.match(/^#{1,6}\s+(.+?)\s*$/);
    if (!hm) continue;
    const base = slugifyHeading(hm[1]);
    const prev = counts.get(base) ?? 0;
    counts.set(base, prev + 1);
    slugs.add(prev === 0 ? base : `${base}-${prev}`);
  }
  return slugs;
}

function extractFencedBlocks(mdText) {
  const blocks = [];
  const unclosed = [];
  const lines = mdText.split('\n');
  let active = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!active) {
      const open = line.match(/^\s*(`{3,}|~{3,})\s*([^\s`~]*)/);
      if (open) {
        active = {
          char: open[1][0],
          len: open[1].length,
          lang: (open[2] || '').toLowerCase(),
          startLine: i + 1,
          body: [],
        };
      }
    } else {
      const close = line.match(/^\s*(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === active.char && close[1].length >= active.len) {
        blocks.push({
          lang: active.lang,
          startLine: active.startLine,
          content: active.body.join('\n'),
        });
        active = null;
      } else {
        active.body.push(line);
      }
    }
  }
  if (active) {
    unclosed.push({ lang: active.lang, startLine: active.startLine });
  }
  return { blocks, unclosed };
}

function stripInlineCodeSpans(line) {
  // Handle single- and multi-backtick spans (`code`, ``code with ` ``).
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] === '`') {
      let ticks = 0;
      while (i + ticks < line.length && line[i + ticks] === '`') ticks += 1;
      const closeMarker = '`'.repeat(ticks);
      const end = line.indexOf(closeMarker, i + ticks);
      if (end !== -1) {
        i = end + ticks;
        continue;
      }
    }
    out += line[i];
    i += 1;
  }
  return out;
}

function extractMarkdownAndHtmlLinks(mdText) {
  const links = [];
  const lines = mdText.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fm = line.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      const marker = fm[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        /^\s*(`{3,}|~{3,})\s*$/.test(line)
      ) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;

    const cleaned = stripInlineCodeSpans(line);

    // 1) Markdown links & images (supports nested ![alt](img) inside [..](url)).
    const linkRe = /(?<!\\)\[(?:[^\[\]]|\[[^\]]*\])*\]\(([^)]+)\)/g;
    let m;
    while ((m = linkRe.exec(cleaned)) !== null) {
      let raw = m[1].trim();
      const anglePath = raw.match(/^<([^<>]+)>$/);
      if (anglePath) {
        const inner = anglePath[1].trim();
        // Skip placeholder tokens such as <path> or <url> unless they clearly contain a path/anchor.
        if (!/[/.#]/.test(inner)) continue;
        raw = inner;
      } else {
        const titleSplit = raw.match(/^(\S+)\s+["'(]/);
        if (titleSplit) raw = titleSplit[1];
      }
      links.push({ target: raw, line: i + 1, kind: 'md' });
    }

    // Also catch the inner image target when wrapped as [![alt](img)](url).
    const nestedImgRe = /(?<!\\)!\[[^\]]*\]\(([^)]+)\)/g;
    while ((m = nestedImgRe.exec(cleaned)) !== null) {
      let raw = m[1].trim();
      const titleSplit = raw.match(/^(\S+)\s+["'(]/);
      if (titleSplit) raw = titleSplit[1];
      const dup = links.some((l) => l.line === i + 1 && l.target === raw && l.kind === 'md');
      if (!dup) links.push({ target: raw, line: i + 1, kind: 'md' });
    }

    // 2) HTML src, href, and srcset attributes inside tags.
    const tagRe = /<[a-zA-Z][a-zA-Z0-9-]*\b[^>]*>/g;
    let tm;
    while ((tm = tagRe.exec(cleaned)) !== null) {
      const tag = tm[0];
      const attrRe = /\b(src|href|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
      let am;
      while ((am = attrRe.exec(tag)) !== null) {
        const attrName = am[1].toLowerCase();
        const attrVal = (am[2] ?? am[3] ?? '').trim();
        if (!attrVal) continue;
        if (attrName === 'srcset') {
          for (const candidate of attrVal.split(',')) {
            const urlPart = candidate.trim().split(/\s+/)[0];
            if (urlPart) links.push({ target: urlPart, line: i + 1, kind: 'html-srcset' });
          }
        } else {
          links.push({ target: attrVal, line: i + 1, kind: `html-${attrName}` });
        }
      }
    }
  }
  return links;
}

function dedent(text) {
  const lines = text.split('\n');
  const indents = lines
    .filter((l) => l.trim().length > 0 && !l.trim().startsWith('#'))
    .map((l) => l.match(/^(\s*)/)[1].length);
  const minIndent = indents.length > 0 ? Math.min(...indents) : 0;
  return minIndent > 0 ? lines.map((l) => l.slice(minIndent)).join('\n') : text;
}

function collectActionUsesFromYaml(yamlText) {
  const usesList = [];
  let doc;
  try {
    doc = parseYaml(yamlText, { uniqueKeys: false });
  } catch {
    return usesList;
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return usesList;
  const jobs = doc.jobs;
  if (!jobs || typeof jobs !== 'object' || Array.isArray(jobs)) return usesList;

  for (const [jobId, job] of Object.entries(jobs)) {
    if (!job || typeof job !== 'object') continue;
    if (typeof job.uses === 'string') {
      usesList.push({ job: jobId, spec: job.uses.trim(), scope: 'job' });
    }
    if (Array.isArray(job.steps)) {
      for (const step of job.steps) {
        if (step && typeof step === 'object' && typeof step.uses === 'string') {
          usesList.push({ job: jobId, spec: step.uses.trim(), scope: 'step' });
        }
      }
    }
  }
  return usesList;
}

function checkBoundShasInText(text, sourceLabel, rep) {
  // Match every @<40-hex> occurrence and verify preceding owner/repo matches ALLOWLISTED_ACTION_SHAS.
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const re = /@([0-9a-f]{40})\b/gi;
    let m;
    while ((m = re.exec(line)) !== null) {
      const sha = m[1].toLowerCase();
      const before = line.slice(0, m.index);
      const repoMatch = before.match(/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/[^\s@#:'"`]+)?$/);
      if (!repoMatch) {
        rep.error(`${sourceLabel}:${i + 1}: unbound 40-char SHA "@${sha}" (must bind to allowlisted owner/repo@sha)`);
        continue;
      }
      const key = `${repoMatch[1].toLowerCase()}@${sha}`;
      if (!ALLOWLISTED_ACTION_SHAS.has(key)) {
        rep.error(`${sourceLabel}:${i + 1}: unallowlisted action SHA "${key}"`);
      }
    }
  }
}

function validateSvgWellFormedAndSafe(svgText, relPath, rep) {
  let cursor = svgText;

  // Reject DOCTYPE / ENTITY (XXE / external DTD surface).
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(cursor)) {
    rep.error(`${relPath}: forbidden <!DOCTYPE or <!ENTITY declaration`);
  }

  // Strip optional leading XML declaration.
  cursor = cursor.replace(/^\s*<\?xml\b[\s\S]*?\?>/, '');
  if (/<\?/.test(cursor)) {
    rep.error(`${relPath}: unexpected XML processing instruction`);
  }

  // Validate and strip XML comments (forbid unclosed comments or embedded '--').
  let noComments = '';
  let idx = 0;
  while (idx < cursor.length) {
    const start = cursor.indexOf('<!--', idx);
    if (start === -1) {
      noComments += cursor.slice(idx);
      break;
    }
    noComments += cursor.slice(idx, start);
    const end = cursor.indexOf('-->', start + 4);
    if (end === -1) {
      rep.error(`${relPath}: unclosed XML comment`);
      return;
    }
    const body = cursor.slice(start + 4, end);
    if (body.includes('--')) {
      rep.error(`${relPath}: invalid "--" sequence inside XML comment`);
    }
    idx = end + 3;
  }

  if (noComments.includes('-->')) {
    rep.error(`${relPath}: stray closing comment marker "-->"`);
  }

  // Reject unclosed CDATA blocks; inspect CDATA content for @import/http(s)/javascript:/data:.
  let cleaned = '';
  idx = 0;
  while (idx < noComments.length) {
    const start = noComments.indexOf('<![CDATA[', idx);
    if (start === -1) {
      cleaned += noComments.slice(idx);
      break;
    }
    cleaned += noComments.slice(idx, start);
    const end = noComments.indexOf(']]>', start + 9);
    if (end === -1) {
      rep.error(`${relPath}: unclosed CDATA section`);
      return;
    }
    const cdata = noComments.slice(start + 9, end);
    if (/@import\b/i.test(cdata)) rep.error(`${relPath}: forbidden @import in CDATA`);
    if (/javascript\s*:/i.test(cdata)) rep.error(`${relPath}: forbidden javascript: URL in CDATA`);
    if (/\bdata\s*:/i.test(cdata)) rep.error(`${relPath}: forbidden data: URL in CDATA`);
    if (/https?:\/\//i.test(cdata)) rep.error(`${relPath}: forbidden external URL in CDATA`);
    idx = end + 3;
  }

  const stack = [];
  let rootCount = 0;
  let rootTag = null;
  let rootAttrs = null;
  let inStyle = false;
  let pos = 0;

  const checkEntities = (segment, context) => {
    for (let i = 0; i < segment.length; i += 1) {
      if (segment[i] === '&' && !ALLOWED_XML_ENTITIES_RE.test(segment.slice(i))) {
        rep.error(`${relPath}: unescaped "&" or unknown entity in ${context}`);
        break;
      }
    }
  };

  while (pos < cleaned.length) {
    const lt = cleaned.indexOf('<', pos);
    if (lt === -1) {
      const tail = cleaned.slice(pos);
      if (tail.trim().length > 0 && stack.length === 0) {
        rep.error(`${relPath}: unexpected non-whitespace text outside root element`);
      }
      checkEntities(tail, 'text');
      break;
    }

    const textBetween = cleaned.slice(pos, lt);
    if (stack.length === 0 && textBetween.trim().length > 0) {
      rep.error(`${relPath}: unexpected text before/after root <svg>`);
    }
    if (inStyle) {
      if (/@import\b/i.test(textBetween)) rep.error(`${relPath}: forbidden @import inside <style>`);
      if (/javascript\s*:/i.test(textBetween)) rep.error(`${relPath}: forbidden javascript: inside <style>`);
      if (/\bdata\s*:/i.test(textBetween)) rep.error(`${relPath}: forbidden data: URL inside <style>`);
      if (/https?:\/\//i.test(textBetween)) rep.error(`${relPath}: forbidden external URL inside <style>`);
    }
    checkEntities(textBetween, 'text');

    // Find closing '>' respecting quoted attribute strings.
    let gt = -1;
    let quote = '';
    for (let i = lt + 1; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '<') {
        rep.error(`${relPath}: unescaped "<" inside tag`);
        return;
      } else if (ch === '>') {
        gt = i;
        break;
      }
    }
    if (gt === -1) {
      rep.error(`${relPath}: unclosed XML tag starting at offset ${lt}`);
      return;
    }

    const inner = cleaned.slice(lt + 1, gt);
    pos = gt + 1;

    // Closing tag </name>
    if (inner.startsWith('/')) {
      const closeName = inner.slice(1).trim();
      if (!/^[A-Za-z_][\w:.-]*$/.test(closeName)) {
        rep.error(`${relPath}: malformed closing tag "</${inner.slice(1)}>"`);
        return;
      }
      const top = stack.pop();
      if (top !== closeName) {
        rep.error(`${relPath}: mismatched closing tag "</${closeName}>" (expected "</${top ?? 'EOF'}>")`);
        return;
      }
      if (closeName.toLowerCase() === 'style') inStyle = false;
      continue;
    }

    const selfClosing = inner.endsWith('/');
    const tagBody = (selfClosing ? inner.slice(0, -1) : inner).trim();
    const nameMatch = tagBody.match(/^([A-Za-z_][\w:.-]*)([\s\S]*)$/);
    if (!nameMatch) {
      rep.error(`${relPath}: malformed opening tag "<${inner.slice(0, 40)}>"`);
      return;
    }
    const tagName = nameMatch[1];
    const attrStr = nameMatch[2];
    const tagLower = tagName.toLowerCase();

    if (FORBIDDEN_SVG_TAGS.has(tagLower)) {
      rep.error(`${relPath}: forbidden SVG element <${tagName}> (Camo/safety policy)`);
    }

    // Parse & validate attributes strictly.
    const seenAttrs = new Map();
    let ai = 0;
    while (ai < attrStr.length) {
      while (ai < attrStr.length && /\s/.test(attrStr[ai])) ai += 1;
      if (ai >= attrStr.length) break;
      const am = attrStr.slice(ai).match(/^([A-Za-z_][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/);
      if (!am) {
        rep.error(`${relPath}: malformed attribute on <${tagName}> near "${attrStr.slice(ai, ai + 30)}"`);
        return;
      }
      const attrName = am[1];
      const attrVal = am[3] ?? am[4] ?? '';
      ai += am[0].length;

      if (seenAttrs.has(attrName)) {
        rep.error(`${relPath}: duplicate attribute "${attrName}" on <${tagName}>`);
      }
      seenAttrs.set(attrName, attrVal);
      checkEntities(attrVal, `attribute ${attrName}`);

      const attrLower = attrName.toLowerCase();
      if (/^on[a-z]+$/i.test(attrLower)) {
        rep.error(`${relPath}: forbidden inline event handler "${attrName}=" on <${tagName}>`);
      }
      if (/javascript\s*:/i.test(attrVal)) {
        rep.error(`${relPath}: forbidden javascript: URI in ${attrName} on <${tagName}>`);
      }
      if (/\bdata\s*:/i.test(attrVal)) {
        rep.error(`${relPath}: forbidden data: URI in ${attrName} on <${tagName}>`);
      }
      if (/@import\b/i.test(attrVal)) {
        rep.error(`${relPath}: forbidden @import in ${attrName} on <${tagName}>`);
      }
      const isXmlns = attrLower === 'xmlns' || attrLower.startsWith('xmlns:');
      if (!isXmlns && /https?:\/\//i.test(attrVal)) {
        rep.error(`${relPath}: forbidden external URL in ${attrName}="${attrVal}" on <${tagName}>`);
      }
    }

    if (stack.length === 0) {
      rootCount += 1;
      rootTag = tagName;
      rootAttrs = seenAttrs;
    }
    if (!selfClosing) {
      stack.push(tagName);
      if (tagLower === 'style') inStyle = true;
    }
  }

  if (stack.length > 0) {
    rep.error(`${relPath}: unclosed XML element(s): ${stack.join(', ')}`);
  }
  if (rootCount !== 1 || rootTag !== 'svg') {
    rep.error(`${relPath}: expected single root <svg> element (found count=${rootCount}, root=${rootTag})`);
  } else if (rootAttrs) {
    for (const reqAttr of ['viewBox', 'width', 'height']) {
      const val = rootAttrs.get(reqAttr);
      if (!val || !val.trim()) {
        rep.error(`${relPath}: root <svg> missing required "${reqAttr}" attribute`);
      }
    }
  }
}

function createReporter() {
  const checks = [];
  let current = null;
  return {
    start(id, title) {
      current = { id, title, status: 'PASS', errors: [], warnings: [], notes: [] };
      checks.push(current);
    },
    error(msg) {
      current.status = 'FAIL';
      current.errors.push(msg);
    },
    warn(msg) {
      if (current.status === 'PASS') current.status = 'WARN';
      current.warnings.push(msg);
    },
    skip(msg) {
      if (current.status === 'PASS') current.status = 'SKIP';
      current.notes.push(msg);
    },
    note(msg) {
      current.notes.push(msg);
    },
    getChecks() {
      return checks;
    },
    hasFailures() {
      return checks.some((c) => c.status === 'FAIL');
    },
  };
}

function checkFrontmatter(rep) {
  rep.start(1, 'Agent Skills Open Spec frontmatter');
  const skillMd = path.join(SKILL_DIR, 'SKILL.md');
  if (!fs.existsSync(skillMd)) {
    rep.error(`Missing ${relPosix(skillMd)}`);
    return;
  }
  const raw = fs.readFileSync(skillMd, 'utf8').replace(/^\uFEFF/, '');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) {
    rep.error('skills/ci-craft/SKILL.md is missing valid YAML frontmatter delimited by ---');
    return;
  }
  let fm;
  try {
    fm = parseYaml(m[1], { uniqueKeys: true });
  } catch (err) {
    rep.error(`Frontmatter YAML parse failed: ${err.message}`);
    return;
  }
  if (!fm || typeof fm !== 'object' || Array.isArray(fm)) {
    rep.error('Frontmatter must be a YAML mapping');
    return;
  }

  for (const key of Object.keys(fm)) {
    if (!ALLOWED_FRONTMATTER_KEYS.has(key)) {
      rep.error(`Disallowed frontmatter key "${key}" (closed 6-key Agent Skills spec)`);
    }
  }
  if (Object.hasOwn(fm, 'allowed-tools')) {
    rep.error('Frontmatter key "allowed-tools" must be omitted for cross-agent portability');
  }

  const parentDir = path.basename(SKILL_DIR);
  if (typeof fm.name !== 'string' || fm.name.length === 0) {
    rep.error('Frontmatter "name" is required and must be a string');
  } else {
    if (fm.name !== SKILL_NAME || fm.name !== parentDir) {
      rep.error(`Frontmatter "name" ("${fm.name}") must equal "${SKILL_NAME}" and match parent directory "${parentDir}"`);
    }
    if (fm.name.length > 64) {
      rep.error(`Frontmatter "name" exceeds 64 chars (${fm.name.length})`);
    }
    if (!NAME_RE.test(fm.name) || fm.name.includes('--')) {
      rep.error(`Frontmatter "name" ("${fm.name}") fails regex ^[a-z0-9]+(-[a-z0-9]+)*$ (no "--", no leading/trailing "-")`);
    }
  }

  if (typeof fm.description !== 'string' || fm.description.trim().length === 0) {
    rep.error('Frontmatter "description" is required (1..1024 chars)');
  } else {
    const len = fm.description.length;
    if (len < 1 || len > 1024) {
      rep.error(`Frontmatter "description" length ${len} outside 1..1024`);
    }
    const head250 = fm.description.slice(0, 250).toLowerCase();
    const hasCore = /\bci(?:\/cd)?\b/.test(head250) && /\btest/.test(head250);
    if (!hasCore) {
      rep.warn('Frontmatter "description" should front-load core CI/CD and testing triggers within the first 250 chars');
    }
    rep.note(`description: ${len}/1024 chars`);
  }

  if (fm.license !== 'Apache-2.0') {
    rep.error(`Frontmatter "license" must be "Apache-2.0" (got ${JSON.stringify(fm.license)})`);
  }

  if (fm.compatibility !== undefined) {
    if (typeof fm.compatibility !== 'string') {
      rep.error('Frontmatter "compatibility" must be a string');
    } else if (fm.compatibility.length > 500) {
      rep.error(`Frontmatter "compatibility" exceeds 500 chars (${fm.compatibility.length})`);
    } else {
      rep.note(`compatibility: ${fm.compatibility.length}/500 chars`);
    }
  } else {
    rep.warn('Frontmatter "compatibility" is not set');
  }

  if (fm.metadata !== undefined) {
    if (!fm.metadata || typeof fm.metadata !== 'object' || Array.isArray(fm.metadata)) {
      rep.error('Frontmatter "metadata" must be a flat string-valued mapping');
    } else {
      for (const [k, v] of Object.entries(fm.metadata)) {
        if (k.startsWith('github-')) {
          rep.error(`Frontmatter metadata key "${k}" must not use reserved "github-*" prefix`);
        }
        if (typeof v !== 'string') {
          rep.error(`Frontmatter metadata.${k} must be a string (got ${typeof v})`);
        }
      }
    }
  }
}

function checkSkillTreePurity(rep) {
  rep.start(2, 'Skill tree purity (no metadata.json, node_modules, package.json, or symlinks)');
  if (!fs.existsSync(SKILL_DIR)) {
    rep.error(`Missing skill directory ${relPosix(SKILL_DIR)}`);
    return;
  }
  const { files, symlinks } = walkFiles(SKILL_DIR, { skipDirs: new Set() });
  for (const sym of symlinks) {
    rep.error(`Symlink forbidden inside skill tree: ${relPosix(sym)}`);
  }
  const forbiddenNames = new Set(['metadata.json', 'package.json', 'package-lock.json']);
  for (const f of files) {
    const rel = toPosix(path.relative(SKILL_DIR, f));
    const segments = rel.split('/');
    if (segments.includes('node_modules')) {
      rep.error(`node_modules forbidden inside skill tree: skills/${SKILL_NAME}/${rel}`);
    }
    const base = path.basename(f);
    if (forbiddenNames.has(base)) {
      rep.error(`Forbidden file inside skill tree: skills/${SKILL_NAME}/${rel}`);
    }
  }
  const repoWalk = walkFiles(ROOT);
  for (const sym of repoWalk.symlinks) {
    rep.error(`Symlink forbidden in repository (breaks Windows clones): ${relPosix(sym)}`);
  }
  rep.note(`${files.length} files scanned inside skills/${SKILL_NAME}/`);
}

function checkMarketplaceManifest(rep) {
  rep.start(3, '.claude-plugin/marketplace.json manifest');
  const manifestPath = path.join(ROOT, '.claude-plugin', 'marketplace.json');
  if (!fs.existsSync(manifestPath)) {
    rep.error('Missing .claude-plugin/marketplace.json');
    return;
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    rep.error(`Invalid JSON in .claude-plugin/marketplace.json: ${err.message}`);
    return;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    rep.error('marketplace.json root must be a JSON object');
    return;
  }
  if (!Array.isArray(data.plugins) || data.plugins.length === 0) {
    rep.error('marketplace.json must define a non-empty "plugins" array');
    return;
  }

  const topVersion = data.version;
  if (topVersion !== undefined) {
    rep.warn(`Top-level volatile "version" ("${topVersion}") present; ADR C1 recommends omitting volatile version fields`);
  }

  let foundSkillSource = false;
  for (const plugin of data.plugins) {
    if (plugin.strict !== false) {
      rep.error(`Plugin "${plugin.name ?? '<unnamed>'}" must set "strict": false`);
    }
    if (plugin.version !== undefined) {
      if (topVersion !== undefined && plugin.version !== topVersion) {
        rep.error(`Plugin "${plugin.name}" version ("${plugin.version}") mismatches top-level version ("${topVersion}")`);
      } else {
        rep.warn(`Plugin "${plugin.name}" has volatile "version" ("${plugin.version}")`);
      }
    }
    const candidatePaths = [];
    if (typeof plugin.source === 'string') candidatePaths.push(plugin.source);
    if (Array.isArray(plugin.skills)) {
      for (const s of plugin.skills) {
        if (typeof s === 'string') candidatePaths.push(s);
      }
    }
    for (const rel of candidatePaths) {
      const abs = path.resolve(ROOT, rel);
      if (!existsExactCase(abs, ROOT)) {
        rep.error(`marketplace.json path "${rel}" does not exist (case-sensitive check)`);
      }
      if (path.resolve(abs) === path.resolve(SKILL_DIR)) {
        foundSkillSource = true;
      }
    }
  }
  if (!foundSkillSource) {
    rep.error('marketplace.json must reference "./skills/ci-craft" via plugin.source or plugin.skills');
  }

  // Optional cross-agent plugin & marketplace manifests (validate JSON object when present).
  const optionalManifests = [
    '.cursor-plugin/plugin.json',
    '.codex-plugin/plugin.json',
    '.agents/plugins/marketplace.json',
  ];
  let companionCount = 0;
  for (const rel of optionalManifests) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
    } catch (err) {
      rep.error(`Invalid JSON in ${rel}: ${err.message}`);
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      rep.error(`${rel} root must be a JSON object`);
      continue;
    }
    companionCount += 1;
  }
  rep.note(`claude marketplace + ${companionCount}/${optionalManifests.length} companion manifests verified`);
}

function checkEncodingAndLf(rep) {
  rep.start(4, 'UTF-8 no-BOM and strict LF line-ending gate (incl. *.svg)');
  const { files } = walkFiles(ROOT);
  let checked = 0;
  for (const f of files) {
    const base = path.basename(f);
    const ext = path.extname(f).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext) && !TEXT_BASENAMES.has(base)) continue;
    checked += 1;
    const buf = fs.readFileSync(f);
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      rep.error(`UTF-8 BOM detected: ${relPosix(f)}`);
    }
    for (let i = 0; i < buf.length; i += 1) {
      if (buf[i] === 0x0d) {
        const kind = buf[i + 1] === 0x0a ? 'CRLF (\\r\\n)' : 'CR (\\r)';
        rep.error(`${kind} line ending detected: ${relPosix(f)}`);
        break;
      }
    }
  }
  rep.note(`${checked} text files checked`);
}

function checkBudgets(rep) {
  rep.start(5, 'Line & dual token-budget gate (v2.0.0)');
  const rows = [];
  for (const spec of SKILL_BUDGETS) {
    const abs = path.join(SKILL_DIR, spec.file);
    if (!fs.existsSync(abs)) {
      rep.error(`Missing budgeted file: skills/${SKILL_NAME}/${spec.file}`);
      rows.push({ file: spec.file, missing: true, spec });
      continue;
    }
    const content = fs.readFileSync(abs, 'utf8');
    const lines = countLines(content);
    const bytes = Buffer.byteLength(content, 'utf8');
    const proseTok = Math.ceil(bytes / 4);
    const consTok = Math.ceil(bytes / 2.8);
    let ok = true;
    if (lines > spec.maxLines) {
      rep.error(`Line cap exceeded in ${spec.file}: ${lines} > ${spec.maxLines}`);
      ok = false;
    }
    if (spec.maxConsTok !== null && consTok > spec.maxConsTok) {
      rep.error(`Conservative token cap exceeded in ${spec.file}: ${consTok} > ${spec.maxConsTok} (${bytes} B)`);
      ok = false;
    }
    rows.push({ file: spec.file, lines, bytes, proseTok, consTok, spec, ok });
  }
  let actualCount = 0;
  let totalBundleBytes = 0;
  if (fs.existsSync(SKILL_DIR)) {
    const expected = new Set(SKILL_BUDGETS.map((b) => b.file));
    const { files } = walkFiles(SKILL_DIR);
    actualCount = files.length;
    for (const f of files) {
      totalBundleBytes += fs.statSync(f).size;
      const rel = toPosix(path.relative(SKILL_DIR, f));
      if (!expected.has(rel)) {
        rep.error(`Unbudgeted extra file inside skills/${SKILL_NAME}/: ${rel}`);
      }
    }
  }
  if (totalBundleBytes > SKILL_BUNDLE_MAX_BYTES) {
    rep.error(`Skill bundle byte cap exceeded: ${totalBundleBytes} > ${SKILL_BUNDLE_MAX_BYTES} bytes`);
  }
  const present = rows.filter((r) => !r.missing).length;
  rep.note(
    `${present}/${SKILL_BUDGETS.length} budgeted files present (${actualCount} total in skill tree, ${totalBundleBytes}/${SKILL_BUNDLE_MAX_BYTES} B)`,
  );
  return rows;
}

function checkLinksAndDepth(rep) {
  rep.start(6, 'Case-sensitive internal MD/HTML links & 1-hop depth (all repo .md)');
  const slugCache = new Map();
  const getSlugs = (absFile) => {
    if (!slugCache.has(absFile)) {
      slugCache.set(absFile, extractHeadingSlugs(fs.readFileSync(absFile, 'utf8')));
    }
    return slugCache.get(absFile);
  };

  const { files: allFiles } = walkFiles(ROOT);
  const mdFiles = allFiles
    .filter((f) => f.toLowerCase().endsWith('.md'))
    .sort()
    .map((f) => {
      const rel = relPosix(f);
      const isSkill = rel.startsWith(`skills/${SKILL_NAME}/`);
      return { path: f, scope: isSkill ? 'skill' : 'repo' };
    });

  let totalChecked = 0;
  let htmlChecked = 0;
  for (const item of mdFiles) {
    const text = fs.readFileSync(item.path, 'utf8');
    const links = extractMarkdownAndHtmlLinks(text);
    const relSrc = relPosix(item.path);
    const inRefsDir = toPosix(path.relative(SKILL_DIR, item.path)).startsWith('references/');

    for (const { target, line, kind } of links) {
      if (
        !target ||
        /^(?:https?|mailto|file|conversation|data|javascript):/i.test(target) ||
        target.startsWith('<') ||
        /[<>]/.test(target)
      ) {
        continue;
      }

      const hashIdx = target.indexOf('#');
      const beforeHash = hashIdx === -1 ? target : target.slice(0, hashIdx);
      const rawAnchor = hashIdx === -1 ? '' : target.slice(hashIdx + 1);
      const queryIdx = beforeHash.indexOf('?');
      const rawPath = queryIdx === -1 ? beforeHash : beforeHash.slice(0, queryIdx);

      let decodedPath = rawPath;
      let decodedAnchor = rawAnchor;
      try {
        decodedPath = decodeURIComponent(rawPath);
        decodedAnchor = decodeURIComponent(rawAnchor);
      } catch {
        // Keep raw if not valid percent-encoding.
      }

      totalChecked += 1;
      if (kind !== 'md') htmlChecked += 1;

      const targetAbs = decodedPath
        ? (decodedPath.startsWith('/')
          ? path.resolve(ROOT, decodedPath.slice(1))
          : path.resolve(path.dirname(item.path), decodedPath))
        : item.path;

      if (item.scope === 'skill') {
        const relToSkill = path.relative(SKILL_DIR, targetAbs);
        if (relToSkill.startsWith('..') || path.isAbsolute(relToSkill)) {
          rep.error(`${relSrc}:${line} link "${target}" escapes skills/${SKILL_NAME}/`);
          continue;
        }
        if (inRefsDir && decodedPath) {
          const targetRelSkill = toPosix(relToSkill);
          if (targetRelSkill.startsWith('references/') && targetAbs !== item.path) {
            rep.error(`${relSrc}:${line} violates 1-hop depth (reference links to "${targetRelSkill}")`);
          }
        }
      }

      const checkRoot = item.scope === 'skill' ? SKILL_DIR : ROOT;
      if (!existsExactCase(targetAbs, checkRoot)) {
        rep.error(`${relSrc}:${line} broken or wrong-case ${kind} target "${target}"`);
        continue;
      }

      if (decodedAnchor && fs.lstatSync(targetAbs).isFile() && targetAbs.toLowerCase().endsWith('.md')) {
        const slugs = getSlugs(targetAbs);
        const anchorLower = decodedAnchor.toLowerCase();
        if (!slugs.has(decodedAnchor) && !slugs.has(anchorLower)) {
          rep.error(`${relSrc}:${line} missing anchor "#${decodedAnchor}" in ${relPosix(targetAbs)}`);
        }
      }
    }
  }
  rep.note(`${totalChecked} relative links (${htmlChecked} HTML) verified across ${mdFiles.length} Markdown files`);
}

function checkYamlBlocks(rep) {
  rep.start(7, 'YAML parse & closed-fence check (workflows + fenced skill blocks)');
  let parsedCount = 0;

  const validateYamlString = (sourceLabel, text, allowFragment = false) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const firstLine = trimmed.split('\n')[0].trim();
    if (/^#\s*intentional-invalid\b/i.test(firstLine)) {
      return;
    }
    let candidate = text;
    if (allowFragment && /^#\s*fragment(?:\s*:\s*([a-z0-9_-]+))?/i.test(firstLine)) {
      const m = firstLine.match(/^#\s*fragment(?:\s*:\s*([a-z0-9_-]+))?/i);
      const body = text.split('\n').slice(1).join('\n');
      candidate = m[1] ? `${m[1]}:\n${body}` : dedent(body);
    }
    const docs = parseAllDocuments(candidate, {
      uniqueKeys: true,
      customTags: [GITLAB_REFERENCE_TAG],
    });
    for (const doc of docs) {
      if (doc.errors && doc.errors.length > 0) {
        for (const err of doc.errors) {
          rep.error(`${sourceLabel}: ${err.message.split('\n')[0]}`);
        }
      }
    }
    parsedCount += 1;
  };

  const ciWorkflow = path.join(ROOT, '.github', 'workflows', 'ci.yml');
  if (!fs.existsSync(ciWorkflow)) {
    rep.error('Missing .github/workflows/ci.yml');
  } else {
    validateYamlString(relPosix(ciWorkflow), fs.readFileSync(ciWorkflow, 'utf8'));
  }

  const rootAction = path.join(ROOT, 'action.yml');
  if (!fs.existsSync(rootAction)) {
    rep.error('Missing action.yml');
  } else {
    const actionRaw = fs.readFileSync(rootAction, 'utf8');
    validateYamlString(relPosix(rootAction), actionRaw);
    try {
      const actionDoc = parseYaml(actionRaw, { uniqueKeys: true });
      if (!actionDoc || typeof actionDoc !== 'object' || actionDoc?.runs?.using !== 'composite') {
        rep.error(`action.yml runs.using must be "composite" (got ${JSON.stringify(actionDoc?.runs?.using)})`);
      }
    } catch {
      // Syntax errors are already reported by validateYamlString.
    }
  }

  const wfDir = path.join(ROOT, '.github', 'workflows');
  if (fs.existsSync(wfDir)) {
    for (const entry of fs.readdirSync(wfDir)) {
      if (!/\.(?:yml|yaml)$/i.test(entry) || entry === 'ci.yml') continue;
      const abs = path.join(wfDir, entry);
      validateYamlString(relPosix(abs), fs.readFileSync(abs, 'utf8'));
    }
  }

  if (fs.existsSync(SKILL_DIR)) {
    const { files } = walkFiles(SKILL_DIR);
    for (const f of files) {
      if (!f.endsWith('.md')) continue;
      const { blocks, unclosed } = extractFencedBlocks(fs.readFileSync(f, 'utf8'));
      for (const u of unclosed) {
        rep.error(`${relPosix(f)}:${u.startLine}: unclosed fenced code block (${u.lang || 'plain'})`);
      }
      for (const b of blocks) {
        if (b.lang !== 'yaml' && b.lang !== 'yml') continue;
        validateYamlString(`${relPosix(f)}:${b.startLine}`, b.content, true);
      }
    }
  }
  rep.note(`${parsedCount} YAML documents/blocks parsed cleanly`);
}

function checkSecurityAndAntiHallucination(rep) {
  rep.start(8, 'Security, secret, shell-safety, pinned-uses & SHA-binding scan');
  const { files } = walkFiles(ROOT);
  let workflowUsesChecked = 0;

  for (const f of files) {
    const rel = relPosix(f);
    const ext = path.extname(f).toLowerCase();
    if (!TEXT_EXTENSIONS.has(ext) && !TEXT_BASENAMES.has(path.basename(f))) continue;
    const text = fs.readFileSync(f, 'utf8');

    for (const pat of SECRET_PATTERNS) {
      if (pat.re.test(text)) {
        rep.error(`${rel}: potential ${pat.label} detected`);
      }
    }

    if (
      rel.startsWith('docs/research/') ||
      rel.startsWith('tests/fixtures/') ||
      rel.startsWith('evals/fixtures/')
    ) {
      continue;
    }

    if (rel === 'action.yml') {
      if (PIPE_TO_SHELL_RE.test(text)) {
        rep.error(`${rel}: forbidden curl/wget pipe-to-shell command`);
      }
      try {
        const actionDoc = parseYaml(text, { uniqueKeys: false });
        const steps = actionDoc?.runs?.steps;
        if (!Array.isArray(steps) || steps.length === 0) {
          rep.error(`${rel}: runs.steps must be a non-empty array`);
        } else {
          for (let i = 0; i < steps.length; i += 1) {
            const step = steps[i];
            if (typeof step?.run === 'string' && step.run.includes('${{')) {
              rep.error(
                `${rel} (runs.steps[${i}].run): forbidden "\${{" expression interpolation in composite run script (pass inputs via env:)`,
              );
            }
          }
        }
      } catch (err) {
        rep.error(`${rel}: failed YAML security parse: ${err.message.split('\n')[0]}`);
      }
    }

    if (rel.startsWith(`skills/${SKILL_NAME}/`)) {
      if (text.includes('MODE="0666"')) {
        rep.error(`${rel}: forbidden world-writable udev rule MODE="0666" inside skill tree`);
      }
      const invMatch = text.match(INVISIBLE_CODEPOINT_RE);
      if (invMatch) {
        const cp = invMatch[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
        rep.error(`${rel}: forbidden literal invisible/bidi/tag character U+${cp} inside skill tree`);
      }
      const afterBom = text.startsWith('\uFEFF') ? text.slice(1) : text;
      if (afterBom.includes('\uFEFF')) {
        rep.error(`${rel}: forbidden mid-file U+FEFF zero-width no-break space inside skill tree`);
      }
    }

    if (rel.startsWith(`skills/${SKILL_NAME}/scripts/`) && ext === '.mjs') {
      if (
        /\bchild_process\.exec(?:Sync)?\s*\(/.test(text) ||
        /import\s*\{[^}]*\bexec(?:Sync)?\b[^}]*\}\s*from\s*['"](?:node:)?child_process['"]/.test(text)
      ) {
        rep.error(`${rel}: forbidden child_process exec()/execSync() usage (use execFileSync)`);
      }
      const execCallRe = /\b(execFileSync|spawnSync)\s*\(/g;
      let em;
      while ((em = execCallRe.exec(text)) !== null) {
        const afterParen = text.slice(em.index + em[0].length);
        if (!/^\s*'[A-Za-z0-9._-]+'\s*(?:,|\))/.test(afterParen)) {
          const lineNo = text.slice(0, em.index).split('\n').length;
          rep.error(`${rel}:${lineNo}: ${em[1]}() binary argument must be a single-quoted string literal`);
        }
      }
      if (/from\s*['"]child_process['"]/.test(text)) {
        rep.error(`${rel}: use explicit 'node:child_process' specifier`);
      }
      if (/\bshell\s*:\s*true\b/.test(text)) {
        rep.error(`${rel}: forbidden "shell: true" option`);
      }
      if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(text)) {
        rep.error(`${rel}: forbidden dynamic code execution (eval / new Function)`);
      }
      if (/\bprocess\.env\b/.test(text)) {
        rep.error(`${rel}: forbidden process.env access inside bundled script`);
      }
      if (/\bMath\.random\s*\(/.test(text)) {
        rep.error(`${rel}: forbidden Math.random() (scripts must be deterministic)`);
      }
      if (PIPE_TO_SHELL_RE.test(text)) {
        rep.error(`${rel}: forbidden curl/wget pipe-to-shell command`);
      }
    }

    if (rel.startsWith('.github/workflows/') && (ext === '.yml' || ext === '.yaml')) {
      if (PIPE_TO_SHELL_RE.test(text)) {
        rep.error(`${rel}: forbidden curl/wget pipe-to-shell command`);
      }
      for (const banned of BANNED_YAML_PATTERNS) {
        if (banned.re.test(text)) {
          rep.error(`${rel}: banned identifier in workflow (${banned.label})`);
        }
      }
      const usesEntries = collectActionUsesFromYaml(text);
      for (const { job, spec, scope } of usesEntries) {
        if (spec.startsWith('./')) continue;
        workflowUsesChecked += 1;
        if (spec.startsWith('docker://')) {
          if (!DOCKER_PIN_RE.test(spec)) {
            rep.error(`${rel} (job "${job}" ${scope}): unpinned docker:// uses "${spec}" (must pin @sha256:<64-hex>)`);
          }
          continue;
        }
        const m = spec.match(ACTION_SHA_RE);
        if (!m) {
          rep.error(`${rel} (job "${job}" ${scope}): unpinned non-local uses "${spec}" (must pin @<40-hex>)`);
          continue;
        }
        const boundKey = `${m[1].toLowerCase()}@${m[2].toLowerCase()}`;
        if (!ALLOWLISTED_ACTION_SHAS.has(boundKey)) {
          rep.error(`${rel} (job "${job}" ${scope}): unallowlisted owner/repo@sha "${boundKey}"`);
        }
      }
      // Also guard against stray @<40-hex> outside parsed uses: nodes.
      checkBoundShasInText(text, rel, rep);
    }

    if (rel.startsWith(`skills/${SKILL_NAME}/`) && ext === '.md') {
      const { blocks, unclosed } = extractFencedBlocks(text);
      for (const u of unclosed) {
        rep.error(`${rel}:${u.startLine}: unclosed fenced block skipped during security scan`);
      }
      for (const b of blocks) {
        const firstLine = (b.content.trim().split('\n')[0] || '').trim();
        const isBadExample = /^#\s*(?:intentional-bad|intentional-invalid|anti-pattern|bad-example)\b/i.test(firstLine);
        if (isBadExample) continue;

        if (PIPE_TO_SHELL_RE.test(b.content)) {
          rep.error(`${rel}:${b.startLine}: curl/wget pipe-to-shell in fenced block`);
        }

        if (b.lang === 'yaml' || b.lang === 'yml') {
          for (const banned of BANNED_YAML_PATTERNS) {
            if (banned.re.test(b.content)) {
              rep.error(`${rel}:${b.startLine}: banned identifier in recommended YAML (${banned.label})`);
            }
          }
          checkBoundShasInText(b.content, `${rel}:${b.startLine}`, rep);
        }
      }
    }
  }
  rep.note(`${workflowUsesChecked} pinned workflow uses: verified (${ALLOWLISTED_ACTION_SHAS.size} allowlisted owner/repo@sha)`);
}

function checkLicenses(rep) {
  rep.start(9, 'License & zero-copyleft hygiene gate');
  const licensePath = path.join(ROOT, 'LICENSE');
  if (!fs.existsSync(licensePath)) {
    rep.error('Missing root LICENSE file');
  } else {
    const licText = fs.readFileSync(licensePath, 'utf8');
    if (!licText.includes('Apache License') || !licText.includes('Version 2.0')) {
      rep.error('Root LICENSE does not appear to be Apache License, Version 2.0');
    }
  }

  const pkgPath = path.join(ROOT, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg.license !== 'Apache-2.0') {
      rep.error(`package.json license must be "Apache-2.0" (got ${JSON.stringify(pkg.license)})`);
    }
    const nmDir = path.join(ROOT, 'node_modules');
    if (fs.existsSync(nmDir)) {
      const seen = new Set();
      const scanPkgDir = (dir) => {
        for (const entry of fs.readdirSync(dir)) {
          if (entry.startsWith('.')) continue;
          const full = path.join(dir, entry);
          const stat = fs.lstatSync(full);
          if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
          if (entry.startsWith('@')) {
            scanPkgDir(full);
            continue;
          }
          const depPkgPath = path.join(full, 'package.json');
          if (fs.existsSync(depPkgPath)) {
            const depPkg = JSON.parse(fs.readFileSync(depPkgPath, 'utf8'));
            const id = `${depPkg.name}@${depPkg.version}`;
            if (!seen.has(id)) {
              seen.add(id);
              const spdx = typeof depPkg.license === 'string' ? depPkg.license : depPkg.license?.type;
              if (!spdx || !PERMISSIVE_LICENSES.has(spdx)) {
                rep.error(`Non-permissive dependency license: ${id} (${spdx ?? 'missing'})`);
              } else {
                rep.note(`${id}: ${spdx}`);
              }
            }
          }
          const nested = path.join(full, 'node_modules');
          if (fs.existsSync(nested) && fs.lstatSync(nested).isDirectory()) {
            scanPkgDir(nested);
          }
        }
      };
      scanPkgDir(nmDir);
    } else if (pkg.devDependencies && Object.keys(pkg.devDependencies).length > 0) {
      rep.warn('node_modules/ absent; run "npm install" to audit installed devDependency licenses');
    }
  }

  const scriptsDir = path.join(SKILL_DIR, 'scripts');
  if (fs.existsSync(scriptsDir)) {
    const copyleftRe = /\b(?:AGPL|GPL|LGPL|CC-BY-SA)\b|All rights reserved/i;
    const { files } = walkFiles(scriptsDir);
    for (const f of files) {
      if (!f.endsWith('.mjs')) continue;
      const header = fs.readFileSync(f, 'utf8').split('\n').slice(0, 30).join('\n');
      if (copyleftRe.test(header)) {
        rep.error(`${relPosix(f)}: copyleft or all-rights-reserved header detected`);
      }
    }
  }
}

function readPlatformBaselineDate() {
  const baselinePath = path.join(SKILL_DIR, 'references', 'platform-baseline.md');
  if (!fs.existsSync(baselinePath)) return { exists: false, date: null };
  const text = fs.readFileSync(baselinePath, 'utf8');
  const m = text.match(/last_verified\s*:\s*['"`]?(\d{4}-\d{2}-\d{2})['"`]?/i);
  return { exists: true, date: m ? m[1] : null };
}

function checkFreshness(rep) {
  rep.start(10, 'Platform baseline freshness TTL (90 days)');
  const { exists, date } = readPlatformBaselineDate();
  if (!exists) {
    rep.error(`Missing skills/${SKILL_NAME}/references/platform-baseline.md`);
    return;
  }
  if (!date) {
    rep.error('references/platform-baseline.md is missing "last_verified: YYYY-MM-DD"');
    return;
  }
  const parsed = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed)) {
    rep.error(`Invalid last_verified date "${date}"`);
    return;
  }
  let ttlDays = 90;
  const jsonPath = path.join(SKILL_DIR, 'assets', 'baseline.json');
  if (fs.existsSync(jsonPath)) {
    try {
      const bj = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      if (Number.isInteger(bj?.ttl_days) && bj.ttl_days > 0) ttlDays = bj.ttl_days;
    } catch {
      // Schema error is reported by Check 13.
    }
  }
  const ageDays = Math.floor((Date.now() - parsed) / 86_400_000);
  if (ageDays < -1) {
    rep.error(`platform-baseline.md last_verified=${date} is in the future (${ageDays}d)`);
  } else if (ageDays > ttlDays) {
    rep.warn(`platform-baseline.md last_verified=${date} is ${ageDays} days old (> ${ttlDays}d TTL); refresh volatile tags/prices`);
  } else {
    rep.note(`last_verified=${date} (${Math.max(0, ageDays)}d old, TTL=${ttlDays}d)`);
  }
}

function checkGhSkillPublish(rep, skipGh) {
  rep.start(11, 'Optional gh skill publish --dry-run check');
  if (skipGh) {
    rep.skip('Skipped via --skip-gh');
    return;
  }

  const helpRes = spawnSync('gh', ['skill', '--help'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    timeout: 30_000,
  });
  if (helpRes.error || helpRes.status !== 0) {
    rep.skip('gh CLI or "gh skill" subcommand unavailable on this host');
    return;
  }

  const pubRes = spawnSync('gh', ['skill', 'publish', '--dry-run'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    timeout: 30_000,
  });

  if (pubRes.error && pubRes.error.code === 'ETIMEDOUT') {
    rep.warn('gh skill publish --dry-run timed out after 30s');
    return;
  }

  const combined = `${pubRes.stdout || ''}\n${pubRes.stderr || ''}`.trim();
  const lines = combined
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (pubRes.status === 0) {
    const cleanLine = (l) => l.replace(/\s+/g, ' ').trim();
    const isAdvisory = (l) => /tag protection|ruleset|immutab|advisory|warning/i.test(l);
    const nonAdv = lines.map(cleanLine).filter((l) => l && !isAdvisory(l));
    const advisories = lines.map(cleanLine).filter((l) => l && isAdvisory(l));
    rep.note(nonAdv[0] || 'dry-run passed');
    // Surface tag-protection ruleset or other advisories honestly instead of hiding them.
    for (const adv of advisories) {
      rep.note(`[NOTE] ${adv}`);
    }
    return;
  }

  const noRemote = /not a git repository|no git remote|could not determine.*repository|authentication|not logged/i.test(combined);
  if (noRemote) {
    rep.warn(`gh skill publish --dry-run skipped/unconfigured: ${lines[0] || 'unconfigured'}`);
  } else {
    rep.error(`gh skill publish --dry-run failed: ${lines.slice(0, 3).join(' | ')}`);
  }
}

function checkSvgAssets(rep) {
  rep.start(12, 'SVG XML well-formedness & GitHub Camo safety (docs/assets/*.svg)');
  const assetsDir = path.join(ROOT, 'docs', 'assets');
  if (!fs.existsSync(assetsDir)) {
    rep.error('Missing docs/assets/ directory');
    return;
  }
  const svgFiles = fs
    .readdirSync(assetsDir)
    .filter((name) => name.toLowerCase().endsWith('.svg'))
    .sort()
    .map((name) => path.join(assetsDir, name));

  if (svgFiles.length === 0) {
    rep.error('No *.svg files found under docs/assets/');
    return;
  }

  for (const abs of svgFiles) {
    const text = fs.readFileSync(abs, 'utf8');
    validateSvgWellFormedAndSafe(text, relPosix(abs), rep);
  }
  rep.note(`${svgFiles.length} SVG assets verified (strict XML, 0 gradients/filters/scripts/external URLs)`);
}

async function checkBaselineAndEvalsSchema(rep) {
  rep.start(13, 'assets/baseline.json, baseline.mjs parity & evals/*.json schema');

  // 1) skills/ci-craft/assets/baseline.json
  const baselineJsonPath = path.join(SKILL_DIR, 'assets', 'baseline.json');
  if (!fs.existsSync(baselineJsonPath)) {
    rep.error(`Missing ${relPosix(baselineJsonPath)}`);
  } else {
    let b;
    try {
      b = JSON.parse(fs.readFileSync(baselineJsonPath, 'utf8'));
    } catch (err) {
      rep.error(`Invalid JSON in ${relPosix(baselineJsonPath)}: ${err.message}`);
      b = null;
    }
    if (b !== null) {
      if (!b || typeof b !== 'object' || Array.isArray(b)) {
        rep.error('assets/baseline.json root must be a JSON object');
      } else {
        if (b.schema_version !== 1) {
          rep.error(`assets/baseline.json schema_version must be 1 (got ${JSON.stringify(b.schema_version)})`);
        }
        if (typeof b.last_verified !== 'string' || !ISO_DATE_RE.test(b.last_verified) || Number.isNaN(Date.parse(`${b.last_verified}T00:00:00Z`))) {
          rep.error(`assets/baseline.json last_verified must be valid YYYY-MM-DD (got ${JSON.stringify(b.last_verified)})`);
        } else {
          const mdInfo = readPlatformBaselineDate();
          if (mdInfo.date && mdInfo.date !== b.last_verified) {
            rep.error(`last_verified drift: assets/baseline.json (${b.last_verified}) !== references/platform-baseline.md (${mdInfo.date})`);
          }
        }
        if (!Number.isInteger(b.ttl_days) || b.ttl_days <= 0) {
          rep.error(`assets/baseline.json ttl_days must be a positive integer (got ${JSON.stringify(b.ttl_days)})`);
        }
        if (!b.actions || typeof b.actions !== 'object' || Array.isArray(b.actions)) {
          rep.error('assets/baseline.json must contain an "actions" object');
        } else {
          for (const [actKey, entry] of Object.entries(b.actions)) {
            if (entry && typeof entry === 'object' && typeof entry.sha === 'string') {
              if (!SHA40_RE.test(entry.sha)) {
                rep.error(`assets/baseline.json actions["${actKey}"].sha is not a 40-char hex SHA`);
              } else if (actKey.includes('/')) {
                const bound = `${actKey.toLowerCase()}@${entry.sha.toLowerCase()}`;
                if (!ALLOWLISTED_ACTION_SHAS.has(bound)) {
                  rep.error(`assets/baseline.json actions["${actKey}"] SHA "${bound}" is not in ALLOWLISTED_ACTION_SHAS`);
                }
              }
            }
          }
        }
        if (!b.gha_rates_usd_per_min || typeof b.gha_rates_usd_per_min !== 'object' || Array.isArray(b.gha_rates_usd_per_min)) {
          rep.error('assets/baseline.json must contain a "gha_rates_usd_per_min" object');
        }
        if (
          !b.runner_images || typeof b.runner_images !== 'object' || Array.isArray(b.runner_images) ||
          !b.runner_images.retired || typeof b.runner_images.retired !== 'object' || Array.isArray(b.runner_images.retired) ||
          !b.runner_images.deprecated || typeof b.runner_images.deprecated !== 'object' || Array.isArray(b.runner_images.deprecated)
        ) {
          rep.error('assets/baseline.json must contain "runner_images" with "retired" and "deprecated" objects');
        }
        if (!Array.isArray(b.advisories) || b.advisories.length < 15) {
          rep.error(`assets/baseline.json must contain an "advisories" array with >= 15 entries (got ${Array.isArray(b.advisories) ? b.advisories.length : typeof b.advisories})`);
        } else {
          for (let i = 0; i < b.advisories.length; i += 1) {
            const adv = b.advisories[i];
            if (!adv || typeof adv !== 'object' || Array.isArray(adv)) {
              rep.error(`assets/baseline.json advisories[${i}] must be an object`);
              continue;
            }
            for (const reqKey of ['id', 'ghsa', 'kind', 'target']) {
              if (typeof adv[reqKey] !== 'string' || !adv[reqKey].trim()) {
                rep.error(`assets/baseline.json advisories[${i}] missing non-empty "${reqKey}"`);
              }
            }
          }
        }
      }
    }
  }

  // 1b) Dynamic parity check: baseline.mjs inline fallbacks fn(null) === fn(loadBaseline())
  const baselineModPath = path.join(SKILL_DIR, 'scripts', 'lib', 'baseline.mjs');
  let parityCount = 0;
  if (!fs.existsSync(baselineModPath)) {
    rep.error(`Missing ${relPosix(baselineModPath)}`);
  } else {
    try {
      const baselineMod = await import(pathToFileURL(baselineModPath).href);
      const loaded = baselineMod.loadBaseline();
      if (!loaded || typeof loaded !== 'object') {
        rep.error('baseline.mjs loadBaseline() returned null/non-object');
      } else {
        for (const fnName of BASELINE_LOADERS) {
          const fn = baselineMod[fnName];
          if (typeof fn !== 'function') {
            rep.error(`baseline.mjs missing expected loader export "${fnName}"`);
            continue;
          }
          try {
            assert.deepStrictEqual(fn(null), fn(loaded));
            parityCount += 1;
          } catch (err) {
            rep.error(`baseline.mjs fallback drift in ${fnName}(null) vs ${fnName}(loadBaseline()): ${err.message.split('\n')[0]}`);
          }
        }
      }
    } catch (err) {
      rep.error(`Failed importing ${relPosix(baselineModPath)}: ${err.message}`);
    }
  }

  // 2) evals/triggers.json (48 prompts: 20 positive, 12 borderline, 16 negative; 24/24 balanced train/test)
  const triggersPath = path.join(ROOT, 'evals', 'triggers.json');
  let triggerSummary = 'missing';
  if (!fs.existsSync(triggersPath)) {
    rep.error('Missing evals/triggers.json');
  } else {
    let t;
    try {
      t = JSON.parse(fs.readFileSync(triggersPath, 'utf8'));
    } catch (err) {
      rep.error(`Invalid JSON in evals/triggers.json: ${err.message}`);
      t = null;
    }
    if (t !== null) {
      const list = Array.isArray(t?.prompts) ? t.prompts : (Array.isArray(t) ? t : null);
      if (t && !Array.isArray(t) && t.schema_version !== 1) {
        rep.error(`evals/triggers.json schema_version must be 1 (got ${JSON.stringify(t.schema_version)})`);
      }
      if (!list) {
        rep.error('evals/triggers.json must contain a "prompts" array');
      } else {
        if (list.length !== 48) {
          rep.error(`evals/triggers.json must contain exactly 48 prompts (got ${list.length})`);
        }
        const bucketCounts = { positive: 0, borderline: 0, negative: 0 };
        const splitCounts = { train: 0, test: 0 };
        const splitLabels = {
          train: { true: 0, false: 0 },
          test: { true: 0, false: 0 },
        };
        const seenIds = new Set();
        for (let i = 0; i < list.length; i += 1) {
          const item = list[i];
          if (!item || typeof item !== 'object') {
            rep.error(`evals/triggers.json prompts[${i}] must be an object`);
            continue;
          }
          const q = typeof item.query === 'string' ? item.query : item.prompt;
          if (typeof q !== 'string' || q.trim().length < 10) {
            rep.error(`evals/triggers.json prompts[${i}] missing non-empty query/prompt`);
          }
          if (typeof item.should_trigger !== 'boolean') {
            rep.error(`evals/triggers.json prompts[${i}] should_trigger must be boolean`);
          }
          if (!Object.hasOwn(bucketCounts, item.bucket)) {
            rep.error(`evals/triggers.json prompts[${i}] invalid bucket "${item.bucket}"`);
          } else {
            bucketCounts[item.bucket] += 1;
          }
          if (!Object.hasOwn(splitCounts, item.split)) {
            rep.error(`evals/triggers.json prompts[${i}] invalid split "${item.split}" (expected train|test)`);
          } else {
            splitCounts[item.split] += 1;
            if (typeof item.should_trigger === 'boolean') {
              splitLabels[item.split][String(item.should_trigger)] += 1;
            }
          }
          if (item.id !== undefined) {
            if (seenIds.has(item.id)) rep.error(`evals/triggers.json duplicate id "${item.id}"`);
            seenIds.add(item.id);
          }
        }
        if (bucketCounts.positive !== 20 || bucketCounts.borderline !== 12 || bucketCounts.negative !== 16) {
          rep.error(
            `evals/triggers.json buckets must be 20 positive / 12 borderline / 16 negative (got ${bucketCounts.positive}/${bucketCounts.borderline}/${bucketCounts.negative})`,
          );
        }
        if (splitCounts.train !== 24 || splitCounts.test !== 24) {
          rep.error(`evals/triggers.json split must be 24 train / 24 test (50/50); got ${splitCounts.train}/${splitCounts.test}`);
        }
        if (splitLabels.train.true !== 12 || splitLabels.train.false !== 12) {
          rep.error(`evals/triggers.json train split must be balanced 12 true / 12 false (got ${splitLabels.train.true}/${splitLabels.train.false})`);
        }
        if (splitLabels.test.true !== 12 || splitLabels.test.false !== 12) {
          rep.error(`evals/triggers.json test split must be balanced 12 true / 12 false (got ${splitLabels.test.true}/${splitLabels.test.false})`);
        }
        triggerSummary = `${list.length} prompts (${bucketCounts.positive}+/${bucketCounts.borderline}~/${bucketCounts.negative}-, ${splitCounts.train}/${splitCounts.test} split)`;
      }
    }
  }

  // 3) evals/evals.json (12 paired A/B tasks with concrete assertions, dual lanes & deterministic checks)
  const evalsPath = path.join(ROOT, 'evals', 'evals.json');
  let evalSummary = 'missing';
  if (!fs.existsSync(evalsPath)) {
    rep.error('Missing evals/evals.json');
  } else {
    let e;
    try {
      e = JSON.parse(fs.readFileSync(evalsPath, 'utf8'));
    } catch (err) {
      rep.error(`Invalid JSON in evals/evals.json: ${err.message}`);
      e = null;
    }
    if (e !== null) {
      if (!e || typeof e !== 'object' || Array.isArray(e)) {
        rep.error('evals/evals.json root must be a JSON object');
      } else {
        if (e.schema_version !== 1) {
          rep.error(`evals/evals.json schema_version must be 1 (got ${JSON.stringify(e.schema_version)})`);
        }
        if (e.skill_name !== SKILL_NAME) {
          rep.error(`evals/evals.json skill_name must be "${SKILL_NAME}" (got ${JSON.stringify(e.skill_name)})`);
        }
        const trialsPerSweep = e.protocol?.retirement_policy?.trials_per_sweep;
        if (!Number.isInteger(trialsPerSweep) || trialsPerSweep < 5) {
          rep.error(`evals/evals.json protocol.retirement_policy.trials_per_sweep must be integer >= 5 (got ${JSON.stringify(trialsPerSweep)})`);
        }
        if (!Array.isArray(e.evals)) {
          rep.error('evals/evals.json must contain an "evals" array');
        } else {
          if (e.evals.length !== 12) {
            rep.error(`evals/evals.json must contain exactly 12 tasks (got ${e.evals.length})`);
          }
          const foundNames = new Set();
          let totalAssertions = 0;
          let totalDetChecks = 0;
          for (let i = 0; i < e.evals.length; i += 1) {
            const task = e.evals[i];
            if (!task || typeof task !== 'object') {
              rep.error(`evals/evals.json evals[${i}] must be an object`);
              continue;
            }
            if (typeof task.name !== 'string' || !task.name.trim()) {
              rep.error(`evals/evals.json evals[${i}] missing name`);
            } else {
              foundNames.add(task.name);
            }
            if (typeof task.prompt !== 'string' || task.prompt.trim().length < 15) {
              rep.error(`evals/evals.json evals[${i}] missing non-empty prompt`);
            }
            if (typeof task.expected_output !== 'string' || task.expected_output.trim().length < 15) {
              rep.error(`evals/evals.json evals[${i}] missing expected_output`);
            }
            const assertions = Array.isArray(task.expectations) ? task.expectations : task.assertions;
            if (!Array.isArray(assertions) || assertions.length === 0) {
              rep.error(`evals/evals.json evals[${i}] ("${task.name}") must have non-empty expectations/assertions`);
            } else {
              for (const a of assertions) {
                if (typeof a !== 'string' || a.trim().length < 5) {
                  rep.error(`evals/evals.json evals[${i}] ("${task.name}") has invalid expectation entry`);
                }
              }
              totalAssertions += assertions.length;
            }
            for (const laneField of ['outcome_checks', 'protocol_checks']) {
              const lane = task[laneField];
              if (!Array.isArray(lane) || lane.length === 0) {
                rep.error(`evals/evals.json evals[${i}] ("${task.name}") must have non-empty ${laneField}[]`);
              } else {
                for (const entry of lane) {
                  if (typeof entry !== 'string' || entry.trim().length < 5) {
                    rep.error(`evals/evals.json evals[${i}] ("${task.name}") has invalid ${laneField} entry`);
                  }
                }
              }
            }
            if (!Array.isArray(task.deterministic_checks) || task.deterministic_checks.length === 0) {
              rep.error(`evals/evals.json evals[${i}] ("${task.name}") must have non-empty deterministic_checks[]`);
            } else {
              for (let j = 0; j < task.deterministic_checks.length; j += 1) {
                const dc = task.deterministic_checks[j];
                if (!dc || typeof dc !== 'object' || Array.isArray(dc)) {
                  rep.error(`evals/evals.json evals[${i}] ("${task.name}") deterministic_checks[${j}] must be an object`);
                  continue;
                }
                if (typeof dc.id !== 'string' || !dc.id.trim()) {
                  rep.error(`evals/evals.json evals[${i}] ("${task.name}") deterministic_checks[${j}] missing id`);
                }
                if (dc.lane !== 'outcome' && dc.lane !== 'protocol') {
                  rep.error(`evals/evals.json evals[${i}] ("${task.name}") deterministic_checks[${j}] invalid lane "${dc.lane}"`);
                }
                if (typeof dc.type !== 'string' || !dc.type.trim()) {
                  rep.error(`evals/evals.json evals[${i}] ("${task.name}") deterministic_checks[${j}] missing type`);
                }
                if (typeof dc.description !== 'string' || dc.description.trim().length < 5) {
                  rep.error(`evals/evals.json evals[${i}] ("${task.name}") deterministic_checks[${j}] missing description`);
                }
              }
              totalDetChecks += task.deterministic_checks.length;
            }
            // Verify every task defines non-empty files[] and every path exists with exact case.
            if (!Array.isArray(task.files) || task.files.length === 0) {
              rep.error(`evals/evals.json evals[${i}] ("${task.name}") must have non-empty files[]`);
            } else {
              for (const rf of task.files) {
                if (typeof rf !== 'string' || !rf.trim() || !existsExactCase(path.resolve(ROOT, rf), ROOT)) {
                  rep.error(`evals/evals.json evals[${i}] ("${task.name}") references missing file "${rf}"`);
                }
              }
            }
          }
          for (const reqName of EXPECTED_EVAL_NAMES) {
            if (!foundNames.has(reqName)) {
              rep.error(`evals/evals.json missing required task "${reqName}"`);
            }
          }
          evalSummary = `${e.evals.length} tasks (${totalAssertions} expectations, ${totalDetChecks} deterministic)`;
        }
      }
    }
  }

  rep.note(`baseline.json synced (${parityCount}/${BASELINE_LOADERS.length} fallback parity); triggers: ${triggerSummary}; evals: ${evalSummary}`);
}

function printBudgetTable(rows) {
  const padL = (s, n) => String(s).padEnd(n);
  const padR = (s, n) => String(s).padStart(n);
  console.log('\nSkill Budget Table (skills/ci-craft/):');
  console.log(
    `${padL('File', 36)} ${padR('Lines / Cap', 13)} ${padR('Bytes', 7)} ${padR('Prose(B/4)', 11)} ${padR('Cons(B/2.8) / Cap', 19)}  Status`,
  );
  console.log('-'.repeat(98));
  for (const r of rows) {
    if (r.missing) {
      console.log(`${padL(r.file, 36)} ${padR('MISSING', 13)} ${padR('-', 7)} ${padR('-', 11)} ${padR('-', 19)}  FAIL`);
      continue;
    }
    const lineCol = `${r.lines} / ${r.spec.maxLines}`;
    const consCol = r.spec.maxConsTok === null ? `${r.consTok} / -` : `${r.consTok} / ${r.spec.maxConsTok}`;
    console.log(
      `${padL(r.file, 36)} ${padR(lineCol, 13)} ${padR(r.bytes, 7)} ${padR(r.proseTok, 11)} ${padR(consCol, 19)}  ${r.ok ? 'PASS' : 'FAIL'}`,
    );
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'skip-gh': { type: 'boolean', default: false },
      format: { type: 'string', default: 'text' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });

  if (values.help) {
    console.log('Usage: node tests/validate-skill.mjs [--skip-gh] [--format text|json]');
    process.exit(0);
  }

  if (values.format !== 'text' && values.format !== 'json') {
    console.error(`Invalid --format "${values.format}" (expected "text" or "json")`);
    process.exit(1);
  }

  const rep = createReporter();
  checkFrontmatter(rep);
  checkSkillTreePurity(rep);
  checkMarketplaceManifest(rep);
  checkEncodingAndLf(rep);
  const budgetRows = checkBudgets(rep);
  checkLinksAndDepth(rep);
  checkYamlBlocks(rep);
  checkSecurityAndAntiHallucination(rep);
  checkLicenses(rep);
  checkFreshness(rep);
  checkGhSkillPublish(rep, values['skip-gh']);
  checkSvgAssets(rep);
  await checkBaselineAndEvalsSchema(rep);

  const checks = rep.getChecks();
  const failed = rep.hasFailures();

  if (values.format === 'json') {
    console.log(JSON.stringify({ schema_version: 1, provenance: 'Static-Lint', ok: !failed, checks, budgets: budgetRows }, null, 2));
  } else {
    console.log(`ci-craft static compliance check (${relPosix(ROOT) || '.'}):`);
    for (const c of checks) {
      const noteSuffix = c.notes.length > 0 ? ` — ${c.notes.join('; ')}` : '';
      console.log(`  [${c.status.padEnd(4)}] ${String(c.id).padStart(2)}. ${c.title}${noteSuffix}`);
      for (const w of c.warnings) console.log(`         WARN: ${w}`);
      for (const e of c.errors) console.log(`         FAIL: ${e}`);
    }
    printBudgetTable(budgetRows);
    const passN = checks.filter((c) => c.status === 'PASS').length;
    const warnN = checks.filter((c) => c.status === 'WARN').length;
    const skipN = checks.filter((c) => c.status === 'SKIP').length;
    const failN = checks.filter((c) => c.status === 'FAIL').length;
    console.log(`\nSummary: ${passN} pass, ${warnN} warn, ${skipN} skip, ${failN} fail.`);
  }

  process.exit(failed ? 1 : 0);
}

await main();
