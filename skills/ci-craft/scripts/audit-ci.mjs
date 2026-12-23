#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Thin 100% backward-compatible CLI & ESM re-export wrapper over ./lib/audit-engine.mjs.

import {
  AUDIT_USAGE,
  RULES,
  auditRepo,
  detectTools,
  formatCompact,
  formatMd,
  formatSarif,
  lintCompositeAction,
  lintGhaWorkflow,
  lintGitLabCi,
  runAuditCli,
  runAuditCliAsync,
  stripComment,
} from './lib/audit-engine.mjs';
import { isMainModule } from './lib/stats.mjs';

export {
  AUDIT_USAGE,
  RULES,
  auditRepo,
  detectTools,
  formatCompact,
  formatMd,
  formatSarif,
  lintCompositeAction,
  lintGhaWorkflow,
  lintGitLabCi,
  runAuditCli,
  runAuditCliAsync,
  stripComment,
};

if (isMainModule(import.meta.url)) {
  const exitCode = await runAuditCliAsync();
  if (exitCode !== 0) process.exit(exitCode);
}
