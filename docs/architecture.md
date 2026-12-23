# Architecture, Metrics & CLI Reference

[← Back to README](../README.md) · [Installation](./installation.md) · [Benchmarks](./benchmarks.md) · [OSS Examples](./examples/README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/architecture-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/architecture-light.svg" />
  <img src="./assets/architecture-light.svg" alt="ci-craft 4-phase closed-loop workflow (Diagnose and Plan, Coordinate, Causal ROI Hub, Apply and Lint, Verify and Report) and progressive disclosure architecture" width="100%" />
</picture>

---

## Activation & Scope Boundary

Invoke `ci-craft` naturally or via your harness's explicit trigger (`/ci-craft`, **`/ci-craft:ci-craft`** for Claude Code native `/plugin` installs, or `$ci-craft`), or run it headless via `ci-craft.mjs` and the root composite GitHub Action ([`action.yml`](../action.yml)). It activates for full-lifecycle testing architecture and CI/CD pipeline engineering (including causal CI planning, DAG slack simulation, cross-job output taint, parallel multi-agent CI/test refactors, `<100ms` post-edit diff verification, Docker/BuildKit caching, test timing report analysis, merge queues, macOS/ARM64 runner tuning, workflow CVE/SHA hardening, AI-agent workflow security, OIDC publishing, and dependency cooldowns), and **explicitly stays out of**:

- Inner-loop feature TDD or debugging a single code-change test failure
- UI component coding
- Application-layer security reviews
- Production Terraform / Kubernetes CD deployments

---

## Lifecycle Model: Closed-Loop 4 Phases & 4-Axis Matrix

`ci-craft` organizes work into a **closed-loop 4-phase workflow** (answering narrow single-question requests directly without full ceremony), pairing deterministic AST/DAG tooling with engineering judgment:

| Phase | Diagram Node(s) | Core Outcome |
| :---: | :--- | :--- |
| **Phase 1 — Diagnose & Plan** | `Diagnose & Plan` + `Coordinate` | Run one-shot `ci-craft.mjs plan --format compact` (`<170ms` cold P50) for `C×T×P×O` classification, YAML 1.2 AST/taint findings, `simulateDagDelta` counterfactual ROI ranking, and `<= 2` cited H2 `context_slices[]`; apply the single-agent complexity gate (`<= 2` files or `< 1.5×` speedup) or compile Bernstein-disjoint `owns_files[]` waves via `ci-craft.mjs orchestrate` |
| **Phase 2 — Causal ROI Hub** | `Causal ROI Hub` *(focal)* | Synthesize trace/live telemetry (`profile`), 6-format intra-job test timings (`tests`), cache/split/runner breakeven and SPRT/binomial flake sizing (`calc`), and counterfactual `merge_blocking_wall_sec` deltas (filtering out high-slack traps) under `<= 2` routed modes + **Govern & Harden** |
| **Phase 3 — Apply & Lint** | `Apply & Lint` | Capture baseline (`git HEAD` or `ci-craft.mjs snapshot`), apply minimal diffs with fail-closed `if: always()` gates checking `needs.*.result`, and verify with the highest available tier of the 3-tier static safety ladder (`native → :ro container → offline YAML 1.2 AST taint`) |
| **Phase 4 — Verify & Report** | `Verify & Report` | Run `<100ms` 7-guard post-edit verification (`ci-craft.mjs verify --before HEAD --after .`), compare measured A/B runs with Mann-Whitney U + noise-floor gates (`ci-craft.mjs calc bench`), and publish a provenance-tagged report |

### Guardrails vs. Judgment

- **Strict invariants:** Fork/PR security (`pull_request_target`, `workflow_run`, `issue_comment`, `cache-mode`, `${{ }}` expression injection via `env:` plus cross-step `$GITHUB_OUTPUT`/`$GITHUB_ENV` and cross-job `needs.*.outputs`/`workflow_call` taint — noting `env:` blocks shell injection, not LLM prompt injection in AI-agent `prompt:` inputs), never deleting tests / adding `sleep()` / weakening `continue-on-error` / fabricating metrics or SHAs, preserving production deploys, secondary CI, and required check names (2-step rename bridge), deterministic CLI math, and never downgrading newer verified action majors.
- **Structured defaults:** H2 slice-level context loading (`<= 2` slices/task), single-agent complexity gate (`<= 2` files or `< 1.5×`), 3-tier static verification ladder (A → B → C), 7-guard post-edit `verify`, and the 6 canonical provenance labels.
- **Engineering judgment:** Interpreting `plan` state classifications and counterfactual DAG deltas in context, scoping focused PRs cleanly, and adapting test shapes or runner trade-offs to repository constraints.

### 4-Axis Capability State Matrix (`C × T × P × O`)

`ci-craft.mjs plan` / `diagnose` / `audit` classifies four orthogonal axes plus modifier flags offline in under 170ms on typical repositories:

| Axis | Codes & States | Modifier Flags & Rollup Rules |
| :--- | :--- | :--- |
| **C — Codebase & Topology** | `C0` Empty/stub · `C1` Single-unit active · `C2` Legacy monolith (`>= 50k` LOC or `>= 250` single-root source files **AND** repo age `> 2 yrs`; shallow-clone / non-git fallback: `>= 250` source files **AND** `T0`/`T1`; `2,000`-file LOC scan cap) · `C3` Multi-package monorepo *(supports JS/pnpm, Cargo, Go `go.work`, Python `uv`, `.NET *.sln`, Gradle, Pants, Bazel, Ruby)* | **`C3` per-package rollup:** Any `>= 1` per-package `T`-tier spread (`T0+T1`, `T0+T2`, or `T1+T2`) flags `[asymmetric]` and rolls `T` up to **`T1`** *(else keeps the shared tier)*; any active package missing from CI rolls **`P` to `P1`**. |
| **T — Test Suite** | `T0` Absent *(guards default `npm init` stub)* · `T1` Partial / asymmetric · `T2` Substantive & runnable | `[flaky]` (`>= 2%` retry/flake rate), `flaky:suspected` *(informational static cue on `O0`/`O1`; does not force Stabilize)*, `[slow]`, `[shallow]`, `[asymmetric]` |
| **P — CI Pipeline** | `P0` Absent · `P1` Broken / minimal / fragmented / multi-provider · `P2` Functional single-tier · `P3` Mature multi-tier *(requires AST-verified concurrency + timeouts; never granted while `GHA-NO-CONCURRENCY` or `GHA-NO-TIMEOUT` triggers)* | `[stale]`, `[insecure]`, `[multi-provider]` |
| **O — Observability** | `O0` Offline / no API access · `O1` Cold history (`< 10` runs) · `O2` Standard API / trace (`>= 10` runs) · `O3` Rich intra-job telemetry (JUnit XML / CTRF / Playwright JSON / `go test -json` / Vitest JSON / `.NET TRX` via `ci-craft.mjs tests`) | Sample-size warning when `N < 10`; `p95_unreliable: true` when `N < 20` |

### Safety-Precedence Routing (6 Composable Modes · `<= 2` Active / PR)

| Precedence | Mode | Entry Trigger | Core Objective |
| :---: | :--- | :--- | :--- |
| **Overlay** | **Govern & Harden** | Always active on edits (standalone if `[insecure]`/`[stale]`) | Least-privilege `permissions`, `timeout-minutes`, Node 24 action majors, cross-job taint remediation, CVE/sunset removal, AI-agent guards, OIDC publishing, SHA pinning |
| **1** | **Bootstrap** | `C0`/early `C1` + `T0` + `P0` | Stand up one fast runner, `1–3` high-signal smoke/contract tests, and one lean `<3 min` workflow |
| **2** | **Stabilize Flakiness** | `[flaky]` active (`>= 2%` retry/flake rate) | Fix async waits, clock/RNG, and shared state before sharding or history-based selection; verify with binomial or SPRT repeat counts; quarantine only with owner + TTL |
| **3** | **Retrofit Tests** | `C1–C3` with `T0`/`T1` or `[shallow]` | Add characterization or boundary integration tests on top `1–3` high-risk seams without coverage padding |
| **4** | **Retrofit CI** | `P0`/`P1` | Wire existing tests into a unified PR gate; add fail-closed required `if: always()` aggregator check verifying `needs.*.result` |
| **5** | **Accelerate & Cost-Tune** | `P2–P3` + `T2` (not blocked by acute `[flaky]`) | Cut `merge_blocking_wall_sec` `p50`/`p95` via `simulateDagDelta`, setup/queue overhead, cache thrash, and billed USD (static + local-only on `O0`/`O1`) |

---

## Core `v2.0.0` Engine Architecture

1. **YAML 1.2 Line-AST & Cross-Job Taint Engine (`yaml-lite.mjs`, `expr-gha.mjs`, `workflow-graph.mjs`, `taint.mjs`, `rules-gha.mjs`, `rules-gitlab.mjs`):**
   - Zero-dependency YAML 1.2 parser preserving exact 1-based line/column positions while resolving anchors/aliases (`&`/`*`), merge keys (`<<:`), GitLab `!reference [...]` tags, `fromJSON`, explicit `?` mapping keys, duplicate-key shadowing (`FZ04`), and UTF-8/UTF-16 BOM edge cases (`FZ07`) with `0` AST divergences against `yaml@2` across `96` YAML files.
   - Joined multi-workflow graph linking reusable `workflow_call` definitions, local `./.github/actions/*` composite actions, `needs:` edges, cycle/dangling-reference checks, and `CI Gate` aggregators.
   - Inter-step and inter-job dataflow tracking untrusted `${{ github.event.* }}` / `head_ref` sources across `$GITHUB_OUTPUT`, `$GITHUB_ENV`, `steps.*.outputs`, `needs.*.outputs`, and `workflow_call` inputs/outputs into shell `run:`, `github-script`, AI `prompt:`, and privileged trigger sinks.
2. **Counterfactual Causal ROI Planner (`causal-planner.mjs` + `slices.mjs`):**
   - Fuses `C×T×P×O` workspace inventory, workflow DAG topology, optional CI trace telemetry (`--trace` / `--repo`), and optional intra-job test reports (`--tests`) in a single process (`ci-craft.mjs plan`).
   - Runs **`simulateDagDelta`** counterfactual perturbations on the joined job graph to compute exact `merge_blocking_wall_sec` reduction vs. parallel slack shadows (preventing wasted optimization on jobs sitting off the critical blocking spine) alongside whole-minute vs. per-second billing deltas.
   - Indexes all **`34` H2 sections** across the `8` `references/*.md` files and emits **`<= 2` H2 `context_slices[]`** (`{ file, start_line, end_line }`, default `--token-budget 600`) so agents read targeted slices rather than entire files.
3. **Single-Agent Complexity Gate & Bernstein-Disjoint Wave Compiler (`orchestrator.mjs`):**
   - Evaluates planned edits against a complexity gate: tasks touching **`<= 2` files** or yielding **`< 1.5×` projected speedup** (`--min-speedup 1.5`) stay **single-agent** to avoid multi-agent coordination overhead.
   - Compiles larger multi-file plans into ordered parallel waves whose work packets carry disjoint `owns_files[]` write sets and explicit `read_only_deps[]` (`0` write-write and `0` read-write Bernstein hazards; zero prose-only critic subagents).
4. **Sub-100ms 7-Guard Closed-Loop Diff Verifier (`verifier.mjs`):**
   - Compares `--before` (`HEAD`, any git ref, a `snapshot` JSON file, or a directory) against `--after` in `~66ms` cold P50 across **7 deterministic guards**:
     1. **File-ownership scope** (`--owns-files` / `--packet` containment and read-only dependency preservation)
     2. **Required branch-protection checks** (blocks orphaned required check names while permitting valid 2-step check rename bridges or `--allow-check-rename`)
     3. **Deployment & secondary-CI preservation** (flags silent removal/mutation of production deploy jobs unless `--allow-deploy-change`)
     4. **Workflow DAG & `CI Gate` integrity** (blocks new `needs:` cycles, dangling `needs:`, or fail-open aggregator gates)
     5. **Taint & security non-regression** (blocks newly introduced `${{ }}` injections, low-trust cache writes, or unsafe `pull_request_target` checkouts)
     6. **Anti-bar-lowering test & workflow guard** (blocks deleted test assertions, new `.skip`/`.only`, injected `sleep()`, inflated timeouts, or `continue-on-error: true` masking)
     7. **AST & report claim verification** (validates `--claims` / `--report` numbers and provenance labels against actual diff and trace evidence, defeating footnote-spoofed summaries)

---

## Progressive Disclosure & Token Budgets

All **`32`** distributed skill files live under [`skills/ci-craft/`](../skills/ci-craft/) (`1` `SKILL.md`, `1` `assets/baseline.json`, **`8`** conditional 1-hop `references/*.md` containing **`34` H2 slice sections**, **`5`** CLI entrypoints + **`17`** shared `scripts/lib/*.mjs` modules; **`805,348`** bytes total on disk, **`0`** runtime dependencies). Agents load `SKILL.md` on activation and **`<= 2` H2 `context_slices[]`** per task; scripts execute out-of-context at **`0` prompt tokens**.

| Path | Role | Load Condition | Lines / Cap | Bytes | Prose Tok (`B/4`) | Cons. Tok (`B/2.8`) / Cap |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| `skills/ci-craft/SKILL.md` | Core dispatcher, ground rules, closed-loop 4-phase workflow, post-cutoff tripwires | Always on activation | `85 / 250` *(spec `<500`)* | `7,010` | `1,753` | `2,504 / 3,300` |
| `assets/baseline.json` | Single machine-readable source of truth (`schema_version: 1`, majors, SHAs, USD rates, runner images, EOLs, CVEs, sunsets) | Loaded by scripts (`lib/baseline.mjs`) | `142 / 220` | `13,619` | `0` *(data)* | — |
| `references/platform-baseline.md` | Volatile human/agent snapshot (`last_verified: 2026-12-07`, 90d TTL, synced w/ `baseline.json`) | H2 slice: runners, Cache v2, CVEs, cooldowns | `93 / 160` | `5,714` | `1,429` | `2,041 / 2,200` |
| `references/testing-strategy.md` | Test shapes, tmpfs DBs, TIA fail-open, binomial & SPRT flake sizing, mutation testing, quarantine TTL | H2 slice: Bootstrap / Retrofit Tests / Stabilize | `37 / 130` | `3,137` | `785` | `1,121 / 1,500` |
| `references/gha-patterns.md` | Concurrency, `merge_group`, cross-job taint, composites, `cache-mode`, Buildx, AI-agent guards, `jq` fallback | H2 slice: GitHub Actions workflows | `111 / 185` | `5,917` | `1,480` | `2,114 / 2,350` |
| `references/gitlab-and-other-ci.md` | GitLab CI late-2026 primitives (per-second billing) + 8-primitive cross-CI contract | H2 slice: `.gitlab-ci.yml` or non-GHA CI | `71 / 150` | `3,900` | `975` | `1,393 / 1,900` |
| `references/stack-tier1.md` | JS/TS, Python, Rust, Go (`synctest`), Docker/OCI Buildx, remote cache, PG 17–19 `tmpfs` | H2 slice: Tier 1 stack detected | `104 / 200` | `5,950` | `1,488` | `2,125 / 2,500` |
| `references/stack-tier2.md` | JVM/Gradle (`v6` basic MIT, `build-cache-node` EOL), `.NET 10/11` (MTP), Ruby `3.3–4.0` / Rails | H2 slice: Tier 2 stack detected | `57 / 130` | `3,194` | `799` | `1,141 / 1,650` |
| `references/mobile-ci.md` | Xcode 26–27 / Tuist build caching, Android x86_64 `/dev/kvm` vs ARM64 cost guard, Windows Defender | H2 slice: Mobile / iOS / Android / macOS | `37 / 100` | `2,033` | `509` | `727 / 1,150` |
| `references/metrics-and-reporting.md` | 4-tier hierarchy, 6 provenance labels, 7 `verify` guards, blocking spine, DORA 5 boundary, template | H2 slice: Baseline / post-change reports | `48 / 125` | `3,953` | `989` | `1,412 / 1,550` |
| `scripts/ci-craft.mjs` | Primary unified CLI (`plan`, `diagnose`, `orchestrate`, `snapshot`, `verify`, `audit`, `profile`, `tests`, `calc`) | Executed (`0` prompt tokens) | `182 / 230` | `6,569` | `0` *(exec)* | — |
| `scripts/audit-ci.mjs` | 100% backward-compatible CLI wrapper for `audit-engine.mjs` | Executed (`0` prompt tokens) | `41 / 80` | `794` | `0` *(exec)* | — |
| `scripts/profile-ci.mjs` | 100% backward-compatible CLI wrapper for `profiler.mjs` | Executed (`0` prompt tokens) | `39 / 80` | `771` | `0` *(exec)* | — |
| `scripts/analyze-tests.mjs` | 100% backward-compatible CLI wrapper for `test-parsers.mjs` | Executed (`0` prompt tokens) | `39 / 80` | `805` | `0` *(exec)* | — |
| `scripts/calc-breakeven.mjs` | 100% backward-compatible CLI wrapper for `calculators.mjs` | Executed (`0` prompt tokens) | `39 / 80` | `734` | `0` *(exec)* | — |
| `scripts/lib/yaml-lite.mjs` | Zero-dep YAML 1.2 Line-AST (`&`/`*`, `<<:`, `!reference`, `?`, duplicate-key & BOM guards) | Imported (`0` prompt tokens) | `797 / 900` | `36,847` | `0` *(exec)* | — |
| `scripts/lib/expr-gha.mjs` | GitHub Actions `${{ }}` expression lexer, AST parser & untrusted source classifier | Imported (`0` prompt tokens) | `358 / 420` | `14,709` | `0` *(exec)* | — |
| `scripts/lib/workspace.mjs` | Bounded `C×T×P×O` repo/monorepo scanner & reverse-dependency graph builder | Imported (`0` prompt tokens) | `613 / 700` | `31,180` | `0` *(exec)* | — |
| `scripts/lib/workflow-graph.mjs` | Multi-workflow, `workflow_call`, composite action & `needs:` DAG builder + cycle/gate validator | Imported (`0` prompt tokens) | `2,064 / 2,300` | `81,337` | `0` *(exec)* | — |
| `scripts/lib/taint.mjs` | Cross-step (`$GITHUB_OUTPUT`/`$GITHUB_ENV`) & cross-job (`needs.*.outputs`/`workflow_call`) taint engine | Imported (`0` prompt tokens) | `1,003 / 1,150` | `37,910` | `0` *(exec)* | — |
| `scripts/lib/rules-gha.mjs` | AST-backed GitHub Actions security, governance, stale-major, runner & AI-agent rule suite | Imported (`0` prompt tokens) | `1,646 / 1,850` | `72,795` | `0` *(exec)* | — |
| `scripts/lib/rules-gitlab.mjs` | AST-backed GitLab CI (`!reference`, `needs:`, `interruptible`, `cache`, `rules:changes`) rule suite | Imported (`0` prompt tokens) | `462 / 540` | `19,208` | `0` *(exec)* | — |
| `scripts/lib/audit-engine.mjs` | Audit orchestrator, SARIF `2.1.0` formatter & optional `--use-native` (`actionlint`/`zizmor`/`poutine`) runner | Imported (`0` prompt tokens) | `1,360 / 1,550` | `59,191` | `0` *(exec)* | — |
| `scripts/lib/profiler.mjs` | GHA (`gh`), GitLab (`glab`), & trace critical-path, `blocking_spine`, `merge_queue`, retry & billing profiler | Imported (`0` prompt tokens) | `1,275 / 1,450` | `51,548` | `0` *(exec)* | — |
| `scripts/lib/test-parsers.mjs` | Bounded `O3` parsers for JUnit XML, CTRF, Playwright, `go-json`, `vitest-json` & `.NET TRX` (no DTD/XXE) | Imported (`0` prompt tokens) | `1,014 / 1,150` | `39,783` | `0` *(exec)* | — |
| `scripts/lib/calculators.mjs` | Deterministic `cache`, `split`, `bench`, `flake` (binomial + Wald SPRT), `runner` & `verify-report` math | Imported (`0` prompt tokens) | `1,172 / 1,350` | `50,621` | `0` *(exec)* | — |
| `scripts/lib/slices.mjs` | `34`-section H2 reference indexer & budget-capped `context_slices[]` selector (`<= 2` slices/task) | Imported (`0` prompt tokens) | `424 / 500` | `19,879` | `0` *(exec)* | — |
| `scripts/lib/causal-planner.mjs` | One-shot 4-way `plan` / `diagnose` synthesizer & `simulateDagDelta` counterfactual ROI ranker | Imported (`0` prompt tokens) | `2,196 / 2,450` | `85,503` | `0` *(exec)* | — |
| `scripts/lib/orchestrator.mjs` | Single-agent complexity gate (`<= 2` files or `< 1.5×`) & Bernstein-disjoint `owns_files[]` wave compiler | Imported (`0` prompt tokens) | `970 / 1,100` | `34,200` | `0` *(exec)* | — |
| `scripts/lib/verifier.mjs` | Deterministic `snapshot` serializer & `<100ms` 7-guard post-edit diff `verify` engine | Imported (`0` prompt tokens) | `2,185 / 2,450` | `83,573` | `0` *(exec)* | — |
| `scripts/lib/stats.mjs` | Shared R-7 quantiles, IQR, MAD, exact DP Mann-Whitney U, `sanitizeIdentifier`, `escapeMd` & CLI helpers | Imported (`0` prompt tokens) | `257 / 300` | `11,323` | `0` *(exec)* | — |
| `scripts/lib/baseline.mjs` | Shared bounded `assets/baseline.json` loader + offline parity fallback accessors | Imported (`0` prompt tokens) | `245 / 280` | `11,641` | `0` *(exec)* | — |

**Subtotals & Active-Context Compression:**

- **`SKILL.md`:** `85` lines / `7,010` B (`1,753` prose `B/4` / `2,504` conservative `B/2.8` tokens vs. `3,300` cap) — **`-43.2%`** vs. `v1.0.0` (`12,331` B).
- **All `9` Markdown files** (`SKILL.md` + `8` `references/*.md`): **`643` lines / `40,808` B** (`10,202` `B/4` / `14,575` `B/2.8`).
- **H2 slice loading + compact ACI payload:** Because `ci-craft.mjs plan --format compact` emits a `7,520` B (`1,880` `B/4` tok, **`-64.12%`** vs. `v1.2.0`'s 6-spawn `20,957` B output) lossless decision payload and cites **`<= 2` H2 `context_slices[]`** (`--token-budget 600`), typical active-task context stays around **`4,200–4,800` prose tokens** total (`SKILL.md` + compact plan + `<= 2` H2 slices) while `22` `.mjs` modules (`0` prompt tokens) execute out-of-context.

---

## Direct CLI Usage

The unified [`skills/ci-craft/scripts/ci-craft.mjs`](../skills/ci-craft/scripts/ci-craft.mjs) entrypoint (`bin: ci-craft`) and its `4` 100%-backward-compatible wrappers (`audit-ci.mjs`, `profile-ci.mjs`, `analyze-tests.mjs`, `calc-breakeven.mjs`) require only **Node.js `>= 22.0.0`**, support `--format json|compact|md|sarif`, `--help` (`-h`), and `--version` (`-v`), emit `"schema_version": 1` (or `2` on v2 plan/wave/verify payloads), and never mutate tracked workspace files.

**Exit codes (all entrypoints & `action.yml`):**
- **`0`** — Pass / OK (no blocking findings or failed verification guards).
- **`1`** — Invalid CLI flags, missing/malformed input, report-claim mismatch (`verify-report`), or offline/unauthenticated live API error (structured error output, zero uncaught stack traces).
- **`2`** — Blocking critical/high findings (`--fail-on-error`) or failed post-edit `verify` guard.

### Quick Examples

```bash
# 1. One-shot causal ROI plan (<170ms cold P50; C×T×P×O + AST/taint + simulateDagDelta + <=2 H2 slices)
node skills/ci-craft/scripts/ci-craft.mjs plan --root . --format compact
node skills/ci-craft/scripts/ci-craft.mjs plan --root . --trace trace.json --tests "reports/*.xml" --required-checks "Validate & Test,CI Gate" --format md

# 2. Single-agent complexity gate & Bernstein-disjoint parallel wave compilation
node skills/ci-craft/scripts/ci-craft.mjs orchestrate --root . --max-workers 4 --format compact

# 3. Baseline snapshot (for non-git workspaces) & <100ms 7-guard post-edit diff verification
node skills/ci-craft/scripts/ci-craft.mjs snapshot --root . --out /tmp/before.snapshot.json
node skills/ci-craft/scripts/ci-craft.mjs verify --before HEAD --after . --format md

# 4. YAML 1.2 Line-AST + cross-job taint audit (plus optional native actionlint / zizmor / poutine & SARIF)
node skills/ci-craft/scripts/ci-craft.mjs audit --root . --fail-on-error --sarif-file ci-craft.sarif --format md
node skills/ci-craft/scripts/ci-craft.mjs audit --root . --mode audit --use-native --online --format sarif

# 5. Live or replayed CI telemetry, 6-format test timing analysis, and breakeven / SPRT / MW-U math
node skills/ci-craft/scripts/ci-craft.mjs profile --platform gha --repo owner/repo --limit 20 --required-checks "CI Gate" --format md
node skills/ci-craft/scripts/ci-craft.mjs tests --input junit.xml --parser auto --group-by file --shards 3 --format md
node skills/ci-craft/scripts/ci-craft.mjs calc cache --size-mb 180 --cold-sec 30 --miss-rate 0.25 --dl-mb-per-sec 70
node skills/ci-craft/scripts/ci-craft.mjs calc split --overhead-sec 45 --tasks 25,35,40 --billing-model whole-minute-ceil --rate-usd 0.006
node skills/ci-craft/scripts/ci-craft.mjs calc flake --p0 0.02 --p1 0.002 --alpha 0.05 --beta 0.05 --k 1,4,8
node skills/ci-craft/scripts/ci-craft.mjs calc runner --current-sec 420 --current-preset ubuntu-2c --target-sec 210 --target-preset ubuntu-4c
node skills/ci-craft/scripts/ci-craft.mjs calc bench --before 410,402,418,409,415,406,412 --after 180,176,184,179,182,175,181 --provenance Measured-CI-Live
node skills/ci-craft/scripts/ci-craft.mjs calc verify-report --report report.md --claims claims.json
```

### Complete Flag Reference

| Command / Wrapper | Flags & Defaults |
| :--- | :--- |
| **`ci-craft.mjs plan`** | `[--root <dir>]` *(default `.`)* `[--trace <file\|-> \| --repo <owner/repo>]` `[--tests <glob\|path>...]` `[--required-checks <csv>]` `[--runs-per-month 200]` `[--rates <file.json>]` `[--max-shards 8]` `[--token-budget 600]` `[--use-native]` `[--online]` `[--fail-on-error]` `[--format json\|compact\|md\|sarif]` `[-h, --help]` |
| **`ci-craft.mjs diagnose`** | `[--root <dir>]` `[--trace <file\|-> \| --repo <owner/repo>]` `[--tests <glob\|path>...]` `[--required-checks <csv>]` `[--rates <file.json>]` `[--use-native]` `[--online]` `[--fail-on-error]` `[--format json\|compact\|md\|sarif]` `[-h, --help]` |
| **`ci-craft.mjs orchestrate`** | `[--root <dir>]` `[--plan <plan.json>]` `[--max-workers 4]` `[--token-budget 600]` `[--min-speedup 1.5]` `[--coalesce readiness\|coarse\|none]` `[--trace <file>]` `[--tests <glob\|path>...]` `[--required-checks <csv>]` `[--format json\|compact\|md]` `[-h, --help]` |
| **`ci-craft.mjs snapshot`** | `[--root <dir>]` `[--git-ref <HEAD\|sha>]` `[--out <before.snapshot.json>]` `[--format json\|compact\|md]` `[-h, --help]` |
| **`ci-craft.mjs verify`** | `[--before <HEAD\|git-ref\|snapshot.json\|dir>]` `[--after <dir>]` `[--packet <packet.json>]` `[--owns-files <csv>]` `[--read-only-deps <csv>]` `[--required-checks <csv>]` `[--claims <claims.json>]` `[--report <report.md>]` `[--allow-check-rename]` `[--allow-deploy-change]` `[--allow-new-shas]` `[--online]` `[--format json\|compact\|md]` `[-h, --help]` |
| **`ci-craft.mjs audit`** *(alias: `audit-ci.mjs`)* | `[--root <dir>]` `[--mode inventory\|audit\|all]` *(default `all`)* `[--use-native]` `[--online]` `[--required-checks <csv>]` `[--sarif-file <path>]` `[--fail-on-error]` `[--format json\|compact\|md\|sarif]` *(SARIF `2.1.0`)* `[-h, --help]` |
| **`ci-craft.mjs profile`** *(alias: `profile-ci.mjs`)* | `[--platform auto\|gha\|gitlab\|normalized]` `[--input <path\|->]` `[--repo <owner/repo\|group/project>]` `[--workflow <file>]` `[--limit 20]` `[--max-requests 60]` `[--cache-limit-gb 10]` `[--rates <file.json>]` `[--required-checks <csv>]` `[--provenance <label>]` `[--format json\|md]` `[-h, --help]` |
| **`ci-craft.mjs tests`** *(alias: `analyze-tests.mjs`)* | `--input <path\|glob\|->` *(repeatable or CSV)* `[--parser auto\|junit\|ctrf\|playwright\|go-json\|vitest-json\|trx]` `[--group-by file\|suite\|test]` `[--top 15]` `[--shards <n>]` `[--provenance <label>]` `[--format json\|md]` `[-h, --help]` |
| **`ci-craft.mjs calc`** *(alias: `calc-breakeven.mjs`)* | Subcommands: **`cache`** (`--size-mb`, `--cold-sec`, `[--miss-rate 0.25]`, `[--dl-mb-per-sec 70]`, `[--ul-mb-per-sec 70]`, `[--extract-sec 0]`, `[--compress-sec 0]`, `[--relink-sec 0]`, `[--api-sec 2]`) · **`split`** (`--overhead-sec`, `--tasks <csv> \| --parallel-sec <n> --shards <n>`, `[--var-overhead-sec 0]`, `[--merge-sec 0]`, `[--merged-cores <n>]`, `[--merged-exec-sec <n>]`, `[--merged-rate-usd <n>]`, `[--billing-model whole-minute-ceil\|per-second\|flat-concurrency]`, `[--rate-usd 0.006]`) · **`bench`** (`--before <csv> --after <csv> \| --input <file\|->`, `[--provenance <label>]`) · **`flake`** (`--p0 <rate>`, `[--p1 0]`, `[--alpha 0.05]`, `[--beta 0.05]`, `[--max-n 1000]`, `[--k 1,4,8]`, `[--pass-rate <p>]`) · **`runner`** (`--current-sec`, `--current-rate \| --current-preset`, `--target-sec`, `--target-rate \| --target-preset`, `[--runs-per-month 200]`, `[--billing-model ...]`, `[--target-min-hours 0]`) · **`verify-report`** (`--report <file.md>`, `--claims <file.json>`) |
| **Composite Action ([`action.yml`](../action.yml))** | Inputs: `command` (`audit\|plan\|verify\|orchestrate`, default `audit`), `root` (`.`), `format` (`md`), `fail-on-error` (`true`), `before` (`HEAD`), `sarif-file`, `required-checks`, `args` · Outputs: `exit-code`, `findings-count`, `verdict` (`PASS\|FAIL\|ERROR`), `report-path` |

*Key `profile` telemetry semantics:* emits `repo_visibility` (`public | private | internal | unknown`), `rate_basis` (`actual-billed | private-list-equivalent | custom | mixed | default-estimate`), `unfetched_runs`, optional `blocking_spine` (when `--required-checks` is passed), optional `merge_queue` (`merge_group` runs), `primary_bottleneck` (`none | queue | retry | cache | exec | balanced`), effective final run graph for partial re-runs (`Re-run failed jobs`), `waste_pct_of_billed` alongside `waste_pct_of_exec`, `volatile_key_churn_count` / `volatile_churn_prefixes`, and `untrusted_fields`. `lib/stats.mjs` runs exact DP Mann-Whitney U for untied samples (`n <= 20`, `exact-dp`) and tied small samples (`exact-dp-tied`), falling back to `normal-tie-corrected` for larger tied datasets.

---

## Verification, Optimization & Measurement Framework

### 3-Tier Static Verification Ladder

Missing local binaries never cause silent skipping or unsafe pipe-to-shell downloads. `ci-craft` probes `PATH`, runs the highest available tier, and **explicitly reports the tier executed**:

1. **Tier A — Native Binaries:** `actionlint`, `zizmor .` *(online by default; `--offline` skips 4 online audits such as `impostor-commit`)*, `poutine` (`v1.1.6`), `ghalint`, `pinact run --check --verify-comment` *(offline: `pinact run --fix=false --no-api`)*, and for GitLab `glab ci lint --dry-run --include-jobs`. Passing `--use-native` to `ci-craft.mjs audit` / `plan` invokes installed `actionlint`, `zizmor` *(add `--online` to enable online `zizmor` audits)*, and `poutine` directly (`"confidence": "native+ast"`).
2. **Tier B — Pinned Read-Only Container / Direct Checksummed Binary:** Explicit versioned container tags mounted read-only (`-v "${PWD}:/repo:ro"`, e.g. `rhysd/actionlint:1.7.12`, `ghcr.io/zizmorcore/zizmor:1.33.1 --offline`) or official package managers (`brew`, `winget`, `cargo`, `mise`, `aqua`).
3. **Tier C — Bundled Offline YAML 1.2 Line-AST & Taint Engine:** `ci-craft.mjs audit --root . --fail-on-error` — zero-dependency YAML 1.2 AST, joined workflow/composite DAG, and cross-job taint verification, paired with an automated CI lint job recommendation for ShellCheck and online commit verification.

### 4-Tier Metrics, DORA 5 Boundary & 6 Provenance Labels

| Tier | Focus | Single-Session Measurable? | Representative Metrics |
| :---: | :--- | :---: | :--- |
| **T1** | CI Execution Performance | Yes (`O2`/`O3`) | Workflow `p50`/`p95`, DAG critical path & `blocking_spine` (`merge_blocking_wall_sec`), queue wait, setup ratio, cache bytes / volatile churn, rounding waste (`of exec` & `of billed`), cost per *successful* run |
| **T2** | Feedback Efficiency | Yes (`O2`/`O3`) | Time-to-first-failure (TTFF), PR feedback latency, merge-queue (`merge_group`) health, skipped/canceled ratio, selection precision/recall, APFD |
| **T3** | Testing Reliability | Yes (`O0`–`O3`) | Run-level & test-level flake rate (`?filter=all` & `tests`), retry-masked tax, hermeticity indicators, quarantine count & median age |
| **T4** | Broader Delivery Quality | **No *(longitudinal only)*** | **DORA 5-metric model** (2024–2026: *Throughput* = DF, CLT, FDRT; *Instability* = CFR, **Deployment Rework Rate**), SPACE, DevEx |

Every reported number **must** carry one of **six standardized provenance labels** — single-PR CI edits are **never** attributed to DORA/SPACE/DevEx outcomes:

`Measured-Local` · `Measured-CI-Live` · `Replayed-Trace-Fixture` · `Static-Lint` · `Projected-Model` · `Longitudinal-External`

### Repository-Level Behavioral Evaluations (`evals/`)

*(Excluded from user skill installs — `0` runtime tokens. See [`evals/README.md`](../evals/README.md).)* Alongside unit, AST/taint, torture, and trace-replay suites in `tests/`, the repository maintains agent evaluation specs, materialized synthetic fixtures, and an offline deterministic grader under `evals/`:

- **`evals/triggers.json`:** **`48`** routing prompts (`20` positive, `12` borderline, `16` negative) split **`24/24`** (`50/50` train / held-out test, `3` trials per prompt; held-out targets `recall >= 0.90`, `FP <= 0.10`).
- **`evals/evals.json` + `evals/fixtures/`:** **`12`** materialized paired `with_skill` vs. `without_skill` tasks (**`41`** fixture files across `task-01/`..`task-12/`) covering `bootstrap-ts-cli`, `stale-knowledge-trap`, `rounding-split-trap`, `flaky-triage-no-sleep`, `fork-rce-hardening`, `monorepo-c3-asymmetric`, `gitlab-per-second`, `offline-honesty-gate`, `ai-agent-prompt-injection`, `cooldown-unit-and-native-tools`, `cross-job-taint-and-dag-gate`, and `slack-trap-and-workgraph-verify`.
- **Fair scoring & reliability:** **`59`** `outcome_checks` strings score domain engineering outcomes identically on both arms with no internal `ci-craft` jargon; **`13`** `protocol_checks` strings score tool calls, taxonomy codes, and provenance tags on `with_skill` only, backed by **`74` deterministic checks** (`67` `lane: "outcome"` + `7` `lane: "protocol"`, supporting `scope: "code"` for non-diff fenced blocks and `response_language: "en"` stopword warnings). Tracks both **`pass@k`** and **`pass^k`** (`k = 5`), plus `token_overhead_ratio <= 1.25` unless lift `>= +15 pp`.
- **Offline grader (`evals/graders/run-graders.mjs`):** Zero-dependency Node `>= 22` grader supporting `--self-test` (**`12/12`** golden-pass and golden-fail detection at `$0` API cost).
- **Quarterly retirement rule (`5/5 × 2`):** Delete redundant capability-uplift prose from `skills/ci-craft/` only when `without_skill` scores **`100%` (`5/5`) across `2` consecutive sweeps**.

---

## Supported Platforms & Ecosystems

### CI/CD Platforms

- **GitHub Actions *(Primary + Root `action.yml`)*:** Full baseline (`actions/checkout@v7`, `setup-node@v7`, `cache@v6`, `upload-artifact@v7`, `download-artifact@v8`, `setup-python@v7`, `setup-go@v7`, `setup-java@v6`, `setup-dotnet@v6`), cross-step & cross-job taint analysis, reusable `workflow_call` & local composite actions, `cache-mode`, `merge_group`, fixed 3-dot merge-base `git diff`, `ubuntu-26.04*` / `xcode-27*` GA runners, `ubuntu-slim` aggregator gates (no Docker daemon / `services:`), whole-minute `ceil(s/60)` billing, live `gh` profiling, and inline `gh api --jq` fallback when Node.js is absent.
- **GitLab CI/CD *(Secondary)*:** Late-2026 primitives (`!reference` tags, `needs:` + `$[[ matrix.* ]]`, `workflow:rules` MR dedup, `interruptible` + `auto_cancel`, `rules:changes:compare_to`, `cache:key:files`, exact-match `fallback_keys` caveat, `policy: pull`, `artifacts:expire_in`, Fastzip/`zipzstd`, Merge Trains, `glab ci lint`), live optional `glab` profiling (plus `--input -` piping), and **per-second fractional billing** (`(s / 60) × cost_factor`, zero rounding tax). Loaded conditionally — GitHub Actions repos pay **0 tokens** for GitLab docs.
- **8-Primitive Cross-CI Extension Contract:** Maps DAG dependencies, redundant-run cancellation, path filtering, parallel sharding, dependency caching, artifacts/reports, merge queues, and billing granularity across **Buildkite**, **CircleCI**, **Azure Pipelines**, and **Jenkins**, paired with a normalized `schema_version: 1` trace JSON interchange format.

### Language & Runtime Tiers

| Tier | Ecosystems | Reference Depth |
| :---: | :--- | :--- |
| **Tier 1 (Deep)** | JavaScript / TypeScript (`node:test`, Vitest, Jest, Playwright, pnpm/npm), Python (`pytest`, `uv`), Rust (`cargo-nextest`), Go (`testing/synctest`), Docker / OCI Buildx & Polyglot (`mise`), remote build caches, PostgreSQL 17–19 `tmpfs` services | Verified flags, caching pitfalls, and service tuning (`references/stack-tier1.md`) |
| **Tier 2 (Compact)** | JVM / Gradle (`gradle/actions@v6` basic MIT; `gradle/build-cache-node` EOL `2026-12-31`), `.NET 10/11` (native Microsoft.Testing.Platform; flags `.NET 8/9` EOL), Ruby `3.3–4.0` / Rails (RSpec, Minitest, Bootsnap/YJIT trade-offs; flags Ruby `3.2` EOL) | Verified patterns and EOL guards (`references/stack-tier2.md`) |
| **Mobile (Conditional)** | iOS / macOS (Xcode 26–27 build cache, Tuist), Android (x86_64 `/dev/kvm` vs ARM64 runner guard), Windows Defender exclusions | On-demand cost & caching patterns (`references/mobile-ci.md`) |
| **Tier 3 (Universal)** | Other languages & build systems (Elixir, PHP, C/C++, Swift, Bazel/Pants, etc.) | Stack-agnostic testing shapes, DAG counterfactual math, breakeven calculators, and workflow hardening |

---

## Security & Licensing

### Security Guarantees

All scripts in `skills/ci-craft/scripts/` never mutate tracked workspace files, invoke subprocesses solely via single-quoted static literal `execFileSync` / `spawnSync` (`shell: false`), never access `process.env` or log tokens, reject XML DTD/XXE declarations in JUnit and `.NET TRX` reports, and sanitize untrusted fork-PR CI metadata and test-report identifiers via `sanitizeIdentifier()`. See [SECURITY.md](../SECURITY.md) for details and private vulnerability reporting via GitHub Security Advisories.

### License (`Apache-2.0`) & External Tools

Licensed under [Apache-2.0](../LICENSE) — applies to this repository only, not workflows or tests you create inside your own repositories. Check upstream licenses before adopting third-party actions or CLIs referenced by name — notable cases include `gradle/actions@v6` (MIT core, proprietary default cache add-on; use `cache-provider: basic` for the MIT option), `Swatinem/rust-cache` (`LGPL-3.0`), `oxsecurity/megalinter` (`AGPL-3.0`), `openai/tart` (`FSL-1.1-ALv2`), and `pytest-rerunfailures` (`MPL-2.0`).

---

## Limitations & Roadmap

### Shipped in `v2.0.0`

- **Unified `ci-craft.mjs` CLI (`32`-file zero-dep tree) & root `action.yml` composite GitHub Action:** Added `plan`, `diagnose`, `orchestrate`, `snapshot`, and `verify` (`--format json|compact|md|sarif`) while keeping `audit-ci.mjs`, `profile-ci.mjs`, `analyze-tests.mjs`, and `calc-breakeven.mjs` 100% backward-compatible.
- **YAML 1.2 Line-AST & cross-job taint engine:** Replaced the v1 indentation-only scanner with `yaml-lite.mjs`, `expr-gha.mjs`, `workflow-graph.mjs`, and `taint.mjs`, lifting adversarial torture recall from `12/36` (`33.33%`) to **`36/36` (`100.00%`)** (`0/6` benign FP, `0` AST divergences vs. `yaml@2` across `96` files) while speeding up cold 20-workflow monorepo audits by **`6.53×`** (`753.97ms → 115.45ms` P50).
- **Counterfactual `simulateDagDelta` & H2 slice progressive disclosure:** One-shot `plan --format compact` cuts initial CLI spawns from `6` to `1` (`3.28×` faster at `169.43ms` P50, `-64.12%` tokens with `6/6` decision fields lossless) and cites `<= 2` H2 `context_slices[]` across `34` indexed H2 sections.
- **Parallel wave compiler & `<100ms` 7-guard diff `verify`:** Single-agent complexity gate + Bernstein-disjoint `owns_files[]` waves (`0.00%` file collisions) paired with `66.05ms` P50 7-guard diff verification (`8/8` bad-diff catches, `0/3` valid-diff false rejects).
- **Expanded `evals/` (`48` triggers, `12` tasks, `74` deterministic checks) & 16-vector fuzz suite (`FZ01..FZ16`).**

### Known Limitations (`v2.0.0`)

- **Online commit checks & embedded shell ASTs:** While `ci-craft.mjs audit` (`audit-ci.mjs`) now uses a real YAML 1.2 Line-AST and cross-step/cross-job taint engine offline, it cannot verify remote commit/tag existence on GitHub (`impostor-commit`) without network queries or perform full bash/PowerShell syntax linting (`ShellCheck`). Pair offline audits with `actionlint`, `zizmor` (with `--online` for untrusted refs), and `poutine` via `--use-native` or in CI.
- **Remote reusable workflows (`owner/repo/.github/workflows/...`):** Cross-workflow taint and DAG joining inspect local repository workflows and `./` composite actions; external cross-repository reusable workflows are checked for SHA pinning and untrusted input passing at the caller boundary without fetching remote YAML offline.
- **Cache hit/miss inference:** GitHub's REST job metadata API does not expose deterministic `cache-hit` booleans without downloading full step logs; cache-hit separation from live metadata is explicitly labeled *heuristic*.
- **Node-less minimal containers:** Environments without Node.js `>= 22.0.0` use the inline `gh api --jq` fallback (single-run view without multi-run DAG interval unions or counterfactual simulation).
- **Snapshot freshness:** Platform versions, pricing, and EOL tables in `assets/baseline.json` and `references/platform-baseline.md` are verified as of **`2026-12-07`** and follow a 90-day refresh cadence (see [CONTRIBUTING.md](../CONTRIBUTING.md)).

### Potential Future Ideas *(Not Yet Shipped)*

- First-class live trace adapters for Buildkite and CircleCI feeding the existing `schema_version: 1` normalized trace schema.
- Scheduled automated 90-day `assets/baseline.json` freshness check workflow.

---

## Research Archive & Contributing

- **Research Archive:** Pre-implementation research synthesis, primary-source verification audit, Architecture Decision Record, repository lineage, and audit errata are archived in [`docs/research/README.md`](./research/README.md).
- **Contributing:** Keep `skills/ci-craft/` zero-dependency and verify changes with `npm run check`, `node tests/validate-skill.mjs`, `node tests/benchmark-fixtures.mjs`, and `npm run bench:v2`. See [CONTRIBUTING.md](../CONTRIBUTING.md) for authoring and licensing guidelines.
