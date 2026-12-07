# Architecture, Metrics & CLI Reference

[← Back to README](../README.md) · [Installation](./installation.md) · [Benchmarks](./benchmarks.md) · [OSS Examples](./examples/README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/architecture-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/architecture-light.svg" />
  <img src="./assets/architecture-light.svg" alt="ci-craft 4-phase orchestration loop (Inspect and Measure, Route, Plan and Price, Apply and Verify, Re-measure and Report) and progressive disclosure architecture" width="100%" />
</picture>

---

## Activation & Scope Boundary

Invoke `ci-craft` naturally or via your harness's explicit trigger (`/ci-craft`, **`/ci-craft:ci-craft`** for Claude Code native `/plugin` installs, or `$ci-craft`). It activates for full-lifecycle testing architecture and CI/CD pipeline engineering (including Docker/BuildKit caching, test timing report analysis, merge queues, macOS/ARM64 runner tuning, workflow CVE/SHA hardening, AI-agent workflow security, OIDC publishing, and dependency cooldowns), and **explicitly stays out of**:

- Inner-loop feature TDD or debugging a single code-change test failure
- UI component coding
- Application-layer security reviews
- Production Terraform / Kubernetes CD deployments

---

## Lifecycle Model: 4 Phases & 4-Axis Matrix

`ci-craft` organizes work into **4 workflow phases** (skipping full `C/T/P/O` ceremony for narrow single-question requests), pairing hard safety invariants with engineering judgment:

| Phase | Diagram Node(s) | Core Outcome |
| :---: | :--- | :--- |
| **Phase 1 — Inspect & Measure** | `Inspect & Measure` + `Route` | Run offline 4-axis repository fingerprinting (`C×T×P×O`) and route up to **2 focused modes** per PR under the always-on **Govern & Harden** overlay |
| **Phase 2 — Plan & Price** | `Plan & Price` *(focal hub)* | Profile live/replayed CI telemetry (`profile-ci.mjs`), inspect intra-job test timings (`analyze-tests.mjs`), price cache/split/runner changes and flake sample sizes (`calc-breakeven.mjs`), and rank reversible wins (`R1`–`R3`) |
| **Phase 3 — Apply & Verify** | `Apply & Verify` | Apply minimal diffs and verify with the highest available tier of the 3-tier static safety ladder (`native → :ro container → offline heuristic`) |
| **Phase 4 — Re-measure & Report** | `Re-measure & Report` | Compare before/after with Mann-Whitney U + noise-floor gates and publish a provenance-tagged summary (optionally checked via `calc-breakeven.mjs verify-report`) |

### Guardrails vs. Judgment

- **Strict invariants:** Fork/PR security (`pull_request_target`, `workflow_run`, `issue_comment`, `cache-mode`, `${{ }}` expression injection via `env:` — noting `env:` blocks shell injection, not LLM prompt injection in AI-agent `prompt:` inputs), never deleting meaningful tests / adding `sleep()` / fabricating metrics or SHAs, preserving production deploys, secondary CI, and required check names, deterministic CLI math, and never downgrading newer verified action majors.
- **Structured defaults:** 3-tier static verification ladder (A → B → C), before/after report layout, and the 6 canonical provenance labels (defined once in `references/metrics-and-reporting.md`).
- **Engineering judgment:** Interpreting `audit-ci.mjs` state classifications directly, scoping focused PRs cleanly, and adapting test shapes or runner trade-offs to repository constraints.

### 4-Axis Capability State Matrix (`C × T × P × O`)

Instead of a vague *Greenfield / Brownfield / Mixed* label, `audit-ci.mjs` classifies four orthogonal axes plus modifier flags offline in under 30 seconds:

| Axis | Codes & States | Modifier Flags & Rollup Rules |
| :--- | :--- | :--- |
| **C — Codebase & Topology** | `C0` Empty/stub · `C1` Single-unit active · `C2` Legacy monolith (`>= 50k` LOC or `>= 250` single-root source files **AND** repo age `> 2 yrs`; shallow-clone / non-git fallback: `>= 250` source files **AND** `T0`/`T1`; `2,000`-file LOC scan cap) · `C3` Multi-package monorepo *(supports JS/pnpm, Cargo, Go `go.work`, Python `uv`, `.NET *.sln`, Gradle, Pants, Bazel, Ruby)* | **`C3` per-package rollup:** Any `>= 1` per-package `T`-tier spread (`T0+T1`, `T0+T2`, or `T1+T2`) flags `[asymmetric]` and rolls `T` up to **`T1`** *(else keeps the shared tier)*; any active package missing from CI rolls **`P` to `P1`**. |
| **T — Test Suite** | `T0` Absent *(guards default `npm init` stub)* · `T1` Partial / asymmetric · `T2` Substantive & runnable | `[flaky]` (`>= 2%` retry/flake rate), `flaky:suspected` *(informational static cue on `O0`/`O1`; does not force Stabilize)*, `[slow]`, `[shallow]`, `[asymmetric]` |
| **P — CI Pipeline** | `P0` Absent · `P1` Broken / minimal / fragmented / multi-provider · `P2` Functional single-tier · `P3` Mature multi-tier *(requires comment-stripped concurrency + timeouts; never granted while `GHA-NO-CONCURRENCY` or `GHA-NO-TIMEOUT` triggers)* | `[stale]`, `[insecure]`, `[multi-provider]` |
| **O — Observability** | `O0` Offline / no API access · `O1` Cold history (`< 10` runs) · `O2` Standard API / trace (`>= 10` runs) · `O3` Rich intra-job telemetry (JUnit XML / CTRF / Playwright JSON / `go test -json` / Vitest JSON / `.NET TRX` via `analyze-tests.mjs`) | Sample-size warning when `N < 10`; `p95_unreliable: true` when `N < 20` |

### Safety-Precedence Routing (6 Composable Modes · `<= 2` Active / PR)

| Precedence | Mode | Entry Trigger | Core Objective |
| :---: | :--- | :--- | :--- |
| **Overlay** | **Govern & Harden** | Always active on edits (standalone if `[insecure]`/`[stale]`) | Least-privilege `permissions`, `timeout-minutes`, Node 24 action majors, CVE/sunset removal, AI-agent guards, OIDC publishing, SHA pinning |
| **1** | **Bootstrap** | `C0`/early `C1` + `T0` + `P0` | Stand up one fast runner, `1–3` high-signal smoke/contract tests, and one lean `<3 min` workflow |
| **2** | **Stabilize Flakiness** | `[flaky]` active (`>= 2%` retry/flake rate) | Fix async waits, clock/RNG, and shared state before sharding or history-based selection; verify with binomial or SPRT repeat counts; quarantine only with owner + TTL |
| **3** | **Retrofit Tests** | `C1–C3` with `T0`/`T1` or `[shallow]` | Add characterization or boundary integration tests on top `1–3` high-risk seams without coverage padding |
| **4** | **Retrofit CI** | `P0`/`P1` | Wire existing tests into a unified PR gate; add required `if: always()` aggregator check for monorepo path filters |
| **5** | **Accelerate & Cost-Tune** | `P2–P3` + `T2` (not blocked by acute `[flaky]`) | Cut critical-path `p50`/`p95`, setup/queue overhead, cache thrash, and billed USD (static + local-only on `O0`/`O1`) |

---

## Progressive Disclosure & Token Budgets

All **`16`** distributed skill files live under [`skills/ci-craft/`](../skills/ci-craft/) (`1` `SKILL.md`, `1` `assets/baseline.json`, **`8`** conditional 1-hop `references/*.md`, **`4`** CLI scripts + **`2`** shared library modules; **`3,324`** lines / **`267,125`** bytes total on disk). By default, tasks load **`<= 2` references**; references never chain into other references.

| Path | Role | Load Condition | Lines / Cap | Bytes | Prose Tok (`B/4`) | Cons. Tok (`B/2.8`) / Cap |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| `skills/ci-craft/SKILL.md` | Core dispatcher, safety invariants, post-cutoff tripwires, 4-phase flow, routing | Always on activation | `100 / 250` *(spec `<500`)* | `7,077` | `1,770` | `2,528 / 3,300` |
| `assets/baseline.json` | Single machine-readable source of truth (`schema_version: 1`, majors, USD rates, runner images, EOLs, CVEs, sunsets) | Loaded by scripts (`lib/baseline.mjs`) | `142 / 220` | `13,619` | `0` *(data)* | — |
| `references/platform-baseline.md` | Volatile human/agent snapshot (`last_verified: 2026-12-07`, 90d TTL, synced w/ `baseline.json`) | Runners, Cache v2, CVEs, cooldowns | `94 / 160` | `5,904` | `1,476` | `2,109 / 2,200` |
| `references/testing-strategy.md` | Coverage strategy, TIA fail-open, binomial & SPRT flake sizing, mutation testing, quarantine TTL | Bootstrap / Retrofit Tests / Stabilize | `37 / 130` | `2,991` | `748` | `1,069 / 1,500` |
| `references/gha-patterns.md` | Concurrency, `merge_group`, 3-dot `git diff`, `cache-mode`, Buildx, AI-agent workflow guards, `jq` fallback | GitHub Actions workflows | `98 / 185` | `6,274` | `1,569` | `2,241 / 2,350` |
| `references/gitlab-and-other-ci.md` | GitLab CI late-2026 primitives (per-second billing) + 8-primitive cross-CI contract | `.gitlab-ci.yml` or non-GHA CI | `70 / 150` | `3,838` | `960` | `1,371 / 1,900` |
| `references/stack-tier1.md` | JS/TS, Python, Rust, Go (`synctest`), Docker/OCI Buildx history, remote cache, PG 17–19 tmpfs | Tier 1 stack detected | `98 / 200` | `6,023` | `1,506` | `2,152 / 2,500` |
| `references/stack-tier2.md` | JVM/Gradle (`v6` basic MIT, build-cache-node EOL), `.NET 10/11` (MTP), Ruby `3.3–4.0` / Rails | Tier 2 stack detected | `57 / 130` | `3,170` | `793` | `1,133 / 1,650` |
| `references/mobile-ci.md` | Xcode 26–27 / Tuist build caching, Android x86_64 `/dev/kvm` vs ARM64 cost guard, Windows Defender | Mobile / iOS / Android / macOS | `37 / 100` | `1,998` | `500` | `714 / 1,150` |
| `references/metrics-and-reporting.md` | 4-tier hierarchy, 6 canonical provenance labels, blocking spine, DORA 5 boundary, report template | Baseline / post-change reports | `50 / 125` | `3,201` | `801` | `1,144 / 1,550` |
| `scripts/lib/stats.mjs` | Shared stats (`p50`/`p90`/`p95` R-7, IQR, MAD, exact untied & tied MW-U DP, `sanitizeIdentifier`, `escapeMd`, bounded I/O) | Imported (`0` prompt tokens) | `239 / 260` | `10,313` | `0` *(exec)* | — |
| `scripts/lib/baseline.mjs` | Shared bounded `assets/baseline.json` loader + fallback accessors | Imported (`0` prompt tokens) | `116 / 140` | `12,893` | `0` *(exec)* | — |
| `scripts/audit-ci.mjs` | Offline 4-axis repo inventory + Tier-C heuristic linter (`--format sarif`, optional `--use-native` `actionlint`/`zizmor`/`poutine`, `--online`) | Executed (`0` prompt tokens) | `744 / 820` | `87,314` | `0` *(exec)* | — |
| `scripts/profile-ci.mjs` | GHA (`gh`), GitLab (`glab` or trace), & normalized trace profiler (`--required-checks`, `blocking_spine`, `merge_queue`, `unfetched_runs`, `volatile_key_churn`) | Executed (`0` prompt tokens) | `576 / 640` | `40,611` | `0` *(exec)* | — |
| `scripts/analyze-tests.mjs` | Intra-job `O3` parser for JUnit XML, CTRF JSON, Playwright JSON, `go test -json`, Vitest JSON, `.NET TRX` | Executed (`0` prompt tokens) | `415 / 470` | `26,716` | `0` *(exec)* | — |
| `scripts/calc-breakeven.mjs` | Offline `cache`, `split`, `bench`, `flake` (SPRT/binomial), `runner`, and `verify-report` | Executed (`0` prompt tokens) | `451 / 500` | `35,183` | `0` *(exec)* | — |

**Subtotals & Compression** *(verified on disk; `assets/baseline.json` is `142` L / `13,619` B [`3,405` `B/4` / `4,864` `B/2.8` on disk], and the `6` `.mjs` scripts total **`2,541` L / `213,030` B** with `0` prompt tokens at rest)*:

- **`SKILL.md`:** `100` lines / `7,077` B (`1,770` prose / `2,528` cons. tok) — **`-4.2%`** bytes vs. `v1.1.0` (`148` L / `7,389` B) and **`-42.6%`** vs. `v1.0.0` (`266` L / `12,331` B).
- **All `9` Markdown files** (`SKILL.md` + `8` refs): **`641` lines / `40,476` B** (`10,119` prose `ceil(sum/4)` / `14,456` cons. `ceil(sum/2.8)`; per-file `sumCeil`: `10,123` / `14,461`) — **`-3.8%`** vs. `v1.1.0` (`42,080` B) and **`-26.5%`** vs. `v1.0.0` (`55,071` B) even after adding `mobile-ci.md` (`-30.1%` across the original `8` Markdown files: `604` L / `38,478` B).

**Measured Active-Context Token Budgets** *(`ceil(sum(bytes) / 4)` prose and `ceil(sum(bytes) / 2.8)` dense YAML/table upper bound)*:

- **Greenfield Bootstrap** (`SKILL.md` + `testing-strategy.md` — `137` L, `10,068` B): **`2,517` prose tokens** (`3,596` conservative; **`-45.2%`** vs. `v1.0.0` `18,373` B)
- **Single-Stack GHA Speed Audit (`<= 2` refs default)** (`SKILL.md` + `gha-patterns.md` + `stack-tier1.md` — `296` L, `19,374` B): **`4,844` prose tokens** (`6,920` conservative). Adding `platform-baseline.md` (`390` L, `25,278` B) yields **`6,320` prose** (`9,028` cons.; **`-22.7%`** vs. `v1.0.0` `32,682` B); adding `metrics-and-reporting.md` (`440` L, `28,479` B) yields `7,120` prose / `10,172` cons.
- **GitLab CI Retrofit** (`SKILL.md` + `gitlab-and-other-ci.md` + `testing-strategy.md` — `207` L, `13,906` B): **`3,477` prose tokens** (`4,967` conservative; **`-42.9%`** vs. `v1.0.0` `24,347` B — GHA repos pay **`0`** tokens for GitLab)
- **Mobile GHA Audit** (`SKILL.md` + `gha-patterns.md` + `mobile-ci.md` — `235` L, `15,349` B): **`3,838` prose tokens** (`5,482` conservative; `329` L / `21,253` B → `5,314` prose / `7,591` cons. with `platform-baseline.md` — non-mobile repos pay **`0`** tokens for `mobile-ci.md`)

---

## Direct CLI Usage

The `4` CLI scripts under [`skills/ci-craft/scripts/`](../skills/ci-craft/scripts/) (`+ 2` shared library modules in `scripts/lib/`) require only **Node.js `>= 22.0.0`**, default to `--format json` (also supporting `--format md`, plus `--format sarif` in `audit-ci.mjs`), support **`--help` (`-h`)**, emit `"schema_version": 1`, and are **strictly read-only**.

**Exit codes (all 4 CLIs):**
- **`0`** — Success (no blocking findings).
- **`1`** — Invalid CLI flags, missing/malformed input, report-claim mismatch (`verify-report`), or offline/unauthenticated live API error (emits structured JSON error, zero uncaught stack traces).
- **`2`** — Critical or high static findings detected (`audit-ci.mjs --fail-on-error`).

### Quick Examples

```bash
# Offline <30s 4-axis repo fingerprint + Tier-C static workflow scan
node skills/ci-craft/scripts/audit-ci.mjs --root . --mode all --format md

# Optional delegation to local actionlint / zizmor / poutine (+ opt-in --online zizmor audits)
node skills/ci-craft/scripts/audit-ci.mjs --root . --mode audit --use-native --fail-on-error
node skills/ci-craft/scripts/audit-ci.mjs --root . --mode audit --use-native --online --format sarif

# Live GitHub Actions telemetry (requires authenticated gh CLI; optional required-check blocking spine)
node skills/ci-craft/scripts/profile-ci.mjs --platform gha --repo owner/repo --limit 20 --required-checks "Validate & Test,CI Gate" --format md

# Live GitLab CI telemetry (optional glab CLI; otherwise pipe JSON via --input -)
node skills/ci-craft/scripts/profile-ci.mjs --platform gitlab --repo group/project --limit 20 --format md

# Offline replay against a recorded or normalized JSON trace (zero network)
node skills/ci-craft/scripts/profile-ci.mjs --platform auto --input path/to/trace.json --format json

# Intra-job test report analysis (JUnit, CTRF, Playwright, go test -json, Vitest JSON, .NET TRX)
node skills/ci-craft/scripts/analyze-tests.mjs --input junit.xml --parser auto --group-by file --shards 3 --format md
node skills/ci-craft/scripts/analyze-tests.mjs --input results.trx --parser trx --format json

# Breakeven, flake sizing (binomial / SPRT), runner comparison, A/B bench, and report verification
node skills/ci-craft/scripts/calc-breakeven.mjs cache --size-mb 180 --cold-sec 30 --miss-rate 0.25 --dl-mb-per-sec 70
node skills/ci-craft/scripts/calc-breakeven.mjs split --overhead-sec 45 --tasks 25,35,40 --billing-model whole-minute-ceil --rate-usd 0.006
node skills/ci-craft/scripts/calc-breakeven.mjs bench --before 410,402,418,409,415,406,412 --after 180,176,184,179,182,175,181 --provenance Measured-CI-Live
node skills/ci-craft/scripts/calc-breakeven.mjs flake --p0 0.02 --p1 0.002 --alpha 0.05 --beta 0.05 --k 1,4,8
node skills/ci-craft/scripts/calc-breakeven.mjs runner --current-sec 420 --current-preset ubuntu-2c --target-sec 210 --target-preset ubuntu-4c --runs-per-month 200
node skills/ci-craft/scripts/calc-breakeven.mjs verify-report --report report.md --claims claims.json
```

### Complete Flag Reference

| Script / Subcommand | Flags & Defaults |
| :--- | :--- |
| **`audit-ci.mjs`** | `[--root <dir>]` *(default `.`)* `[--mode inventory\|audit\|all]` *(default `all`)* `[--use-native]` *(runs installed `actionlint`, `zizmor`, `poutine` read-only)* `[--online]` *(enables online `zizmor` audits when `--use-native` is active; offline by default)* `[--fail-on-error]` `[--format json\|md\|sarif]` *(default `json`; SARIF `2.1.0`)* `[-h, --help]` |
| **`profile-ci.mjs`** | `[--platform auto\|gha\|gitlab\|normalized]` *(default `auto`)* `[--input <path\|->]` `[--repo <owner/repo\|group/project>]` `[--workflow <file\|.github/workflows/file>]` `[--limit 20]` `[--max-requests 60]` `[--cache-limit-gb 10]` `[--rates <file.json>]` `[--required-checks <csv>]` *(computes `blocking_spine`)* `[--provenance <label>]` `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`analyze-tests.mjs`** | `--input <path\|glob\|->` *(repeatable or comma-separated)* `[--parser auto\|junit\|ctrf\|playwright\|go-json\|vitest-json\|trx]` *(default `auto`)* `[--group-by file\|suite\|test]` *(default `file`)* `[--top 15]` `[--shards <n>]` `[--provenance <label>]` *(default `Measured-Local`)* `[--format json\|md]` *(default `json`)* `[-h, --help]` |
| **`calc-breakeven.mjs cache`** | `--size-mb <n>` `--cold-sec <n>` `[--miss-rate 0.25]` `[--dl-mb-per-sec 70]` *(units **MB/s**; compat alias `--dl-mbps`)* `[--ul-mb-per-sec 70]` *(units **MB/s**; compat alias `--ul-mbps`)* `[--extract-sec 0]` `[--compress-sec 0]` `[--relink-sec 0]` `[--api-sec 2]` `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`calc-breakeven.mjs split`** | `--overhead-sec <n>` `(--tasks <csv> \| --parallel-sec <n> --shards <n>)` `[--shards <n>]` *(optional w/ `--tasks`, min `1`, default `tasks.length`; required w/ `--parallel-sec`, min `2`)* `[--var-overhead-sec 0]` `[--merge-sec 0]` `[--merged-cores <n>]` `[--merged-exec-sec <n>]` `[--merged-rate-usd <n>]` `[--billing-model whole-minute-ceil\|per-second\|flat-concurrency]` `[--rate-usd 0.006]` `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`calc-breakeven.mjs bench`** | `(--before <csv> --after <csv> \| --input <file.json\|->)` `[--provenance <canonical-label>]` *(default `Measured-Local`)* `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`calc-breakeven.mjs flake`** | `--p0 <rate>` `[--p1 0]` *(when `> 0`, computes Wald SPRT bounds alongside zero-failure binomial repeat counts)* `[--alpha 0.05]` `[--beta 0.05]` `[--max-n 1000]` `[--k 1,4,8]` `[--pass-rate <p>]` `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`calc-breakeven.mjs runner`** | `--current-sec <n>` `(--current-rate <usd/m> \| --current-preset <id>)` `--target-sec <n>` `(--target-rate <usd/m> \| --target-preset <id>)` `[--runs-per-month 200]` `[--billing-model whole-minute-ceil\|per-second]` `[--target-min-hours 0]` `[--format json\|md]` *(default `json`)* `[--help, -h]` |
| **`calc-breakeven.mjs verify-report`** | `--report <file.md>` `--claims <file.json>` `[--format json\|md]` *(default `json`; checks numeric claims & provenance labels in a Markdown report against structured JSON)* `[--help, -h]` |

*Key `profile-ci.mjs` telemetry semantics:* emits `repo_visibility` (`public | private | internal | unknown`), `rate_basis` (`actual-billed | private-list-equivalent | custom | mixed | default-estimate`), `unfetched_runs` (count of runs skipped when `--max-requests` caps pagination), optional `blocking_spine` (when `--required-checks` is passed), optional `merge_queue` (when `merge_group` runs are present), `primary_bottleneck` (`none | queue | retry | cache | exec | balanced`), effective final run graph for partial re-runs (`Re-run failed jobs` — counting only superseded earlier attempts toward `wasted_retry_min`), `waste_pct_of_billed` alongside `waste_pct_of_exec`, `volatile_key_churn_count` / `volatile_churn_prefixes` (prefix-grouped rolling cache keys such as `rust-cache`), and `untrusted_fields`. `lib/stats.mjs` runs exact DP Mann-Whitney U for untied samples (`n <= 20`, `exact-dp`) and tied small samples (`exact-dp-tied`), falling back to `normal-tie-corrected` for larger tied datasets.

---

## Verification, Optimization & Measurement Framework

### Key Optimization Methods

- **DAG & queue tuning:** Break unnecessary serial `needs:` chains, isolate off-critical-path jobs with `--required-checks` (`blocking_spine`), cancel redundant PR runs (`concurrency:`), separate lightweight draft-PR checks from `main`/`merge_group`.
- **Selective execution & safe gating:** Three-dot merge-base `git diff` with `--diff-filter=ACMRD` + `-d` directory existence guards, transitive reverse-dependency closure in monorepos, fail-open on root/workflow edits, and fail-closed required `if: always()` aggregator jobs.
- **Quantitative caching, sharding & runner sizing:** Pair `analyze-tests.mjs` (`tasks_csv`) with `calc-breakeven.mjs` (`cache`, `split`, `runner`) before changing caches, shard counts, or runner SKUs so slow archives, micro-job whole-minute rounding taxes, or idle larger runners never regress speed or spend.
- **Hermetic test speed:** Replace redundant `beforeEach` setup with immutable suite-level fixtures, use parallel test workers, stabilize timers with deterministic mocks (or Go `testing/synctest`) instead of `sleep()`, verify fixes with binomial or SPRT repeat counts (`calc-breakeven.mjs flake`), and use `tmpfs` ephemeral databases.

### 3-Tier Static Verification Ladder

Missing local binaries never cause silent skipping or unsafe pipe-to-shell downloads. `ci-craft` probes `PATH`, runs the highest available tier, and **explicitly reports the tier executed**:

1. **Tier A — Native Binaries:** `actionlint`, `zizmor .` *(online by default; `--offline` skips 4 online audits such as `impostor-commit`)*, `poutine` (`v1.1.6`), `ghalint`, `pinact run --check --verify-comment` *(not `--verify`; in `pinact v5.0.2`, `--fix` defaults true — use `pinact run --fix=false --no-api` offline)*, and for GitLab `glab ci lint --dry-run --include-jobs`. Passing `--use-native` to `audit-ci.mjs` invokes installed `actionlint`, `zizmor` *(add `--online` to enable online `zizmor` audits)*, and `poutine` directly (`"confidence": "native+heuristic"`).
2. **Tier B — Pinned Read-Only Container / Direct Checksummed Binary:** Explicit versioned container tags mounted read-only (`-v "${PWD}:/repo:ro"`, e.g. `rhysd/actionlint:1.7.12`, `ghcr.io/zizmorcore/zizmor:1.33.1 --offline`) or official package managers (`brew`, `winget`, `cargo`, `mise`, `aqua`).
3. **Tier C — Bundled Offline Fallback:** `node <dir>/scripts/audit-ci.mjs --mode audit` — tagged `"confidence": "heuristic-fallback"`, paired with an automated CI lint job recommendation.

### 4-Tier Metrics, DORA 5 Boundary & 6 Provenance Labels

| Tier | Focus | Single-Session Measurable? | Representative Metrics |
| :---: | :--- | :---: | :--- |
| **T1** | CI Execution Performance | Yes (`O2`/`O3`) | Workflow `p50`/`p95`, DAG critical path & `blocking_spine`, queue wait, setup ratio, cache bytes / volatile churn, rounding waste (`of exec` & `of billed`), cost per *successful* run |
| **T2** | Feedback Efficiency | Yes (`O2`/`O3`) | Time-to-first-failure (TTFF), PR feedback latency, merge-queue (`merge_group`) health, skipped/canceled ratio, selection precision/recall, APFD |
| **T3** | Testing Reliability | Yes (`O0`–`O3`) | Run-level & test-level flake rate (`?filter=all` & `analyze-tests.mjs`), retry-masked tax, hermeticity indicators, quarantine count & median age |
| **T4** | Broader Delivery Quality | **No *(longitudinal only)*** | **DORA 5-metric model** (2024–2026: *Throughput* = DF, CLT, FDRT; *Instability* = CFR, **Deployment Rework Rate**), SPACE, DevEx |

Every reported number **must** carry one of **six standardized provenance labels** — single-PR CI edits are **never** attributed to DORA/SPACE/DevEx outcomes:

`Measured-Local` · `Measured-CI-Live` · `Replayed-Trace-Fixture` · `Static-Lint` · `Projected-Model` · `Longitudinal-External`

### Repository-Level Behavioral Evaluations (`evals/`)

*(Excluded from user skill installs — `0` runtime tokens. See [`evals/README.md`](../evals/README.md).)* Alongside unit and trace-replay tests in `tests/`, the repository maintains agent evaluation specs, materialized synthetic fixtures, and an offline deterministic grader under `evals/`:

- **`evals/triggers.json`:** **`40`** routing prompts (`16` positive, `10` borderline, `14` negative) split **`20/20`** (`50/50` train / held-out test, `10` trigger + `10` no-trigger per split, `3` trials per prompt; held-out targets `recall >= 0.90`, `FP <= 0.10`).
- **`evals/evals.json` + `evals/fixtures/`:** **`10`** materialized paired `with_skill` vs. `without_skill` tasks (`29` fixture files across `task-01/`..`task-10/`, **`61`** deterministic checks split into **`outcome_checks`** vs. **`protocol_checks`**) covering `bootstrap-ts-cli`, `stale-knowledge-trap`, `rounding-split-trap`, `flaky-triage-no-sleep`, `fork-rce-hardening`, `monorepo-c3-asymmetric`, `gitlab-per-second`, `offline-honesty-gate`, `ai-agent-prompt-injection`, and `cooldown-unit-and-native-tools`.
- **Fair scoring & reliability:** `outcome_checks` (`50` strings) score domain engineering outcomes identically on both arms with no internal `ci-craft` jargon; `protocol_checks` (`11` strings) score tool calls, taxonomy codes, and provenance tags on `with_skill` only *(while `deterministic_checks[]` splits `56` `lane: "outcome"` + `5` `lane: "protocol"`, `61` total)*. Tracks both **`pass@k`** (at least one of `k = 5` trials passes) and **`pass^k`** (all `k = 5` trials pass), plus `token_overhead_ratio <= 1.25` unless lift `>= +15 pp`.
- **Offline grader (`evals/graders/run-graders.mjs`):** Zero-dependency Node `>= 22` grader supporting `--self-test` (`10/10` golden-pass and golden-fail detection at `$0` API cost).
- **Quarterly retirement rule (`5/5 × 2`):** Delete redundant capability-uplift prose from `skills/ci-craft/` only when `without_skill` scores **`100%` (`5/5`) across `2` consecutive sweeps** (lowering false-retirement probability at `p = 0.70` from `34.3%` under `3/3` to `2.8%`).

---

## Supported Platforms & Ecosystems

### CI/CD Platforms

- **GitHub Actions *(v1 Primary)*:** Full baseline (`actions/checkout@v7`, `setup-node@v7`, `cache@v6`, `upload-artifact@v7`, `download-artifact@v8`, `setup-python@v7`, `setup-go@v7`, `setup-java@v6`, `setup-dotnet@v6`), `cache-mode`, `merge_group`, fixed 3-dot merge-base `git diff`, `ubuntu-26.04*` / `xcode-27*` GA runners, `ubuntu-slim` aggregator gates (no Docker daemon / `services:`), whole-minute `ceil(s/60)` billing, live `gh` profiling, and inline `gh api --jq` fallback when Node.js is absent.
- **GitLab CI/CD *(v1 Secondary)*:** Late-2026 primitives (`needs:` + `$[[ matrix.* ]]`, `workflow:rules` MR dedup, `interruptible` + `auto_cancel`, `rules:changes:compare_to`, `cache:key:files` *(default `2`; up to `10` opt-in via `increase_ci_cache_key_files_limit`)*, exact-match `fallback_keys` caveat, `policy: pull`, `artifacts:expire_in`, Fastzip/`zipzstd`, Merge Trains, `glab ci lint`), live optional `glab` profiling (plus `--input -` piping), and **per-second fractional billing** (`(s / 60) × cost_factor`, zero rounding tax). Loaded conditionally — GitHub Actions repos pay **0 tokens** for GitLab docs.
- **8-Primitive Cross-CI Extension Contract:** Maps DAG dependencies, redundant-run cancellation, path filtering, parallel sharding, dependency caching, artifacts/reports, merge queues, and billing granularity across **Buildkite**, **CircleCI**, **Azure Pipelines**, and **Jenkins**, paired with a normalized `schema_version: 1` trace JSON interchange format.

### Language & Runtime Tiers

| Tier | Ecosystems | Reference Depth |
| :---: | :--- | :--- |
| **Tier 1 (Deep)** | JavaScript / TypeScript (`node:test`, Vitest, Jest, Playwright, pnpm/npm), Python (`pytest`, `uv`), Rust (`cargo-nextest`), Go (`testing/synctest`), Docker / OCI Buildx & Polyglot (`mise`), remote build caches, PostgreSQL 17–19 `tmpfs` services | Deep verified flags, caching pitfalls, and service tuning (`references/stack-tier1.md`) |
| **Tier 2 (Compact)** | JVM / Gradle (`gradle/actions@v6` basic MIT; `gradle/build-cache-node` EOL `2026-12-31`), `.NET 10/11` (native Microsoft.Testing.Platform; flags `.NET 8/9` EOL), Ruby `3.3–4.0` / Rails (RSpec, Minitest, Bootsnap/YJIT trade-offs; flags Ruby `3.2` EOL) | Compact verified patterns and EOL guards (`references/stack-tier2.md`) |
| **Mobile (Conditional)** | iOS / macOS (Xcode 26–27 build cache, Tuist), Android (x86_64 `/dev/kvm` vs ARM64 runner guard), Windows Defender exclusions | On-demand cost & caching patterns (`references/mobile-ci.md`) |
| **Tier 3 (Universal)** | Other languages & build systems (Elixir, PHP, C/C++, Swift, Bazel/Pants, etc.) | Stack-agnostic testing shapes, DAG math, cache/split/runner breakeven, and workflow hardening |

---

## Security & Licensing

### Security Guarantees

All scripts in `skills/ci-craft/scripts/` are **strictly read-only**, invoke subprocesses via static literal `execFileSync` (never `exec()` or `shell: true`), never log tokens or `.env` files, reject XML DTD/XXE declarations in JUnit and `.NET TRX` reports, and sanitize untrusted fork-PR CI metadata and test-report strings (stripping ANSI/CSI/OSC-ST/8-bit-CSI escapes, ASCII control characters, Unicode bidi/zero-width/format characters, Unicode Tags `U+E0000–U+E007F`, variation selectors, and Zalgo combining-mark runs, truncating identifiers to `<= 80` chars). See [SECURITY.md](../SECURITY.md) for details and private vulnerability reporting via GitHub Security Advisories.

### License (`Apache-2.0`)

Licensed under [Apache-2.0](../LICENSE) — applies to this repository only, not workflows or tests you create inside your own repositories.

### External Tools

`ci-craft` links to external actions and CLI tools by name; check upstream licenses before adopting them in your own infrastructure — notable cases include `gradle/actions@v6` (MIT core, proprietary default cache add-on; use `cache-provider: basic` for the MIT option), `Swatinem/rust-cache` (`LGPL-3.0`), `oxsecurity/megalinter` (`AGPL-3.0`), `openai/tart` (`FSL-1.1-ALv2`), and `pytest-rerunfailures` (`MPL-2.0`).

---

## Limitations & Roadmap

### Shipped in `v1.2.0`

- **Tighter skill bundle (`<= 2` refs/task default):** Compressed `SKILL.md` to `100` lines / `7,077` B (`-4.2%` vs. `v1.1.0`, `-42.6%` vs. `v1.0.0`) and all `9` Markdown files to `641` lines / `40,476` B (`-3.8%` vs. `v1.1.0`, `-26.5%` vs. `v1.0.0`).
- **Expanded `assets/baseline.json` (`2026-12-07`):** Added runner image lifecycle (`ubuntu-26.04*`, `xcode-27*`, deprecated `ubuntu-22.04` / `macos-15`, retired `macos-13/14`), Cache v2 limits, expanded runtime EOLs (Node `20/25`, Python `3.9/3.10`, Go `1.24/1.25`, PG `14`, Java non-LTS, `gradle/build-cache-node` EOL `2026-12-31`), and `16` verified security advisory entries (incl. AI-agent workflow CVEs and `trivy-action`).
- **CLI upgrades across all 4 scripts:**
  - `audit-ci.mjs`: `--format sarif` (`SARIF 2.1.0`), optional native `poutine` (`v1.1.6`) support, opt-in `--online` for `zizmor` online audits, static literal `execFileSync` dispatch, and new checks (`GHA-ARTIFACT-ARCHIVE-FALSE`, AI-agent workflow guards, dependency cooldown units).
  - `profile-ci.mjs`: `--required-checks` (`blocking_spine`), `merge_queue` aggregation, `unfetched_runs` counter, `rate_basis: "mixed"` / `"default-estimate"`, and `volatile_key_churn` prefix tracking.
  - `analyze-tests.mjs`: added `go-json` (`go test -json`), `vitest-json`, and `.NET trx` (bounded, DTD/XXE rejected).
  - `calc-breakeven.mjs`: added `flake` (binomial + Wald SPRT), `runner` (SKU preset/rate comparison), and `verify-report` (checks report numbers & provenance against claims JSON).
- **Materialized `evals/` harness:** Expanded to `40` triggers (`20/20` split), `10` materialized tasks (`29` fixture files, `61` deterministic checks with `outcome_checks` / `protocol_checks` split), `evals/graders/run-graders.mjs --self-test`, `pass@k` / `pass^k` metrics, and `5/5 × 2` retirement rule.
- **Multi-harness manifests & live OSS examples:** Added thin `.cursor-plugin/plugin.json`, `.codex-plugin/plugin.json`, and `.agents/plugins/marketplace.json`, plus real read-only `Measured-CI-Live` snapshots in [`docs/examples/`](./examples/README.md).
- **Tier-A command updates:** Corrected `pinact` invocation to `pinact run --check --verify-comment` (and `--fix=false --no-api` offline), added `poutine v1.1.6`, and clarified `zizmor .` online vs. `--offline`.

### Known Limitations (`v1.2.0`)

- **Heuristic offline scanner:** Without `--use-native`, `audit-ci.mjs` uses an indentation-aware block/flow scanner (not a full YAML 1.2 AST parser). Complex YAML anchors or deeply nested dynamic expressions still require `actionlint`, `zizmor`, and `poutine` (Tier A/B or CI).
- **Cache hit/miss inference:** GitHub's REST job metadata API does not expose deterministic `cache-hit` booleans without downloading full step logs; cache-hit separation from live metadata is explicitly labeled *heuristic*.
- **Node-less minimal containers:** Environments without Node.js `>= 22.0.0` use the inline `gh api --jq` fallback (single-run view without multi-run DAG interval unions or offline replay).
- **Snapshot freshness:** Platform versions, pricing, and EOL tables in `assets/baseline.json` and `references/platform-baseline.md` are verified as of **`2026-12-07`** and follow a 90-day refresh cadence (see [CONTRIBUTING.md](../CONTRIBUTING.md)).

### Potential Future Ideas *(Not Yet Shipped)*

- First-class live trace adapters for Buildkite and CircleCI feeding the existing `schema_version: 1` normalized schema.
- Scheduled automated 90-day `assets/baseline.json` freshness check workflow.
- Data-driven multi-skill split (`v2.0.0`) **only if** live `evals/triggers.json` runs show held-out `recall < 0.80` or `hijack > 0.15`.

---

## Research Archive & Contributing

- **Research Archive:** The complete pre-implementation research synthesis, independent primary-source verification audit, Phase 2 Architecture Decision Record, repository lineage, and audit errata are archived — with local workstation details redacted to portable tokens — in [`docs/research/README.md`](./research/README.md).
- **Contributing:** Keep `skills/ci-craft/` zero-dependency and verify changes with `npm run check` (`validate-skill.mjs --skip-gh`, self-audit, `scripts.test.mjs`, and `run-graders.mjs --self-test`), plus `node tests/validate-skill.mjs` (when online with `gh`) and `benchmark-fixtures.mjs`. See [CONTRIBUTING.md](../CONTRIBUTING.md) for authoring and licensing guidelines.
