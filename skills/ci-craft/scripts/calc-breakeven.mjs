#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Thin 100% backward-compatible CLI & ESM re-export wrapper over ./lib/calculators.mjs.

import { isMainModule } from './lib/stats.mjs';
import {
  CALC_USAGE,
  billWholeMinutes,
  calcBench,
  calcCache,
  calcFlake,
  calcRunner,
  calcSplit,
  formatCompact,
  formatMd,
  resolveRunnerPreset,
  runCalcCli,
  verifyReport,
} from './lib/calculators.mjs';

export {
  CALC_USAGE,
  billWholeMinutes,
  calcBench,
  calcCache,
  calcFlake,
  calcRunner,
  calcSplit,
  formatCompact,
  formatMd,
  resolveRunnerPreset,
  runCalcCli,
  verifyReport,
};

if (isMainModule(import.meta.url)) {
  const exitCode = runCalcCli();
  if (exitCode !== 0) process.exit(exitCode);
}
