# Research & Architecture Archive

This directory preserves the original pre-implementation research, independent verification audit, and Phase 2 Architecture Decision Record (ADR) produced on **2026-12-06** prior to building [`bilalabic/ci-craft`](../../README.md). For live skill instructions, scripts, and current baseline data, read [`skills/ci-craft/SKILL.md`](../../skills/ci-craft/SKILL.md) and [`docs/architecture.md`](../architecture.md).

> [!NOTE]
> **Distribution Note:** Everything under `docs/research/` lives outside `skills/ci-craft/` and is marked `linguist-documentation` in [`.gitattributes`](../../.gitattributes). Users installing `ci-craft` via `npx skills add` or `gh skill install` download **0 bytes** of this archive and pay **0 active-context tokens** for it.

## Documents in This Archive

| File | Phase | Date | Role |
| :--- | :---: | :---: | :--- |
| [`ci-cd-optimization-research-report.md`](./ci-cd-optimization-research-report.md) | Phase 1 | `2026-12-06` | Deep domain synthesis of the CI/CD optimization ecosystem (tools, skills, caching, incremental builds, test acceleration, runner platforms, and cited industry case studies) verified across four research tracks. |
| [`verification-log.md`](./verification-log.md) | Phase 1 | `2026-12-06` | Independent audit ledger spot-checking primary sources, licenses (SPDX), version tags, pricing figures, CVEs, and YAML snippets across all four Phase 1 tracks prior to synthesis. |
| [`phase2-architecture-adr.md`](./phase2-architecture-adr.md) | Phase 2 | `2026-12-06` | Adversarial architecture teardown of Phase 1 §9, validation & benchmarking harness design, and the binding Unified ADR synthesizing cross-agent spec compatibility, lifecycle routing, metrics, and runtime decisions. |

## Repository Lineage

| Milestone | Ref / Date | Scope & Key Changes |
| :--- | :--- | :--- |
| **Phase 1 Research** | `2026-12-06` | Initial 4-track synthesis (`ci-cd-optimization-research-report.md`) and verification ledger (`verification-log.md`). |
| **Phase 2 Unified ADR** | `2026-12-06` | Red-team review and binding architecture decision record (`phase2-architecture-adr.md`) overriding Phase 1 §9. |
| **`v1.0.0` Initial Release** | `10d56cf` · `40` files | Shipped `skills/ci-craft/` (`12` files: `SKILL.md`, `7` references, `3` CLI scripts + `lib/stats.mjs`), `tests/`, `.github/workflows/ci.yml`, and this archive. |
| **Docs & Visual Split** | `482ab7a` · `49` files | Streamlined `README.md`, extracted `docs/{installation,architecture,benchmarks}.md`, and added `6` dark/light editorial SVGs under `docs/assets/` (`0` bytes changed in `skills/ci-craft/`). |
| **`v1.1.0` Frontier Upgrade** | `2026-12-07` · `60` files | Frontier token compression (`SKILL.md` `-40.1%` to `7,389` B; `16` skill files), single-source `assets/baseline.json`, `scripts/analyze-tests.mjs` (`O3` JUnit/CTRF/Playwright), `references/mobile-ci.md`, repo-level `evals/`, live `glab` profiling, and `audit-ci.mjs` / `profile-ci.mjs` hardening. |

## Archival Normalization & Redactions

The three files preserve the original technical findings, citations, tables, and audit records (zero technical sections deleted), normalized for public archival release in three minimal ways:
1. **Encoding & line endings:** UTF-8 without BOM and strict LF (`\n`) line endings.
2. **Redactions (`15` lines total):** `14` original lines referencing private host paths or internal session UUIDs were replaced with portable archive tokens (`<workspace>/`, `<research-archive>/`), and `5` local `file:///` links in report §10.3 (plus the report link in `verification-log.md`) were converted to relative archive links (`./verification-log.md`, `./ci-cd-optimization-research-report.md`) or plain code references for unbundled scratch inputs. In `v1.1.0`, `1` additional line in `phase2-architecture-adr.md` (§3.7 item 5, originally L522) was redacted to remove local workstation CLI auth topology and classic token scope details (`P1-33`).
3. **Minimal syntax hygiene & banners (`v1.1.0`):** Quoted the unquoted `env: ` scalar in Phase 1 Example 10 (originally L1439, `P1-32`) so all `11/11` fenced YAML examples parse cleanly under YAML 1.2, and added top-of-file `ARCHIVAL SNAPSHOT` banners (`P1-34`).

*(Scratch & metadata note: References to `01-*.md`–`04-*.md`, `p2-01..03*.md`, `.metadata.json`, `@agent` handles, and `#seq` tags point to unbundled internal synthesis working logs from `2026-12-06` [`P2-56`]. Pre-redaction byte/link tallies inside `verification-log.md` — e.g., `218,139` B vs. post-redaction `217,599` B before the banner, `24` unique / `30` total `#anchor` links, and `129/132` clickable HTTP rows — reflect the draft inspected prior to archival normalization.)*

## Phase 1 §9 → Phase 2 ADR Overrides

[`phase2-architecture-adr.md`](./phase2-architecture-adr.md) (§1 and §3) **explicitly supersedes Phase 1 §9's preliminary skill blueprint** where the two diverge. Key overrides enacted starting in `v1.0.0`:

| Topic | Phase 1 §9 Preliminary Sketch | Phase 2 Unified ADR (Shipped) |
| :--- | :--- | :--- |
| **Repository & skill name** | `ci-cd-optimizer` | **`bilalabic/ci-craft`** / skill **`ci-craft`** (avoids active collisions and covers full testing + CI/CD lifecycle) |
| **Directory layout** | Bare-root `SKILL.md` | **`skills/ci-craft/SKILL.md`** (canonical layout for `gh skill publish`, `npx skills add`, and clean `skills-lock.json` v2 hashes) |
| **Script runtime** | Python-only `scripts/profile_gha.py` | **Zero-dependency Node.js ESM (`.mjs`, Node `>= 22.0.0`)** + inline `gh api --jq` fallback |
| **Platform scope** | GitHub Actions only | **Platform-agnostic core + GitHub Actions primary + GitLab CI secondary** + 8-primitive cross-CI extension contract |
| **Lifecycle model** | Single brownfield-only loop ("profile 30–50 runs first") | **4-Axis Capability State Matrix (`C×T×P×O` + flags)** routing to **6 composable modes** |
| **Verification gate** | 4 mandatory local binaries (`actionlint`, `zizmor`, `ghalint`, `pinact`) | **3-Tier Verification Ladder** (Native → pinned read-only container → offline heuristic `audit-ci.mjs` with explicit tier label) |
| **Baseline reference filename** | Year-stamped `baseline-2026.md` | Evergreen **`references/platform-baseline.md`** (backed by **`assets/baseline.json`** in `v1.1.0`) with `last_verified` metadata and a 90-day staleness threshold |
| **API telemetry correctness** | Default job fetch (`?filter=latest`) & `updatedAt - createdAt` | **`?filter=all`** when `attempt > 1`, per-attempt interval union, indirect prompt-injection sanitization, and parameterized billing models |
| **Provenance labels** | Informal mix | Standardized **6 provenance labels** (`Measured-Local`, `Measured-CI-Live`, `Replayed-Trace-Fixture`, `Static-Lint`, `Projected-Model`, `Longitudinal-External`) |

## Known Errata & Snapshot Divergences

Historical issues cataloged during the `2026-12-06` comprehensive audit (`P1-32`, `P2-48..55`). Do **not** copy archived snippets blindly into production workflows; use the live templates in [`skills/ci-craft/`](../../skills/ci-craft/SKILL.md).

| ID | Archived Location *(pre-banner line)* | Status | Summary & Canonical Replacement |
| :--- | :--- | :---: | :--- |
| **`P1-32`** | `ci-cd-optimization-research-report.md` Ex. 10 (`L1439`) | **Patched** | Unquoted `env: ` in `- name: Build & pack package (env: ...)` triggered a YAML 1.2 nested-mapping parse error (missed by `verification-log.md` `L184`). Quoted in place; all `11/11` fenced YAML blocks now parse cleanly. |
| **`P2-48`** | `phase2-architecture-adr.md` §1/§3.4 (`L62-63, L168, L188, L478`) | **Superseded** | Listed nonexistent `gh run list --json` fields `runStartedAt` and `runAttempt` (REST snake_case differs from CLI camelCase). Live `profile-ci.mjs` uses valid `startedAt` and `attempt`. |
| **`P2-49`** | `ci-cd-optimization-research-report.md` §6 Ex. 1, 6, 10, 11 | **Erratum** | **Ex. 1** (`L692-707`) omits `startedAt,attempt`, `?filter=all`, `.labels` (used `.runner_group_name`), and `>= 0` clock-skew clamp. **Ex. 6** (`L1084-1128`) uses `lookup-only: true` and skips `build.sh` on hit without ever restoring/saving `dist/`. **Ex. 10** (`L1419`) omits `--diff-filter` & `-d` directory guard. **Ex. 11** (`L1532`) uses two-dot `git diff` instead of three-dot `${BASE}...HEAD`. Use [`gha-patterns.md`](../../skills/ci-craft/references/gha-patterns.md) and `profile-ci.mjs`. |
| **`P2-50`** | `ci-cd-optimization-research-report.md` §5.5 (`L656`; ADR `L75`) | **Erratum** | Job-split breakeven equation omits `+\Delta O_{\text{var}}` on the LHS; intended form is `O + \Delta O_{\text{var}} + \max(t_1, t_2) < O + t_1 + t_2 \iff \min(t_1, t_2) > \Delta O_{\text{var}}`. Use `calc-breakeven.mjs split`. |
| **`P2-51`** | `phase2-architecture-adr.md` (`L40, L229-231, L365`) | **Superseded** | Notes `p95 == max` for `N < 20` (true only for nearest-rank). Shipped `scripts/lib/stats.mjs` uses pure Hyndman-Fan **R-7** linear interpolation and flags `p95_unreliable: n < 20`. |
| **`P2-52`** | `phase2-architecture-adr.md` §3.3 (`L216, L358, L396-457`) | **Superseded** | Pre-build token/line estimates, directory layout, and `node tests/run-all.mjs` diverged from shipped `v1.0.0` (`49` files at `482ab7a`) and `v1.1.0` (compressed Markdown, `assets/baseline.json`, `analyze-tests.mjs`, `mobile-ci.md`, `evals/`). See [`docs/architecture.md`](../architecture.md#progressive-disclosure--honest-token-budgets). |
| **`P2-53`** | `phase2-architecture-adr.md` §3.4 (`L474-480`) | **Superseded** | CLI flags and JSON schemas expanded in `v1.0.0` and `v1.1.0` (while preserving `"schema_version": 1`). See [`docs/architecture.md#complete-flag-reference`](../architecture.md#complete-flag-reference). |
| **`P2-54`** | `ci-cd-optimization-research-report.md` (`L22, L515, L519, L786, L817, L837-1263`) | **Snapshot drift** | `starslingdev/skills` grew rapidly between Phase 1 and same-day ADR `C12` (raw star counts are excluded from authored docs); Example 2 pins `node-version: '22'` (EOL `2027-04-30`; current baseline targets Node `24`/`26` LTS); §5.1/§9.2 cold-vs-warm API note conflicts with §8.2 #3 (`cache-hit` is not exposed by GitHub's job API); `L519` cites workflow-run `completed_at` (actual run field is `updated_at`); Ex. 3–8 omit `concurrency:`. |
| **`P2-55`** | `phase2-architecture-adr.md` Fixture 2 (`L260`) & Fixture 3 (`L294`) | **Typo** | Heading off-by-one counts: `L260` writes *"14 Intentional Verified Defects"* above **15** numbered items; `L294` writes *"(5 real git branch commits in tmpdir)"* above **6** items. |

## Point-in-Time Snapshot Caveat

Version numbers, runner prices, EOL milestones, CVEs, and historical snapshot figures inside these archive documents reflect primary sources checked on **`2026-12-06`**. For ongoing runtime use, rely on [`skills/ci-craft/references/platform-baseline.md`](../../skills/ci-craft/references/platform-baseline.md), `skills/ci-craft/assets/baseline.json`, and live verification queries rather than treating archived snapshots as permanently current.
