<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.svg" />
  <img src="./docs/assets/banner-light.svg" alt="ci-craft — Full-lifecycle CI/CD and testing engineering skill for AI coding agents" width="100%" />
</picture>

<br />

<p><strong>Cross-agent skill for full-lifecycle CI/CD and testing engineering:</strong><br />bootstrap test suites, stabilize flaky runs, retrofit monorepos, measure bottlenecks, harden workflows, and speed up pipelines.</p>

<p>
  <a href="https://github.com/bilalabic/ci-craft/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/bilalabic/ci-craft/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;labelColor=1f2328" alt="CI" /></a>
  <a href="https://github.com/bilalabic/ci-craft/releases/latest"><img src="https://img.shields.io/github/v/release/bilalabic/ci-craft?style=flat-square&amp;label=Release&amp;labelColor=1f2328&amp;color=30363d" alt="Latest GitHub Release" /></a>
  <a href="https://agentskills.io/specification"><img src="https://img.shields.io/badge/Agent_Skills-agentskills.io-30363d?style=flat-square&amp;labelColor=1f2328" alt="Agent Skills Spec" /></a>
  <a href="./skills/ci-craft/scripts/"><img src="https://img.shields.io/badge/zero--dep-Node.js_%3E%3D22-30363d?style=flat-square&amp;labelColor=1f2328" alt="Zero-Dep Node.js >= 22" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-30363d?style=flat-square&amp;labelColor=1f2328" alt="License Apache-2.0" /></a>
</p>

<p>
  <a href="#install">Install</a> &middot;
  <a href="#usage">Usage</a> &middot;
  <a href="#how-it-works">How It Works</a> &middot;
  <a href="#verified-results">Benchmarks</a> &middot;
  <a href="#documentation">Docs</a>
</p>

</div>

---

## Why `ci-craft`

Most CI/CD guides assume you already have a passing test suite, GitHub Actions workflows, and weeks of clean run history. Real repos start all over the map: empty greenfield directories, untested legacy codebases, asymmetric monorepos, flaky suites hidden behind retries, or offline clones without API access.

- **Covers the full lifecycle:** Classifies each repo across four axes (`C×T×P×O`) so empty repos, legacy monoliths, polyglot monorepos, flaky suites, and mature pipelines each get the right path, capped at `<= 2` active modes per PR.
- **Practical testing guidance:** Uses line coverage to spot untested seams rather than chase targets, matches test shapes to the architecture (Pyramid, Trophy, Honeycomb, Characterization Funnel), and sizes flake verification runs with binomial and SPRT repeat math instead of adding `sleep()`.
- **Deterministic measurement scripts:** Offloads critical-path DAG interval unions, blocking-spine filtering (`--required-checks`), `?filter=all` partial re-run accounting, test-report timing analysis (`JUnit`, `CTRF`, `Playwright`, `go test -json`, `Vitest JSON`, `.NET TRX`), billing rounding waste, cache/split/runner breakeven math, and exact Mann-Whitney U comparisons to local scripts.
- **Self-contained skill tree:** Everything under [`skills/ci-craft/`](./skills/ci-craft/) is zero-dependency Markdown, JSON (`assets/baseline.json`), and Node.js ESM (`.mjs`, Node `>= 22.0.0`), with an offline core that works in any [Agent Skills](https://agentskills.io/specification) harness.

## Install

Install with the **Vercel Skills CLI** (`Node.js >= 22.20`; use `npx.cmd` on Windows PowerShell 5.1):

```bash
npx skills add bilalabic/ci-craft
```

Or with the **GitHub CLI** (`gh >= 2.90.0`, zero Node.js required; resolves latest release tag first):

```bash
gh skill install bilalabic/ci-craft ci-craft
```

**Or just tell your AI agent:**

```text
Install the ci-craft skill from https://github.com/bilalabic/ci-craft (copying only skills/ci-craft/ without symlinks) following docs/installation.md on main.
```

Verify activation in a fresh session by asking: *"Audit this repo's CI and tests with ci-craft."*

<details>
<summary>More agents &amp; pinned release (Claude Code, Antigravity, Cursor, Codex, Copilot, Gemini CLI)</summary>

| Agent | Command |
| :--- | :--- |
| **Claude Code** | In-chat: `/plugin marketplace add bilalabic/ci-craft` then `/plugin install ci-craft@ci-craft` *(invoke via `/ci-craft:ci-craft`)* |
| **Antigravity** | `gh skill install bilalabic/ci-craft ci-craft --agent antigravity` *(or `npx skills add bilalabic/ci-craft`)* |
| **Cursor** | `npx skills add bilalabic/ci-craft` *(thin `.cursor-plugin/plugin.json` also included; or `--agent cursor` with `gh skill install`)* |
| **OpenAI Codex** | `npx skills add bilalabic/ci-craft` *(thin `.codex-plugin/plugin.json` also included; or `--agent codex` with `gh skill install`)* |
| **GitHub Copilot** | `gh skill install bilalabic/ci-craft ci-craft` |
| **Gemini CLI** | `gemini skills install https://github.com/bilalabic/ci-craft` *(pass `--scope workspace` for project scope; `--consent` in non-interactive shells)* |
| **OpenCode** | `npx skills add bilalabic/ci-craft` *(or `--agent opencode` with `gh skill install`)* |
| **Pinned release (`v1.2.0`)** | `npx skills add bilalabic/ci-craft@v1.2.0 --skill ci-craft` or `gh skill install bilalabic/ci-craft ci-craft@v1.2.0` |

See **[`docs/installation.md`](./docs/installation.md)** for per-agent paths, raw vs. `gh skill` verification, manual Bash & PowerShell clone, `--pin` / `--unpin` updates, removal, and troubleshooting.

</details>

## Usage

Just ask your AI coding agent naturally:

| Scenario | Example Prompt |
| :--- | :--- |
| **Bootstrap** *(no tests, no CI)* | *"Set up a fast, lean test harness and GitHub Actions CI workflow for this service without premature sharding or boilerplate coverage tests."* |
| **Stabilize Flakiness** | *"Our PR checks pass only after re-running failed jobs. Profile recent run attempts with retries included, pinpoint flaky tests, and propose root-cause fixes rather than blind timeouts."* |
| **Retrofit Monorepo** | *"Audit our monorepo packages and workflows, keep existing passing backend tests intact, add a missing frontend test baseline, and wire selective path filtering with a required aggregator check."* |
| **Accelerate & Cost-Tune** | *"Profile our last 20 GitHub Actions runs on the critical path, analyze our test timing reports, check rounding waste and cache churn, and prioritize top reversible speed and cost wins."* |

You can also invoke it explicitly via `/ci-craft` (**`/ci-craft:ci-craft`** for Claude Code `/plugin` installs, or `$ci-craft`), or run the bundled read-only CLI scripts directly — see **[`docs/architecture.md#direct-cli-usage`](./docs/architecture.md#direct-cli-usage)**. `ci-craft` stays out of inner-loop feature TDD, debugging a single code-change failure, UI coding, app-layer security reviews, and production Terraform/Kubernetes CD.

<details>
<summary>Sample fixture trace &amp; offline audit output (<code>profile-ci.mjs</code> + <code>audit-ci.mjs</code>)</summary>

Fixture trace replay (`node skills/ci-craft/scripts/profile-ci.mjs --input tests/fixtures/traces/r5-rounding-tax.json --format md` — three 61s jobs billed as 2 min each):

```markdown
## CI Profile Summary (`gha` · `Replayed-Trace-Fixture`)
- Runs: **1** (passing: **1**, low_sample: `true`) | Billing: `whole-minute-ceil`
- Critical path (passing): p50 **61s**, p95 **61s**, IQR **0s** | Queue p50: **0s** (0%)
- Exec: **183s** | Billed: **6 min** | Waste: **177s** (49.17% billed / 96.72% exec) | USD/success: **$0.036 (private-list eq.)**
- Retries: **0** (0%, wasted **0 min**) | Cache: **0%** (SHA keys: 0) | Bottleneck: **`exec`**
```

Sample offline workflow audit excerpt (`evals/fixtures/task-05` fixture, `audit-ci.mjs --root evals/fixtures/task-05 --mode all --format md`):

```markdown
- Findings: **10** (critical=3, high=1, medium=5, low=1)
  - [CRITICAL] `GHA-PULL-REQUEST-TARGET` `.github/workflows/pr.yml:15` — pull\_request\_target checks out untrusted PR head.
  - [HIGH] `GHA-LOW-TRUST-CACHE-WRITE` `.github/workflows/pr.yml:13` — Cache write enabled on low-trust trigger.
```

See real read-only public OSS repository profiles in **[`docs/examples/`](./docs/examples/README.md)**.

</details>

## How It Works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture-light.svg" />
  <img src="./docs/assets/architecture-light.svg" alt="ci-craft 4-phase orchestration loop (Inspect and Measure, Route, Plan and Price, Apply and Verify, Re-measure and Report) and progressive disclosure architecture" width="100%" />
</picture>

- **4 phases & `C×T×P×O` state matrix:** *Inspect & Measure → Plan & Price → Apply & Verify → Re-measure & Report* — fingerprinting codebase, tests, CI, and observability offline in `<30s` with **Govern & Harden** always active.
- **Progressive disclosure (`16` distributed files):** Loads only compact `SKILL.md` (`100` lines, `7,077` B — **`-42.6%`** vs. `v1.0.0`, **`-4.2%`** vs. `v1.1.0`) plus matching 1-hop references (`<= 2` refs/task default across `8` domain guides — GitHub Actions repos pay **`0`** tokens for GitLab docs), backed by single-source `assets/baseline.json`.
- **Deterministic zero-dep scripts (`0` prompt tokens):** `4` read-only `.mjs` CLI scripts (`audit-ci.mjs` with `--format sarif`, `--use-native`, and `--online`; `profile-ci.mjs` with `--required-checks` blocking spine & merge-queue telemetry; `analyze-tests.mjs` for JUnit/CTRF/Playwright/`go-json`/`vitest-json`/`trx`; `calc-breakeven.mjs` with `cache`, `split`, `bench`, `flake` SPRT, `runner`, and `verify-report`) + `2` shared libs in `lib/` (`stats.mjs`, `baseline.mjs`).

See [full architecture, token budgets, `evals/`, and CLI reference](./docs/architecture.md).

## Verified Results

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/benchmarks-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/benchmarks-light.svg" />
  <img src="./docs/assets/benchmarks-light.svg" alt="ci-craft isolated fixture benchmarks (N=11, Measured-Local) and summary ledger (Measured-CI-Live, Replayed-Trace-Fixture, Static-Lint)" width="100%" />
</picture>

*Fixture speedups (`v1.2.0`) are measured locally on isolated `os.tmpdir()` repos (`N = 11` interleaved A/B pairs, `W = 2` warmups; `p95` is unreliable at `N < 20`) — not 1:1 cloud-runner extrapolations. Full provenance tags are in the benchmark report linked below.*

- **Fixture 2 — Accelerate & Stabilize:** `p50` `1.2608s → 0.1926s` (**`6.55×`**, `-84.72%`, `p = 0.000003`); deterministic unawaited timer race fixed **`20/20` pre-fix fail → `20/20` pass** (`0` `sleep()` added); **`38` findings (`17` rules) → `0` crit/high** (`6` medium unpinned).
- **Fixture 3 — Monorepo Partial Retrofit:** Frontend selective `p50` `0.2643s → 0.0979s` (**`2.70×`**, `-62.96%`); docs-only skip `0.2611s → 0.0330s` (**`7.91×`**, `-87.36%`); **`7/7`** git `ACMRD` change-detection cases passed.
- **Live dogfooding CI runs (`N = 5`):** Completed `main` runs on `.github/workflows/ci.yml` span `39s–55s` (**`p50 = 52s`**, queue `p50 = 4s`, `$0.0176`/run average modeled private-list equivalent; `$0.020`/run on the 4-job Node `22`/`24` matrix runs; actual public-repo charge **`$0.00`**).
- **Compliance & behavioral gates:** Spec, link, SVG, and schema validator (`13/13` checks), **`124/124`** unit/replay/report tests (`13` suites), **`5/5`** fixtures (**`42/42`** checks), **`0`** self-audit findings, and repo-level `evals/` (`40` triggers in a `20/20` train/test split, `10` materialized tasks / `29` fixture files / `61` deterministic checks with `run-graders.mjs --self-test`).

See [full benchmark report, methodology, and live telemetry](./docs/benchmarks.md) and [live public OSS examples](./docs/examples/README.md).

## Supported Platforms, Stacks & Agents

| Category | Supported Scope |
| :--- | :--- |
| **CI/CD Platforms** | **GitHub Actions** *(v1 primary)* · **GitLab CI/CD** *(v1 secondary, live optional `glab`, per-second billing)* · 8-primitive cross-CI contract for **Buildkite**, **CircleCI**, **Azure Pipelines**, **Jenkins** |
| **Language Tiers** | **Tier 1:** JS/TS, Python, Rust, Go, Docker/OCI, PG 17–19 · **Tier 2:** JVM/Gradle, `.NET 10/11`, Ruby `3.3–4.0` · **Mobile:** iOS/Xcode 26–27, Android x86_64 KVM · **Tier 3:** Universal |
| **AI Agents** | Antigravity, Claude Code, OpenAI Codex, Cursor, GitHub Copilot, Gemini CLI, OpenCode, and any [Agent Skills](https://agentskills.io/specification) harness |

## Documentation

| Document | Contents |
| :--- | :--- |
| [`docs/installation.md`](./docs/installation.md) | Per-agent paths, tag vs. `main` resolution, manual clone, updating (`--unpin`), removal & troubleshooting |
| [`docs/architecture.md`](./docs/architecture.md) | 4 phases, `C×T×P×O` matrix, token budgets, `4` CLIs + `2` libs, `evals/`, 3-tier gate & metrics |
| [`docs/benchmarks.md`](./docs/benchmarks.md) | `N = 11` fixture snapshot, `N = 5` live dogfooding CI runs, `profile-ci.mjs` telemetry & repro |
| [`docs/examples/README.md`](./docs/examples/README.md) | Real read-only `Measured-CI-Live` snapshots of public MIT repositories (`rhysd/actionlint`, `zizmorcore/zizmor`) |
| [`docs/research/README.md`](./docs/research/README.md) | Pre-implementation research archive, repository lineage & audit errata *(excluded from installs)* |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Contribution guidelines, `npm run check`, `13`-check validator, `assets/baseline.json` refresh & `evals/` retirement |
| [`SECURITY.md`](./SECURITY.md) | Read-only guarantees, static literal subprocess execution, parser bounds, sanitization & private reporting |
| [`CHANGELOG.md`](./CHANGELOG.md) | Release history (`v1.2.0`, `v1.1.0`, `v1.0.0`) |

## License

[Apache-2.0](./LICENSE) — applies to this repository only, not workflows or tests you create with it.
