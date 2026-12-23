// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Zero-dependency YAML 1.2 structural Line-AST parser with lineMap, merge & duplicate-key tracking.

const INT_RE = /^[+-]?(?:0|[1-9][0-9]*)$/;
const OCT_HEX_RE = /^(?:0o[0-7]+|0x[0-9a-f]+)$/i;
const FLOAT_RE = /^[+-]?(?:(?:0|[1-9][0-9]*)\.[0-9]*|\.[0-9]+)(?:e[+-]?[0-9]+)?$|^[+-]?(?:0|[1-9][0-9]*)e[+-]?[0-9]+$/i;
const BLOCK_HDR_RE = /^([|>])([+-]?[1-9]|[1-9][+-]|[+-])?(?:[ \t]+#.*|[ \t]*)$/;
const DOC_MARK_RE = /^(?:---|\.\.\.)(?=[ \t]|$)/;
const DQ_ESC = {
  '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t',
  '0': '\0', a: '\x07', v: '\v', e: '\x1b', ' ': ' ', _: '\u00A0', N: '\u0085', L: '\u2028', P: '\u2029',
};

function detectBomAndDecode(bufOrStr) {
  if (bufOrStr == null) return { text: '', bom: null };
  let raw = '';
  let bom = null;
  if (Buffer.isBuffer(bufOrStr) || bufOrStr instanceof Uint8Array) {
    const b = bufOrStr;
    if (b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) {
      raw = new TextDecoder('utf-8').decode(b.subarray(3)); bom = 'UTF-8';
    } else if (b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) {
      raw = new TextDecoder('utf-16le').decode(b.subarray(2)); bom = 'UTF-16LE';
    } else if (b.length >= 2 && b[0] === 0xFE && b[1] === 0xFF) {
      raw = new TextDecoder('utf-16be').decode(b.subarray(2)); bom = 'UTF-16BE';
    } else raw = new TextDecoder('utf-8').decode(b);
  } else {
    const s = String(bufOrStr);
    const c0 = s.charCodeAt(0);
    const c1 = s.charCodeAt(1);
    if (c0 === 0xFEFF) { raw = s.slice(1); bom = 'UTF-8'; }
    else if (s.length >= 2 && (c0 === 0xFF && c1 === 0xFE || c0 === 0xFE && c1 === 0xFF)) {
      const enc = c0 === 0xFF ? 'utf-16le' : 'utf-16be';
      raw = new TextDecoder(enc).decode(Buffer.from(s, 'latin1').subarray(2));
      bom = enc.toUpperCase();
    } else if (s.length >= 6 && c0 === 0xFFFD && c1 === 0xFFFD) {
      const isLe = s.charCodeAt(3) === 0 && s.charCodeAt(5) === 0;
      const isBe = !isLe && s.charCodeAt(2) === 0 && s.charCodeAt(4) === 0;
      raw = (isLe || isBe) ? s.slice(2).replace(/\0/g, '') : s;
      bom = isLe ? 'UTF-16LE' : isBe ? 'UTF-16BE' : null;
    } else raw = s;
  }
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
  return { text: raw.replace(/\r\n?/g, '\n'), bom };
}

export const decodeYamlBuffer = (bufOrStr) => detectBomAndDecode(bufOrStr).text;

export function typePlain(raw, tag = null) {
  const str = String(raw ?? '');
  if (tag === '!!str' || tag === '!str') return str;
  const s = str.trim();
  if (tag === '!!null') return null;
  if (tag === '!!bool') return s.toLowerCase() === 'true';
  if (tag === '!!int' || tag === '!!float') return Number(s);
  if (tag && tag !== '!' && !tag.startsWith('!!')) return s;
  if (s === '' || s === '~' || s === 'null' || s === 'Null' || s === 'NULL') return null;
  if (s === 'true' || s === 'True' || s === 'TRUE') return true;
  if (s === 'false' || s === 'False' || s === 'FALSE') return false;
  if (INT_RE.test(s) || OCT_HEX_RE.test(s)) {
    const n = Number(s);
    return Number.isSafeInteger(n) ? n : s;
  }
  if (/^[+-]?\.inf$/i.test(s)) return s[0] === '-' ? -Infinity : Infinity;
  if (/^\.nan$/i.test(s)) return NaN;
  return FLOAT_RE.test(s) ? Number(s) : s;
}

export function lineOfOffset(node, charOffset = 0) {
  if (!node || typeof node !== 'object') return 1;
  const baseLine = Number.isInteger(node.line) && node.line > 0 ? node.line : 1;
  const map = node.lineMap;
  if (!Array.isArray(map) || map.length === 0) return baseLine;
  const target = charOffset > 0 ? charOffset : 0;
  let lo = 0, hi = map.length - 1, ans = map[0][1];
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (map[mid][0] <= target) { ans = map[mid][1]; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

function stripInlineComment(str) {
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === '#' && (i === 0 || str[i - 1] === ' ' || str[i - 1] === '\t')) return str.slice(0, i).trimEnd();
  }
  return str.trimEnd();
}

function extractProps(str) {
  let rest = str.trimStart(), anchor = null, tag = null;
  for (let step = 0; step < 2; step += 1) {
    if (rest[0] === '&') {
      const m = rest.match(/^&([^\s,\[\]{}]+)(?:[ \t]+([\s\S]*))?$/);
      if (!m) break;
      anchor = m[1]; rest = (m[2] ?? '').trimStart();
    } else if (rest[0] === '!') {
      const m = rest.match(/^(!{1,2}[^\s,\[\]{}]*)(?:[ \t]+([\s\S]*))?$/);
      if (!m) break;
      tag = m[1]; rest = (m[2] ?? '').trimStart();
    } else break;
  }
  return { anchor, tag, rest };
}

function decodeDqEscape(line, ci, li, ctx) {
  const nx = line[ci + 1];
  if (Object.hasOwn(DQ_ESC, nx)) return { ch: DQ_ESC[nx], step: 2 };
  if (nx === 'x' || nx === 'u' || nx === 'U') {
    const w = nx === 'x' ? 2 : nx === 'u' ? 4 : 8, hex = line.slice(ci + 2, ci + 2 + w);
    if (hex.length === w && /^[0-9a-f]+$/i.test(hex)) {
      const cp = parseInt(hex, 16);
      return { ch: cp <= 0x10FFFF ? String.fromCodePoint(cp) : '\uFFFD', step: 2 + w };
    }
    ctx.addError('YAML_BAD_ESCAPE', `Invalid \\${nx} escape`, li + 1);
    return { ch: hex, step: 2 + hex.length };
  }
  return { ch: nx, step: 2 };
}

function decodeQuotedSpan(lines, startIdx, startCol, quote, ctx) {
  let out = '', li = startIdx, ci = startCol + 1, pendingBreaks = 0, escapedBreak = false;
  const lineMap = [[0, startIdx + 1]];
  const finish = (endLi, endCi) => {
    const raw = endLi === startIdx ? lines[startIdx].slice(startCol, endCi) : out;
    const lm = lineMap.length > 1 ? lineMap : null;
    return { value: out, raw, lineMap: lm, nextLine: endLi + 1, endLineIdx: endLi, endCol: endCi };
  };
  while (li < lines.length) {
    const line = lines[li];
    if (li > startIdx && ci === 0) {
      if (DOC_MARK_RE.test(line)) {
        ctx.addError('YAML_UNCLOSED_QUOTE', `Unclosed ${quote} before document marker`, startIdx + 1);
        return { value: out, raw: out, lineMap, nextLine: li, endLineIdx: li, endCol: 0 };
      }
      while (ci < line.length && (line[ci] === ' ' || line[ci] === '\t')) ci += 1;
      if (ci >= line.length) { if (!escapedBreak) pendingBreaks += 1; li += 1; ci = 0; continue; }
      if (!escapedBreak) out += pendingBreaks === 1 ? ' ' : pendingBreaks > 1 ? '\n'.repeat(pendingBreaks - 1) : '';
      escapedBreak = false; pendingBreaks = 0;
      lineMap.push([out.length, li + 1]);
    }
    while (ci < line.length) {
      const run = ci;
      if (quote === "'") {
        while (ci < line.length && line[ci] !== "'") ci += 1;
        if (ci > run) out += line.slice(run, ci);
        if (ci >= line.length) break;
        if (line[ci + 1] === "'") { out += "'"; ci += 2; continue; }
        return finish(li, ci + 1);
      }
      while (ci < line.length && line[ci] !== '"' && line[ci] !== '\\') ci += 1;
      if (ci > run) out += line.slice(run, ci);
      if (ci >= line.length) break;
      if (line[ci] === '"') return finish(li, ci + 1);
      if (ci + 1 >= line.length) { escapedBreak = true; ci += 1; break; }
      const esc = decodeDqEscape(line, ci, li, ctx);
      out += esc.ch;
      ci += esc.step;
    }
    if (!escapedBreak) { out = out.replace(/[ \t]+$/, ''); pendingBreaks += 1; }
    li += 1; ci = 0;
  }
  ctx.addError('YAML_UNCLOSED_QUOTE', `Unclosed ${quote} scalar at EOF`, startIdx + 1);
  const lm = lineMap.length > 1 ? lineMap : null;
  return { value: out, raw: out, lineMap: lm, nextLine: lines.length, endLineIdx: lines.length - 1, endCol: 0 };
}

function splitQuotedMapKey(text, probe, prefixLen) {
  const q = probe[0];
  let i = 1;
  while (i < probe.length) {
    if (q === '"' && probe[i] === '\\') { i += 2; continue; }
    if (q === "'" && probe[i] === "'" && probe[i + 1] === "'") { i += 2; continue; }
    if (probe[i] === q) break;
    i += 1;
  }
  if (i >= probe.length) return null;
  let after = i + 1;
  while (probe[after] === ' ' || probe[after] === '\t') after += 1;
  if (probe[after] === ':' && (after + 1 >= probe.length || probe[after + 1] === ' ' || probe[after + 1] === '\t')) {
    return { rawKey: text.slice(0, prefixLen + i + 1), valRest: probe.slice(after + 1).trimStart(), quoted: q };
  }
  return null;
}

function splitBlockMapKey(text) {
  if (!text || text[0] === '#') return null;
  let prefixLen = 0, probe = text;
  if (text[0] === '&' || text[0] === '!') {
    const p = extractProps(text);
    if ((p.anchor || p.tag) && p.rest) { prefixLen = text.length - p.rest.length; probe = p.rest; }
  }
  if (probe[0] === '"' || probe[0] === "'") return splitQuotedMapKey(text, probe, prefixLen);
  let depth = 0, quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i += 1;
      else if (quote === "'" && ch === "'" && text[i + 1] === "'") i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if ((ch === '"' || ch === "'") && (i === 0 || /[\s\[{(,=]/.test(text[i - 1]))) { quote = ch; continue; }
    if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === '#' && (i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t')) break;
    else if (depth === 0 && ch === ':' && (i + 1 >= text.length || text[i + 1] === ' ' || text[i + 1] === '\t')) {
      return { rawKey: text.slice(0, i).trimEnd(), valRest: text.slice(i + 1).trimStart(), quoted: '' };
    }
  }
  return null;
}

function createParserCtx(lines, opts, bom) {
  const maxNodes = opts.maxNodes ?? 25_000, maxAliases = opts.maxAliases ?? 1_000, maxDepth = opts.maxDepth ?? 100;
  const errors = [];
  let nodeCount = 0, cappedNodes = false, cappedDepth = false;
  const addError = (code, message, line = 1) => { if (errors.length < 150) errors.push({ code, message, line }); };
  const bumpNode = (line) => {
    if (++nodeCount <= maxNodes) return true;
    if (!cappedNodes) { cappedNodes = true; addError('YAML_MAX_NODES', `Exceeded maxNodes (${maxNodes})`, line); }
    return false;
  };
  const checkDepth = (depth, line) => {
    if (depth <= maxDepth) return true;
    if (!cappedDepth) { cappedDepth = true; addError('YAML_MAX_DEPTH', `Exceeded maxDepth (${maxDepth})`, line); }
    return false;
  };
  return { lines, maxNodes, maxAliases, maxDepth, errors, bom, addError, bumpNode, checkDepth };
}

function countIndent(line, lineNo, ctx) {
  let sp = 0;
  while (sp < line.length && line[sp] === ' ') sp += 1;
  if (line[sp] === '\t') {
    const rest = line.slice(sp).trim();
    if (rest && rest[0] !== '#') ctx.addError('YAML_TAB_INDENT', 'Tab character in indentation', lineNo);
    while (line[sp] === ' ' || line[sp] === '\t') sp += 1;
  }
  return sp;
}

function makeScalar(ctx, doc, value, raw, style, line, tag = null, anchor = null, lineMap = null) {
  ctx.bumpNode(line);
  const node = { kind: 'scalar', style, value, raw, line, tag, anchor, lineMap };
  if (anchor && doc) doc.anchors.set(anchor, node);
  return node;
}

const keyStringOf = (n) => (!n || n.kind !== 'scalar' ? '' : n.value === null ? (n.raw === '' ? '' : 'null') : String(n.value));

function nextActiveLine(ctx, fromIdx) {
  for (let li = fromIdx; li < ctx.lines.length; li += 1) {
    const t = ctx.lines[li].trim();
    if (t && t[0] !== '#') return li;
  }
  return -1;
}

function foldBlockRows(body, style) {
  const lineMap = [];
  let out = '';
  if (style === 'literal') {
    for (let k = 0; k < body.length; k += 1) {
      lineMap.push([out.length, body[k].line]);
      out += body[k].text + (k < body.length - 1 ? '\n' : '');
    }
    return { out, lineMap };
  }
  for (let k = 0; k < body.length;) {
    const cur = body[k];
    if (k === 0) { lineMap.push([0, cur.line]); out += cur.text; k += 1; continue; }
    if (cur.isEmpty) {
      let endE = k;
      while (endE < body.length && body[endE].isEmpty) endE += 1;
      const totalNl = (body[k - 1].isMore || body[endE]?.isMore) ? (endE - k + 1) : (endE - k);
      for (let n = 0; n < totalNl; n += 1) {
        if (n > 0 && k + n - 1 < endE) lineMap.push([out.length, body[k + n - 1].line]);
        out += '\n';
      }
      k = endE; continue;
    }
    if (!body[k - 1].isEmpty) out += (body[k - 1].isMore || cur.isMore) ? '\n' : ' ';
    lineMap.push([out.length, cur.line]); out += cur.text; k += 1;
  }
  return { out, lineMap };
}

function parseBlockScalar(ctx, doc, startIdx, parentIndent, hdrMatch, tag, anchor) {
  const style = hdrMatch[1] === '|' ? 'literal' : 'folded', mod = hdrMatch[2] ?? '';
  const chomp = mod.includes('-') ? '-' : mod.includes('+') ? '+' : 'clip';
  const digit = mod.replace(/[+-]/g, '');
  let blockIndent = digit ? Math.max(0, parentIndent) + Number(digit) : 0, li = startIdx + 1;
  const collected = [];
  while (li < ctx.lines.length) {
    const rawLine = ctx.lines[li];
    if (DOC_MARK_RE.test(rawLine) && (blockIndent === 0 || countIndent(rawLine, li + 1, ctx) === 0)) break;
    let sp = 0;
    while (sp < rawLine.length && rawLine[sp] === ' ') sp += 1;
    const isBlank = sp === rawLine.length;
    if (!blockIndent) {
      if (isBlank) { collected.push({ rawLine, line: li + 1 }); li += 1; continue; }
      if (sp <= parentIndent) break;
      blockIndent = sp;
    } else if (!isBlank && sp < blockIndent) break;
    collected.push({ rawLine, line: li + 1 });
    li += 1;
  }
  if (!blockIndent) blockIndent = Math.max(1, parentIndent + 1);
  const rows = collected.map((r) => {
    const text = r.rawLine.length >= blockIndent ? r.rawLine.slice(blockIndent) : '';
    return { text, isEmpty: text.length === 0, isMore: text.length > 0 && (text[0] === ' ' || text[0] === '\t'), line: r.line };
  });
  let last = rows.length - 1;
  while (last >= 0 && rows[last].isEmpty) last -= 1;
  if (last < 0) {
    const val = chomp === '+' ? '\n'.repeat(rows.length) : '';
    const lm = rows.length ? [[0, rows[0].line]] : null;
    return { node: makeScalar(ctx, doc, val, val, style, rows[0]?.line ?? startIdx + 1, tag, anchor, lm), nextLine: li };
  }
  const body = rows.slice(0, last + 1), trailingEmpty = rows.length - 1 - last;
  let { out, lineMap } = foldBlockRows(body, style);
  if (chomp === 'clip') out += '\n'; else if (chomp === '+') out += '\n' + '\n'.repeat(trailingEmpty);
  return { node: makeScalar(ctx, doc, out, out, style, body[0].line, tag, anchor, lineMap), nextLine: li };
}

function readFlowPlain(ctx, st, inMapKey) {
  const startLine = st.li + 1, lineMap = [[0, startLine]];
  let raw = '', pendingNl = 0;
  while (st.li < ctx.lines.length) {
    const line = ctx.lines[st.li];
    if (raw && st.ci === 0) {
      if (DOC_MARK_RE.test(line)) break;
      while (line[st.ci] === ' ' || line[st.ci] === '\t') st.ci += 1;
      if (st.ci >= line.length || line[st.ci] === '#') { pendingNl += 1; st.li += 1; st.ci = 0; continue; }
      raw += pendingNl <= 1 ? ' ' : '\n'.repeat(pendingNl - 1);
      pendingNl = 0; lineMap.push([raw.length, st.li + 1]);
    }
    const run = st.ci;
    while (st.ci < line.length) {
      const ch = line[st.ci];
      if (ch === ',' || ch === '[' || ch === ']' || ch === '{' || ch === '}') break;
      if (ch === '#' && (st.ci === 0 || line[st.ci - 1] === ' ' || line[st.ci - 1] === '\t')) break;
      if (ch === ':' && (inMapKey || st.ci + 1 >= line.length || /[\s,\[\]{}]/.test(line[st.ci + 1]))) break;
      st.ci += 1;
    }
    raw += line.slice(run, st.ci).trimEnd();
    if (line[st.ci] === '#' && (st.ci === 0 || line[st.ci - 1] === ' ' || line[st.ci - 1] === '\t')) st.ci = line.length;
    if (st.ci < line.length) break;
    pendingNl = 1; st.li += 1; st.ci = 0;
  }
  return { raw: raw.trim(), line: startLine, lineMap: lineMap.length > 1 ? lineMap : null };
}

function skipFlowTrivia(ctx, st) {
  while (st.li < ctx.lines.length) {
    const line = ctx.lines[st.li];
    while (line[st.ci] === ' ' || line[st.ci] === '\t') st.ci += 1;
    if (st.ci < line.length && line[st.ci] !== '#') return true;
    st.li += 1; st.ci = 0;
  }
  return false;
}

function parseFlowValue(ctx, doc, st, depth, inMapKey = false) {
  if (!skipFlowTrivia(ctx, st)) return makeScalar(ctx, doc, null, '', 'plain', st.li + 1);
  const lineNo = st.li + 1;
  if (!ctx.checkDepth(depth, lineNo)) { st.li = ctx.lines.length; return makeScalar(ctx, doc, null, '', 'plain', lineNo); }
  let anchor = null, tag = null;
  for (let s = 0; s < 2 && skipFlowTrivia(ctx, st); s += 1) {
    const rem = ctx.lines[st.li].slice(st.ci);
    const am = rem[0] === '&' ? rem.match(/^&([^\s,\[\]{}:]+)/) : null;
    const tm = rem[0] === '!' ? rem.match(/^!{1,2}[^\s,\[\]{}:]*/) : null;
    if (am) { anchor = am[1]; st.ci += am[0].length; }
    else if (tm) { tag = tm[0]; st.ci += tm[0].length; }
    else break;
  }
  if (!skipFlowTrivia(ctx, st)) return makeScalar(ctx, doc, null, '', 'plain', lineNo, tag, anchor);
  const ch = ctx.lines[st.li][st.ci];
  if (ch === '*') {
    const m = ctx.lines[st.li].slice(st.ci).match(/^\*([^\s,\[\]{}:]+)/);
    st.ci += m ? m[0].length : 1; ctx.bumpNode(st.li + 1);
    return { kind: 'alias', name: m ? m[1] : '', line: st.li + 1 };
  }
  if (ch === '"' || ch === "'") {
    const q = decodeQuotedSpan(ctx.lines, st.li, st.ci, ch, ctx);
    st.li = q.endLineIdx; st.ci = q.endCol;
    return makeScalar(ctx, doc, q.value, q.raw, ch === '"' ? 'double' : 'single', lineNo, tag, anchor, q.lineMap);
  }
  if (ch === '[' || ch === '{') return parseFlowCollection(ctx, doc, st, ch, depth, lineNo, tag, anchor);
  const tok = readFlowPlain(ctx, st, inMapKey);
  return makeScalar(ctx, doc, typePlain(tok.raw, tag), tok.raw, 'plain', tok.line, tag, anchor, tok.lineMap);
}

function parseFlowCollection(ctx, doc, st, openCh, depth, lineNo, tag, anchor) {
  if (openCh === '[') {
    const seq = { kind: 'seq', style: 'flow', line: st.li + 1, tag, anchor, items: [] };
    if (!ctx.bumpNode(st.li + 1)) { st.li = ctx.lines.length; return seq; }
    if (anchor) doc.anchors.set(anchor, seq);
    st.ci += 1;
    while (skipFlowTrivia(ctx, st)) {
      if (ctx.lines[st.li][st.ci] === ']') { st.ci += 1; return seq; }
      if (ctx.lines[st.li][st.ci] === ',') { st.ci += 1; continue; }
      const eLine = st.li + 1, item = parseFlowValue(ctx, doc, st, depth + 1, false);
      if (skipFlowTrivia(ctx, st) && ctx.lines[st.li][st.ci] === ':') {
        st.ci += 1;
        const hasVal = skipFlowTrivia(ctx, st) && ctx.lines[st.li][st.ci] !== ',' && ctx.lines[st.li][st.ci] !== ']';
        const val = hasVal ? parseFlowValue(ctx, doc, st, depth + 1, false) : makeScalar(ctx, doc, null, '', 'plain', st.li + 1);
        const pairEntries = [{ key: keyStringOf(item), keyNode: item, value: val, line: eLine }];
        seq.items.push({
          kind: 'map', style: 'flow', line: eLine, tag: null, anchor: null,
          entries: pairEntries, duplicateEntries: [], resolved: null,
        });
      } else seq.items.push(item);
      if (skipFlowTrivia(ctx, st) && ctx.lines[st.li][st.ci] === ',') st.ci += 1;
    }
    ctx.addError('YAML_UNCLOSED_FLOW', 'Unclosed flow sequence "["', lineNo);
    return seq;
  }
  const map = { kind: 'map', style: 'flow', line: st.li + 1, tag, anchor, entries: [], duplicateEntries: [], resolved: null };
  if (!ctx.bumpNode(st.li + 1)) { st.li = ctx.lines.length; return map; }
  if (anchor) doc.anchors.set(anchor, map);
  st.ci += 1;
  while (skipFlowTrivia(ctx, st)) {
    if (ctx.lines[st.li][st.ci] === '}') { st.ci += 1; return map; }
    if (ctx.lines[st.li][st.ci] === ',') { st.ci += 1; continue; }
    if (ctx.lines[st.li][st.ci] === '?' && /[\s,\[\]{}:]/.test(ctx.lines[st.li][st.ci + 1] ?? ' ')) st.ci += 1;
    const eLine = st.li + 1, keyNode = parseFlowValue(ctx, doc, st, depth + 1, true);
    let valNode = null;
    if (skipFlowTrivia(ctx, st) && ctx.lines[st.li][st.ci] === ':') {
      st.ci += 1;
      const hasVal = skipFlowTrivia(ctx, st) && ctx.lines[st.li][st.ci] !== ',' && ctx.lines[st.li][st.ci] !== '}';
      valNode = hasVal ? parseFlowValue(ctx, doc, st, depth + 1, false) : makeScalar(ctx, doc, null, '', 'plain', st.li + 1);
    } else valNode = makeScalar(ctx, doc, null, '', 'plain', eLine);
    map.entries.push({ key: keyStringOf(keyNode), keyNode, value: valNode, line: eLine });
    if (skipFlowTrivia(ctx, st) && ctx.lines[st.li][st.ci] === ',') st.ci += 1;
  }
  ctx.addError('YAML_UNCLOSED_FLOW', 'Unclosed flow mapping "{"', lineNo);
  return map;
}

function parsePlainContinuation(ctx, doc, firstText, startIdx, minCol, tag, anchor) {
  let out = firstText, li = startIdx + 1, pendingBreaks = 1;
  const lineMap = [[0, startIdx + 1]];
  while (li < ctx.lines.length) {
    const line = ctx.lines[li];
    if (DOC_MARK_RE.test(line)) break;
    const t = line.trim();
    if (!t) { pendingBreaks += 1; li += 1; continue; }
    if (t[0] === '#') { li += 1; continue; }
    const ind = countIndent(line, li + 1, ctx);
    if (ind < minCol) break;
    const slice = line.slice(ind);
    if (/^[-?:](?:[ \t]|$)/.test(slice) || splitBlockMapKey(slice)) break;
    const cleaned = stripInlineComment(slice).trim();
    if (!cleaned) { li += 1; continue; }
    out += pendingBreaks <= 1 ? ' ' : '\n'.repeat(pendingBreaks - 1);
    pendingBreaks = 1; lineMap.push([out.length, li + 1]); out += cleaned; li += 1;
  }
  const lm = lineMap.length > 1 ? lineMap : null;
  return { node: makeScalar(ctx, doc, typePlain(out, tag), out, 'plain', startIdx + 1, tag, anchor, lm), nextLine: li };
}

function attachProps(doc, node, tag, anchor) {
  if (tag && !node.tag) node.tag = tag;
  if (anchor) { node.anchor = anchor; doc.anchors.set(anchor, node); }
}

function parseInlineOrChildValue(ctx, doc, rest, lineIdx, parentCol, depth, allowIndentlessSeq) {
  const { anchor, tag, rest: inner } = extractProps(rest), lineNo = lineIdx + 1;
  if (!inner || inner[0] === '#') {
    const nx = nextActiveLine(ctx, lineIdx + 1);
    if (nx !== -1 && !DOC_MARK_RE.test(ctx.lines[nx])) {
      const nxInd = countIndent(ctx.lines[nx], nx + 1, ctx), isSeq = /^-(?:[ \t]|$)/.test(ctx.lines[nx].slice(nxInd));
      if (nxInd > parentCol || (allowIndentlessSeq && isSeq && nxInd === parentCol)) {
        const res = parseBlockNode(ctx, doc, nx, nxInd, depth + 1);
        attachProps(doc, res.node, tag, anchor);
        return res;
      }
    }
    return { node: makeScalar(ctx, doc, typePlain('', tag), '', 'plain', lineNo, tag, anchor), nextLine: lineIdx + 1 };
  }
  const hdr = inner.match(BLOCK_HDR_RE);
  if (hdr) return parseBlockScalar(ctx, doc, lineIdx, parentCol, hdr, tag, anchor);
  const colPos = Math.max(0, ctx.lines[lineIdx].length - inner.length);
  if (inner[0] === '{' || inner[0] === '[') {
    const st = { li: lineIdx, ci: colPos };
    const node = parseFlowValue(ctx, doc, st, depth + 1, false);
    if (st.li < ctx.lines.length) st.li += 1;
    attachProps(doc, node, tag, anchor);
    return { node, nextLine: st.li };
  }
  if (inner[0] === '"' || inner[0] === "'") {
    const q = decodeQuotedSpan(ctx.lines, lineIdx, colPos, inner[0], ctx);
    const qStyle = inner[0] === '"' ? 'double' : 'single';
    return { node: makeScalar(ctx, doc, q.value, q.raw, qStyle, lineNo, tag, anchor, q.lineMap), nextLine: q.nextLine };
  }
  if (inner[0] === '*') {
    const m = stripInlineComment(inner).trim().match(/^\*([^\s,\[\]{}]+)$/);
    if (m) { ctx.bumpNode(lineNo); return { node: { kind: 'alias', name: m[1], line: lineNo }, nextLine: lineIdx + 1 }; }
  }
  return parsePlainContinuation(ctx, doc, stripInlineComment(inner).trim(), lineIdx, parentCol + 1, tag, anchor);
}

function parseKeyScalar(ctx, doc, rawKey, quoted, lineIdx) {
  const { anchor, tag, rest } = extractProps(rawKey), lineNo = lineIdx + 1;
  if (quoted || rest[0] === '"' || rest[0] === "'") {
    const qCh = quoted || rest[0];
    if (qCh === "'") return makeScalar(ctx, doc, rest.slice(1, -1).replaceAll("''", "'"), rest, 'single', lineNo, tag, anchor);
    const q = decodeQuotedSpan([rest], 0, 0, '"', ctx);
    return makeScalar(ctx, doc, q.value, rest, 'double', lineNo, tag, anchor);
  }
  return makeScalar(ctx, doc, typePlain(rest, tag), rest, 'plain', lineNo, tag, anchor);
}

function parseBlockSeq(ctx, doc, startIdx, seqCol, depth) {
  const seq = { kind: 'seq', style: 'block', line: startIdx + 1, tag: null, anchor: null, items: [] };
  if (!ctx.bumpNode(startIdx + 1) || !ctx.checkDepth(depth, startIdx + 1)) return { node: seq, nextLine: ctx.lines.length };
  let li = startIdx;
  while (li < ctx.lines.length) {
    const nx = nextActiveLine(ctx, li);
    if (nx === -1 || DOC_MARK_RE.test(ctx.lines[nx])) { li = nx === -1 ? ctx.lines.length : nx; break; }
    if (countIndent(ctx.lines[nx], nx + 1, ctx) !== seqCol) { li = nx; break; }
    const m = ctx.lines[nx].slice(seqCol).match(/^-(?:([ \t]+)([\s\S]*)|[ \t]*)$/);
    if (!m) { li = nx; break; }
    const itemCol = seqCol + 1 + (m[1] ? m[1].length : 1), rawRest = (m[2] ?? '').trimEnd();
    const { anchor, tag, rest } = extractProps(rawRest);
    if (rest && /^-(?:[ \t]|$)/.test(rest)) {
      const innerCol = itemCol + (rawRest.length - rest.length), saved = ctx.lines[nx];
      ctx.lines[nx] = ' '.repeat(innerCol) + rest;
      const nested = parseBlockSeq(ctx, doc, nx, innerCol, depth + 1);
      ctx.lines[nx] = saved; attachProps(doc, nested.node, tag, anchor);
      seq.items.push(nested.node); li = nested.nextLine;
    } else if (rest && (/^\?(?:[ \t]|$)/.test(rest) || splitBlockMapKey(rest))) {
      const saved = ctx.lines[nx];
      ctx.lines[nx] = ' '.repeat(itemCol) + rawRest.trimStart();
      const inlineMap = parseBlockMap(ctx, doc, nx, itemCol, depth + 1);
      ctx.lines[nx] = saved; seq.items.push(inlineMap.node); li = inlineMap.nextLine;
    } else {
      const valRes = parseInlineOrChildValue(ctx, doc, rawRest, nx, seqCol, depth, false);
      seq.items.push(valRes.node); li = valRes.nextLine;
    }
  }
  return { node: seq, nextLine: li };
}

function parseBlockMap(ctx, doc, startIdx, mapCol, depth) {
  const map = {
    kind: 'map', style: 'block', line: startIdx + 1, tag: null, anchor: null,
    entries: [], duplicateEntries: [], resolved: null,
  };
  if (!ctx.bumpNode(startIdx + 1) || !ctx.checkDepth(depth, startIdx + 1)) return { node: map, nextLine: ctx.lines.length };
  let li = startIdx;
  while (li < ctx.lines.length) {
    const nx = nextActiveLine(ctx, li);
    if (nx === -1 || DOC_MARK_RE.test(ctx.lines[nx])) { li = nx === -1 ? ctx.lines.length : nx; break; }
    const ind = countIndent(ctx.lines[nx], nx + 1, ctx);
    if (ind < mapCol) { li = nx; break; }
    if (ind > mapCol) {
      ctx.addError('YAML_UNEXPECTED_INDENT', `Unexpected indent (${ind} > ${mapCol})`, nx + 1);
      li = nx + 1; continue;
    }
    const slice = ctx.lines[nx].slice(mapCol), qMatch = slice.match(/^\?(?:[ \t]+([\s\S]*)|[ \t]*)$/);
    if (qMatch) {
      const keyLine = nx + 1;
      const keyRes = parseInlineOrChildValue(ctx, doc, (qMatch[1] ?? '').trimEnd(), nx, mapCol, depth + 1, true);
      li = keyRes.nextLine;
      let valNode = null;
      const ak = nextActiveLine(ctx, li);
      if (ak !== -1 && !DOC_MARK_RE.test(ctx.lines[ak]) && countIndent(ctx.lines[ak], ak + 1, ctx) === mapCol) {
        const cMatch = ctx.lines[ak].slice(mapCol).match(/^:(?:[ \t]+([\s\S]*)|[ \t]*)$/);
        if (cMatch) {
          const valRes = parseInlineOrChildValue(ctx, doc, (cMatch[1] ?? '').trimEnd(), ak, mapCol, depth + 1, true);
          valNode = valRes.node; li = valRes.nextLine;
        }
      }
      if (!valNode) valNode = makeScalar(ctx, doc, null, '', 'plain', keyLine);
      map.entries.push({ key: keyStringOf(keyRes.node), keyNode: keyRes.node, value: valNode, line: keyLine });
      continue;
    }
    const kv = splitBlockMapKey(slice);
    if (!kv) { li = nx; break; }
    const keyNode = parseKeyScalar(ctx, doc, kv.rawKey, kv.quoted, nx);
    const valRes = parseInlineOrChildValue(ctx, doc, kv.valRest, nx, mapCol, depth + 1, true);
    map.entries.push({ key: keyStringOf(keyNode), keyNode, value: valRes.node, line: nx + 1 });
    li = valRes.nextLine;
  }
  return { node: map, nextLine: li };
}

function parseBlockNode(ctx, doc, startIdx, col, depth) {
  const slice = ctx.lines[startIdx].slice(col);
  if (/^-(?:[ \t]|$)/.test(slice)) return parseBlockSeq(ctx, doc, startIdx, col, depth);
  if (/^\?(?:[ \t]|$)/.test(slice) || splitBlockMapKey(slice)) return parseBlockMap(ctx, doc, startIdx, col, depth);
  const { anchor, tag, rest } = extractProps(slice);
  if (rest && /^-(?:[ \t]|$)/.test(rest)) {
    const offsetCol = col + (slice.length - rest.length), saved = ctx.lines[startIdx];
    ctx.lines[startIdx] = ' '.repeat(offsetCol) + rest;
    const res = parseBlockSeq(ctx, doc, startIdx, offsetCol, depth);
    ctx.lines[startIdx] = saved; attachProps(doc, res.node, tag, anchor);
    return res;
  }
  if (rest && (/^\?(?:[ \t]|$)/.test(rest) || splitBlockMapKey(rest))) return parseBlockMap(ctx, doc, startIdx, col, depth);
  return parseInlineOrChildValue(ctx, doc, slice, startIdx, col - 1, depth, true);
}

export function derefNode(node, doc, aliasBudget = null) {
  let cur = node;
  const seen = new Set();
  while (cur && cur.kind === 'alias') {
    if (seen.has(cur.name)) return null;
    seen.add(cur.name);
    if (aliasBudget && ++aliasBudget.count > aliasBudget.max) {
      if (!aliasBudget.warned && doc?.errors) {
        aliasBudget.warned = true;
        doc.errors.push({ code: 'YAML_MAX_ALIASES', message: `Exceeded maxAliases (${aliasBudget.max})`, line: cur.line });
      }
      return null;
    }
    cur = doc?.anchors?.get(cur.name) ?? null;
  }
  return cur;
}

function resolveMapNode(map, doc, visiting, aliasBudget, recordDupWarnings) {
  if (map.resolved) return map.resolved;
  if (visiting.has(map)) return [];
  visiting.add(map);
  const explicitByKey = new Map(), explicitOrder = [], mergeSources = [], duplicates = [];
  for (const entry of map.entries) {
    if (entry.key === '<<') { mergeSources.push(entry.value); continue; }
    if (explicitByKey.has(entry.key)) {
      const prev = explicitByKey.get(entry.key);
      duplicates.push(prev);
      if (recordDupWarnings && doc) {
        doc.duplicateKeyWarnings.push({
          key: entry.key, line: entry.line, prevLine: prev.line, mapLine: map.line,
          overwrittenEntry: prev, winningEntry: entry,
        });
      }
    } else explicitOrder.push(entry.key);
    explicitByKey.set(entry.key, entry);
  }
  const mergedByKey = new Map(), mergedOrder = [];
  const absorb = (rawSrc) => {
    const target = derefNode(rawSrc, doc, aliasBudget);
    if (!target || target.kind !== 'map') return;
    for (const se of resolveMapNode(target, doc, visiting, aliasBudget, false)) {
      if (!explicitByKey.has(se.key) && !mergedByKey.has(se.key)) {
        mergedOrder.push(se.key);
        mergedByKey.set(se.key, { ...se, merged: true });
      }
    }
  };
  for (const mVal of mergeSources) {
    const rv = derefNode(mVal, doc, aliasBudget);
    if (rv?.kind === 'map') absorb(rv);
    else if (rv?.kind === 'seq') for (const item of rv.items) absorb(item);
  }
  const resolved = [...explicitOrder.map((k) => explicitByKey.get(k)), ...mergedOrder.map((k) => mergedByKey.get(k))];
  visiting.delete(map);
  map.duplicateEntries = duplicates;
  map.resolved = resolved;
  return resolved;
}

function resolveDocTree(node, doc, aliasBudget, walked) {
  if (!node || typeof node !== 'object' || walked.has(node)) return;
  walked.add(node);
  if (node.kind === 'map') {
    resolveMapNode(node, doc, new Set(), aliasBudget, true);
    for (const e of node.entries) {
      resolveDocTree(e.keyNode, doc, aliasBudget, walked);
      resolveDocTree(e.value, doc, aliasBudget, walked);
    }
  } else if (node.kind === 'seq') {
    for (const item of node.items) resolveDocTree(item, doc, aliasBudget, walked);
  }
}

export function parseYamlStream(input, opts = {}) {
  const { text, bom } = detectBomAndDecode(input);
  const nulIdx = text.indexOf('\0');
  const lines = (nulIdx === -1 ? text : text.replace(/\0/g, '')).split('\n');
  const ctx = createParserCtx(lines, opts, bom);
  if (nulIdx !== -1) {
    const nulLine = text.slice(0, nulIdx).split('\n').length;
    ctx.addError('YAML_NUL_BYTE', 'Embedded NUL byte stripped from YAML input', nulLine);
  }
  const documents = [], aliasBudget = { count: 0, max: ctx.maxAliases, warned: false };
  let li = 0, directives = [];
  while (li < lines.length) {
    const nx = nextActiveLine(ctx, li);
    if (nx === -1) break;
    const line = lines[nx], ind = countIndent(line, nx + 1, ctx);
    if (ind === 0 && line[0] === '%') { directives.push(stripInlineComment(line).trim()); li = nx + 1; continue; }
    if (ind === 0 && /^\.\.\.(?=[ \t]|$)/.test(line)) { directives = []; li = nx + 1; continue; }
    const doc = {
      kind: 'document', root: null, anchors: new Map(), errors: ctx.errors,
      duplicateKeyWarnings: [], directives, bom, line: nx + 1,
    };
    directives = [];
    if (ind === 0 && /^---(?=[ \t]|$)/.test(line)) {
      const after = line.slice(3).trimStart();
      if (after && after[0] !== '#') {
        const res = parseInlineOrChildValue(ctx, doc, after, nx, -1, 0, true);
        doc.root = res.node; li = res.nextLine;
      } else {
        const bs = nextActiveLine(ctx, nx + 1);
        if (bs === -1 || DOC_MARK_RE.test(lines[bs])) {
          li = bs === -1 ? lines.length : bs;
        } else {
          const res = parseBlockNode(ctx, doc, bs, countIndent(lines[bs], bs + 1, ctx), 0);
          doc.root = res.node; li = res.nextLine;
        }
      }
    } else {
      const res = parseBlockNode(ctx, doc, nx, ind, 0);
      doc.root = res.node; li = res.nextLine > nx ? res.nextLine : nx + 1;
    }
    resolveDocTree(doc.root, doc, aliasBudget, new Set());
    documents.push(doc);
  }
  return { documents, errors: ctx.errors, bom };
}

export function parseYaml(input, opts = {}) {
  const { documents, errors, bom } = parseYamlStream(input, opts);
  return documents[0] ?? {
    kind: 'document', root: null, anchors: new Map(), errors,
    duplicateKeyWarnings: [], directives: [], bom, line: 1,
  };
}

export function getMapEntries(node, doc = null) {
  const ownerDoc = node?.kind === 'document' ? node : doc;
  const target = derefNode(node?.kind === 'document' ? node.root : node, ownerDoc);
  if (!target || target.kind !== 'map') return [];
  const budget = { count: 0, max: 1_000, warned: false };
  return target.resolved ?? resolveMapNode(target, ownerDoc, new Set(), budget, Boolean(ownerDoc));
}

export function getEntry(node, key, doc = null) {
  const targetKey = String(key), entries = getMapEntries(node, doc);
  for (let i = 0; i < entries.length; i += 1) if (entries[i].key === targetKey) return entries[i];
  return null;
}

export function getVal(node, key, doc = null) {
  const ownerDoc = node?.kind === 'document' ? node : doc, entry = getEntry(node, key, ownerDoc);
  return entry ? derefNode(entry.value, ownerDoc) : null;
}

export function getStr(node, key, doc = null) {
  const val = getVal(node, key, doc);
  return val && val.kind === 'scalar' && val.value !== null ? String(val.value) : null;
}

export function getSeqStrings(node, keyOrDoc = null, maybeDoc = null) {
  const isKeyLookup = typeof keyOrDoc === 'string';
  const ownerDoc = isKeyLookup ? maybeDoc : keyOrDoc;
  const rawNode = isKeyLookup ? getVal(node, keyOrDoc, maybeDoc) : (node?.kind === 'document' ? node.root : node);
  const target = derefNode(rawNode, ownerDoc);
  if (!target) return [];
  if (target.kind === 'scalar') return target.value === null ? [] : [String(target.value)];
  if (target.kind !== 'seq') return [];
  const out = [];
  for (const rawItem of target.items) {
    const item = derefNode(rawItem, ownerDoc);
    if (item && item.kind === 'scalar' && item.value !== null) out.push(String(item.value));
  }
  return out;
}

export function toJS(node, doc = null, opts = {}) {
  const ownerDoc = node?.kind === 'document' ? node : doc, root = node?.kind === 'document' ? node.root : node;
  const aliasBudget = { count: 0, max: opts.maxAliases ?? 1_000, warned: false };
  const convert = (cur, stack) => {
    const t = derefNode(cur, ownerDoc, aliasBudget);
    if (!t) return null;
    if (t.kind === 'scalar') return t.value;
    if (stack.has(t)) return null;
    stack.add(t);
    if (t.kind === 'seq') { const arr = t.items.map((x) => convert(x, stack)); stack.delete(t); return arr; }
    if (t.kind === 'map') {
      const obj = {}, entries = t.resolved ?? resolveMapNode(t, ownerDoc, new Set(), aliasBudget, false);
      for (const e of entries) {
        Object.defineProperty(obj, e.key, {
          value: convert(e.value, stack), enumerable: true, writable: true, configurable: true,
        });
      }
      stack.delete(t); return obj;
    }
    stack.delete(t); return null;
  };
  return convert(root, new Set());
}
