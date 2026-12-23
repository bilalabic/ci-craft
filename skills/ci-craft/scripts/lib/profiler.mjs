// SPDX-License-Identifier: Apache-2.0
// Read-only CI critical-path, queue delay, retry/flake, billing-tax & cache-quota profiler core.

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { getDefaultGhaRates, loadBaseline } from './baseline.mjs';
import {
  emitCliError,
  escapeMd as esc,
  getFormatHint,
  intervalUnionSeconds as ivUnion,
  median,
  readBoundedText,
  round2,
  roundTo,
  sanitizeIdentifier as san,
  summarize,
} from './stats.mjs';

export const PROFILE_USAGE = `Usage: profile-ci.mjs [--platform auto|gha|gitlab|normalized] [--input <path|->]
  [--repo <owner/repo|group/project>] [--workflow <file|.github/workflows/file>]
  [--limit 20] [--max-requests 60] [--cache-limit-gb 10] [--rates <file.json>]
  [--required-checks <csv>] [--provenance <label>] [--format json|compact|md] [--help, -h]`;

const EPS = 1e-9;
const GIB = 1024 ** 3;
const H_MAC = /^(?:macos|xcode)-(?:latest|\d+(?:\.\d+)?)(?=$|[-_])/;
const H_WIN = /^windows-(?:latest|\d+(?:\.\d+)?)(?=$|[-_])/;
const H_UBU = /^ubuntu-(?:slim|latest|\d+(?:\.\d+)?)(?=$|[-_])/;
const H_GPU = /^gpu-(?:t4|linux|windows)(?=$|[-_])/;
const H_LIN = /^linux-(?:latest|x64|arm(?:64)?|\d+[-_]?(?:cores?|vcpus?))(?=$|[-_])/;
const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38}[A-Za-z0-9])?\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const GL_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;
const WF_RE = /^(?:\.github\/workflows\/)?[A-Za-z0-9][A-Za-z0-9 ._-]{0,254}$/;
const SHA1_RE = /(?:^|[-_/:])[0-9a-f]{40}(?=$|[^0-9a-f])/i;
const SHA256_END = /(?:^|[-_/:])[0-9a-f]{64}$/i;
const VOL_RE = /^(.*?[-_/:])((?=[0-9a-f]*\d)[0-9a-f]{7,12}|[0-9a-f]{40}|\d{9,}|\d{4}-\d{2}-\d{2}(?:[T_-]\d{2,6}Z?)?)$/i;
const SETUP_STEP_RE = new RegExp([
  '^(?:set\\s*up\\b|setup\\b|post\\s+|complete\\s+job\\b|checkout\\b|restore\\b.*cache|save\\b.*cache|cache\\b',
  'install\\b|npm\\s+ci\\b|pnpm\\s+install\\b|yarn\\s+install\\b|bun\\s+install\\b|pip\\s+install\\b',
  'uv\\s+sync\\b|bundle\\s+install\\b|cargo\\s+fetch\\b|go\\s+mod\\s+download\\b|dotnet\\s+restore\\b',
  'actions\\/(?:checkout|setup-|cache))',
].join('|'), 'i');

const words = (s) => new Set(s.split(' '));
const BILLING = words('whole-minute-ceil per-second flat-concurrency');
const VIS = words('public private internal unknown');
const FINAL_C = words('success failure cancelled skipped');
const ACTIVE_S = words('in_progress queued pending running waiting requested');
const FORMATS = words('json compact md');
const PLATFORMS = words('auto gha gitlab normalized');
const PROV = words('Measured-Local Measured-CI-Live Replayed-Trace-Fixture Static-Lint Projected-Model Longitudinal-External');
const CONCL = { passed: 'success', failed: 'failure', timed_out: 'failure', canceled: 'cancelled', neutral: 'skipped' };

const R = getDefaultGhaRates(loadBaseline());
const rObj = (rate, custom = false) => ({ rate, custom });
const EXEC_OPTS = {
  encoding: 'utf8',
  maxBuffer: 50 * 1024 * 1024,
  shell: false,
  timeout: 15_000,
  stdio: ['ignore', 'pipe', 'pipe'],
};

const isNum0 = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (m) => { throw new Error(m); };
const sum = (a) => a.reduce((x, y) => x + y, 0);
const errLine = (e) => (String(e.stderr ?? '').trim() || e.message).split(/\r?\n/)[0];
const defP = (o, k, value) => Object.defineProperty(o, k, { value, enumerable: true, configurable: true, writable: true });
const pushM = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]));
const warn1 = (s, m) => (s instanceof Set ? s.add(m) : Array.isArray(s) && !s.includes(m) && s.push(m));
const parseMs = (t) => { const m = t == null ? NaN : Date.parse(String(t)); return Number.isFinite(m) ? m : null; };
const normC = (raw) => { const s = san(raw ?? '', 32).toLowerCase(); return CONCL[s] ?? (s || 'other'); };
const zeroT = (t) => isObj(t) && (!isObj(t.billable) || Object.values(t.billable).every((b) => !(Number(b?.total_ms) > 0)));
const badSeg = (r) => r.split('/').some((s) => s === '.' || s === '..');
const okRepo = (r) => typeof r === 'string' && REPO_RE.test(r) && !badSeg(r);
const okGl = (r) => typeof r === 'string' && r.includes('/') && GL_RE.test(r) && !r.includes('//')
  && !r.endsWith('/') && !badSeg(r) && !r.split('/').some((s) => s.startsWith('-'));
const okWf = (w) => typeof w === 'string' && WF_RE.test(w) && !w.includes('..');

export const billWholeMinutes = (d) => (d > EPS ? Math.ceil((d - EPS) / 60) : 0);

export function normalizeRates(raw, { strict = false } = {}) {
  const out = Object.create(null);
  if (raw == null) return out;
  if (!isObj(raw)) return strict ? fail('Invalid --rates: expected plain JSON object.') : out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k).trim().toLowerCase();
    if (key && isNum0(v)) defP(out, key, v);
    else if (key && strict) fail(`Invalid rate for "${san(k, 40)}".`);
  }
  return out;
}

function tierRate(tier, c, std, rates, hint, kind, w) {
  if (c === null || c === 2) return rObj(std);
  if (Object.hasOwn(tier, c)) return rObj(tier[c]);
  if (Object.hasOwn(rates, 'default_rate')) {
    warn1(w, `Unrecognized ${kind} core count "${hint}"; using default_rate $${rates.default_rate}/min.`);
    return rObj(rates.default_rate, true);
  }
  const keys = Object.keys(tier).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const up = c < 2 ? 2 : keys.find((k) => k > c);
  const maxK = keys[keys.length - 1];
  const pick = up === 2 ? std : (up !== undefined ? tier[up] : (keys.length ? tier[maxK] : std));
  const note = up !== undefined ? `nearest upper ${up}-core tier` : (keys.length ? `max ${maxK}-core tier` : 'standard tier');
  warn1(w, `Unrecognized ${kind} core count "${hint}"; using ${note} $${pick}/min (pass --rates).`);
  return rObj(pick);
}

// Maps Jan 1, 2026 GitHub-hosted runner USD/min from job.labels (never runner_group_name).
function resolveGhaRateMeta(labels, rates, warnings = null) {
  const list = (Array.isArray(labels) ? labels : []).map((l) => String(l).trim().toLowerCase()).filter(Boolean);
  for (const l of list) {
    if (Object.hasOwn(rates, l)) return rObj(rates[l], true);
  }
  const hasDef = Object.hasOwn(rates, 'default_rate');
  const fb = hasDef ? rates.default_rate : (R.linux_x64_2 ?? 0.006);
  if (list.includes('self-hosted')) return rObj(R.self_hosted_fee ?? 0);

  const j = list.join(' ');
  const hint = san(j, 60);
  const isMac = list.some((l) => H_MAC.test(l));
  const isWin = list.some((l) => H_WIN.test(l));
  const isHgpu = list.some((l) => H_GPU.test(l));

  if (isMac || isWin || isHgpu || list.some((l) => H_UBU.test(l) || H_LIN.test(l))) {
    const isXcode = list.some((l) => l.startsWith('xcode-'));
    const isArm = /(?:^|[-_\s])arm(?:64)?(?=$|[-_\s])/.test(j);
    const cm = j.match(/(?:^|[-_\s])(\d{1,3})[-_]?(?:cores?|vcpus?)(?=$|[-_\s])/);
    const c = cm ? Number(cm[1]) : null;

    if (isHgpu || /(?:^|[-_\s])(?:gpu|t4)(?=$|[-_\s])/.test(j)) {
      const winG = isWin || /(?:^|[-_\s])windows(?=$|[-_\s])/.test(j);
      const base = winG ? (R.gpu_t4_windows_4 ?? 0.102) : (R.gpu_t4_linux_4 ?? 0.052);
      if (c !== 4 && !(c === null && /(?:^|[-_\s])t4(?=$|[-_\s])/.test(j))) {
        warn1(warnings, `Unmatched GPU SKU "${hint}"; using min GPU rate $${base}/min (pass --rates).`);
      }
      return rObj(base);
    }
    if (isMac) {
      const std = isXcode ? (R.xcode_standard ?? R.macos_standard) : R.macos_standard;
      const xl = isXcode ? (R.xcode_xlarge ?? R.macos_xlarge) : R.macos_xlarge;
      if (/(?:^|[-_\s])(?:xl|xlarge|m2[-_]?pro)(?=$|[-_\s])/.test(j) || (c !== null && c >= 16)) return rObj(xl);
      if (/(?:^|[-_\s])(?:large|l)(?=$|[-_\s])/.test(j)) return rObj(R.macos_large);
      return rObj(c !== null && c >= 8 ? (isArm || isXcode ? xl : R.macos_large) : std);
    }
    if (isWin) {
      const s = isArm ? (c === 2 ? R.windows_arm64_2 : (R.windows_11_arm_standard ?? R.windows_x64_2)) : R.windows_x64_2;
      return tierRate(
        isArm ? R.windows_arm64_larger : R.windows_x64_larger,
        c,
        s,
        rates,
        hint,
        isArm ? 'Win ARM64' : 'Win',
        warnings,
      );
    }
    if (list.includes('ubuntu-slim')) return rObj(R.ubuntu_slim);
    if (isArm) return tierRate(R.linux_arm64_larger, c, R.linux_arm64_2, rates, hint, 'Linux ARM64', warnings);
    return c !== null ? tierRate(R.linux_x64_larger, c, R.linux_x64_2, rates, hint, 'Linux', warnings) : rObj(R.linux_x64_2);
  }
  if (list.length && !hasDef) warn1(warnings, `Unrecognized label "${hint}"; using $${fb}/min (pass --rates).`);
  return rObj(fb, hasDef);
}

export const resolveGhaRate = (labels, customRates = {}, warnings = null) =>
  resolveGhaRateMeta(labels, normalizeRates(customRates), warnings).rate;

const subIvSec = (src, mask) => (src?.length
  ? (mask?.length ? Math.max(0, roundTo(ivUnion([...src, ...mask]) - ivUnion(mask), 6)) : ivUnion(src))
  : 0);

export function detectPlatform(raw, req = 'auto') {
  if (req !== 'auto') return req;
  if (Array.isArray(raw)) return raw[0] && ('iid' in raw[0] || 'source' in raw[0]) ? 'gitlab' : 'gha';
  const p = String(raw?.platform ?? '').toLowerCase();
  if (p === 'gitlab' || p === 'gitlab-ci' || Array.isArray(raw?.pipelines)) return 'gitlab';
  if (p === 'gha' || p === 'github-actions') return 'gha';
  return p === 'normalized' || (raw?.schema_version === 1 && Array.isArray(raw?.runs)) ? 'normalized' : 'gha';
}

const runList = (raw, p) => (Array.isArray(raw)
  ? raw
  : p === 'gitlab' && Array.isArray(raw?.pipelines)
    ? raw.pipelines
    : Array.isArray(raw?.workflow_runs)
      ? raw.workflow_runs
      : Array.isArray(raw?.runs)
        ? raw.runs
        : null);

function collectWorkflowAliases(r) {
  const aliases = [];
  const add = (v) => {
    const c = san(v ?? '', 0);
    if (c && !aliases.some((x) => x.toLowerCase() === c.toLowerCase())) aliases.push(c);
  };
  add(r.workflowName);
  add(r.name);
  add(r.workflow);
  if (r.path) {
    const posixPath = String(r.path).replaceAll('\\', '/');
    add(path.posix.basename(posixPath));
    add(posixPath);
  }
  return aliases;
}

function extractRuns(raw, platform, wfFlt) {
  const list = runList(raw, platform) ?? fail('Invalid trace: expected runs[], workflow_runs[], or pipelines[]');
  const rn = wfFlt ? String(wfFlt).trim().toLowerCase() : '';
  const bn = rn.replace(/^\.github\/workflows\//, '');
  const hasDir = rn.includes('/');
  const merged = new Map();
  const done = (x) => x.completed_at != null || x.finished_at != null;
  let anon = 0;

  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    if (wfFlt) {
      const p = r.path ? String(r.path).replaceAll('\\', '/') : '';
      const wf = r.workflow ? String(r.workflow).replaceAll('\\', '/') : '';
      const cs = [wf, wf ? path.posix.basename(wf) : '', r.workflowName, r.name, p, p ? path.posix.basename(p) : '']
        .filter(Boolean);
      const hit = cs.some((c) => { const l = String(c).trim().toLowerCase(); return l === rn || l === bn; })
        && !(hasDir && p && p.trim().toLowerCase() !== rn);
      if (!hit) continue;
    }
    const key = san(r.id ?? r.databaseId ?? `anon-${anon += 1}`, 80) || `anon-${anon += 1}`;
    const att = Math.max(1, Number(r.run_attempt ?? r.runAttempt ?? r.attempt ?? 1) || 1);
    const rawStatus = san(r.status ?? '', 32).toLowerCase();
    const concl = normC(r.conclusion ?? r.status);
    const hasJobs = Array.isArray(r.jobs);
    const unfetched = r._unfetched === true || !hasJobs;
    const jobs = hasJobs && !unfetched
      ? r.jobs.filter((j) => j && typeof j === 'object').map((j) => ({
          ...j,
          _attempt: Math.max(1, Number(j.run_attempt ?? j.runAttempt ?? j.attempt ?? att) || att),
        }))
      : [];
    const wfAliases = collectWorkflowAliases(r);
    const ex = merged.get(key);
    if (ex) {
      if (!unfetched) { ex.jobs.push(...jobs); ex.unfetched = false; }
      for (const al of wfAliases) {
        if (!ex.wfAliases.some((x) => x.toLowerCase() === al.toLowerCase())) ex.wfAliases.push(al);
      }
      if (att >= ex.runAttempt) { ex.runAttempt = att; ex.conclusion = concl; ex.rawStatus = rawStatus; }
    } else {
      merged.set(key, {
        id: key,
        workflow: san(r.workflow ?? r.workflowName ?? r.name ?? r.path ?? 'workflow', 80),
        wfAliases,
        branch: san(r.branch ?? r.head_branch ?? r.headBranch ?? r.ref ?? '', 80),
        event: san(r.event ?? r.source ?? 'other', 40) || 'other',
        runAttempt: att,
        rawStatus,
        conclusion: concl,
        jobs,
        unfetched,
      });
    }
  }

  return [...merged.values()].map((r) => {
    const seen = new Map();
    const out = [];
    for (const j of r.jobs) {
      if (j.id == null || String(j.id) === '') { out.push(j); continue; }
      const k = `${j.id}\0${j._attempt}`;
      const pi = seen.get(k);
      if (pi === undefined) { seen.set(k, out.length); out.push(j); }
      else if (!done(out[pi]) && done(j)) out[pi] = j;
    }
    if (platform === 'gitlab') {
      const grp = new Map();
      for (const j of out) {
        if (j.run_attempt != null || j.runAttempt != null || j.attempt != null) continue;
        const nm = san(j.name ?? '', 0).toLowerCase();
        if (nm) pushM(grp, nm, j);
      }
      const byTime = (a, b) => (parseMs(a.created_at) ?? 0) - (parseMs(b.created_at) ?? 0)
        || (Number(a.id) || 0) - (Number(b.id) || 0);
      for (const ls of grp.values()) {
        if (ls.length > 1 && ls.some((j) => j.retried === true)) {
          const old = ls.filter((j) => j.retried === true).sort(byTime);
          const cur = ls.filter((j) => j.retried !== true);
          old.forEach((j, i) => { j._attempt = i + 1; });
          cur.forEach((j) => { j._attempt = old.length + 1; });
        }
      }
    }
    return { ...r, jobs: out };
  });
}

function paginate(fetchPage, getItems) {
  const items = [];
  let total = null;
  let hit = false;
  let pages = 0;
  for (let p = 1; ; p += 1) {
    const res = fetchPage(p);
    if (res === null) { hit = true; break; }
    pages += 1;
    const batch = getItems(res);
    items.push(...batch);
    if (typeof res?.total_count === 'number') total = res.total_count;
    if (batch.length < 100 || (total !== null && items.length >= total)) break;
  }
  return { items, total, hit, pages };
}

const softCall = (fn, onErr) => {
  try { return fn(); }
  catch (e) { if (onErr) onErr(e); return null; }
};

function fillJobPages(items, idKey, fetchPage, getArr, maxReq, warnings, label, onAfter) {
  let stopped = false;
  for (const item of items) {
    if (stopped) { item._unfetched = true; continue; }
    const id = String(item?.[idKey] ?? '');
    if (!/^\d+$/.test(id)) { warnings.push(`Skipped non-numeric ${idKey}.`); item._unfetched = true; continue; }
    let failed = false;
    const pg = paginate(
      (p) => softCall(() => fetchPage(item, id, p), (e) => {
        failed = true;
        warnings.push(`Failed fetching ${label} ${id} jobs (page ${p}): ${errLine(e)}`);
      }),
      getArr,
    );
    if (pg.pages === 0 && (failed || pg.hit)) {
      item._unfetched = true;
      if (!failed) { stopped = true; warnings.push(`Stopped ${label} jobs at --max-requests=${maxReq}.`); }
      continue;
    }
    item.jobs = pg.items;
    if (pg.total !== null && pg.total > pg.items.length) {
      warnings.push(`${label} ${id} jobs truncated (${pg.items.length}/${pg.total}).`);
    } else if (pg.hit && !failed) {
      warnings.push(`${label} ${id} jobs truncated at --max-requests=${maxReq} (${pg.items.length} fetched).`);
    }
    if (onAfter) onAfter(id);
    if (pg.hit && !failed) { stopped = true; warnings.push(`Stopped ${label} jobs at --max-requests=${maxReq}.`); }
  }
}

export function fetchLiveGha({ repo, workflow, limit, maxRequests }) {
  if (!okRepo(repo)) {
    const glNote = okGl(repo) ? ' (for GitLab subgroups, pass --platform gitlab)' : '';
    fail(`Invalid --repo (expected owner/repo): ${repo}${glNote}`);
  }
  if (workflow !== undefined && !okWf(workflow)) fail(`Invalid --workflow: ${workflow}`);
  let used = 0;
  let timing = null;
  let repoVis = 'unknown';
  let tDone = false;
  const warnings = [];
  const base = `repos/${repo}/actions`;
  const ghTxt = (a) => (used >= maxRequests ? null : (used += 1, execFileSync('gh', a, EXEC_OPTS)));
  const ghApi = (ep) => { const s = ghTxt(['api', ep]); return s === null ? null : JSON.parse(s); };
  const soft = (fn, w) => softCall(fn, w ? () => warnings.push(w) : null);

  const args = [
    'run', 'list', `--repo=${repo}`, `--limit=${limit}`, '--status=completed',
    '--json', 'databaseId,conclusion,event,headBranch,createdAt,startedAt,updatedAt,attempt,workflowName',
  ];
  if (workflow !== undefined) args.push(`--workflow=${workflow.replace(/^\.github\/workflows\//, '')}`);
  let runs;
  try { runs = JSON.parse(ghTxt(args) ?? '[]'); } catch (e) { fail(`Live gh failed: ${errLine(e)}`); }

  const vis = String(soft(() => ghTxt(['api', `repos/${repo}`, '--jq', '.visibility'])) ?? '').trim().toLowerCase();
  if (VIS.has(vis)) repoVis = vis;

  fillJobPages(
    runs,
    'databaseId',
    (run, id, p) => {
      const flt = Math.max(1, Number(run.attempt ?? run.runAttempt ?? 1) || 1) > 1 ? '&filter=all' : '';
      return ghApi(`${base}/runs/${id}/jobs?per_page=100&page=${p}${flt}`);
    },
    (r) => (Array.isArray(r?.jobs) ? r.jobs : []),
    maxRequests,
    warnings,
    'Run',
    (id) => {
      if (!tDone && used + 2 < maxRequests) {
        tDone = true;
        timing = soft(() => ghApi(`${base}/runs/${id}/timing`));
      }
    },
  );

  const gated = (tag, fn, w, fb) => (used >= maxRequests
    ? (warnings.push(`Skipped ${tag} at --max-requests=${maxRequests}.`), fb)
    : (soft(fn, w) ?? fb));
  const cacheUsage = gated('cache/usage', () => ghApi(`${base}/cache/usage`), 'Unable to query cache/usage.', {});
  const cPg = gated(
    'caches',
    () => paginate(
      (p) => ghApi(`${base}/caches?per_page=100&page=${p}`),
      (r) => (Array.isArray(r?.actions_caches) ? r.actions_caches : []),
    ),
    'Unable to query caches.',
    null,
  );
  const caches = cPg?.items ?? [];
  if (cPg?.total != null && cPg.total > caches.length) {
    warnings.push(`Cache list truncated (${caches.length}/${cPg.total}).`);
  }
  return {
    payload: { platform: 'gha', repo_visibility: repoVis, timing, runs, cache_usage: cacheUsage, caches },
    warnings,
    requests_used: used,
  };
}

export function fetchLiveGitLab({ repo, limit, maxRequests }) {
  if (!okGl(repo)) fail(`Invalid GitLab --repo (expected group/project): ${repo}`);
  let used = 0;
  let pipelines;
  const warnings = [];
  const base = `projects/${encodeURIComponent(repo)}/pipelines`;
  const glab = (ep) => (used >= maxRequests ? null : (used += 1, JSON.parse(execFileSync('glab', ['api', ep], EXEC_OPTS))));
  try {
    const r = glab(`${base}?per_page=${Math.min(limit, 50)}&scope=finished`);
    pipelines = Array.isArray(r) ? r : [];
  } catch (e) {
    const msg = errLine(e);
    const note = /\b404\b/.test(msg) ? ' (verify subgroup path encoding %2F — pass raw group/subgroup/project)' : '';
    fail(`Live glab failed (auth glab or pipe via --input -)${note}: ${msg}`);
  }
  fillJobPages(
    pipelines,
    'id',
    (_, pid, p) => glab(`${base}/${pid}/jobs?per_page=100&page=${p}&include_retried=true`),
    (r) => (Array.isArray(r) ? r : []),
    maxRequests,
    warnings,
    'GitLab',
  );
  return { payload: { platform: 'gitlab', billing_model: 'per-second', pipelines }, warnings, requests_used: used };
}

function analyzeCache(raw, limGb) {
  if (limGb !== undefined && (typeof limGb !== 'number' || !Number.isFinite(limGb) || limGb <= 0)) {
    fail(`Invalid --cache-limit-gb: ${limGb}`);
  }
  const u = raw?.cache_usage ?? {};
  const rawAct = Number(u.active_caches_size_in_bytes ?? u.active_bytes ?? raw?.active_caches_size_in_bytes ?? 0);
  const act = Number.isFinite(rawAct) && rawAct > 0 ? rawAct : 0;
  const rawLim = limGb !== undefined ? Math.round(limGb * GIB) : Number(u.limit_bytes ?? 10 * GIB);
  const lim = limGb !== undefined
    ? (Number.isFinite(rawLim) ? Math.max(1, rawLim) : Number.MAX_SAFE_INTEGER)
    : (Number.isFinite(rawLim) && rawLim > 0 ? Math.max(1, Math.round(rawLim)) : 10 * GIB);
  const rawUtil = (act / lim) * 100;
  const util = rawUtil > 1e15 ? 1e15 : round2(rawUtil);
  const list = Array.isArray(raw?.caches) ? raw.caches : (Array.isArray(raw?.actions_caches) ? raw.actions_caches : []);
  let shaChurn = 0;
  const byPfx = new Map();
  for (const c of list) {
    const k = String(c?.key ?? c ?? '');
    if (SHA1_RE.test(k)) shaChurn += 1;
    if (SHA256_END.test(k)) continue;
    const m = k.match(VOL_RE);
    if (!m) continue;
    const pfx = san(m[1], 60);
    const set = byPfx.get(pfx) ?? new Set();
    set.add(m[2].toLowerCase());
    byPfx.set(pfx, set);
  }
  const pfxs = [...byPfx.entries()]
    .filter(([, s]) => s.size >= 5)
    .map(([prefix, s]) => ({ prefix, distinct_keys: s.size }))
    .sort((a, b) => b.distinct_keys - a.distinct_keys)
    .slice(0, 10);
  const vol = sum(pfxs.map((p) => p.distinct_keys));
  return {
    active_bytes: act,
    limit_bytes: lim,
    utilization_pct: util,
    quota_warning: util >= 90,
    sha_key_churn_count: shaChurn,
    sha_key_churn_warning: shaChurn >= 3,
    volatile_key_churn_count: vol,
    volatile_key_churn_warning: vol >= 5,
    volatile_churn_prefixes: pfxs,
  };
}

function parseReqChecks(raw, { strict = false } = {}) {
  if (raw == null) return null;
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(raw) ? raw : [raw]) {
    for (const tok of String(entry).split(',')) {
      const full = san(tok, 0);
      const low = full.toLowerCase();
      if (low && !seen.has(low)) {
        seen.add(low);
        out.push({ low, label: san(full, 80), matched: false });
      }
    }
  }
  return out.length ? out : (strict ? fail('Invalid --required-checks: expected at least one check name.') : null);
}

function matchWildcard(name, pat) {
  if (!pat.includes('*')) return name === pat;
  const parts = pat.split('*');
  const tail = parts[parts.length - 1];
  const end = name.length - tail.length;
  if (!name.startsWith(parts[0]) || !name.endsWith(tail) || parts[0].length > end) return false;
  let pos = parts[0].length;
  for (let i = 1; i < parts.length - 1; i += 1) {
    const idx = name.indexOf(parts[i], pos);
    if (idx === -1 || idx + parts[i].length > end) return false;
    pos = idx + parts[i].length;
  }
  return true;
}

// Matches both bare jobName ("unit (24)") and GitHub ruleset workflow-prefixed
// checks ("PR CI / unit (24)") when pattern contains " / ".
export function matchCheck(jobName, pattern, workflowName = '') {
  const jn = san(jobName ?? '', 0).toLowerCase();
  const pat = san(pattern ?? '', 0).toLowerCase();
  if (!jn || !pat) return false;
  if (matchWildcard(jn, pat)) return true;
  if (!pat.includes(' / ')) return false;
  const wfList = Array.isArray(workflowName) ? workflowName : [workflowName];
  for (const wf of wfList) {
    const wn = san(wf ?? '', 0).toLowerCase();
    if (wn && matchWildcard(`${wn} / ${jn}`, pat)) return true;
  }
  return false;
}

function extractRunnerLabel(job, platform) {
  const rawList = Array.isArray(job.labels)
    ? job.labels
    : Array.isArray(job.runner_labels)
      ? job.runner_labels
      : Array.isArray(job.tag_list)
        ? job.tag_list
        : Array.isArray(job.runs_on)
          ? job.runs_on
          : typeof job.runs_on === 'string'
            ? [job.runs_on]
            : [];
  const cleaned = rawList.map((l) => san(l, 60)).filter(Boolean);
  if (cleaned.length === 1) return cleaned[0];
  if (cleaned.length > 1) return san(cleaned.join(','), 80);
  return platform === 'gitlab' ? 'gitlab-runner' : 'unknown';
}

function measureJob(job, bm, platform, glRate, glCustom, cRates, warnSet) {
  const jFull = san(job.name ?? 'job', 0);
  const jName = san(jFull, 80);
  const jSt = san(job.status ?? '', 32).toLowerCase();
  const concl = normC(job.conclusion ?? job.status);
  const cMs = parseMs(job.created_at);
  const sMs = parseMs(job.started_at);
  const eMs = parseMs(job.completed_at ?? job.finished_at);
  const finQ = isNum0(job.queued_duration);
  const numQ = typeof job.queued_duration === 'number' && Number.isFinite(job.queued_duration);
  const finD = typeof job.duration === 'number' && Number.isFinite(job.duration);
  const active = concl !== 'skipped';
  const hasQ = active && (finQ || (cMs !== null && sMs !== null) || numQ);
  const qSec = !hasQ
    ? 0
    : (finQ ? job.queued_duration : Math.max(0, cMs !== null && sMs !== null ? (sMs - cMs) / 1000 : job.queued_duration));
  const hasTs = active && sMs !== null && eMs !== null;
  const hasDur = hasTs || (active && finD);
  const execSec = !hasDur ? 0 : Math.max(0, hasTs ? (eMs - sMs) / 1000 : job.duration);
  const cf = isNum0(job.cost_factor) ? job.cost_factor : 1;
  const billed = bm === 'whole-minute-ceil'
    ? billWholeMinutes(execSec)
    : (execSec / 60) * (bm === 'per-second' ? cf : 1);
  const pricingLabels = job.labels ?? job.runner_labels ?? (Array.isArray(job.runs_on) ? job.runs_on : (job.runs_on ? [job.runs_on] : []));
  const rm = isNum0(job.rate_usd_per_min)
    ? rObj(job.rate_usd_per_min, true)
    : (platform === 'gitlab' ? rObj(glRate, glCustom) : resolveGhaRateMeta(pricingLabels, cRates, warnSet));
  const rateUsd = bm === 'flat-concurrency' ? 0 : rm.rate;
  return {
    jFull,
    jName,
    jSt,
    concl,
    cMs,
    sMs,
    eMs,
    finQ,
    stage: san(job.stage ?? 'default', 40) || 'default',
    execSec,
    qSec,
    hasQ,
    hasTs,
    hasDur,
    billed,
    rateUsd,
    rateCustom: rm.custom,
    runnerLabel: extractRunnerLabel(job, platform),
    waste: bm === 'whole-minute-ceil' ? Math.max(0, billed * 60 - execSec) : 0,
    usd: bm === 'flat-concurrency' ? 0 : billed * rm.rate,
  };
}

function computeSpans(effByAtt, allExecByAtt = null) {
  let crit = 0;
  let queue = 0;
  let rawQ = 0;
  let startQ = 0;
  for (const [att, jobs] of effByAtt.entries()) {
    const eIv = [];
    const qIv = [];
    const sMax = new Map();
    let fbQ = 0;
    let minC = Infinity;
    let minS = Infinity;
    for (const m of jobs) {
      if (m.concl === 'skipped') continue;
      if (m.hasTs && m.eMs > m.sMs) eIv.push([m.sMs, m.eMs]);
      else if (!m.hasTs && m.execSec > 0) sMax.set(m.stage, Math.max(sMax.get(m.stage) ?? 0, m.execSec));
      if (m.finQ && m.sMs !== null) {
        const qs = m.sMs - m.qSec * 1000;
        if (m.qSec > 0) qIv.push([qs, m.sMs]);
        minC = Math.min(minC, qs);
        minS = Math.min(minS, m.sMs);
      } else if (!m.finQ && m.cMs !== null && m.sMs !== null) {
        if (m.sMs > m.cMs) qIv.push([m.cMs, m.sMs]);
        minC = Math.min(minC, m.cMs);
        minS = Math.min(minS, m.sMs);
      } else if (m.hasQ) {
        fbQ = Math.max(fbQ, m.qSec);
      }
    }
    const extra = allExecByAtt?.get(att) ?? [];
    const mask = extra.length ? [...eIv, ...extra] : eIv;
    for (const [s] of extra) minS = Math.min(minS, s);
    crit += eIv.length ? ivUnion(eIv) : sum([...sMax.values()]);
    rawQ += qIv.length ? ivUnion(qIv) : fbQ;
    queue += qIv.length ? subIvSec(qIv, mask) : fbQ;
    startQ += Number.isFinite(minC) && Number.isFinite(minS) ? Math.max(0, (minS - minC) / 1000) : fbQ;
  }
  return { crit, queue, rawQ, startQ };
}

function buildJobTelemetryEntry(j) {
  const stats = summarize(j.vals);
  return {
    job: j.job,
    ...stats,
    runner_label: j.runnerLabel,
    rate_usd_per_min: j.rateVals.length ? roundTo(median(j.rateVals), 6) : j.lastRate,
    billed_min_p50: j.billedVals.length ? round2(median(j.billedVals)) : 0,
    exec_sec_p50: stats.p50 ?? 0,
    setup_ratio_pct: j.setupRatios.length ? round2(median(j.setupRatios)) : 0,
    retry_count: j.retryCount,
  };
}

export function profileTrace(raw, opts = {}) {
  const platform = detectPlatform(raw, opts.platform ?? 'auto');
  const cRates = normalizeRates(opts.rates);
  const warnSet = new Set(opts.warnings ?? []);
  const reqChecks = parseReqChecks(opts.requiredChecks);
  const provenance = opts.provenance ?? (opts.isLive ? 'Measured-CI-Live' : 'Replayed-Trace-Fixture');
  if (!PROV.has(provenance)) fail(`Invalid --provenance: ${provenance}`);

  const glDef = platform === 'gitlab' || String(raw?.platform ?? '').startsWith('gitlab');
  const rawBm = raw?.billing_model;
  if (rawBm !== undefined && (typeof rawBm !== 'string' || !BILLING.has(rawBm))) {
    fail(`Invalid billing_model: ${san(rawBm, 40)}`);
  }
  const bm = rawBm ?? (glDef ? 'per-second' : 'whole-minute-ceil');
  const rl = runList(raw, platform) ?? [];
  const rv = String(
    opts.repoVisibility ?? raw?.repo_visibility ?? raw?.visibility
    ?? (raw?.private === false ? 'public' : raw?.private === true ? 'private' : 'unknown'),
  ).toLowerCase();
  const repoVis = VIS.has(rv) ? rv : 'unknown';
  const timings = [
    isObj(raw?.timing) ? raw.timing : isObj(raw?.billable) ? raw : null,
    ...rl.map((r) => (isObj(r?.timing) ? r.timing : null)),
  ].filter(Boolean);

  const hasGlKey = Object.hasOwn(cRates, 'gitlab_per_min');
  const hasDefKey = Object.hasOwn(cRates, 'default_rate');
  const glRate = hasGlKey ? cRates.gitlab_per_min : (hasDefKey ? cRates.default_rate : 0.01);
  const glCustom = hasGlKey || hasDefKey;

  const extracted = extractRuns(raw, platform, opts.isLive ? undefined : opts.workflow).slice(0, opts.limit ?? 50);
  const runs = extracted.filter((r) => !r.unfetched);
  const unfetchedRuns = extracted.length - runs.length;
  if (unfetchedRuns) {
    warnSet.add(`Excluded ${unfetchedRuns} unfetched run(s) (missing jobs / --max-requests cap) from timing and cost stats.`);
  }

  const jobD = new Map();
  const stepD = new Map();
  const bMap = new Map();
  const summary = [];
  const passC = [];
  const allC = [];
  const allQ = [];
  const allSQ = [];
  const passBlk = [];
  const allBlk = [];
  const mq = { total: 0, cancelled: 0, failed: 0, dBill: 0, dUsd: 0 };

  let tExec = 0, tBill = 0, tWaste = 0, tAllB = 0, tUsd = 0, tQW = 0, cQW = 0, tRQ = 0, tQS = 0, tSQ = 0;
  let retried = 0, wasted = 0, passing = 0, inProg = 0, customHits = 0, defaultHits = 0;
  let nbExec = 0, nbBill = 0, nbUsd = 0;

  const getOrInitJobEntry = (m) => {
    let je = jobD.get(m.jFull);
    if (!je) {
      je = {
        job: m.jName,
        vals: [],
        billedVals: [],
        rateVals: [],
        setupRatios: [],
        runnerLabel: m.runnerLabel,
        lastRate: m.rateUsd,
        retryCount: 0,
        seenActive: false,
      };
      jobD.set(m.jFull, je);
    }
    if (m.runnerLabel !== 'unknown') je.runnerLabel = m.runnerLabel;
    je.lastRate = m.rateUsd;
    return je;
  };

  for (const run of runs) {
    const maxA = run.jobs.reduce((mx, j) => Math.max(mx, j._attempt), 0);
    const effAtt = maxA || run.runAttempt;
    if (maxA && run.runAttempt > maxA) warnSet.add(`Run ${run.id} attempt ${run.runAttempt} > max job ${maxA}.`);
    const glRet = platform === 'gitlab' && run.jobs.some((j) => j.retried === true);
    if (run.runAttempt > 1 || maxA > 1 || glRet || new Set(run.jobs.map((j) => j._attempt)).size > 1) retried += 1;

    const latest = new Map();
    const attCount = new Map();
    const eff = new Map();
    const allExec = new Map();
    const blkEff = new Map();
    const keyed = run.jobs.map((job, i) => {
      const nm = san(job.name ?? `job-${i}`, 0).toLowerCase() || `job-${i}`;
      if (job._attempt > (latest.get(nm) ?? 0)) latest.set(nm, job._attempt);
      attCount.set(nm, (attCount.get(nm) ?? 0) + 1);
      return { job, nm };
    });

    const wfCandidates = run.wfAliases?.length ? run.wfAliases : [run.workflow];
    let rEx = 0, rBl = 0, rWs = 0, rQS = 0, rAllB = 0, rUsd = 0, nSkip = 0, done = 0, act = false, hasQ = false;

    for (const { job, nm } of keyed) {
      const m = measureJob(job, bm, platform, glRate, glCustom, cRates, warnSet);
      tAllB += m.billed;
      tUsd += m.usd;
      rAllB += m.billed;
      rUsd += m.usd;
      if (m.concl !== 'skipped' && m.billed > 0) {
        if (m.rateCustom) customHits += 1;
        else defaultHits += 1;
      }
      if (job._attempt < latest.get(nm)) {
        if (m.concl !== 'skipped' && m.hasTs && m.eMs > m.sMs) pushM(allExec, job._attempt, [m.sMs, m.eMs]);
        wasted += m.billed;
        const je = getOrInitJobEntry(m);
        je.retryCount += 1;
        continue;
      }
      pushM(eff, job._attempt, m);
      if (reqChecks) {
        let hit = false;
        for (const p of reqChecks) {
          if (matchCheck(m.jFull, p.low, wfCandidates)) {
            p.matched = true;
            hit = true;
          }
        }
        if (hit) pushM(blkEff, job._attempt, m);
        else { nbExec += m.execSec; nbBill += m.billed; nbUsd += m.usd; }
      }
      rEx += m.execSec;
      rBl += m.billed;
      rWs += m.waste;
      if (m.concl !== 'skipped') {
        nSkip += 1;
        done += m.hasDur ? 1 : 0;
        act ||= ACTIVE_S.has(m.jSt) && !m.hasDur;
      }
      if (m.hasQ) { rQS += m.qSec; hasQ = true; }

      let je = null;
      if (m.concl !== 'skipped' || m.execSec > 0 || ((attCount.get(nm) ?? 0) === 1 && job._attempt > 1)) {
        je = getOrInitJobEntry(m);
        if (m.concl !== 'skipped') je.seenActive = true;
        if ((attCount.get(nm) ?? 0) === 1 && job._attempt > 1) je.retryCount += job._attempt - 1;
      }
      if (m.execSec > 0) {
        je = je ?? getOrInitJobEntry(m);
        je.vals.push(m.execSec);
        je.billedVals.push(m.billed);
        je.rateVals.push(m.rateUsd);
      } else if (je && m.concl !== 'skipped') {
        je.rateVals.push(m.rateUsd);
      }

      let stepTotalSec = 0;
      let setupStepSec = 0;
      let hasMeasuredStep = false;
      for (const st of job.steps ?? []) {
        if (!st || typeof st !== 'object') continue;
        const ss = parseMs(st.started_at);
        const se = parseMs(st.completed_at ?? st.finished_at);
        const sd = typeof st.duration_sec === 'number' && Number.isFinite(st.duration_sec)
          ? Math.max(0, st.duration_sec)
          : (ss !== null && se !== null ? Math.max(0, (se - ss) / 1000) : null);
        if (sd === null) continue;
        const sFull = san(st.name ?? 'step', 0);
        const sk = `${m.jFull}\0${sFull}`;
        const ent = stepD.get(sk) ?? { job: m.jName, step: san(sFull, 80), vals: [] };
        ent.vals.push(sd);
        stepD.set(sk, ent);
        hasMeasuredStep = true;
        stepTotalSec += sd;
        if (SETUP_STEP_RE.test(sFull)) setupStepSec += sd;
      }
      if (je && hasMeasuredStep && m.execSec > 0) {
        const denom = Math.max(m.execSec, stepTotalSec);
        je.setupRatios.push(Math.min(100, (setupStepSec / denom) * 100));
      }
    }

    const open = !FINAL_C.has(run.conclusion);
    const ip = act || (open && (ACTIVE_S.has(run.rawStatus) || (nSkip > 0 && done === 0)));
    const sp = computeSpans(eff, allExec);
    const bCrit = reqChecks ? computeSpans(blkEff).crit : 0;
    tExec += rEx;
    tBill += rBl;
    tWaste += rWs;
    tQW += sp.queue;
    tRQ += sp.rawQ;
    tQS += rQS;
    tSQ += sp.startQ;

    if (ip) {
      inProg += 1;
      if (hasQ) { allQ.push(sp.queue); allSQ.push(sp.startQ); }
    } else {
      cQW += sp.queue;
      allC.push(sp.crit);
      allQ.push(sp.queue);
      allSQ.push(sp.startQ);
      if (reqChecks) allBlk.push(bCrit);
    }

    if (run.event.toLowerCase() === 'merge_group') {
      mq.total += 1;
      if (!ip && (run.conclusion === 'cancelled' || run.conclusion === 'failure')) {
        mq[run.conclusion === 'cancelled' ? 'cancelled' : 'failed'] += 1;
        mq.dBill += rAllB;
        mq.dUsd += rUsd;
      }
    }

    const b = bMap.get(run.event) ?? { total: 0, passing: 0, failing: 0, cancelled: 0, other: 0, pV: [], fV: [] };
    bMap.set(run.event, b);
    b.total += 1;
    if (!ip && run.conclusion === 'success') {
      passing += 1;
      passC.push(sp.crit);
      if (reqChecks) passBlk.push(bCrit);
      b.passing += 1;
      b.pV.push(sp.crit);
    } else if (!ip && run.conclusion === 'failure') {
      b.failing += 1;
      b.fV.push(sp.crit);
    } else {
      b[run.conclusion === 'cancelled' ? 'cancelled' : 'other'] += 1;
    }

    summary.push({
      id: run.id,
      workflow: run.workflow,
      branch: run.branch,
      event: run.event,
      attempt: effAtt,
      conclusion: run.conclusion,
      in_progress: ip,
      critical_path_sec: round2(sp.crit),
      queue_sec: round2(sp.queue),
      queue_sum_sec: round2(rQS),
      run_start_queue_sec: round2(sp.startQ),
      exec_sum_sec: round2(rEx),
      billed_min: round2(rBl),
    });
  }

  const isPubGha = platform === 'gha' && (repoVis === 'public' || (timings.length > 0 && timings.every(zeroT)));
  const pubWarn = 'GitHub standard public-repo minutes are $0.00 (/timing total_ms=0 or public repo); USD figures model equivalent private-runner list rates.';
  let rateBasis = 'private-list-equivalent';
  if (customHits > 0 && defaultHits === 0) rateBasis = 'custom';
  else if (customHits > 0 && defaultHits > 0) { rateBasis = 'mixed'; if (isPubGha) warnSet.add(pubWarn); }
  else if (platform === 'gitlab') rateBasis = 'default-estimate';
  else if (isPubGha) warnSet.add(pubWarn);
  else if (platform === 'gha' && (timings.some((t) => !zeroT(t)) || repoVis === 'private' || repoVis === 'internal')) {
    rateBasis = 'actual-billed';
  }

  if (Object.keys(cRates).length > 0 && customHits === 0 && defaultHits > 0) {
    warnSet.add('Custom --rates matched 0 priced jobs; using default runner rates.');
  }
  if (reqChecks) {
    const miss = reqChecks.filter((p) => !p.matched).map((p) => p.label);
    if (miss.length) warnSet.add(`Required check(s) matched 0 jobs: ${miss.join(', ')}.`);
  }
  if (inProg) warnSet.add(`Excluded ${inProg} in-progress/incomplete run(s) from duration medians.`);

  const nRuns = runs.length;
  const wallSum = sum(allC);
  const sq = allC.length ? cQW : tQW;
  const qShare = sq + wallSum > 0 ? round2((sq / (sq + wallSum)) * 100) : 0;
  const rRate = nRuns ? roundTo(retried / nRuns, 4) : 0;
  const cq = analyzeCache(raw, opts.cacheLimitGb);
  const wExec = tExec > 0 ? round2((tWaste / tExec) * 100) : 0;
  const wBill = tBill > 0 ? round2((tWaste / (tBill * 60)) * 100) : 0;
  const hiR = rRate >= 0.1 || (wasted > 0 && wasted / Math.max(0.01, tAllB) >= 0.15);
  const badC = cq.quota_warning || cq.sha_key_churn_warning || cq.volatile_key_churn_warning;
  const bn = nRuns && (tExec > 0 || tQW > 0 || wasted > 0)
    ? (qShare > 20 ? 'queue' : hiR ? 'retry' : badC ? 'cache' : tExec > 0 ? 'exec' : 'balanced')
    : 'none';

  const buckets = Object.create(null);
  for (const [ev, b] of bMap) {
    defP(buckets, ev, {
      total: b.total,
      passing: b.passing,
      failing: b.failing,
      cancelled: b.cancelled,
      other: b.other,
      passing_critical_path_sec: summarize(b.pV),
      failing_critical_path_sec: summarize(b.fV),
    });
  }

  const scope = passC.length ? 'passing' : 'all';
  const byP50 = (a, b) => (b.p50 ?? 0) - (a.p50 ?? 0) || a.job.localeCompare(b.job);
  const retryFlake = {
    retried_runs: retried,
    retry_rate: rRate,
    retry_rate_pct: round2(rRate * 100),
    wasted_retry_min: round2(wasted),
  };

  const allJobEntries = [...jobD.values()];
  const slowJobs = allJobEntries
    .filter((j) => j.vals.length > 0)
    .map(buildJobTelemetryEntry)
    .sort(byP50)
    .slice(0, 10);
  const jobTelemetry = allJobEntries
    .filter((j) => j.vals.length > 0 || j.retryCount > 0 || j.seenActive)
    .map(buildJobTelemetryEntry)
    .sort(byP50);

  const out = {
    schema_version: 1,
    platform,
    provenance,
    synthetic_hint: Boolean(raw?.synthetic ?? raw?.is_synthetic ?? false),
    repo_visibility: repoVis,
    rate_basis: rateBasis,
    untrusted_fields: ['id', 'workflow', 'branch', 'event', 'conclusion', 'job', 'step', 'prefix', 'runner_label'],
    billing_model: bm,
    total_runs: nRuns,
    passing_runs: passing,
    in_progress_runs: inProg,
    unfetched_runs: unfetchedRuns,
    low_sample_warning: nRuns < 10,
    buckets,
    critical_path_scope: scope,
    critical_path_sec: summarize(scope === 'passing' ? passC : allC),
    queue_sec: { ...summarize(allQ), total_sec: round2(tQW), raw_union_sec: round2(tRQ), share_pct: qShare },
    queue_sum_sec: round2(tQS),
    run_start_queue_sec: { ...summarize(allSQ), total_sec: round2(tSQ) },
    queue_share_pct: qShare,
    exec_sum_sec: round2(tExec),
    rounding_waste_sec: round2(tWaste),
    rounding_waste_pct: wExec,
    waste_pct_of_exec: wExec,
    waste_pct_of_billed: wBill,
    billed_min: round2(tBill),
    total_billed_min_incl_retries: round2(tAllB),
    est_usd_total: roundTo(tUsd, 4),
    est_usd_per_successful_run: passing ? roundTo(tUsd / passing, 4) : null,
    retry_flake: retryFlake,
    slow_jobs: slowJobs,
    job_telemetry: jobTelemetry,
    slow_steps: [...stepD.values()]
      .map((s) => ({ job: s.job, step: s.step, ...summarize(s.vals) }))
      .sort((a, b) => (b.p50 ?? 0) - (a.p50 ?? 0))
      .slice(0, 10),
    cache_quota: cq,
    primary_bottleneck: bn,
    runs_summary: summary,
    warnings: [...warnSet],
  };

  if (reqChecks) {
    out.blocking_spine = {
      required_checks: reqChecks.filter((p) => p.matched).map((p) => p.label),
      blocking_critical_path_sec: summarize(scope === 'passing' ? passBlk : allBlk),
      non_blocking_exec_sum_sec: round2(nbExec),
      non_blocking_billed_min: round2(nbBill),
      non_blocking_est_usd: roundTo(nbUsd, 4),
    };
  }
  if (mq.total > 0) {
    out.merge_queue = {
      total_runs: mq.total,
      cancelled_runs: mq.cancelled,
      failed_runs: mq.failed,
      discarded_billed_min: round2(mq.dBill),
      discarded_est_usd: roundTo(mq.dUsd, 4),
    };
  }
  return out;
}

export function formatCompact(r) {
  const compactJob = (j) => ({
    job: j.job,
    runner_label: j.runner_label,
    rate_usd_per_min: j.rate_usd_per_min,
    n: j.n,
    p50: j.p50,
    p95: j.p95,
    exec_sec_p50: j.exec_sec_p50,
    billed_min_p50: j.billed_min_p50,
    setup_ratio_pct: j.setup_ratio_pct,
    retry_count: j.retry_count,
  });
  const payload = {
    schema_version: r.schema_version,
    platform: r.platform,
    provenance: r.provenance,
    repo_visibility: r.repo_visibility,
    rate_basis: r.rate_basis,
    billing_model: r.billing_model,
    total_runs: r.total_runs,
    passing_runs: r.passing_runs,
    in_progress_runs: r.in_progress_runs,
    low_sample_warning: r.low_sample_warning,
    primary_bottleneck: r.primary_bottleneck,
    critical_path_scope: r.critical_path_scope,
    critical_path_sec: {
      n: r.critical_path_sec.n,
      p50: r.critical_path_sec.p50,
      p95: r.critical_path_sec.p95,
      iqr: r.critical_path_sec.iqr,
    },
    queue_sec: {
      p50: r.queue_sec.p50,
      p95: r.queue_sec.p95,
      share_pct: r.queue_sec.share_pct,
    },
    exec_sum_sec: r.exec_sum_sec,
    billed_min: r.billed_min,
    total_billed_min_incl_retries: r.total_billed_min_incl_retries,
    rounding_waste_sec: r.rounding_waste_sec,
    waste_pct_of_billed: r.waste_pct_of_billed,
    est_usd_total: r.est_usd_total,
    est_usd_per_successful_run: r.est_usd_per_successful_run,
    retry_flake: r.retry_flake,
    cache_quota: r.cache_quota,
    ...(r.blocking_spine ? { blocking_spine: r.blocking_spine } : {}),
    ...(r.merge_queue ? { merge_queue: r.merge_queue } : {}),
    slow_jobs: (r.slow_jobs ?? []).map(compactJob),
    job_telemetry: (r.job_telemetry ?? []).map(compactJob),
    slow_steps: (r.slow_steps ?? []).map((s) => ({
      job: s.job,
      step: s.step,
      n: s.n,
      p50: s.p50,
      p95: s.p95,
    })),
    warnings: r.warnings ?? [],
  };
  return `${JSON.stringify(payload)}\n`;
}

export function formatMd(r) {
  const tag = r.rate_basis === 'private-list-equivalent'
    ? ' (private-list eq.)'
    : r.rate_basis === 'custom'
      ? ' (custom)'
      : r.rate_basis === 'mixed'
        ? ' (mixed)'
        : r.rate_basis === 'default-estimate'
          ? ' (default est.)'
          : '';
  const usd = r.est_usd_per_successful_run !== null ? `$${r.est_usd_per_successful_run}${tag}` : 'n/a';
  const ip = r.in_progress_runs > 0 ? `, in_progress: **${r.in_progress_runs}**` : '';
  const uf = r.unfetched_runs > 0 ? `, unfetched: **${r.unfetched_runs}**` : '';
  const vis = r.repo_visibility && r.repo_visibility !== 'unknown' ? ` | Visibility: \`${esc(r.repo_visibility)}\`` : '';
  const incl = r.total_billed_min_incl_retries !== r.billed_min
    ? ` (${r.total_billed_min_incl_retries}m incl. retries)`
    : '';
  const cp = r.critical_path_sec;
  const rf = r.retry_flake;
  const cq = r.cache_quota;
  const volNote = cq.volatile_key_churn_count > 0 ? `, volatile: ${cq.volatile_key_churn_count}` : '';

  const lines = [
    `## CI Profile Summary (\`${esc(r.platform)}\` · \`${esc(r.provenance)}\`)`,
    `- Runs: **${r.total_runs}** (passing: **${r.passing_runs}**${ip}${uf}, low_sample: \`${r.low_sample_warning}\`)`
      + ` | Billing: \`${esc(r.billing_model)}\`${vis}`,
    `- Critical path (${esc(r.critical_path_scope ?? 'passing')}): p50 **${cp.p50 ?? 'n/a'}s**, `
      + `p95 **${cp.p95 ?? 'n/a'}s**, IQR **${cp.iqr ?? 'n/a'}s** | `
      + `Queue p50: **${r.queue_sec.p50 ?? 'n/a'}s** (${r.queue_share_pct}%)`,
    `- Exec: **${r.exec_sum_sec}s** | Billed: **${r.billed_min} min**${incl} | `
      + `Waste: **${r.rounding_waste_sec}s** (${r.waste_pct_of_billed}% billed / ${r.waste_pct_of_exec}% exec)`
      + ` | USD/success: **${usd}**`,
    `- Retries: **${rf.retried_runs}** (${rf.retry_rate_pct}%, wasted **${rf.wasted_retry_min} min**) | `
      + `Cache: **${cq.utilization_pct}%** (SHA keys: ${cq.sha_key_churn_count}${volNote}) | `
      + `Bottleneck: **\`${esc(r.primary_bottleneck)}\`**`,
  ];

  if (cq.volatile_churn_prefixes?.length) {
    const pfxs = cq.volatile_churn_prefixes
      .slice(0, 5)
      .map((p) => `\`${esc(p.prefix)}*\` (${p.distinct_keys})`)
      .join(', ');
    lines.push(`- Volatile churn prefixes: ${pfxs}`);
  }
  if (r.merge_queue) {
    const q = r.merge_queue;
    lines.push(
      `- Merge queue (\`merge_group\`): **${q.total_runs}** runs `
      + `(cancelled: **${q.cancelled_runs}**, failed: **${q.failed_runs}**, `
      + `discarded: **${q.discarded_billed_min} min** / **$${q.discarded_est_usd}**${tag})`,
    );
  }
  if (r.blocking_spine) {
    const bs = r.blocking_spine;
    const bcp = bs.blocking_critical_path_sec;
    const chk = bs.required_checks.length
      ? bs.required_checks.map((c) => `\`${esc(c)}\``).join(', ')
      : 'none matched';
    lines.push(
      '',
      '### Blocking Spine',
      `- Required checks: ${chk} | Blocking critical path: p50 **${bcp.p50 ?? 'n/a'}s**, p95 **${bcp.p95 ?? 'n/a'}s**`,
      `- Non-blocking pool: **${bs.non_blocking_exec_sum_sec}s** exec | **${bs.non_blocking_billed_min} min** billed | **$${bs.non_blocking_est_usd}**${tag}`,
    );
  }
  if (r.slow_jobs?.length) {
    lines.push(
      '',
      '### Top Slow Jobs',
      '| Job | Runner | $/min | n | p50 (s) | p95 (s) | Setup % | Retries |',
      '| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |',
      ...r.slow_jobs.slice(0, 5).map((j) => `| ${esc(j.job)} | \`${esc(j.runner_label ?? 'unknown')}\` `
        + `| $${j.rate_usd_per_min ?? 'n/a'} | ${j.n} | ${j.p50 ?? 'n/a'} | ${j.p95 ?? 'n/a'} `
        + `| ${j.setup_ratio_pct ?? 0}% | ${j.retry_count ?? 0} |`),
    );
  }
  if (r.slow_steps?.length) {
    lines.push(
      '',
      '### Top Slow Steps',
      '| Job | Step | n | p50 (s) | p95 (s) |',
      '| :--- | :--- | :---: | :---: | :---: |',
      ...r.slow_steps.slice(0, 5).map((s) =>
        `| ${esc(s.job)} | ${esc(s.step)} | ${s.n} | ${s.p50 ?? 'n/a'} | ${s.p95 ?? 'n/a'} |`),
    );
  }
  if (r.warnings?.length) {
    lines.push('', '### Warnings', ...r.warnings.map((w) => `- ${esc(w)}`));
  }
  return `${lines.join('\n')}\n`;
}

export function runProfileCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const fmtHint = getFormatHint(argv);
  try {
    const options = {
      help: { type: 'boolean', short: 'h', default: false },
      'required-checks': { type: 'string', multiple: true },
    };
    for (const k of words('platform input repo workflow limit max-requests cache-limit-gb rates provenance format')) {
      options[k] = { type: 'string' };
    }
    const { values: v } = parseArgs({ args: argv, strict: true, options });
    if (v.help) {
      stdout.write(`${PROFILE_USAGE}\n`);
      return 0;
    }
    const plat = v.platform ?? 'auto';
    const fmt = v.format ?? 'json';
    if (!PLATFORMS.has(plat)) fail(`Invalid --platform: ${plat}`);
    if (!FORMATS.has(fmt)) fail(`Invalid --format: ${fmt}`);
    if (v.workflow !== undefined && !okWf(v.workflow)) fail(`Invalid --workflow: ${v.workflow}`);
    if (v.provenance !== undefined && !PROV.has(v.provenance)) fail(`Invalid --provenance: ${v.provenance}`);

    const rawLim = Number(v.limit ?? '20');
    const maxReq = Number(v['max-requests'] ?? '60');
    if (!Number.isInteger(rawLim) || rawLim < 1) fail(`Invalid --limit: ${v.limit}`);
    if (!Number.isInteger(maxReq) || maxReq < 1) fail(`Invalid --max-requests: ${v['max-requests']}`);

    const cLim = v['cache-limit-gb'] !== undefined ? Number(v['cache-limit-gb']) : undefined;
    if (cLim !== undefined && (!Number.isFinite(cLim) || cLim <= 0)) fail(`Invalid --cache-limit-gb: ${cLim}`);

    const reqChecks = v['required-checks'] !== undefined
      ? (parseReqChecks(v['required-checks'], { strict: true }), v['required-checks'])
      : undefined;
    const limit = Math.min(50, rawLim);
    const warnings = rawLim > 50 ? [`Clamped --limit from ${rawLim} to max 50.`] : [];
    const rates = normalizeRates(v.rates ? JSON.parse(readBoundedText(v.rates, 1024 * 1024)) : undefined, { strict: true });

    let raw;
    let isLive = false;
    if (v.input !== undefined) {
      raw = JSON.parse(readBoundedText(v.input, 50 * 1024 * 1024));
    } else if (v.repo !== undefined) {
      const live = plat === 'gitlab'
        ? fetchLiveGitLab({ repo: v.repo, limit, maxRequests: maxReq })
        : fetchLiveGha({ repo: v.repo, workflow: v.workflow, limit, maxRequests: maxReq });
      raw = live.payload;
      warnings.push(...live.warnings);
      isLive = true;
    } else {
      fail('Missing input: pass --input <path|-> or --repo <owner/repo>.');
    }

    const res = profileTrace(raw, {
      platform: plat,
      workflow: isLive ? undefined : v.workflow,
      requiredChecks: reqChecks,
      limit,
      cacheLimitGb: cLim,
      rates,
      warnings,
      isLive,
      provenance: v.provenance,
    });
    const rendered = fmt === 'md'
      ? formatMd(res)
      : fmt === 'compact'
        ? formatCompact(res)
        : `${JSON.stringify(res, null, 2)}\n`;
    stdout.write(rendered);
    return 0;
  } catch (err) {
    if (io.stderr) {
      const msg = san(err.message, 500);
      const out = fmtHint === 'json' ? JSON.stringify({ schema_version: 1, error: msg }) : `Error: ${esc(msg)}`;
      io.stderr.write(`${out}\n`);
    } else {
      emitCliError(err.message, fmtHint);
    }
    return 1;
  }
}
