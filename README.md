# ci-craft

**Cross-agent skill for full-lifecycle CI/CD and testing engineering: bootstrap test suites, stabilize flaky runs, retrofit monorepos, measure bottlenecks, harden workflows, and speed up pipelines.**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](./LICENSE)
[![Agent Skills Spec](https://img.shields.io/badge/Agent_Skills-agentskills.io-2ea44f.svg)](https://agentskills.io/specification)
[![Node.js >= 22](https://img.shields.io/badge/Scripts-Node.js_%3E%3D22_(zero--dep)-339933.svg)](./skills/ci-craft/scripts/)
[![Version 1.0.0](https://img.shields.io/badge/Release-v1.0.0-informational.svg)](./CHANGELOG.md)

---

## Why `ci-craft` Exists

Most CI/CD prompt templates assume every repository already has passing tests, GitHub Actions workflows, and weeks of clean API run history — and then optimize blindly for speed or raw coverage percentages. Real repositories are messier: empty greenfield directories, untested legacy monoliths, monorepos where only one service has CI, fast-but-flaky pipelines masked by retries, and air-gapped clones without live API tokens.

`ci-craft` closes that gap with four core principles:

- **Full lifecycle, not just brownfield speed hacks:** Deterministic state classification routes empty repos, legacy monoliths, asymmetric monorepos, flaky suites, and mature pipelines to the right workflow — capped at **2 active modes per PR**.
- **Anti-coverage-theater testing:** Treats line coverage strictly as a gap diagnostic (never a vanity target), picks test shapes by architecture (Pyramid, Trophy, Honeycomb, Characterization Funnel), and separates execution constraints (Google Small/Medium/Large + hermeticity) from scope.
- **Evidence-first, non-parametric measurement:** Offloads critical-path DAG interval unions, `?filter=all` retry/flake accounting, billing rounding tax, cache/split breakeven math, and Mann-Whitney U comparisons to deterministic scripts — tagging every metric with explicit provenance labels and rejecting fabricated numbers or SHAs.
- **Zero-dependency distributed skill tree:** Everything under [`skills/ci-craft/`](./skills/ci-craft/) ships as pure Markdown plus self-contained Node.js ESM (`.mjs`, Node `>= 22.0.0`) with **zero `node_modules`**, **zero symlinks**, and an offline core usable in any Agent Skills-compatible harness.

---

## Installation

`ci-craft` conforms to the open [Agent Skills specification](https://agentskills.io/specification) at `skills/ci-craft/SKILL.md` (with a thin `.claude-plugin/marketplace.json` for native Claude Code installation).

### Universal Installers (Recommended)

```bash
# Vercel skills CLI (Node.js >= 22.20; writes deterministic skills-lock.json v2)
npx skills add bilalabic/ci-craft
npx skills add bilalabic/ci-craft@v1.0.0 --skill ci-craft   # pinned release tag
npx skills add bilalabic/ci-craft -g                        # global user scope
npx skills use bilalabic/ci-craft@ci-craft                  # ephemeral zero-install

# GitHub CLI native installer (gh >= 2.90.0; zero Node.js required)
gh skill install bilalabic/ci-craft ci-craft
gh skill install bilalabic/ci-craft ci-craft@v1.0.0         # pinned release tag
gh skill preview bilalabic/ci-craft ci-craft                # inspect before installing
```

### Cross-Agent Installation Matrix

| Agent / Harness | Project Skill Path | Global / User Path | Recommended Install Command |
| :--- | :--- | :--- | :--- |
| **Antigravity** (IDE / CLI / 2.0) | `.agents/skills/` | `~/.gemini/config/skills/` | `gh skill install bilalabic/ci-craft ci-craft --agent antigravity` *(also `antigravity-cli`, `antigravity2.0`)* or `npx skills add bilalabic/ci-craft` |
| **Claude Code** | `.claude/skills/` | `~/.claude/skills/` | In-chat: `/plugin marketplace add bilalabic/ci-craft` then `/plugin install ci-craft@ci-craft` (or `npx skills add bilalabic/ci-craft --skill ci-craft -a claude-code` / `gh skill install bilalabic/ci-craft ci-craft --agent claude-code --scope user`) |
| **OpenAI Codex** | `.agents/skills/` | `~/.agents/skills/` | `npx skills add bilalabic/ci-craft` or `gh skill install bilalabic/ci-craft ci-craft --agent codex` |
| **Cursor** | `.cursor/skills/`, `.agents/skills/` | `~/.cursor/skills/`, `~/.agents/skills/` | `npx skills add bilalabic/ci-craft` or `gh skill install bilalabic/ci-craft ci-craft --agent cursor` |
| **GitHub Copilot** (VS Code / CLI) | `.github/skills/`, `.agents/skills/` | `~/.copilot/skills/`, `~/.agents/skills/` | `gh skill install bilalabic/ci-craft ci-craft` |
| **Gemini CLI** | `.gemini/skills/`, `.agents/skills/` | `~/.gemini/skills/`, `~/.agents/skills/` | `gemini skills install https://github.com/bilalabic/ci-craft` (or `npx skills add bilalabic/ci-craft`) |
| **OpenCode** | `.agents/skills/` | `~/.config/opencode/skills/` | `npx skills add bilalabic/ci-craft` or `gh skill install bilalabic/ci-craft ci-craft --agent opencode` |
| **Manual Clone** *(no CLI installer)* | `.agents/skills/ci-craft/` | *(see agent column)* | Copy `skills/ci-craft/` directly into your agent's skill folder (avoid symlinks on Windows) |

#### Manual Clone Example

```bash
git clone --depth 1 --branch v1.0.0 https://github.com/bilalabic/ci-craft.git /tmp/ci-craft
mkdir -p .agents/skills
cp -R /tmp/ci-craft/skills/ci-craft .agents/skills/ci-craft
```

On Windows PowerShell:

```powershell
git clone --depth 1 --branch v1.0.0 https://github.com/bilalabic/ci-craft.git "$env:TEMP\ci-craft"
New-Item -ItemType Directory -Force -Path ".agents\skills" | Out-Null
Copy-Item -Recurse -Force "$env:TEMP\ci-craft\skills\ci-craft" ".agents\skills\ci-craft"
```

---

## Quickstart & Example Prompts

Invoke `ci-craft` naturally (or via your harness's explicit trigger such as `/ci-craft` or `$ci-craft`). It activates for testing architecture and CI/CD lifecycle engineering — and explicitly stays out of inner-loop feature TDD, general UI coding, and production Terraform/Kubernetes CD deployments.

- **Bootstrap (new project, zero tests, zero CI):**
  > "Set up a fast, lean test harness and GitHub Actions CI workflow for this service without premature sharding or boilerplate coverage tests."
- **Stabilize Flakiness:**
  > "Our PR checks pass only after re-running failed jobs. Profile recent run attempts with retries included, pinpoint flaky tests, and propose root-cause fixes rather than blind timeouts."
- **Retrofit Monorepo:**
  > "Audit our monorepo packages and workflows, keep existing passing backend tests intact, add a missing frontend test baseline, and wire selective path filtering with a required aggregator check."
- **Accelerate & Cost-Tune:**
  > "Profile our last 20 GitHub Actions runs on the critical path, check whole-minute billing rounding waste and cache quota churn, and prioritize the top reversible speed and cost wins."

### Direct CLI Usage (Bundled Zero-Dep Scripts)

All scripts require only **Node.js `>= 22.0.0`**, default to `--format json` (or `--format md`), support `--help`, and are strictly read-only:

```bash
# Offline <30s 4-axis repo fingerprint + Tier-C static workflow scan
node skills/ci-craft/scripts/audit-ci.mjs --root . --mode all --format md

# Live GitHub Actions telemetry (requires authenticated gh CLI)
node skills/ci-craft/scripts/profile-ci.mjs --platform gha --repo owner/repo --limit 20 --format md

# Offline replay against a recorded or normalized JSON trace (zero network)
node skills/ci-craft/scripts/profile-ci.mjs --platform auto --input path/to/trace.json --format json

# Breakeven calculators & deterministic A/B benchmark comparator
node skills/ci-craft/scripts/calc-breakeven.mjs cache --size-mb 180 --cold-sec 30 --miss-rate 0.25
node skills/ci-craft/scripts/calc-breakeven.mjs split --overhead-sec 45 --tasks 25,35,40 --billing-model whole-minute-ceil --rate-usd 0.006
node skills/ci-craft/scripts/calc-breakeven.mjs bench --before 410,402,418,409,415,406,412 --after 180,176,184,179,182,175,181
```

---

## Lifecycle Model: 4-Axis State Matrix & 6 Composable Modes

Instead of an ambiguous *Greenfield / Brownfield / Mixed* label, `ci-craft` inspects four orthogonal axes (`C × T × P × O`) plus health modifier flags in under 30 seconds:

| Axis | Codes & States | Modifier Flags |
| :--- | :--- | :--- |
| **C — Codebase & Topology** | `C0` Empty/stub · `C1` Single-unit active · `C2` Legacy monolith (`>= 50k` LOC or `>= 250` single-root source files **AND** repo age `> 2 yrs`) · `C3` Multi-package monorepo | Per-package sub-states rolled up to lowest active tier |
| **T — Test Suite** | `T0` Absent *(guards default `npm init` stub)* · `T1` Partial / asymmetric · `T2` Substantive & runnable | `[flaky]`, `[slow]`, `[shallow]`, `[asymmetric]` |
| **P — CI Pipeline** | `P0` Absent · `P1` Broken / minimal / fragmented / multi-provider · `P2` Functional single-tier · `P3` Mature multi-tier | `[stale]`, `[insecure]` |
| **O — Observability** | `O0` Offline / no API access · `O1` Cold history (`< 10` runs) · `O2` Standard API / trace (`>= 10` runs) · `O3` Rich telemetry (JUnit/blob/OTel) | Sample-size warning when `N < 10` |

### Safety-Precedence Routing (Max 2 Active Modes per PR)

| Precedence | Mode | Entry Trigger | Core Objective |
| :---: | :--- | :--- | :--- |
| **Overlay** | **Govern & Harden** | Always active on edits (standalone if `[insecure]`/`[stale]`) | Least-privilege `permissions`, `timeout-minutes`, Node 24 action majors, CVE/sunset removal, SHA pinning |
| **1** | **Bootstrap** | `C0`/early `C1` + `T0` + `P0` | Stand up one fast runner, `1–3` high-signal smoke/contract tests, and one lean `<3 min` workflow |
| **2** | **Stabilize Flakiness** | `[flaky]` active (`>= 2%` retry/flake rate) | Fix async waits, clock/RNG, and shared state before sharding or history-based selection; quarantine only with owner + TTL |
| **3** | **Retrofit Tests** | `C1–C3` with `T0`/`T1` or `[shallow]` | Add characterization or boundary integration tests on top `1–3` high-risk seams without coverage padding |
| **4** | **Retrofit CI** | `P0`/`P1` | Wire existing tests into a unified PR gate; add required `if: always()` aggregator check for monorepo path filters |
| **5** | **Accelerate & Cost-Tune** | `P2–P3` + `T2` (not blocked by acute `[flaky]`) | Cut critical-path `p50`/`p95`, setup/queue overhead, cache thrash, and billed USD (static + local-only on `O0`/`O1`) |

---

## Supported Platforms & Ecosystems

### CI/CD Platforms

- **GitHub Actions *(v1 Primary)*:** Full baseline (`actions/checkout@v7`, `setup-node@v7`, `cache@v6`, `upload-artifact@v7`, `download-artifact@v8`), `cache-mode`, `merge_group`, fixed 3-dot merge-base `git diff`, `ubuntu-slim` aggregator gates, whole-minute `ceil(s/60)` billing, live `gh` profiling, and inline `gh api --jq` fallback when Node.js is absent.
- **GitLab CI/CD *(v1 Secondary)*:** Late-2026 primitives (`needs:` + `$[[ matrix.* ]]`, `workflow:rules` MR dedup, `interruptible` + `auto_cancel`, `rules:changes:compare_to`, `cache:key:files` up to 10 files, `policy: pull`, `artifacts:expire_in`, Fastzip/`zipzstd`, Merge Trains, `glab ci lint`) with **per-second fractional billing** (`(s / 60) × cost_factor`, zero rounding tax). Loaded conditionally — GitHub Actions repos pay **0 tokens** for GitLab docs.
- **8-Primitive Cross-CI Extension Contract:** Maps DAG dependencies, redundant-run cancellation, path filtering, parallel sharding, dependency caching, artifacts/reports, merge queues, and billing granularity across **Buildkite**, **CircleCI**, **Azure Pipelines**, and **Jenkins**, paired with a normalized `schema_version: 1` trace JSON interchange format.

### Language & Runtime Tiers

| Tier | Ecosystems | Reference Depth |
| :---: | :--- | :--- |
| **Tier 1 (Deep)** | JavaScript / TypeScript (`node:test`, Vitest, Jest, Playwright, pnpm/npm), Python (`pytest`, `uv`), Rust (`cargo-nextest`), Go, Docker / OCI Buildx & Polyglot (`mise`), PostgreSQL 17/18 `tmpfs` services | Deep verified flags, caching pitfalls, and service tuning (`references/stack-tier1.md`) |
| **Tier 2 (Compact)** | JVM / Gradle, `.NET 10/11` (native Microsoft.Testing.Platform; flags `.NET 8/9` EOL), Ruby `3.3–4.0` / Rails (RSpec, Minitest, Bootsnap/YJIT trade-offs; flags Ruby `3.2` EOL) | Compact verified patterns and EOL guards (`references/stack-tier2.md`) |
| **Tier 3 (Universal)** | Other languages & build systems (Elixir, PHP, C/C++, Swift, Bazel/Pants, etc.) | Stack-agnostic testing shapes, DAG math, cache/split breakeven, and workflow hardening |

---

## Verification, Optimization & Measurement Framework

### Key Optimization Methods

- **DAG & queue tuning:** Break unnecessary serial `needs:` chains, isolate off-critical-path jobs, cancel redundant PR runs (`concurrency:`), separate fast PR checks from `main`/`merge_group`.
- **Selective execution & safe gating:** Three-dot merge-base `git diff` with `--diff-filter=ACMR` / deleted-package guards, transitive reverse-dependency closure in monorepos, fail-open on root/workflow edits, and required `if: always()` aggregator jobs.
- **Quantitative caching & sharding:** Run `calc-breakeven.mjs` before adding caches or shards so slow `node_modules` archives or micro-job whole-minute rounding taxes never regress speed or spend.
- **Hermetic test speed:** Replace redundant `beforeEach` setup with immutable suite-level fixtures, use parallel test workers, stabilize timers with deterministic mocks instead of `sleep()`, and use `tmpfs` ephemeral databases.

### 3-Tier Static Verification Ladder

Missing local binaries never cause silent skipping or unsafe `curl | sh` downloads. `ci-craft` probes `PATH`, runs the highest available tier, and **explicitly reports the tier executed**:

1. **Tier A — Native Binaries:** `actionlint`, `zizmor --offline`, `ghalint`, `pinact run --verify` (GitLab: `glab ci lint --dry-run --include-jobs`).
2. **Tier B — Pinned Read-Only Container / Direct Checksummed Binary:** Explicit versioned container tags mounted read-only (`-v "${PWD}:/repo:ro"`) or official package managers (`brew`, `winget`, `cargo`, `mise`, `aqua`).
3. **Tier C — Bundled Offline Fallback:** `node skills/ci-craft/scripts/audit-ci.mjs --mode audit` — tagged `"confidence": "heuristic-fallback"`, paired with an automated CI lint job recommendation.

### 4-Tier Metrics, DORA 5 Boundary & 6 Provenance Labels

| Tier | Focus | Single-Session Measurable? | Representative Metrics |
| :---: | :--- | :---: | :--- |
| **T1** | CI Execution Performance | Yes (`O2`/`O3`) | Workflow `p50`/`p95`, DAG critical path, queue wait, setup ratio, cache bytes/heuristic delta, rounding waste, cost per *successful* run |
| **T2** | Feedback Efficiency | Yes (`O2`/`O3`) | Time-to-first-failure (TTFF), PR feedback latency, skipped/canceled ratio, selection precision/recall, APFD |
| **T3** | Testing Reliability | Yes (`O0`–`O3`) | Run-level & test-level flake rate (`?filter=all`), retry-masked tax, hermeticity indicators, quarantine count & median age |
| **T4** | Broader Delivery Quality | **No *(longitudinal only)*** | **DORA 5-metric model** (2024–2026: *Throughput* = DF, CLT, FDRT; *Instability* = CFR, **Deployment Rework Rate**), SPACE, DevEx |

Every reported number **must** carry one of **six standardized provenance labels** — single-PR CI edits are **never** attributed to DORA/SPACE/DevEx outcomes:

`Measured-Local` · `Measured-CI-Live` · `Replayed-Trace-Fixture` · `Static-Lint` · `Projected-Model` · `Longitudinal-External`

---

## Architecture & Honest Token Budgets

All distributed skill files live under [`skills/ci-craft/`](./skills/ci-craft/) with **strict 1-hop conditional links** from `SKILL.md`:

| Path | Role | Load Condition | Lines / Cap | Bytes | Prose Tok (`B/4`) | Cons. Tok (`B/2.8`) / Cap |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| `skills/ci-craft/SKILL.md` | Core dispatcher, 4-axis matrix, inline gotchas, 3-tier gate, routing table | Always on activation | `266 / 380` *(spec `<500`)* | `12,331` | `3,083` | `4,404 / 4,500` |
| `references/platform-baseline.md` | Volatile snapshot (`last_verified: 2026-12-06`, 90d TTL, majors, USD, EOLs, CVEs, licenses) | Version / CVE / pricing lookup | `104 / 190` | `6,263` | `1,566` | `2,237 / 2,300` |
| `references/testing-strategy.md` | Test shapes, Google S/M/L sizes, anti-coverage-theater, tmpfs DB, flake TTL | Bootstrap / Retrofit Tests / Stabilize | `130 / 190` | `6,042` | `1,511` | `2,158 / 2,200` |
| `references/gha-patterns.md` | Concurrency, `merge_group`, 3-dot `git diff`, `cache-mode`, Buildx, `jq` fallback | GitHub Actions workflows | `148 / 220` | `7,229` | `1,808` | `2,582 / 2,600` |
| `references/gitlab-and-other-ci.md` | GitLab CI late-2026 primitives (per-second billing) + 8-primitive cross-CI contract | `.gitlab-ci.yml` or non-GHA CI | `139 / 185` | `5,974` | `1,494` | `2,134 / 2,200` |
| `references/stack-tier1.md` | JS/TS, Python, Rust, Go, Docker/Polyglot, PG 17/18 service tuning | Tier 1 stack detected | `157 / 225` | `6,859` | `1,715` | `2,450 / 2,600` |
| `references/stack-tier2.md` | JVM/Gradle, `.NET 10/11` (MTP), Ruby `3.3–4.0` / Rails | Tier 2 stack detected | `117 / 160` | `4,853` | `1,214` | `1,734 / 1,900` |
| `references/metrics-and-reporting.md` | 4-tier hierarchy, 6 provenance labels, DORA 5 boundary, audit report template | Baseline / post-change reports | `111 / 175` | `5,520` | `1,380` | `1,972 / 2,000` |
| `scripts/lib/stats.mjs` | Pure stats (`p50`/`p90`/`p95`, IQR, MAD, exact Mann-Whitney U, `sanitizeIdentifier`, `escapeMd`, bounded I/O) | Executed (`0` prompt tokens) | `147 / 160` | `7,550` | `0` *(exec)* | — |
| `scripts/audit-ci.mjs` | Offline 4-axis repo fingerprint + Tier-C heuristic workflow linter | Executed (`0` prompt tokens) | `363 / 380` | `34,421` | `0` *(exec)* | — |
| `scripts/profile-ci.mjs` | GHA / GitLab / normalized trace profiler (`?filter=all`, DAG critical path, billing) | Executed (`0` prompt tokens) | `358 / 400` | `22,434` | `0` *(exec)* | — |
| `scripts/calc-breakeven.mjs` | Offline `cache`, `split`, and non-parametric `bench` A/B comparator | Executed (`0` prompt tokens) | `209 / 230` | `13,052` | `0` *(exec)* | — |

**Measured Active-Context Token Budgets** *(computed directly from shipped UTF-8 byte counts verified by `tests/validate-skill.mjs`: prose estimate `ceil(sum(bytes) / 4)` and dense YAML/table conservative upper bound `ceil(sum(bytes) / 2.8)`)*:

- **Greenfield Bootstrap** (`SKILL.md` + `testing-strategy.md` — `396` lines, `18,373` B): **`4,594` prose tokens** (`6,562` conservative)
- **Single-Stack GHA Speed Audit** (`SKILL.md` + `platform-baseline.md` + `gha-patterns.md` + `stack-tier1.md` — `675` lines, `32,682` B): **`8,171` prose tokens** (`11,673` conservative; `9,551` prose / `13,644` conservative if also loading `metrics-and-reporting.md`)
- **GitLab CI Retrofit** (`SKILL.md` + `gitlab-and-other-ci.md` + `testing-strategy.md` — `535` lines, `24,347` B): **`6,087` prose tokens** (`8,696` conservative — GHA repos pay **`0`** tokens for GitLab!)

---

## Validation & Benchmark Results

The repository includes an isolated verification harness in [`tests/`](./tests/) (excluded from user installs) covering spec compliance (`tests/validate-skill.mjs`), unit + synthetic trace replay + security regression tests (`tests/scripts.test.mjs`), and isolated temp-directory fixture benchmarks (`tests/benchmark-fixtures.mjs` using `process.hrtime.bigint()`, warmup runs, interleaved A/B ordering, and non-parametric stats).

<!-- BENCHMARK_RESULTS_START -->
> **Recorded Host Environment (`2026-12-06T10:26:29.131Z`):** `win32 10.0.26300 x64` · `AMD Ryzen AI 9 365 w/ Radeon 880M` (`20` logical cores) · `Node v24.21.0` · `W = 2` unrecorded warmup runs, `N = 11` measured interleaved A/B pairs (`--runs 11`, `process.hrtime.bigint()`), `R = 20` stability repeats (`git_commit: "uncommitted"`, post-QA Phase 4 verification).
>
> **Scope & Statistical Caveats:** All results below come from **isolated local `os.tmpdir()` fixture repositories and synthetic trace replays — NOT live cloud CI runner telemetry**. Do not extrapolate local millisecond wall-clock timings 1:1 to GitHub-hosted or GitLab-hosted runners. At `N = 11`, **`low_sample_warning: false`** (`N >= 10`), while **`p95_unreliable: true`** (`N < 20`), so R-7 interpolated `p95` is reported alongside `max` rather than used as a decision gate; verdicts require two-sided Mann-Whitney U (`p < 0.05`) **AND** the noise-floor gate (`|Δp50| > max(10%, 2 × MAD_before)`), with `iqr_separated` reported as a corroborating diagnostic.

### Compliance, Unit, Replay & Packaging Gates

| Check / Command | Provenance | Result | Details |
| :--- | :--- | :---: | :--- |
| `node tests/validate-skill.mjs` | `Static-Lint` | **PASS (`11/11`)** | `exit 0`; `12/12` skill files within hard line & conservative token caps; `39` text files UTF-8 no-BOM strict LF; `17` exact-case relative links; `13` YAML docs/blocks parsed; `yaml@2.9.1` (`ISC`, `0` transitive deps); `last_verified=2026-12-06` |
| `node --test tests/scripts.test.mjs` | `Replayed-Trace-Fixture` / `Static-Lint` | **PASS (`41/41`)** | `exit 0` (`5.06s`); `6/6` suites passing (`stats.mjs`, negative CLI + zero-arg usage, synthetic trace replays `R1–R9`, `gitlab-per-second`, `calc-breakeven.mjs`, `audit-ci.mjs`, plus security & bug regression tests) |
| `node skills/ci-craft/scripts/audit-ci.mjs --root . --format json --fail-on-error` | `Static-Lint` | **PASS (`0` findings)** | Self-dogfooding audit of `.github/workflows/ci.yml` (`0/0/0/0`, `exit 0`); `axes: { C1, T2, P3, O0 }`, `flags: ["flaky:suspected"]` (informational static cue only; routes `accelerate-and-cost-tune`, not `stabilize-flakiness`) |
| `gh skill publish --dry-run` | `Static-Lint` | **PASS** | Validated skill discovery, name/dir parity, required frontmatter, and zero `metadata.github-*` keys *(pre-`git init` notice expected before initial commit)* |
| `npx skills add ./ --list` | `Static-Lint` | **PASS (`1` skill)** | `Found 1 skill` (`ci-craft`), confirming zero duplication with `.claude-plugin/marketplace.json` (`exit 0`) |

### Isolated Fixture Validation & Benchmarks (`5/5` Passed · `41/41` Checks · `0` Temp Leftovers)

| Fixture | Provenance | Checks | Key Measured & Static Results |
| :--- | :--- | :---: | :--- |
| **Fixture 1 — Bootstrap** *(zero tests, zero CI)* | `Static-Lint`, `Measured-Local` | **PASS (`7/7`)** | Detected `C1/T0/P0/O0` → `bootstrap`; generated `node:test` suite passed `5/5` (`p50 = 0.1473s`, `IQR = 0.0016s`, range `0.1452s–0.1498s`); flipped-discount mutant killed (`true`); `0` crit/high findings (`2` total: medium unpinned `# pin via pinact`) |
| **Fixture 2 — Accelerate & Stabilize** *(24 tests, `48 === 48` programmatically counted `assert.*` calls, `pbkdf2Sync` 360k iters; combines `beforeEach`→`before` hoisting `24→6` + parallel execution)* | `Static-Lint`, `Measured-Local` | **PASS (`10/10`)** | **Speed (`N = 11`†):** `p50` **`1.2934s`** (`IQR = 0.0325s`, `MAD = 0.0234s`, `p95 = 1.3339s`, `max = 1.3501s`) → **`0.2058s`** (`IQR = 0.0161s`, `MAD = 0.0093s`, `p95 = 0.2529s`, `max = 0.2646s`) · **`6.2847x`** speedup (**`-84.09%`**, `Δ = -1.0876s`, `iqr_separated: true`, `U = 0`, `p = 0.000081` via `normal-tie-corrected` due to tie at `0.2076s`, noise floor `0.1293s`, `IMPROVED`). **Race stabilization (`R = 20`):** unawaited timer race test (deterministic pre-fix bug, no `Math.random()`) went from **`20/20` pre-fix failures → `20/20` post-fix passes** with **`0` `sleep()` calls added**. **Static audit:** **`35` findings across `16` unique GHA rules** → **`0` crit/high** (`6` total: medium unpinned `# pin via pinact`) |
| **Fixture 3 — Monorepo Partial Retrofit** *(3 active pkgs + deleted legacy dir)* | `Static-Lint`, `Measured-Local` | **PASS (`15/15`)** | Detected `C3`, `services/backend` (`T2`, `in_ci: true`), `apps/frontend` (`T0`, `in_ci: false`), `packages/shared` reverse-deps `["apps/frontend", "services/backend"]`; existing `services/backend/` untouched (`git status --porcelain` empty); `ci-gate` checks both `CHANGES_RESULT` and `TEST_RESULT` via `env:`; **`6/6`** git commit change-detection cases pass (`docs-only → []`, `frontend-only`, `backend-only`, `shared-transitive → ["backend","frontend","shared"]`, `root-workflow-fail-open`, `deleted-legacy-guard → []`). **Frontend selective (`N = 11`†):** `p50` **`0.3055s`** (`IQR = 0.0214s`, `MAD = 0.0105s`, `p95 = 0.3299s`, `max = 0.3347s`) → **`0.1117s`** (`IQR = 0.0193s`, `MAD = 0.0093s`, `p95 = 0.1282s`, `max = 0.1303s`) · **`2.735x`** (**`-63.44%`**, `Δ = -0.1938s`, `U = 0`, `exact-dp` `p = 0.000003`, noise floor `0.0306s`, `IMPROVED`). **Docs skip (`N = 11`†, no-op skip exit excl. `git diff`):** `p50` **`0.2654s`** (`IQR = 0.0085s`, `MAD = 0.0025s`, `p95 = 0.2935s`, `max = 0.2969s`) → **`0.0349s`** (`IQR = 0.003s`, `MAD = 0.0017s`, `p95 = 0.0374s`, `max = 0.0382s`) · **`7.6046x`** (**`-86.85%`**, `Δ = -0.2305s`, `U = 0`, `exact-dp` `p = 0.000003`, noise floor `0.0265s`, `IMPROVED`) |
| **Fixture 4A — Offline / Air-Gapped** | `Static-Lint` | **PASS (`5/5`)** | `audit-ci.mjs` exits `0` with valid JSON; live `profile-ci.mjs --repo example/offline-repo` (with auth tokens cleared and `PATH` stripped) exits `1` with structured JSON error (`Live gh query failed (verify gh auth / network): spawnSync gh ENOENT`) and no uncaught stack trace |
| **Fixture 4B — GitLab CI Static Audit** | `Static-Lint` | **PASS (`4/4`)** | Valid YAML before & after; caught **`6/6`** `GL-*` defects (`GL-ARTIFACT-NO-EXPIRE`, `GL-CACHE-NO-KEY-FILES`, `GL-CACHE-PULL-PUSH`, `GL-NO-INTERRUPTIBLE`, `GL-NO-NEEDS-DAG`, `GL-NO-RULES-CHANGES`) → **`0`** findings after |

*† Sample-size flag: `N = 11` (`low_sample_warning: false`, `p95_unreliable: true` since `N < 20`). Every A/B pair satisfied Mann-Whitney U `p < 0.05`, the practical noise-floor gate, and corroborating `iqr_separated: true`.*
<!-- BENCHMARK_RESULTS_END -->

To reproduce locally (use `npm.cmd` instead of bare `npm` in Windows PowerShell 5.1):

```bash
npm ci --ignore-scripts
node tests/validate-skill.mjs
node --test tests/scripts.test.mjs
node tests/benchmark-fixtures.mjs
gh skill publish --dry-run
```

---

## Security & Licensing

### Security Guarantees

All scripts in `skills/ci-craft/scripts/` are **strictly read-only**, avoid `child_process.exec()` and `shell: true`, never log tokens or `.env` files, and sanitize untrusted fork-PR CI metadata (stripping ANSI escapes/control characters and truncating identifiers to `<= 80` chars) to mitigate indirect prompt injection. See [SECURITY.md](./SECURITY.md) for details and private vulnerability reporting via GitHub Security Advisories.

### License (`Apache-2.0`)

This repository is licensed under the **[Apache License 2.0](./LICENSE)**. Apache-2.0 governs copying, modifying, and redistributing the `ci-craft` skill repository, scripts, and documentation themselves; it does **not** claim rights over or impose redistribution obligations on workflow YAML files or test suites you author or generate inside your own repositories.

### Third-Party License & Copyleft Disclosure (Referenced Only — Never Vendored)

`ci-craft` is authored 100% clean-room and **never vendors** third-party source code or skill prose. When referencing external ecosystem tools by name, CLI command, or `uses:` tag, review their upstream licenses before adopting them in your own infrastructure:

| License Class | Example Referenced Tools | How `ci-craft` Uses It |
| :--- | :--- | :--- |
| **`AGPL-3.0`** | `oxsecurity/megalinter`, `grafana/shared-workflows`, `ubicloud` | Mentioned / linked only; never vendored |
| **`LGPL-3.0`** | `Swatinem/rust-cache` | Referenced by action tag / link only; source never copied |
| **`MPL-2.0`** | `pytest-rerunfailures` | Referenced by CLI/package name only |
| **`CC-BY-SA-4.0`** | `trailofbits/skills` (`agentic-actions-auditor`) | Optional companion link only; zero verbatim prose copied |
| **`FSL-1.1-ALv2`** | `openai/tart` *(source-available, converts to Apache-2.0 after 2 yrs)* | Documented with source-available caveat |
| **Split / Proprietary** | `gradle/actions@v6` *(MIT core + proprietary default `gradle-actions-caching`)* | Explicitly flags `cache-provider: basic` MIT alternative |
| **No Root `LICENSE`** | `manutej/luxor-claude-marketplace`, `scruplelesswizard/split-tests`, `donnerbart/split-tests-java-action` | Default all-rights-reserved; strictly never copied or vendored |

### Clean-Room Acknowledgments

Conceptual inspiration and ecosystem boundaries were informed by open-source prior art (all files in `ci-craft` were written clean-room from primary documentation):

- [`github/awesome-copilot`](https://github.com/github/awesome-copilot) (`MIT`) — GitHub Actions efficiency skill conventions.
- [`starslingdev/skills`](https://github.com/starslingdev/skills) (`MIT`) — wall-clock vs. runner-minutes framing and explicit negative trigger clauses.
- Companion skills intentionally **not** duplicated: inner-loop TDD (`obra/superpowers`, `mattpocock/skills`), framework test authoring (`microsoft/playwright-cli`, `antfu/skills`), and monorepo DSLs (`vercel/turborepo`, `nrwl/nx-ai-agents-config`).

---

## Research Archive

The complete pre-implementation research synthesis, independent primary-source verification audit, and binding Phase 2 Architecture Decision Record (including where Phase 2 supersedes Phase 1 §9's preliminary sketch) are archived — with local workstation paths redacted to portable tokens — in [`docs/research/README.md`](./docs/research/README.md).

---

## Contributing

Contributions must follow clean-room `Apache-2.0` authoring (no vendoring copyleft or unlicensed code), keep `skills/ci-craft/` strictly zero-dependency, avoid raw volatile star counts, and pass the local validation harness (`validate-skill.mjs`, `scripts.test.mjs`, `benchmark-fixtures.mjs`, and `gh skill publish --dry-run`). See [CONTRIBUTING.md](./CONTRIBUTING.md) for full guidelines and the 90-day `platform-baseline.md` refresh protocol.

---

## Limitations & Roadmap

### Shipped in `v1.0.0`

- Full 4-axis lifecycle matrix (`C×T×P×O`) and 6 composable modes (`SKILL.md` + 7 conditional references).
- Zero-dependency Node.js ESM CLI suite (`audit-ci.mjs`, `profile-ci.mjs`, `calc-breakeven.mjs`, `lib/stats.mjs`).
- GitHub Actions primary support, GitLab CI/CD secondary support, and 8-primitive cross-CI contract.
- Thin `.claude-plugin/marketplace.json` for native Claude Code marketplace installs.
- Automated spec, security, replay (`R1–R9`), and fixture benchmark harness (`tests/`).

### Known Limitations (`v1.0.0`)

- **Heuristic offline scanner:** `audit-ci.mjs` uses an indentation-aware block scanner (not a full YAML 1.2 AST parser) and may miss patterns inside YAML anchors, merge keys (`<<:`), or inline flow mappings. Always pair with `actionlint` and `zizmor` (Tier A/B or CI).
- **Cache hit/miss inference:** GitHub's REST job metadata API does not expose deterministic `cache-hit` booleans without downloading full step logs; cache-hit separation from live metadata is explicitly labeled *heuristic*.
- **Node-less minimal containers:** Environments without Node.js `>= 22.0.0` use the inline `gh api --jq` fallback (single-run view without multi-run DAG interval unions or offline replay).
- **Snapshot freshness:** Platform versions, pricing, and EOL tables in `references/platform-baseline.md` are verified as of **`2026-12-06`** and follow a 90-day refresh cadence (see [CONTRIBUTING.md](./CONTRIBUTING.md)).

### Potential Future Ideas *(Not Yet Shipped)*

- First-class live trace adapters for Buildkite and CircleCI feeding the existing `schema_version: 1` normalized schema.
- Optional JUnit XML / Vitest / Playwright blob timing parser for deeper `O3` test-level flake and straggler ranking.
- Scheduled automated 90-day baseline freshness check workflow.
- Native Antigravity / Codex plugin bundles only if future releases introduce hooks, MCP servers, or multi-skill suites.
