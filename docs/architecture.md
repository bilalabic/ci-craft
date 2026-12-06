# Architecture, Metrics & CLI Reference

[← Back to README](../README.md) · [Installation](./installation.md) · [Benchmarks](./benchmarks.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/architecture-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/architecture-light.svg" />
  <img src="./assets/architecture-light.svg" alt="ci-craft 5-stage orchestration loop and progressive disclosure architecture" width="100%" />
</picture>

---

## Activation & Scope Boundary

Invoke `ci-craft` naturally or via your harness's explicit trigger (such as `/ci-craft` or `$ci-craft`). It activates for full-lifecycle testing architecture and CI/CD pipeline engineering, and **explicitly stays out of**:

- Inner-loop feature TDD
- General UI coding
- Production Terraform / Kubernetes CD deployments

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

## Progressive Disclosure & Honest Token Budgets

All distributed skill files live under [`skills/ci-craft/`](../skills/ci-craft/) with **strict 1-hop conditional links** from `SKILL.md` (references never chain into other references):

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

## Direct CLI Usage

All scripts under [`skills/ci-craft/scripts/`](../skills/ci-craft/scripts/) require only **Node.js `>= 22.0.0`**, default to `--format json` (also supporting `--format md`), support `--help`, and are **strictly read-only**.

### Quick Examples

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

### Complete Flag Reference

| Script / Subcommand | Flags & Defaults |
| :--- | :--- |
| **`audit-ci.mjs`** | `[--root <dir>]` `[--mode inventory\|audit\|all]` `[--fail-on-error]` `[--format json\|md]` `[--help]` |
| **`profile-ci.mjs`** | `[--platform auto\|gha\|gitlab\|normalized]` `[--input <path\|->]` `[--repo <owner/repo>]` `[--workflow <file>]` `[--limit 20]` `[--max-requests 60]` `[--rates <file.json>]` `[--format json\|md]` `[--help, -h]` |
| **`calc-breakeven.mjs cache`** | `--size-mb <n>` `--cold-sec <n>` `[--miss-rate 0.25]` `[--dl-mbps 70]` `[--ul-mbps 70]` `[--extract-sec 0]` `[--compress-sec 0]` `[--relink-sec 0]` `[--api-sec 2]` `[--format json\|md]` `[--help, -h]` |
| **`calc-breakeven.mjs split`** | `--overhead-sec <n>` `(--tasks <csv> \| --parallel-sec <n> --shards <n>)` `[--shards <n>]` `[--var-overhead-sec 0]` `[--merge-sec 0]` `[--merged-cores <n>]` `[--merged-exec-sec <n>]` `[--billing-model whole-minute-ceil\|per-second\|flat-concurrency]` `[--rate-usd 0.006]` `[--format json\|md]` `[--help, -h]` |
| **`calc-breakeven.mjs bench`** | `(--before <csv> --after <csv> \| --input <file.json\|->)` `[--format json\|md]` `[--help, -h]` |

---

## Verification, Optimization & Measurement Framework

### Key Optimization Methods

- **DAG & queue tuning:** Break unnecessary serial `needs:` chains, isolate off-critical-path jobs, cancel redundant PR runs (`concurrency:`), separate fast PR checks from `main`/`merge_group`.
- **Selective execution & safe gating:** Three-dot merge-base `git diff` with `--diff-filter=ACMR` / deleted-package guards, transitive reverse-dependency closure in monorepos, fail-open on root/workflow edits, and required `if: always()` aggregator jobs.
- **Quantitative caching & sharding:** Run `calc-breakeven.mjs` before adding caches or shards so slow `node_modules` archives or micro-job whole-minute rounding taxes never regress speed or spend.
- **Hermetic test speed:** Replace redundant `beforeEach` setup with immutable suite-level fixtures, use parallel test workers, stabilize timers with deterministic mocks instead of `sleep()`, and use `tmpfs` ephemeral databases.

### 3-Tier Static Verification Ladder

Missing local binaries never cause silent skipping or unsafe pipe-to-shell downloads. `ci-craft` probes `PATH`, runs the highest available tier, and **explicitly reports the tier executed**:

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

## Security & Licensing

### Security Guarantees

All scripts in `skills/ci-craft/scripts/` are **strictly read-only**, avoid `child_process.exec()` and `shell: true`, never log tokens or `.env` files, and sanitize untrusted fork-PR CI metadata (stripping ANSI escapes/control characters and truncating identifiers to `<= 80` chars) to mitigate indirect prompt injection. See [SECURITY.md](../SECURITY.md) for details and private vulnerability reporting via GitHub Security Advisories.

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
- **Snapshot freshness:** Platform versions, pricing, and EOL tables in `references/platform-baseline.md` are verified as of **`2026-12-06`** and follow a 90-day refresh cadence (see [CONTRIBUTING.md](../CONTRIBUTING.md)).

### Potential Future Ideas *(Not Yet Shipped)*

- First-class live trace adapters for Buildkite and CircleCI feeding the existing `schema_version: 1` normalized schema.
- Optional JUnit XML / Vitest / Playwright blob timing parser for deeper `O3` test-level flake and straggler ranking.
- Scheduled automated 90-day baseline freshness check workflow.
- Native Antigravity / Codex plugin bundles only if future releases introduce hooks, MCP servers, or multi-skill suites.

---

## Research Archive & Contributing

- **Research Archive:** The complete pre-implementation research synthesis, independent primary-source verification audit, and binding Phase 2 Architecture Decision Record (including where Phase 2 supersedes Phase 1 §9's preliminary sketch) are archived — with local workstation paths redacted to portable tokens — in [`docs/research/README.md`](./research/README.md).
- **Contributing:** Contributions must follow clean-room `Apache-2.0` authoring (no vendoring copyleft or unlicensed code), keep `skills/ci-craft/` strictly zero-dependency, avoid raw volatile star counts, and pass the local validation harness (`validate-skill.mjs`, `scripts.test.mjs`, `benchmark-fixtures.mjs`, and `gh skill publish --dry-run`). See [CONTRIBUTING.md](../CONTRIBUTING.md).
