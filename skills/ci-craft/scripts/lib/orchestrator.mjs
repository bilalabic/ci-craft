// Licensed under the Apache License, Version 2.0 (see root LICENSE).
// Conflict-free multi-agent work-graph compiler with Single-Agent Complexity Gate & Bernstein waves.

import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { planRepo } from './causal-planner.mjs';
import { loadReferenceSliceCatalog, selectContextSlices } from './slices.mjs';
import {
  emitCliError,
  escapeMd,
  maxOf,
  minOf,
  readBoundedText,
  round2,
  sanitizeIdentifier,
  toPosix,
} from './stats.mjs';
import { buildRepoCiGraph } from './workflow-graph.mjs';
import { scanWorkspaceInventory } from './workspace.mjs';

export const ORCHESTRATE_USAGE = [
  'Usage: ci-craft.mjs orchestrate [--root <dir>] [--plan <plan.json>] [--max-workers 4]',
  '  [--token-budget 600] [--min-speedup 1.5] [--coalesce readiness|coarse|none]',
  '  [--trace <file>] [--tests <glob|path>...] [--required-checks <csv>]',
  '  [--format json|compact|md] [-h]',
].join('\n');

const ROOT_MANIFEST_SET = new Set([
  'package.json',
  'pnpm-workspace.yaml',
  'nx.json',
  'turbo.json',
  'Cargo.toml',
  'go.work',
  'pyproject.toml',
  '.npmrc',
  'bunfig.toml',
  '.github/dependabot.yml',
  '.github/dependabot.yaml',
]);

const PRIMARY_WS_MANIFESTS = new Set([
  'package.json',
  'pnpm-workspace.yaml',
  'nx.json',
  'Cargo.toml',
  'pyproject.toml',
]);

function slugPacket(files) {
  const first = files[0] ?? 'task';
  const base = path.posix.basename(first).replace(/\.[^.]+$/, '');
  const dirHint = first.startsWith('.github/actions/')
    ? `${first.split('/')[2]}-action`
    : (first.includes('/') && !first.startsWith('.github/') ? first.split('/').slice(0, 2).join('-') : base);
  return dirHint.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'TASK';
}

function setsIntersect(arrA, arrB) {
  if (!arrA.length || !arrB.length) return false;
  const setB = new Set(arrB);
  return arrA.some((x) => setB.has(x));
}

function collectWorkflowLocalReads(wf, allFiles, composites, wfByName, addRead) {
  const jobs = wf.jobs instanceof Map ? [...wf.jobs.values()] : [];
  for (const job of jobs) {
    const rawTargets = [
      job.uses,
      job.reusableTarget?.localPath ?? job.reusableTarget,
      ...(job.steps ?? []).map((s) => s?.uses),
    ];
    for (const rawUse of rawTargets) {
      if (typeof rawUse !== 'string') continue;
      const u = toPosix(rawUse.trim()).replace(/^\.\//, '');
      if (!u.startsWith('.github/')) continue;
      if (allFiles.has(u)) {
        addRead(wf.file, u);
      } else {
        const cleanDir = u.replace(/\/+$/, '');
        for (const ext of ['action.yml', 'action.yaml']) {
          const actPath = `${cleanDir}/${ext}`;
          if (composites.has(actPath) || allFiles.has(actPath)) addRead(wf.file, actPath);
        }
      }
    }
  }

  const wrSpec = wf.triggers instanceof Map ? wf.triggers.get('workflow_run') : wf.triggers?.workflow_run;
  for (const upName of wrSpec?.workflows ?? []) {
    const upFile = wfByName.get(String(upName).trim().toLowerCase());
    if (upFile) addRead(wf.file, upFile);
  }
}

function extractRepoCrossFileDeps(repoGraph, inventory) {
  const wfReadsMap = new Map();
  const addRead = (readerFile, depFile) => {
    const r = toPosix(readerFile);
    const d = toPosix(depFile);
    if (!r || !d || r === d) return;
    const set = wfReadsMap.get(r) ?? new Set();
    set.add(d);
    wfReadsMap.set(r, set);
  };

  const workflows = repoGraph?.workflows instanceof Map ? [...repoGraph.workflows.values()] : [];
  const composites = repoGraph?.composites instanceof Map ? new Set(repoGraph.composites.keys()) : new Set();
  const allFiles = new Set((inventory?.files ?? []).map(toPosix));
  const wfByName = new Map();

  for (const wf of workflows) {
    if (wf.name) wfByName.set(String(wf.name).trim().toLowerCase(), toPosix(wf.file));
  }
  for (const edge of repoGraph?.crossFileEdges ?? []) {
    if (edge?.fromFile && edge?.toFile) addRead(edge.fromFile, edge.toFile);
  }
  for (const wf of workflows) {
    collectWorkflowLocalReads(wf, allFiles, composites, wfByName, addRead);
  }

  const presentRootManifests = [...ROOT_MANIFEST_SET].filter((m) => allFiles.has(m));
  for (const wf of workflows) {
    for (const rm of presentRootManifests) {
      if (PRIMARY_WS_MANIFESTS.has(rm)) addRead(wf.file, rm);
    }
  }

  const packages = Array.isArray(inventory?.packages) ? inventory.packages : [];
  const pkgPathByName = new Map();
  for (const pkg of packages) {
    if (pkg?.name && pkg?.path) pkgPathByName.set(pkg.name, toPosix(pkg.path));
  }

  return { wfReadsMap, packages, pkgPathByName, presentRootManifests, workflows };
}

function inferTaskReadOnlyDeps(item, owns, activeOwnedFiles, crossDeps) {
  const roSet = new Set(
    (item.read_only_deps ?? [])
      .map((f) => toPosix(String(f).trim()).replace(/^\.\//, ''))
      .filter(Boolean),
  );

  for (const f of owns) {
    for (const dep of crossDeps.wfReadsMap.get(f) ?? []) {
      if (activeOwnedFiles.has(dep)) roSet.add(dep);
    }
    for (const pkg of crossDeps.packages) {
      const pPath = toPosix(pkg.path ?? '');
      if (!pPath || pPath === '.' || (f !== pPath && !f.startsWith(`${pPath}/`))) continue;
      for (const rm of crossDeps.presentRootManifests) {
        if (activeOwnedFiles.has(rm)) roSet.add(rm);
      }
      for (const depPkgName of pkg.depends_on ?? []) {
        const depPath = crossDeps.pkgPathByName.get(depPkgName);
        if (!depPath) continue;
        for (const cand of activeOwnedFiles) {
          if (cand === depPath || cand.startsWith(`${depPath}/`)) roSet.add(cand);
        }
      }
    }
    const isGateEdit = (f.startsWith('.github/workflows/') || f === '.gitlab-ci.yml')
      && /\b(?:gate|ci\.ya?ml)\b/i.test(f)
      && (item.category === 'correctness' || item.rule_tags?.includes('GHA-GATE-INCOMPLETE'));
    if (isGateEdit) {
      for (const cand of activeOwnedFiles) {
        if (!cand.startsWith('.github/') && cand !== '.gitlab-ci.yml' && !ROOT_MANIFEST_SET.has(cand)) {
          roSet.add(cand);
        }
      }
    }
  }

  for (const f of owns) roSet.delete(f);
  return [...roSet].sort();
}

function selectSlicesForRuleTags(ruleTags, stacks, tokenBudget, sliceCatalog) {
  return selectContextSlices(
    {
      ruleIds: ruleTags.filter((r) => /^(?:GHA|GL|PKG)-/.test(r)),
      tags: ruleTags.filter((r) => !/^(?:GHA|GL|PKG)-/.test(r)),
      stacks,
      tokenBudget,
      maxSlices: 2,
    },
    { catalog: sliceCatalog },
  );
}

function extractPlanList(rawPlan) {
  if (Array.isArray(rawPlan)) return rawPlan;
  if (Array.isArray(rawPlan?.interventions)) return rawPlan.interventions;
  if (Array.isArray(rawPlan?.tasks)) return rawPlan.tasks;
  return [];
}

function normalizeRawTasks(rawPlan, crossDeps, sliceCatalog, tokenBudget, stacks) {
  const list = extractPlanList(rawPlan);
  const activeOwnedFiles = new Set();
  const prelim = [];

  for (let idx = 0; idx < list.length; idx += 1) {
    const item = list[idx];
    const id = String(item.id ?? item.task_id ?? `TASK-${String(idx + 1).padStart(2, '0')}`);
    const rawOwns = item.owns_files ?? item.target_files ?? (item.file ? [item.file] : []);
    const owns = [...new Set(rawOwns.map((f) => toPosix(String(f).trim()).replace(/^\.\//, '')).filter(Boolean))].sort();
    if (!owns.length) continue;
    for (const f of owns) activeOwnedFiles.add(f);
    prelim.push({ item, idx, id, owns });
  }

  return prelim.map(({ item, idx, id, owns }) => {
    const readOnlyDeps = inferTaskReadOnlyDeps(item, owns, activeOwnedFiles, crossDeps);
    const effortRaw = Number(
      item.estimated_effort_sec ?? item.effort_sec ?? item.estimated_effort_weight ?? item.effort ?? 2.0,
    );
    const effort = Number.isFinite(effortRaw) && effortRaw > 0 ? round2(effortRaw) : 2.0;
    const ruleTags = Array.isArray(item.rule_tags) ? item.rule_tags : [];
    const hasPreSlices = Array.isArray(item.context_slices)
      && item.context_slices.length > 0
      && item.context_slices.length <= 2;
    const slices = hasPreSlices
      ? item.context_slices
      : selectSlicesForRuleTags(ruleTags, stacks, tokenBudget, sliceCatalog);

    return {
      id,
      orderIdx: idx,
      title: String(item.title ?? item.description ?? id),
      category: String(item.category ?? 'ci'),
      priorityScore: Number.isFinite(item.priority_score) ? item.priority_score : (80 - idx),
      ownsFiles: owns,
      readOnlyDeps,
      dependsOnIds: Array.isArray(item.depends_on) ? item.depends_on.map(String) : [],
      effort,
      ruleTags,
      slices,
    };
  });
}

function measureNaiveCollisions(rawTasks) {
  if (rawTasks.length <= 1) return { collidingTasks: 0, collisionPct: 0, wwPairs: 0, rwPairs: 0 };
  const collidingSet = new Set();
  let wwPairs = 0;
  let rwPairs = 0;
  for (let i = 0; i < rawTasks.length; i += 1) {
    for (let j = i + 1; j < rawTasks.length; j += 1) {
      const a = rawTasks[i];
      const b = rawTasks[j];
      const ww = setsIntersect(a.ownsFiles, b.ownsFiles);
      const rw = setsIntersect(a.ownsFiles, b.readOnlyDeps) || setsIntersect(a.readOnlyDeps, b.ownsFiles);
      if (ww) wwPairs += 1;
      if (rw) rwPairs += 1;
      if (ww || rw) {
        collidingSet.add(a.id);
        collidingSet.add(b.id);
      }
    }
  }
  return {
    collidingTasks: collidingSet.size,
    collisionPct: round2((collidingSet.size / rawTasks.length) * 100),
    wwPairs,
    rwPairs,
  };
}

function canReach(adj, start, target) {
  if (start === target) return true;
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const nxt of adj.get(cur) ?? []) {
      if (nxt === target) return true;
      if (!seen.has(nxt)) {
        seen.add(nxt);
        stack.push(nxt);
      }
    }
  }
  return false;
}

function computeTaskReadinessDepths(rawTasks, adj) {
  const memoDepth = new Map();
  const predsMap = new Map(rawTasks.map((t) => [t.id, []]));
  for (const [u, succs] of adj.entries()) {
    for (const v of succs) predsMap.get(v).push(u);
  }
  const visiting = new Set();
  const getDepth = (id) => {
    if (memoDepth.has(id)) return memoDepth.get(id);
    if (visiting.has(id)) return 1;
    visiting.add(id);
    let d = 1;
    for (const p of predsMap.get(id) ?? []) {
      d = Math.max(d, 1 + getDepth(p));
    }
    visiting.delete(id);
    memoDepth.set(id, d);
    return d;
  };
  for (const t of rawTasks) getDepth(t.id);
  return memoDepth;
}

function mergeCoalescedTaskGroups(rawTasks, adj, memoDepth, coalesceMode) {
  const parent = new Map(rawTasks.map((t) => [t.id, t.id]));
  const findRoot = (x) => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    return r;
  };

  if (coalesceMode !== 'none') {
    for (let i = 0; i < rawTasks.length; i += 1) {
      for (let j = i + 1; j < rawTasks.length; j += 1) {
        const a = rawTasks[i];
        const b = rawTasks[j];
        if (!setsIntersect(a.ownsFiles, b.ownsFiles)) continue;
        if (coalesceMode === 'readiness' && memoDepth.get(a.id) !== memoDepth.get(b.id)) continue;
        const ra = findRoot(a.id);
        const rb = findRoot(b.id);
        if (ra !== rb && !canReach(adj, ra, rb) && !canReach(adj, rb, ra)) {
          parent.set(rb, ra);
        }
      }
    }
  }

  const groups = new Map();
  for (const t of rawTasks) {
    const r = findRoot(t.id);
    const list = groups.get(r) ?? [];
    list.push(t);
    groups.set(r, list);
  }
  return groups;
}

function wirePacketDependencies(packets, taskAdj, pktByTaskId) {
  const pktAdj = new Map(packets.map((p) => [p.tempId, new Set()]));
  const addPktEdge = (u, v) => {
    if (u === v || canReach(pktAdj, v, u)) return false;
    pktAdj.get(u).add(v);
    return true;
  };

  for (const [uTask, succTasks] of taskAdj.entries()) {
    const pu = pktByTaskId.get(uTask);
    for (const vTask of succTasks) {
      const pv = pktByTaskId.get(vTask);
      if (pu && pv && pu !== pv) addPktEdge(pu.tempId, pv.tempId);
    }
  }

  const ordered = packets.slice().sort(
    (a, b) => a.readyDepth - b.readyDepth || b.priorityScore - a.priorityScore || a.orderIdx - b.orderIdx,
  );

  for (let i = 0; i < ordered.length; i += 1) {
    for (let j = i + 1; j < ordered.length; j += 1) {
      const a = ordered[i];
      const b = ordered[j];
      const sharedWrite = a.ownsFiles.filter((f) => b.ownsFiles.includes(f));
      if (sharedWrite.length > 0) {
        if (addPktEdge(a.tempId, b.tempId)) {
          b.sequentialHandoffFiles = [...new Set([...b.sequentialHandoffFiles, ...sharedWrite])].sort();
        } else if (addPktEdge(b.tempId, a.tempId)) {
          a.sequentialHandoffFiles = [...new Set([...a.sequentialHandoffFiles, ...sharedWrite])].sort();
        }
      } else if (setsIntersect(a.ownsFiles, b.readOnlyDeps)) {
        addPktEdge(a.tempId, b.tempId);
      } else if (setsIntersect(b.ownsFiles, a.readOnlyDeps)) {
        addPktEdge(b.tempId, a.tempId);
      }
    }
  }

  const byTemp = new Map(packets.map((p) => [p.tempId, p]));
  for (const [u, succs] of pktAdj.entries()) {
    for (const v of succs) {
      byTemp.get(v)?.dependsOnTempIds.add(u);
    }
  }
  return pktAdj;
}

function coalesceAndBuildPacketDag(rawTasks, coalesceMode, sliceCatalog, tokenBudget, stacks) {
  const byId = new Map(rawTasks.map((t) => [t.id, t]));
  const adj = new Map(rawTasks.map((t) => [t.id, new Set()]));
  const addEdge = (u, v) => {
    if (u === v || !adj.has(u) || !adj.has(v) || canReach(adj, v, u)) return false;
    adj.get(u).add(v);
    return true;
  };

  for (const t of rawTasks) {
    for (const depId of t.dependsOnIds) {
      if (byId.has(depId)) addEdge(depId, t.id);
    }
  }
  for (let i = 0; i < rawTasks.length; i += 1) {
    for (let j = 0; j < rawTasks.length; j += 1) {
      if (i === j) continue;
      const writer = rawTasks[i];
      const reader = rawTasks[j];
      if (!setsIntersect(writer.ownsFiles, reader.ownsFiles) && setsIntersect(writer.ownsFiles, reader.readOnlyDeps)) {
        addEdge(writer.id, reader.id);
      }
    }
  }

  const memoDepth = computeTaskReadinessDepths(rawTasks, adj);
  const groups = mergeCoalescedTaskGroups(rawTasks, adj, memoDepth, coalesceMode);

  const packets = [];
  const pktByTaskId = new Map();
  let pktSeq = 1;

  for (const members of groups.values()) {
    members.sort((a, b) => b.priorityScore - a.priorityScore || a.orderIdx - b.orderIdx);
    const owns = [...new Set(members.flatMap((m) => m.ownsFiles))].sort();
    const ro = [...new Set(members.flatMap((m) => m.readOnlyDeps))].filter((f) => !owns.includes(f)).sort();
    const ruleTags = [...new Set(members.flatMap((m) => m.ruleTags))];
    const effort = round2(members[0].effort + members.slice(1).reduce((acc, m) => acc + m.effort * 0.75, 0));
    const slices = members.length === 1
      ? members[0].slices
      : selectSlicesForRuleTags(ruleTags, stacks, tokenBudget, sliceCatalog);

    const tempId = `RAW-PKT-${String(pktSeq).padStart(2, '0')}`;
    pktSeq += 1;
    const pkt = {
      tempId,
      readyDepth: minOf(members.map((m) => memoDepth.get(m.id) ?? 1), 1),
      priorityScore: maxOf(members.map((m) => m.priorityScore), 0),
      orderIdx: minOf(members.map((m) => m.orderIdx), 0),
      ownsFiles: owns,
      readOnlyDeps: ro,
      sequentialHandoffFiles: [],
      interventions: members.map((m) => m.id),
      titles: members.map((m) => m.title),
      effort,
      slices,
      dependsOnTempIds: new Set(),
    };
    packets.push(pkt);
    for (const m of members) pktByTaskId.set(m.id, pkt);
  }

  const pktAdj = wirePacketDependencies(packets, adj, pktByTaskId);
  return { packets, pktAdj };
}

function computePacketCriticalTailWeights(packets, pktAdj) {
  const byTemp = new Map(packets.map((p) => [p.tempId, p]));
  const cpMemo = new Map();
  const visiting = new Set();
  const getCpWeight = (id) => {
    if (cpMemo.has(id)) return cpMemo.get(id);
    if (visiting.has(id)) return byTemp.get(id)?.effort ?? 1;
    visiting.add(id);
    const base = byTemp.get(id)?.effort ?? 1;
    let tail = 0;
    for (const s of pktAdj.get(id) ?? []) tail = Math.max(tail, getCpWeight(s));
    visiting.delete(id);
    const total = round2(base + tail);
    cpMemo.set(id, total);
    return total;
  };
  for (const p of packets) getCpWeight(p.tempId);
  return cpMemo;
}

function scheduleBernsteinWaves(packets, pktAdj, maxWorkers) {
  const cpMemo = computePacketCriticalTailWeights(packets, pktAdj);
  const scheduledWave = new Map();
  const waves = [];
  let waveNum = 1;

  while (scheduledWave.size < packets.length && waveNum <= packets.length + 2) {
    const eligible = packets
      .filter((p) => !scheduledWave.has(p.tempId))
      .filter((p) => [...p.dependsOnTempIds].every((d) => scheduledWave.has(d) && scheduledWave.get(d) < waveNum))
      .sort(
        (a, b) => (cpMemo.get(b.tempId) - cpMemo.get(a.tempId))
          || (b.priorityScore - a.priorityScore)
          || (a.orderIdx - b.orderIdx),
      );

    const chosen = [];
    for (const cand of eligible) {
      if (chosen.length >= maxWorkers) break;
      const conflict = chosen.some(
        (q) => setsIntersect(cand.ownsFiles, q.ownsFiles)
          || setsIntersect(cand.ownsFiles, q.readOnlyDeps)
          || setsIntersect(cand.readOnlyDeps, q.ownsFiles),
      );
      if (!conflict) chosen.push(cand);
    }

    if (chosen.length === 0) {
      const fallback = packets.find((p) => !scheduledWave.has(p.tempId));
      if (!fallback) break;
      chosen.push(fallback);
    }

    for (const p of chosen) scheduledWave.set(p.tempId, waveNum);
    waves.push({ wave: waveNum, members: chosen });
    waveNum += 1;
  }

  const finalIdByTemp = new Map();
  let waveCollisions = 0;
  let waveRwRaces = 0;

  for (const w of waves) {
    w.members.forEach((p, idx) => {
      const pid = `PKT-W${w.wave}-${String(idx + 1).padStart(2, '0')}-${slugPacket(p.ownsFiles)}`;
      p.packetId = pid;
      p.wave = w.wave;
      finalIdByTemp.set(p.tempId, pid);
    });
    for (let i = 0; i < w.members.length; i += 1) {
      for (let j = i + 1; j < w.members.length; j += 1) {
        const a = w.members[i];
        const b = w.members[j];
        if (setsIntersect(a.ownsFiles, b.ownsFiles)) waveCollisions += 1;
        if (setsIntersect(a.ownsFiles, b.readOnlyDeps) || setsIntersect(a.readOnlyDeps, b.ownsFiles)) {
          waveRwRaces += 1;
        }
      }
    }
  }

  const tSerial = round2(packets.reduce((acc, p) => acc + p.effort, 0));
  const tParallelWave = round2(waves.reduce((acc, w) => acc + maxOf(w.members.map((m) => m.effort), 0), 0));
  const asyncCrit = packets.length ? maxOf(packets.map((p) => cpMemo.get(p.tempId) ?? p.effort), 0) : 0;

  return {
    waves,
    finalIdByTemp,
    waveCollisions,
    waveRwRaces,
    tSerial,
    tParallelWave,
    asyncCrit: round2(asyncCrit),
    speedupFactor: tParallelWave > 0 ? round2(tSerial / tParallelWave) : 1,
    asyncDagSpeedup: asyncCrit > 0 ? round2(tSerial / asyncCrit) : 1,
  };
}

function buildHarnessPayloads(workWaves, verifierPacket) {
  const waveSpecs = workWaves.map((w) => ({
    wave: w.wave,
    packets: w.packets.map((p) => ({
      packet_id: p.packet_id,
      owns_files: p.owns_files,
      read_only_deps: p.read_only_deps,
      context_slices: p.context_slices.map((s) => `${s.file}:L${s.start_line}-L${s.end_line}`),
      verify_cmd: p.acceptance_cmd,
    })),
  }));

  return {
    claude_code: {
      harness: 'claude_code',
      dispatch: 'parallel_task_calls_per_wave',
      waves: waveSpecs,
      terminal_verify: verifierPacket.acceptance_cmd,
    },
    codex: {
      harness: 'codex',
      dispatch: 'codex_exec_wave_barrier',
      waves: waveSpecs.map((w) => ({
        wave: w.wave,
        jobs: w.packets.map((p) => ({ id: p.packet_id, owns_files: p.owns_files, verify: p.verify_cmd })),
      })),
      terminal_verify: verifierPacket.acceptance_cmd,
    },
    antigravity_swarm: {
      harness: 'antigravity_swarm',
      workspace: 'inherit',
      waves: waveSpecs,
      terminal_verify: verifierPacket.acceptance_cmd,
    },
    cursor: {
      harness: 'cursor',
      dispatch: 'background_agents_disjoint_files',
      waves: waveSpecs,
      terminal_verify: verifierPacket.acceptance_cmd,
    },
  };
}

function buildEmptyOrchestrationResult(absRoot, maxWorkers, elapsedMs) {
  return {
    schema_version: 2,
    command: 'orchestrate',
    elapsed_ms: elapsedMs,
    provenance: 'Static-Lint',
    root: toPosix(absRoot),
    mode: 'single-agent',
    dispatch_mode: 'SINGLE_AGENT',
    gate_reason: '0 pending interventions requiring file edits.',
    invariants_verified: {
      write_disjoint_per_wave: true,
      read_write_race_free_per_wave: true,
      wave_collisions: 0,
      wave_rw_races: 0,
    },
    schedule_metrics: {
      total_interventions: 0,
      touched_files: 0,
      work_packets: 0,
      work_waves: 0,
      max_workers: maxWorkers,
      t_serial: 0,
      t_parallel: 0,
      t_parallel_wave: 0,
      speedup_factor: 1,
      async_dag_speedup: 1,
      naive_collision_tasks: 0,
      naive_collision_pct: 0,
    },
    checklist: [],
    waves: [],
    packets: [],
  };
}

export function orchestrateRepo(rootOrOpts = {}, maybeOpts = {}) {
  const opts = typeof rootOrOpts === 'string'
    ? { ...(maybeOpts ?? {}), root: rootOrOpts }
    : (rootOrOpts && typeof rootOrOpts === 'object' ? rootOrOpts : {});
  const t0 = process.hrtime.bigint();
  const absRoot = path.resolve(opts.root ?? '.');
  let st = null;
  try {
    st = statSync(absRoot);
  } catch {
    st = null;
  }
  if (!st?.isDirectory()) {
    throw new Error(`Root directory does not exist: ${opts.root ?? '.'}`);
  }

  const maxWorkers = Number.isInteger(opts.maxWorkers) && opts.maxWorkers >= 1
    ? Math.min(16, opts.maxWorkers)
    : 4;
  const tokenBudget = Number.isFinite(opts.tokenBudget) && opts.tokenBudget > 0
    ? Math.floor(opts.tokenBudget)
    : 600;
  const minSpeedup = Number.isFinite(opts.minSpeedup) && opts.minSpeedup >= 1 ? opts.minSpeedup : 1.5;
  const coalesceMode = ['readiness', 'coarse', 'none'].includes(opts.coalesce) ? opts.coalesce : 'readiness';

  const inventory = scanWorkspaceInventory(absRoot, { includeTools: false });
  const repoGraph = buildRepoCiGraph(absRoot, { files: inventory.files });
  const crossDeps = extractRepoCrossFileDeps(repoGraph, inventory);
  const sliceCatalog = loadReferenceSliceCatalog();
  const stacks = inventory.stacks ?? [];

  let sourcePlan = opts.plan ?? opts.interventions ?? null;
  if (typeof sourcePlan === 'string' && sourcePlan.trim()) {
    sourcePlan = JSON.parse(readBoundedText(sourcePlan.trim(), 10 * 1024 * 1024));
  }
  if (!sourcePlan) {
    sourcePlan = planRepo({
      root: absRoot,
      trace: opts.trace ?? null,
      tests: opts.tests ?? null,
      requiredChecks: opts.requiredChecks ?? null,
      rates: opts.rates ?? null,
      tokenBudget,
    });
  }

  const rawTasks = normalizeRawTasks(sourcePlan, crossDeps, sliceCatalog, tokenBudget, stacks);
  if (rawTasks.length === 0) {
    const elapsedEmpty = round2(Number(process.hrtime.bigint() - t0) / 1e6);
    return buildEmptyOrchestrationResult(absRoot, maxWorkers, elapsedEmpty);
  }

  const allTouchedFiles = [...new Set(rawTasks.flatMap((t) => t.ownsFiles))].sort();
  const naiveStats = measureNaiveCollisions(rawTasks);
  const { packets: rawPkts, pktAdj } = coalesceAndBuildPacketDag(
    rawTasks,
    coalesceMode,
    sliceCatalog,
    tokenBudget,
    stacks,
  );
  const sched = scheduleBernsteinWaves(rawPkts, pktAdj, maxWorkers);

  const formattedPackets = [];
  const formattedWaves = sched.waves.map((w) => {
    const wavePackets = w.members.map((p) => {
      const depIds = [...p.dependsOnTempIds]
        .map((tid) => sched.finalIdByTemp.get(tid))
        .filter(Boolean)
        .sort();
      const ownsCsv = p.ownsFiles.join(',');
      const pktObj = {
        packet_id: p.packetId,
        wave: w.wave,
        role: 'worker',
        title: p.titles.join(' + '),
        owns_files: p.ownsFiles,
        read_only_deps: p.readOnlyDeps,
        sequential_handoff_files: p.sequentialHandoffFiles,
        depends_on_packets: depIds,
        interventions: p.interventions,
        context_slices: p.slices,
        context_tokens: p.slices.reduce((acc, s) => acc + s.est_tokens, 0),
        estimated_effort_weight: p.effort,
        acceptance_cmd:
          `node skills/ci-craft/scripts/ci-craft.mjs verify --before HEAD --after . --owns-files "${ownsCsv}"`,
      };
      formattedPackets.push(pktObj);
      return pktObj;
    });
    return {
      wave: w.wave,
      wave_effort: round2(maxOf(w.members.map((m) => m.effort), 0)),
      packets: wavePackets,
    };
  });

  const lastWaveIds = formattedWaves.length > 0
    ? formattedWaves[formattedWaves.length - 1].packets.map((p) => p.packet_id)
    : [];
  const verifySlices = selectContextSlices(
    { tags: ['VERIFY', 'PROVENANCE'], stacks, tokenBudget, maxSlices: 2 },
    { catalog: sliceCatalog },
  );
  const verifierPacket = {
    packet_id: 'PKT-VERIFY-GATE',
    wave: formattedWaves.length + 1,
    role: 'verifier_gate',
    title: 'Closed-loop 7-guard post-edit repository diff verification',
    owns_files: [],
    read_only_deps: allTouchedFiles,
    sequential_handoff_files: [],
    depends_on_packets: lastWaveIds,
    interventions: [],
    context_slices: verifySlices,
    context_tokens: verifySlices.reduce((acc, s) => acc + s.est_tokens, 0),
    estimated_effort_weight: 0.5,
    acceptance_cmd: 'node skills/ci-craft/scripts/ci-craft.mjs verify --before HEAD --after .',
  };

  const staySingleAgent = allTouchedFiles.length <= 2 || sched.speedupFactor < minSpeedup;
  const gateReason = staySingleAgent
    ? (allTouchedFiles.length <= 2
        ? `Single-agent complexity gate: touched_files=${allTouchedFiles.length} `
          + '(<= 2 threshold) avoids multi-agent coordination overhead.'
        : `Single-agent complexity gate: wave_speedup=${sched.speedupFactor}x `
          + `(< ${minSpeedup}x threshold) keeps single-agent execution faster and cheaper.`)
    : `Parallel wave swarm justified: ${allTouchedFiles.length} touched files yield `
      + `${sched.speedupFactor}x wave speedup (>= ${minSpeedup}x) with 0 file collisions.`;

  const scheduleMetrics = {
    total_interventions: rawTasks.length,
    touched_files: allTouchedFiles.length,
    work_packets: formattedPackets.length,
    work_waves: formattedWaves.length,
    max_workers: staySingleAgent ? 1 : maxWorkers,
    t_serial: sched.tSerial,
    t_parallel: sched.tParallelWave,
    t_parallel_wave: sched.tParallelWave,
    speedup_factor: sched.speedupFactor,
    async_dag_speedup: sched.asyncDagSpeedup,
    naive_collision_tasks: naiveStats.collidingTasks,
    naive_collision_pct: naiveStats.collisionPct,
  };

  const elapsedMs = round2(Number(process.hrtime.bigint() - t0) / 1e6);
  if (staySingleAgent) {
    const checklist = formattedPackets.map((p, idx) => ({
      step: idx + 1,
      id: p.packet_id,
      title: p.title,
      interventions: p.interventions,
      owns_files: p.owns_files,
      read_only_deps: p.read_only_deps,
      context_slices: p.context_slices,
      verify_cmd: p.acceptance_cmd,
    }));
    return {
      schema_version: 2,
      command: 'orchestrate',
      elapsed_ms: elapsedMs,
      provenance: 'Static-Lint',
      root: toPosix(absRoot),
      mode: 'single-agent',
      dispatch_mode: 'SINGLE_AGENT',
      gate_reason: gateReason,
      invariants_verified: {
        write_disjoint_per_wave: true,
        read_write_race_free_per_wave: true,
        wave_collisions: sched.waveCollisions,
        wave_rw_races: sched.waveRwRaces,
      },
      schedule_metrics: scheduleMetrics,
      checklist,
      verifier_gate: verifierPacket,
      packets: formattedPackets,
    };
  }

  const allPacketsWithGate = [...formattedPackets, verifierPacket];
  return {
    schema_version: 2,
    command: 'orchestrate',
    elapsed_ms: elapsedMs,
    provenance: 'Static-Lint',
    root: toPosix(absRoot),
    mode: 'parallel-waves',
    dispatch_mode: 'PARALLEL_WAVE_SWARM',
    gate_reason: gateReason,
    coalesce_strategy: coalesceMode,
    invariants_verified: {
      write_disjoint_per_wave: sched.waveCollisions === 0,
      read_write_race_free_per_wave: sched.waveRwRaces === 0,
      wave_collisions: sched.waveCollisions,
      wave_rw_races: sched.waveRwRaces,
    },
    schedule_metrics: scheduleMetrics,
    waves: [
      ...formattedWaves,
      { wave: verifierPacket.wave, wave_effort: verifierPacket.estimated_effort_weight, packets: [verifierPacket] },
    ],
    verifier_gate: verifierPacket,
    packets: allPacketsWithGate,
    harness_payloads: buildHarnessPayloads(formattedWaves, verifierPacket),
  };
}

export function formatOrchestrateCompact(res) {
  return `${JSON.stringify(res)}\n`;
}

export function formatOrchestrateMd(res) {
  const sm = res.schedule_metrics;
  const inv = res.invariants_verified;
  const lines = [
    `## CI Work-Graph Orchestration (\`${res.mode}\` · \`${res.dispatch_mode}\`)`,
    `- **Decision:** ${escapeMd(res.gate_reason)}`,
    `- **Metrics:** Interventions=**${sm.total_interventions}** | Touched Files=**${sm.touched_files}** `
      + `| Packets=**${sm.work_packets}** | Waves=**${sm.work_waves}** `
      + `| Speedup=**${sm.speedup_factor}x** (\`T_serial=${sm.t_serial} -> T_parallel=${sm.t_parallel}\`)`,
    `- **Safety:** WW Collisions=**${inv.wave_collisions}** | RW Races=**${inv.wave_rw_races}** `
      + `(prevented **${sm.naive_collision_pct}%** naive parallel collisions)`,
  ];

  if (res.mode === 'single-agent') {
    if (res.checklist?.length) {
      lines.push(
        '',
        '### Ordered Single-Agent Checklist',
        '| Step | Packet | Owns Files | Context Slices |',
        '| ---: | :--- | :--- | :--- |',
        ...res.checklist.map((c) => {
          const sl = (c.context_slices ?? []).map((s) => `${s.file}:L${s.start_line}-L${s.end_line}`).join(', ');
          return `| ${c.step} | \`${escapeMd(c.id)}\` | \`${escapeMd(c.owns_files.join(', '))}\` | \`${escapeMd(sl)}\` |`;
        }),
      );
    }
    if (res.verifier_gate) {
      lines.push('', `- **Terminal Gate:** \`${res.verifier_gate.acceptance_cmd}\``);
    }
    return `${lines.join('\n')}\n`;
  }

  lines.push(
    '',
    '### Bernstein-Disjoint Execution Waves',
    '| Wave | Packet | Role | Owns Files | Read-Only Deps | Context Slices |',
    '| ---: | :--- | :--- | :--- | :--- | :--- |',
    ...res.packets.map((p) => {
      const sl = (p.context_slices ?? []).map((s) => `${s.file}:L${s.start_line}-L${s.end_line}`).join(', ');
      const ownsDesc = escapeMd(p.owns_files.join(', ') || '(read-only)');
      const roDesc = escapeMd(p.read_only_deps.join(', ') || 'none');
      return `| ${p.wave} | \`${escapeMd(p.packet_id)}\` | \`${p.role}\` | \`${ownsDesc}\` | \`${roDesc}\` | \`${escapeMd(sl)}\` |`;
    }),
  );
  return `${lines.join('\n')}\n`;
}

export function runOrchestrateCli(argv = process.argv.slice(2), io = {}) {
  const writeOut = io.stdout ?? ((s) => process.stdout.write(s));
  let fmtHint = 'json';
  for (let i = 0; i < argv.length; i += 1) {
    if ((argv[i] === '--format' && argv[i + 1] === 'md') || argv[i] === '--format=md') fmtHint = 'md';
  }

  try {
    const { values } = parseArgs({
      args: argv,
      strict: true,
      options: {
        root: { type: 'string', default: '.' },
        repo: { type: 'string' },
        plan: { type: 'string' },
        'max-workers': { type: 'string', default: '4' },
        'token-budget': { type: 'string', default: '600' },
        'min-speedup': { type: 'string', default: '1.5' },
        coalesce: { type: 'string', default: 'readiness' },
        trace: { type: 'string' },
        tests: { type: 'string', multiple: true },
        'required-checks': { type: 'string' },
        rates: { type: 'string' },
        format: { type: 'string', default: 'json' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });

    if (values.help) {
      writeOut(`${ORCHESTRATE_USAGE}\n`);
      return 0;
    }
    if (!['json', 'compact', 'md'].includes(values.format)) {
      throw new Error(`Invalid --format: ${values.format} (expected json|compact|md)`);
    }
    const maxWorkers = Number(values['max-workers']);
    if (!Number.isInteger(maxWorkers) || maxWorkers < 1 || maxWorkers > 32) {
      throw new Error(`Invalid --max-workers: ${values['max-workers']}`);
    }
    const tokenBudget = Number(values['token-budget']);
    if (!Number.isFinite(tokenBudget) || tokenBudget <= 0) {
      throw new Error(`Invalid --token-budget: ${values['token-budget']}`);
    }
    const minSpeedup = Number(values['min-speedup']);
    if (!Number.isFinite(minSpeedup) || minSpeedup < 1) {
      throw new Error(`Invalid --min-speedup: ${values['min-speedup']}`);
    }
    if (!['readiness', 'coarse', 'none'].includes(values.coalesce)) {
      throw new Error(`Invalid --coalesce: ${values.coalesce} (expected readiness|coarse|none)`);
    }

    const explicitRoot = argv.some((a) => a === '--root' || a.startsWith('--root='));
    const rootDir = !explicitRoot && values.repo && existsSync(values.repo) ? values.repo : values.root;
    const res = orchestrateRepo({
      root: rootDir,
      plan: values.plan ?? null,
      maxWorkers,
      tokenBudget,
      minSpeedup,
      coalesce: values.coalesce,
      trace: values.trace ?? null,
      tests: values.tests?.length ? values.tests : null,
      requiredChecks: values['required-checks'] ?? null,
      rates: values.rates ?? null,
    });

    if (values.format === 'md') writeOut(formatOrchestrateMd(res));
    else if (values.format === 'compact') writeOut(formatOrchestrateCompact(res));
    else writeOut(`${JSON.stringify(res, null, 2)}\n`);
    return 0;
  } catch (err) {
    if (io.stderr) io.stderr(`${sanitizeIdentifier(err.message, 500)}\n`);
    else emitCliError(err.message, fmtHint);
    return 1;
  }
}
