// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Zero-dependency GitHub Actions ${{ }} expression, taint-source & shell file-command analyzer.

import { lineOfOffset } from './yaml-lite.mjs';

const UNTRUSTED_EVENT_RE = new RegExp([
  '(?:^|[^a-z0-9_.-])(',
  'github\\.head_ref|',
  'github\\.event\\.(?:',
  'pull_request\\.(?:title|body|head\\.(?:ref|label|repo\\.(?:default_branch|full_name)))|',
  'issue\\.(?:title|body)|comment\\.body|review\\.body|review_comment\\.body|',
  'discussion\\.(?:title|body)|discussion_comment\\.body|',
  'commits\\.(?:\\*|\\d+|[a-z0-9_-]+)\\.(?:message|author\\.(?:name|email))|',
  'head_commit\\.(?:message|author\\.(?:name|email))|',
  'pages\\.(?:\\*|\\d+|[a-z0-9_-]+)\\.page_name|',
  'release\\.(?:name|body|tag_name)|',
  'workflow_run\\.(?:head_branch|display_title|head_commit\\.(?:message|author\\.(?:name|email)))|',
  'client_payload(?:\\.[a-z0-9_*-]+)*',
  '))(?=$|[^a-z0-9_-])',
].join(''), 'gi');

const UNTRUSTED_INPUT_RE = /(?:^|[^a-z0-9_.-])((?:github\.event\.)?inputs\.[a-z0-9_-]+)(?=$|[^a-z0-9_-])/gi;
const PR_HEAD_RE = new RegExp([
  '(?:^|[^a-z0-9_.-])(?:github\\.head_ref|',
  'github\\.event\\.pull_request\\.head(?:\\.[a-z0-9_.-]+)?|',
  'github\\.event\\.workflow_run\\.head_(?:branch|sha))(?=$|[^a-z0-9_-])',
].join(''), 'i');

const SHELL_ENV_READ_RE = new RegExp([
  '(?<!\\\\)\\$\\{(?:env:)?[!#]?([A-Za-z_][A-Za-z0-9_]*)(?:[:#%/-][^}]*)?\\}|',
  '(?<!\\\\)\\$env:([A-Za-z_][A-Za-z0-9_]*)|',
  '(?<!\\\\)\\$([A-Za-z_][A-Za-z0-9_]*)|',
  '%([A-Za-z_][A-Za-z0-9_]*)%',
].join(''), 'gi');

const REDIR_TARGET_RE = new RegExp([
  '(?:>>|>|\\|\\s*tee\\b[^\\n]*?|\\|\\s*(?:Out-File|Add-Content|Set-Content)\\b[^\\n]*?)',
  '\\s*["\']?(?:\\$\\{?(GITHUB_(?:OUTPUT|ENV|PATH))\\}?|\\$env:(GITHUB_(?:OUTPUT|ENV|PATH)))["\']?|',
  '\\b(?:Add-Content|Set-Content)\\b[^\\n]*?',
  '(?:\\$env:(GITHUB_(?:OUTPUT|ENV|PATH))|\\$\\{?(GITHUB_(?:OUTPUT|ENV|PATH))\\}?)',
].join(''), 'i');

const INPUT_UNTRUSTED_TRIGGERS = new Set([
  'workflow_call', 'workflow_dispatch', 'pull_request_target', 'issue_comment',
  'issues', 'discussion', 'discussion_comment', 'workflow_run', 'repository_dispatch',
]);

const NORM_PROTO = {
  toString() { return this.normalized; },
  valueOf() { return this.normalized; },
};

function countLineAt(str, offset) {
  let line = 1;
  for (let i = 0, end = Math.min(offset, str.length); i < end; i += 1) {
    if (str.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function mapOutsideSingleQuotes(str, keepQuotes, fn) {
  let out = '', segStart = 0, i = 0;
  while (i < str.length) {
    if (str[i] === "'") {
      out += fn(str.slice(segStart, i));
      const qStart = i;
      i += 1;
      while (i < str.length) {
        if (str[i] === "'" && str[i + 1] === "'") { i += 2; continue; }
        if (str[i] === "'") { i += 1; break; }
        i += 1;
      }
      out += keepQuotes ? str.slice(qStart, i) : "''";
      segStart = i;
    } else i += 1;
  }
  return out + fn(str.slice(segStart));
}

const stripLiterals = (s) => mapOutsideSingleQuotes(s, false, (c) => c);

export function normalizeExprPath(inner) {
  const unbracketed = String(inner ?? '').trim().replace(
    /\s*\[\s*(?:'([A-Za-z0-9_-]+)'|"([A-Za-z0-9_-]+)")\s*\]/g,
    (_, sq, dq) => `.${sq ?? dq}`,
  );
  const normalized = mapOutsideSingleQuotes(unbracketed, true, (chunk) =>
    chunk.replace(/\s*\.\s*/g, '.').replace(/([A-Za-z0-9_.*-])\s*\[\s*(?:\*|\d+|[^\]]{1,60})\s*\]/g, '$1.*'),
  );
  const res = Object.create(NORM_PROTO);
  res.normalized = normalized;
  res.lower = normalized.toLowerCase();
  return res;
}

export function extractGhaExpressions(strOrNode, baseNode = null) {
  const isNode = strOrNode && typeof strOrNode === 'object' && strOrNode.kind === 'scalar';
  const node = isNode ? (baseNode ?? strOrNode) : baseNode;
  const str = isNode ? String(strOrNode.value ?? '') : String(strOrNode ?? '');
  const results = [];
  let i = 0;
  while (i < str.length) {
    const open = str.indexOf('${{', i);
    if (open === -1) break;
    let j = open + 3, inSq = false, close = -1;
    while (j < str.length) {
      if (inSq) {
        if (str[j] === "'" && str[j + 1] === "'") { j += 2; continue; }
        if (str[j] === "'") inSq = false;
        j += 1;
      } else if (str[j] === "'") { inSq = true; j += 1; }
      else if (str[j] === '}' && str[j + 1] === '}') { close = j; break; }
      else j += 1;
    }
    if (close === -1) break;
    const raw = str.slice(open, close + 2), rawInner = str.slice(open + 3, close), inner = rawInner.trim();
    const innerOffset = open + 3 + (rawInner.length - rawInner.trimStart().length);
    const norm = normalizeExprPath(inner);
    const line = node ? lineOfOffset(node, open) : countLineAt(str, open);
    const innerLine = node ? lineOfOffset(node, innerOffset) : countLineAt(str, innerOffset);
    results.push({ raw, inner, normalized: norm.normalized, lower: norm.lower, offset: open, line, innerOffset, innerLine });
    i = close + 2;
  }
  return results;
}

function hasUntrustedTrigger(triggerSet) {
  if (!triggerSet) return false;
  const iter = triggerSet instanceof Map ? triggerSet.keys()
    : (triggerSet instanceof Set || Array.isArray(triggerSet)) ? triggerSet
    : typeof triggerSet === 'object' ? Object.keys(triggerSet) : [];
  for (const item of iter) if (INPUT_UNTRUSTED_TRIGGERS.has(String(item).toLowerCase())) return true;
  return false;
}

export function classifyDirectUntrustedExpr(inner, opts = {}) {
  const { triggerSet = null, isComposite = false } = opts ?? {};
  const codeLower = stripLiterals(normalizeExprPath(inner).normalized).toLowerCase();
  const matches = [], seen = new Set();
  let hasEvent = false, m;
  UNTRUSTED_EVENT_RE.lastIndex = 0;
  while ((m = UNTRUSTED_EVENT_RE.exec(codeLower)) !== null) {
    hasEvent = true;
    if (!seen.has(m[1])) { seen.add(m[1]); matches.push(m[1]); }
  }
  if (isComposite || hasUntrustedTrigger(triggerSet)) {
    UNTRUSTED_INPUT_RE.lastIndex = 0;
    while ((m = UNTRUSTED_INPUT_RE.exec(codeLower)) !== null) {
      if (!seen.has(m[1])) { seen.add(m[1]); matches.push(m[1]); }
    }
  }
  if (!matches.length) return null;
  return {
    untrusted: true,
    kind: hasEvent ? 'event_untrusted' : 'untrusted_input',
    source: matches[0],
    matches,
    isPrHead: PR_HEAD_RE.test(codeLower),
  };
}

export const hasPrHeadRef = (inner) => PR_HEAD_RE.test(stripLiterals(normalizeExprPath(inner).normalized).toLowerCase());
export const callsAlways = (inner) => /\balways\s*\(\s*\)/i.test(stripLiterals(normalizeExprPath(inner).normalized));

export function checksNeedsResult(inner) {
  const code = stripLiterals(normalizeExprPath(inner).normalized).toLowerCase();
  return /(?:^|[^a-z0-9_.-])needs\.(?:\*|[a-z0-9_-]+)\.result\b|\btojson\s*\(\s*needs\s*\)/.test(code);
}

export function extractStepOutputRefs(inner) {
  const code = stripLiterals(normalizeExprPath(inner).normalized);
  const re = /(?:^|[^A-Za-z0-9_.-])steps\.([A-Za-z0-9_-]+)\.outputs(?:\.([A-Za-z0-9_*-]+))?/gi;
  const out = [], seen = new Set();
  for (let m; (m = re.exec(code)) !== null;) {
    const stepId = m[1], outputName = m[2] ?? '*', k = `${stepId}\0${outputName}`;
    if (!seen.has(k)) { seen.add(k); out.push({ stepId, outputName }); }
  }
  return out;
}

export function extractNeedsOutputRefs(inner) {
  const code = stripLiterals(normalizeExprPath(inner).normalized);
  const re = /(?:^|[^A-Za-z0-9_.-])needs\.([A-Za-z0-9_-]+)\.outputs(?:\.([A-Za-z0-9_*-]+))?/gi;
  const out = [], seen = new Set();
  for (let m; (m = re.exec(code)) !== null;) {
    const jobId = m[1], outputName = m[2] ?? '*', k = `${jobId}\0${outputName}`;
    if (!seen.has(k)) { seen.add(k); out.push({ jobId, outputName }); }
  }
  return out;
}

function extractSimpleContextRefs(inner, re) {
  const code = stripLiterals(normalizeExprPath(inner).normalized), out = [], seen = new Set();
  for (let m; (m = re.exec(code)) !== null;) if (!seen.has(m[1])) { seen.add(m[1]); out.push(m[1]); }
  return out;
}

export const extractEnvRefs = (inner) =>
  extractSimpleContextRefs(inner, /(?:^|[^A-Za-z0-9_.-])env\.([A-Za-z0-9_-]+)/gi);
export const extractInputsRefs = (inner) =>
  extractSimpleContextRefs(inner, /(?:^|[^A-Za-z0-9_.-])(?:github\.event\.)?inputs\.([A-Za-z0-9_-]+)/gi);
export const extractMatrixRefs = (inner) =>
  extractSimpleContextRefs(inner, /(?:^|[^A-Za-z0-9_.-])matrix\.([A-Za-z0-9_*-]+)/gi);

export function extractShellEnvReads(scriptStr) {
  const text = String(scriptStr ?? ''), out = [], seen = new Set();
  SHELL_ENV_READ_RE.lastIndex = 0;
  for (let m; (m = SHELL_ENV_READ_RE.exec(text)) !== null;) {
    const name = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (name && !seen.has(name)) { seen.add(name); out.push(name); }
  }
  return out;
}

function findShellHeredoc(line) {
  let quote = '';
  for (let i = 0; i < line.length - 1; i += 1) {
    const ch = line[i];
    if (quote) { if (quote === '"' && ch === '\\') i += 1; else if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
    if (ch === '<' && line[i + 1] === '<' && line[i + 2] !== '<' && line[i - 1] !== '<') {
      const tail = line.slice(i + 2);
      const m = tail.match(/^(-?)\s*(?:(['"])([^'"]+)\2|\\([A-Za-z0-9_${}-]+)|([A-Za-z0-9_${}-]+))/);
      if (m) {
        const quotedDelimiter = Boolean(m[2] || tail.trimStart().startsWith('\\'));
        return { stripTabs: m[1] === '-', quotedDelimiter, delimiter: m[3] ?? m[4] ?? m[5] };
      }
    }
  }
  return null;
}

function unwrapEchoPayload(line, redirIdx) {
  const lhs = (redirIdx >= 0 ? line.slice(0, redirIdx) : line).trim();
  const m = lhs.match(/^(?:echo(?:\s+-[neE]+)*|printf\s+(?:['"][^'"]*['"]|\S+))\s+([\s\S]*)$/);
  const body = (m ? m[1] : lhs).trim();
  return body.length >= 2 && (body[0] === '"' || body[0] === "'") && body.at(-1) === body[0] ? body.slice(1, -1) : body;
}

function parseHeredocBody(target, bodyRows, offset, delimiter, quotedDelimiter, writes) {
  if (target === 'GITHUB_PATH') {
    const valueSpan = bodyRows.map((r) => r.raw).join('\n');
    writes.push({ target, key: '', valueSpan, offset, isHeredoc: true, delimiter, quotedDelimiter });
    return;
  }
  for (let b = 0; b < bodyRows.length;) {
    const bRow = bodyRows[b], innerHd = bRow.raw.match(/^([A-Za-z_][A-Za-z0-9_-]*)<<(.+)$/);
    if (innerHd) {
      const iDelim = innerHd[2].trim(), vals = [];
      for (b += 1; b < bodyRows.length && bodyRows[b].raw.trim() !== iDelim; b += 1) vals.push(bodyRows[b].raw);
      writes.push({
        target, key: innerHd[1], valueSpan: vals.join('\n'),
        offset: bRow.offset, isHeredoc: true, delimiter: iDelim, quotedDelimiter,
      });
      b += 1; continue;
    }
    const kv = bRow.raw.match(/^([A-Za-z_][A-Za-z0-9_-]*)=([\s\S]*)$/);
    if (kv) {
      const vals = [kv[2]];
      for (b += 1; b < bodyRows.length && !/^[A-Za-z_][A-Za-z0-9_-]*(?:=|<<)/.test(bodyRows[b].raw); b += 1) {
        vals.push(bodyRows[b].raw);
      }
      writes.push({
        target, key: kv[1], valueSpan: vals.join('\n'),
        offset: bRow.offset, isHeredoc: true, delimiter, quotedDelimiter,
      });
    } else b += 1;
  }
}

function parseInlineClauses(target, lhsRaw, offset, writes) {
  const clauses = lhsRaw.startsWith('{') ? lhsRaw.replace(/^\{\s*|\s*\}$/g, '').split(/\s*;\s*/) : [lhsRaw];
  for (let c = 0; c < clauses.length; c += 1) {
    const clause = clauses[c].trim();
    const cHd = clause && unwrapEchoPayload(clause, -1).match(/^([A-Za-z_][A-Za-z0-9_-]*)<<(\S+)$/);
    if (cHd) {
      const vals = [];
      for (c += 1; c < clauses.length && unwrapEchoPayload(clauses[c], -1) !== cHd[2]; c += 1) {
        vals.push(unwrapEchoPayload(clauses[c], -1));
      }
      writes.push({
        target, key: cHd[1], valueSpan: vals.join('\n'),
        offset, isHeredoc: true, delimiter: cHd[2], quotedDelimiter: false,
      });
      continue;
    }
    const kv = clause.match(/(?:^|[\s"'`<])([A-Za-z_][A-Za-z0-9_-]*)=([\s\S]*)$/);
    if (kv) {
      let valSpan = kv[2].trim();
      const pch = clause[kv.index];
      if ((pch === '"' || pch === "'") && valSpan.endsWith(pch) && !valSpan.slice(0, -1).includes(pch)) {
        valSpan = valSpan.slice(0, -1);
      }
      writes.push({
        target, key: kv[1], valueSpan: valSpan,
        offset, isHeredoc: false, delimiter: null, quotedDelimiter: false,
      });
    }
  }
}

export function extractGithubFileWrites(scriptStr) {
  const text = String(scriptStr ?? '');
  if (!text) return [];
  const rows = [];
  for (let pos = 0; pos <= text.length;) {
    const nl = text.indexOf('\n', pos), end = nl === -1 ? text.length : nl;
    rows.push({ raw: end > pos && text[end - 1] === '\r' ? text.slice(pos, end - 1) : text.slice(pos, end), offset: pos });
    if (nl === -1) break;
    pos = nl + 1;
  }
  const writes = [];
  for (let i = 0; i < rows.length;) {
    const { raw: line, offset } = rows[i], trimmed = line.trim();
    const tm = trimmed && trimmed[0] !== '#' ? line.match(REDIR_TARGET_RE) : null;
    if (!tm) { i += 1; continue; }
    const target = (tm[1] ?? tm[2] ?? tm[3] ?? tm[4]).toUpperCase(), redirIdx = tm.index ?? -1;
    const hd = findShellHeredoc(line);
    if (hd) {
      const bodyRows = [];
      let j = i + 1;
      for (; j < rows.length; j += 1) {
        if ((hd.stripTabs ? rows[j].raw.replace(/^\t+/, '') : rows[j].raw).trim() === hd.delimiter) break;
        bodyRows.push(rows[j]);
      }
      parseHeredocBody(target, bodyRows, offset, hd.delimiter, hd.quotedDelimiter, writes);
      i = j + 1; continue;
    }
    const lhsPayload = unwrapEchoPayload(line, redirIdx);
    const echoHd = target !== 'GITHUB_PATH' && lhsPayload.match(/^([A-Za-z_][A-Za-z0-9_-]*)<<(\S+)$/);
    if (echoHd) {
      const vals = [];
      let j = i + 1;
      for (; j < rows.length; j += 1) {
        const subTm = rows[j].raw.match(REDIR_TARGET_RE);
        const sub = subTm ? unwrapEchoPayload(rows[j].raw, subTm.index ?? -1) : rows[j].raw.trim();
        if (sub === echoHd[2]) break;
        vals.push(sub);
      }
      writes.push({
        target, key: echoHd[1], valueSpan: vals.join('\n'),
        offset, isHeredoc: true, delimiter: echoHd[2], quotedDelimiter: false,
      });
      i = j + 1; continue;
    }
    if (target === 'GITHUB_PATH') {
      writes.push({
        target, key: '', valueSpan: lhsPayload,
        offset, isHeredoc: false, delimiter: null, quotedDelimiter: false,
      });
      i += 1; continue;
    }
    parseInlineClauses(target, (redirIdx >= 0 ? line.slice(0, redirIdx) : line).trim(), offset, writes);
    i += 1;
  }
  return writes;
}
