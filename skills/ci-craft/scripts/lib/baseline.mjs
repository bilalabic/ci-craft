// SPDX-License-Identifier: Apache-2.0
// Memoized single-source loader for assets/baseline.json & unified runner pricing resolver.

import { fileURLToPath } from 'node:url';
import { readBoundedText, sanitizeIdentifier } from './stats.mjs';

const BASELINE_PATH = fileURLToPath(new URL('../../assets/baseline.json', import.meta.url));
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HIGH_CUTOFF = {
  'actions/cache': 4, 'actions/cache/restore': 4, 'actions/cache/save': 4,
  'actions/setup-java': 4, 'actions/setup-dotnet': 4,
};
const MINIMAL_RATES = {
  effective_date: '2026-01-01', self_hosted_fee: 0, ubuntu_slim: 0.002,
  linux_x64_2: 0.006, linux_arm64_2: 0.005, windows_x64_2: 0.01, windows_arm64_2: 0.008,
  windows_11_arm_standard: 0.01, macos_standard: 0.062, macos_large: 0.077, macos_xlarge: 0.102,
  xcode_standard: 0.062, xcode_xlarge: 0.102, gpu_t4_linux_4: 0.052, gpu_t4_windows_4: 0.102,
  linux_x64_larger: {}, linux_arm64_larger: {}, windows_x64_larger: {}, windows_arm64_larger: {},
};
const MINIMAL_FALLBACK = {
  schema_version: 1, last_verified: '2026-12-07', ttl_days: 90, actions: {},
  gha_rates_usd_per_min: MINIMAL_RATES,
  runner_images: { retired: {}, deprecated: {} }, advisories: [], sunsets: {},
};

const isPosInt = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const isRate = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const normMap = (src) => (isObj(src) ? Object.fromEntries(
  Object.entries(src)
    .map(([k, v]) => [k.toLowerCase(), v])
    .filter(([k, v]) => !UNSAFE_KEYS.has(k) && isObj(v))
    .map(([k, v]) => [k, structuredClone(v)]),
) : {});

const DEFAULT_BASELINE = (() => {
  try {
    const raw = readBoundedText(BASELINE_PATH, 256 * 1024, { silent: true, noSymlink: true });
    const obj = raw ? JSON.parse(raw) : null;
    return isObj(obj) ? obj : MINIMAL_FALLBACK;
  } catch {
    return MINIMAL_FALLBACK;
  }
})();

export const loadBaseline = () => DEFAULT_BASELINE;

export function getCoreActionMinMajors(baseline = DEFAULT_BASELINE) {
  const src = isObj(baseline?.actions) ? baseline.actions : DEFAULT_BASELINE.actions;
  const out = {};
  for (const [repo, meta] of Object.entries(src ?? {})) {
    const key = repo.toLowerCase();
    if (UNSAFE_KEYS.has(key) || !isPosInt(meta?.major)) continue;
    const cut = isPosInt(meta.high_cutoff)
      ? meta.high_cutoff
      : (HIGH_CUTOFF[key] ?? Math.max(1, meta.major - 3));
    out[key] = [meta.major, Math.min(cut, meta.major - 1)];
  }
  return out;
}

export function loadCoreActions(baseline = DEFAULT_BASELINE) {
  const src = isObj(baseline?.actions) ? baseline.actions : DEFAULT_BASELINE.actions;
  const out = {};
  for (const [repo, meta] of Object.entries(src ?? {})) {
    const key = repo.toLowerCase();
    if (UNSAFE_KEYS.has(key) || !isObj(meta) || !isPosInt(meta.major)) continue;
    const entry = {
      major: meta.major,
      latest: typeof meta.latest === 'string' ? meta.latest : `v${meta.major}`,
      runtime: typeof meta.runtime === 'string' ? meta.runtime : 'unknown',
    };
    if (typeof meta.sha === 'string' && /^[0-9a-f]{40}$/i.test(meta.sha)) {
      entry.sha = meta.sha.toLowerCase();
    }
    if (typeof meta.floating_tags === 'boolean') entry.floating_tags = meta.floating_tags;
    if (typeof meta.license_note === 'string') entry.license_note = meta.license_note;
    if (typeof meta.note === 'string') entry.note = meta.note;
    out[key] = entry;
  }
  return out;
}

export function getDefaultGhaRates(baseline = DEFAULT_BASELINE) {
  const out = structuredClone(MINIMAL_RATES);
  const layers = [
    DEFAULT_BASELINE.gha_rates_usd_per_min,
    isObj(baseline?.gha_rates_usd_per_min) ? baseline.gha_rates_usd_per_min : null,
  ];
  for (const layer of layers) {
    if (!isObj(layer)) continue;
    for (const [k, v] of Object.entries(layer)) {
      if (!Object.hasOwn(out, k)) continue;
      if (k === 'effective_date' && typeof v === 'string' && v.trim()) out[k] = v.trim();
      else if (typeof out[k] === 'number' && isRate(v)) out[k] = v;
      else if (typeof out[k] === 'object' && isObj(v)) {
        for (const [c, r] of Object.entries(v)) {
          if (/^\d+$/.test(c) && isRate(r)) out[k][Number(c)] = r;
        }
      }
    }
  }
  return out;
}

export function loadAdvisories(baseline = DEFAULT_BASELINE) {
  const list = Array.isArray(baseline?.advisories)
    ? baseline.advisories
    : DEFAULT_BASELINE.advisories;
  return Array.isArray(list)
    ? structuredClone(list.filter((a) => isObj(a) && typeof a.id === 'string' && typeof a.target === 'string'))
    : [];
}

export const loadRunnerImages = (baseline = DEFAULT_BASELINE) => ({
  retired: normMap(
    isObj(baseline?.runner_images?.retired)
      ? baseline.runner_images.retired
      : DEFAULT_BASELINE.runner_images?.retired,
  ),
  deprecated: normMap(
    isObj(baseline?.runner_images?.deprecated)
      ? baseline.runner_images.deprecated
      : DEFAULT_BASELINE.runner_images?.deprecated,
  ),
});

export const loadSunsets = (baseline = DEFAULT_BASELINE) => normMap(
  isObj(baseline?.sunsets) ? baseline.sunsets : DEFAULT_BASELINE.sunsets,
);

const H_MAC = /^(?:macos|xcode)-(?:latest|\d+(?:\.\d+)?|large|xlarge)(?=$|[-_])/;
const H_WIN = /^windows-(?:latest|\d+(?:\.\d+)?|arm|\d+c)(?=$|[-_])/;
const H_GPU = /^gpu-(?:t4|linux|windows)(?=$|[-_])/;
const H_UBU = /^ubuntu-(?:slim|latest|\d+(?:\.\d+)?|arm|\d+c)(?=$|[-_])/;
const H_LIN = /^linux-(?:latest|x64|arm(?:64)?|t4|\d+[-_]?(?:cores?|vcpus?|c))(?=$|[-_])/;

const mkRate = (rate, source, preset, cores, arch, os, minAllocationHours = 0, warning = null) => ({
  rate, source, preset, cores, arch, os, minAllocationHours, warning,
});

function pickTier(tier, cores, std, stdP, pfx, arch, os, cMap, hint, kind) {
  if (cores === null || cores === 2) return mkRate(std, 'hosted-default', stdP, 2, arch, os);
  if (Object.hasOwn(tier, cores)) {
    return mkRate(tier[cores], 'hosted-default', `${pfx}-${cores}c`, cores, arch, os);
  }
  if (Object.hasOwn(cMap, 'default_rate')) {
    const warn = `Unrecognized ${kind} core count "${hint}"; using default_rate $${cMap.default_rate}/min.`;
    return mkRate(cMap.default_rate, 'custom', null, cores, arch, os, 0, warn);
  }
  const keys = Object.keys(tier).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const up = cores < 2 ? 2 : keys.find((k) => k > cores);
  const maxK = keys[keys.length - 1];
  const chosen = up === 2 ? 2 : (up ?? (keys.length ? maxK : 2));
  const pick = chosen === 2 ? std : tier[chosen];
  const note = up !== undefined
    ? `nearest upper ${up}-core tier`
    : (keys.length ? `max ${maxK}-core tier` : 'standard tier');
  const warn = `Unrecognized ${kind} core count "${hint}"; using ${note} $${pick}/min (pass --rates).`;
  return mkRate(pick, 'hosted-default', chosen === 2 ? stdP : `${pfx}-${chosen}c`, chosen, arch, os, 0, warn);
}

export function resolveRunnerRate(labelOrPreset, customRates = null, baseline = DEFAULT_BASELINE) {
  const R = getDefaultGhaRates(baseline);
  const cMap = Object.create(null);
  if (isObj(customRates)) {
    for (const [k, v] of Object.entries(customRates)) {
      const lk = String(k).trim().toLowerCase();
      if (lk && isRate(v)) cMap[lk] = v;
    }
  }
  const rawList = Array.isArray(labelOrPreset)
    ? labelOrPreset
    : (labelOrPreset == null ? [] : [labelOrPreset]);
  const list = rawList.map((l) => sanitizeIdentifier(l, 120).toLowerCase()).filter(Boolean);
  const cKey = list.find((l) => l !== 'default_rate' && Object.hasOwn(cMap, l));
  const j = list.join(' ');
  const hint = sanitizeIdentifier(j, 60);
  const isArm = /(?:^|[-_\s])arm(?:64)?(?=$|[-_\s])/.test(j);
  const isXc = list.some((l) => l.startsWith('xcode-'));
  const c = Number(j.match(/(?:^|[-_\s])(\d{1,3})[-_]?(?:cores?|vcpus?|c)(?=$|[-_\s])/)?.[1] ?? 0) || null;
  const fin = (m) => (cKey !== undefined ? { ...m, rate: cMap[cKey], source: 'custom', warning: null } : m);

  if (list.includes('ec2-mac-m4-metal')) {
    return fin(mkRate(0.0205, 'hosted-default', 'ec2-mac-m4-metal', 14, 'arm64', 'macos', 24));
  }
  if (list.includes('self-hosted')) {
    const shOs = /macos|darwin/.test(j) ? 'macos' : (/windows|win32/.test(j) ? 'windows' : 'linux');
    return fin(mkRate(R.self_hosted_fee ?? 0, 'hosted-default', 'self-hosted', c ?? 2, isArm ? 'arm64' : 'x64', shOs));
  }

  const isMac = list.some((l) => H_MAC.test(l));
  const isWin = list.some((l) => H_WIN.test(l));
  const isGpu = list.some((l) => H_GPU.test(l));
  if (isMac || isWin || isGpu || list.some((l) => H_UBU.test(l) || H_LIN.test(l))) {
    if (isGpu || /(?:^|[-_\s])(?:gpu|t4)(?=$|[-_\s])/.test(j)) {
      const winG = isWin || /(?:^|[-_\s])windows(?=$|[-_\s])/.test(j);
      const rate = winG ? R.gpu_t4_windows_4 : R.gpu_t4_linux_4;
      const isStdT4 = c === 4 || (c === null && /(?:^|[-_\s])t4(?=$|[-_\s])/.test(j));
      const warn = isStdT4 ? null : `Unmatched GPU SKU "${hint}"; using min GPU rate $${rate}/min (pass --rates).`;
      const gpuPreset = winG ? 'gpu-t4-windows-4c' : 'gpu-t4-linux-4c';
      return fin(mkRate(rate, 'hosted-default', gpuPreset, c ?? 4, 'x64', winG ? 'windows' : 'linux', 0, warn));
    }
    if (isMac) {
      const std = isXc ? R.xcode_standard : R.macos_standard;
      const xl = isXc ? R.xcode_xlarge : R.macos_xlarge;
      const xlP = isXc ? 'xcode-27-xlarge' : 'macos-xlarge';
      const stdP = isXc ? 'xcode-27' : 'macos-26';
      if (/(?:^|[-_\s])(?:xl|xlarge|m2[-_]?pro)(?=$|[-_\s])/.test(j) || (c !== null && c >= 16)) {
        return fin(mkRate(xl, 'hosted-default', xlP, c ?? 8, 'arm64', 'macos'));
      }
      if (/(?:^|[-_\s])(?:large|l)(?=$|[-_\s])/.test(j)) {
        return fin(mkRate(R.macos_large, 'hosted-default', 'macos-large', c ?? 12, 'x64', 'macos'));
      }
      if (c !== null && c >= 8) {
        return fin(isArm || isXc
          ? mkRate(xl, 'hosted-default', xlP, c, 'arm64', 'macos')
          : mkRate(R.macos_large, 'hosted-default', 'macos-large', c, 'x64', 'macos'));
      }
      const macArch = /intel|macos-1[123]\b/.test(j) ? 'x64' : 'arm64';
      return fin(mkRate(std, 'hosted-default', stdP, c ?? 3, macArch, 'macos'));
    }
    if (isWin) {
      const std = isArm ? (c === 2 ? R.windows_arm64_2 : R.windows_11_arm_standard) : R.windows_x64_2;
      const stdP = isArm ? (c === 2 ? 'windows-arm-2c' : 'windows-11-arm') : 'windows-2c';
      const tier = isArm ? R.windows_arm64_larger : R.windows_x64_larger;
      return fin(pickTier(tier, c, std, stdP, isArm ? 'windows-arm' : 'windows', isArm ? 'arm64' : 'x64', 'windows', cMap, hint, isArm ? 'Win ARM64' : 'Win'));
    }
    if (list.includes('ubuntu-slim')) {
      return fin(mkRate(R.ubuntu_slim, 'hosted-default', 'ubuntu-slim', 1, 'x64', 'linux'));
    }
    if (isArm) {
      return fin(pickTier(R.linux_arm64_larger, c, R.linux_arm64_2, 'ubuntu-arm-2c', 'ubuntu-arm', 'arm64', 'linux', cMap, hint, 'Linux ARM64'));
    }
    return fin(pickTier(R.linux_x64_larger, c, R.linux_x64_2, 'ubuntu-2c', 'ubuntu', 'x64', 'linux', cMap, hint, 'Linux'));
  }

  if (cKey !== undefined) return mkRate(cMap[cKey], 'custom', null, c ?? 2, isArm ? 'arm64' : 'x64', 'linux');
  if (Object.hasOwn(cMap, 'default_rate')) {
    return mkRate(cMap.default_rate, 'custom', null, c ?? 2, isArm ? 'arm64' : 'x64', 'linux');
  }
  const fb = R.linux_x64_2 ?? 0.006;
  const warn = list.length ? `Unrecognized label "${hint}"; using $${fb}/min (pass --rates).` : null;
  return mkRate(fb, 'fallback-default', null, 2, 'x64', 'linux', 0, warn);
}
