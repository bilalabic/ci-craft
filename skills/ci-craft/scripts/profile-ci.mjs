#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Thin 100% backward-compatible CLI & ESM re-export wrapper over ./lib/profiler.mjs.

import { isMainModule } from './lib/stats.mjs';
import {
  PROFILE_USAGE,
  billWholeMinutes,
  detectPlatform,
  fetchLiveGha,
  fetchLiveGitLab,
  formatCompact,
  formatMd,
  matchCheck,
  normalizeRates,
  profileTrace,
  resolveGhaRate,
  runProfileCli,
} from './lib/profiler.mjs';

export {
  PROFILE_USAGE,
  billWholeMinutes,
  detectPlatform,
  fetchLiveGha,
  fetchLiveGitLab,
  formatCompact,
  formatMd,
  matchCheck,
  normalizeRates,
  profileTrace,
  resolveGhaRate,
  runProfileCli,
};

if (isMainModule(import.meta.url)) {
  const exitCode = runProfileCli();
  if (exitCode !== 0) process.exit(exitCode);
}
