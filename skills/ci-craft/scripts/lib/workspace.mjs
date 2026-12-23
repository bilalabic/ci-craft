// SPDX-License-Identifier: Apache-2.0
// Fast polyglot workspace inventory, reverse-dependency graph & lazy tool/git metadata.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { minOf, readBoundedText, round2, sanitizeIdentifier, toPosix } from './stats.mjs';

export const ALL_NATIVE_TOOLS = [
  'actionlint', 'zizmor', 'poutine', 'ghalint', 'pinact', 'gh', 'glab', 'docker',
];

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_DEPTH = 32;
const MAX_FILES = 50_000;
const MAX_PKG_JS = 500;
const EXEC_OPTS = {
  encoding: 'utf8', shell: false, timeout: 3_000,
  maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
};
const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'target',
  '.next', 'vendor', 'coverage', '__pycache__', '.venv',
]);
const FIXTURE_DIR_RE = /(?:^|\/)(?:evals|tests?|spec|__tests__)\/fixtures\//i;
const LOCK_RE = /^(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|deno\.lock|Cargo\.lock|go\.sum|uv\.lock|poetry\.lock|Gemfile\.lock|packages\.lock\.json|composer\.lock)$/;
const SRC_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx|py|rs|go|java|kt|cs|fs|rb|php|c|cc|cpp|h|swift|ex|exs)$/i;
const JS_EXT = /\.(?:js|mjs|cjs|ts|tsx|jsx)$/i;
const MANIFEST_RE = /^(?:package\.json|deno\.jsonc?|Cargo\.toml|pyproject\.toml|setup\.py|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|Gemfile|composer\.json|BUILD(?:\.bazel)?|[^/]+\.(?:csproj|fsproj|vbproj|gemspec))$/i;
const TEST_RE = /(?:^|\/)(?:__tests__|tests?|spec|src\/test)\/|\.(?:test|spec)\.[a-z0-9]+$|(?:^|\/)(?:test_[^/]+\.py|[^/]+_test\.(?:py|go)|[^/]+Tests?\.(?:cs|java|kt)|[^/]+_spec\.rb)$/i;
const GEN_RE = /(?:^|\/)(?:docs|migrations)\/|\.(?:min\.js|pb\.go|generated\.[a-z0-9]+)$/i;
const TEST_CMD_RE = /\b(?:npm\s+test|pnpm\s+(?:-\w+\s+)*test|yarn\s+test|bun\s+test|deno\s+test|node\s+--test|vitest|jest|playwright|pytest|cargo\s+(?:test|nextest)|go\s+test|gotestsum|dotnet\s+test|mvn\s+test|gradle\w*\s+test|rspec|rails\s+test|minitest)\b/i;
const WS_MARKER_RE = /^(?:pnpm-workspace\.yaml|turbo\.json|nx\.json|go\.work|pants\.toml|MODULE\.bazel|WORKSPACE(?:\.bazel)?|settings\.gradle(?:\.kts)?|[^/]+\.slnx?)$/i;
const IMPORT_RE = /\bfrom\s+['"]([^'"\r\n]{1,200})['"]|\b(?:import|require)\s*\(\s*['"]([^'"\r\n]{1,200})['"]|^\s*import\s+['"]([^'"\r\n]{1,200})['"]/gm;
const FLAKY_CUE_RE = /@pytest\.mark\.flaky|test\.fixme|@Disabled|#\[ignore\]|waitForTimeout|setTimeout\s*\(|time\.sleep\s*\(/g;
const GENERIC_NAMES = new Set(['test', 'tests', 'build', 'ci', 'lint', 'run', 'check', 'app', 'src']);
const TOOL_CACHE = new Map();

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normPy = (s) => String(s ?? '').trim().toLowerCase().replace(/[-_.]+/g, '-');
const readText = (p) => readBoundedText(p, MAX_BYTES, { silent: true, noSymlink: true });
const readJson = (p) => { try { const t = readText(p); return t ? JSON.parse(t) : null; } catch { return null; } };
const cleanVal = (s) => {
  const t = String(s ?? '').trim();
  if (t.length >= 2 && t[0] === '"' && t.at(-1) === '"') return t.slice(1, -1);
  return t.length >= 2 && t[0] === "'" && t.at(-1) === "'" ? t.slice(1, -1).replaceAll("''", "'") : t;
};
const isSrcFile = (f) => SRC_EXT.test(f) && !TEST_RE.test(f) && !GEN_RE.test(f) && !LOCK_RE.test(path.posix.basename(f));
const countLines = (t) => {
  if (!t) return 0;
  const l = t.split(/\r?\n/);
  return l.at(-1) === '' ? l.length - 1 : l.length;
};
const mentionsTok = (t, k) => Boolean(
  t && k?.length >= 2 && new RegExp(`(?:^|\\./|[^A-Za-z0-9_./-])${escRe(k)}(?:$|[^A-Za-z0-9_-])`).test(t),
);

export function stripCodeCommentsAndStrings(src, filePath = '') {
  const re = /\.(?:py|rb)$/i.test(filePath)
    ? /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|#[^\r\n]*/g
    : /`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g;
  return String(src ?? '').replace(re, (m) => (m[0] === '/' || m[0] === '#' ? '' : '""'));
}

function stripHashComment(line) {
  for (let i = 0, q = ''; i < line.length; i += 1) {
    const ch = line[i];
    if (q) { if (ch === '\\' && q === '"') i += 1; else if (ch === q) q = ''; }
    else if (ch === '"' || ch === "'") q = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

export function detectNativeTools(names = ALL_NATIVE_TOOLS) {
  const out = {};
  for (const name of names) {
    if (!ALL_NATIVE_TOOLS.includes(name)) continue;
    if (!TOOL_CACHE.has(name)) {
      let ok = false;
      try {
        if (process.platform === 'win32') {
          const rootCwd = path.parse(process.cwd()).root;
          ok = execFileSync('where', [name], { ...EXEC_OPTS, cwd: rootCwd }).trim().length > 0;
        } else {
          execFileSync('which', [name], EXEC_OPTS);
          ok = true;
        }
      } catch { ok = false; }
      TOOL_CACHE.set(name, ok);
    }
    out[name] = TOOL_CACHE.get(name);
  }
  return out;
}
export const detectTools = detectNativeTools;

export function walkRepoFiles(rootDir) {
  const files = [];
  const stack = [['', 0]];
  while (stack.length && files.length < MAX_FILES) {
    const [dir, depth] = stack.pop();
    let ents;
    try {
      const target = dir ? path.join(rootDir, dir) : rootDir;
      ents = depth <= MAX_DEPTH ? readdirSync(target, { withFileTypes: true }) : [];
    } catch { continue; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isSymbolicLink()) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory() && !SKIP_DIRS.has(e.name) && depth < MAX_DEPTH) stack.push([rel, depth + 1]);
      else if (e.isFile() && files.push(rel) >= MAX_FILES) break;
    }
  }
  return files;
}

export function inspectGitMetadata(absRoot, { includeGitAge = false } = {}) {
  const dotGit = path.join(absRoot, '.git');
  const none = { is_git: false, shallow: false, has_remote: false, repo_age_days: null };
  if (!existsSync(dotGit)) return none;
  let gitDir = null;
  try {
    const st = lstatSync(dotGit);
    const m = st.isFile() ? readText(dotGit).match(/^\s*gitdir:\s*(.+?)\s*$/m) : null;
    gitDir = st.isDirectory() ? dotGit : (m ? path.resolve(absRoot, m[1]) : null);
  } catch { return none; }
  if (!gitDir || !existsSync(gitDir)) return none;
  const shallow = existsSync(path.join(gitDir, 'shallow'));
  const has_remote = /^\s*\[remote\s+"[^"\r\n]+"\]/m.test(readText(path.join(gitDir, 'config')));
  let repo_age_days = null;
  if (includeGitAge && !shallow) {
    try {
      const out = execFileSync('git', ['-C', absRoot, 'rev-list', '--max-parents=0', '--format=%ct', 'HEAD'], EXEC_OPTS);
      const ts = out.split(/\r?\n/).filter((l) => /^\d+$/.test(l)).map(Number);
      if (ts.length) repo_age_days = Math.max(0, Math.floor((Date.now() / 1000 - minOf(ts)) / 86400));
    } catch { /* empty repo */ }
  }
  return { is_git: true, shallow, has_remote, repo_age_days };
}

const isSafeDir = (realRoot, abs) => {
  try {
    const st = lstatSync(abs);
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    const rel = path.relative(realRoot, realpathSync(abs));
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch { return false; }
};

export const globToRegExp = (pat) => new RegExp(
  `^${toPosix(String(pat ?? '')).trim().replace(/^\.\//, '').replace(/\/+$/, '')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '(?:.+/)?')
    .replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`,
);

function expandWsPattern(root, realRoot, pat) {
  const clean = toPosix(String(pat ?? '')).trim().replace(/^\.\//, '').replace(/\/+$/, '');
  if (!clean || /^[!/]|^[A-Za-z]:/.test(clean) || path.isAbsolute(clean) || clean.split('/').includes('..')) return [];
  if (!clean.includes('*')) return isSafeDir(realRoot, path.resolve(root, clean)) ? [clean] : [];
  const segs = clean.split('/');
  const deep = clean.endsWith('/**') && !segs.slice(0, -1).some((s) => s.includes('*'));
  const found = [];
  const stack = deep ? [[clean.slice(0, -3), path.resolve(root, clean.slice(0, -3)), 0]] : [['', root, 0]];
  if (deep && !isSafeDir(realRoot, stack[0][1])) return [];
  for (let vis = 0; stack.length && vis < 500; vis += 1) {
    const [rel, abs, si] = stack.pop();
    if (!deep && si >= segs.length) { if (rel && isSafeDir(realRoot, abs)) found.push(rel); continue; }
    if (!deep && !segs[si].includes('*')) {
      const ca = path.join(abs, segs[si]);
      if (isSafeDir(realRoot, ca)) stack.push([rel ? `${rel}/${segs[si]}` : segs[si], ca, si + 1]);
      continue;
    }
    let ents;
    try { ents = readdirSync(abs, { withFileTypes: true }); } catch { continue; }
    if (deep && si > 0 && ents.some((e) => e.isFile() && MANIFEST_RE.test(e.name))) found.push(rel);
    if (deep && si >= 6) continue;
    const sre = deep ? null : new RegExp(`^${escRe(segs[si]).replaceAll('\\*', '[^/]*')}$`);
    for (const e of ents) {
      if (e.isDirectory() && !e.isSymbolicLink() && !SKIP_DIRS.has(e.name) && (!sre || sre.test(e.name))) {
        const ca = path.join(abs, e.name);
        if (isSafeDir(realRoot, ca)) stack.push([rel ? `${rel}/${e.name}` : e.name, ca, si + 1]);
      }
    }
  }
  return found.sort();
}

const tomlStrArr = (t, k) => {
  const m = t.match(new RegExp(`(?:^|[,{\\n])\\s*${escRe(k)}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm'));
  return [...(m?.[1] ?? '').matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1].trim()).filter(Boolean);
};

function parseTomlTables(rawText) {
  const tables = new Map([['', []]]);
  let cur = '';
  for (const rawLine of String(rawText ?? '').split(/\r?\n/)) {
    const line = stripHashComment(rawLine);
    const t = line.trim();
    if (!t) continue;
    const hm = t.match(/^\[(\[?)([^\[\]]+)\]\]?$/);
    if (hm) {
      cur = `${hm[1] ? '__arr__:' : ''}${hm[2].replace(/\s*\.\s*/g, '.').trim()}`;
      if (!tables.has(cur)) tables.set(cur, []);
    } else {
      tables.get(cur).push(line);
    }
  }
  return new Map([...tables.entries()].map(([k, rows]) => [k, rows.join('\n')]));
}

function tomlWorkspace(rawText, dotted) {
  if (!rawText) return { inc: [], exc: [], tables: new Map() };
  const tables = parseTomlTables(rawText);
  const sec = tables.get(dotted) ?? '';
  const all = [...tables.values()].join('\n');
  const inc = [...tomlStrArr(sec, 'members')];
  const exc = [...tomlStrArr(sec, 'exclude')];
  const p = dotted.split('.').map(escRe).join('\\s*\\.\\s*');
  const inl = all.match(new RegExp(`^\\s*${p}\\s*=\\s*\\{([\\s\\S]*?)\\}`, 'm'));
  if (inl) { inc.push(...tomlStrArr(inl[1], 'members')); exc.push(...tomlStrArr(inl[1], 'exclude')); }
  for (const [k, dst] of [['members', inc], ['exclude', exc]]) {
    const dm = all.match(new RegExp(`^\\s*${p}\\s*\\.\\s*${k}\\s*=\\s*\\[([\\s\\S]*?)\\]`, 'm'));
    for (const m of (dm?.[1] ?? '').matchAll(/['"]([^'"]+)['"]/g)) dst.push(m[1].trim());
  }
  return { inc: inc.filter(Boolean), exc: exc.filter(Boolean), tables };
}

function parsePnpmPackages(raw) {
  const lines = String(raw ?? '').split(/\r?\n/).map(stripHashComment);
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^packages\s*:\s*(.*)$/);
    if (!m) continue;
    if (m[1].trim().startsWith('[')) {
      let flow = m[1].trim();
      while (!flow.includes(']') && i + 1 < lines.length) flow += ` ${lines[++i].trim()}`;
      const body = flow.slice(1, flow.indexOf(']') === -1 ? flow.length : flow.indexOf(']'));
      for (const item of body.split(',')) if (cleanVal(item)) out.push(cleanVal(item));
    } else {
      for (let j = i + 1; j < lines.length; j += 1) {
        if (!lines[j].trim()) continue;
        const dm = lines[j].match(/^\s*-\s+(.+)$/);
        if (dm) out.push(cleanVal(dm[1]));
        else if (/^\S/.test(lines[j])) break;
      }
    }
    break;
  }
  return out;
}

function collectWsPatterns(root, files) {
  const inc = [];
  const exc = [];
  const gradleDirs = new Map();
  const push = (raw) => {
    const s = String(raw ?? '').trim();
    if (s) (s.startsWith('!') ? exc : inc).push(s.startsWith('!') ? s.slice(1).trim() : s);
  };
  const rp = readJson(path.join(root, 'package.json'));
  const ws = Array.isArray(rp?.workspaces) ? rp.workspaces : rp?.workspaces?.packages;
  if (Array.isArray(ws)) ws.forEach(push);
  parsePnpmPackages(readText(path.join(root, 'pnpm-workspace.yaml'))).forEach(push);
  const rootCargo = tomlWorkspace(readText(path.join(root, 'Cargo.toml')), 'workspace');
  const rootPy = tomlWorkspace(readText(path.join(root, 'pyproject.toml')), 'tool.uv.workspace');
  for (const tw of [rootCargo, rootPy]) { tw.inc.forEach(push); exc.push(...tw.exc); }

  const goWorkTxt = readText(path.join(root, 'go.work'));
  for (let inUse = false, idx = 0, ls = goWorkTxt.split(/\r?\n/); idx < ls.length; idx += 1) {
    const l = ls[idx].replace(/\/\/.*$/, '').trim();
    if (/^use\s*\($/.test(l)) { inUse = true; continue; }
    if (inUse && l === ')') { inUse = false; continue; }
    const cl = cleanVal((inUse ? l : l.match(/^use\s+(.+)$/)?.[1]) ?? '').replace(/^\.\//, '');
    if (cl && /^[A-Za-z0-9._/-]+$/.test(cl)) inc.push(cl);
  }
  for (const sln of files.filter((f) => /\.slnx?$/i.test(f) && !FIXTURE_DIR_RE.test(f))) {
    const sd = path.posix.dirname(sln);
    const re = sln.toLowerCase().endsWith('.slnx')
      ? /<Project\b[^>]*\bPath\s*=\s*["']([^"']+\.(?:cs|fs|vb)proj)["']/gi
      : /Project\([^)]+\)\s*=\s*"[^"]+"\s*,\s*"([^"]+\.(?:cs|fs|vb)proj)"/gi;
    for (const m of readText(path.join(root, sln)).matchAll(re)) {
      const joined = sd === '.' ? toPosix(m[1]) : path.posix.join(sd, toPosix(m[1]));
      const d = path.posix.dirname(path.posix.normalize(joined));
      if (d && d !== '.' && !d.startsWith('..')) inc.push(d);
    }
  }
  for (const gf of ['settings.gradle', 'settings.gradle.kts']) {
    const gt = readText(path.join(root, gf)).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\r\n]*/g, '');
    const dirRe = /project\s*\(\s*['"]:?([A-Za-z0-9._:-]+)['"]\s*\)\s*\.projectDir\s*=\s*file\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    for (const pm of gt.matchAll(dirRe)) {
      const dir = toPosix(pm[2].trim()).replace(/^\.\//, '').replace(/\/+$/, '');
      gradleDirs.set(pm[1].replace(/^:+/, ''), dir);
      inc.push(dir);
    }
    for (const m of gt.matchAll(/\binclude\s*\(([\s\S]*?)\)|\binclude\s+([^(\r\n]+)/g)) {
      for (const q of (m[1] ?? m[2] ?? '').matchAll(/['"]:?([A-Za-z0-9._:-]+)['"]/g)) {
        const c = q[1].replace(/^:+/, '');
        const d = gradleDirs.get(c) ?? c.replaceAll(':', '/');
        gradleDirs.set(c, d);
        inc.push(d);
      }
    }
  }
  const pomClean = readText(path.join(root, 'pom.xml')).replace(/<!--[\s\S]*?-->/g, '');
  for (const mm of pomClean.matchAll(/<modules\b[^>]*>([\s\S]*?)<\/modules>/gi)) {
    for (const m of mm[1].matchAll(/<module\b[^>]*>\s*([^<\s][^<]*?)\s*<\/module>/gi)) inc.push(toPosix(m[1].trim()));
  }
  for (const df of ['deno.json', 'deno.jsonc']) {
    const raw = readText(path.join(root, df));
    if (!raw) continue;
    try {
      const cleanRaw = df.endsWith('c')
        ? raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\r\n]*/g, '$1')
        : raw;
      const dj = JSON.parse(cleanRaw);
      const dw = Array.isArray(dj?.workspace) ? dj.workspace : dj?.workspace?.members;
      if (Array.isArray(dw)) dw.forEach(push);
      break;
    } catch { /* ignore */ }
  }
  return {
    includes: inc.filter(Boolean), excludes: exc.filter(Boolean),
    rootCargo: rootCargo.tables, rootPy: rootPy.tables, goWorkTxt, gradleDirs,
  };
}

function ecoOf(pj, pf) {
  if (pj) return 'node';
  if (pf.some((f) => /\/deno\.jsonc?$/i.test(f))) return 'deno';
  if (pf.some((f) => f.endsWith('/Cargo.toml'))) return 'rust';
  if (pf.some((f) => f.endsWith('/go.mod'))) return 'go';
  if (pf.some((f) => /\/(?:pyproject\.toml|setup\.py)$/.test(f))) return 'python';
  if (pf.some((f) => /\.(?:cs|fs|vb)proj$/i.test(f))) return 'dotnet';
  if (pf.some((f) => /\/(?:pom\.xml|build\.gradle(?:\.kts)?)$/i.test(f))) return 'java';
  if (pf.some((f) => f.endsWith('/Gemfile') || f.endsWith('.gemspec'))) return 'ruby';
  return pf.some((f) => f.endsWith('/composer.json')) ? 'php' : 'unknown';
}

function resolveRelPkg(baseDir, relTarget, pkgSet) {
  const joined = baseDir ? path.posix.join(baseDir, toPosix(relTarget)) : toPosix(relTarget);
  const n = path.posix.normalize(joined).replace(/\/+$/, '');
  return pkgSet.has(n) ? n : (pkgSet.has(path.posix.dirname(n)) ? path.posix.dirname(n) : null);
}

function detectPackagesAndGraph(root, files, ciTxt) {
  let realRoot;
  try { realRoot = realpathSync(root); } catch { realRoot = path.resolve(root); }
  const dirs = new Set();
  const wsMeta = collectWsPatterns(root, files);
  for (const p of wsMeta.includes) for (const d of expandWsPattern(root, realRoot, p)) dirs.add(d);
  const bp = files.some((f) => /^(?:MODULE\.bazel|WORKSPACE(?:\.bazel)?|pants\.toml)$/.test(f));
  const convRoots = bp ? ['packages', 'services', 'apps', 'libs', 'crates', 'modules'] : ['packages', 'services', 'apps'];
  for (const b of convRoots) {
    for (const d of expandWsPattern(root, realRoot, `${b}/*`)) {
      if (files.some((f) => f.startsWith(`${d}/`) && (MANIFEST_RE.test(path.posix.basename(f)) || SRC_EXT.test(f)))) {
        dirs.add(d);
      }
    }
  }
  if (wsMeta.excludes.length) {
    const exS = new Set(wsMeta.excludes.flatMap((e) => expandWsPattern(root, realRoot, e)));
    const exR = wsMeta.excludes.map(globToRegExp);
    for (const d of [...dirs]) if (exS.has(d) || exR.some((re) => re.test(d))) dirs.delete(d);
  }
  const hasWorkspaceMarker = wsMeta.includes.length > 0 || files.some((f) => WS_MARKER_RE.test(f));
  const pkgPaths = [...dirs].sort();
  if (!pkgPaths.length) return { packages: [], hasWorkspaceMarker };

  const pkgSet = new Set(pkgPaths);
  const byJs = new Map();
  const byCargo = new Map();
  const byPy = new Map();
  const byGo = new Map();
  const byMaven = new Map();
  const byGradle = new Map(wsMeta.gradleDirs);
  const byGradleAcc = new Map();
  const pkgMeta = new Map();

  for (const p of pkgPaths) {
    byGradle.set(p.replaceAll('/', ':'), p);
    byGradleAcc.set(p.toLowerCase().replace(/[-_/]/g, ''), p);
    const pf = files.filter((f) => f.startsWith(`${p}/`));
    const pj = readJson(path.join(root, p, 'package.json'));
    const cargoTbl = pf.includes(`${p}/Cargo.toml`) ? parseTomlTables(readText(path.join(root, p, 'Cargo.toml'))) : null;
    const pyTbl = pf.includes(`${p}/pyproject.toml`) ? parseTomlTables(readText(path.join(root, p, 'pyproject.toml'))) : null;
    const goMod = pf.includes(`${p}/go.mod`) ? readText(path.join(root, p, 'go.mod')).replace(/\/\/[^\r\n]*/g, '') : '';
    const pomXml = pf.includes(`${p}/pom.xml`) ? readText(path.join(root, p, 'pom.xml')).replace(/<!--[\s\S]*?-->/g, '') : '';
    const jsName = typeof pj?.name === 'string' ? pj.name : '';
    const cargoName = cargoTbl?.get('package')?.match(/^\s*name\s*=\s*['"]([^'"]+)['"]/m)?.[1] ?? '';
    const pySec = pyTbl?.get('project') ?? pyTbl?.get('tool.poetry') ?? '';
    const pyName = pySec.match(/^\s*name\s*=\s*['"]([^'"]+)['"]/m)?.[1] ?? '';
    const goModName = goMod.match(/^\s*module\s+['"]?([^\s'"]+)['"]?/m)?.[1] ?? '';
    const pomHead = pomXml.replace(/<(?:parent|dependencies|build|profiles)\b[\s\S]*?<\/(?:parent|dependencies|build|profiles)>/gi, '');
    const mavenArt = pomHead.match(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/i)?.[1] ?? '';
    if (jsName) byJs.set(jsName, p);
    if (cargoName) byCargo.set(cargoName, p);
    if (pyName) byPy.set(normPy(pyName), p);
    if (goModName) byGo.set(goModName, p);
    if (mavenArt) byMaven.set(mavenArt, p);
    pkgMeta.set(p, { pf, pj, cargoTbl, pyTbl, goMod, pomXml, canonicalName: jsName || cargoName || pyName || '' });
  }

  const rootCargoPaths = new Map();
  const rootPyPaths = new Map();
  const rootGoRep = new Map();
  for (const m of (wsMeta.rootCargo.get('workspace.dependencies') ?? '').matchAll(/^\s*([A-Za-z0-9_-]+)\s*=\s*\{([^\r\n}]*)\}/gm)) {
    const t = resolveRelPkg('', m[2].match(/\bpath\s*=\s*['"]([^'"]+)['"]/)?.[1] ?? '', pkgSet);
    if (t) rootCargoPaths.set(m[1], t);
  }
  for (const m of (wsMeta.rootPy.get('tool.uv.sources') ?? '').matchAll(/^\s*([A-Za-z0-9._-]+)\s*=\s*\{([^\r\n}]*)\}/gm)) {
    const t = resolveRelPkg('', m[2].match(/\bpath\s*=\s*['"]([^'"]+)['"]/)?.[1] ?? '', pkgSet);
    if (t) rootPyPaths.set(normPy(m[1]), t);
  }
  for (const m of wsMeta.goWorkTxt.replace(/\/\/[^\r\n]*/g, '').matchAll(/\b([^\s=>]+)\s*(?:v[^\s=>]+\s*)?=>\s*(\.[^\s)\r\n]+)/g)) {
    const t = resolveRelPkg('', m[2], pkgSet);
    if (t) rootGoRep.set(m[1], t);
  }

  const expCi = pkgPaths.some((p) => mentionsTok(ciTxt, p));
  const rootTest = TEST_CMD_RE.test(ciTxt);
  const pkgs = pkgPaths.map((p) => {
    const { pf, pj, canonicalName } = pkgMeta.get(p);
    const src = pf.filter(isSrcFile).length;
    const tst = pf.filter((f) => TEST_RE.test(f) && SRC_EXT.test(f)).length;
    const nmHit = Boolean(canonicalName && !GENERIC_NAMES.has(canonicalName.toLowerCase()) && mentionsTok(ciTxt, canonicalName));
    return {
      name: sanitizeIdentifier(canonicalName || path.posix.basename(p), 80),
      path: sanitizeIdentifier(p, 160),
      _rp: p,
      ecosystem: ecoOf(pj, pf),
      source_files: src,
      test_files: tst,
      has_tests: tst > 0,
      tests: tst === 0 ? 'T0' : (src > 0 && tst * 10 < src ? 'T1' : 'T2'),
      in_ci: Boolean(ciTxt && (mentionsTok(ciTxt, p) || nmHit || (!expCi && rootTest))),
      depends_on: [],
      depended_by: [],
    };
  });

  const rev = new Map(pkgs.map((p) => [p._rp, new Set()]));
  for (const pkg of pkgs) {
    const rp = pkg._rp;
    const deps = new Set();
    const addDep = (t) => { if (t && t !== rp && pkgSet.has(t)) deps.add(t); };
    const { pf, pj, cargoTbl, pyTbl, goMod, pomXml } = pkgMeta.get(rp);

    for (const s of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      for (const [d, spec] of Object.entries(pj?.[s] ?? {})) {
        addDep(byJs.get(d));
        if (typeof spec === 'string' && /^(?:file|link):/.test(spec)) {
          addDep(resolveRelPkg(rp, spec.replace(/^(?:file|link):/, ''), pkgSet));
        }
      }
    }
    for (const rel of pf.filter((f) => JS_EXT.test(f)).slice(0, MAX_PKG_JS)) {
      for (const m of readText(path.join(root, rel)).matchAll(IMPORT_RE)) {
        const sp = m[1] ?? m[2] ?? m[3];
        if (!sp) continue;
        if (sp.startsWith('.')) {
          const res = path.posix.normalize(path.posix.join(path.posix.dirname(rel), sp));
          addDep(pkgPaths.find((d) => d !== rp && (res === d || res.startsWith(`${d}/`))));
        } else {
          for (const [dn, t] of byJs) if (t !== rp && (sp === dn || sp.startsWith(`${dn}/`))) addDep(t);
        }
      }
    }
    for (const [sec, body] of cargoTbl ?? []) {
      if (sec === '') {
        const dotRe = /^\s*(?:dev-|build-)?dependencies\.([A-Za-z0-9_-]+)\s*(?:\.workspace\s*=\s*true|=\s*(.+))$/gm;
        for (const dm of body.matchAll(dotRe)) {
          const pm = dm[2]?.match(/\bpath\s*=\s*['"]([^'"]+)['"]/);
          addDep(pm ? resolveRelPkg(rp, pm[1], pkgSet) : (byCargo.get(dm[1]) ?? rootCargoPaths.get(dm[1])));
        }
      } else if (/^(?:(?:dev-|build-)?dependencies|target\.[^.]+\.(?:dev-|build-)?dependencies)$/.test(sec)) {
        for (const pm of body.matchAll(/\bpath\s*=\s*['"]([^'"]+)['"]/g)) addDep(resolveRelPkg(rp, pm[1], pkgSet));
        for (const dm of body.matchAll(/^\s*([A-Za-z0-9_-]+)\s*(?:\.\s*workspace\s*=\s*true|=\s*(.+))$/gm)) {
          const real = dm[2]?.match(/\bpackage\s*=\s*['"]([^'"]+)['"]/)?.[1] ?? dm[1];
          addDep(byCargo.get(real) ?? rootCargoPaths.get(dm[1]));
        }
      }
    }
    for (const [sec, body] of pyTbl ?? []) {
      if (sec === 'project' || sec === 'project.optional-dependencies' || sec === 'dependency-groups') {
        const specs = sec === 'project'
          ? tomlStrArr(body, 'dependencies')
          : [...body.matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
        for (const spec of specs) {
          const nm = spec.match(/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/)?.[1];
          if (nm) addDep(byPy.get(normPy(nm)) ?? rootPyPaths.get(normPy(nm)));
        }
      } else if (sec === 'tool.uv.sources' || /^tool\.poetry\.(?:group\.[^.]+\.)?dependencies$/.test(sec)) {
        for (const pm of body.matchAll(/\bpath\s*=\s*['"]([^'"]+)['"]/g)) addDep(resolveRelPkg(rp, pm[1], pkgSet));
        for (const km of body.matchAll(/^\s*([A-Za-z0-9._-]+)\s*=/gm)) {
          addDep(byPy.get(normPy(km[1])) ?? rootPyPaths.get(normPy(km[1])));
        }
      }
    }
    for (let mode = '', idx = 0, ls = goMod ? goMod.split(/\r?\n/) : []; idx < ls.length; idx += 1) {
      const l = ls[idx].trim();
      if (!l) continue;
      if (/^(?:require|replace)\s*\($/.test(l)) { mode = l.startsWith('req') ? 'req' : 'rep'; continue; }
      if (mode && l === ')') { mode = ''; continue; }
      const reqB = mode === 'req' ? l : l.match(/^require\s+(.+)$/)?.[1];
      const repB = mode === 'rep' ? l : l.match(/^replace\s+(.+)$/)?.[1];
      if (reqB) { const mod = cleanVal(reqB.split(/\s+/)[0]); addDep(byGo.get(mod) ?? rootGoRep.get(mod)); }
      if (repB) {
        const rhs = repB.split('=>')[1]?.trim().split(/\s+/)[0];
        if (rhs?.startsWith('.')) addDep(resolveRelPkg(rp, rhs, pkgSet));
      }
    }
    for (const cf of pf.filter((f) => /\.(?:cs|fs|vb)proj$/i.test(f))) {
      for (const m of readText(path.join(root, cf)).matchAll(/<ProjectReference\b[^>]*\bInclude\s*=\s*["']([^"']+)["']/gi)) {
        addDep(resolveRelPkg(path.posix.dirname(cf), m[1], pkgSet));
      }
    }
    for (const gf of pf.filter((f) => /\/build\.gradle(?:\.kts)?$/i.test(f))) {
      const gt = readText(path.join(root, gf)).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\r\n]*/g, '');
      for (const m of gt.matchAll(/\bproject\s*\(\s*(?:path\s*[:=]\s*)?['"]:?([A-Za-z0-9._:-]+)['"]/g)) {
        const c = m[1].replace(/^:+/, '');
        addDep(byGradle.get(c) ?? (pkgSet.has(c.replaceAll(':', '/')) ? c.replaceAll(':', '/') : null));
      }
      for (const m of gt.matchAll(/\bprojects\.([A-Za-z0-9_.]+)\b/g)) {
        addDep(byGradleAcc.get(m[1].toLowerCase().replace(/[._-]/g, '')));
      }
    }
    for (const dm of pomXml.matchAll(/<dependencies\b[^>]*>([\s\S]*?)<\/dependencies>/gi)) {
      for (const am of dm[1].matchAll(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/gi)) addDep(byMaven.get(am[1]));
    }
    pkg.depends_on = [...deps].sort().map((d) => sanitizeIdentifier(d, 160));
    for (const t of deps) rev.get(t)?.add(rp);
  }
  for (const pkg of pkgs) {
    const seen = new Set();
    const q = [...(rev.get(pkg._rp) ?? [])];
    while (q.length) {
      const c = q.pop();
      if (!seen.has(c) && c !== pkg._rp) { seen.add(c); q.push(...(rev.get(c) ?? [])); }
    }
    pkg.depended_by = [...seen].sort().map((d) => sanitizeIdentifier(d, 160));
    delete pkg._rp;
  }
  return { packages: pkgs, hasWorkspaceMarker };
}

function detectStacks(files) {
  const s = new Set();
  for (const f of files) {
    if (FIXTURE_DIR_RE.test(f)) continue;
    const b = path.posix.basename(f);
    if (b === 'package.json' || JS_EXT.test(b)) s.add('node');
    else if (/^deno\.(?:jsonc?|lock)$/i.test(b)) s.add('deno');
    else if (b === 'Cargo.toml' || b === 'Cargo.lock' || /\.rs$/i.test(b)) s.add('rust');
    else if (/^(?:pyproject\.toml|setup\.py|uv\.lock|poetry\.lock)$/i.test(b) || /\.py$/i.test(b)) s.add('python');
    else if (b === 'go.mod' || b === 'go.work' || /\.go$/i.test(b)) s.add('go');
    else if (/\.(?:cs|fs|vb)proj$|\.slnx?$|\.(?:cs|fs)$/i.test(b)) s.add('dotnet');
    else if (/^(?:pom\.xml|build\.gradle(?:\.kts)?)$/i.test(b) || /\.(?:java|kt)$/i.test(b)) s.add('java');
    else if (b === 'Gemfile' || /\.gemspec$|\.rb$/i.test(b)) s.add('ruby');
    else if (b === 'composer.json' || /\.php$/i.test(b)) s.add('php');
    else if (b === 'Package.swift' || /\.swift$/i.test(b)) s.add('swift');
    else if (b === 'mix.exs' || /\.exs?$/i.test(b)) s.add('elixir');
    else if (b === 'CMakeLists.txt' || /\.(?:c|cc|cpp|h)$/i.test(b)) s.add('cpp');
  }
  return [...s].sort();
}

export function scanWorkspaceInventory(rootDir, opts = {}) {
  const absRoot = path.resolve(rootDir);
  let st;
  try { st = statSync(absRoot); } catch { st = null; }
  if (!st?.isDirectory()) throw new Error(`Root directory does not exist: ${rootDir}`);
  const files = Array.isArray(opts.files) ? opts.files : walkRepoFiles(absRoot);
  const ghaFiles = files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/i.test(f));
  const glFiles = files.filter((f) => f === '.gitlab-ci.yml');
  const ciProviders = [
    ghaFiles.length && 'github-actions',
    glFiles.length && 'gitlab-ci',
    files.includes('.circleci/config.yml') && 'circleci',
    files.some((f) => /^\.buildkite\/pipeline[^/]*\.ya?ml$/i.test(f)) && 'buildkite',
    files.includes('azure-pipelines.yml') && 'azure-pipelines',
    files.includes('Jenkinsfile') && 'jenkins',
  ].filter(Boolean);
  const ciTxt = typeof opts.ciText === 'string'
    ? opts.ciText
    : [...ghaFiles, ...glFiles]
      .map((f) => readText(path.join(absRoot, f)).split(/\r?\n/).map(stripHashComment).join('\n'))
      .join('\n');
  const sourceFiles = files.filter(isSrcFile);
  const testFiles = files.filter((f) => TEST_RE.test(f) && SRC_EXT.test(f));
  const loc = sourceFiles.slice(0, 2000).reduce((acc, f) => acc + countLines(readText(path.join(absRoot, f))), 0);
  const rootTestScript = String(readJson(path.join(absRoot, 'package.json'))?.scripts?.test ?? '');
  const npmStubTest = /echo\s+["']?Error:\s*no test specified["']?\s*&&\s*exit\s+1/i.test(rootTestScript);
  const { packages, hasWorkspaceMarker } = detectPackagesAndGraph(absRoot, files, ciTxt);
  const needAge = opts.includeGitAge === true
    || (opts.includeGitAge !== false && packages.length < 2 && (sourceFiles.length >= 250 || loc >= 50_000));
  const git = inspectGitMetadata(absRoot, { includeGitAge: needAge });
  const testFlaky = testFiles.slice(0, 300).reduce(
    (acc, f) => acc + (stripCodeCommentsAndStrings(readText(path.join(absRoot, f)), f).match(FLAKY_CUE_RE) ?? []).length,
    0,
  );
  const hasFlakyCue = ((/nick-fields\/retry/i.test(ciTxt) ? 2 : 0) + testFlaky) >= 2;
  const lockfiles = files.filter((f) => !FIXTURE_DIR_RE.test(f) && LOCK_RE.test(path.posix.basename(f)));
  const toolsAvailable = Object.fromEntries(ALL_NATIVE_TOOLS.map((t) => [t, null]));
  if (opts.includeTools || opts.useNative) {
    Object.assign(toolsAvailable, detectNativeTools(Array.isArray(opts.toolNames) ? opts.toolNames : ALL_NATIVE_TOOLS));
  }
  return {
    packages, sourceFiles, testFiles, loc, hasFlakyCue, lockfiles, stacks: detectStacks(files),
    isGitRepo: git.is_git, repoAgeYears: git.repo_age_days !== null ? round2(git.repo_age_days / 365.25) : null,
    files, hasWorkspaceMarker, npmStubTest, ciProviders, git, toolsAvailable,
  };
}
