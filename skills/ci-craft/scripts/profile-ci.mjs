#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Read-only CI critical-path, queue delay, retry/flake, billing-tax & cache-quota profiler.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { getDefaultGhaRates, loadBaseline } from './lib/baseline.mjs';
import {
  emitCliError, escapeMd as esc, getFormatHint, intervalUnionSeconds as ivUnion,
  isMainModule, readBoundedText, round2, roundTo, sanitizeIdentifier as san, summarize,
} from './lib/stats.mjs';

const USAGE = `Usage: profile-ci.mjs [--platform auto|gha|gitlab|normalized] [--input <path|->]
  [--repo <owner/repo|group/project>] [--workflow <file|.github/workflows/file>]
  [--limit 20] [--max-requests 60] [--cache-limit-gb 10] [--rates <file.json>]
  [--provenance <label>] [--format json|md] [--help, -h]`;
const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38}[A-Za-z0-9])?\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const GL_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;
const WF_RE = /^(?:\.github\/workflows\/)?[A-Za-z0-9][A-Za-z0-9 ._-]{0,254}$/;
const SHA1_RE = /(?:^|[-_/:])[0-9a-f]{40}(?=$|[^0-9a-f])/i;
const SHA256_END = /(?:^|[-_/:])[0-9a-f]{64}$/i;
const VOL_RE =
  /^(.*?[-_/:])((?=[0-9a-f]*\d)[0-9a-f]{7,12}|[0-9a-f]{40}|\d{9,}|\d{4}-\d{2}-\d{2}(?:[T_-]\d{2,6}Z?)?)$/i;
const words = (s) => new Set(s.split(' '));
const BILLING = words('whole-minute-ceil per-second flat-concurrency');
const VIS = words('public private internal unknown');
const FINAL_C = words('success failure cancelled skipped');
const ACTIVE_S = words('in_progress queued pending running waiting requested');
const PROV = words('Measured-Local Measured-CI-Live Replayed-Trace-Fixture Static-Lint ' +
  'Projected-Model Longitudinal-External');
const CONCL = { passed: 'success', failed: 'failure', timed_out: 'failure', canceled: 'cancelled', neutral: 'skipped' };
const GIB = 1024 ** 3, R = getDefaultGhaRates(loadBaseline());
const EXEC_OPTS = {
  encoding: 'utf8', maxBuffer: 50 * 1024 * 1024, shell: false, timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'],
};
const isNum0 = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (m) => { throw new Error(m); };
const errLine = (e) => (String(e.stderr ?? '').trim() || e.message).split(/\r?\n/)[0];
const defP = (o, k, value) =>
  Object.defineProperty(o, k, { value, enumerable: true, configurable: true, writable: true });
const pushM = (m, k, v) => (m.has(k) ? m.get(k).push(v) : m.set(k, [v]));
const sum = (a) => a.reduce((x, y) => x + y, 0);
const warn1 = (s, m) => (s instanceof Set ? s.add(m) : Array.isArray(s) && !s.includes(m) && s.push(m));
const parseMs = (t) => { const m = t == null ? NaN : Date.parse(String(t)); return Number.isFinite(m) ? m : null; };
const normC = (raw) => { const s = san(raw ?? '', 32).toLowerCase(); return CONCL[s] ?? (s || 'other'); };
const zeroT = (t) =>
  isObj(t) && (!isObj(t.billable) || Object.values(t.billable).every((b) => !(Number(b?.total_ms) > 0)));
const badSeg = (r) => r.split('/').some((s) => s === '.' || s === '..');
const okRepo = (r) => typeof r === 'string' && REPO_RE.test(r) && !badSeg(r);
const okGl = (r) => typeof r === 'string' && r.includes('/') && GL_RE.test(r) && !r.includes('//') &&
  !r.endsWith('/') && !badSeg(r) && !r.split('/').some((s) => s.startsWith('-'));
const okWf = (w) => typeof w === 'string' && WF_RE.test(w) && !w.includes('..');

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
  if (c === null || c === 2) return std;
  if (Object.hasOwn(tier, c)) return tier[c];
  const maxC = Math.max(0, ...Object.keys(tier).map(Number).filter(Number.isFinite));
  const fl = Object.hasOwn(rates, 'default_rate') ? rates.default_rate : (maxC && c > maxC ? tier[maxC] : std);
  warn1(w, `Unrecognized ${kind} core count "${hint}"; using $${fl}/min (pass --rates).`);
  return fl;
}
// Maps Jan 1, 2026 GitHub-hosted runner USD/min from job.labels (never runner_group_name).
export function resolveGhaRate(labels, customRates = {}, warnings = null) {
  const list = (Array.isArray(labels) ? labels : []).map((l) => String(l).trim().toLowerCase()).filter(Boolean);
  const rates = normalizeRates(customRates);
  for (const l of list) if (Object.hasOwn(rates, l)) return rates[l];
  const fb = Object.hasOwn(rates, 'default_rate') ? rates.default_rate : (R.linux_x64_2 ?? 0.006);
  if (list.includes('self-hosted')) return 0;
  const j = list.join(' '), hint = san(j, 60);
  const isGpu = /(?:^|[-_\s])gpu(?=$|[-_\s])/.test(j), isMac = /(?:^|[-_\s])macos(?=$|[-_\s])/.test(j);
  const isWin = /(?:^|[-_\s])windows(?=$|[-_\s])/.test(j), isArm = /(?:^|[-_\s])arm(?:64)?(?=$|[-_\s])/.test(j);
  const cm = j.match(/(?:^|[-_\s])(\d{1,3})[-_]?(?:cores?|vcpu)(?=$|[-_\s])/);
  const c = cm ? Number(cm[1]) : null;
  if (isGpu) {
    const base = isWin ? (R.gpu_t4_windows_4 ?? 0.102) : (R.gpu_t4_linux_4 ?? 0.052);
    if (c === 4 || (c === null && /(?:^|[-_\s])t4(?=$|[-_\s])/.test(j))) return base;
    warn1(warnings, `Unmatched GPU SKU "${hint}"; using min GPU rate $${base}/min (pass --rates).`);
    return base;
  }
  if (isMac) {
    if (/(?:^|[-_\s])(?:xl|xlarge|m2[-_]?pro)(?=$|[-_\s])/.test(j)) return R.macos_xlarge;
    if (/(?:^|[-_\s])(?:large|l)(?=$|[-_\s])/.test(j)) return R.macos_large;
    if (c !== null && c >= 16) return R.macos_xlarge;
    return c !== null && c >= 8 ? (isArm ? R.macos_xlarge : R.macos_large) : R.macos_standard;
  }
  if (isWin) {
    const t = isArm ? R.windows_arm64_larger : R.windows_x64_larger;
    const s = isArm && c === 2 ? R.windows_arm64_2 : R.windows_x64_2;
    return tierRate(t, c, s, rates, hint, isArm ? 'Win ARM64' : 'Win', warnings);
  }
  if (list.includes('ubuntu-slim')) return R.ubuntu_slim;
  if (isArm) return tierRate(R.linux_arm64_larger, c, R.linux_arm64_2, rates, hint, 'Linux ARM64', warnings);
  if (c !== null) return tierRate(R.linux_x64_larger, c, R.linux_x64_2, rates, hint, 'Linux', warnings);
  if (/(?:^|[-_\s])(?:ubuntu|linux)(?=$|[-_\s])/.test(j)) return R.linux_x64_2;
  if (list.length) warn1(warnings, `Unrecognized label "${hint}"; using $${fb}/min (pass --rates).`);
  return fb;
}
const subIvSec = (src, mask) => (src?.length
  ? (mask?.length ? Math.max(0, roundTo(ivUnion([...src, ...mask]) - ivUnion(mask), 6)) : ivUnion(src)) : 0);
export function detectPlatform(raw, req = 'auto') {
  if (req !== 'auto') return req;
  if (Array.isArray(raw)) return raw[0] && ('iid' in raw[0] || 'source' in raw[0]) ? 'gitlab' : 'gha';
  const p = String(raw?.platform ?? '').toLowerCase();
  if (p === 'gitlab' || p === 'gitlab-ci' || Array.isArray(raw?.pipelines)) return 'gitlab';
  if (p === 'gha' || p === 'github-actions') return 'gha';
  return p === 'normalized' || (raw?.schema_version === 1 && Array.isArray(raw?.runs)) ? 'normalized' : 'gha';
}
const runList = (raw, p) => (Array.isArray(raw) ? raw : p === 'gitlab' && Array.isArray(raw?.pipelines)
  ? raw.pipelines : Array.isArray(raw?.workflow_runs) ? raw.workflow_runs
    : Array.isArray(raw?.runs) ? raw.runs : null);

function extractRuns(raw, platform, wfFlt) {
  const list = runList(raw, platform) ?? fail('Invalid trace: expected runs[], workflow_runs[], or pipelines[]');
  const rn = wfFlt ? String(wfFlt).toLowerCase() : '', bn = rn.replace(/^\.github\/workflows\//, '');
  const merged = new Map(), done = (x) => x.completed_at != null || x.finished_at != null;
  let anon = 0;
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    if (wfFlt) {
      const p = r.path ? String(r.path).replaceAll('\\', '/') : '';
      const cs = [r.workflow, r.workflowName, r.name, p, p ? path.posix.basename(p) : ''].filter(Boolean);
      const hit = cs.some((c) => { const l = String(c).toLowerCase(); return l.includes(rn) || l.includes(bn); });
      if (!hit) continue;
    }
    const key = san(r.id ?? r.databaseId ?? `anon-${anon += 1}`, 80) || `anon-${anon += 1}`;
    const att = Math.max(1, Number(r.run_attempt ?? r.runAttempt ?? r.attempt ?? 1) || 1);
    const rawStatus = san(r.status ?? '', 32).toLowerCase(), concl = normC(r.conclusion ?? r.status);
    const jobs = Array.isArray(r.jobs) ? r.jobs.filter((j) => j && typeof j === 'object').map((j) => ({
      ...j, _attempt: Math.max(1, Number(j.run_attempt ?? j.runAttempt ?? j.attempt ?? att) || att),
    })) : [];
    const ex = merged.get(key);
    if (ex) {
      ex.jobs.push(...jobs);
      if (att >= ex.runAttempt) { ex.runAttempt = att; ex.conclusion = concl; ex.rawStatus = rawStatus; }
    } else merged.set(key, {
      id: key, workflow: san(r.workflow ?? r.workflowName ?? r.name ?? r.path ?? 'workflow', 80),
      branch: san(r.branch ?? r.head_branch ?? r.headBranch ?? r.ref ?? '', 80),
      event: san(r.event ?? r.source ?? 'other', 40) || 'other',
      runAttempt: att, rawStatus, conclusion: concl, jobs,
    });
  }
  return [...merged.values()].map((r) => {
    const seen = new Map(), out = [];
    for (const j of r.jobs) {
      if (j.id == null || String(j.id) === '') { out.push(j); continue; }
      const k = `${j.id}\0${j._attempt}`, pi = seen.get(k);
      if (pi === undefined) { seen.set(k, out.length); out.push(j); }
      else if (!done(out[pi]) && done(j)) out[pi] = j;
    }
    if (platform === 'gitlab') {
      const grp = new Map();
      for (const j of out) {
        if (j.run_attempt != null || j.runAttempt != null || j.attempt != null) continue;
        const nm = san(j.name ?? '', 80).toLowerCase();
        if (nm) pushM(grp, nm, j);
      }
      for (const ls of grp.values()) if (ls.length > 1) {
        ls.sort((a, b) => (a.retried === true ? 0 : 1) - (b.retried === true ? 0 : 1) ||
          (parseMs(a.created_at) ?? 0) - (parseMs(b.created_at) ?? 0) || (Number(a.id) || 0) - (Number(b.id) || 0));
        ls.forEach((j, i) => { j._attempt = i + 1; });
      }
    }
    return { ...r, jobs: out };
  });
}
function paginate(fetchPage, getItems) {
  const items = [];
  let total = null, hit = false;
  for (let p = 1; ; p += 1) {
    const res = fetchPage(p);
    if (res === null) { hit = true; break; }
    const batch = getItems(res);
    items.push(...batch);
    if (typeof res?.total_count === 'number') total = res.total_count;
    if (batch.length < 100 || (total !== null && items.length >= total)) break;
  }
  return { items, total, hit };
}
function fillJobPages(items, idKey, fetchPage, getArr, maxReq, warnings, label, onAfter) {
  for (const item of items) {
    const id = String(item?.[idKey] ?? '');
    if (!/^\d+$/.test(id)) { warnings.push(`Skipped non-numeric ${idKey}.`); item.jobs = []; continue; }
    const pg = paginate((p) => fetchPage(item, id, p), getArr);
    item.jobs = pg.items;
    if (pg.total !== null && pg.total > pg.items.length)
      warnings.push(`${label} ${id} jobs truncated (${pg.items.length}/${pg.total}).`);
    if (onAfter) onAfter(id);
    if (pg.hit) { warnings.push(`Stopped ${label} jobs at --max-requests=${maxReq}.`); break; }
  }
}
export function fetchLiveGha({ repo, workflow, limit, maxRequests }) {
  if (!okRepo(repo)) fail(`Invalid --repo (expected owner/repo): ${repo}`);
  if (workflow !== undefined && !okWf(workflow)) fail(`Invalid --workflow: ${workflow}`);
  let used = 0, timing = null, repoVis = 'unknown', tDone = false;
  const warnings = [], base = `repos/${repo}/actions`;
  const ghTxt = (a) => (used >= maxRequests ? null : (used += 1, execFileSync('gh', a, EXEC_OPTS)));
  const ghApi = (ep) => { const s = ghTxt(['api', ep]); return s === null ? null : JSON.parse(s); };
  const soft = (fn, w) => { try { return fn(); } catch { if (w) warnings.push(w); return null; } };
  const args = ['run', 'list', `--repo=${repo}`, `--limit=${limit}`, '--status=completed',
    '--json', 'databaseId,conclusion,event,headBranch,createdAt,startedAt,updatedAt,attempt,workflowName'];
  if (workflow !== undefined) args.push(`--workflow=${workflow.replace(/^\.github\/workflows\//, '')}`);
  let runs;
  try { runs = JSON.parse(ghTxt(args) ?? '[]'); } catch (e) { fail(`Live gh failed: ${errLine(e)}`); }
  const vis = String(soft(() => ghTxt(['api', `repos/${repo}`, '--jq', '.visibility'])) ?? '').trim().toLowerCase();
  if (VIS.has(vis)) repoVis = vis;
  fillJobPages(runs, 'databaseId', (run, id, p) => {
    const flt = Math.max(1, Number(run.attempt ?? run.runAttempt ?? 1) || 1) > 1 ? '&filter=all' : '';
    return ghApi(`${base}/runs/${id}/jobs?per_page=100&page=${p}${flt}`);
  }, (r) => (Array.isArray(r?.jobs) ? r.jobs : []), maxRequests, warnings, 'Run', (id) => {
    if (!tDone && used + 2 < maxRequests) { tDone = true; timing = soft(() => ghApi(`${base}/runs/${id}/timing`)); }
  });
  const gated = (tag, fn, w, fb) => (used >= maxRequests
    ? (warnings.push(`Skipped ${tag} at --max-requests=${maxRequests}.`), fb) : (soft(fn, w) ?? fb));
  const cacheUsage = gated('cache/usage', () => ghApi(`${base}/cache/usage`), 'Unable to query cache/usage.', {});
  const cPg = gated('caches', () => paginate((p) => ghApi(`${base}/caches?per_page=100&page=${p}`),
    (r) => (Array.isArray(r?.actions_caches) ? r.actions_caches : [])), 'Unable to query caches.', null);
  const caches = cPg?.items ?? [];
  if (cPg?.total != null && cPg.total > caches.length)
    warnings.push(`Cache list truncated (${caches.length}/${cPg.total}).`);
  const payload = { platform: 'gha', repo_visibility: repoVis, timing, runs, cache_usage: cacheUsage, caches };
  return { payload, warnings, requests_used: used };
}
export function fetchLiveGitLab({ repo, limit, maxRequests }) {
  if (!okGl(repo)) fail(`Invalid GitLab --repo (expected group/project): ${repo}`);
  let used = 0;
  const warnings = [], base = `projects/${encodeURIComponent(repo)}/pipelines`;
  const glab = (ep) => (used >= maxRequests
    ? null : (used += 1, JSON.parse(execFileSync('glab', ['api', ep], EXEC_OPTS))));
  let pipelines;
  try { const r = glab(`${base}?per_page=${Math.min(limit, 50)}`); pipelines = Array.isArray(r) ? r : []; }
  catch (e) { fail(`Live glab failed (auth glab or pipe via --input -): ${errLine(e)}`); }
  fillJobPages(pipelines, 'id', (_, pid, p) => glab(`${base}/${pid}/jobs?per_page=100&page=${p}&include_retried=true`),
    (r) => (Array.isArray(r) ? r : []), maxRequests, warnings, 'GitLab');
  return { payload: { platform: 'gitlab', billing_model: 'per-second', pipelines }, warnings, requests_used: used };
}
function analyzeCache(raw, limGb) {
  const u = raw?.cache_usage ?? {};
  const rawAct = u.active_caches_size_in_bytes ?? u.active_bytes ?? raw?.active_caches_size_in_bytes ?? 0;
  const act = Math.max(0, Number(rawAct) || 0);
  const rawLim = limGb !== undefined ? Math.round(limGb * GIB) : Number(u.limit_bytes ?? 10 * GIB);
  const lim = Math.max(1, rawLim || 10 * GIB), util = round2((act / lim) * 100);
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
    const set = byPfx.get(pfx) ?? new Set(); set.add(m[2].toLowerCase()); byPfx.set(pfx, set);
  }
  const pfxs = [...byPfx.entries()].filter(([, s]) => s.size >= 5)
    .map(([prefix, s]) => ({ prefix, distinct_keys: s.size }))
    .sort((a, b) => b.distinct_keys - a.distinct_keys).slice(0, 10);
  const vol = sum(pfxs.map((p) => p.distinct_keys));
  return {
    active_bytes: act, limit_bytes: lim, utilization_pct: util, quota_warning: util >= 90,
    sha_key_churn_count: shaChurn, sha_key_churn_warning: shaChurn >= 3,
    volatile_key_churn_count: vol, volatile_key_churn_warning: vol >= 5, volatile_churn_prefixes: pfxs,
  };
}
function measureJob(job, bm, platform, glRate, cRates, warnSet) {
  const jName = san(job.name ?? 'job', 80), jSt = san(job.status ?? '', 32).toLowerCase();
  const concl = normC(job.conclusion ?? job.status);
  const cMs = parseMs(job.created_at), sMs = parseMs(job.started_at);
  const eMs = parseMs(job.completed_at ?? job.finished_at);
  const finQ = typeof job.queued_duration === 'number' && Number.isFinite(job.queued_duration);
  const finD = typeof job.duration === 'number' && Number.isFinite(job.duration);
  const active = concl !== 'skipped';
  const hasQ = active && ((cMs !== null && sMs !== null) || finQ);
  const qSec = !hasQ ? 0 : Math.max(0, cMs !== null && sMs !== null ? (sMs - cMs) / 1000 : job.queued_duration);
  const hasTs = active && sMs !== null && eMs !== null;
  const hasDur = hasTs || (active && finD);
  const execSec = !hasDur ? 0 : Math.max(0, hasTs ? (eMs - sMs) / 1000 : job.duration);
  const cf = isNum0(job.cost_factor) ? job.cost_factor : 1;
  const billed = bm === 'whole-minute-ceil' ? (execSec > 0 ? Math.ceil(execSec / 60) : 0)
    : (bm === 'per-second' ? (execSec / 60) * cf : execSec / 60);
  const rate = isNum0(job.rate_usd_per_min) ? job.rate_usd_per_min
    : (platform === 'gitlab' ? glRate : resolveGhaRate(job.labels ?? job.runner_labels ?? [], cRates, warnSet));
  return {
    jName, jSt, concl, cMs, sMs, eMs, stage: san(job.stage ?? 'default', 40) || 'default',
    execSec, qSec, hasQ, hasTs, hasDur, billed, waste: bm === 'whole-minute-ceil' ? billed * 60 - execSec : 0,
    usd: bm === 'flat-concurrency' ? 0 : billed * rate,
  };
}
function computeSpans(effByAtt) {
  let crit = 0, queue = 0, rawQ = 0, startQ = 0;
  for (const jobs of effByAtt.values()) {
    const eIv = [], qIv = [], sMax = new Map();
    let fbQ = 0, minC = Infinity, minS = Infinity;
    for (const m of jobs) {
      if (m.concl === 'skipped') continue;
      if (m.hasTs && m.eMs > m.sMs) eIv.push([m.sMs, m.eMs]);
      else if (!m.hasTs && m.execSec > 0) sMax.set(m.stage, Math.max(sMax.get(m.stage) ?? 0, m.execSec));
      if (m.cMs !== null && m.sMs !== null) {
        if (m.sMs > m.cMs) qIv.push([m.cMs, m.sMs]);
        minC = Math.min(minC, m.cMs); minS = Math.min(minS, m.sMs);
      } else if (m.hasQ) fbQ = Math.max(fbQ, m.qSec);
    }
    crit += eIv.length ? ivUnion(eIv) : sum([...sMax.values()]);
    rawQ += qIv.length ? ivUnion(qIv) : fbQ;
    queue += qIv.length ? subIvSec(qIv, eIv) : fbQ;
    startQ += Number.isFinite(minC) && Number.isFinite(minS) ? Math.max(0, (minS - minC) / 1000) : fbQ;
  }
  return { crit, queue, rawQ, startQ };
}
export function profileTrace(raw, opts = {}) {
  const platform = detectPlatform(raw, opts.platform ?? 'auto');
  const cRates = normalizeRates(opts.rates), warnSet = new Set(opts.warnings ?? []);
  const provenance = opts.provenance ?? (opts.isLive ? 'Measured-CI-Live' : 'Replayed-Trace-Fixture');
  if (!PROV.has(provenance)) fail(`Invalid --provenance: ${provenance}`);
  const glDef = platform === 'gitlab' || String(raw?.platform ?? '').startsWith('gitlab');
  const rawBm = raw?.billing_model;
  if (rawBm !== undefined && (typeof rawBm !== 'string' || !BILLING.has(rawBm))) {
    fail(`Invalid billing_model: ${san(rawBm, 40)}`);
  }
  const bm = rawBm ?? (glDef ? 'per-second' : 'whole-minute-ceil');
  const rl = runList(raw, platform) ?? [];
  const rv = String(opts.repoVisibility ?? raw?.repo_visibility ?? raw?.visibility ??
    (raw?.private === false ? 'public' : raw?.private === true ? 'private' : 'unknown')).toLowerCase();
  const repoVis = VIS.has(rv) ? rv : 'unknown';
  const timings = [isObj(raw?.timing) ? raw.timing : isObj(raw?.billable) ? raw : null,
    ...rl.map((r) => (isObj(r?.timing) ? r.timing : null))].filter(Boolean);
  let rateBasis = 'private-list-equivalent';
  if (Object.keys(cRates).length) rateBasis = 'custom';
  else if (platform === 'gha' && (repoVis === 'public' || (timings.length && timings.every(zeroT)))) {
    warnSet.add('GitHub standard public-repo minutes are $0.00 (/timing total_ms=0 or public repo); ' +
      'USD figures model equivalent private-runner list rates.');
  } else if (timings.some((t) => !zeroT(t)) || repoVis === 'private' || repoVis === 'internal') {
    rateBasis = 'actual-billed';
  }
  const glRate = Object.hasOwn(cRates, 'gitlab_per_min') ? cRates.gitlab_per_min : 0.01;
  const runs = extractRuns(raw, platform, opts.isLive ? undefined : opts.workflow).slice(0, opts.limit ?? 50);
  const jobD = new Map(), stepD = new Map(), bMap = new Map(), summary = [];
  const passC = [], allC = [], allQ = [], allSQ = [];
  let tExec = 0, tBill = 0, tWaste = 0, tAllB = 0, tUsd = 0, tQW = 0, cQW = 0, tRQ = 0, tQS = 0, tSQ = 0;
  let retried = 0, wasted = 0, passing = 0, inProg = 0;
  for (const run of runs) {
    const maxA = run.jobs.reduce((mx, j) => Math.max(mx, j._attempt), 0);
    if (maxA && run.runAttempt > maxA) warnSet.add(`Run ${run.id} attempt ${run.runAttempt} > max job ${maxA}.`);
    const effAtt = maxA || run.runAttempt;
    if (run.runAttempt > 1 || maxA > 1 || new Set(run.jobs.map((j) => j._attempt)).size > 1) retried += 1;
    const latest = new Map(), eff = new Map();
    const keyed = run.jobs.map((job, i) => {
      const nm = san(job.name ?? `job-${i}`, 80).toLowerCase() || `job-${i}`;
      if (job._attempt > (latest.get(nm) ?? 0)) latest.set(nm, job._attempt);
      return { job, nm };
    });
    let rEx = 0, rBl = 0, rWs = 0, rQS = 0, nSkip = 0, done = 0, act = false, hasQ = false;
    for (const { job, nm } of keyed) {
      const m = measureJob(job, bm, platform, glRate, cRates, warnSet);
      tAllB += m.billed; tUsd += m.usd;
      if (job._attempt < latest.get(nm)) { wasted += m.billed; continue; }
      pushM(eff, job._attempt, m);
      rEx += m.execSec; rBl += m.billed; rWs += m.waste;
      if (m.concl !== 'skipped') { nSkip += 1; done += m.hasDur ? 1 : 0; act ||= ACTIVE_S.has(m.jSt) && !m.hasDur; }
      if (m.hasQ) { rQS += m.qSec; hasQ = true; }
      if (m.execSec > 0) pushM(jobD, m.jName, m.execSec);
      for (const st of job.steps ?? []) {
        if (!st || typeof st !== 'object') continue;
        const ss = parseMs(st.started_at), se = parseMs(st.completed_at ?? st.finished_at);
        const sd = typeof st.duration_sec === 'number' && Number.isFinite(st.duration_sec)
          ? Math.max(0, st.duration_sec) : (ss !== null && se !== null ? Math.max(0, (se - ss) / 1000) : null);
        if (sd === null) continue;
        const sN = san(st.name ?? 'step', 80), sk = `${m.jName}\0${sN}`;
        const ent = stepD.get(sk) ?? { job: m.jName, step: sN, vals: [] };
        ent.vals.push(sd); stepD.set(sk, ent);
      }
    }
    const open = !FINAL_C.has(run.conclusion);
    const ip = act || (open && (ACTIVE_S.has(run.rawStatus) || (nSkip > 0 && done === 0)));
    const sp = computeSpans(eff);
    tExec += rEx; tBill += rBl; tWaste += rWs; tQW += sp.queue; tRQ += sp.rawQ; tQS += rQS; tSQ += sp.startQ;
    if (ip) { inProg += 1; if (hasQ) { allQ.push(sp.queue); allSQ.push(sp.startQ); } }
    else { cQW += sp.queue; allC.push(sp.crit); allQ.push(sp.queue); allSQ.push(sp.startQ); }
    const b = bMap.get(run.event) ?? { total: 0, passing: 0, failing: 0, cancelled: 0, other: 0, pV: [], fV: [] };
    bMap.set(run.event, b); b.total += 1;
    if (!ip && run.conclusion === 'success') { passing += 1; passC.push(sp.crit); b.passing += 1; b.pV.push(sp.crit); }
    else if (!ip && run.conclusion === 'failure') { b.failing += 1; b.fV.push(sp.crit); }
    else b[run.conclusion === 'cancelled' ? 'cancelled' : 'other'] += 1;
    summary.push({
      id: run.id, workflow: run.workflow, branch: run.branch, event: run.event, attempt: effAtt,
      conclusion: run.conclusion, in_progress: ip, critical_path_sec: round2(sp.crit), queue_sec: round2(sp.queue),
      queue_sum_sec: round2(rQS), run_start_queue_sec: round2(sp.startQ), exec_sum_sec: round2(rEx),
      billed_min: round2(rBl),
    });
  }
  if (inProg) warnSet.add(`Excluded ${inProg} in-progress/incomplete run(s) from duration medians.`);
  const nRuns = runs.length, wallSum = sum(allC), sq = allC.length ? cQW : tQW;
  const qShare = sq + wallSum > 0 ? round2((sq / (sq + wallSum)) * 100) : 0;
  const rRate = nRuns ? roundTo(retried / nRuns, 4) : 0, cq = analyzeCache(raw, opts.cacheLimitGb);
  const wExec = tExec > 0 ? round2((tWaste / tExec) * 100) : 0;
  const wBill = tBill > 0 ? round2((tWaste / (tBill * 60)) * 100) : 0;
  const hiR = rRate >= 0.1 || (wasted > 0 && wasted / Math.max(0.01, tAllB) >= 0.15);
  const badC = cq.quota_warning || cq.sha_key_churn_warning || cq.volatile_key_churn_warning;
  const bn = nRuns && (tExec > 0 || tQW > 0 || wasted > 0)
    ? (qShare > 20 ? 'queue' : hiR ? 'retry' : badC ? 'cache' : tExec > 0 ? 'exec' : 'balanced') : 'none';
  const buckets = Object.create(null);
  for (const [ev, b] of bMap) defP(buckets, ev, {
    total: b.total, passing: b.passing, failing: b.failing, cancelled: b.cancelled, other: b.other,
    passing_critical_path_sec: summarize(b.pV), failing_critical_path_sec: summarize(b.fV),
  });
  const scope = passC.length ? 'passing' : 'all', byP50 = (a, b) => (b.p50 ?? 0) - (a.p50 ?? 0);
  const retryFlake = {
    retried_runs: retried, retry_rate: rRate, retry_rate_pct: round2(rRate * 100), wasted_retry_min: round2(wasted),
  };
  return {
    schema_version: 1, platform, provenance, synthetic_hint: Boolean(raw?.synthetic ?? raw?.is_synthetic ?? false),
    repo_visibility: repoVis, rate_basis: rateBasis,
    untrusted_fields: ['id', 'workflow', 'branch', 'event', 'conclusion', 'job', 'step'],
    billing_model: bm, total_runs: nRuns, passing_runs: passing, in_progress_runs: inProg,
    low_sample_warning: nRuns < 10, buckets, critical_path_scope: scope,
    critical_path_sec: summarize(scope === 'passing' ? passC : allC),
    queue_sec: { ...summarize(allQ), total_sec: round2(tQW), raw_union_sec: round2(tRQ), share_pct: qShare },
    queue_sum_sec: round2(tQS), run_start_queue_sec: { ...summarize(allSQ), total_sec: round2(tSQ) },
    queue_share_pct: qShare, exec_sum_sec: round2(tExec), rounding_waste_sec: round2(tWaste),
    rounding_waste_pct: wExec, waste_pct_of_exec: wExec, waste_pct_of_billed: wBill,
    billed_min: round2(tBill), total_billed_min_incl_retries: round2(tAllB), est_usd_total: roundTo(tUsd, 4),
    est_usd_per_successful_run: passing ? roundTo(tUsd / passing, 4) : null, retry_flake: retryFlake,
    slow_jobs: [...jobD].map(([job, vals]) => ({ job, ...summarize(vals) })).sort(byP50).slice(0, 10),
    slow_steps: [...stepD.values()].map((s) => ({ job: s.job, step: s.step, ...summarize(s.vals) }))
      .sort(byP50).slice(0, 10),
    cache_quota: cq, primary_bottleneck: bn, runs_summary: summary, warnings: [...warnSet],
  };
}
export function formatMd(r) {
  const tag = r.rate_basis === 'private-list-equivalent'
    ? ' (private-list eq.)' : r.rate_basis === 'custom' ? ' (custom)' : '';
  const usd = r.est_usd_per_successful_run !== null ? `$${r.est_usd_per_successful_run}${tag}` : 'n/a';
  const ip = r.in_progress_runs > 0 ? `, in_progress: **${r.in_progress_runs}**` : '';
  const vis = r.repo_visibility && r.repo_visibility !== 'unknown' ? ` | Visibility: \`${esc(r.repo_visibility)}\`` : '';
  const incl = r.total_billed_min_incl_retries !== r.billed_min
    ? ` (${r.total_billed_min_incl_retries}m incl. retries)` : '';
  const cp = r.critical_path_sec, rf = r.retry_flake, cq = r.cache_quota;
  const lines = [
    `## CI Profile Summary (\`${esc(r.platform)}\` · \`${esc(r.provenance)}\`)`,
    `- Runs: **${r.total_runs}** (passing: **${r.passing_runs}**${ip}, low_sample: \`${r.low_sample_warning}\`)` +
      ` | Billing: \`${esc(r.billing_model)}\`${vis}`,
    `- Critical path (${esc(r.critical_path_scope ?? 'passing')}): p50 **${cp.p50 ?? 'n/a'}s**, ` +
      `p95 **${cp.p95 ?? 'n/a'}s**, IQR **${cp.iqr ?? 'n/a'}s** | ` +
      `Queue p50: **${r.queue_sec.p50 ?? 'n/a'}s** (${r.queue_share_pct}%)`,
    `- Exec: **${r.exec_sum_sec}s** | Billed: **${r.billed_min} min**${incl} | ` +
      `Waste: **${r.rounding_waste_sec}s** (${r.waste_pct_of_billed}% billed / ${r.waste_pct_of_exec}% exec)` +
      ` | USD/success: **${usd}**`,
    `- Retries: **${rf.retried_runs}** (${rf.retry_rate_pct}%, wasted **${rf.wasted_retry_min} min**) | ` +
      `Cache: **${cq.utilization_pct}%** (SHA keys: ${cq.sha_key_churn_count}) | ` +
      `Bottleneck: **\`${esc(r.primary_bottleneck)}\`**`,
  ];
  if (r.slow_jobs?.length) {
    lines.push('', '### Top Slow Jobs', '| Job | n | p50 (s) | p95 (s) |', '| :--- | :---: | :---: | :---: |',
      ...r.slow_jobs.slice(0, 5).map((j) => `| ${esc(j.job)} | ${j.n} | ${j.p50 ?? 'n/a'} | ${j.p95 ?? 'n/a'} |`));
  }
  if (r.warnings?.length) lines.push('', '### Warnings', ...r.warnings.map((w) => `- ${esc(w)}`));
  return `${lines.join('\n')}\n`;
}
function main(argv = process.argv.slice(2)) {
  const fmtHint = getFormatHint(argv);
  try {
    const options = { help: { type: 'boolean', short: 'h', default: false } };
    for (const k of words('platform input repo workflow limit max-requests cache-limit-gb rates provenance format')) {
      options[k] = { type: 'string' };
    }
    const { values: v } = parseArgs({ args: argv, strict: true, options });
    if (v.help) { process.stdout.write(`${USAGE}\n`); return; }
    const plat = v.platform ?? 'auto', fmt = v.format ?? 'json';
    if (!words('auto gha gitlab normalized').has(plat)) fail(`Invalid --platform: ${plat}`);
    if (fmt !== 'json' && fmt !== 'md') fail(`Invalid --format: ${fmt}`);
    if (v.workflow !== undefined && !okWf(v.workflow)) fail(`Invalid --workflow: ${v.workflow}`);
    if (v.provenance !== undefined && !PROV.has(v.provenance)) fail(`Invalid --provenance: ${v.provenance}`);
    const rawLim = Number(v.limit ?? '20'), maxReq = Number(v['max-requests'] ?? '60');
    if (!Number.isInteger(rawLim) || rawLim < 1) fail(`Invalid --limit: ${v.limit}`);
    if (!Number.isInteger(maxReq) || maxReq < 1) fail(`Invalid --max-requests: ${v['max-requests']}`);
    const cLim = v['cache-limit-gb'] !== undefined ? Number(v['cache-limit-gb']) : undefined;
    if (cLim !== undefined && (!Number.isFinite(cLim) || cLim <= 0)) fail(`Invalid --cache-limit-gb: ${cLim}`);
    const limit = Math.min(50, rawLim);
    const rates = normalizeRates(v.rates ? JSON.parse(readBoundedText(v.rates, 1024 * 1024)) : undefined, { strict: true });
    const warnings = rawLim > 50 ? [`Clamped --limit from ${rawLim} to max 50.`] : [];
    let raw, isLive = false;
    if (v.input !== undefined) raw = JSON.parse(readBoundedText(v.input, 50 * 1024 * 1024));
    else if (v.repo !== undefined) {
      const live = plat === 'gitlab'
        ? fetchLiveGitLab({ repo: v.repo, limit, maxRequests: maxReq })
        : fetchLiveGha({ repo: v.repo, workflow: v.workflow, limit, maxRequests: maxReq });
      raw = live.payload; warnings.push(...live.warnings); isLive = true;
    } else fail('Missing input: pass --input <path|-> or --repo <owner/repo>.');
    const res = profileTrace(raw, {
      platform: plat, workflow: isLive ? undefined : v.workflow,
      limit, cacheLimitGb: cLim, rates, warnings, isLive, provenance: v.provenance,
    });
    process.stdout.write(fmt === 'md' ? formatMd(res) : `${JSON.stringify(res, null, 2)}\n`);
  } catch (err) { emitCliError(err.message, fmtHint); process.exit(1); }
}
if (isMainModule(import.meta.url)) main();
