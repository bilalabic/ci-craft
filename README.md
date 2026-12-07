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
  <a href="./CHANGELOG.md"><img src="https://img.shields.io/github/v/release/bilalabic/ci-craft?style=flat-square&amp;label=Release&amp;labelColor=1f2328&amp;color=30363d" alt="Latest GitHub Release" /></a>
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
- **Practical testing guidance:** Uses line coverage to spot untested seams rather than chase targets, matches test shapes to the architecture (Pyramid, Trophy, Honeycomb, Characterization Funnel), and sizes flake verification runs with binomial repeat counts instead of adding `sleep()`.
- **Deterministic measurement scripts:** Offloads critical-path DAG interval unions, `?filter=all` partial re-run accounting, JUnit/CTRF/Playwright timing analysis (`analyze-tests.mjs`), billing rounding waste, cache/split breakeven math, and exact Mann-Whitney U comparisons to local scripts.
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
| **Cursor** | `npx skills add bilalabic/ci-craft` *(or `--agent cursor` with `gh skill install`)* |
| **OpenAI Codex** | `npx skills add bilalabic/ci-craft` *(or `--agent codex` with `gh skill install`)* |
| **GitHub Copilot** | `gh skill install bilalabic/ci-craft ci-craft` |
| **Gemini CLI** | `gemini skills install https://github.com/bilalabic/ci-craft` *(pass `--scope workspace` for project scope)* |
| **OpenCode** | `npx skills add bilalabic/ci-craft` *(or `--agent opencode` with `gh skill install`)* |
| **Pinned release (`v1.1.0`)** | `npx skills add bilalabic/ci-craft@v1.1.0 --skill ci-craft` or `gh skill install bilalabic/ci-craft ci-craft@v1.1.0` |

See **[`docs/installation.md`](./docs/installation.md)** for per-agent paths, raw vs. `gh skill` verification, manual Bash & PowerShell clone, `--unpin` updates, removal, and troubleshooting.

</details>

## Usage

Just ask your AI coding agent naturally:

| Scenario | Example Prompt |
| :--- | :--- |
| **Bootstrap** *(no tests, no CI)* | *"Set up a fast, lean test harness and GitHub Actions CI workflow for this service without premature sharding or boilerplate coverage tests."* |
| **Stabilize Flakiness** | *"Our PR checks pass only after re-running failed jobs. Profile recent run attempts with retries included, pinpoint flaky tests, and propose root-cause fixes rather than blind timeouts."* |
| **Retrofit Monorepo** | *"Audit our monorepo packages and workflows, keep existing passing backend tests intact, add a missing frontend test baseline, and wire selective path filtering with a required aggregator check."* |
| **Accelerate & Cost-Tune** | *"Profile our last 20 GitHub Actions runs on the critical path, analyze our JUnit/Playwright timing reports, check rounding waste and cache churn, and prioritize top reversible speed and cost wins."* |

You can also invoke it explicitly via `/ci-craft` (**`/ci-craft:ci-craft`** for Claude Code `/plugin` installs, or `$ci-craft`), or run the bundled read-only CLI scripts directly — see **[`docs/architecture.md#direct-cli-usage`](./docs/architecture.md#direct-cli-usage)**. `ci-craft` stays out of inner-loop feature TDD, debugging a single code-change failure, UI coding, app-layer security reviews, and production Terraform/Kubernetes CD.

<details>
<summary>Sample offline audit output (<code>audit-ci.mjs --root . --mode all --format md</code>)</summary>

```markdown
## CI Audit Report (`heuristic-fallback`, `Static-Lint`)
- Axes: **C1 · T2 · P3 · O1** | Flags: none | Primary: `accelerate-and-cost-tune`, Secondary: `none`
- Findings: **0** (critical=0, high=0, medium=0, low=0)
```

</details>

## How It Works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture-light.svg" />
  <img src="./docs/assets/architecture-light.svg" alt="ci-craft 4-phase orchestration loop (Detect, Route, Baseline and Plan, Apply and Verify, Re-measure and Report) and progressive disclosure architecture" width="100%" />
</picture>

- **4 phases & `C×T×P×O` state matrix:** *Inspect & Measure → Plan & Price → Apply & Verify → Re-measure & Report* — fingerprinting codebase, tests, CI, and observability offline in `<30s` with **Govern & Harden** always active.
- **Progressive disclosure (`16` distributed files):** Loads only compact `SKILL.md` (`148` lines, `7,389` B — **`-40.1%`** vs. `v1.0.0`) plus matching 1-hop references (`8` domain guides, including conditional `mobile-ci.md` — GitHub Actions repos pay **`0`** tokens for GitLab docs), backed by single-source `assets/baseline.json`.
- **Deterministic zero-dep scripts (`0` prompt tokens):** `4` read-only `.mjs` CLI scripts (`audit-ci.mjs`, `profile-ci.mjs`, `analyze-tests.mjs` for JUnit/CTRF/Playwright, `calc-breakeven.mjs`) + `2` shared libs in `lib/` (`stats.mjs`, `baseline.mjs`). Optional `--use-native` delegates to local `actionlint` / `zizmor`.

See [full architecture, token budgets, `evals/`, and CLI reference](./docs/architecture.md).

## Verified Results

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/benchmarks-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/benchmarks-light.svg" />
  <img src="./docs/assets/benchmarks-light.svg" alt="ci-craft fixture benchmarks (N=11, Measured-Local) and summary ledger (Measured-CI-Live, Replayed-Trace-Fixture, Static-Lint)" width="100%" />
</picture>

*Fixture speedups (`v1.1.0`) are measured locally on isolated `os.tmpdir()` repos (`N = 11` interleaved A/B pairs, `W = 2` warmups; `p95` is unreliable at `N < 20`) — not 1:1 cloud-runner extrapolations. Full provenance tags are in the benchmark report linked below.*

- **Fixture 2 — Accelerate & Stabilize:** `p50` `1.3439s → 0.2188s` (**`6.14×`**, `-83.72%`, `p = 0.000003`); deterministic unawaited timer race fixed **`20/20` pre-fix fail → `20/20` pass** (`0` `sleep()` added); **`35` findings (`16` rules) → `0` crit/high** (`6` medium unpinned).
- **Fixture 3 — Monorepo Partial Retrofit:** Frontend selective `p50` `0.3229s → 0.1193s` (**`2.71×`**, `-63.05%`); docs-only skip `0.2761s → 0.0367s` (**`7.52×`**, `-86.71%`); **`7/7`** git `ACMRD` change-detection cases passed.
- **Live dogfooding CI runs:** `v1.0.0` baseline [`47639177754`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754) (**`39s`**) and `482ab7a` [`47646495152`](https://github.com/bilalabic/ci-craft/actions/runs/47646495152) (**`52s`**; `Validate & Test` `47s`, `Workflow Lint` `8s`, `CI Gate` `5s`) — combined `N = 2` `p50 = 45.5s` (`$0.014`/run modeled private-list equivalent, actual public-repo charge **`$0.00`**).
- **Compliance & behavioral gates:** **`13/13`** spec checks (all MD/HTML links and SVG checks), **`67/67`** unit/replay/report tests (`9` suites), **`5/5`** fixtures (**`42/42`** checks), **`0`** self-audit findings, and repo-level `evals/` (`20` trigger + `8` paired A/B tasks, `42` expectations).

See [full benchmark report, methodology, and live telemetry](./docs/benchmarks.md).

## Supported Platforms, Stacks & Agents

| Category | Supported Scope |
| :--- | :--- |
| **CI/CD Platforms** | **GitHub Actions** *(v1 primary)* · **GitLab CI/CD** *(v1 secondary, live optional `glab`, per-second billing)* · 8-primitive cross-CI contract for **Buildkite**, **CircleCI**, **Azure Pipelines**, **Jenkins** |
| **Language Tiers** | **Tier 1:** JS/TS, Python, Rust, Go, Docker/OCI, PG 17/18 · **Tier 2:** JVM/Gradle, `.NET 10/11`, Ruby `3.3–4.0` · **Mobile:** iOS/Xcode 26, Android x86_64 KVM · **Tier 3:** Universal |
| **AI Agents** | Antigravity, Claude Code, OpenAI Codex, Cursor, GitHub Copilot, Gemini CLI, OpenCode, and any [Agent Skills](https://agentskills.io/specification) harness |

## Documentation

| Document | Contents |
| :--- | :--- |
| [`docs/installation.md`](./docs/installation.md) | Per-agent paths, tag vs. `main` resolution, manual clone, updating (`--unpin`), removal & troubleshooting |
| [`docs/architecture.md`](./docs/architecture.md) | 4 phases, `C×T×P×O` matrix, token budgets, `4` CLIs + `2` libs, `evals/`, 3-tier gate & metrics |
| [`docs/benchmarks.md`](./docs/benchmarks.md) | `N = 11` fixture snapshot, live CI runs `47639177754` & `47646495152`, `profile-ci.mjs` telemetry & repro |
| [`docs/research/README.md`](./docs/research/README.md) | Pre-implementation research archive, repository lineage & audit errata *(excluded from installs)* |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Contribution guidelines, `13`-check validator, `assets/baseline.json` refresh & `evals/` retirement protocol |
| [`SECURITY.md`](./SECURITY.md) | Read-only guarantees, `analyze-tests.mjs` & `glab` scope, sanitization & private vulnerability reporting |
| [`CHANGELOG.md`](./CHANGELOG.md) | Release history (`v1.1.0`, `v1.0.0`) |

## License

[Apache-2.0](./LICENSE) — applies to this repository only, not workflows or tests you create with it.
