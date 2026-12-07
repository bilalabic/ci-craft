// SPDX-License-Identifier: Apache-2.0
// Safe bounded loader for skills/ci-craft/assets/baseline.json with fallbacks.

import { fileURLToPath } from 'node:url';
import { readBoundedText } from './stats.mjs';

const BASELINE_PATH = fileURLToPath(new URL('../../assets/baseline.json', import.meta.url));
const FALLBACK_CORE = {
  'actions/checkout': [7, 4], 'actions/setup-node': [7, 4], 'actions/setup-python': [7, 4],
  'actions/setup-go': [7, 4], 'actions/setup-java': [6, 4], 'actions/setup-dotnet': [6, 4],
  'actions/cache': [6, 4], 'actions/cache/restore': [6, 4], 'actions/cache/save': [6, 4],
  'actions/upload-artifact': [7, 4], 'actions/download-artifact': [8, 5],
};
const FALLBACK_RATES = {
  effective_date: '2026-01-01', self_hosted_fee: 0, ubuntu_slim: 0.002,
  linux_x64_2: 0.006, linux_arm64_2: 0.005, windows_x64_2: 0.010, windows_arm64_2: 0.008,
  macos_standard: 0.062, macos_large: 0.077, macos_xlarge: 0.102,
  gpu_t4_linux_4: 0.052, gpu_t4_windows_4: 0.102,
  linux_x64_larger: { 4: 0.012, 8: 0.022, 16: 0.042, 32: 0.082, 64: 0.162, 96: 0.252 },
  linux_arm64_larger: { 4: 0.008, 8: 0.014, 16: 0.026, 32: 0.050, 64: 0.098 },
  windows_x64_larger: { 4: 0.022, 8: 0.042, 16: 0.082, 32: 0.162, 64: 0.322, 96: 0.552 },
  windows_arm64_larger: { 4: 0.014, 8: 0.026, 16: 0.050, 32: 0.098, 64: 0.194 },
};
const isPosInt = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const isRate = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export function loadBaseline() {
  try {
    const raw = readBoundedText(BASELINE_PATH, 256 * 1024, { silent: true, noSymlink: true });
    const obj = raw ? JSON.parse(raw) : null;
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch { return null; }
}

export function getCoreActionMinMajors(baseline = loadBaseline()) {
  const out = Object.fromEntries(Object.entries(FALLBACK_CORE).map(([k, v]) => [k, [...v]]));
  if (!baseline?.actions || typeof baseline.actions !== 'object') return out;
  for (const [repo, meta] of Object.entries(baseline.actions)) {
    if ((!Object.hasOwn(out, repo) && !repo.startsWith('actions/')) || !isPosInt(meta?.major)) continue;
    const cut = Object.hasOwn(out, repo) ? out[repo][1] : Math.max(1, meta.major - 3);
    out[repo] = [meta.major, Math.min(cut, meta.major - 1)];
  }
  return out;
}

export function getDefaultGhaRates(baseline = loadBaseline()) {
  const out = structuredClone(FALLBACK_RATES);
  const src = baseline?.gha_rates_usd_per_min;
  if (!src || typeof src !== 'object') return out;
  for (const [k, v] of Object.entries(src)) {
    if (!Object.hasOwn(out, k)) continue;
    if (typeof out[k] === 'number' && isRate(v)) out[k] = v;
    else if (typeof out[k] === 'object' && v && !Array.isArray(v)) {
      for (const [c, r] of Object.entries(v)) if (/^\d+$/.test(c) && isRate(r)) out[k][Number(c)] = r;
    }
  }
  return out;
}
