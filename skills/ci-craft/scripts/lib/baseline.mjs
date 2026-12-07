// SPDX-License-Identifier: Apache-2.0
// Safe bounded loader for skills/ci-craft/assets/baseline.json with exact fallbacks.
import { fileURLToPath } from 'node:url';
import { readBoundedText } from './stats.mjs';

const BASELINE_PATH = fileURLToPath(new URL('../../assets/baseline.json', import.meta.url));
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const FALLBACK_RATES = {
  effective_date: '2026-01-01', self_hosted_fee: 0, ubuntu_slim: 0.002, linux_x64_2: 0.006, linux_arm64_2: 0.005,
  windows_x64_2: 0.010, windows_arm64_2: 0.008, windows_11_arm_standard: 0.010, macos_standard: 0.062, macos_large: 0.077,
  macos_xlarge: 0.102, xcode_standard: 0.062, xcode_xlarge: 0.102, gpu_t4_linux_4: 0.052, gpu_t4_windows_4: 0.102,
  linux_x64_larger: { 4: 0.012, 8: 0.022, 16: 0.042, 32: 0.082, 64: 0.162, 96: 0.252 },
  linux_arm64_larger: { 4: 0.008, 8: 0.014, 16: 0.026, 32: 0.050, 64: 0.098 },
  windows_x64_larger: { 4: 0.022, 8: 0.042, 16: 0.082, 32: 0.162, 64: 0.322, 96: 0.552 },
  windows_arm64_larger: { 4: 0.014, 8: 0.026, 16: 0.050, 32: 0.098, 64: 0.194 },
};
const FALLBACK_RUNNERS = {
  retired: { 'macos-13': { deprecated: '2025-09-22', retired: '2025-12-04' }, 'macos-14': { deprecated: '2026-07-06', retired: '2026-11-02' } },
  deprecated: { 'ubuntu-22.04': { deprecated: '2026-09-17', retired: '2027-04-17', variants: ['ubuntu-22.04-arm'] }, 'macos-15': { announced: '2026-12-03', deprecated: '2027-08-02', retired: '2027-11-29', variants: ['macos-15-intel'] } },
};
const FALLBACK_SUNSETS = {
  catchpoint: { repo: 'catchpoint/workflow-telemetry-action', status: 'deleted-404', date: 'pre-2026-12', replacement: 'step-security/workflow-telemetry-action@v2' },
  buildjet: { status: 'shutdown', date: '2026-03-31', replacement: 'hosted/peer runners and actions/cache@v6' },
  cirrus: { status: 'sunset', date: '2026-06', replacement: 'openai/tart (FSL-1.1-ALv2)' },
  earthly: { repo: 'earthly/earthly', status: 'cloud-shutdown-oss-inactive', date: '2025-07-16', replacement: 'docker/bake-action@v7 or dagger' },
  'gh-actions-cache': { repo: 'actions/gh-actions-cache', status: 'archived', date: 'pre-2026', replacement: 'native gh cache' },
};
const FALLBACK_ADVISORIES = [
  { id: 'CVE-2025-30066', ghsa: 'GHSA-mrrh-fwg8-r2c3', published: '2025-03-14', severity: 'high', kev: true, kind: 'action', target: 'tj-actions/changed-files', affected: '<= v45.0.7', affected_lt: '45.0.8', fixed: 'v47.0.6', compromised_shas: ['0e58ed8671d6b60d0890c21b07f8835ace038e67'], replacement: 'native git diff or dorny/paths-filter@v4' },
  { id: 'CVE-2025-36852', ghsa: 'GHSA-rrr2-jcr8-7q3x', published: '2025-06-10', deprecation_date: '2026-05-21', cvss: 9.4, severity: 'critical', kev: false, kind: 'package', target: 'nx-bucket-caches', packages: ['@nx/s3-cache', '@nx/gcs-cache', '@nx/azure-cache', '@nx/shared-fs-cache', '@nx/powerpack-s3-cache', '@nx/powerpack-gcs-cache', '@nx/powerpack-azure-cache', '@nx/powerpack-shared-fs-cache'], replacement: 'OpenAPI HTTP remote cache' },
  { id: 'CVE-2025-30154', ghsa: 'GHSA-qmg3-hpqr-gqvc', published: '2025-03-19', severity: 'high', kev: true, kind: 'action', target: 'reviewdog/action-setup', affected: '@v1 / < v1.3.2', affected_lt: '1.3.2', fixed: 'v1.5.0', replacement: 'SHA-pin reviewdog/action-setup >= v1.3.2 (latest v1.5.0)' },
  { id: 'CVE-2025-54416', ghsa: 'GHSA-gq52-6phf-x2r6', published: '2025-07-25', severity: 'critical', kev: false, kind: 'action', target: 'tj-actions/branch-names', affected: '<= v8.2.1', affected_lt: '9.0.0', fixed: 'v9.0.0', replacement: 'SHA-pin >= v9.0.0 or read $GITHUB_HEAD_REF' },
  { id: 'CVE-2025-10894', ghsa: 'GHSA-cxm3-wv7p-598c', published: '2025-08-27', severity: 'critical', kev: false, kind: 'package', target: 'nx', affected: '20.9-20.12, 21.5-21.8', replacement: 'OIDC Trusted Publishing + env: indirection + cooldown' },
  { id: 'GHSA-pwf7-47c3-mfhx', ghsa: 'GHSA-pwf7-47c3-mfhx', published: '2025-09-29', severity: 'critical', kev: false, kind: 'action', target: 'j178/prek-action', affected: '<= v1.0.5', affected_lt: '1.0.6', fixed: 'v1.0.6', replacement: 'SHA-pin j178/prek-action >= v1.0.6' },
  { id: 'CVE-2026-31976', ghsa: 'GHSA-f8q5-h5qh-33mh', published: '2026-03-11', active_window: '2026-03-03..2026-03-10', severity: 'critical', kev: false, kind: 'action', target: 'xygeni/xygeni-action', affected: '>= 5.0.0, < 6.4.0', affected_gte: '5.0.0', affected_lt: '6.4.0', fixed: 'v6.4.0', replacement: 'SHA-pin xygeni/xygeni-action >= v6.4.0' },
  { id: 'CVE-2026-33634', ghsa: 'GHSA-69fq-xp46-6x23', published: '2026-03-24', cvss_v4: 9.4, severity: 'critical', kev: true, kind: 'action', target: 'aquasecurity/trivy-action', affected: '< v0.35.0', affected_lt: '0.35.0', fixed: 'v0.36.0', compromised_shas: [], replacement: 'SHA-pin aquasecurity/trivy-action >= v0.35.0 (latest v0.36.0); avoid trivy v0.69.4' },
  { id: 'CVE-2026-33634', ghsa: 'GHSA-69fq-xp46-6x23', published: '2026-03-24', cvss_v4: 9.4, severity: 'critical', kev: true, kind: 'action', target: 'aquasecurity/setup-trivy', affected: '< v0.3.1 (v0.2.6 tag rewritten then recreated)', affected_lt: '0.3.1', fixed: 'v0.3.1', compromised_shas: [], replacement: 'SHA-pin aquasecurity/setup-trivy >= v0.3.1' },
  { id: 'CVE-2026-45321', ghsa: 'GHSA-g7cv-rxg3-hmpx', published: '2026-05-12', severity: 'critical', kev: true, kind: 'package', target: '@tanstack/*', affected: '84 versions across 42 @tanstack/* packages', replacement: 'Require environment: approval + online zizmor impostor-commit' },
  { id: 'CVE-2026-85706', ghsa: 'GHSA-f47w-mrg9-g9p2', published: '2026-09-12', cvss: 10.0, severity: 'critical', kev: false, kind: 'platform', target: 'gitlab-ce-ee', affected: '18.7..19.1.7', fixed: '18.11.12 / 19.0.9 / 19.1.8 / 19.2.6 / 19.3.2', replacement: 'Patch self-managed GitLab and rotate runner/deploy tokens' },
  { id: 'GHSA-5xjx-3w67-w9x9', ghsa: 'GHSA-5xjx-3w67-w9x9', published: '2026-10-30', severity: 'critical', kev: false, kind: 'action', target: 'pypa/gh-action-pypi-publish', affected: '<= v1.14.2', affected_lt: '1.14.3', fixed: 'v1.14.3', replacement: 'SHA-pin pypa/gh-action-pypi-publish >= v1.14.3' },
  { id: 'CVE-2025-61260', ghsa: 'GHSA-xrxf-jgv3-qmrm', published: '2026-04-14', severity: 'critical', kev: false, kind: 'cli', target: 'openai-codex-cli', affected: '<= v0.23.0', affected_lt: '0.23.1', replacement: 'Upgrade Codex CLI; disable untrusted repo MCP and .codex/config.toml loading' },
  { id: 'CVE-2026-12537', ghsa: 'GHSA-wpqr-6v78-jr5g', published: '2026-04-24', cvss: 10.0, severity: 'critical', kev: false, kind: 'action', target: 'google-github-actions/run-gemini-cli', affected: '< v0.1.22 (@google/gemini-cli < 0.39.1)', affected_lt: '0.1.22', fixed: 'v0.1.22', replacement: 'SHA-pin >= v0.1.22, @google/gemini-cli >= 0.39.1, ban --yolo' },
  { id: 'CVE-2026-47751', ghsa: 'GHSA-8q5r-mmjf-575q', published: '2026-06-10', cvss_v4: 5.3, severity: 'medium', kev: false, kind: 'action', target: 'anthropics/claude-code-action', affected: '< v1.0.74', affected_lt: '1.0.74', fixed: 'v1.0.74', replacement: 'SHA-pin anthropics/claude-code-action >= v1.0.74 (latest v1.0.296)' },
  { id: 'CVE-2026-85259', ghsa: 'GHSA-g6vw-c6rx-j9ph', published: '2026-12-01', cvss_v4: 10.0, severity: 'critical', kev: false, kind: 'template', target: 'google-github-actions/run-gemini-cli', affected: 'copied issue-triage workflows predating 2026-05-12', replacement: 'Manually patch copied triage workflow YAML (action bump alone does not fix)' },
];
// Tuple: [major, highCutoff, latest, runtime, extra?] — below L30 so license_note stays outside header scan.
const FALLBACK_ACTIONS = {
  'actions/checkout': [7, 4, 'v7.0.1', 'node24'], 'actions/cache': [6, 4, 'v6.1.0', 'node24'], 'actions/cache/restore': [6, 4, 'v6.1.0', 'node24'], 'actions/cache/save': [6, 4, 'v6.1.0', 'node24'],
  'actions/upload-artifact': [7, 4, 'v7.0.2', 'node24'], 'actions/download-artifact': [8, 5, 'v8.0.2', 'node24'], 'actions/setup-node': [7, 4, 'v7.2.0', 'node24'], 'actions/setup-python': [7, 4, 'v7.1.0', 'node24'],
  'actions/setup-go': [7, 4, 'v7.1.0', 'node24'], 'actions/setup-java': [6, 4, 'v6.3.0', 'node24'], 'actions/setup-dotnet': [6, 4, 'v6.1.0', 'node24'], 'pnpm/action-setup': [6, 3, 'v6.1.1', 'node24'],
  'docker/login-action': [4, 1, 'v4.8.0', 'node24'], 'docker/setup-buildx-action': [4, 1, 'v4.4.1', 'node24'], 'docker/setup-qemu-action': [4, 1, 'v4.4.0', 'node24'], 'docker/metadata-action': [6, 3, 'v6.2.0', 'node24'],
  'docker/build-push-action': [7, 4, 'v7.4.0', 'node24'], 'docker/bake-action': [7, 4, 'v7.5.0', 'node24'], 'dorny/paths-filter': [4, 1, 'v4.0.3', 'node24'], 'jdx/mise-action': [5, 2, 'v5.5.0', 'node24'],
  'taiki-e/install-action': [2, 1, 'v2.90.16', 'composite'], 'step-security/workflow-telemetry-action': [2, 1, 'v2.0.0', 'node24'],
  'pnpm/setup': [3, 1, 'v3.2.0', 'node24', { note: 'installs standalone pnpm v11+ binary' }],
  'astral-sh/setup-uv': [10, 7, 'v10.4.2', 'node24', { floating_tags: false }], 'ruby/setup-ruby': [1, 0, 'v1.348.0', 'node24', { floating_tags: true }],
  'swatinem/rust-cache': [2, 1, 'v2.9.3', 'node24', { license_note: 'LGPL-3.0' }],
  'gradle/actions': [6, 3, 'v6.4.1', 'node24', { license_note: 'split license; cache-provider: basic is MIT (v6.1.0+)' }],
};
const isPosInt = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const isRate = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const normMap = (src) => Object.fromEntries(
  Object.entries(src).map(([k, v]) => [k.toLowerCase(), v]).filter(([k, v]) => !UNSAFE_KEYS.has(k) && isObj(v)).map(([k, v]) => [k, structuredClone(v)]),
);
export function loadBaseline() {
  try {
    const raw = readBoundedText(BASELINE_PATH, 256 * 1024, { silent: true, noSymlink: true });
    const obj = raw ? JSON.parse(raw) : null;
    return isObj(obj) ? obj : null;
  } catch { return null; }
}
export function getCoreActionMinMajors(baseline = loadBaseline()) {
  const out = Object.fromEntries(Object.entries(FALLBACK_ACTIONS).map(([k, v]) => [k, [v[0], v[1]]]));
  if (!isObj(baseline?.actions)) return out;
  for (const [repo, meta] of Object.entries(baseline.actions)) {
    const key = repo.toLowerCase();
    if (UNSAFE_KEYS.has(key) || !isPosInt(meta?.major)) continue;
    const cut = Object.hasOwn(out, key) ? out[key][1] : Math.max(1, meta.major - 3);
    out[key] = [meta.major, Math.min(cut, meta.major - 1)];
  }
  return out;
}
export function loadCoreActions(baseline = loadBaseline()) {
  const out = Object.fromEntries(Object.entries(FALLBACK_ACTIONS).map(([k, [major, , latest, runtime, extra]]) => [k, { major, latest, runtime, ...(extra ? structuredClone(extra) : {}) }]));
  if (!isObj(baseline?.actions)) return out;
  for (const [repo, meta] of Object.entries(baseline.actions)) {
    const key = repo.toLowerCase();
    if (UNSAFE_KEYS.has(key) || !isObj(meta) || !isPosInt(meta.major)) continue;
    const prev = Object.hasOwn(out, key) ? out[key] : {};
    const entry = { major: meta.major, latest: typeof meta.latest === 'string' ? meta.latest : (prev.latest ?? `v${meta.major}`), runtime: typeof meta.runtime === 'string' ? meta.runtime : (prev.runtime ?? 'unknown') };
    if (typeof meta.floating_tags === 'boolean') entry.floating_tags = meta.floating_tags;
    if (typeof meta.license_note === 'string') entry.license_note = meta.license_note;
    if (typeof meta.note === 'string') entry.note = meta.note;
    out[key] = entry;
  }
  return out;
}
export function getDefaultGhaRates(baseline = loadBaseline()) {
  const out = structuredClone(FALLBACK_RATES), src = baseline?.gha_rates_usd_per_min;
  if (!isObj(src)) return out;
  for (const [k, v] of Object.entries(src)) {
    if (!Object.hasOwn(out, k)) continue;
    if (k === 'effective_date' && typeof v === 'string' && v.trim()) out[k] = v.trim();
    else if (typeof out[k] === 'number' && isRate(v)) out[k] = v;
    else if (typeof out[k] === 'object' && isObj(v)) for (const [c, r] of Object.entries(v)) if (/^\d+$/.test(c) && isRate(r)) out[k][Number(c)] = r;
  }
  return out;
}
export const loadAdvisories = (baseline = loadBaseline()) => (Array.isArray(baseline?.advisories)
  ? structuredClone(baseline.advisories.filter((a) => isObj(a) && typeof a.id === 'string' && typeof a.target === 'string'))
  : structuredClone(FALLBACK_ADVISORIES));
export const loadRunnerImages = (baseline = loadBaseline()) => ({
  retired: isObj(baseline?.runner_images?.retired) ? normMap(baseline.runner_images.retired) : structuredClone(FALLBACK_RUNNERS.retired),
  deprecated: isObj(baseline?.runner_images?.deprecated) ? normMap(baseline.runner_images.deprecated) : structuredClone(FALLBACK_RUNNERS.deprecated),
});
export const loadSunsets = (baseline = loadBaseline()) => (isObj(baseline?.sunsets) ? normMap(baseline.sunsets) : structuredClone(FALLBACK_SUNSETS));
