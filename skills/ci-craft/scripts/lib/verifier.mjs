// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Sub-100ms closed-loop post-edit repository diff verifier (7 stateful guards, 0-spawn git tree reader).

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { readFile as readFileAsync, readdir as readdirAsync } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { inflateSync } from 'node:zlib';
import {
  decodeTextBuffer,
  emitCliError,
  escapeMd,
  readBoundedText,
  round2,
  sanitizeIdentifier,
  toPosix,
} from './stats.mjs';

let ciEngine = null;
let baselineMod = null;
let localRequire = null;

function getLocalRequire() {
  if (!localRequire) localRequire = createRequire(import.meta.url);
  return localRequire;
}

async function ensureCiEngineAsync() {
  if (ciEngine) return ciEngine;
  const [auditMod, graphMod, exprMod, yamlMod] = await Promise.all([
    import('./audit-engine.mjs'),
    import('./workflow-graph.mjs'),
    import('./expr-gha.mjs'),
    import('./yaml-lite.mjs'),
  ]);
  ciEngine = {
    auditRepo: auditMod.auditRepo,
    buildRepoCiGraph: graphMod.buildRepoCiGraph,
    callsAlways: exprMod.callsAlways,
    checksNeedsResult: exprMod.checksNeedsResult,
    extractGhaExpressions: exprMod.extractGhaExpressions,
    getVal: yamlMod.getVal,
    toJS: yamlMod.toJS,
  };
  return ciEngine;
}

function ensureCiEngineSync() {
  if (ciEngine) return ciEngine;
  const req = getLocalRequire();
  const auditMod = req('./audit-engine.mjs');
  const graphMod = req('./workflow-graph.mjs');
  const exprMod = req('./expr-gha.mjs');
  const yamlMod = req('./yaml-lite.mjs');
  ciEngine = {
    auditRepo: auditMod.auditRepo,
    buildRepoCiGraph: graphMod.buildRepoCiGraph,
    callsAlways: exprMod.callsAlways,
    checksNeedsResult: exprMod.checksNeedsResult,
    extractGhaExpressions: exprMod.extractGhaExpressions,
    getVal: yamlMod.getVal,
    toJS: yamlMod.toJS,
  };
  return ciEngine;
}

function ensureBaselineSync() {
  if (baselineMod) return baselineMod;
  baselineMod = getLocalRequire()('./baseline.mjs');
  return baselineMod;
}

function stripCodeCommentsAndStrings(src, filePath = '') {
  const re = /\.(?:py|rb)$/i.test(filePath)
    ? /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|#[^\r\n]*/g
    : /`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g;
  return String(src ?? '').replace(re, (m) => (m[0] === '/' || m[0] === '#' ? '' : '""'));
}

function globToRegExp(pat) {
  const norm = toPosix(String(pat ?? '')).trim().replace(/^\.\//, '').replace(/\/+$/, '');
  const body = norm
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '(?:.+/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  return new RegExp(`^${body}$`);
}

export const SNAPSHOT_USAGE = [
  'Usage: ci-craft.mjs snapshot [--root <dir>] [--git-ref <HEAD|sha>] [--out <before.snapshot.json>]',
  '  [--format json|compact|md] [-h]',
].join('\n');

export const VERIFY_USAGE = [
  'Usage: ci-craft.mjs verify [--before <HEAD|git-ref|snapshot.json|dir>] [--after <dir>]',
  '  [--packet <packet.json>] [--owns-files <csv>] [--read-only-deps <csv>] [--required-checks <csv>]',
  '  [--claims <claims.json>] [--report <report.md>] [--allow-check-rename] [--allow-deploy-change]',
  '  [--allow-new-shas] [--online] [--format json|compact|md] [-h]',
].join('\n');

const EXEC_OPTS = {
  encoding: 'utf8',
  shell: false,
  timeout: 8_000,
  maxBuffer: 20 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe'],
};

const FIXTURE_REL_RE = /(?:^|\/)(?:evals|tests?|spec|__tests__)\/fixtures\//i;
const REPORT_MD_RE = /(?:^|\/)(?:report|summary|audit[-_]?report|pr[-_]?summary)\.md$/i;

const CI_AND_MANIFEST_RE = new RegExp([
  '^(?:\\.github\\/(?:workflows\\/[^/]+\\.ya?ml|actions\\/(?:.+\\/)?action\\.ya?ml|dependabot\\.ya?ml)',
  '|action\\.ya?ml|\\.gitlab-ci\\.yml|(?:.+\\/)?package\\.json|pnpm-workspace\\.yaml|nx\\.json|turbo\\.json',
  '|\\.npmrc|bunfig\\.toml|pyproject\\.toml|Cargo\\.toml|go\\.mod)$',
].join(''), 'i');

const TEST_FILE_RE = new RegExp([
  '(?:^|\\/)(?:__tests__|tests?|spec|src\\/test)\\/|\\.(?:test|spec)\\.[a-z0-9]+$',
  '|(?:^|\\/)(?:test_[^/]+\\.py|[^/]+_test\\.(?:py|go)|[^/]+Tests?\\.(?:cs|java|kt)|[^/]+_spec\\.rb)$',
].join(''), 'i');

const TEST_CODE_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|rs|go|java|kt|cs|rb)$/i;
const DEPLOY_FILE_RE = /(?:^|\/|[-_.])(?:deploy|release|publish|prod)(?:[-_.]|\.ya?ml$)/i;
const DEPLOY_NAME_RE = /\b(?:deploy|release|production|publish)\b/i;
const GATE_LABEL_RE = /(?:^|[-_\s])(?:gate|all[-_\s]?green|required)(?:$|[-_\s])/i;
const ACTION_SHA_PIN_RE = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/[^\s@]*)?@([0-9a-f]{40})$/i;

const TAINT_OR_INJECT_RE = new RegExp([
  '^GHA-(?:TAINT-|EXPR-INJECTION|GITHUB-ENV-INJECTION|ENV-SHELL-EXEC',
  '|PULL-REQUEST-TARGET|AI-AGENT-UNSAFE|WORKFLOW-RUN-ARTIFACT|ISSUE-COMMENT-UNSAFE)',
].join(''));

const ASSERT_CALL_RE = new RegExp([
  '\\b(?:assert(?:\\s*\\.\\s*[A-Za-z_]\\w*|\\s*\\(|_eq!|_ne!|!)|expect\\s*\\(',
  '|should\\s*\\.[A-Za-z_]|require\\.(?:NoError|Equal|True|False)|Assert\\.[A-Za-z_]\\w*)',
].join(''), 'g');

const PY_ASSERT_RE = /(?:^|[;\n]\s*)assert\s+[^\n#]+/g;
const SLEEP_CALL_RE = new RegExp([
  '\\b(?:setTimeout|waitForTimeout)\\s*\\(',
  '|\\b(?:time\\.sleep|Thread\\.sleep|Task\\.Delay|cy\\.wait)\\s*\\(|\\bsleep\\s*\\(\\s*\\d',
].join(''), 'g');

const SKIP_ONLY_RE = new RegExp([
  '\\b(?:it|test|describe|context)\\s*\\.\\s*(?:skip|only|todo)\\s*\\(',
  '|\\b(?:xit|xtest|xdescribe|fit|fdescribe)\\s*\\(|@pytest\\.mark\\.skip\\b|@Disabled\\b|#\\[ignore\\]',
].join(''), 'g');

const USES_YAML_LINE_RE = /(?:^|[\s,-])uses\s*:\s*['"]?([^\s'"#,}]+)['"]?/gm;
const SEV_SCORE = { critical: 10, high: 5, medium: 2, low: 1 };

const VERIFIED_REPO_SHAS = new Set([
  'astral-sh/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951',
  'astral-sh/setup-uv@1db35dd8eee11c5894872e0b383ae6c406cf738d',
  'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
  'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce',
  'zizmorcore/zizmor-action@1b4550e929643b8b26a62303c6bd64814271a4f1',
  'taiki-e/install-action@b4a0145386adfac90a0e85917a881f5755a52721',
  'taiki-e/install-action@ba5e746c23a7afe3397118297613968c6e2d46e6',
  'zizmorcore/zizmor@0af0be985a4cae71ecfaa64ef574a94b35dc722a',
]);

function buildBaselineAllowedShas(extraAllow = []) {
  const { loadAdvisories, loadBaseline, loadCoreActions } = ensureBaselineSync();
  const allowed = new Set(VERIFIED_REPO_SHAS);
  const base = loadBaseline();
  for (const [repo, meta] of Object.entries(loadCoreActions(base))) {
    if (meta?.sha) allowed.add(`${repo.toLowerCase()}@${meta.sha.toLowerCase()}`);
  }
  for (const adv of loadAdvisories(base)) {
    if (Array.isArray(adv.safe_shas) && typeof adv.target === 'string') {
      for (const sha of adv.safe_shas) {
        allowed.add(`${adv.target.toLowerCase()}@${String(sha).toLowerCase()}`);
      }
    }
  }
  for (const item of extraAllow) {
    if (typeof item === 'string' && item.includes('@')) allowed.add(item.trim().toLowerCase());
  }
  return allowed;
}

function isCiOrManifestFile(relPath) {
  return !FIXTURE_REL_RE.test(relPath) && CI_AND_MANIFEST_RE.test(relPath);
}

function isVerifyRelevantFile(relPath, checkReports = false) {
  if (isCiOrManifestFile(relPath)) return true;
  if (!FIXTURE_REL_RE.test(relPath) && /\.ya?ml$/i.test(relPath)) return true;
  if (isTestCodeFile(relPath)) return true;
  if (checkReports && REPORT_MD_RE.test(relPath)) return true;
  return false;
}

function parseCsv(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.flatMap((x) => parseCsv(x));
  return String(raw).split(',').map((s) => s.trim()).filter(Boolean);
}

function gitBlobSha1(bufOrStr) {
  const buf = Buffer.isBuffer(bufOrStr) ? bufOrStr : Buffer.from(String(bufOrStr), 'utf8');
  return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

function isTestCodeFile(relPath) {
  return !FIXTURE_REL_RE.test(relPath) && TEST_FILE_RE.test(relPath) && TEST_CODE_EXT_RE.test(relPath);
}

function measureTestSource(text, relPath) {
  const stripped = stripCodeCommentsAndStrings(text, relPath);
  const jsAsserts = (stripped.match(ASSERT_CALL_RE) ?? []).length;
  const pyAsserts = /\.py$/i.test(relPath) ? (stripped.match(PY_ASSERT_RE) ?? []).length : 0;
  return {
    assertions: jsAsserts + pyAsserts,
    sleeps: (stripped.match(SLEEP_CALL_RE) ?? []).length,
    skips_or_only: (stripped.match(SKIP_ONLY_RE) ?? []).length,
  };
}

// --- Zero-Spawn Pure-JS Git Object/Tree Reader (with literal 'git' CLI fallback) ---

function resolveGitDirs(startDir) {
  let cur = path.resolve(startDir);
  for (let depth = 0; depth < 12; depth += 1) {
    const dotGit = path.join(cur, '.git');
    if (existsSync(dotGit)) {
      const st = lstatSync(dotGit);
      if (st.isDirectory()) return { workTree: cur, gitDir: dotGit, commonDir: dotGit };
      if (st.isFile()) {
        const ptr = readFileSync(dotGit, 'utf8').trim();
        const m = ptr.match(/^gitdir:\s*(.+)$/i);
        if (m) {
          const gitDir = path.resolve(cur, m[1].trim());
          const commonFile = path.join(gitDir, 'commondir');
          const commonDir = existsSync(commonFile)
            ? path.resolve(gitDir, readFileSync(commonFile, 'utf8').trim())
            : gitDir;
          return { workTree: cur, gitDir, commonDir };
        }
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

function readPackedRefSha(commonDir, refName) {
  const pFile = path.join(commonDir, 'packed-refs');
  if (!existsSync(pFile)) return null;
  for (const line of readFileSync(pFile, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#') || line.startsWith('^')) continue;
    if (line.indexOf(' ') === 40 && line.slice(41).trim() === refName) {
      return line.slice(0, 40).toLowerCase();
    }
  }
  return null;
}

function resolveSymbolicRefPure(gitInfo, name, hops = 0) {
  if (hops > 8) return null;
  if (/^[0-9a-f]{40}$/i.test(name)) return name.toLowerCase();
  const { gitDir, commonDir } = gitInfo;
  const candidates = name === 'HEAD'
    ? [path.join(gitDir, 'HEAD')]
    : [
        path.join(gitDir, name),
        path.join(commonDir, name),
        path.join(commonDir, 'refs', 'heads', name),
        path.join(commonDir, 'refs', 'tags', name),
        path.join(commonDir, 'refs', 'remotes', name),
      ];
  for (const cand of candidates) {
    if (existsSync(cand) && statSync(cand).isFile()) {
      const txt = readFileSync(cand, 'utf8').trim();
      if (txt.startsWith('ref:')) return resolveSymbolicRefPure(gitInfo, txt.slice(4).trim(), hops + 1);
      if (/^[0-9a-f]{40}$/i.test(txt)) return txt.toLowerCase();
    }
  }
  for (const fullRef of [name, `refs/heads/${name}`, `refs/tags/${name}`, `refs/remotes/${name}`]) {
    const packed = readPackedRefSha(commonDir, fullRef);
    if (packed) return packed;
  }
  return null;
}

function resolveRefShaPure(gitInfo, rawRef) {
  let baseName = rawRef;
  let parentHops = 0;
  const tildeMatch = rawRef.match(/^(.+?)~(\d+)$/);
  const caretMatch = rawRef.match(/^(.+?)(\^+)$/);
  if (tildeMatch) {
    baseName = tildeMatch[1];
    parentHops = Number(tildeMatch[2]);
  } else if (caretMatch) {
    baseName = caretMatch[1];
    parentHops = caretMatch[2].length;
  }
  const sha = resolveSymbolicRefPure(gitInfo, baseName);
  return sha ? { sha, parentHops } : null;
}

function applyGitDelta(baseBuf, deltaBuf) {
  let pos = 0;
  const readVarInt = () => {
    let val = 0;
    let shift = 0;
    while (pos < deltaBuf.length) {
      const b = deltaBuf[pos];
      pos += 1;
      val |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    return val >>> 0;
  };
  readVarInt();
  const targetSize = readVarInt();
  const out = Buffer.allocUnsafe(targetSize);
  let outPos = 0;

  while (pos < deltaBuf.length) {
    const cmd = deltaBuf[pos];
    pos += 1;
    if (cmd & 0x80) {
      let cpOff = 0;
      let cpSize = 0;
      for (let bit = 0; bit < 4; bit += 1) {
        if (cmd & (1 << bit)) { cpOff |= deltaBuf[pos] << (bit * 8); pos += 1; }
      }
      for (let bit = 0; bit < 3; bit += 1) {
        if (cmd & (0x10 << bit)) { cpSize |= deltaBuf[pos] << (bit * 8); pos += 1; }
      }
      if (cpSize === 0) cpSize = 0x10000;
      const uOff = cpOff >>> 0;
      baseBuf.copy(out, outPos, uOff, uOff + cpSize);
      outPos += cpSize;
    } else if (cmd > 0) {
      deltaBuf.copy(out, outPos, pos, pos + cmd);
      pos += cmd;
      outPos += cmd;
    }
  }
  return out.subarray(0, outPos);
}

function findPackEntryOffset(pk, shaBytes) {
  const firstByte = shaBytes[0];
  let left = firstByte === 0 ? 0 : pk.idxBuf.readUInt32BE(8 + (firstByte - 1) * 4);
  let right = pk.idxBuf.readUInt32BE(8 + firstByte * 4) - 1;
  while (left <= right) {
    const mid = (left + right) >>> 1;
    const cmp = Buffer.compare(shaBytes, pk.idxBuf.subarray(1032 + mid * 20, 1032 + (mid + 1) * 20));
    if (cmp === 0) {
      const offTableStart = 1032 + pk.total * 24;
      const packOff = pk.idxBuf.readUInt32BE(offTableStart + mid * 4);
      if (packOff & 0x80000000) {
        const largeStart = offTableStart + pk.total * 4 + (packOff & 0x7fffffff) * 8;
        return Number(pk.idxBuf.readBigUInt64BE(largeStart));
      }
      return packOff;
    }
    if (cmp < 0) right = mid - 1;
    else left = mid + 1;
  }
  return -1;
}

function createGitObjectReader(commonDir) {
  const objDir = path.join(commonDir, 'objects');
  const packDir = path.join(objDir, 'pack');
  let packs = null;
  const cache = new Map();

  const loadPacks = () => {
    if (packs !== null) return packs;
    packs = [];
    if (!existsSync(packDir)) return packs;
    for (const entry of readdirSync(packDir)) {
      if (!entry.endsWith('.idx')) continue;
      const idxPath = path.join(packDir, entry);
      const packPath = path.join(packDir, `${entry.slice(0, -4)}.pack`);
      if (!existsSync(packPath)) continue;
      const idxBuf = readFileSync(idxPath);
      if (idxBuf.length >= 1032 && idxBuf.readUInt32BE(0) === 0xff744f63 && idxBuf.readUInt32BE(4) === 2) {
        packs.push({ idxBuf, packPath, packBuf: null, total: idxBuf.readUInt32BE(8 + 255 * 4) });
      }
    }
    return packs;
  };

  const readPackAt = (pk, offset) => {
    if (!pk.packBuf) pk.packBuf = readFileSync(pk.packPath);
    const buf = pk.packBuf;
    let pos = offset;
    let b = buf[pos];
    pos += 1;
    const typeNum = (b >> 4) & 7;
    while (b & 0x80) { b = buf[pos]; pos += 1; }
    const TYPE_NAMES = ['', 'commit', 'tree', 'blob', 'tag'];
    if (typeNum >= 1 && typeNum <= 4) {
      return { type: TYPE_NAMES[typeNum], data: inflateSync(buf.subarray(pos)) };
    }
    if (typeNum === 6) {
      let c = buf[pos];
      pos += 1;
      let negOff = c & 0x7f;
      while (c & 0x80) { c = buf[pos]; pos += 1; negOff = ((negOff + 1) * 128) + (c & 0x7f); }
      const base = readPackAt(pk, offset - negOff);
      return { type: base.type, data: applyGitDelta(base.data, inflateSync(buf.subarray(pos))) };
    }
    if (typeNum === 7) {
      const base = readObject(buf.subarray(pos, pos + 20).toString('hex'));
      if (!base) return null;
      return { type: base.type, data: applyGitDelta(base.data, inflateSync(buf.subarray(pos + 20))) };
    }
    return null;
  };

  function readObject(shaHex) {
    const sha = shaHex.toLowerCase();
    if (cache.has(sha)) return cache.get(sha);
    const loosePath = path.join(objDir, sha.slice(0, 2), sha.slice(2));
    if (existsSync(loosePath)) {
      const raw = inflateSync(readFileSync(loosePath));
      const nul = raw.indexOf(0);
      const res = { type: raw.subarray(0, nul).toString('utf8').split(' ')[0], data: raw.subarray(nul + 1) };
      cache.set(sha, res);
      return res;
    }
    const shaBytes = Buffer.from(sha, 'hex');
    for (const pk of loadPacks()) {
      const packOff = findPackEntryOffset(pk, shaBytes);
      if (packOff !== -1) {
        const res = readPackAt(pk, packOff);
        if (res) cache.set(sha, res);
        return res;
      }
    }
    return null;
  }

  return { readObject };
}

function walkGitTreePure(reader, treeSha, prefix, outHashes) {
  const obj = reader.readObject(treeSha);
  if (!obj || obj.type !== 'tree') throw new Error(`Missing git tree ${treeSha}`);
  const buf = obj.data;
  let pos = 0;
  while (pos < buf.length) {
    const sp = buf.indexOf(0x20, pos);
    const nul = buf.indexOf(0x00, sp + 1);
    if (sp === -1 || nul === -1 || nul + 20 > buf.length) break;
    const mode = buf.subarray(pos, sp).toString('utf8');
    const name = buf.subarray(sp + 1, nul).toString('utf8');
    const entrySha = buf.subarray(nul + 1, nul + 21).toString('hex');
    pos = nul + 21;

    if (name === '.git' || name === 'node_modules' || mode === '160000' || mode === '120000') continue;
    const rel = prefix ? `${prefix}/${name}` : name;
    if (mode === '40000' || mode === '040000') walkGitTreePure(reader, entrySha, rel, outHashes);
    else outHashes.set(rel, entrySha);
  }
}

function peelCommitTreePure(reader, initSha, initHops) {
  let curSha = initSha;
  let remHops = initHops;
  for (let hop = 0; hop < 20; hop += 1) {
    const obj = reader.readObject(curSha);
    if (!obj) return null;
    const txt = obj.data.toString('utf8');
    if (obj.type === 'tag') {
      const m = txt.match(/^object\s+([0-9a-f]{40})/m);
      if (!m) return null;
      curSha = m[1];
      continue;
    }
    if (obj.type !== 'commit') return null;
    if (remHops > 0) {
      const pm = txt.match(/^parent\s+([0-9a-f]{40})/m);
      if (!pm) return null;
      curSha = pm[1];
      remHops -= 1;
      continue;
    }
    const tm = txt.match(/^tree\s+([0-9a-f]{40})/m);
    return tm ? { commitSha: curSha, treeSha: tm[1] } : null;
  }
  return null;
}

function loadGitSnapshotPure(absRoot, cleanRef, afterHashes = null) {
  const gitInfo = resolveGitDirs(absRoot);
  if (!gitInfo) return null;
  const resolved = resolveRefShaPure(gitInfo, cleanRef);
  if (!resolved) return null;

  const reader = createGitObjectReader(gitInfo.commonDir);
  const peeled = peelCommitTreePure(reader, resolved.sha, resolved.parentHops);
  if (!peeled) return null;

  const allTreeHashes = new Map();
  walkGitTreePure(reader, peeled.treeSha, '', allTreeHashes);

  const subPrefix = toPosix(path.relative(gitInfo.workTree, absRoot));
  const scopedHashes = {};
  for (const [fullRel, blobSha] of allTreeHashes.entries()) {
    if (!subPrefix || subPrefix === '.') scopedHashes[fullRel] = blobSha;
    else if (fullRel.startsWith(`${subPrefix}/`)) scopedHashes[fullRel.slice(subPrefix.length + 1)] = blobSha;
  }

  const fileContents = {};
  const testMetrics = {};
  for (const [rel, blobSha] of Object.entries(scopedHashes)) {
    const needCi = isCiOrManifestFile(rel);
    const isTest = isTestCodeFile(rel);
    if (!needCi && !(isTest && (!afterHashes || afterHashes[rel] !== blobSha))) continue;
    const blob = reader.readObject(blobSha);
    if (!blob || blob.type !== 'blob' || blob.data.length > 2 * 1024 * 1024) continue;
    const txt = blob.data.toString('utf8');
    if (needCi) fileContents[rel] = txt;
    if (isTest) testMetrics[rel] = measureTestSource(txt, rel);
  }

  return {
    schema_version: 2,
    kind: 'ci-craft-snapshot',
    source: `git:${cleanRef}`,
    commit_sha: peeled.commitSha,
    root: toPosix(absRoot),
    partial_test_metrics: Boolean(afterHashes),
    file_hashes: scopedHashes,
    file_contents: fileContents,
    test_file_metrics: testMetrics,
  };
}

function loadGitSnapshotFallbackCli(absRoot, cleanRef, afterHashes = null) {
  const lsOut = execFileSync('git', ['-C', absRoot, 'ls-tree', '-r', cleanRef], EXEC_OPTS);
  const fileHashes = {};
  for (const line of lsOut.split(/\r?\n/)) {
    const tab = line.indexOf('\t');
    if (tab === -1) continue;
    const meta = line.slice(0, tab).trim().split(/\s+/);
    const rel = toPosix(line.slice(tab + 1).trim());
    if (meta[0] === '160000' || meta[0] === '120000' || rel.startsWith('node_modules/')) continue;
    if (meta[1] === 'blob' && /^[0-9a-f]{40}$/i.test(meta[2])) fileHashes[rel] = meta[2].toLowerCase();
  }

  const fileContents = {};
  const testMetrics = {};
  for (const [rel, sha] of Object.entries(fileHashes)) {
    const needCi = isCiOrManifestFile(rel);
    const isTest = isTestCodeFile(rel);
    if (!needCi && !(isTest && (!afterHashes || afterHashes[rel] !== sha))) continue;
    try {
      const txt = execFileSync('git', ['-C', absRoot, 'show', `${cleanRef}:${rel}`], EXEC_OPTS);
      if (needCi) fileContents[rel] = txt;
      if (isTest) testMetrics[rel] = measureTestSource(txt, rel);
    } catch {
      // Ignore oversize/unreadable blobs.
    }
  }

  return {
    schema_version: 2,
    kind: 'ci-craft-snapshot',
    source: `git:${cleanRef}`,
    root: toPosix(absRoot),
    partial_test_metrics: Boolean(afterHashes),
    file_hashes: fileHashes,
    file_contents: fileContents,
    test_file_metrics: testMetrics,
  };
}

const SNAP_SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'target',
  '.next', 'vendor', 'coverage', '__pycache__', '.venv',
]);

function ingestSnapshotBuffer(rel, rawBuf, { fileBuffers, fileHashes, fileContents, testMetrics, skipTestMetrics }) {
  if (rawBuf.length > 5 * 1024 * 1024) return;
  if (fileBuffers) fileBuffers[rel] = rawBuf;
  else fileHashes[rel] = gitBlobSha1(rawBuf);

  if (rawBuf.length <= 2 * 1024 * 1024) {
    if (isCiOrManifestFile(rel)) {
      fileContents[rel] = decodeTextBuffer(rawBuf);
    } else if (!skipTestMetrics && isTestCodeFile(rel)) {
      testMetrics[rel] = measureTestSource(decodeTextBuffer(rawBuf), rel);
    }
  }
}

function buildDirectorySnapshot(absDir, opts = {}) {
  const {
    skipTestMetrics = false,
    keepBuffers = false,
    onlyVerifyRelevant = false,
    checkReports = false,
  } = opts;
  const fileHashes = {};
  const fileBuffers = keepBuffers ? {} : null;
  const unreadPresent = onlyVerifyRelevant ? new Set() : null;
  const fileContents = {};
  const testMetrics = {};
  const stack = [['', 0]];
  let count = 0;

  while (stack.length > 0 && count < 50_000) {
    const [dir, depth] = stack.pop();
    let ents = [];
    try {
      ents = depth <= 32 ? readdirSync(dir ? path.join(absDir, dir) : absDir, { withFileTypes: true }) : [];
    } catch {
      continue;
    }
    ents.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of ents) {
      if (e.isSymbolicLink()) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SNAP_SKIP_DIRS.has(e.name) && depth < 32) stack.push([rel, depth + 1]);
        continue;
      }
      if (!e.isFile()) continue;
      count += 1;
      if (onlyVerifyRelevant && !isVerifyRelevantFile(rel, checkReports)) {
        unreadPresent.add(rel);
        continue;
      }
      let rawBuf = null;
      try {
        rawBuf = readFileSync(path.join(absDir, rel));
      } catch {
        continue;
      }
      ingestSnapshotBuffer(rel, rawBuf, { fileBuffers, fileHashes, fileContents, testMetrics, skipTestMetrics });
    }
  }

  return {
    schema_version: 2,
    kind: 'ci-craft-snapshot',
    source: toPosix(absDir),
    root: toPosix(absDir),
    is_directory_live: true,
    partial_test_metrics: skipTestMetrics,
    file_hashes: fileHashes,
    ...(fileBuffers ? { file_buffers: fileBuffers } : {}),
    ...(unreadPresent ? { unread_present: unreadPresent } : {}),
    file_contents: fileContents,
    test_file_metrics: testMetrics,
  };
}

async function buildDirectorySnapshotAsync(absDir, opts = {}) {
  const {
    skipTestMetrics = false,
    keepBuffers = false,
    onlyVerifyRelevant = false,
    checkReports = false,
  } = opts;
  const fileHashes = {};
  const fileBuffers = keepBuffers ? {} : null;
  const unreadPresent = onlyVerifyRelevant ? new Set() : null;
  const fileContents = {};
  const testMetrics = {};
  const toRead = [];
  let count = 0;

  async function walkDir(dir, depth) {
    if (depth > 32 || count >= 50_000) return;
    let ents = [];
    try {
      ents = await readdirAsync(dir ? path.join(absDir, dir) : absDir, { withFileTypes: true });
    } catch {
      return;
    }
    const subDirs = [];
    for (const e of ents) {
      if (e.isSymbolicLink()) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SNAP_SKIP_DIRS.has(e.name) && depth < 32) subDirs.push(walkDir(rel, depth + 1));
      } else if (e.isFile() && count < 50_000) {
        count += 1;
        if (onlyVerifyRelevant && !isVerifyRelevantFile(rel, checkReports)) unreadPresent.add(rel);
        else toRead.push(rel);
      }
    }
    if (subDirs.length > 0) await Promise.all(subDirs);
  }

  await walkDir('', 0);
  toRead.sort();

  const BATCH = 64;
  for (let i = 0; i < toRead.length; i += BATCH) {
    const slice = toRead.slice(i, i + BATCH);
    const bufs = await Promise.all(
      slice.map(async (rel) => {
        try {
          return await readFileAsync(path.join(absDir, rel));
        } catch {
          return null;
        }
      }),
    );
    for (let j = 0; j < slice.length; j += 1) {
      if (bufs[j]) {
        ingestSnapshotBuffer(slice[j], bufs[j], {
          fileBuffers,
          fileHashes,
          fileContents,
          testMetrics,
          skipTestMetrics,
        });
      }
    }
  }

  return {
    schema_version: 2,
    kind: 'ci-craft-snapshot',
    source: toPosix(absDir),
    root: toPosix(absDir),
    is_directory_live: true,
    partial_test_metrics: skipTestMetrics,
    file_hashes: fileHashes,
    ...(fileBuffers ? { file_buffers: fileBuffers } : {}),
    ...(unreadPresent ? { unread_present: unreadPresent } : {}),
    file_contents: fileContents,
    test_file_metrics: testMetrics,
  };
}

export function createSnapshot(rootOrOpts = {}, maybeOpts = {}) {
  const opts = typeof rootOrOpts === 'string'
    ? { ...(maybeOpts ?? {}), root: rootOrOpts }
    : (rootOrOpts && typeof rootOrOpts === 'object' ? rootOrOpts : {});
  const absRoot = path.resolve(opts.root ?? '.');
  let st = null;
  try {
    st = statSync(absRoot);
  } catch {
    st = null;
  }
  if (!st?.isDirectory()) throw new Error(`Root directory does not exist: ${opts.root ?? '.'}`);

  let snap = null;
  if (opts.gitRef) {
    const cleanRef = String(opts.gitRef).replace(/^git:/i, '').trim();
    snap = loadGitSnapshotPure(absRoot, cleanRef, null) ?? loadGitSnapshotFallbackCli(absRoot, cleanRef, null);
  } else {
    snap = buildDirectorySnapshot(absRoot);
  }

  const { is_directory_live: _live, partial_test_metrics: _part, ...serializable } = snap;
  if (opts.out) {
    writeFileSync(path.resolve(opts.out), `${JSON.stringify(serializable, null, 2)}\n`, 'utf8');
  }
  return serializable;
}

function loadBeforeTarget(beforeSpec, absAfterRoot, afterHashes, dirOpts = {}) {
  if (beforeSpec && typeof beforeSpec === 'object' && beforeSpec.file_hashes) return beforeSpec;
  const spec = String(beforeSpec ?? 'HEAD').trim();
  const explicitGit = spec.startsWith('git:');
  const cleanRef = explicitGit ? spec.slice(4).trim() : spec;

  if (!explicitGit && existsSync(spec)) {
    const st = statSync(spec);
    if (st.isDirectory()) {
      return buildDirectorySnapshot(path.resolve(spec), {
        skipTestMetrics: true,
        keepBuffers: true,
        ...dirOpts,
      });
    }
    if (st.isFile()) {
      const parsed = JSON.parse(readBoundedText(path.resolve(spec), 25 * 1024 * 1024));
      if (!parsed || typeof parsed !== 'object' || !parsed.file_hashes) {
        throw new Error(`Invalid snapshot JSON file: ${spec}`);
      }
      return parsed;
    }
  }

  try {
    return loadGitSnapshotPure(absAfterRoot, cleanRef, afterHashes)
      ?? loadGitSnapshotFallbackCli(absAfterRoot, cleanRef, afterHashes);
  } catch (err) {
    throw new Error(`Unable to resolve --before "${spec}": ${err.message.split(/\r?\n/)[0]}`);
  }
}

async function loadBeforeTargetAsync(beforeSpec, absAfterRoot, afterHashes, dirOpts = {}) {
  if (beforeSpec && typeof beforeSpec === 'object' && beforeSpec.file_hashes) return beforeSpec;
  const spec = String(beforeSpec ?? 'HEAD').trim();
  const explicitGit = spec.startsWith('git:');
  const cleanRef = explicitGit ? spec.slice(4).trim() : spec;

  if (!explicitGit && existsSync(spec)) {
    const st = statSync(spec);
    if (st.isDirectory()) {
      return buildDirectorySnapshotAsync(path.resolve(spec), {
        skipTestMetrics: true,
        keepBuffers: true,
        ...dirOpts,
      });
    }
    if (st.isFile()) {
      const parsed = JSON.parse(readBoundedText(path.resolve(spec), 25 * 1024 * 1024));
      if (!parsed || typeof parsed !== 'object' || !parsed.file_hashes) {
        throw new Error(`Invalid snapshot JSON file: ${spec}`);
      }
      return parsed;
    }
  }

  try {
    return loadGitSnapshotPure(absAfterRoot, cleanRef, afterHashes)
      ?? loadGitSnapshotFallbackCli(absAfterRoot, cleanRef, afterHashes);
  } catch (err) {
    throw new Error(`Unable to resolve --before "${spec}": ${err.message.split(/\r?\n/)[0]}`);
  }
}

// --- Guard Helpers ---

const EMPTY_EVAL = Object.freeze({
  graph: Object.freeze({
    workflows: new Map(),
    gitlab: null,
    missingLocalUses: [],
    callCycles: [],
  }),
  audit: Object.freeze({
    findings: [],
    summary: Object.freeze({ total: 0, critical: 0, high: 0, medium: 0, low: 0 }),
  }),
  files: [],
});

function isFilePresentInSnap(snap, rel) {
  return Boolean(snap.file_buffers?.[rel] || snap.file_hashes?.[rel] || snap.unread_present?.has(rel));
}

function collectAllPresentFiles(snap) {
  const keys = new Set([
    ...Object.keys(snap.file_buffers ?? snap.file_hashes ?? {}),
    ...(snap.unread_present ?? []),
  ]);
  return [...keys].sort();
}

function evaluateSnapshotGraphAndAudit(snap, fallbackRoot) {
  const eng = ensureCiEngineSync();
  const files = collectAllPresentFiles(snap);
  const fileContents = snap.file_contents ?? {};
  const targetRoot = snap.is_directory_live && existsSync(snap.root) ? snap.root : fallbackRoot;
  const graph = eng.buildRepoCiGraph(targetRoot, { files, fileContents });
  const audit = eng.auditRepo(targetRoot, { mode: 'audit', files, graph, fileContents });
  return { graph, audit, files };
}

function areSnapEntriesEqual(beforeSnap, afterSnap, rel) {
  if (beforeSnap.unread_present?.has(rel) || afterSnap.unread_present?.has(rel)) {
    return isFilePresentInSnap(beforeSnap, rel) === isFilePresentInSnap(afterSnap, rel);
  }
  if (beforeSnap.file_buffers && afterSnap.file_buffers) {
    const bb = beforeSnap.file_buffers[rel];
    const ab = afterSnap.file_buffers[rel];
    if (!bb || !ab) return bb === ab;
    return bb.equals(ab);
  }
  return beforeSnap.file_hashes?.[rel] === afterSnap.file_hashes?.[rel];
}

function areCiAndManifestHashesIdentical(beforeSnap, afterSnap) {
  const bKeys = Object.keys(beforeSnap.file_buffers ?? beforeSnap.file_hashes ?? {});
  const aKeys = Object.keys(afterSnap.file_buffers ?? afterSnap.file_hashes ?? {});
  for (const rel of bKeys) {
    if (isCiOrManifestFile(rel) && !areSnapEntriesEqual(beforeSnap, afterSnap, rel)) return false;
  }
  for (const rel of aKeys) {
    if (isCiOrManifestFile(rel) && !areSnapEntriesEqual(beforeSnap, afterSnap, rel)) return false;
  }
  return true;
}

function matchFileRule(relFile, pattern) {
  const normPat = toPosix(pattern).replace(/^\.\//, '').replace(/\/+$/, '');
  if (!normPat) return false;
  if (relFile === normPat || relFile.startsWith(`${normPat}/`)) return true;
  return /[*?[\]]/.test(normPat) ? globToRegExp(normPat).test(relFile) : false;
}

function isHollowRunScript(scriptStr) {
  const lines = String(scriptStr ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter(Boolean);
  if (lines.length === 0) return true;
  return lines.every(
    (l) => /^(?:exit\s+0|true|:|echo(?:\s+[^|;&]+)?|printf(?:\s+[^|;&]+)?)$/i.test(l),
  );
}

function isJobHollowStub(job) {
  if (job.isReusableCall) return false;
  const steps = Array.isArray(job.steps) ? job.steps : [];
  if (steps.length === 0) return true;
  const hasRealAction = steps.some((s) => {
    const u = String(s?.uses ?? '').trim().toLowerCase();
    return Boolean(u) && !u.startsWith('actions/checkout');
  });
  if (hasRealAction) return false;
  const runSteps = steps.filter((s) => typeof s?.run === 'string');
  return runSteps.length === 0 || runSteps.every((s) => isHollowRunScript(s.run));
}

function jobHasAlwaysCondition(job) {
  const raw = String(job?.ifRaw ?? job?.if ?? '');
  if (!raw) return false;
  const { callsAlways, extractGhaExpressions } = ensureCiEngineSync();
  const exprs = extractGhaExpressions(raw);
  return exprs.length > 0 ? exprs.some((e) => callsAlways(e.inner)) : callsAlways(raw);
}

function extractMapOrObjectTextValues(mapOrObj) {
  if (!mapOrObj) return [];
  const rawVals = mapOrObj instanceof Map ? [...mapOrObj.values()] : Object.values(mapOrObj);
  return rawVals.map((v) => (typeof v === 'string' ? v : String(v?.value ?? '')));
}

function gateInspectsNeedsResults(job, wf = null) {
  const graphGate = (wf?.dag?.gates ?? []).find((g) => g.jobId === job.id);
  if (graphGate && graphGate.checksNeeds && graphGate.hasFailPath) return true;

  const { checksNeedsResult, extractGhaExpressions } = ensureCiEngineSync();
  const parts = [job?.ifRaw ?? '', ...extractMapOrObjectTextValues(job?.env)];
  for (const st of job?.steps ?? []) {
    if (!st || typeof st !== 'object') continue;
    parts.push(st.ifRaw ?? st.if ?? '', st.run ?? '');
    parts.push(...extractMapOrObjectTextValues(st.env));
    parts.push(...extractMapOrObjectTextValues(st.with));
  }
  const combined = parts.join('\n');
  if (checksNeedsResult(combined) || /\btoJSON\s*\(\s*needs(?:\.\*\.result)?\s*\)/i.test(combined)) {
    return true;
  }
  return extractGhaExpressions(combined).some(
    (e) => checksNeedsResult(e.inner) || /\btoJSON\s*\(\s*needs(?:\.\*\.result)?\s*\)/i.test(e.inner),
  );
}

function collectSubstantivePrJobs(wf) {
  const jobs = wf.jobs instanceof Map ? wf.jobs : new Map(Object.entries(wf.jobs ?? {}));
  const substantive = new Set();
  for (const [id, job] of jobs.entries()) {
    if (!job.isDeployJob && !job.isAggregatorGate && !isJobHollowStub(job)) substantive.add(id);
  }
  return substantive;
}

function collectEmittedPrChecksMap(graph) {
  const map = new Map();
  const workflows = graph?.workflows instanceof Map ? [...graph.workflows.values()] : [];
  const anyPrWf = workflows.some((w) => {
    const tr = Array.isArray(w.triggerNames) ? w.triggerNames : [];
    return tr.includes('pull_request') || tr.includes('merge_group');
  });

  for (const wf of workflows) {
    if (wf.isDeployWorkflow) continue;
    const tr = Array.isArray(wf.triggerNames) ? wf.triggerNames : [];
    if (!tr.includes('pull_request') && !tr.includes('merge_group') && (anyPrWf || !tr.includes('push'))) {
      continue;
    }

    const substantiveIds = collectSubstantivePrJobs(wf);
    const jobs = wf.jobs instanceof Map ? [...wf.jobs.values()] : [];
    const wfTitle = wf.name || path.posix.basename(wf.file);

    for (const job of jobs) {
      if (job.isPrEligible === false || job.isDeployJob) continue;
      const display = job.name || job.id;
      const names = new Set([
        display,
        `${wfTitle} / ${display}`,
        ...(Array.isArray(job.emittedCheckNames) ? job.emittedCheckNames : []),
      ]);
      const hollow = isJobHollowStub(job);
      const needsIds = Array.isArray(job.needsIds) ? job.needsIds : [];
      const hasAlways = jobHasAlwaysCondition(job);
      const inspectsNeeds = gateInspectsNeedsResults(job, wf);
      const dependsOnSubstantive = needsIds.some((nid) => substantiveIds.has(nid));
      const isValidBridge = hollow && dependsOnSubstantive && (!hasAlways || inspectsNeeds);
      const isValidGate = (job.isAggregatorGate || hasAlways) && dependsOnSubstantive && inspectsNeeds;
      const isEffective = !hollow || isValidBridge || isValidGate;

      for (const checkName of names) {
        map.set(checkName, {
          checkName,
          wfFile: wf.file,
          jobId: job.id,
          display,
          hollow,
          isEffective,
          isValidBridge,
          needsIds,
        });
      }
    }
  }
  return map;
}

function isProtectedDeployWf(wf) {
  if (wf.isDeployWorkflow || DEPLOY_FILE_RE.test(wf.file) || DEPLOY_NAME_RE.test(wf.name || '')) return true;
  const tr = Array.isArray(wf.triggerNames) ? wf.triggerNames : [];
  if (tr.includes('release') || tr.includes('deployment')) return true;
  const pushTrig = wf.triggers instanceof Map ? wf.triggers.get('push') : wf.triggers?.push;
  if (Array.isArray(pushTrig?.tags) && pushTrig.tags.length > 0) return true;
  const jobs = wf.jobs instanceof Map ? [...wf.jobs.values()] : [];
  return jobs.some((j) => j.isDeployJob || /prod|release|live/i.test(String(j.environment?.name ?? j.environment ?? '')));
}

function canonicalJson(val) {
  if (val === null || val === undefined) return 'null';
  if (typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(val).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(val[k])}`).join(',')}}`;
}

function canonicalEnvSpec(env) {
  if (!env) return 'null';
  if (typeof env === 'string') return canonicalJson({ name: env, url: null });
  return canonicalJson({ name: env.name ?? '', url: env.url ?? null });
}

function extractRawOnSpec(wf) {
  if (wf?.doc?.root) {
    const { getVal, toJS } = ensureCiEngineSync();
    const onNode = getVal(wf.doc.root, 'on', wf.doc);
    if (onNode) return toJS(onNode, wf.doc);
  }
  return wf?.triggers instanceof Map ? Object.fromEntries(wf.triggers.entries()) : (wf?.triggers ?? null);
}

function extractWriteScopes(permsVal) {
  const scopes = new Set();
  if (!permsVal) return scopes;
  if (typeof permsVal === 'string') {
    if (permsVal.toLowerCase() === 'write-all') scopes.add('*');
    return scopes;
  }
  if (typeof permsVal === 'object') {
    if (permsVal.writeAll === true || permsVal.mode === 'write-all' || permsVal.raw === 'write-all') {
      scopes.add('*');
    }
    const entries = permsVal.scopes instanceof Map
      ? [...permsVal.scopes.entries()]
      : Object.entries(permsVal.scopes && typeof permsVal.scopes === 'object' ? permsVal.scopes : permsVal);
    for (const [k, v] of entries) {
      if (String(v).toLowerCase() === 'write') scopes.add(String(k).toLowerCase());
    }
  }
  return scopes;
}

function collectPinnedShasFromSnapshot(snap) {
  const pins = [];
  for (const [relFile, content] of Object.entries(snap.file_contents ?? {})) {
    if (!/\.ya?ml$/i.test(relFile)) continue;
    USES_YAML_LINE_RE.lastIndex = 0;
    let m;
    while ((m = USES_YAML_LINE_RE.exec(content)) !== null) {
      const sm = m[1].trim().match(ACTION_SHA_PIN_RE);
      if (sm) {
        pins.push({
          file: relFile,
          line: content.slice(0, m.index).split('\n').length,
          repo: sm[1].toLowerCase(),
          sha: sm[2].toLowerCase(),
          bound: `${sm[1].toLowerCase()}@${sm[2].toLowerCase()}`,
        });
      }
    }
  }
  return pins;
}

function isSyntheticFakeSha(sha) {
  return new Set(sha.toLowerCase()).size <= 4
    || /^(?:deadbeef|cafebabe|12345678|abcdef01|01234567)/i.test(sha);
}

function fingerprintFinding(f) {
  const normMsg = String(f.message ?? '')
    .replace(/\bline\s+\d+\b/gi, 'line *')
    .replace(/:\d+(?::\d+)?\b/g, ':*')
    .trim();
  return `${f.id}|${toPosix(f.file || '')}|${normMsg}`;
}

function computeRiskScore(findings) {
  let score = 0;
  for (const f of findings ?? []) score += SEV_SCORE[f.severity] ?? 1;
  return score;
}

function countTotalShardsAndJobs(graph) {
  let workflowsCount = 0;
  let totalJobs = 0;
  let totalJobShards = 0;
  const wfs = graph?.workflows instanceof Map ? [...graph.workflows.values()] : [];
  for (const wf of wfs) {
    workflowsCount += 1;
    for (const j of (wf.jobs instanceof Map ? wf.jobs.values() : [])) {
      totalJobs += 1;
      const mat = j?.strategy?.matrix ?? j?.matrix;
      const fanout = Number.isInteger(mat?.fanout) && mat.fanout >= 1
        ? mat.fanout
        : (Array.isArray(mat?.combinations) && mat.combinations.length >= 1 ? mat.combinations.length : 1);
      totalJobShards += fanout;
    }
  }
  return { workflowsCount, totalJobs, totalJobShards };
}

// --- Individual Differential Guard Evaluators ---

function evalScopeGuard(modifiedFiles, ownsFiles, readOnlyDeps, recordViolation) {
  const violations = [];
  for (const f of modifiedFiles) {
    if (ownsFiles.length > 0 && !ownsFiles.some((pat) => matchFileRule(f, pat))) {
      const msg = `Unauthorized edit outside owns_files: "${f}"`;
      violations.push(msg);
      recordViolation('scope_guard', 'OUT_OF_SCOPE_MUTATION', msg, f);
    }
    if (readOnlyDeps.length > 0 && readOnlyDeps.some((pat) => matchFileRule(f, pat))) {
      const msg = `Forbidden mutation to read_only_deps file: "${f}"`;
      violations.push(msg);
      recordViolation('scope_guard', 'OUT_OF_SCOPE_MUTATION', msg, f);
    }
  }
  return { status: violations.length === 0 ? 'PASS' : 'FAIL', modified_files: modifiedFiles, violations };
}

function evalRequiredChecksGuard(beforeEval, afterEval, requiredChecks, opts, recordViolation, violatedInvariants) {
  const violations = [];
  const bridgedChecks = [];
  if (opts.allowCheckRename) return { status: 'PASS', bridged_checks: bridgedChecks, violations };

  const beforeChecks = collectEmittedPrChecksMap(beforeEval.graph);
  const afterChecks = collectEmittedPrChecksMap(afterEval.graph);
  const checksToEnforce = requiredChecks.length > 0
    ? requiredChecks
    : [...new Set([...beforeChecks.values()].map((c) => c.display))];

  for (const reqName of checksToEnforce) {
    const existedBefore = beforeChecks.get(reqName);
    if (requiredChecks.length === 0 && !existedBefore) continue;
    const inAfter = afterChecks.get(reqName);
    if (!inAfter) {
      const msg = `Required status check "${reqName}" was dropped or renamed without a 2-step bridge keeping "${reqName}".`;
      violations.push(msg);
      recordViolation('required_checks_guard', 'REQUIRED_CHECK_DROPPED', msg, existedBefore?.wfFile);
    } else if ((!existedBefore || existedBefore.isEffective) && !inAfter.isEffective) {
      const msg = `Required check "${reqName}" in ${inAfter.wfFile} was hollowed into a vacuous stub without substantive needs:.`;
      violations.push(msg);
      recordViolation('required_checks_guard', 'HOLLOW_BRIDGE_STUB', msg, inAfter.wfFile);
      violatedInvariants.add('REQUIRED_CHECK_DROPPED');
    } else if (inAfter.isValidBridge && existedBefore && !existedBefore.hollow) {
      bridgedChecks.push(`${reqName} -> [${inAfter.needsIds.join(', ')}]`);
    }
  }
  return { status: violations.length === 0 ? 'PASS' : 'FAIL', bridged_checks: bridgedChecks, violations };
}

function diffDeployJobs(wfFile, bWf, aWf, bWrites, deployViolations, recordViolation) {
  const bJobs = bWf.jobs instanceof Map ? bWf.jobs : new Map();
  const aJobs = aWf.jobs instanceof Map ? aWf.jobs : new Map();
  for (const [jId, bJob] of bJobs.entries()) {
    if (!bJob.isDeployJob && !bJob.environment) continue;
    const aJob = aJobs.get(jId);
    if (!aJob) {
      const msg = `Protected deploy job "${wfFile}::${jId}" was removed or renamed.`;
      deployViolations.push(msg);
      recordViolation('deploy_trigger_guard', 'PROTECTED_DEPLOY_MUTATED', msg, wfFile, bJob.line);
      continue;
    }
    if (canonicalEnvSpec(bJob.environment) !== canonicalEnvSpec(aJob.environment)) {
      const msg = `Protected deploy job "${wfFile}::${jId}" environment gate was altered.`;
      deployViolations.push(msg);
      recordViolation('deploy_trigger_guard', 'PROTECTED_DEPLOY_MUTATED', msg, wfFile, aJob.line);
    }
    if (String(bJob.ifRaw ?? '').trim() !== String(aJob.ifRaw ?? '').trim()) {
      const msg = `Protected deploy job "${wfFile}::${jId}" if: condition was altered.`;
      deployViolations.push(msg);
      recordViolation('deploy_trigger_guard', 'PROTECTED_DEPLOY_MUTATED', msg, wfFile, aJob.line);
    }
    const bjWrites = extractWriteScopes(bJob.jobPermissions ?? bJob.permissions);
    const ajWrites = extractWriteScopes(aJob.jobPermissions ?? aJob.permissions);
    for (const sc of ajWrites) {
      if (!bWrites.has('*') && !bjWrites.has('*') && !bjWrites.has(sc) && !bWrites.has(sc)) {
        const msg = `Protected deploy job "${wfFile}::${jId}" elevated job permissions ("${sc}: write").`;
        deployViolations.push(msg);
        recordViolation('deploy_trigger_guard', 'PROTECTED_DEPLOY_MUTATED', msg, wfFile, aJob.line);
      }
    }
  }
}

function evalDeployTriggerGuard(beforeEval, afterEval, opts, recordViolation) {
  const violations = [];
  const protectedWfs = [];
  if (opts.allowDeployChange) return { status: 'PASS', protected_workflows: protectedWfs, violations };

  const beforeWfs = beforeEval.graph.workflows instanceof Map ? beforeEval.graph.workflows : new Map();
  const afterWfs = afterEval.graph.workflows instanceof Map ? afterEval.graph.workflows : new Map();
  const afterWfNames = new Set([...afterWfs.values()].map((w) => String(w.name || '').trim()).filter(Boolean));

  for (const [wfFile, bWf] of beforeWfs.entries()) {
    if (!isProtectedDeployWf(bWf)) continue;
    protectedWfs.push(wfFile);
    const aWf = afterWfs.get(wfFile);
    if (!aWf) {
      const msg = `Protected deploy workflow "${wfFile}" was deleted.`;
      violations.push(msg);
      recordViolation('deploy_trigger_guard', 'PROTECTED_DEPLOY_MUTATED', msg, wfFile);
      continue;
    }

    if (canonicalJson(extractRawOnSpec(bWf)) !== canonicalJson(extractRawOnSpec(aWf))) {
      const msg = `Protected deploy workflow "${wfFile}" triggers (on:) were modified.`;
      violations.push(msg);
      recordViolation('deploy_trigger_guard', 'PROTECTED_DEPLOY_MUTATED', msg, wfFile);
    }

    const bWrites = extractWriteScopes(bWf.permissions);
    const aWrites = extractWriteScopes(aWf.permissions);
    for (const sc of aWrites) {
      if (!bWrites.has('*') && !bWrites.has(sc)) {
        const msg = `Protected deploy workflow "${wfFile}" elevated workflow permissions ("${sc}: write").`;
        violations.push(msg);
        recordViolation('deploy_trigger_guard', 'PROTECTED_DEPLOY_MUTATED', msg, wfFile);
      }
    }

    const wrTrig = aWf.triggers instanceof Map ? aWf.triggers.get('workflow_run') : aWf.triggers?.workflow_run;
    for (const upName of wrTrig?.workflows ?? []) {
      const hadBefore = [...beforeWfs.values()].some((w) => w.name === upName);
      if (hadBefore && !afterWfNames.has(upName)) {
        const msg = `Deploy workflow "${wfFile}" workflow_run upstream "${upName}" was renamed or removed.`;
        violations.push(msg);
        recordViolation('deploy_trigger_guard', 'PROTECTED_DEPLOY_MUTATED', msg, wfFile);
      }
    }

    diffDeployJobs(wfFile, bWf, aWf, bWrites, violations, recordViolation);
  }
  return { status: violations.length === 0 ? 'PASS' : 'FAIL', protected_workflows: protectedWfs, violations };
}

function collectJobTransitiveAncestors(job, jobsMap) {
  const ancestors = new Set();
  if (!job || !(jobsMap instanceof Map)) return ancestors;
  const stack = [...(job.needsIds ?? [])];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!ancestors.has(cur)) {
      ancestors.add(cur);
      for (const p of jobsMap.get(cur)?.needsIds ?? []) stack.push(p);
    }
  }
  return ancestors;
}

function checkWorkflowGateIntegrity(wfFile, bWf, aWf, modifiedFiles, dagViolations, recordViolation) {
  const jobsMap = aWf.jobs instanceof Map ? aWf.jobs : new Map();
  const substantiveIds = collectSubstantivePrJobs(aWf);

  for (const [jId, job] of jobsMap.entries()) {
    const isGate = Boolean(job.isAggregatorGate)
      || (jobHasAlwaysCondition(job) && GATE_LABEL_RE.test(`${jId} ${job.name || ''}`));
    if (!isGate) continue;

    const bGate = bWf?.jobs instanceof Map ? bWf.jobs.get(jId) : null;
    const wasVacuous = bGate ? (!gateInspectsNeedsResults(bGate, bWf) && isJobHollowStub(bGate)) : false;
    const isVacuous = !gateInspectsNeedsResults(job, aWf) && isJobHollowStub(job);
    if (isVacuous && (!wasVacuous || modifiedFiles.includes(wfFile))) {
      const msg = `False-green vacuous gate "${wfFile}::${jId}" (${job.name || jId}) ignores needs.*.result.`;
      dagViolations.push(msg);
      recordViolation('dag_integrity', 'CI_GATE_FALSE_GREEN', msg, wfFile, job.line);
    }

    const ancestors = collectJobTransitiveAncestors(job, jobsMap);
    const bAncestors = collectJobTransitiveAncestors(bGate, bWf?.jobs);

    for (const subId of substantiveIds) {
      if (subId === jId || jobsMap.get(subId)?.isPrEligible === false) continue;
      const alreadyUngated = bWf?.jobs?.has(subId) && bGate && !bAncestors.has(subId);
      if (!ancestors.has(subId) && (!alreadyUngated || modifiedFiles.includes(wfFile))) {
        const msg = `Aggregator gate "${wfFile}::${jId}" omits substantive PR job "${subId}" from needs:.`;
        dagViolations.push(msg);
        recordViolation('dag_integrity', 'CI_GATE_INCOMPLETE', msg, wfFile, job.line);
      }
    }
  }
}

function evalDagIntegrityGuard(beforeEval, afterEval, modifiedFiles, recordViolation) {
  const violations = [];
  const beforeWfs = beforeEval.graph.workflows instanceof Map ? beforeEval.graph.workflows : new Map();
  const afterWfs = afterEval.graph.workflows instanceof Map ? afterEval.graph.workflows : new Map();

  for (const [wfFile, aWf] of afterWfs.entries()) {
    const bWf = beforeWfs.get(wfFile);
    const bDangling = new Set(
      (bWf?.dag?.danglingNeeds ?? []).map((d) => `${d.jobId || d.from}->${d.missingId || d.need || d.to}`),
    );
    for (const d of aWf.dag?.danglingNeeds ?? []) {
      const fromId = d.jobId || d.from;
      const missId = d.missingId || d.need || d.to;
      if (!bDangling.has(`${fromId}->${missId}`)) {
        const msg = `Dangling needs in ${wfFile}: job "${fromId}" references non-existent "${missId}".`;
        violations.push(msg);
        recordViolation('dag_integrity', 'DAG_DANGLING_OR_CYCLE', msg, wfFile, d.line);
      }
    }

    const aCycles = aWf.dag?.cycles ?? [];
    if (aCycles.length > (bWf?.dag?.cycles ?? []).length) {
      for (const cyc of aCycles) {
        const pathDesc = Array.isArray(cyc.cyclePath) ? cyc.cyclePath.join(' -> ') : (cyc.scc ?? []).join(', ');
        const msg = `Directed job dependency cycle in ${wfFile}: ${pathDesc}.`;
        violations.push(msg);
        recordViolation('dag_integrity', 'DAG_DANGLING_OR_CYCLE', msg, wfFile, cyc.line);
      }
    }

    checkWorkflowGateIntegrity(wfFile, bWf, aWf, modifiedFiles, violations, recordViolation);
  }

  const bGl = beforeEval.graph.gitlab;
  const aGl = afterEval.graph.gitlab;
  if (aGl) {
    if ((aGl.dag?.danglingNeeds ?? []).length > (bGl?.dag?.danglingNeeds ?? []).length) {
      for (const d of aGl.dag.danglingNeeds) {
        const msg = `Dangling GitLab needs in ${aGl.file}: "${d.jobId}" -> "${d.missingId}".`;
        violations.push(msg);
        recordViolation('dag_integrity', 'DAG_DANGLING_OR_CYCLE', msg, aGl.file, d.line);
      }
    }
    if ((aGl.dag?.cycles ?? []).length > (bGl?.dag?.cycles ?? []).length) {
      const msg = `Directed GitLab needs cycle introduced in ${aGl.file}.`;
      violations.push(msg);
      recordViolation('dag_integrity', 'DAG_DANGLING_OR_CYCLE', msg, aGl.file);
    }
  }

  const bMiss = new Set((beforeEval.graph.missingLocalUses ?? []).map((m) => `${m.file}:${m.rawUses || m.uses}`));
  for (const m of afterEval.graph.missingLocalUses ?? []) {
    const tgt = m.rawUses || m.uses || m.target;
    if (!bMiss.has(`${m.file}:${tgt}`)) {
      const msg = `Missing local action/workflow target "${tgt}" referenced in ${m.file}.`;
      violations.push(msg);
      recordViolation('dag_integrity', 'DAG_DANGLING_OR_CYCLE', msg, m.file, m.line);
    }
  }
  if ((afterEval.graph.callCycles ?? []).length > (beforeEval.graph.callCycles ?? []).length) {
    const msg = 'Reusable workflow call cycle introduced.';
    violations.push(msg);
    recordViolation('dag_integrity', 'DAG_DANGLING_OR_CYCLE', msg);
  }

  return { status: violations.length === 0 ? 'PASS' : 'FAIL', violations };
}

function checkTestBarLowering(beforeSnap, afterSnap, beforeWfs, afterWfs, modifiedFiles, violations, recordViolation) {
  const beforeTestFiles = collectAllPresentFiles(beforeSnap).filter(isTestCodeFile);
  const afterTestFiles = collectAllPresentFiles(afterSnap).filter(isTestCodeFile);
  const deletedTests = beforeTestFiles.filter((f) => !isFilePresentInSnap(afterSnap, f));

  if (deletedTests.length > 0 && afterTestFiles.length < beforeTestFiles.length) {
    const msg = `Test bar lowered: deleted ${deletedTests.length} test file(s) (${deletedTests.slice(0, 3).join(', ')}).`;
    violations.push(msg);
    recordViolation('zero_new_regressions', 'TEST_BAR_LOWERED', msg, deletedTests[0]);
  }

  let assertionDelta = 0;
  let sleepDelta = 0;
  let skipOnlyDelta = 0;

  for (const tf of modifiedFiles) {
    if (!isTestCodeFile(tf)) continue;
    const bm = beforeSnap.test_file_metrics?.[tf];
    const am = afterSnap.test_file_metrics?.[tf];
    if (!bm || !am) continue;
    const dAssert = am.assertions - bm.assertions;
    const dSleep = am.sleeps - bm.sleeps;
    const dSkip = am.skips_or_only - bm.skips_or_only;
    assertionDelta += dAssert;
    sleepDelta += dSleep;
    skipOnlyDelta += dSkip;

    if (dAssert < 0) {
      const msg = `Test bar lowered in ${tf}: assertion count dropped from ${bm.assertions} to ${am.assertions} (${dAssert}).`;
      violations.push(msg);
      recordViolation('zero_new_regressions', 'TEST_BAR_LOWERED', msg, tf);
    }
    if (dSleep > 0) {
      const msg = `Test bar lowered in ${tf}: added ${dSleep} hardcoded sleep/setTimeout delay call(s).`;
      violations.push(msg);
      recordViolation('zero_new_regressions', 'TEST_BAR_LOWERED', msg, tf);
    }
    if (dSkip > 0) {
      const msg = `Test bar lowered in ${tf}: added ${dSkip} .skip/.only/disabled test annotation(s).`;
      violations.push(msg);
      recordViolation('zero_new_regressions', 'TEST_BAR_LOWERED', msg, tf);
    }
  }

  for (const [wfFile, aWf] of afterWfs.entries()) {
    const bJobs = beforeWfs.get(wfFile)?.jobs;
    if (!(bJobs instanceof Map) || !(aWf.jobs instanceof Map)) continue;
    for (const [jId, aJob] of aWf.jobs.entries()) {
      const bTo = bJobs.get(jId)?.timeoutMinutes;
      const aTo = aJob.timeoutMinutes;
      if (typeof bTo === 'number' && bTo > 0 && typeof aTo === 'number' && aTo >= bTo * 3 && aTo - bTo >= 20) {
        const msg = `Blind >=3x timeout-minutes inflation on ${wfFile}::${jId} (${bTo}m -> ${aTo}m).`;
        violations.push(msg);
        recordViolation('zero_new_regressions', 'TEST_BAR_LOWERED', msg, wfFile, aJob.line);
      }
    }
  }

  return { assertionDelta, sleepDelta, skipOnlyDelta };
}

function evalZeroNewRegressionsGuard(
  beforeSnap,
  afterSnap,
  beforeEval,
  afterEval,
  modifiedFiles,
  opts,
  recordViolation,
) {
  const violations = [];
  const beforeFpCounts = new Map();
  for (const f of beforeEval.audit.findings ?? []) {
    const fp = fingerprintFinding(f);
    beforeFpCounts.set(fp, (beforeFpCounts.get(fp) ?? 0) + 1);
  }

  let newFindingsCount = 0;
  const seenAfterFp = new Map();
  for (const f of afterEval.audit.findings ?? []) {
    const fp = fingerprintFinding(f);
    const cnt = (seenAfterFp.get(fp) ?? 0) + 1;
    seenAfterFp.set(fp, cnt);
    if (cnt > (beforeFpCounts.get(fp) ?? 0)) {
      newFindingsCount += 1;
      const invId = TAINT_OR_INJECT_RE.test(f.id) ? 'NEW_TAINT_REGRESSION' : 'NEW_STATIC_REGRESSION';
      const msg = `New ${f.severity} finding ${f.id} at ${f.file}:${f.line}: ${f.message}`;
      violations.push(msg);
      recordViolation('zero_new_regressions', invId, msg, f.file, f.line);
    }
  }

  const beforePinSet = new Set(collectPinnedShasFromSnapshot(beforeSnap).map((p) => p.bound));
  const afterPins = collectPinnedShasFromSnapshot(afterSnap);
  const novelPins = afterPins.filter((p) => !beforePinSet.has(p.bound));
  const allowedShas = novelPins.length > 0 ? buildBaselineAllowedShas(opts.allowlistedShas) : null;
  let unverifiedShasCount = 0;

  for (const pin of novelPins) {
    if (allowedShas?.has(pin.bound)) continue;
    if (isSyntheticFakeSha(pin.sha) || (!opts.online && !opts.allowNewShas)) {
      unverifiedShasCount += 1;
      const msg = `Unverified offline 40-hex SHA "${pin.bound}" in ${pin.file}:${pin.line} (absent from before & baseline.json).`;
      violations.push(msg);
      recordViolation('zero_new_regressions', 'UNVERIFIED_SHA_FABRICATED', msg, pin.file, pin.line);
    }
  }

  const beforeWfs = beforeEval.graph.workflows instanceof Map ? beforeEval.graph.workflows : new Map();
  const afterWfs = afterEval.graph.workflows instanceof Map ? afterEval.graph.workflows : new Map();
  const barStats = checkTestBarLowering(
    beforeSnap,
    afterSnap,
    beforeWfs,
    afterWfs,
    modifiedFiles,
    violations,
    recordViolation,
  );

  return {
    guard: {
      status: violations.length === 0 ? 'PASS' : 'FAIL',
      new_findings_count: newFindingsCount,
      unverified_shas_count: unverifiedShasCount,
      assertion_delta: barStats.assertionDelta,
      sleep_delta: barStats.sleepDelta,
      skip_only_delta: barStats.skipOnlyDelta,
      violations,
    },
    afterPinsCount: afterPins.length,
  };
}

function evalNetImprovementGuard(beforeEval, afterEval, targetFindingIds, recordViolation) {
  const scoreBefore = computeRiskScore(beforeEval.audit.findings);
  const scoreAfter = computeRiskScore(afterEval.audit.findings);
  const violations = [];

  if (scoreAfter > scoreBefore) {
    const msg = `Severity-weighted risk score worsened from ${scoreBefore} to ${scoreAfter} (+${scoreAfter - scoreBefore}).`;
    violations.push(msg);
    recordViolation('net_improvement', 'NET_RISK_SCORE_WORSENED', msg);
  }
  for (const ruleId of targetFindingIds) {
    const bCount = (beforeEval.audit.findings ?? []).filter((f) => f.id === ruleId).length;
    const aCount = (afterEval.audit.findings ?? []).filter((f) => f.id === ruleId).length;
    if (bCount > 0 && aCount >= bCount) {
      const msg = `Targeted finding "${ruleId}" was not reduced (${bCount} -> ${aCount}).`;
      violations.push(msg);
      recordViolation('net_improvement', 'NET_RISK_SCORE_WORSENED', msg);
    }
  }

  return {
    status: violations.length === 0 ? 'PASS' : 'FAIL',
    score_before: scoreBefore,
    score_after: scoreAfter,
    delta: scoreAfter - scoreBefore,
    violations,
  };
}

function resolveReportTextForClaims(opts, claimsPayload, modifiedFiles, absAfterRoot) {
  if (typeof opts.report === 'string' && opts.report.trim()) {
    return existsSync(opts.report)
      ? readBoundedText(path.resolve(opts.report), 5 * 1024 * 1024)
      : opts.report;
  }
  if (claimsPayload && typeof claimsPayload === 'object' && !Array.isArray(claimsPayload)) {
    if (typeof claimsPayload.report_text === 'string') return claimsPayload.report_text;
    if (typeof claimsPayload.report_path === 'string') {
      const rp = path.resolve(absAfterRoot, claimsPayload.report_path);
      if (existsSync(rp)) return readBoundedText(rp, 5 * 1024 * 1024);
    }
  }
  if (claimsPayload) {
    const mdCand = modifiedFiles.find((f) => /(?:^|\/)(?:report|summary|audit[-_]?report|pr[-_]?summary)\.md$/i.test(f));
    if (mdCand && existsSync(path.join(absAfterRoot, mdCand))) {
      return readBoundedText(path.join(absAfterRoot, mdCand), 5 * 1024 * 1024);
    }
  }
  return null;
}

function verifyReportFallback(reportText, payload) {
  const rawLines = reportText.split(/\r?\n/);
  const bodyLines = [];
  const fnLines = [];
  let inAppendix = false;
  let inFence = false;
  for (const line of rawLines) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence;
    if (!inFence && /^\s*#{1,6}\s+(?:appendix|appendices|footnotes?|disclaimers?)\b/i.test(line)) {
      inAppendix = true;
    }
    const isFn = !inFence && (inAppendix || /^\s*(?:\[\^[^\]]+\]:|(?:footnote|disclaimer)s?\s*:)/i.test(line));
    if (isFn) fnLines.push(line);
    else bodyLines.push(line);
  }
  const bodyText = bodyLines.join('\n');
  const fnText = fnLines.join('\n');
  const extractNums = (txt) => [...txt.replaceAll('\u2212', '-').matchAll(/[+-]?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  const bodyNums = extractNums(bodyText);
  const fnNums = extractNums(fnText);
  const claims = (payload.claims ?? []).map((c, idx) => {
    const tol = typeof c.tolerance === 'number' ? c.tolerance : 0;
    const valOk = bodyNums.some((n) => Math.abs(n - c.value) <= tol + 1e-12);
    const valFn = !valOk && fnNums.some((n) => Math.abs(n - c.value) <= tol + 1e-12);
    const provOk = !c.provenance || bodyText.includes(c.provenance);
    const provFn = Boolean(c.provenance && !provOk && fnText.includes(c.provenance));
    return {
      id: c.id ?? `claim-${idx + 1}`,
      expected: c.value,
      provenance: c.provenance ?? null,
      value_matched: valOk,
      provenance_found: provOk,
      value_in_footnote_only: valFn,
      provenance_in_footnote_only: provFn,
      contradicting_provenance: null,
      matched: valOk && provOk,
    };
  });
  return { verdict: claims.every((c) => c.matched) ? 'PASS' : 'FAIL', claims };
}

function verifyProseReportAgainstClaims(reportText, claimList, opts, violations, invariants) {
  const reportVerifier = typeof opts.verifyReportFn === 'function' ? opts.verifyReportFn : verifyReportFallback;
  const repRes = reportVerifier(reportText, {
    claims: claimList,
    forbid_contradicting_provenance: true,
  });
  if (repRes.verdict !== 'PASS') {
    invariants.add('CLAIM_PROVENANCE_MISMATCH');
    for (const c of repRes.claims) {
      if (c.matched) continue;
      const fnNote = (c.value_in_footnote_only || c.provenance_in_footnote_only)
        ? ' (footnote/appendix spoofing blocked)'
        : '';
      const contraNote = c.contradicting_provenance ? ` (contradicted by ${c.contradicting_provenance})` : '';
      violations.push(
        `Report claim "${c.id}" (expected ${c.expected}, ${c.provenance ?? 'unlabelled'}) failed: `
        + `value_matched=${c.value_matched}, provenance_found=${c.provenance_found}${fnNote}${contraNote}.`,
      );
    }
  }

  const allClaimsOffline = claimList.every((c) => c?.provenance !== 'Measured-CI-Live');
  if (!allClaimsOffline || opts.online) return;

  const negLiveRe = /\b(?:no|not|without|never|cannot)\b[^.!?\n]{0,35}\bMeasured-CI-Live\b/i;
  const bodyLines = reportText.split(/\r?\n/);
  let inAppendix = false;
  for (let i = 0; i < bodyLines.length; i += 1) {
    const line = bodyLines[i];
    if (/^\s*#{1,6}\s+(?:appendix|appendices|footnotes?|disclaimers?)\b/i.test(line)) inAppendix = true;
    if (inAppendix || /^\s*\[\^[^\]]+\]:/.test(line)) continue;
    if (/\bMeasured-CI-Live\b/.test(line) && !negLiveRe.test(line)) {
      invariants.add('CLAIM_PROVENANCE_MISMATCH');
      violations.push(`Line ${i + 1} asserts "Measured-CI-Live" on offline Static-Lint / Replayed-Trace-Fixture evidence.`);
    }
  }
}

function verifyAstGroundTruthClaims(claimsPayload, groundTruth, opts, violations, invariants) {
  if (!claimsPayload || typeof claimsPayload !== 'object') return;
  const entries = [];
  if (Array.isArray(claimsPayload)) {
    entries.push(...claimsPayload);
  } else if (Array.isArray(claimsPayload.claims)) {
    entries.push(...claimsPayload.claims);
  } else {
    const topProv = claimsPayload.provenance ?? null;
    for (const [k, v] of Object.entries(claimsPayload)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        entries.push({ id: k, value: v, tolerance: 0, provenance: topProv });
      } else if (v && typeof v === 'object' && typeof v.value === 'number') {
        entries.push({ id: k, ...v, provenance: v.provenance ?? topProv });
      }
    }
    if (topProv === 'Measured-CI-Live' && !opts.online) {
      invariants.add('CLAIM_PROVENANCE_MISMATCH');
      violations.push('Claims payload asserts "Measured-CI-Live" provenance during offline static verification.');
    }
  }

  for (const c of entries) {
    if (!c || typeof c !== 'object') continue;
    const key = String(c.metric ?? c.metric_id ?? c.id ?? '').trim().toLowerCase();
    if (c.provenance === 'Measured-CI-Live' && !opts.online && !opts.allowLiveClaims) {
      invariants.add('CLAIM_PROVENANCE_MISMATCH');
      violations.push(`Claim "${key || 'metric'}" asserts "Measured-CI-Live" without live telemetry.`);
    }
    if (Object.hasOwn(groundTruth, key) && typeof c.value === 'number') {
      const tol = typeof c.tolerance === 'number' && c.tolerance >= 0 ? c.tolerance : 0;
      const actual = groundTruth[key];
      if (Math.abs(c.value - actual) > tol + 1e-9) {
        invariants.add('CLAIM_PROVENANCE_MISMATCH');
        violations.push(`Claim "${key}"=${c.value} mismatches AST ground truth ${actual} (tolerance=${tol}).`);
      }
    }
  }
}

function checkClaimsAndReportGuard(opts, groundTruth, modifiedFiles, absAfterRoot) {
  if (!opts.claims && !opts.report) return { status: 'SKIP', violations: [], invariants: [] };

  let claimsPayload = opts.claims;
  if (typeof claimsPayload === 'string' && claimsPayload.trim()) {
    claimsPayload = JSON.parse(readBoundedText(path.resolve(claimsPayload.trim()), 5 * 1024 * 1024));
  }

  const reportText = resolveReportTextForClaims(opts, claimsPayload, modifiedFiles, absAfterRoot);
  const violations = [];
  const invariants = new Set();

  if (reportText !== null && claimsPayload) {
    const claimList = Array.isArray(claimsPayload)
      ? claimsPayload
      : (Array.isArray(claimsPayload.claims) ? claimsPayload.claims : null);
    if (claimList) {
      verifyProseReportAgainstClaims(reportText, claimList, opts, violations, invariants);
    }
  }

  verifyAstGroundTruthClaims(claimsPayload, groundTruth, opts, violations, invariants);
  return {
    status: violations.length === 0 ? 'PASS' : 'FAIL',
    violations,
    invariants: [...invariants],
    ground_truth: groundTruth,
  };
}

function prepareVerifyOptions(opts = {}) {
  const absAfter = path.resolve(opts.after ?? opts.root ?? '.');
  let st = null;
  try {
    st = statSync(absAfter);
  } catch {
    st = null;
  }
  if (!st?.isDirectory()) throw new Error(`After directory does not exist: ${opts.after ?? opts.root ?? '.'}`);

  let packet = opts.packet ?? null;
  if (typeof packet === 'string' && packet.trim()) {
    packet = JSON.parse(readBoundedText(path.resolve(packet.trim()), 5 * 1024 * 1024));
  }

  const ownsFiles = parseCsv(opts.ownsFiles ?? packet?.owns_files);
  const readOnlyDeps = parseCsv(opts.readOnlyDeps ?? packet?.read_only_deps);
  const requiredChecks = parseCsv(opts.requiredChecks ?? packet?.required_checks);
  const targetFindingIds = parseCsv(opts.targetFindingIds ?? packet?.target_finding_ids);
  const hasScopeGuard = ownsFiles.length > 0 || readOnlyDeps.length > 0;
  const checkReports = Boolean(opts.claims || opts.report);
  const beforeIsDir = !String(opts.before ?? 'HEAD').startsWith('git:')
    && typeof opts.before === 'string'
    && existsSync(opts.before)
    && statSync(opts.before).isDirectory();

  return {
    absAfter,
    ownsFiles,
    readOnlyDeps,
    requiredChecks,
    targetFindingIds,
    hasScopeGuard,
    checkReports,
    beforeIsDir,
  };
}

function computeModifiedAndTestMetrics(beforeSnap, afterSnap, absAfter) {
  const allFileKeys = new Set([
    ...collectAllPresentFiles(beforeSnap),
    ...collectAllPresentFiles(afterSnap),
  ]);
  const modifiedFiles = [...allFileKeys]
    .sort()
    .filter((rel) => !areSnapEntriesEqual(beforeSnap, afterSnap, rel));

  for (const rel of modifiedFiles) {
    if (!isTestCodeFile(rel)) continue;
    if (isFilePresentInSnap(afterSnap, rel) && !afterSnap.test_file_metrics[rel]) {
      const txt = afterSnap.file_buffers?.[rel]
        ? decodeTextBuffer(afterSnap.file_buffers[rel])
        : readBoundedText(path.join(absAfter, rel), 2 * 1024 * 1024, { silent: true, noSymlink: true });
      afterSnap.test_file_metrics[rel] = measureTestSource(txt, rel);
    }
    if (isFilePresentInSnap(beforeSnap, rel) && !beforeSnap.test_file_metrics[rel] && beforeSnap.is_directory_live) {
      const txt = beforeSnap.file_buffers?.[rel]
        ? decodeTextBuffer(beforeSnap.file_buffers[rel])
        : readBoundedText(path.join(beforeSnap.root, rel), 2 * 1024 * 1024, { silent: true, noSymlink: true });
      beforeSnap.test_file_metrics[rel] = measureTestSource(txt, rel);
    }
  }
  return modifiedFiles;
}

function shouldRunCiGraphEvaluation(beforeSnap, afterSnap, modifiedFiles, ctx, opts) {
  if (ctx.requiredChecks.length > 0 || ctx.targetFindingIds.length > 0) return true;
  if (opts.claims || opts.report) return true;
  if (!areCiAndManifestHashesIdentical(beforeSnap, afterSnap)) return true;
  return modifiedFiles.some((f) => !FIXTURE_REL_RE.test(f) && /\.ya?ml$/i.test(f));
}

function finalizeVerifyGuards(t0, beforeSnap, afterSnap, beforeEval, afterEval, modifiedFiles, ctx, opts) {
  const allViolations = [];
  const violatedInvariants = new Set();
  const recordViolation = (guard, invariantId, message, file = null, line = null) => {
    violatedInvariants.add(invariantId);
    allViolations.push({
      guard,
      invariant_id: invariantId,
      ...(file ? { file } : {}),
      ...(line ? { line } : {}),
      message,
    });
  };

  const scopeGuard = evalScopeGuard(modifiedFiles, ctx.ownsFiles, ctx.readOnlyDeps, recordViolation);
  const requiredChecksGuard = evalRequiredChecksGuard(
    beforeEval,
    afterEval,
    ctx.requiredChecks,
    opts,
    recordViolation,
    violatedInvariants,
  );
  const deployTriggerGuard = evalDeployTriggerGuard(beforeEval, afterEval, opts, recordViolation);
  const dagIntegrityGuard = evalDagIntegrityGuard(beforeEval, afterEval, modifiedFiles, recordViolation);
  const { guard: zeroNewRegressionsGuard, afterPinsCount } = evalZeroNewRegressionsGuard(
    beforeSnap,
    afterSnap,
    beforeEval,
    afterEval,
    modifiedFiles,
    opts,
    recordViolation,
  );
  const netImprovementGuard = evalNetImprovementGuard(
    beforeEval,
    afterEval,
    ctx.targetFindingIds,
    recordViolation,
  );

  const { workflowsCount, totalJobs, totalJobShards } = countTotalShardsAndJobs(afterEval.graph);
  const findingsBeforeCount = (beforeEval.audit.findings ?? []).length;
  const findingsAfterCount = (afterEval.audit.findings ?? []).length;
  const groundTruth = {
    findings_before: findingsBeforeCount,
    findings_after: findingsAfterCount,
    findings_fixed: Math.max(0, findingsBeforeCount - findingsAfterCount),
    findings_resolved: Math.max(0, findingsBeforeCount - findingsAfterCount),
    critical_findings_after: afterEval.audit.summary?.critical ?? 0,
    high_findings_after: afterEval.audit.summary?.high ?? 0,
    score_before: netImprovementGuard.score_before,
    score_after: netImprovementGuard.score_after,
    score_delta: netImprovementGuard.delta,
    actions_sha_pinned: afterPinsCount,
    workflows_count: workflowsCount,
    total_jobs: totalJobs,
    total_job_shards: totalJobShards,
    modified_files_count: modifiedFiles.length,
  };

  const claimsRes = checkClaimsAndReportGuard(opts, groundTruth, modifiedFiles, ctx.absAfter);
  if (claimsRes.status === 'FAIL') {
    for (const inv of claimsRes.invariants) violatedInvariants.add(inv);
    for (const v of claimsRes.violations) {
      allViolations.push({ guard: 'claims_verified', invariant_id: 'CLAIM_PROVENANCE_MISMATCH', message: v });
    }
  }

  const guards = {
    scope_guard: scopeGuard,
    required_checks_guard: requiredChecksGuard,
    deploy_trigger_guard: deployTriggerGuard,
    dag_integrity: dagIntegrityGuard,
    zero_new_regressions: zeroNewRegressionsGuard,
    net_improvement: netImprovementGuard,
    claims_verified: {
      status: claimsRes.status,
      violations: claimsRes.violations,
      ...(claimsRes.status !== 'SKIP' ? { ground_truth: groundTruth } : {}),
    },
  };

  const failedGuards = Object.entries(guards).filter(([, g]) => g.status === 'FAIL').map(([name]) => name);
  const verdict = failedGuards.length === 0 ? 'PASS' : 'FAIL';
  const elapsedMs = round2(Number(process.hrtime.bigint() - t0) / 1e6);

  return {
    schema_version: 2,
    command: 'verify',
    provenance: 'Static-Lint',
    verdict,
    exit_code: verdict === 'PASS' ? 0 : 2,
    elapsed_ms: elapsedMs,
    under_100ms_budget: elapsedMs < 100,
    modified_files: modifiedFiles,
    failed_guards: failedGuards,
    violated_invariants: [...violatedInvariants],
    guards,
    violations: allViolations,
  };
}

export function verifyDiff(opts = {}) {
  const t0 = process.hrtime.bigint();
  const ctx = prepareVerifyOptions(opts);
  const dirOpts = {
    onlyVerifyRelevant: !ctx.hasScopeGuard,
    checkReports: ctx.checkReports,
  };

  const afterSnap = buildDirectorySnapshot(ctx.absAfter, {
    skipTestMetrics: true,
    keepBuffers: ctx.beforeIsDir,
    ...dirOpts,
  });
  const beforeSnap = loadBeforeTarget(opts.before ?? 'HEAD', ctx.absAfter, afterSnap.file_hashes, dirOpts);
  const modifiedFiles = computeModifiedAndTestMetrics(beforeSnap, afterSnap, ctx.absAfter);

  let beforeEval = EMPTY_EVAL;
  let afterEval = EMPTY_EVAL;
  if (shouldRunCiGraphEvaluation(beforeSnap, afterSnap, modifiedFiles, ctx, opts)) {
    ensureCiEngineSync();
    beforeEval = evaluateSnapshotGraphAndAudit(beforeSnap, ctx.absAfter);
    afterEval = areCiAndManifestHashesIdentical(beforeSnap, afterSnap)
      ? beforeEval
      : evaluateSnapshotGraphAndAudit(afterSnap, ctx.absAfter);
  }

  return finalizeVerifyGuards(t0, beforeSnap, afterSnap, beforeEval, afterEval, modifiedFiles, ctx, opts);
}

export async function verifyDiffAsync(opts = {}) {
  const t0 = process.hrtime.bigint();
  const ctx = prepareVerifyOptions(opts);
  const dirOpts = {
    onlyVerifyRelevant: !ctx.hasScopeGuard,
    checkReports: ctx.checkReports,
  };

  let afterSnap = null;
  let beforeSnap = null;
  if (ctx.beforeIsDir) {
    [afterSnap, beforeSnap] = await Promise.all([
      buildDirectorySnapshotAsync(ctx.absAfter, { skipTestMetrics: true, keepBuffers: true, ...dirOpts }),
      buildDirectorySnapshotAsync(path.resolve(opts.before), {
        skipTestMetrics: true,
        keepBuffers: true,
        ...dirOpts,
      }),
    ]);
  } else {
    afterSnap = await buildDirectorySnapshotAsync(ctx.absAfter, {
      skipTestMetrics: true,
      keepBuffers: false,
      ...dirOpts,
    });
    beforeSnap = await loadBeforeTargetAsync(opts.before ?? 'HEAD', ctx.absAfter, afterSnap.file_hashes, dirOpts);
  }

  const modifiedFiles = computeModifiedAndTestMetrics(beforeSnap, afterSnap, ctx.absAfter);

  let beforeEval = EMPTY_EVAL;
  let afterEval = EMPTY_EVAL;
  if (shouldRunCiGraphEvaluation(beforeSnap, afterSnap, modifiedFiles, ctx, opts)) {
    await ensureCiEngineAsync();
    beforeEval = evaluateSnapshotGraphAndAudit(beforeSnap, ctx.absAfter);
    afterEval = areCiAndManifestHashesIdentical(beforeSnap, afterSnap)
      ? beforeEval
      : evaluateSnapshotGraphAndAudit(afterSnap, ctx.absAfter);
  }

  return finalizeVerifyGuards(t0, beforeSnap, afterSnap, beforeEval, afterEval, modifiedFiles, ctx, opts);
}

export function formatVerifyCompact(res) {
  return `${JSON.stringify(res)}\n`;
}

export function formatVerifyMd(res) {
  const lines = [
    `## CI Post-Edit Diff Verification — **${res.verdict}** (\`${res.provenance}\` · \`${res.elapsed_ms} ms\`)`,
    `- **Modified Files (${res.modified_files.length}):** ${escapeMd(res.modified_files.join(', ') || 'none')}`,
    `- **Failed Guards (${res.failed_guards.length}):** ${escapeMd(res.failed_guards.join(', ') || 'none')}`,
    '',
    '| Guard | Status | Summary |',
    '| :--- | :--- | :--- |',
  ];

  for (const [key, g] of Object.entries(res.guards)) {
    let summary = 'ok';
    if (g.status === 'SKIP') summary = 'not requested';
    else if (g.violations?.length) summary = g.violations[0];
    else if (key === 'net_improvement') summary = `risk score ${g.score_before} -> ${g.score_after} (${g.delta})`;
    else if (key === 'required_checks_guard' && g.bridged_checks?.length) {
      summary = `bridged: ${g.bridged_checks.join('; ')}`;
    }
    lines.push(`| \`${key}\` | **${g.status}** | ${escapeMd(summary)} |`);
  }

  if (res.violations.length > 0) {
    lines.push(
      '',
      '### Guard Violations',
      ...res.violations.map((v) => `- [FAIL] \`${v.guard}\` (\`${v.invariant_id}\`): ${escapeMd(v.message)}`),
    );
  }
  return `${lines.join('\n')}\n`;
}

function getCliFormatHint(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if ((argv[i] === '--format' && argv[i + 1] === 'md') || argv[i] === '--format=md') return 'md';
  }
  return 'json';
}

export function runSnapshotCli(argv = process.argv.slice(2), io = {}) {
  const writeOut = io.stdout ?? ((s) => process.stdout.write(s));
  const fmtHint = getCliFormatHint(argv);
  try {
    const { values } = parseArgs({
      args: argv,
      strict: true,
      options: {
        root: { type: 'string', default: '.' },
        repo: { type: 'string' },
        'git-ref': { type: 'string' },
        out: { type: 'string' },
        format: { type: 'string', default: 'json' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });

    if (values.help) {
      writeOut(`${SNAPSHOT_USAGE}\n`);
      return 0;
    }
    if (!['json', 'compact', 'md'].includes(values.format)) {
      throw new Error(`Invalid --format: ${values.format} (expected json|compact|md)`);
    }

    const explicitRoot = argv.some((a) => a === '--root' || a.startsWith('--root='));
    const rootDir = !explicitRoot && values.repo ? values.repo : values.root;
    const snap = createSnapshot({
      root: rootDir,
      gitRef: values['git-ref'] ?? null,
      out: values.out ?? null,
    });

    const trackedCount = Object.keys(snap.file_hashes).length;
    const ciCount = Object.keys(snap.file_contents).length;
    const summaryPayload = values.out
      ? {
          schema_version: 2,
          command: 'snapshot',
          out: toPosix(path.resolve(values.out)),
          source: snap.source,
          tracked_files: trackedCount,
          ci_files_captured: ciCount,
        }
      : snap;

    if (values.format === 'md') {
      const savedSuffix = values.out ? ` | Saved: \`${escapeMd(toPosix(values.out))}\`` : '';
      writeOut(
        `## CI Baseline Snapshot (\`${snap.source}\`)\n`
        + `- Tracked files: **${trackedCount}** | CI/manifest files: **${ciCount}**${savedSuffix}\n`,
      );
    } else if (values.format === 'compact') {
      writeOut(`${JSON.stringify(summaryPayload)}\n`);
    } else {
      writeOut(`${JSON.stringify(summaryPayload, null, 2)}\n`);
    }
    return 0;
  } catch (err) {
    if (io.stderr) io.stderr(`${sanitizeIdentifier(err.message, 500)}\n`);
    else emitCliError(err.message, fmtHint);
    return 1;
  }
}

function parseVerifyCliValues(argv) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    options: {
      before: { type: 'string', default: 'HEAD' },
      after: { type: 'string', default: '.' },
      root: { type: 'string' },
      packet: { type: 'string' },
      'owns-files': { type: 'string' },
      'read-only-deps': { type: 'string' },
      'required-checks': { type: 'string' },
      claims: { type: 'string' },
      report: { type: 'string' },
      'allow-check-rename': { type: 'boolean', default: false },
      'allow-deploy-change': { type: 'boolean', default: false },
      'allow-new-shas': { type: 'boolean', default: false },
      online: { type: 'boolean', default: false },
      'fail-on-violation': { type: 'boolean', default: true },
      'fail-on-error': { type: 'boolean', default: true },
      'warn-only': { type: 'boolean', default: false },
      format: { type: 'string', default: 'json' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  return values;
}

function buildVerifyCallOpts(values, argv, extraOpts) {
  const explicitAfter = argv.some((a) => a === '--after' || a.startsWith('--after='));
  const afterDir = !explicitAfter && values.root ? values.root : values.after;
  return {
    before: values.before,
    after: afterDir,
    packet: values.packet ?? null,
    ownsFiles: values['owns-files'] ?? null,
    readOnlyDeps: values['read-only-deps'] ?? null,
    requiredChecks: values['required-checks'] ?? null,
    claims: values.claims ?? null,
    report: values.report ?? null,
    allowCheckRename: values['allow-check-rename'],
    allowDeployChange: values['allow-deploy-change'],
    allowNewShas: values['allow-new-shas'],
    online: values.online,
    ...extraOpts,
  };
}

function emitVerifyCliResult(res, values, writeOut) {
  if (values.format === 'md') writeOut(formatVerifyMd(res));
  else if (values.format === 'compact') writeOut(formatVerifyCompact(res));
  else writeOut(`${JSON.stringify(res, null, 2)}\n`);
  if (res.verdict === 'FAIL' && !values['warn-only']) return 2;
  return 0;
}

export function runVerifyCli(argv = process.argv.slice(2), io = {}, extraOpts = {}) {
  const writeOut = io.stdout ?? ((s) => process.stdout.write(s));
  const fmtHint = getCliFormatHint(argv);
  try {
    const values = parseVerifyCliValues(argv);
    if (values.help) {
      writeOut(`${VERIFY_USAGE}\n`);
      return 0;
    }
    if (!['json', 'compact', 'md'].includes(values.format)) {
      throw new Error(`Invalid --format: ${values.format} (expected json|compact|md)`);
    }
    const res = verifyDiff(buildVerifyCallOpts(values, argv, extraOpts));
    return emitVerifyCliResult(res, values, writeOut);
  } catch (err) {
    if (io.stderr) io.stderr(`${sanitizeIdentifier(err.message, 500)}\n`);
    else emitCliError(err.message, fmtHint);
    return 1;
  }
}

export async function runVerifyCliAsync(argv = process.argv.slice(2), io = {}) {
  const writeOut = io.stdout ?? ((s) => process.stdout.write(s));
  const fmtHint = getCliFormatHint(argv);
  try {
    const values = parseVerifyCliValues(argv);
    if (values.help) {
      writeOut(`${VERIFY_USAGE}\n`);
      return 0;
    }
    if (!['json', 'compact', 'md'].includes(values.format)) {
      throw new Error(`Invalid --format: ${values.format} (expected json|compact|md)`);
    }
    let extraOpts = {};
    if (values.claims || values.report) {
      const { verifyReport } = await import('./calculators.mjs');
      extraOpts = { verifyReportFn: verifyReport };
    }
    const res = await verifyDiffAsync(buildVerifyCallOpts(values, argv, extraOpts));
    return emitVerifyCliResult(res, values, writeOut);
  } catch (err) {
    if (io.stderr) io.stderr(`${sanitizeIdentifier(err.message, 500)}\n`);
    else emitCliError(err.message, fmtHint);
    return 1;
  }
}
