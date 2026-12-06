#!/usr/bin/env node
// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Static spec, budget, link, YAML, security, license, and freshness validator
// for bilalabic/ci-craft. Runs strictly read-only.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

// ADR §3.3 per-file hard budgets (lines + conservative YAML/table tokens B/2.8).
const SKILL_BUDGETS = [
  { file: 'SKILL.md', maxLines: 380, maxConsTok: 4500 },
  { file: 'references/platform-baseline.md', maxLines: 190, maxConsTok: 2300 },
  { file: 'references/testing-strategy.md', maxLines: 190, maxConsTok: 2200 },
  { file: 'references/gha-patterns.md', maxLines: 220, maxConsTok: 2600 },
  { file: 'references/gitlab-and-other-ci.md', maxLines: 185, maxConsTok: 2200 },
  { file: 'references/stack-tier1.md', maxLines: 225, maxConsTok: 2600 },
  { file: 'references/stack-tier2.md', maxLines: 160, maxConsTok: 1900 },
  { file: 'references/metrics-and-reporting.md', maxLines: 175, maxConsTok: 2000 },
  { file: 'scripts/lib/stats.mjs', maxLines: 160, maxConsTok: null },
  { file: 'scripts/audit-ci.mjs', maxLines: 380, maxConsTok: null },
  { file: 'scripts/profile-ci.mjs', maxLines: 400, maxConsTok: null },
  { file: 'scripts/calc-breakeven.mjs', maxLines: 230, maxConsTok: null },
];

// Live-verified 40-char commit SHAs allowlisted inside skills/ci-craft/ YAML fences (2026-12-06).
const ALLOWLISTED_SHAS = new Map([
  ['1db35dd8eee11c5894872e0b383ae6c406cf738d', 'astral-sh/setup-uv v10.4.0'],
  ['3d3c42e5aac5ba805825da76410c181273ba90b1', 'actions/checkout v7.0.1'],
  ['8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce', 'actions/setup-node v7.2.0'],
  ['1b4550e929643b8b26a62303c6bd64814271a4f1', 'zizmorcore/zizmor-action v0.9.2'],
  ['b4a0145386adfac90a0e85917a881f5755a52721', 'taiki-e/install-action v2.90.15'],
  ['0af0be985a4cae71ecfaa64ef574a94b35dc722a', 'zizmorcore/zizmor v1.33.1'],
]);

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

const TEXT_EXTENSIONS = new Set(['.md', '.mjs', '.yml', '.yaml', '.json', '.sh']);
const TEXT_BASENAMES = new Set(['.editorconfig', '.gitattributes', '.gitignore']);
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
  { label: 'Compromised tj-actions/changed-files@v45', re: /tj-actions\/changed-files@v(?:45(?:\.\d+\.\d+)?|[1-3]?\d(?:\.\d+\.\d+)?|4[0-4](?:\.\d+\.\d+)?)\b/i },
  { label: 'Archived actions/gh-actions-cache', re: /actions\/gh-actions-cache/i },
  {
    label: 'Floating astral-sh/setup-uv tag (>= v8 requires exact semver or SHA)',
    re: /astral-sh\/setup-uv@v\d+(?:\.\d+)?(?=\s|$|#)/i,
  },
];

const PIPE_TO_SHELL_RE = /\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|a)?sh\b/i;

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
  s = s.replace(/`([^`]+)`/g, '$1');
  s = s.replace(/[*_~]/g, '');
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
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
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
  return blocks;
}

function extractMarkdownLinks(mdText) {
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
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
    // Strip inline code spans so example markdown links inside backticks are ignored.
    const cleaned = line.replace(/`+[^`]*`+/g, '');
    const linkRe = /(?<!\\)\[[^\]]*\]\(([^)]+)\)/g;
    let m;
    while ((m = linkRe.exec(cleaned)) !== null) {
      let raw = m[1].trim();
      if (raw.startsWith('<') && raw.endsWith('>')) {
        raw = raw.slice(1, -1).trim();
      } else {
        const titleSplit = raw.match(/^(\S+)\s+["'(]/);
        if (titleSplit) raw = titleSplit[1];
      }
      links.push({ target: raw, line: i + 1 });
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
  // Also ensure zero symlinks anywhere else in the repo (Windows portability).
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
}

function checkEncodingAndLf(rep) {
  rep.start(4, 'UTF-8 no-BOM and strict LF line-ending gate');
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
  rep.start(5, 'Line & dual token-budget gate (ADR §3.3)');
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
  // Warn if unexpected extra files live inside skills/ci-craft/.
  if (fs.existsSync(SKILL_DIR)) {
    const expected = new Set(SKILL_BUDGETS.map((b) => b.file));
    const { files } = walkFiles(SKILL_DIR);
    for (const f of files) {
      const rel = toPosix(path.relative(SKILL_DIR, f));
      if (!expected.has(rel)) {
        rep.warn(`Unbudgeted extra file inside skills/${SKILL_NAME}/: ${rel}`);
      }
    }
  }
  return rows;
}

function checkLinksAndDepth(rep) {
  rep.start(6, 'Case-sensitive internal links & 1-hop reference depth gate');
  const slugCache = new Map();
  const getSlugs = (absFile) => {
    if (!slugCache.has(absFile)) {
      slugCache.set(absFile, extractHeadingSlugs(fs.readFileSync(absFile, 'utf8')));
    }
    return slugCache.get(absFile);
  };

  const mdFiles = [];
  if (fs.existsSync(SKILL_DIR)) {
    const { files } = walkFiles(SKILL_DIR);
    for (const f of files) {
      if (f.endsWith('.md')) mdFiles.push({ path: f, scope: 'skill' });
    }
  }
  const readmePath = path.join(ROOT, 'README.md');
  if (fs.existsSync(readmePath)) {
    mdFiles.push({ path: readmePath, scope: 'readme' });
  }

  let totalChecked = 0;
  for (const item of mdFiles) {
    const text = fs.readFileSync(item.path, 'utf8');
    const links = extractMarkdownLinks(text);
    const relSrc = relPosix(item.path);
    const inRefsDir = toPosix(path.relative(SKILL_DIR, item.path)).startsWith('references/');

    for (const { target, line } of links) {
      if (
        !target ||
        /^(?:https?|mailto|file|conversation|data):/i.test(target) ||
        target.startsWith('<')
      ) {
        continue;
      }
      const hashIdx = target.indexOf('#');
      const rawPath = hashIdx === -1 ? target : target.slice(0, hashIdx);
      const rawAnchor = hashIdx === -1 ? '' : target.slice(hashIdx + 1);

      let decodedPath = rawPath;
      let decodedAnchor = rawAnchor;
      try {
        decodedPath = decodeURIComponent(rawPath);
        decodedAnchor = decodeURIComponent(rawAnchor);
      } catch {
        // Keep raw if not valid percent-encoding.
      }

      if (item.scope === 'readme' && toPosix(decodedPath).replace(/^\.\//, '').startsWith('docs/research/')) {
        continue;
      }

      totalChecked += 1;
      const targetAbs = decodedPath ? path.resolve(path.dirname(item.path), decodedPath) : item.path;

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
        rep.error(`${relSrc}:${line} broken or wrong-case link target "${target}"`);
        continue;
      }

      if (decodedAnchor && fs.lstatSync(targetAbs).isFile() && targetAbs.endsWith('.md')) {
        const slugs = getSlugs(targetAbs);
        const anchorLower = decodedAnchor.toLowerCase();
        if (!slugs.has(decodedAnchor) && !slugs.has(anchorLower)) {
          rep.error(`${relSrc}:${line} missing anchor "#${decodedAnchor}" in ${relPosix(targetAbs)}`);
        }
      }
    }
  }
  rep.note(`${totalChecked} relative links verified across ${mdFiles.length} Markdown files`);
}

function checkYamlBlocks(rep) {
  rep.start(7, 'YAML parse check (workflow files + fenced skill blocks)');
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
      const blocks = extractFencedBlocks(fs.readFileSync(f, 'utf8'));
      for (const b of blocks) {
        if (b.lang !== 'yaml' && b.lang !== 'yml') continue;
        validateYamlString(`${relPosix(f)}:${b.startLine}`, b.content, true);
      }
    }
  }
  rep.note(`${parsedCount} YAML documents/blocks parsed cleanly`);
}

function checkSecurityAndAntiHallucination(rep) {
  rep.start(8, 'Security, secret, shell-safety & anti-hallucination scan');
  const { files } = walkFiles(ROOT);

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

    if (rel.startsWith('docs/research/') || rel.startsWith('tests/fixtures/')) continue;

    if (rel.startsWith(`skills/${SKILL_NAME}/scripts/`) && ext === '.mjs') {
      if (/\bchild_process\.exec(?:Sync)?\s*\(/.test(text) || /import\s*\{[^}]*\bexec(?:Sync)?\b[^}]*\}\s*from\s*['"](?:node:)?child_process['"]/.test(text)) {
        rep.error(`${rel}: forbidden child_process exec()/execSync() usage (use execFileSync)`);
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
      for (const sm of text.matchAll(/@([0-9a-f]{40})\b/gi)) {
        const sha = sm[1].toLowerCase();
        if (!ALLOWLISTED_SHAS.has(sha)) {
          rep.error(`${rel}: unallowlisted 40-char SHA "${sha}" in workflow file`);
        }
      }
    }

    if (rel.startsWith(`skills/${SKILL_NAME}/`) && ext === '.md') {
      const blocks = extractFencedBlocks(text);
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
          const shaMatches = b.content.matchAll(/@([0-9a-f]{40})\b/gi);
          for (const sm of shaMatches) {
            const sha = sm[1].toLowerCase();
            if (!ALLOWLISTED_SHAS.has(sha)) {
              rep.error(`${rel}:${b.startLine}: unallowlisted 40-char SHA "${sha}" in skill YAML fence`);
            }
          }
        }
      }
    }
  }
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
      const scanPkgDir = (dir) => {
        for (const entry of fs.readdirSync(dir)) {
          if (entry.startsWith('.')) continue;
          const full = path.join(dir, entry);
          if (!fs.lstatSync(full).isDirectory()) continue;
          if (entry.startsWith('@')) {
            scanPkgDir(full);
            continue;
          }
          const depPkgPath = path.join(full, 'package.json');
          if (!fs.existsSync(depPkgPath)) continue;
          const depPkg = JSON.parse(fs.readFileSync(depPkgPath, 'utf8'));
          const spdx = typeof depPkg.license === 'string' ? depPkg.license : depPkg.license?.type;
          if (!spdx || !PERMISSIVE_LICENSES.has(spdx)) {
            rep.error(`Non-permissive dependency license: ${depPkg.name}@${depPkg.version} (${spdx ?? 'missing'})`);
          } else {
            rep.note(`${depPkg.name}@${depPkg.version}: ${spdx}`);
          }
        }
      };
      scanPkgDir(nmDir);
    } else if (pkg.devDependencies && Object.keys(pkg.devDependencies).length > 0) {
      rep.warn('node_modules/ absent; run npm.cmd install to audit installed devDependency licenses');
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

function checkFreshness(rep) {
  rep.start(10, 'Platform baseline freshness TTL (90 days)');
  const baselinePath = path.join(SKILL_DIR, 'references', 'platform-baseline.md');
  if (!fs.existsSync(baselinePath)) {
    rep.error(`Missing ${relPosix(baselinePath)}`);
    return;
  }
  const text = fs.readFileSync(baselinePath, 'utf8');
  const m = text.match(/last_verified\s*:\s*['"`]?(\d{4}-\d{2}-\d{2})['"`]?/i);
  if (!m) {
    rep.error('references/platform-baseline.md is missing "last_verified: YYYY-MM-DD"');
    return;
  }
  const parsed = Date.parse(`${m[1]}T00:00:00Z`);
  if (Number.isNaN(parsed)) {
    rep.error(`Invalid last_verified date "${m[1]}"`);
    return;
  }
  const ageDays = Math.floor((Date.now() - parsed) / 86_400_000);
  if (ageDays > 90) {
    rep.warn(`platform-baseline.md last_verified=${m[1]} is ${ageDays} days old (> 90d TTL); refresh volatile tags/prices`);
  } else {
    rep.note(`last_verified=${m[1]} (${ageDays}d old, TTL=90d)`);
  }
}

function checkGhSkillPublish(rep, skipGh) {
  rep.start(11, 'Optional gh skill publish --dry-run check');
  if (skipGh) {
    rep.skip('Skipped via --skip-gh');
    return;
  }
  try {
    execFileSync('gh', ['skill', '--help'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: 'pipe',
      shell: false,
    });
  } catch {
    rep.skip('gh CLI or "gh skill" subcommand unavailable on this host');
    return;
  }

  try {
    const out = execFileSync('gh', ['skill', 'publish', '--dry-run'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: 'pipe',
      shell: false,
    });
    const firstLine = (out || '').trim().split('\n')[0] || 'dry-run passed';
    rep.note(firstLine);
  } catch (err) {
    const combined = `${err.stdout || ''}\n${err.stderr || ''}`.trim();
    const noRemote = /not a git repository|no git remote|could not determine.*repository|authentication|not logged/i.test(combined);
    if (noRemote) {
      rep.warn(`gh skill publish --dry-run skipped/unconfigured: ${combined.split('\n')[0]}`);
    } else {
      rep.error(`gh skill publish --dry-run failed: ${combined.split('\n').slice(0, 3).join(' | ')}`);
    }
  }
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

function main() {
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

main();
