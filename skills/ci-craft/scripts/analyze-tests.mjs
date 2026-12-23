#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Thin 100% backward-compatible CLI & ESM re-export wrapper over ./lib/test-parsers.mjs.

import { isMainModule } from './lib/stats.mjs';
import {
  ANALYZE_USAGE,
  analyzeTestReports,
  decodeReportText,
  formatCompact,
  formatMd,
  parseCtrfJson,
  parseGoTestJson,
  parseJunitXml,
  parsePlaywrightJson,
  parseTrxXml,
  parseVitestJson,
  runAnalyzeCli,
} from './lib/test-parsers.mjs';

export {
  ANALYZE_USAGE,
  analyzeTestReports,
  decodeReportText,
  formatCompact,
  formatMd,
  parseCtrfJson,
  parseGoTestJson,
  parseJunitXml,
  parsePlaywrightJson,
  parseTrxXml,
  parseVitestJson,
  runAnalyzeCli,
};

if (isMainModule(import.meta.url)) {
  const exitCode = runAnalyzeCli();
  if (exitCode !== 0) process.exit(exitCode);
}
