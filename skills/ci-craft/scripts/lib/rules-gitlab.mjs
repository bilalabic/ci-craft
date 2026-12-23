// SPDX-License-Identifier: Apache-2.0
// AST-grounded GitLab CI linter with extends:, !reference, cache policy & DAG cycle/dangling checks.

import { sanitizeIdentifier, toPosix } from './stats.mjs';
import {
  decodeYamlBuffer,
  derefNode,
  getEntry,
  getMapEntries,
  getSeqStrings,
  parseYamlStream,
} from './yaml-lite.mjs';

const DEPLOY_JOB_RE = /(?:^|[-_.:/\s])(?:deploy|release|publish|migrate)(?:$|[-_.:/\s])/i;
const GL_RO_JOB_RE = /(?:^|[-_.:/\s])(?:test|tests|spec|specs|lint|check|typecheck|types|verify)(?:$|[-_.:/\s])/i;
const GL_RESERVED = new Set([
  'stages', 'variables', 'default', 'workflow', 'include', 'image',
  'services', 'before_script', 'after_script', 'cache', 'artifacts', 'spec',
]);

const defRule = (id, severity, category, summary) => ({ id, severity, category, summary });

export const GITLAB_RULES_LIST = [
  defRule('GL-NO-NEEDS-DAG', 'medium', 'efficiency',
    'Multi-stage GitLab pipeline lacks job-level needs: DAG edges.'),
  defRule('GL-NO-INTERRUPTIBLE', 'medium', 'efficiency',
    'GitLab pipeline lacks interruptible: true for superseded MR runs.'),
  defRule('GL-CACHE-NO-KEY-FILES', 'medium', 'efficiency',
    'GitLab cache entry lacks lockfile-scoped key: files:.'),
  defRule('GL-ARTIFACT-NO-EXPIRE', 'medium', 'efficiency',
    'GitLab job artifacts lack explicit expire_in: retention.'),
  defRule('GL-CACHE-PULL-PUSH', 'high', 'efficiency',
    'Read-only test/lint GitLab job uses or inherits pull-push cache policy.'),
  defRule('GL-NO-RULES-CHANGES', 'medium', 'efficiency',
    'Multi-job GitLab pipeline lacks rules:changes: path filtering.'),
  defRule('GL-DAG-CYCLE', 'critical', 'dag',
    'Cyclic job dependency in GitLab needs: graph.'),
  defRule('GL-DAG-DANGLING-NEEDS', 'high', 'dag',
    'GitLab job needs: references a non-existent job.'),
  defRule('GL-DUPLICATE-KEY', 'high', 'yaml',
    'Duplicate YAML mapping key shadows GitLab CI job or pipeline property.'),
];

const mkAdder = (findings, file) => {
  const sf = sanitizeIdentifier(toPosix(file), 160);
  const seen = new Set();
  return (id, severity, line, message, remediation) => {
    const ln = Number.isInteger(line) && line >= 1 ? line : 1;
    const msg = sanitizeIdentifier(message, 240);
    const sig = `${id}\0${ln}\0${msg}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    findings.push({ id, severity, file: sf, line: ln, message: msg, remediation });
  };
};

function resolveGlRef(node, rootMap, doc, seen = new Set()) {
  const cur = derefNode(node, doc);
  if (!cur) return null;
  if (cur.tag === '!reference' && cur.kind === 'seq') {
    const keys = getSeqStrings(cur, doc);
    const sig = keys.join('\0');
    if (!keys.length || seen.has(sig)) return null;
    seen.add(sig);
    let cursor = rootMap;
    for (const k of keys) {
      if (!cursor || cursor.kind !== 'map') return null;
      const entry = getEntry(cursor, k, doc);
      cursor = entry ? resolveGlRef(entry.value, rootMap, doc, seen) : null;
    }
    return cursor;
  }
  return cur;
}

function getGlEntry(mapNode, key, rootMap, doc) {
  const resolvedMap = resolveGlRef(mapNode, rootMap, doc);
  if (!resolvedMap || resolvedMap.kind !== 'map') return null;
  const entry = getEntry(resolvedMap, key, doc);
  if (!entry) return null;
  return { ...entry, resolvedValue: resolveGlRef(entry.value, rootMap, doc) };
}

function getGlStr(mapNode, key, rootMap, doc) {
  const v = getGlEntry(mapNode, key, rootMap, doc)?.resolvedValue;
  return v?.kind === 'scalar' && v.value !== null ? String(v.value) : null;
}

function getExtendsList(mapNode, rootMap, doc) {
  const v = getGlEntry(mapNode, 'extends', rootMap, doc)?.resolvedValue;
  if (!v) return [];
  if (v.kind === 'scalar' && v.value !== null && String(v.value).trim()) return [String(v.value).trim()];
  if (v.kind !== 'seq') return [];
  return v.items
    .map((it) => resolveGlRef(it, rootMap, doc))
    .filter((it) => it?.kind === 'scalar' && it.value !== null)
    .map((it) => String(it.value).trim())
    .filter(Boolean);
}

function mergeTwoLevelMaps(baseMap, overMap, rootMap, doc) {
  if (!baseMap || baseMap.kind !== 'map') return overMap;
  if (!overMap || overMap.kind !== 'map') return baseMap;
  const byKey = new Map();
  for (const e of getMapEntries(baseMap, doc)) {
    byKey.set(e.key, { ...e, value: resolveGlRef(e.value, rootMap, doc) ?? e.value });
  }
  for (const e of getMapEntries(overMap, doc)) {
    const ov = resolveGlRef(e.value, rootMap, doc) ?? e.value;
    const prev = byKey.get(e.key);
    if (prev && prev.value?.kind === 'map' && ov?.kind === 'map') {
      byKey.set(e.key, { ...e, value: mergeTwoLevelMaps(prev.value, ov, rootMap, doc) });
    } else {
      byKey.set(e.key, { ...e, value: ov });
    }
  }
  const entries = [...byKey.values()];
  return { kind: 'map', style: overMap.style, line: overMap.line, entries, duplicateEntries: [], resolved: entries };
}

function resolveExtendsMap(blockKey, blockMap, blocksByName, rootMap, doc, memo, visiting = new Set()) {
  if (memo.has(blockKey)) return memo.get(blockKey);
  if (visiting.has(blockKey)) return blockMap;
  visiting.add(blockKey);
  let acc = null;
  for (const parentName of getExtendsList(blockMap, rootMap, doc)) {
    const parentRaw = blocksByName.get(parentName);
    if (!parentRaw) continue;
    const parentResolved = resolveExtendsMap(parentName, parentRaw, blocksByName, rootMap, doc, memo, visiting);
    acc = acc ? mergeTwoLevelMaps(acc, parentResolved, rootMap, doc) : parentResolved;
  }
  const merged = acc ? mergeTwoLevelMaps(acc, blockMap, rootMap, doc) : blockMap;
  visiting.delete(blockKey);
  memo.set(blockKey, merged);
  return merged;
}

function normalizeCacheItems(cacheNode, callLine, rootMap, doc) {
  const resolved = resolveGlRef(cacheNode, rootMap, doc);
  if (!resolved || resolved.kind === 'scalar') return { disabled: true, items: [] };
  if (resolved.kind === 'seq') {
    if (resolved.items.length === 0) return { disabled: true, items: [] };
    const items = [];
    for (const rawItem of resolved.items) {
      const it = resolveGlRef(rawItem, rootMap, doc);
      if (it?.kind === 'map') {
        const isRef = rawItem?.tag === '!reference' || rawItem?.kind === 'alias';
        items.push({ map: it, line: isRef ? (rawItem.line || callLine) : (it.line || callLine) });
      }
    }
    return { disabled: items.length === 0, items };
  }
  if (resolved.kind === 'map') {
    const isRefOrAlias = cacheNode?.tag === '!reference' || cacheNode?.kind === 'alias';
    return { disabled: false, items: [{ map: resolved, line: isRefOrAlias ? callLine : (resolved.line || callLine) }] };
  }
  return { disabled: true, items: [] };
}

function cacheItemHasKeyFiles(cacheMap, rootMap, doc) {
  const keyVal = getGlEntry(cacheMap, 'key', rootMap, doc)?.resolvedValue;
  if (!keyVal || keyVal.kind !== 'map') return false;
  const fv = getGlEntry(keyVal, 'files', rootMap, doc)?.resolvedValue;
  if (!fv) return false;
  return fv.kind === 'seq' ? fv.items.length > 0 : (fv.kind === 'scalar' && Boolean(String(fv.value ?? '').trim()));
}

function cacheItemIsPullOnly(cacheMap, rootMap, doc) {
  return (getGlStr(cacheMap, 'policy', rootMap, doc) ?? '').trim().toLowerCase() === 'pull';
}

function treeHasInterruptibleTrue(node, rootMap, doc, walked = new Set()) {
  const cur = resolveGlRef(node, rootMap, doc);
  if (!cur || walked.has(cur)) return false;
  walked.add(cur);
  if (cur.kind === 'map') {
    for (const e of getMapEntries(cur, doc)) {
      const v = resolveGlRef(e.value, rootMap, doc);
      const isTrue = v?.value === true || String(v?.value ?? '').trim().toLowerCase() === 'true';
      if (e.key === 'interruptible' && isTrue) return true;
      if (treeHasInterruptibleTrue(v, rootMap, doc, walked)) return true;
    }
  } else if (cur.kind === 'seq') {
    for (const it of cur.items) if (treeHasInterruptibleTrue(it, rootMap, doc, walked)) return true;
  }
  return false;
}

function treeHasRulesChanges(node, rootMap, doc, walked = new Set()) {
  const cur = resolveGlRef(node, rootMap, doc);
  if (!cur || walked.has(cur)) return false;
  walked.add(cur);
  if (cur.kind === 'map') {
    for (const e of getMapEntries(cur, doc)) {
      if (e.key === 'changes' || treeHasRulesChanges(e.value, rootMap, doc, walked)) return true;
    }
  } else if (cur.kind === 'seq') {
    for (const it of cur.items) if (treeHasRulesChanges(it, rootMap, doc, walked)) return true;
  }
  return false;
}

function extractGlJobNeeds(effJobMap, localJobMap, jobLine, rootMap, doc) {
  const localEnt = getEntry(localJobMap, 'needs', doc);
  const effEnt = getGlEntry(effJobMap, 'needs', rootMap, doc);
  if (!effEnt?.resolvedValue) return { present: false, localRefs: [] };
  const val = effEnt.resolvedValue;
  const baseLine = localEnt?.line || effEnt.line || jobLine;
  if (val.kind !== 'seq') return { present: true, localRefs: [] };
  const localRefs = [];
  for (const rawIt of val.items) {
    const it = resolveGlRef(rawIt, rootMap, doc);
    if (!it) continue;
    if (it.kind === 'scalar' && it.value !== null && String(it.value).trim()) {
      localRefs.push({ id: String(it.value).trim(), line: it.line || baseLine, optional: false });
    } else if (it.kind === 'map') {
      if (getGlEntry(it, 'project', rootMap, doc) || getGlEntry(it, 'pipeline', rootMap, doc)) continue;
      const optional = getGlStr(it, 'optional', rootMap, doc)?.trim().toLowerCase() === 'true';
      const target = getGlStr(it, 'job', rootMap, doc)?.trim();
      if (target) localRefs.push({ id: target, line: it.line || baseLine, optional });
    }
  }
  return { present: true, localRefs };
}

function reconstructGlCycle(scc, jobsById) {
  const sccSet = new Set(scc);
  const start = scc.slice().sort((a, b) => jobsById.get(a).line - jobsById.get(b).line)[0];
  const pathArr = [start];
  const seen = new Set([start]);
  let cur = start;
  for (;;) {
    const nx = (jobsById.get(cur)?.needsRefs ?? []).find((x) => sccSet.has(x.id));
    if (!nx) break;
    pathArr.push(nx.id);
    if (seen.has(nx.id)) break;
    seen.add(nx.id);
    cur = nx.id;
  }
  const firstLine = jobsById.get(start)?.needsRefs.find((x) => sccSet.has(x.id))?.line;
  return { cyclePath: pathArr, line: firstLine || jobsById.get(start).line };
}

function findGlCycles(jobsById) {
  let index = 0;
  const idxMap = new Map(), lowMap = new Map(), onStack = new Set(), stack = [], cycles = [];
  const dfs = (u) => {
    idxMap.set(u, index);
    lowMap.set(u, index);
    index += 1;
    stack.push(u);
    onStack.add(u);
    const job = jobsById.get(u);
    for (const n of job?.needsRefs ?? []) {
      const v = n.id;
      if (!jobsById.has(v)) continue;
      if (v === u) { cycles.push({ cyclePath: [u, u], line: n.line || job.line }); continue; }
      if (!idxMap.has(v)) { dfs(v); lowMap.set(u, Math.min(lowMap.get(u), lowMap.get(v))); }
      else if (onStack.has(v)) lowMap.set(u, Math.min(lowMap.get(u), idxMap.get(v)));
    }
    if (lowMap.get(u) === idxMap.get(u)) {
      const scc = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); scc.push(w); } while (w !== u);
      if (scc.length > 1) cycles.push(reconstructGlCycle(scc, jobsById));
    }
  };
  for (const id of jobsById.keys()) if (!idxMap.has(id)) dfs(id);
  return cycles;
}

function checkGlBlockCacheAndArtifacts(spec, root, doc, globalCache, add) {
  const { blockId, effMap, localMap, blockLine, isJob, stage } = spec;
  const localCacheEnt = getEntry(localMap, 'cache', doc);
  const effCacheEnt = getEntry(effMap, 'cache', doc);
  const activeCache = effCacheEnt
    ? normalizeCacheItems(effCacheEnt.value, localCacheEnt?.line || effCacheEnt.line || blockLine, root, doc)
    : (isJob ? globalCache : { disabled: true, items: [] });

  if (effCacheEnt && !activeCache.disabled) {
    for (const item of activeCache.items) {
      if (!cacheItemHasKeyFiles(item.map, root, doc)) {
        add(
          'GL-CACHE-NO-KEY-FILES', 'medium', item.line,
          `Cache in '${blockId}' lacks \`key: files:\`.`, 'Use `key: { files: [...] }`.',
        );
      }
    }
  }

  const localArtEnt = getEntry(localMap, 'artifacts', doc);
  const effArtEnt = getGlEntry(effMap, 'artifacts', root, doc);
  const artMap = effArtEnt?.resolvedValue;
  if (artMap?.kind === 'map' && !getGlEntry(artMap, 'expire_in', root, doc)) {
    add(
      'GL-ARTIFACT-NO-EXPIRE', 'medium', localArtEnt?.line || effArtEnt.line || blockLine,
      `Artifacts in '${blockId}' lack \`expire_in:\`.`, 'Set `expire_in: 1 day`.',
    );
  }

  const isReadOnlyJob = isJob && (GL_RO_JOB_RE.test(blockId) || /^(?:test|lint|check)$/i.test(stage));
  if (isReadOnlyJob && !activeCache.disabled) {
    for (const item of activeCache.items) {
      if (!cacheItemIsPullOnly(item.map, root, doc)) {
        const inherited = !localCacheEnt;
        add(
          'GL-CACHE-PULL-PUSH', 'high', inherited ? blockLine : item.line,
          inherited
            ? `Read-only job '${blockId}' inherits pull-push cache.`
            : `Read-only job '${blockId}' uses pull-push cache.`,
          'Set `policy: pull`.',
        );
      }
    }
  }
}

function checkGlDagAndPipelineRules(jobs, jobsById, root, doc, add) {
  const stagesEnt = getEntry(root, 'stages', doc);
  const stagesList = stagesEnt ? getSeqStrings(stagesEnt.value, doc) : [];
  const stageN = stagesList.length || new Set(jobs.map((j) => j.stage)).size;
  const isTwoStageDeploy = stageN === 2 && jobs.length === 2 && jobs.some((j) => DEPLOY_JOB_RE.test(j.id));
  if (stageN >= 2 && jobs.length >= 2 && !isTwoStageDeploy && !jobs.some((j) => j.hasNeeds)) {
    add('GL-NO-NEEDS-DAG', 'medium', stagesEnt?.line ?? 1, 'Multi-stage pipeline lacks `needs:`.', 'Add `needs:` shortcuts.');
  }
  if (!treeHasInterruptibleTrue(root, root, doc)) {
    add('GL-NO-INTERRUPTIBLE', 'medium', 1, 'Missing `interruptible: true`.', 'Set `default: { interruptible: true }`.');
  }
  if (!getEntry(root, 'include', doc)) {
    for (const job of jobs) {
      for (const nr of job.needsRefs) {
        if (!nr.optional && !jobsById.has(nr.id)) {
          add(
            'GL-DAG-DANGLING-NEEDS', 'high', nr.line,
            `GitLab job '${job.id}' needs non-existent job '${nr.id}'.`,
            'Reference an existing job in `.gitlab-ci.yml` or set `optional: true`.',
          );
        }
      }
    }
  }
  for (const cyc of findGlCycles(jobsById)) {
    add(
      'GL-DAG-CYCLE', 'critical', cyc.line,
      `Cyclic job dependency in GitLab needs: ${cyc.cyclePath.join(' -> ')}.`,
      'Break the dependency cycle in `needs:`.',
    );
  }
  if (jobs.length >= 2 && !treeHasRulesChanges(root, root, doc)) {
    add('GL-NO-RULES-CHANGES', 'medium', 1, 'Multi-job pipeline lacks `rules:changes:`.', 'Add `rules: [{ changes: ... }]`.');
  }
}

export function lintGitLabDocAst(file, doc, add) {
  const root = derefNode(doc?.root, doc);
  if (!root || root.kind !== 'map') return;

  for (const dup of doc.duplicateKeyWarnings ?? []) {
    add(
      'GL-DUPLICATE-KEY', 'high', dup.line,
      `Duplicate YAML mapping key '${dup.key}' overrides line ${dup.prevLine}.`,
      `Remove or merge duplicate '${dup.key}:' key.`,
    );
  }

  const topEntries = getMapEntries(root, doc);
  const blocksByName = new Map();
  for (const e of topEntries) {
    const v = derefNode(e.value, doc);
    if (v?.kind === 'map') blocksByName.set(e.key, v);
  }

  const extendsMemo = new Map();
  const defaultMap = blocksByName.get('default') ?? null;
  const defCacheEnt = defaultMap ? getEntry(defaultMap, 'cache', doc) : null;
  const globalCacheEnt = defCacheEnt ?? getEntry(root, 'cache', doc);
  const globalCache = globalCacheEnt
    ? normalizeCacheItems(globalCacheEnt.value, globalCacheEnt.line, root, doc)
    : { disabled: true, items: [] };

  const jobsById = new Map();
  const extendedTemplates = new Set();
  for (const e of topEntries) {
    if (e.key.startsWith('.') || GL_RESERVED.has(e.key)) continue;
    const rawMap = blocksByName.get(e.key);
    if (!rawMap) continue;
    for (const ex of getExtendsList(rawMap, root, doc)) extendedTemplates.add(ex);
    const effMap = resolveExtendsMap(e.key, rawMap, blocksByName, root, doc, extendsMemo);
    const isJob = Boolean(
      getGlEntry(effMap, 'script', root, doc)
      || getGlEntry(effMap, 'trigger', root, doc)
      || getGlEntry(effMap, 'run', root, doc)
      || getEntry(rawMap, 'extends', doc),
    );
    if (!isJob) continue;
    const stage = getGlStr(effMap, 'stage', root, doc)?.trim() || 'test';
    const { present: hasNeeds, localRefs: needsRefs } = extractGlJobNeeds(effMap, rawMap, e.line, root, doc);
    jobsById.set(e.key, { id: e.key, line: e.line, rawMap, effMap, stage, hasNeeds, needsRefs });
  }

  if (globalCacheEnt && !globalCache.disabled) {
    const ownerKey = defCacheEnt ? 'default' : 'cache';
    for (const item of globalCache.items) {
      if (!cacheItemHasKeyFiles(item.map, root, doc)) {
        add(
          'GL-CACHE-NO-KEY-FILES', 'medium', item.line,
          `Cache in '${ownerKey}' lacks \`key: files:\`.`, 'Use `key: { files: [...] }`.',
        );
      }
    }
  }
  if (defaultMap) {
    const defArt = getGlEntry(defaultMap, 'artifacts', root, doc);
    if (defArt?.resolvedValue?.kind === 'map' && !getGlEntry(defArt.resolvedValue, 'expire_in', root, doc)) {
      add('GL-ARTIFACT-NO-EXPIRE', 'medium', defArt.line, "Artifacts in 'default' lack `expire_in:`.", 'Set `expire_in: 1 day`.');
    }
  }

  for (const [k, rawMap] of blocksByName) {
    if (!k.startsWith('.') || extendedTemplates.has(k)) continue;
    const effTpl = resolveExtendsMap(k, rawMap, blocksByName, root, doc, extendsMemo);
    checkGlBlockCacheAndArtifacts(
      { blockId: k, effMap: effTpl, localMap: rawMap, blockLine: rawMap.line, isJob: false, stage: '' },
      root, doc, globalCache, add,
    );
  }

  const jobs = [...jobsById.values()];
  for (const job of jobs) {
    checkGlBlockCacheAndArtifacts(
      { blockId: job.id, effMap: job.effMap, localMap: job.rawMap, blockLine: job.line, isJob: true, stage: job.stage },
      root, doc, globalCache, add,
    );
  }
  checkGlDagAndPipelineRules(jobs, jobsById, root, doc, add);
}

export function lintGitLabCi(file, content) {
  const findings = [];
  const add = mkAdder(findings, file);
  const { documents } = parseYamlStream(decodeYamlBuffer(content));
  for (const doc of documents) lintGitLabDocAst(file, doc, add);
  return findings;
}

export function evaluateGitLabGraphRules(gitlabGraph, hooks = {}) {
  if (!gitlabGraph) return [];
  const file = gitlabGraph.file ?? '.gitlab-ci.yml';
  if (gitlabGraph.doc || Array.isArray(gitlabGraph.documents)) {
    const findings = [];
    const add = mkAdder(findings, file);
    const docs = Array.isArray(gitlabGraph.documents) && gitlabGraph.documents.length
      ? gitlabGraph.documents
      : [gitlabGraph.doc];
    for (const doc of docs) if (doc) lintGitLabDocAst(file, doc, add);
    return findings;
  }
  const raw = typeof gitlabGraph.rawContent === 'string'
    ? gitlabGraph.rawContent
    : (typeof gitlabGraph.rawText === 'string' ? gitlabGraph.rawText : (hooks.getFileText?.(file) ?? ''));
  return raw ? lintGitLabCi(file, raw) : [];
}
