// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Multi-hop intra-step, cross-step, cross-job & cross-file taint dataflow analyzer.

import {
  classifyDirectUntrustedExpr, extractEnvRefs, extractGhaExpressions,
  extractGithubFileWrites, extractInputsRefs, extractMatrixRefs,
  extractNeedsOutputRefs, extractShellEnvReads, extractStepOutputRefs,
  hasPrHeadRef, normalizeExprPath,
} from './expr-gha.mjs';
import { sanitizeIdentifier } from './stats.mjs';
import { lineOfOffset } from './yaml-lite.mjs';

const MAX_CALL_DEPTH = 8;

const AI_AGENT_REPOS = [
  'anthropics/claude-code-action',
  'anthropics/claude-code-base-action',
  'google-github-actions/run-gemini-cli',
  'openai/codex-action',
];

const AI_PROMPT_KEYS = [
  'prompt', 'direct_prompt', 'custom_instructions',
  'claude_args', 'additional_args', 'settings',
  'system_prompt', 'instructions',
];

const TOJSON_EVENT_RE = new RegExp([
  '\\btojson\\s*\\(\\s*(github\\.event(?:\\.(?:',
  'pull_request|issue|comment|review|review_comment|discussion|',
  'discussion_comment|head_commit|commits|release|workflow_run|client_payload',
  '))?)\\s*\\)',
].join(''), 'i');

const EVENT_PATH_FIELD_RE = new RegExp([
  'GITHUB_EVENT_PATH[^\\n]*(?:pull_request\\.(?:title|body|head)|',
  'comment\\.body|issue\\.(?:title|body)|review\\.body|discussion\\.(?:title|body)|',
  'head_commit\\.message|client_payload)',
].join(''), 'i');

const GH_SCRIPT_SET_OUTPUT_RE = new RegExp([
  'core\\.setOutput\\s*\\(\\s*[\'"]([A-Za-z0-9_-]+)[\'"]\\s*,\\s*([^;\\n]+)',
].join(''), 'g');

const GH_SCRIPT_UNTRUSTED_PAYLOAD_RE = new RegExp([
  'context\\.payload\\.(?:pull_request\\.(?:title|body|head)|',
  'issue\\.(?:title|body)|comment\\.body|review\\.body|review_comment\\.body|',
  'discussion\\.(?:title|body)|head_commit\\.message|client_payload)',
].join(''), 'i');

const isRepoMatch = (repo, target) => repo === target || (typeof repo === 'string' && repo.startsWith(`${target}/`));

function makeTaintFact({
  kind = 'event_untrusted',
  source,
  isPrHead = false,
  originKind = 'direct',
  file,
  line,
  label,
}) {
  return {
    kind,
    source,
    isPrHead: Boolean(isPrHead),
    originKind,
    hasEnvHop: originKind === 'env',
    hasStepOutputHop: originKind === 'step_output',
    hasNeedsOutputHop: originKind === 'needs_output',
    hasCallInputHop: originKind === 'call_input',
    hasGithubEnvHop: originKind === 'github_env',
    flow: [{ file, line: line || 1, label }],
  };
}

function appendHop(fact, hop, flags = {}) {
  const prev = fact.flow.at(-1);
  const sameSpot = prev && prev.file === hop.file && prev.line === hop.line && prev.label === hop.label;
  return {
    ...fact,
    originKind: flags.originKind ?? fact.originKind,
    isPrHead: Boolean(fact.isPrHead || flags.isPrHead),
    hasEnvHop: Boolean(fact.hasEnvHop || flags.hasEnvHop),
    hasStepOutputHop: Boolean(fact.hasStepOutputHop || flags.hasStepOutputHop),
    hasNeedsOutputHop: Boolean(fact.hasNeedsOutputHop || flags.hasNeedsOutputHop),
    hasCallInputHop: Boolean(fact.hasCallInputHop || flags.hasCallInputHop),
    hasGithubEnvHop: Boolean(fact.hasGithubEnvHop || flags.hasGithubEnvHop),
    flow: sameSpot ? [...fact.flow] : [...fact.flow, { file: hop.file, line: hop.line || 1, label: hop.label }],
  };
}

const isPropagatedFact = (f) => Boolean(
  f && (f.hasStepOutputHop || f.hasNeedsOutputHop || f.hasCallInputHop || f.hasGithubEnvHop || f.hasEnvHop),
);

function selectShellSinkRuleId(fact) {
  if (fact.hasCallInputHop) return 'GHA-TAINT-CALL-INPUT';
  if (fact.hasNeedsOutputHop) return 'GHA-TAINT-NEEDS-OUTPUT';
  if (fact.hasStepOutputHop || fact.hasGithubEnvHop || fact.hasEnvHop) return 'GHA-TAINT-STEP-OUTPUT';
  return 'GHA-EXPR-INJECTION';
}

function evalSingleExprTaint(expr, state, file) {
  for (const sr of extractStepOutputRefs(expr.inner)) {
    const exact = state.stepOutputs.get(`${sr.stepId}.${sr.outputName}`);
    const wild = sr.outputName === '*' ? state.stepOutputs.get(`${sr.stepId}.*`) : state.stepOutputs.get(`${sr.stepId}.*`);
    const hit = exact ?? wild;
    if (hit) {
      return appendHop(
        hit,
        { file, line: expr.line, label: `read steps.${sr.stepId}.outputs.${sr.outputName}` },
        { originKind: 'step_output', hasStepOutputHop: true },
      );
    }
  }

  for (const nr of extractNeedsOutputRefs(expr.inner)) {
    const exact = state.needsOutputs.get(`${nr.jobId}.${nr.outputName}`);
    const wild = state.needsOutputs.get(`${nr.jobId}.*`);
    const hit = exact ?? wild;
    if (hit) {
      return appendHop(
        hit,
        { file, line: expr.line, label: `read needs.${nr.jobId}.outputs.${nr.outputName}` },
        { originKind: 'needs_output', hasNeedsOutputHop: true },
      );
    }
  }

  for (const envKey of extractEnvRefs(expr.inner)) {
    const hit = state.envTaint.get(envKey);
    if (hit) {
      return appendHop(
        hit,
        { file, line: expr.line, label: `read env.${envKey}` },
        { hasEnvHop: true },
      );
    }
  }

  for (const matKey of extractMatrixRefs(expr.inner)) {
    const hit = state.matrixTaint.get(matKey) ?? state.matrixTaint.get('*');
    if (hit) {
      return appendHop(
        hit,
        { file, line: expr.line, label: `read matrix.${matKey}` },
        { hasNeedsOutputHop: hit.hasNeedsOutputHop },
      );
    }
  }

  for (const inKey of extractInputsRefs(expr.inner)) {
    if (state.inputTaint.has(inKey)) {
      const hit = state.inputTaint.get(inKey);
      if (!hit) continue;
      return appendHop(
        hit,
        { file, line: expr.line, label: `read inputs.${inKey}` },
        { originKind: 'call_input', hasCallInputHop: true },
      );
    }
    if (state.defaultUntrustedInputs) {
      return makeTaintFact({
        kind: 'untrusted_input',
        source: `inputs.${inKey}`,
        isPrHead: false,
        originKind: state.isCallContext ? 'call_input' : 'direct',
        file,
        line: expr.line,
        label: `source inputs.${inKey}`,
      });
    }
  }

  const direct = classifyDirectUntrustedExpr(expr.inner, {
    triggerSet: null,
    isComposite: false,
  });
  if (direct) {
    return makeTaintFact({
      kind: direct.isPrHead ? 'pr_head_ref' : direct.kind,
      source: direct.source,
      isPrHead: direct.isPrHead,
      originKind: 'direct',
      file,
      line: expr.line,
      label: `source ${direct.source}`,
    });
  }

  const normStr = normalizeExprPath(expr.inner).lower;
  const tjMatch = normStr.match(TOJSON_EVENT_RE);
  if (tjMatch) {
    return makeTaintFact({
      kind: 'event_untrusted',
      source: tjMatch[1],
      isPrHead: /pull_request|workflow_run/.test(tjMatch[1]),
      originKind: 'direct',
      file,
      line: expr.line,
      label: `source toJSON(${tjMatch[1]})`,
    });
  }

  if (hasPrHeadRef(expr.inner)) {
    return makeTaintFact({
      kind: 'pr_head_ref',
      source: 'github.head_ref',
      isPrHead: true,
      originKind: 'direct',
      file,
      line: expr.line,
      label: `source ${expr.normalized}`,
    });
  }

  return null;
}

function evalScalarExprHits(scalarNode, state, file) {
  if (!scalarNode) return [];
  const hits = [];
  for (const expr of extractGhaExpressions(scalarNode)) {
    const fact = evalSingleExprTaint(expr, state, file);
    if (fact) hits.push({ expr, fact, line: expr.line });
  }
  return hits;
}

function evalTextOrShellTaint(text, baseNode, baseOffset, state, localVars, file) {
  if (!text) return null;
  for (const expr of extractGhaExpressions(text)) {
    const line = baseNode ? lineOfOffset(baseNode, baseOffset + expr.offset) : expr.line;
    const fact = evalSingleExprTaint({ ...expr, line }, state, file);
    if (fact) return fact;
  }
  for (const varName of extractShellEnvReads(text)) {
    const hit = localVars?.get(varName) ?? state.envTaint.get(varName);
    if (hit) return hit;
  }
  if (EVENT_PATH_FIELD_RE.test(text)) {
    const line = baseNode ? lineOfOffset(baseNode, baseOffset) : 1;
    return makeTaintFact({
      kind: 'event_untrusted',
      source: 'GITHUB_EVENT_PATH',
      isPrHead: /pull_request\.head/i.test(text),
      originKind: 'env',
      file,
      line,
      label: 'source $GITHUB_EVENT_PATH payload',
    });
  }
  return null;
}

function collectIntraStepShellVars(scriptText, runNode, state, file) {
  const localVars = new Map();
  let pos = 0;
  for (const rawLine of scriptText.split('\n')) {
    const lineOffset = pos;
    pos += rawLine.length + 1;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed[0] === '#' || /GITHUB_(?:OUTPUT|ENV|PATH)/.test(trimmed)) continue;
    const assign = trimmed.match(/^(?:export\s+|local\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!assign) continue;
    const [, lhs, rhs] = assign;
    const fact = evalTextOrShellTaint(rhs, runNode, lineOffset, state, localVars, file);
    if (fact) {
      const ln = runNode ? lineOfOffset(runNode, lineOffset) : 1;
      localVars.set(lhs, appendHop(fact, { file, line: ln, label: `shell ${lhs}=...` }, { hasEnvHop: true }));
    }
  }
  return localVars;
}

function findShellDynamicExecSinks(scriptText, runNode, state, localVars, file, emit) {
  let pos = 0;
  for (const rawLine of scriptText.split('\n')) {
    const lineOffset = pos;
    pos += rawLine.length + 1;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed[0] === '#') continue;

    const evalMatch = trimmed.match(/(?:^|[;&|]\s*)eval\s+([^\n;#]+)/);
    const shMatch = trimmed.match(/(?:^|[;&|]\s*)(?:ba|z|da|a|k)?sh\s+-[A-Za-z]*c\s+([^\n;#]+)/);
    const cmdArg = evalMatch ? evalMatch[1].trim() : (shMatch ? shMatch[1].trim() : null);
    if (!cmdArg) continue;
    if (shMatch && cmdArg.startsWith("'") && !cmdArg.slice(1).includes("'")) continue;

    const cmdSub = shMatch && cmdArg.startsWith('"')
      ? (cmdArg.match(/^"((?:\\.|[^"\\])*)"/)?.[1] ?? cmdArg)
      : cmdArg;

    for (const varName of extractShellEnvReads(cmdSub)) {
      const fact = localVars.get(varName) ?? state.envTaint.get(varName);
      if (!fact) continue;
      const ln = runNode ? lineOfOffset(runNode, lineOffset) : 1;
      const sinkKind = evalMatch ? 'eval' : 'sh -c';
      const fullFact = appendHop(fact, { file, line: ln, label: `sink ${sinkKind} "$${varName}"` });
      emit({
        id: 'GHA-ENV-SHELL-EXEC',
        severity: 'high',
        file,
        line: ln,
        message: `Tainted variable \`$${varName}\` (from \`${fact.source}\`) executed dynamically via \`${sinkKind}\`.`,
        remediation: 'Pass untrusted values as positional args (`bash -c \'cmd "$1"\' _ "$VAR"`), not code.',
        flow: fullFact.flow,
      });
    }
  }
}

const escRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isSafeDynamicGithubEnvWrite(write, scriptText) {
  if (write.target !== 'GITHUB_ENV' || !write.isHeredoc || !write.delimiter) return false;
  const isStaticWord = /^(?:EOF|EOT|END|DELIM|HEREDOC|MARKER)$/i.test(write.delimiter);
  const dynAssignRe = new RegExp(`\\b${escRegex(write.delimiter)}=\\$\\((?:openssl|uuidgen|mktemp|dd|head)`);
  const hasDynamicDelim = /\$(?:\(|[A-Za-z_{])/.test(write.delimiter)
    || (!isStaticWord && dynAssignRe.test(scriptText));
  if (!hasDynamicDelim || scriptText.includes('${{')) return false;
  const lines = scriptText.slice(write.offset).split('\n');
  if (/^\s*cat\b/.test(lines[0] ?? '')) {
    return /^[A-Za-z_][A-Za-z0-9_-]*<</.test((lines[1] ?? '').trim());
  }
  return true;
}

function processStepRun(step, state, file, opts, emit) {
  if (!step.runNode || !step.run) return;
  const script = step.run;
  const runNode = step.runNode;

  for (const hit of evalScalarExprHits(runNode, state, file)) {
    const propagated = isPropagatedFact(hit.fact) || state.isCallContext;
    if (!propagated && !opts.includeDirectExpr) continue;
    const ruleId = selectShellSinkRuleId(hit.fact);
    const fullFact = appendHop(hit.fact, { file, line: hit.line, label: `sink run: ${hit.expr.raw}` });
    emit({
      id: ruleId,
      severity: 'critical',
      file,
      line: hit.line,
      message: `Tainted \`${hit.expr.normalized}\` (from \`${hit.fact.source}\`) interpolated directly into \`run:\`.`,
      remediation: 'Bind the value to step `env:` and reference it as a double-quoted shell variable (`"$VAR"`).',
      flow: fullFact.flow,
    });
  }

  const localVars = collectIntraStepShellVars(script, runNode, state, file);
  findShellDynamicExecSinks(script, runNode, state, localVars, file, emit);

  const writes = extractGithubFileWrites(script);
  for (const w of writes) {
    const writeLine = lineOfOffset(runNode, w.offset);
    const valFact = evalTextOrShellTaint(w.valueSpan, runNode, w.offset, state, localVars, file);
    if (!valFact) continue;

    if (w.target === 'GITHUB_OUTPUT') {
      const outKey = w.key || '*';
      const stepKey = step.id ? `${step.id}.${outKey}` : null;
      if (stepKey) {
        const nextFact = appendHop(
          valFact,
          { file, line: writeLine, label: `$GITHUB_OUTPUT ${step.id}.outputs.${outKey}` },
          { originKind: 'step_output', hasStepOutputHop: true },
        );
        state.stepOutputs.set(stepKey, nextFact);
        state.stepOutputs.set(`${step.id}.*`, nextFact);
      }
    } else if (w.target === 'GITHUB_ENV' || w.target === 'GITHUB_PATH') {
      if (w.target === 'GITHUB_ENV' && w.key) {
        const persisted = appendHop(
          valFact,
          { file, line: writeLine, label: `$GITHUB_ENV env.${w.key}` },
          { originKind: 'github_env', hasGithubEnvHop: true, hasEnvHop: true },
        );
        state.jobEnvTaint.set(w.key, persisted);
        state.envTaint.set(w.key, persisted);
      }
      if (!isSafeDynamicGithubEnvWrite(w, script)) {
        const fullFact = appendHop(valFact, {
          file, line: writeLine, label: `sink $${w.target}${w.key ? ` (${w.key})` : ''}`,
        });
        emit({
          id: 'GHA-GITHUB-ENV-INJECTION',
          severity: 'high',
          file,
          line: writeLine,
          message: `Untrusted value from \`${valFact.source}\` written to \`$${w.target}\` without random delimiter.`,
          remediation: 'Use a random heredoc delimiter (`EOF_$(openssl rand -hex 16)`) or avoid `$GITHUB_ENV`.',
          flow: fullFact.flow,
        });
      }
    }
  }

  if (state.effPrTarget && /\bgit\s+(?:checkout|fetch)\b/i.test(script)) {
    const gitFact = evalTextOrShellTaint(script, runNode, 0, state, localVars, file);
    if (gitFact && (isPropagatedFact(gitFact) || state.isCompositeContext || state.isCallContext)) {
      const fullFact = appendHop(gitFact, { file, line: step.runLine ?? step.line, label: 'sink git checkout/fetch' });
      emit({
        id: 'GHA-PULL-REQUEST-TARGET',
        severity: 'critical',
        file,
        line: step.runLine ?? step.line,
        message: `Privileged \`pull_request_target\`/\`workflow_run\` context checks out tainted ref from \`${gitFact.source}\`.`,
        remediation: 'Do not check out untrusted PR head refs inside privileged triggers.',
        flow: fullFact.flow,
      });
    }
  }
}

function checkAiAgentActionSinks(step, repo, state, file, opts, emit) {
  let promptHit = false;
  for (const key of AI_PROMPT_KEYS) {
    const valNode = step.with.get(key);
    if (!valNode) continue;

    for (const hit of evalScalarExprHits(valNode, state, file)) {
      const propagated = isPropagatedFact(hit.fact) || state.isCallContext || key === 'claude_args' || key === 'additional_args';
      if (!propagated && !opts.includeDirectExpr) continue;
      promptHit = true;
      const fullFact = appendHop(hit.fact, { file, line: hit.line, label: `sink ${repo} with.${key}` });
      emit({
        id: 'GHA-TAINT-AI-PROMPT',
        severity: 'high',
        file,
        line: hit.line,
        message: `Tainted data from \`${hit.fact.source}\` flows into \`${repo}\` \`with.${key}\` (prompt injection).`,
        remediation: 'Sanitize untrusted text, restrict tools to read-only, and gate on `author_association`.',
        flow: fullFact.flow,
      });
    }

    for (const varName of extractShellEnvReads(valNode.value)) {
      const envFact = state.envTaint.get(varName);
      if (!envFact) continue;
      promptHit = true;
      const ln = valNode.line || step.usesLine || step.line;
      const fullFact = appendHop(envFact, { file, line: ln, label: `sink ${repo} with.${key} ($${varName})` });
      const msg = `Env-routed \`$${varName}\` (from \`${envFact.source}\`) expands into \`${repo}\` \`with.${key}\`.`;
      emit({
        id: 'GHA-TAINT-AI-PROMPT',
        severity: 'high',
        file,
        line: ln,
        message: msg,
        remediation: 'Avoid feeding untrusted event text into LLM prompts; drop write perms and gate actors.',
        flow: fullFact.flow,
      });
    }
  }

  if (!promptHit && isRepoMatch(repo, 'google-github-actions/run-gemini-cli') && state.hasWritePerm) {
    for (const [varName, envFact] of state.envTaint.entries()) {
      if (!isPropagatedFact(envFact) && !opts.includeDirectExpr) continue;
      const ln = step.usesLine || step.line;
      const fullFact = appendHop(envFact, { file, line: ln, label: `sink ${repo} env.${varName} (write-perm triage)` });
      const msg = `Propagated untrusted env \`${varName}\` (\`${envFact.source}\`) exposed to \`${repo}\` with write perms.`;
      emit({
        id: 'GHA-TAINT-AI-PROMPT',
        severity: 'high',
        file,
        line: ln,
        message: msg,
        remediation: 'Remove untrusted data from `run-gemini-cli` env and restrict permissions to read-only.',
        flow: fullFact.flow,
      });
      break;
    }
  }
}

function checkBuiltinActionSinks(step, state, file, opts, emit) {
  const pu = step.parsedUses;
  if (!pu || pu.isLocal || pu.isDocker || !pu.repo) return;
  const repo = pu.repo;

  if (isRepoMatch(repo, 'actions/github-script')) {
    const scriptNode = step.with.get('script');
    if (scriptNode) {
      for (const hit of evalScalarExprHits(scriptNode, state, file)) {
        const propagated = isPropagatedFact(hit.fact) || state.isCallContext;
        if (!propagated && !opts.includeDirectExpr) continue;
        const ruleId = selectShellSinkRuleId(hit.fact);
        const fullFact = appendHop(hit.fact, { file, line: hit.line, label: 'sink github-script with.script' });
        emit({
          id: ruleId,
          severity: 'critical',
          file,
          line: hit.line,
          message: `Tainted \`${hit.expr.normalized}\` (from \`${hit.fact.source}\`) interpolated into \`github-script\`.`,
          remediation: 'Pass tainted values via step `env:` and read them from the environment inside JavaScript.',
          flow: fullFact.flow,
        });
      }
      if (step.id) {
        GH_SCRIPT_SET_OUTPUT_RE.lastIndex = 0;
        for (let m; (m = GH_SCRIPT_SET_OUTPUT_RE.exec(scriptNode.value)) !== null;) {
          const outKey = m[1], rhs = m[2];
          if (GH_SCRIPT_UNTRUSTED_PAYLOAD_RE.test(rhs)) {
            const ln = lineOfOffset(scriptNode, m.index);
            const fact = makeTaintFact({
              kind: 'event_untrusted',
              source: 'context.payload',
              isPrHead: /pull_request\.head/i.test(rhs),
              originKind: 'step_output',
              file,
              line: ln,
              label: `github-script setOutput('${outKey}')`,
            });
            state.stepOutputs.set(`${step.id}.${outKey}`, fact);
            state.stepOutputs.set(`${step.id}.*`, fact);
          }
        }
      }
    }
  }

  if (isRepoMatch(repo, 'actions/checkout')) {
    const refNode = step.with.get('ref');
    if (refNode && (state.effPrTarget || (state.effIssueComment && !state.hasAuthGuard))) {
      for (const hit of evalScalarExprHits(refNode, state, file)) {
        const isCrossContext = isPropagatedFact(hit.fact) || state.isCompositeContext || state.isCallContext;
        if (!isCrossContext && !opts.includeDirectExpr) continue;
        const ln = refNode.line || step.usesLine || step.line;
        const ruleId = state.effPrTarget ? 'GHA-PULL-REQUEST-TARGET' : 'GHA-ISSUE-COMMENT-UNSAFE';
        const sev = state.effPrTarget ? 'critical' : 'high';
        const fullFact = appendHop(hit.fact, { file, line: ln, label: 'sink actions/checkout with.ref' });
        emit({
          id: ruleId,
          severity: sev,
          file,
          line: ln,
          message: `Privileged workflow checks out tainted ref \`${hit.expr.normalized}\` (from \`${hit.fact.source}\`).`,
          remediation: 'Never check out untrusted PR refs under `pull_request_target` or unguarded `issue_comment`.',
          flow: fullFact.flow,
        });
      }
    }
  }

  if (AI_AGENT_REPOS.some((a) => isRepoMatch(repo, a))) {
    checkAiAgentActionSinks(step, repo, state, file, opts, emit);
  }
}

function resolveCompositeByLocalUses(repoGraph, localPath) {
  const clean = String(localPath ?? '').replace(/^\.\//, '').replace(/\/+$/, '');
  for (const cand of [clean, `${clean}/action.yml`, `${clean}/action.yaml`]) {
    if (repoGraph.composites.has(cand)) return repoGraph.composites.get(cand);
  }
  return null;
}

function analyzeCompositeInvocation(comp, callerState, stepWithMap, callerFile, ctx, callStack) {
  if (!comp?.isComposite || callStack.length >= MAX_CALL_DEPTH || callStack.includes(comp.file)) {
    return new Map();
  }
  const inputTaint = new Map();
  for (const [inKey, inSpec] of comp.inputs.entries()) {
    const argNode = stepWithMap?.get(inKey) ?? null;
    if (argNode && callerState) {
      const hits = evalScalarExprHits(argNode, callerState, callerFile);
      if (hits.length > 0) {
        inputTaint.set(inKey, appendHop(
          hits[0].fact,
          { file: comp.file, line: inSpec.line, label: `composite inputs.${inKey}` },
          { originKind: 'call_input', hasCallInputHop: true },
        ));
      } else inputTaint.set(inKey, null);
    } else if (!callerState) {
      inputTaint.set(inKey, makeTaintFact({
        kind: 'untrusted_input',
        source: `inputs.${inKey}`,
        isPrHead: false,
        originKind: 'direct',
        file: comp.file,
        line: inSpec.line,
        label: `source inputs.${inKey}`,
      }));
    } else {
      inputTaint.set(inKey, null);
    }
  }
  if (stepWithMap && callerState) {
    for (const [argKey, argNode] of stepWithMap.entries()) {
      if (inputTaint.has(argKey)) continue;
      const hits = evalScalarExprHits(argNode, callerState, callerFile);
      if (hits.length > 0) {
        inputTaint.set(argKey, appendHop(
          hits[0].fact,
          { file: comp.file, line: comp.line, label: `composite inputs.${argKey}` },
          { originKind: 'call_input', hasCallInputHop: true },
        ));
      }
    }
  }

  const jobEnvTaint = new Map();
  const stepOutputs = new Map();

  for (const cStep of comp.steps) {
    const stepAuth = Boolean(callerState?.hasAuthGuard || (cStep.ifRaw && /\bauthor_association\b/i.test(cStep.ifRaw)));
    const envTaint = new Map(jobEnvTaint);
    const preState = {
      stepOutputs,
      needsOutputs: new Map(),
      jobEnvTaint,
      envTaint,
      matrixTaint: new Map(),
      inputTaint,
      defaultUntrustedInputs: !callerState,
      isCompositeContext: true,
      isCallContext: Boolean(callerState),
      effPrTarget: Boolean(callerState?.effPrTarget),
      effIssueComment: Boolean(callerState?.effIssueComment),
      hasWritePerm: Boolean(callerState?.hasWritePerm),
      hasAuthGuard: stepAuth,
    };

    for (const [ek, evNode] of cStep.env.entries()) {
      const hits = evalScalarExprHits(evNode, preState, comp.file);
      if (hits.length > 0) {
        envTaint.set(ek, appendHop(
          hits[0].fact,
          { file: comp.file, line: evNode.line, label: `env.${ek}` },
          { originKind: hits[0].fact.originKind === 'direct' ? 'env' : hits[0].fact.originKind, hasEnvHop: true },
        ));
      }
    }

    if (cStep.run !== null) {
      processStepRun(cStep, preState, comp.file, ctx.opts, ctx.emit);
    }
    if (cStep.parsedUses?.isLocal) {
      const nested = resolveCompositeByLocalUses(ctx.repoGraph, cStep.parsedUses.localPath);
      if (nested) {
        const nestedOut = analyzeCompositeInvocation(
          nested, preState, cStep.with, comp.file, ctx, [...callStack, comp.file],
        );
        if (cStep.id) {
          for (const [ok, ofact] of nestedOut.entries()) {
            stepOutputs.set(`${cStep.id}.${ok}`, ofact);
            stepOutputs.set(`${cStep.id}.*`, ofact);
          }
        }
      }
    } else if (cStep.uses !== null) {
      checkBuiltinActionSinks(cStep, preState, comp.file, ctx.opts, ctx.emit);
    }
  }

  const outMap = new Map();
  const endState = {
    stepOutputs, needsOutputs: new Map(), jobEnvTaint, envTaint: jobEnvTaint,
    matrixTaint: new Map(), inputTaint, defaultUntrustedInputs: !callerState,
    isCompositeContext: true, isCallContext: Boolean(callerState),
  };
  for (const [outKey, outSpec] of comp.outputs.entries()) {
    if (!outSpec.valueNode) continue;
    const hits = evalScalarExprHits(outSpec.valueNode, endState, comp.file);
    if (hits.length > 0) {
      outMap.set(outKey, appendHop(
        hits[0].fact,
        { file: comp.file, line: outSpec.line, label: `composite outputs.${outKey}` },
        { hasStepOutputHop: true },
      ));
    }
  }
  return outMap;
}

function buildWorkflowInputTaint(wf, callBinding) {
  const inputTaint = new Map();
  const wfCallTrig = wf.triggers.get('workflow_call');
  const wfDispTrig = wf.triggers.get('workflow_dispatch');

  if (callBinding?.inputTaint) {
    for (const [k, v] of callBinding.inputTaint.entries()) inputTaint.set(k, v);
  } else if (wfCallTrig && !callBinding?.skipStandaloneInputs) {
    for (const [inKey, inSpec] of wfCallTrig.inputs.entries()) {
      if (inSpec.type === 'boolean' || inSpec.type === 'number') continue;
      inputTaint.set(inKey, makeTaintFact({
        kind: 'untrusted_input', source: `inputs.${inKey}`, isPrHead: false,
        originKind: 'call_input', file: wf.file, line: inSpec.line,
        label: `workflow_call inputs.${inKey}`,
      }));
    }
  }
  if (wfDispTrig) {
    for (const [inKey, inSpec] of wfDispTrig.inputs.entries()) {
      if (inSpec.type === 'boolean' || inSpec.type === 'number' || inputTaint.has(inKey)) continue;
      inputTaint.set(inKey, makeTaintFact({
        kind: 'untrusted_input', source: `inputs.${inKey}`, isPrHead: false,
        originKind: 'direct', file: wf.file, line: inSpec.line,
        label: `workflow_dispatch inputs.${inKey}`,
      }));
    }
  }
  return inputTaint;
}

function invokeLocalReusableJob(wf, job, preJobState, jobFlags, ctx, callStack) {
  const calleeWf = ctx.repoGraph.workflows.get(job.reusableTarget.localPath);
  if (!calleeWf) return null;
  const calleeInputs = new Map();
  const calleeCallTrig = calleeWf.triggers.get('workflow_call');
  for (const [wk, wNode] of job.with.entries()) {
    const hits = evalScalarExprHits(wNode, preJobState, wf.file);
    if (hits.length > 0) {
      const defLine = calleeCallTrig?.inputs.get(wk)?.line ?? calleeWf.line;
      const callFact = appendHop(
        hits[0].fact,
        { file: wf.file, line: wNode.line, label: `call with.${wk}` },
        { originKind: 'call_input', hasCallInputHop: true },
      );
      calleeInputs.set(wk, appendHop(
        callFact,
        { file: calleeWf.file, line: defLine, label: `workflow_call inputs.${wk}` },
        { originKind: 'call_input', hasCallInputHop: true },
      ));
    } else calleeInputs.set(wk, null);
  }
  const calleeJobOuts = analyzeWorkflowInstance(
    calleeWf,
    {
      fromCaller: true,
      inputTaint: calleeInputs,
      effPrTarget: jobFlags.effPrTarget,
      effIssueComment: jobFlags.effIssueComment,
      hasWritePerm: Boolean(jobFlags.hasWritePerm || calleeWf.permissions?.hasWrite),
      hasAuthGuard: jobFlags.jobAuthGuard,
    },
    ctx,
    [...callStack, wf.file],
  );
  const mappedOut = new Map();
  if (calleeCallTrig) {
    for (const [outName, outSpec] of calleeCallTrig.outputs.entries()) {
      for (const ex of outSpec.exprs) {
        const jm = ex.normalized.match(/(?:^|[^A-Za-z0-9_.-])jobs\.([A-Za-z0-9_-]+)\.outputs\.([A-Za-z0-9_-]+)/i);
        const cFact = jm ? calleeJobOuts.get(jm[1])?.get(jm[2]) : null;
        if (cFact) {
          mappedOut.set(outName, appendHop(
            cFact,
            { file: calleeWf.file, line: outSpec.line, label: `workflow_call outputs.${outName}` },
            { hasNeedsOutputHop: true },
          ));
        }
      }
    }
  }
  return mappedOut;
}

function populateJobMatrixTaint(job, preJobState, file, matrixTaint) {
  const mat = job.strategy?.matrix;
  if (!mat) return;
  for (const ex of mat.dynamicExprs) {
    const fact = evalSingleExprTaint(ex, preJobState, file);
    if (fact) {
      matrixTaint.set('*', fact);
      for (const dim of mat.dimensions.keys()) matrixTaint.set(dim, fact);
    }
  }
  for (const [dim, items] of mat.dimensions.entries()) {
    for (const it of items) {
      if (!it.node) continue;
      const hits = evalScalarExprHits(it.node, preJobState, file);
      if (hits.length > 0) matrixTaint.set(dim, hits[0].fact);
    }
  }
}

function analyzeJobStepsAndOutputs(wf, job, preJobState, wfEnvTaint, jobFlags, ctx, callStack) {
  const { isCallContext, effPrTarget, effIssueComment, hasWritePerm, jobAuthGuard } = jobFlags;
  const { needsOutputs, matrixTaint, inputTaint } = preJobState;
  const jobEnvTaint = new Map(wfEnvTaint);
  for (const [ek, evNode] of job.env.entries()) {
    const hits = evalScalarExprHits(evNode, { ...preJobState, envTaint: jobEnvTaint }, wf.file);
    if (hits.length > 0) {
      const orig = hits[0].fact.originKind === 'direct' ? 'env' : hits[0].fact.originKind;
      jobEnvTaint.set(ek, appendHop(
        hits[0].fact,
        { file: wf.file, line: evNode.line, label: `job env.${ek}` },
        { originKind: orig, hasEnvHop: true },
      ));
    }
  }

  const stepOutputs = new Map();
  for (const step of job.steps) {
    const stepAuth = Boolean(jobAuthGuard || (step.ifRaw && /\bauthor_association\b/i.test(step.ifRaw)));
    const envTaint = new Map(jobEnvTaint);
    const stepState = {
      stepOutputs, needsOutputs, jobEnvTaint, envTaint, matrixTaint, inputTaint,
      defaultUntrustedInputs: false, isCompositeContext: false, isCallContext,
      effPrTarget, effIssueComment, hasWritePerm, hasAuthGuard: stepAuth,
    };

    for (const [ek, evNode] of step.env.entries()) {
      const hits = evalScalarExprHits(evNode, stepState, wf.file);
      if (hits.length > 0) {
        const orig = hits[0].fact.originKind === 'direct' ? 'env' : hits[0].fact.originKind;
        envTaint.set(ek, appendHop(
          hits[0].fact,
          { file: wf.file, line: evNode.line, label: `step env.${ek}` },
          { originKind: orig, hasEnvHop: true },
        ));
      }
    }

    if (step.run !== null) processStepRun(step, stepState, wf.file, ctx.opts, ctx.emit);
    if (step.parsedUses?.isLocal) {
      const comp = resolveCompositeByLocalUses(ctx.repoGraph, step.parsedUses.localPath);
      if (comp) {
        const compOuts = analyzeCompositeInvocation(comp, stepState, step.with, wf.file, ctx, [...callStack, wf.file]);
        if (step.id) {
          for (const [ok, ofact] of compOuts.entries()) {
            stepOutputs.set(`${step.id}.${ok}`, ofact);
            stepOutputs.set(`${step.id}.*`, ofact);
          }
        }
      }
    } else if (step.uses !== null) {
      checkBuiltinActionSinks(step, stepState, wf.file, ctx.opts, ctx.emit);
    }
  }

  const endJobState = {
    stepOutputs, needsOutputs, jobEnvTaint, envTaint: jobEnvTaint,
    matrixTaint, inputTaint, defaultUntrustedInputs: false,
    isCompositeContext: false, isCallContext,
  };
  const jobOutMap = new Map();
  for (const [outName, outSpec] of job.outputs.entries()) {
    const hits = evalScalarExprHits(outSpec.node, endJobState, wf.file);
    if (hits.length > 0) {
      jobOutMap.set(outName, appendHop(
        hits[0].fact,
        { file: wf.file, line: outSpec.line, label: `jobs.${job.id}.outputs.${outName}` },
        { originKind: 'needs_output', hasNeedsOutputHop: true },
      ));
    }
  }
  return jobOutMap;
}

function analyzeWorkflowInstance(wf, callBinding, ctx, callStack) {
  if (!wf || callStack.length >= MAX_CALL_DEPTH || callStack.includes(wf.file)) return new Map();

  const isCallContext = Boolean(callBinding?.fromCaller);
  const inputTaint = buildWorkflowInputTaint(wf, callBinding);
  const ownPrTarget = wf.triggers.has('pull_request_target') || wf.triggers.has('workflow_run');
  const effPrTarget = Boolean(ownPrTarget || callBinding?.effPrTarget);
  const effIssueComment = Boolean(wf.triggers.has('issue_comment') || callBinding?.effIssueComment);

  const wfBaseState = {
    stepOutputs: new Map(), needsOutputs: new Map(),
    jobEnvTaint: new Map(), envTaint: new Map(), matrixTaint: new Map(),
    inputTaint, defaultUntrustedInputs: false, isCompositeContext: false, isCallContext,
  };
  const wfEnvTaint = new Map();
  for (const [ek, evNode] of wf.env.entries()) {
    const hits = evalScalarExprHits(evNode, wfBaseState, wf.file);
    if (hits.length > 0) {
      const orig = hits[0].fact.originKind === 'direct' ? 'env' : hits[0].fact.originKind;
      wfEnvTaint.set(ek, appendHop(
        hits[0].fact,
        { file: wf.file, line: evNode.line, label: `workflow env.${ek}` },
        { originKind: orig, hasEnvHop: true },
      ));
    }
  }

  const wfJobOutputs = ctx.jobOutputTaint.get(wf.file) ?? new Map();
  ctx.jobOutputTaint.set(wf.file, wfJobOutputs);
  const localJobOutputs = new Map();

  for (const jobId of wf.dag.topoOrder) {
    const job = wf.jobs.get(jobId);
    if (!job) continue;

    const needsOutputs = new Map();
    for (const n of job.needs) {
      const upOut = localJobOutputs.get(n.id);
      if (!upOut) continue;
      for (const [outKey, fact] of upOut.entries()) {
        const hopped = appendHop(
          fact,
          { file: wf.file, line: n.line, label: `needs.${n.id}.outputs.${outKey}` },
          { originKind: 'needs_output', hasNeedsOutputHop: true },
        );
        needsOutputs.set(`${n.id}.${outKey}`, hopped);
        if (!needsOutputs.has(`${n.id}.*`)) needsOutputs.set(`${n.id}.*`, hopped);
      }
    }

    const matrixTaint = new Map();
    const preJobState = {
      stepOutputs: new Map(), needsOutputs, jobEnvTaint: wfEnvTaint, envTaint: wfEnvTaint,
      matrixTaint, inputTaint, defaultUntrustedInputs: false, isCompositeContext: false, isCallContext,
    };
    populateJobMatrixTaint(job, preJobState, wf.file, matrixTaint);

    const jobFlags = {
      isCallContext, effPrTarget, effIssueComment,
      hasWritePerm: Boolean(job.permissions?.hasWrite || callBinding?.hasWritePerm),
      jobAuthGuard: Boolean(callBinding?.hasAuthGuard || (job.ifRaw && /\bauthor_association\b/i.test(job.ifRaw))),
    };

    if (job.isReusableCall && job.reusableTarget?.isLocal) {
      const mappedOut = invokeLocalReusableJob(wf, job, preJobState, jobFlags, ctx, callStack);
      if (mappedOut) {
        localJobOutputs.set(job.id, mappedOut);
        wfJobOutputs.set(job.id, mappedOut);
      }
      continue;
    }

    const jobOutMap = analyzeJobStepsAndOutputs(wf, job, preJobState, wfEnvTaint, jobFlags, ctx, callStack);
    localJobOutputs.set(job.id, jobOutMap);
    wfJobOutputs.set(job.id, jobOutMap);
  }

  return localJobOutputs;
}

export function analyzeRepoTaint(repoGraph, opts = {}) {
  const findings = [];
  const seenFingerprints = new Set();
  const jobOutputTaint = new Map();

  if (!repoGraph?.workflows) {
    return {
      findings,
      jobOutputTaint,
      summary: { total: 0, byRule: {}, taintedJobOutputs: 0 },
    };
  }

  const emit = (finding) => {
    const cleanFile = sanitizeIdentifier(finding.file, 160);
    const cleanMsg = sanitizeIdentifier(finding.message, 240);
    const fp = `${finding.id}\0${cleanFile}\0${finding.line}`;
    if (seenFingerprints.has(fp)) return;
    seenFingerprints.add(fp);
    const cleanFlow = (finding.flow ?? []).map((h) => ({
      file: sanitizeIdentifier(h.file, 160),
      line: Number.isInteger(h.line) && h.line > 0 ? h.line : 1,
      label: sanitizeIdentifier(h.label, 140),
    }));
    findings.push({
      id: finding.id,
      severity: finding.severity,
      file: cleanFile,
      line: Number.isInteger(finding.line) && finding.line > 0 ? finding.line : 1,
      message: cleanMsg,
      remediation: finding.remediation,
      flow: cleanFlow,
    });
  };

  const ctx = { repoGraph, opts, emit, jobOutputTaint };

  const calledWorkflowFiles = new Set();
  const calledCompositeFiles = new Set();
  for (const edge of repoGraph.crossFileEdges ?? []) {
    if (edge.kind === 'reusable_workflow') calledWorkflowFiles.add(edge.toFile);
    else if (edge.kind === 'composite') calledCompositeFiles.add(edge.toFile);
  }

  for (const wf of repoGraph.workflows.values()) {
    const isReusableOnly = wf.trustClass === 'reusable_only';
    if (isReusableOnly && calledWorkflowFiles.has(wf.file)) continue;
    analyzeWorkflowInstance(wf, null, ctx, []);
  }

  for (const comp of (repoGraph.composites ?? new Map()).values()) {
    if (!comp.isComposite || calledCompositeFiles.has(comp.file)) continue;
    analyzeCompositeInvocation(comp, null, null, comp.file, ctx, []);
  }

  const byRule = {};
  for (const f of findings) byRule[f.id] = (byRule[f.id] ?? 0) + 1;
  let taintedJobOutputs = 0;
  for (const wfMap of jobOutputTaint.values()) {
    for (const jMap of wfMap.values()) taintedJobOutputs += jMap.size;
  }

  return {
    findings,
    jobOutputTaint,
    summary: {
      total: findings.length,
      byRule,
      taintedJobOutputs,
    },
  };
}
