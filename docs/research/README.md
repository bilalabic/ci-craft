# Research & Architecture Archive

This directory preserves the original pre-implementation research, independent verification audit, and Phase 2 Architecture Decision Record (ADR) produced on **2026-12-06** prior to building [`bilalabic/ci-craft`](../../README.md).

> **Distribution Note:** Everything under `docs/research/` lives outside `skills/ci-craft/`. Users installing `ci-craft` via `npx skills add` or `gh skill install` do **not** download these archive documents or pay any active-context token cost for them.

## Documents in This Archive

| File | Phase | Date | Role |
| :--- | :---: | :---: | :--- |
| [`ci-cd-optimization-research-report.md`](./ci-cd-optimization-research-report.md) | Phase 1 | `2026-12-06` | Deep domain synthesis of the CI/CD optimization ecosystem (tools, skills, caching, incremental builds, test acceleration, runner platforms, and cited industry case studies) verified across four research tracks. |
| [`verification-log.md`](./verification-log.md) | Phase 1 | `2026-12-06` | Independent audit ledger spot-checking primary sources, licenses (SPDX), version tags, pricing figures, CVEs, and YAML snippets across all four Phase 1 tracks prior to synthesis. |
| [`phase2-architecture-adr.md`](./phase2-architecture-adr.md) | Phase 2 | `2026-12-06` | Adversarial architecture teardown of Phase 1 §9, validation & benchmarking harness design, and the binding Unified ADR synthesizing cross-agent spec compatibility, lifecycle routing, metrics, and runtime decisions. |

## How These Documents Relate (Supersession Notice)

The three files preserve **100% of original technical findings, citations, tables, and audit records** (zero technical content deleted), normalized strictly for public archival release in two ways:
1. **Encoding & line endings:** UTF-8 without BOM and LF (`\n`) line endings.
2. **Local workstation path redaction:** 14 lines referencing private host paths or internal session UUIDs were replaced with portable archive tokens (`<workspace>/`, `<research-archive>/`), and 5 local `file:///` links were converted to relative archive links (`./verification-log.md`, `./ci-cd-optimization-research-report.md`) or plain code references for unbundled scratch inputs.

**Important:** [`phase2-architecture-adr.md`](./phase2-architecture-adr.md) (§1 and §3) **explicitly supersedes Phase 1 §9's preliminary skill blueprint** where the two diverge. Key overrides enacted for `v1.0.0`:

| Topic | Phase 1 §9 Preliminary Sketch | Phase 2 Unified ADR (Shipped in `v1.0.0`) |
| :--- | :--- | :--- |
| **Repository & skill name** | `ci-cd-optimizer` | **`bilalabic/ci-craft`** / skill **`ci-craft`** (avoids active collisions and covers full testing + CI/CD lifecycle) |
| **Directory layout** | Bare-root `SKILL.md` | **`skills/ci-craft/SKILL.md`** (canonical layout for `gh skill publish`, `npx skills add`, `skills-ref`, and clean `skills-lock.json` v2 hashes) |
| **Script runtime** | Python-only `scripts/profile_gha.py` | **Zero-dependency Node.js ESM (`.mjs`, Node `>= 22.0.0`)** + inline `gh api --jq` fallback |
| **Platform scope** | GitHub Actions only | **Platform-agnostic core + GitHub Actions primary + GitLab CI secondary** + 8-primitive cross-CI extension contract |
| **Lifecycle model** | Single brownfield-only loop ("profile 30–50 runs first") | **4-Axis Capability State Matrix (`C×T×P×O` + flags)** routing to **6 composable modes** (max 2/PR) |
| **Verification gate** | 4 mandatory local binaries (`actionlint`, `zizmor`, `ghalint`, `pinact`) | **3-Tier Verification Ladder** (Native → pinned read-only container → offline heuristic `audit-ci.mjs` with explicit tier label) |
| **Baseline reference filename** | Year-stamped `baseline-2026.md` | Evergreen **`references/platform-baseline.md`** with `last_verified` metadata and a 90-day staleness threshold |
| **API telemetry correctness** | Default job fetch (`?filter=latest`) & `updatedAt - createdAt` | **`?filter=all`** when `run_attempt > 1`, per-attempt interval union, indirect prompt-injection sanitization, and parameterized billing models |
| **Provenance labels** | Informal mix | Standardized **6 provenance labels** (`Measured-Local`, `Measured-CI-Live`, `Replayed-Trace-Fixture`, `Static-Lint`, `Projected-Model`, `Longitudinal-External`) |

## Point-in-Time Snapshot Caveat

Version numbers, runner prices, EOL milestones, CVEs, and historical snapshot figures inside these archive documents reflect primary sources checked on **`2026-12-06`**. For ongoing runtime use, rely on `skills/ci-craft/references/platform-baseline.md` and live verification queries rather than treating archived snapshots as permanently current.
