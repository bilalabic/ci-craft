# Architecture, Metrics & CLI Reference

[← Back to README](../README.md) · [Installation](./installation.md) · [Benchmarks](./benchmarks.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/architecture-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/architecture-light.svg" />
  <img src="./assets/architecture-light.svg" alt="ci-craft 4-phase orchestration loop (Detect, Route, Baseline and Plan, Apply and Verify, Re-measure and Report) and progressive disclosure architecture" width="100%" />
</picture>

---

## Activation & Scope Boundary

Invoke `ci-craft` naturally or via your harness's explicit trigger (`/ci-craft`, **`/ci-craft:ci-craft`** for Claude Code native `/plugin` installs, or `$ci-craft`). It activates for full-lifecycle testing architecture and CI/CD pipeline engineering (including Docker/BuildKit caching, JUnit/CTRF/Playwright timing analysis, merge queues, macOS/ARM64 runner tuning, and workflow CVE/SHA hardening), and **explicitly stays out of**:

- Inner-loop feature TDD or debugging a single code-change test failure
- UI component coding
- Application-layer security reviews
- Production Terraform / Kubernetes CD deployments

---

## Lifecycle Model: 4 Phases, 4-Axis Matrix & Calibrated Freedom

In `v1.1.0`, `ci-craft` replaces rigid step-by-step choreography with **4 natural workflow phases** matched to **calibrated degrees of freedom**:

| Phase | Diagram Node(s) | Core Outcome |
| :---: | :--- | :--- |
| **Phase 1 — Inspect & Measure** | `Detect` + `Route` | Run offline 4-axis repository fingerprinting (`C×T×P×O`) and route up to **2 focused modes** per PR under the always-on **Govern & Harden** overlay |
| **Phase 2 — Plan & Price** | `Baseline & Plan` *(focal hub)* | Profile live/replayed CI telemetry (`profile-ci.mjs`), inspect intra-job test timings (`analyze-tests.mjs`), price cache/split changes (`calc-breakeven.mjs`), and rank reversible wins (`R1`–`R3`) |
| **Phase 3 — Apply & Verify** | `Apply & Verify` | Apply minimal diffs and verify with the highest available tier of the 3-tier static safety ladder (`native → :ro container → offline heuristic`) |
| **Phase 4 — Re-measure & Report** | `Re-measure & Report` | Compare before/after with Mann-Whitney U + noise-floor gates and publish a provenance-tagged summary (`0` fabricated metrics or SHAs) |

### Calibrated Degrees of Freedom

- **Low Freedom *(strict invariants)*:** Fork/PR security (`pull_request_target`, `cache-mode`, `${{ }}` expression injection via `env:`), never deleting tests / adding `sleep()` / fabricating metrics or SHAs, preserving production deploy & required check names, deterministic CLI math, and never downgrading newer verified action majors.
- **Medium Freedom *(structured defaults)*:** 3-tier static verification ladder (A → B → C), before/after report layout, and the 6 canonical provenance labels (defined in one canonical home without cross-file duplication).
- **High Freedom *(goal-oriented judgment)*:** Interpreting `audit-ci.mjs` state classifications directly (instead of re-deriving prose formulas), scoping focused PRs cleanly, and adapting test shapes or runner trade-offs to repository constraints.

### 4-Axis Capability State Matrix (`C × T × P × O`)

Instead of an ambiguous *Greenfield / Brownfield / Mixed* label, `audit-ci.mjs` classifies four orthogonal axes plus modifier flags offline in under 30 seconds:

| Axis | Codes & States | Modifier Flags & Rollup Rules |
| :--- | :--- | :--- |
| **C — Codebase & Topology** | `C0` Empty/stub · `C1` Single-unit active · `C2` Legacy monolith (`>= 50k` LOC or `>= 250` single-root source files **AND** repo age `> 2 yrs`; shallow-clone / non-git fallback: `>= 250` source files **AND** `T0`/`T1`; `2,000`-file LOC scan cap) · `C3` Multi-package monorepo *(supports JS/pnpm, Cargo, Go `go.work`, Python `uv`, `.NET *.sln`, Gradle, Pants, Bazel, Ruby)* | **`C3` per-package rollup:** Any `>= 1` per-package `T`-tier spread (`T0+T1`, `T0+T2`, or `T1+T2`) flags `[asymmetric]` and rolls `T` up to **`T1`** *(else keeps the shared tier)*; any active package missing from CI rolls **`P` to `P1`**. |
| **T — Test Suite** | `T0` Absent *(guards default `npm init` stub)* · `T1` Partial / asymmetric · `T2` Substantive & runnable | `[flaky]` (`>= 2%` retry/flake rate), `flaky:suspected` *(informational static cue on `O0`/`O1`; does not force Stabilize)*, `[slow]`, `[shallow]`, `[asymmetric]` |
| **P — CI Pipeline** | `P0` Absent · `P1` Broken / minimal / fragmented / multi-provider · `P2` Functional single-tier · `P3` Mature multi-tier *(requires comment-stripped concurrency + timeouts; never granted while `GHA-NO-CONCURRENCY` or `GHA-NO-TIMEOUT` triggers)* | `[stale]`, `[insecure]`, `multi-provider` |
| **O — Observability** | `O0` Offline / no API access · `O1` Cold history (`< 10` runs) · `O2` Standard API / trace (`>= 10` runs) · `O3` Rich intra-job telemetry (JUnit XML / CTRF / Playwright JSON / OTel via `analyze-tests.mjs`) | Sample-size warning when `N < 10`; `p95_unreliable: true` when `N < 20` |

### Safety-Precedence Routing (6 Composable Modes · `<= 2` Active / PR)

| Precedence | Mode | Entry Trigger | Core Objective |
| :---: | :--- | :--- | :--- |
| **Overlay** | **Govern & Harden** | Always active on edits (standalone if `[insecure]`/`[stale]`) | Least-privilege `permissions`, `timeout-minutes`, Node 24 action majors, CVE/sunset removal, SHA pinning |
| **1** | **Bootstrap** | `C0`/early `C1` + `T0` + `P0` | Stand up one fast runner, `1–3` high-signal smoke/contract tests, and one lean `<3 min` workflow |
| **2** | **Stabilize Flakiness** | `[flaky]` active (`>= 2%` retry/flake rate) | Fix async waits, clock/RNG, and shared state before sharding or history-based selection; verify with statistically powered repeat counts; quarantine only with owner + TTL |
| **3** | **Retrofit Tests** | `C1–C3` with `T0`/`T1` or `[shallow]` | Add characterization or boundary integration tests on top `1–3` high-risk seams without coverage padding |
| **4** | **Retrofit CI** | `P0`/`P1` | Wire existing tests into a unified PR gate; add required `if: always()` aggregator check for monorepo path filters |
| **5** | **Accelerate & Cost-Tune** | `P2–P3` + `T2` (not blocked by acute `[flaky]`) | Cut critical-path `p50`/`p95`, setup/queue overhead, cache thrash, and billed USD (static + local-only on `O0`/`O1`) |

---

## Progressive Disclosure & Honest Token Budgets

All **`16`** distributed skill files live under [`skills/ci-craft/`](../skills/ci-craft/) (`1` `SKILL.md`, `1` `assets/baseline.json`, **`8`** conditional 1-hop `references/*.md`, **`4`** CLI scripts + **`2`** shared library modules; `2,909` lines / `171,263` bytes total on disk). References never chain into other references.

| Path | Role | Load Condition | Lines / Cap | Bytes | Prose Tok (`B/4`) | Cons. Tok (`B/2.8`) / Cap |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| `skills/ci-craft/SKILL.md` | Core dispatcher, safety invariants, post-cutoff tripwires, 4-phase flow, routing | Always on activation | `148 / 250` *(spec `<500`)* | `7,389` | `1,848` | `2,639 / 3,300` |
| `assets/baseline.json` | Single machine-readable source of truth (`schema_version: 1`, majors, USD rates, EOLs, CVEs, sunsets) | Loaded by scripts (`lib/baseline.mjs`) | `85 / 220` | `5,710` | `0` *(data)* | — |
| `references/platform-baseline.md` | Volatile human/agent snapshot (`last_verified: 2026-12-06`, 90d TTL, synced w/ `baseline.json`) | Version / CVE / pricing lookup | `101 / 160` | `5,259` | `1,315` | `1,879 / 2,200` |
| `references/testing-strategy.md` | Anti-coverage-theater thresholds, TIA fail-open, binomial repeat table, flake quarantine TTL | Bootstrap / Retrofit Tests / Stabilize | `83 / 130` | `3,504` | `876` | `1,252 / 1,500` |
| `references/gha-patterns.md` | Concurrency, `merge_group`, 3-dot `git diff`, `cache-mode`, Buildx, AI-agent PR gate, `jq` fallback | GitHub Actions workflows | `122 / 185` | `5,757` | `1,440` | `2,057 / 2,350` |
| `references/gitlab-and-other-ci.md` | GitLab CI late-2026 primitives (per-second billing) + 8-primitive cross-CI contract | `.gitlab-ci.yml` or non-GHA CI | `106 / 150` | `4,403` | `1,101` | `1,573 / 1,900` |
| `references/stack-tier1.md` | JS/TS, Python, Rust, Go, Docker/OCI Buildx history, remote cache, PG 17/18 tmpfs | Tier 1 stack detected | `128 / 200` | `6,200` | `1,550` | `2,215 / 2,500` |
| `references/stack-tier2.md` | JVM/Gradle, `.NET 10/11` (MTP), Ruby `3.3–4.0` / Rails | Tier 2 stack detected | `74 / 130` | `3,498` | `875` | `1,250 / 1,650` |
| `references/mobile-ci.md` | Xcode 26 / Tuist build caching, Android x86_64 `/dev/kvm` vs ARM64 cost guard, Windows Defender | Mobile / iOS / Android / macOS | `50 / 100` | `2,488` | `622` | `889 / 1,150` |
| `references/metrics-and-reporting.md` | 4-tier hierarchy, 6 canonical provenance labels, DORA 5 boundary, before/after template | Baseline / post-change reports | `66 / 125` | `3,582` | `896` | `1,280 / 1,550` |
| `scripts/lib/stats.mjs` | Shared stats (`p50`/`p90`/`p95` R-7, IQR, MAD, exact untied & tied MW-U DP, `sanitizeIdentifier`, `escapeMd`, bounded I/O) | Imported (`0` prompt tokens) | `220 / 240` | `9,444` | `0` *(exec)* | — |
| `scripts/lib/baseline.mjs` | Shared bounded `assets/baseline.json` loader + fallback accessors | Imported (`0` prompt tokens) | `58 / 80` | `2,906` | `0` *(exec)* | — |
| `scripts/audit-ci.mjs` | Offline 4-axis repo inventory + Tier-C heuristic linter (optional `--use-native` `actionlint`/`zizmor`) | Executed (`0` prompt tokens) | `604 / 650` | `47,424` | `0` *(exec)* | — |
| `scripts/profile-ci.mjs` | GHA (`gh`), GitLab (`glab` or trace), & normalized trace profiler (`?filter=all`, partial re-run graph, `rate_basis`) | Executed (`0` prompt tokens) | `507 / 520` | `31,752` | `0` *(exec)* | — |
| `scripts/analyze-tests.mjs` | Intra-job `O3` JUnit XML / CTRF JSON / Playwright JSON parser (`slowest_items`, flaky retries, `tasks_csv`, LPT shard preview) | Executed (`0` prompt tokens) | `281 / 320` | `16,652` | `0` *(exec)* | — |
| `scripts/calc-breakeven.mjs` | Offline `cache`, `split`, and non-parametric `bench` A/B comparator | Executed (`0` prompt tokens) | `276 / 300` | `15,295` | `0` *(exec)* | — |

**Subtotals & Compression vs. `v1.0.0`** *(verified by `node tests/validate-skill.mjs`; `assets/baseline.json` is `1,428` `B/4` / `2,040` `B/2.8` on disk, and the `6` `.mjs` scripts total `1,946` L / `123,473` B with `0` prompt tokens at rest)*:

- **`SKILL.md`:** `148` lines / `7,389` B (`1,848` prose / `2,639` cons. tok) — **`-40.1%`** bytes vs. `v1.0.0` (`266` L / `12,331` B).
- **All `9` Markdown files** (`SKILL.md` + `8` refs): `878` lines / `42,080` B (`10,520` prose `ceil(sum/4)` / `15,029` cons. `ceil(sum/2.8)`; per-file `sumCeil`: `10,523` / `15,034`) — **`-23.6%`** vs. `v1.0.0` (`55,071` B) even after adding `mobile-ci.md` (`-28.1%` across the original `8` Markdown files: `828` L / `39,592` B).

**Measured Active-Context Token Budgets** *(`ceil(sum(bytes) / 4)` prose and `ceil(sum(bytes) / 2.8)` dense YAML/table upper bound)*:

- **Greenfield Bootstrap** (`SKILL.md` + `testing-strategy.md` — `231` L, `10,893` B): **`2,724` prose tokens** (`3,891` conservative; **`-40.7%`** vs. `v1.0.0` `18,373` B)
- **Single-Stack GHA Speed Audit** (`SKILL.md` + `platform-baseline.md` + `gha-patterns.md` + `stack-tier1.md` — `499` L, `24,605` B): **`6,152` prose tokens** (`8,788` conservative; **`-24.7%`** vs. `v1.0.0` `32,682` B; `565` L / `28,187` B → `7,047` prose / `10,067` cons. with `metrics-and-reporting.md`)
- **GitLab CI Retrofit** (`SKILL.md` + `gitlab-and-other-ci.md` + `testing-strategy.md` — `337` L, `15,296` B): **`3,824` prose tokens** (`5,463` conservative; **`-37.2%`** vs. `v1.0.0` `24,347` B — GHA repos pay **`0`** tokens for GitLab)
- **Mobile GHA Audit** (`SKILL.md` + `platform-baseline.md` + `gha-patterns.md` + `mobile-ci.md` — `421` L, `20,893` B): **`5,224` prose tokens** (`7,462` conservative — non-mobile repos pay **`0`** tokens for `mobile-ci.md`)

---

## Direct CLI Usage

The `4` CLI scripts under [`skills/ci-craft/scripts/`](../skills/ci-craft/scripts/) (`+ 2` shared library modules in `scripts/lib/`) require only **Node.js `>= 22.0.0`**, default to `--format json` (also supporting `--format md`), support **`--help` (`-h`)**, emit `"schema_version": 1`, and are **strictly read-only**.

**Exit codes (all 4 CLIs):**
- **`0`** — Success (no blocking findings).
- **`1`** — Invalid CLI flags, missing/malformed input, or offline/unauthenticated live API error (emits structured JSON error, zero uncaught stack traces).
- **`2`** — Critical or high static findings detected (`audit-ci.mjs --fail-on-error`).

### Quick Examples

```bash
# Offline <30s 4-axis repo fingerprint + Tier-C static workflow scan
node skills/ci-craft/scripts/audit-ci.mjs --root . --mode all --format md

# Optional delegation to locally installed actionlint / zizmor
node skills/ci-craft/scripts/audit-ci.mjs --root . --mode audit --use-native --fail-on-error

# Live GitHub Actions telemetry (requires authenticated gh CLI)
node skills/ci-craft/scripts/profile-ci.mjs --platform gha --repo owner/repo --limit 20 --format md

# Live GitLab CI telemetry (optional glab CLI; otherwise pipe JSON via --input -)
node skills/ci-craft/scripts/profile-ci.mjs --platform gitlab --repo group/project --limit 20 --format md

# Offline replay against a recorded or normalized JSON trace (zero network)
node skills/ci-craft/scripts/profile-ci.mjs --platform auto --input path/to/trace.json --format json

# Intra-job test report analysis (JUnit XML, CTRF JSON, Playwright JSON -> O3 timing + tasks_csv)
node skills/ci-craft/scripts/analyze-tests.mjs --input junit.xml --parser auto --group-by file --shards 3 --format md

# Breakeven calculators & deterministic A/B benchmark comparator
node skills/ci-craft/scripts/calc-breakeven.mjs cache --size-mb 180 --cold-sec 30 --miss-rate 0.25 --dl-mb-per-sec 70
node skills/ci-craft/scripts/calc-breakeven.mjs split --overhead-sec 45 --tasks 25,35,40 --billing-model whole-minute-ceil --rate-usd 0.006
node skills/ci-craft/scripts/calc-breakeven.mjs bench --before 410,402,418,409,415,406,412 --after 180,176,184,179,182,175,181 --provenance Measured-CI-Live
```

### Complete Flag Reference

| Script / Subcommand | Flags & Defaults |
| :--- | :--- |
| **`audit-ci.mjs`** | `[--root .]` `[--mode inventory\|audit\|all]` *(default `all`)* `[--use-native]` `[--fail-on-error]` `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`profile-ci.mjs`** | `[--platform auto\|gha\|gitlab\|normalized]` *(default `auto`)* `[--input <path\|->]` `[--repo <owner/repo\|group/project>]` `[--workflow <file>]` *(accepts optional `.github/workflows/` prefix)* `[--limit 20]` `[--max-requests 60]` `[--cache-limit-gb 10]` `[--rates <file.json>]` `[--provenance <label>]` `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`analyze-tests.mjs`** | `--input <path\|->` *(repeatable or comma-separated)* `[--parser auto\|junit\|ctrf\|playwright]` *(default `auto`)* `[--top 15]` `[--group-by file\|suite\|test]` *(default `file`)* `[--shards <n>]` `[--provenance Measured-Local]` `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`calc-breakeven.mjs cache`** | `--size-mb <n>` `--cold-sec <n>` `[--miss-rate 0.25]` `[--dl-mb-per-sec 70]` *(units **MB/s**; compat alias `--dl-mbps`)* `[--ul-mb-per-sec 70]` *(units **MB/s**; compat alias `--ul-mbps`)* `[--extract-sec 0]` `[--compress-sec 0]` `[--relink-sec 0]` `[--api-sec 2]` `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`calc-breakeven.mjs split`** | `--overhead-sec <n>` `(--tasks <csv> \| --parallel-sec <n> --shards <n>)` `[--shards <n>]` *(optional w/ `--tasks`, min `1`, default `tasks.length`; required w/ `--parallel-sec`, min `2`)* `[--var-overhead-sec 0]` `[--merge-sec 0]` `[--merged-cores <n>]` `[--merged-exec-sec <n>]` `[--merged-rate-usd <n>]` `[--billing-model whole-minute-ceil\|per-second\|flat-concurrency]` `[--rate-usd 0.006]` `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`calc-breakeven.mjs bench`** | `(--before <csv> --after <csv> \| --input <file.json\|->)` `[--provenance Measured-Local]` *(one of the 6 canonical labels)* `[--format json\|md]` *(default `json`)* `[--help, -h]` |

*Key `profile-ci.mjs` telemetry semantics:* emits `repo_visibility` (`public | private | internal | unknown`), `rate_basis` (`actual-billed | private-list-equivalent | custom`), `primary_bottleneck` (`none | queue | retry | cache | exec | balanced`), effective final run graph for partial re-runs (`Re-run failed jobs` — counting only superseded earlier attempts toward `wasted_retry_min`), `waste_pct_of_billed` alongside `waste_pct_of_exec`, and `untrusted_fields`. `lib/stats.mjs` runs exact DP Mann-Whitney U for untied samples (`n <= 20`, `exact-dp`) and tied small samples (`exact-dp-tied`), falling back to `normal-tie-corrected` for larger tied datasets.

---

## Verification, Optimization & Measurement Framework

### Key Optimization Methods

- **DAG & queue tuning:** Break unnecessary serial `needs:` chains, isolate off-critical-path jobs, cancel redundant PR runs (`concurrency:`), separate lightweight draft-PR checks from `main`/`merge_group`.
- **Selective execution & safe gating:** Three-dot merge-base `git diff` with `--diff-filter=ACMRD` + `-d` directory existence guards, transitive reverse-dependency closure in monorepos, fail-open on root/workflow edits, and fail-closed required `if: always()` aggregator jobs.
- **Quantitative caching & sharding:** Pair `analyze-tests.mjs` (`tasks_csv`) with `calc-breakeven.mjs` before adding caches or shards so slow `node_modules` archives or micro-job whole-minute rounding taxes never regress speed or spend.
- **Hermetic test speed:** Replace redundant `beforeEach` setup with immutable suite-level fixtures, use parallel test workers, stabilize timers with deterministic mocks instead of `sleep()`, verify fixes using binomial power repeat counts (`N`), and use `tmpfs` ephemeral databases.

### 3-Tier Static Verification Ladder

Missing local binaries never cause silent skipping or unsafe pipe-to-shell downloads. `ci-craft` probes `PATH`, runs the highest available tier, and **explicitly reports the tier executed**:

1. **Tier A — Native Binaries:** `actionlint`, `zizmor --offline`, `ghalint`, `pinact run --verify` (GitLab: `glab ci lint --dry-run --include-jobs`). Passing `--use-native` to `audit-ci.mjs` invokes installed `actionlint` / `zizmor` directly (`"confidence": "native+heuristic"`).
2. **Tier B — Pinned Read-Only Container / Direct Checksummed Binary:** Explicit versioned container tags mounted read-only (`-v "${PWD}:/repo:ro"`) or official package managers (`brew`, `winget`, `cargo`, `mise`, `aqua`).
3. **Tier C — Bundled Offline Fallback:** `node <dir>/scripts/audit-ci.mjs --mode audit` — tagged `"confidence": "heuristic-fallback"`, paired with an automated CI lint job recommendation.

### 4-Tier Metrics, DORA 5 Boundary & 6 Provenance Labels

| Tier | Focus | Single-Session Measurable? | Representative Metrics |
| :---: | :--- | :---: | :--- |
| **T1** | CI Execution Performance | Yes (`O2`/`O3`) | Workflow `p50`/`p95`, DAG critical path, queue wait, setup ratio, cache bytes/heuristic delta, rounding waste (`of exec` & `of billed`), cost per *successful* run |
| **T2** | Feedback Efficiency | Yes (`O2`/`O3`) | Time-to-first-failure (TTFF), PR feedback latency, skipped/canceled ratio, selection precision/recall, APFD |
| **T3** | Testing Reliability | Yes (`O0`–`O3`) | Run-level & test-level flake rate (`?filter=all` & `analyze-tests.mjs`), retry-masked tax, hermeticity indicators, quarantine count & median age |
| **T4** | Broader Delivery Quality | **No *(longitudinal only)*** | **DORA 5-metric model** (2024–2026: *Throughput* = DF, CLT, FDRT; *Instability* = CFR, **Deployment Rework Rate**), SPACE, DevEx |

Every reported number **must** carry one of **six standardized provenance labels** — single-PR CI edits are **never** attributed to DORA/SPACE/DevEx outcomes:

`Measured-Local` · `Measured-CI-Live` · `Replayed-Trace-Fixture` · `Static-Lint` · `Projected-Model` · `Longitudinal-External`

### Repository-Level Behavioral Evaluations (`evals/`)

*(Excluded from user skill installs — `0` runtime tokens.)* Alongside unit and trace-replay tests in `tests/`, the repository tracks real agent evaluation specs under `evals/`:

- **`evals/triggers.json`:** `20` routing prompts (`10` positive, `5` borderline, `5` hard negative; `60/40` train/test split; targets `recall >= 0.90`, `FP <= 0.10`) measuring trigger accuracy without black-hole hijacking.
- **`evals/evals.json`:** `8` paired `with_skill` vs. `without_skill` tasks (`bootstrap-ts-cli`, `stale-knowledge-trap`, `rounding-split-trap`, `flaky-triage-no-sleep`, `fork-rce-hardening`, `monorepo-c3-asymmetric`, `gitlab-per-second`, `offline-honesty-gate`) with concrete rubric assertions.
- **Quarterly retirement rule:** When a newer frontier model passes a capability-uplift instruction `3/3` without the skill, delete that prose from `skills/ci-craft/` to keep active context lean (see [CONTRIBUTING.md](../CONTRIBUTING.md)).

---

## Supported Platforms & Ecosystems

### CI/CD Platforms

- **GitHub Actions *(v1 Primary)*:** Full baseline (`actions/checkout@v7`, `setup-node@v7`, `cache@v6`, `upload-artifact@v7`, `download-artifact@v8`), `cache-mode`, `merge_group`, fixed 3-dot merge-base `git diff`, `ubuntu-slim` aggregator gates (noting no Docker daemon / `services:`), whole-minute `ceil(s/60)` billing, live `gh` profiling, and inline `gh api --jq` fallback when Node.js is absent.
- **GitLab CI/CD *(v1 Secondary)*:** Late-2026 primitives (`needs:` + `$[[ matrix.* ]]`, `workflow:rules` MR dedup, `interruptible` + `auto_cancel`, `rules:changes:compare_to`, `cache:key:files` up to 10 files, exact-match `fallback_keys` caveat, `policy: pull`, `artifacts:expire_in`, Fastzip/`zipzstd`, Merge Trains, `glab ci lint`), **live optional `glab` profiling** (plus `--input -` piping), and **per-second fractional billing** (`(s / 60) × cost_factor`, zero rounding tax). Loaded conditionally — GitHub Actions repos pay **0 tokens** for GitLab docs.
- **8-Primitive Cross-CI Extension Contract:** Maps DAG dependencies, redundant-run cancellation, path filtering, parallel sharding, dependency caching, artifacts/reports, merge queues, and billing granularity across **Buildkite**, **CircleCI**, **Azure Pipelines**, and **Jenkins**, paired with a normalized `schema_version: 1` trace JSON interchange format.

### Language & Runtime Tiers

| Tier | Ecosystems | Reference Depth |
| :---: | :--- | :--- |
| **Tier 1 (Deep)** | JavaScript / TypeScript (`node:test`, Vitest, Jest, Playwright, pnpm/npm), Python (`pytest`, `uv`), Rust (`cargo-nextest`), Go, Docker / OCI Buildx & Polyglot (`mise`), remote build caches, PostgreSQL 17/18 `tmpfs` services | Deep verified flags, caching pitfalls, and service tuning (`references/stack-tier1.md`) |
| **Tier 2 (Compact)** | JVM / Gradle, `.NET 10/11` (native Microsoft.Testing.Platform; flags `.NET 8/9` EOL), Ruby `3.3–4.0` / Rails (RSpec, Minitest, Bootsnap/YJIT trade-offs; flags Ruby `3.2` EOL) | Compact verified patterns and EOL guards (`references/stack-tier2.md`) |
| **Mobile (Conditional)** | iOS / macOS (Xcode 26 build cache, Tuist), Android (x86_64 `/dev/kvm` vs ARM64 runner guard), Windows Defender exclusions | On-demand cost & caching patterns (`references/mobile-ci.md`) |
| **Tier 3 (Universal)** | Other languages & build systems (Elixir, PHP, C/C++, Swift, Bazel/Pants, etc.) | Stack-agnostic testing shapes, DAG math, cache/split breakeven, and workflow hardening |

---

## Security & Licensing

### Security Guarantees

All scripts in `skills/ci-craft/scripts/` are **strictly read-only**, avoid `child_process.exec()` and `shell: true`, never log tokens or `.env` files, and sanitize untrusted fork-PR CI metadata and test-report strings (stripping ANSI/CSI/OSC-ST/8-bit-CSI escapes, ASCII control characters, and Unicode bidi/zero-width spoofing sequences, truncating identifiers to `<= 80` chars) to mitigate indirect prompt injection. See [SECURITY.md](../SECURITY.md) for details and private vulnerability reporting via GitHub Security Advisories.

### License (`Apache-2.0`)

This repository is licensed under the **[Apache License 2.0](../LICENSE)**. Apache-2.0 governs copying, modifying, and redistributing the `ci-craft` skill repository, scripts, and documentation themselves; it does **not** claim rights over or impose redistribution obligations on workflow YAML files or test suites you author or generate inside your own repositories.

### Third-Party License & Copyleft Disclosure

*(Referenced only — never vendored.)* `ci-craft` is authored 100% clean-room and **never vendors** third-party source code or skill prose. When referencing external ecosystem tools by name, CLI command, or `uses:` tag, review their upstream licenses before adopting them in your own infrastructure:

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

## Limitations & Roadmap

### Shipped in `v1.1.0`

- Frontier-compressed 4-phase workflow with calibrated degrees of freedom (`SKILL.md` + **`8`** conditional references, including `mobile-ci.md`).
- Single machine-readable `assets/baseline.json` consumed by `scripts/lib/baseline.mjs` and verified against `references/platform-baseline.md`.
- Zero-dependency Node.js ESM CLI suite: `4` CLIs (`audit-ci.mjs` w/ optional `--use-native`, `profile-ci.mjs` w/ live `glab`, partial re-run accounting & `rate_basis`, **`analyze-tests.mjs`** for `O3` JUnit/CTRF/Playwright timing, `calc-breakeven.mjs` w/ `--provenance` & `--dl-mb-per-sec`) + `2` shared libs (`lib/stats.mjs`, `lib/baseline.mjs`).
- Repo-level `evals/` behavioral & trigger suite (`triggers.json` + `evals.json`) and upgraded `13`-check `tests/validate-skill.mjs` covering all Markdown/HTML links, SVGs, `owner/repo@<sha>` workflow pins, and JSON schemas.
- Thin `.claude-plugin/marketplace.json` for native Claude Code marketplace installs (`/ci-craft:ci-craft`).

### Known Limitations (`v1.1.0`)

- **Heuristic offline scanner:** Without `--use-native`, `audit-ci.mjs` uses an indentation-aware block/flow scanner (not a full YAML 1.2 AST parser). Complex YAML anchors or deeply nested dynamic expressions still require `actionlint` and `zizmor` (Tier A/B or CI).
- **Cache hit/miss inference:** GitHub's REST job metadata API does not expose deterministic `cache-hit` booleans without downloading full step logs; cache-hit separation from live metadata is explicitly labeled *heuristic*.
- **Node-less minimal containers:** Environments without Node.js `>= 22.0.0` use the inline `gh api --jq` fallback (single-run view without multi-run DAG interval unions or offline replay).
- **Snapshot freshness:** Platform versions, pricing, and EOL tables in `assets/baseline.json` and `references/platform-baseline.md` are verified as of **`2026-12-06`** and follow a 90-day refresh cadence (see [CONTRIBUTING.md](../CONTRIBUTING.md)).

### Potential Future Ideas *(Not Yet Shipped)*

- First-class live trace adapters for Buildkite and CircleCI feeding the existing `schema_version: 1` normalized schema.
- Scheduled automated 90-day `assets/baseline.json` freshness check workflow.
- Data-driven multi-skill split (`v2.0.0`) **only if** live `evals/triggers.json` runs show `recall < 80%` or `hijack > 15%`.

---

## Research Archive & Contributing

- **Research Archive:** The complete pre-implementation research synthesis, independent primary-source verification audit, binding Phase 2 Architecture Decision Record, full repository lineage, and audit errata are archived — with local workstation details redacted to portable tokens — in [`docs/research/README.md`](./research/README.md).
- **Contributing:** Contributions must follow clean-room `Apache-2.0` authoring (no vendoring copyleft or unlicensed code), keep `skills/ci-craft/` strictly zero-dependency, avoid raw volatile star counts, and pass the local validation harness (`validate-skill.mjs`, `scripts.test.mjs`, `benchmark-fixtures.mjs`). See [CONTRIBUTING.md](../CONTRIBUTING.md).
