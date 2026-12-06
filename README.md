<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.svg" />
  <img src="./docs/assets/banner-light.svg" alt="ci-craft — Full-lifecycle CI/CD and testing engineering skill for AI coding agents" width="100%" />
</picture>

<h1>ci-craft</h1>

<p><strong>Cross-agent skill for full-lifecycle CI/CD and testing engineering:</strong><br />bootstrap test suites, stabilize flaky runs, retrofit monorepos, measure bottlenecks, harden workflows, and speed up pipelines.</p>

<p>
  <a href="https://github.com/bilalabic/ci-craft/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/bilalabic/ci-craft/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;labelColor=1f2328" alt="CI" /></a>
  <a href="./CHANGELOG.md"><img src="https://img.shields.io/badge/release-v1.0.0-30363d?style=flat-square&amp;labelColor=1f2328" alt="Release v1.0.0" /></a>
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

Most CI/CD prompt templates assume every repository already has passing tests, GitHub Actions workflows, and weeks of clean API run history — then optimize blindly for speed or vanity coverage percentages. Real repositories are messier: empty greenfield directories, untested legacy monoliths, monorepos where only one service has CI, fast-but-flaky pipelines masked by retries, and air-gapped clones without live API tokens.

- **Full lifecycle, not brownfield speed hacks:** Deterministic state classification routes empty repos, legacy monoliths, asymmetric monorepos, flaky suites, and mature pipelines — capped at **2 active modes per PR**.
- **Anti-coverage-theater testing:** Treats line coverage strictly as a gap diagnostic, picks test shapes by architecture (Pyramid, Trophy, Honeycomb, Characterization Funnel), and separates execution constraints (Google Small/Medium/Large + hermeticity) from scope.
- **Evidence-first, non-parametric measurement:** Offloads critical-path DAG interval unions, `?filter=all` retry/flake accounting, billing rounding tax, cache/split breakeven math, and Mann-Whitney U comparisons to deterministic scripts — tagging every metric with explicit provenance and rejecting fabricated numbers or SHAs.
- **Zero-dependency distributed skill tree:** Everything under [`skills/ci-craft/`](./skills/ci-craft/) ships as pure Markdown plus self-contained Node.js ESM (`.mjs`, Node `>= 22.0.0`) with **zero `node_modules`**, **zero symlinks**, and an offline core usable in any [Agent Skills](https://agentskills.io/specification) harness.

## Install

Install with the **Vercel Skills CLI** (recommended, writes `skills-lock.json` v2):

```bash
npx skills add bilalabic/ci-craft
```

Or with the **GitHub CLI** (`gh >= 2.90.0`, no Node.js required):

```bash
gh skill install bilalabic/ci-craft ci-craft
```

**Or just tell your AI agent:**

```text
Install the ci-craft skill from https://github.com/bilalabic/ci-craft (copying only skills/ci-craft/ without symlinks) following docs/installation.md.
```

Verify activation in a fresh session by asking: *"Audit this repo's CI and tests with ci-craft."*

<details>
<summary>More agents &amp; manual install (Claude Code, Antigravity, Cursor, Codex, Copilot, Gemini CLI)</summary>

| Agent | Command |
| :--- | :--- |
| **Claude Code** | In-chat: `/plugin marketplace add bilalabic/ci-craft` then `/plugin install ci-craft@ci-craft` |
| **Antigravity** | `gh skill install bilalabic/ci-craft ci-craft --agent antigravity` *(or `npx skills add bilalabic/ci-craft`)* |
| **Cursor** | `npx skills add bilalabic/ci-craft` *(or `--agent cursor` with `gh skill install`)* |
| **OpenAI Codex** | `npx skills add bilalabic/ci-craft` *(or `--agent codex` with `gh skill install`)* |
| **GitHub Copilot** | `gh skill install bilalabic/ci-craft ci-craft` |
| **Gemini CLI** | `gemini skills install https://github.com/bilalabic/ci-craft` |
| **OpenCode** | `npx skills add bilalabic/ci-craft` *(or `--agent opencode` with `gh skill install`)* |
| **Pinned release (`v1.0.0`)** | `npx skills add bilalabic/ci-craft@v1.0.0 --skill ci-craft` or `gh skill install bilalabic/ci-craft ci-craft@v1.0.0` |

See **[`docs/installation.md`](./docs/installation.md)** for per-agent global/project paths, manual Bash & PowerShell clone, updating, removing, and troubleshooting.

</details>

## Usage

Just ask your AI coding agent naturally:

| Scenario | Example Prompt |
| :--- | :--- |
| **Bootstrap** *(no tests, no CI)* | *"Set up a fast, lean test harness and GitHub Actions CI workflow for this service without premature sharding or boilerplate coverage tests."* |
| **Stabilize Flakiness** | *"Our PR checks pass only after re-running failed jobs. Profile recent run attempts with retries included, pinpoint flaky tests, and propose root-cause fixes rather than blind timeouts."* |
| **Retrofit Monorepo** | *"Audit our monorepo packages and workflows, keep existing passing backend tests intact, add a missing frontend test baseline, and wire selective path filtering with a required aggregator check."* |
| **Accelerate & Cost-Tune** | *"Profile our last 20 GitHub Actions runs on the critical path, check whole-minute billing rounding waste and cache quota churn, and prioritize the top reversible speed and cost wins."* |

You can also invoke it explicitly via `/ci-craft` (or `$ci-craft`), or run the bundled read-only CLI scripts directly — see **[`docs/architecture.md#direct-cli-usage`](./docs/architecture.md#direct-cli-usage)**. `ci-craft` stays out of inner-loop feature TDD, general UI coding, and production Terraform/Kubernetes CD deployments.

## How It Works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture-light.svg" />
  <img src="./docs/assets/architecture-light.svg" alt="ci-craft 5-stage orchestration loop and progressive disclosure architecture" width="100%" />
</picture>

- **4-axis state detection (`C×T×P×O`):** Fingerprints codebase topology, test suite health, pipeline maturity, and observability offline in `<30s`, routing up to **2 composable modes** per PR with **Govern & Harden** always active.
- **Progressive disclosure:** Loads only `SKILL.md` (`266` lines) plus matching 1-hop references (`7` on-demand files — GitHub Actions repos pay **`0` tokens** for GitLab docs) while offloading math and linting to `3` zero-dep `.mjs` scripts (`0` prompt tokens).
- **3-tier static safety gate:** Probes native linters (`actionlint`, `zizmor`, `ghalint`, `pinact`, `glab ci lint`) → pinned read-only containers → bundled offline heuristic fallback, explicitly reporting the tier executed.

See [full architecture, token budgets, and CLI reference](./docs/architecture.md).

## Verified Results

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/benchmarks-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/benchmarks-light.svg" />
  <img src="./docs/assets/benchmarks-light.svg" alt="ci-craft isolated fixture benchmark results (N=11, Measured-Local)" width="100%" />
</picture>

*Local speedups (`Measured-Local`) come from isolated `os.tmpdir()` fixture repos (`N = 11` interleaved A/B pairs, `W = 2` warmups; `p95_unreliable: true` since `N < 20`) — not 1:1 cloud-runner extrapolations.*

- **Fixture 2 — Accelerate & Stabilize (`Measured-Local`):** `p50` `1.2934s → 0.2058s` (**`6.28×`**, `-84.09%`, `p = 0.000081`); deterministic unawaited timer race fixed **`20/20` pre-fix fail → `20/20` pass** (`0` `sleep()` added); **`35` findings (`16` rules) → `0` crit/high** (`6` medium unpinned) (`Static-Lint`).
- **Fixture 3 — Monorepo Partial Retrofit (`Measured-Local`):** Frontend selective `p50` `0.3055s → 0.1117s` (**`2.74×`**, `-63.44%`); docs-only skip `0.2654s → 0.0349s` (**`7.60×`**, `-86.85%`); **`6/6`** git commit change-detection cases passed.
- **Live dogfooding CI run [`47639177754`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754) (`Measured-CI-Live`):** First-try green — **`39s`** critical path (`Validate & Test` `37s`, `Workflow Lint` `9s` w/ `actionlint` + `zizmor`, `CI Gate` `2s`; `N = 1`, modeled private-runner equivalent `$0.014`, actual public-repo charge **`$0.00`**).
- **Compliance & unit gates (`Static-Lint` / `Replayed-Trace-Fixture`):** **`11/11`** spec checks, **`41/41`** unit & synthetic trace replay tests (`R1–R9`), **`5/5`** fixtures (`41/41` checks), and **`0`** self-audit findings.

See [full benchmark report, methodology, and live telemetry](./docs/benchmarks.md).

## Supported Platforms, Stacks & Agents

| Category | Supported Scope |
| :--- | :--- |
| **CI/CD Platforms** | **GitHub Actions** *(v1 primary)* · **GitLab CI/CD** *(v1 secondary, per-second billing)* · 8-primitive cross-CI contract for **Buildkite**, **CircleCI**, **Azure Pipelines**, **Jenkins** |
| **Language Tiers** | **Tier 1:** JS/TS, Python, Rust, Go, Docker/OCI, PG 17/18 · **Tier 2:** JVM/Gradle, `.NET 10/11`, Ruby `3.3–4.0` · **Tier 3:** Universal *(stack-agnostic)* |
| **AI Agents** | Antigravity, Claude Code, OpenAI Codex, Cursor, GitHub Copilot, Gemini CLI, OpenCode, and any [Agent Skills](https://agentskills.io/specification) harness |

## Documentation

| Document | Contents |
| :--- | :--- |
| [`docs/installation.md`](./docs/installation.md) | All per-agent install paths, pinned tags, manual Bash & PowerShell clone, updating, removing & troubleshooting |
| [`docs/architecture.md`](./docs/architecture.md) | `C×T×P×O` matrix, 6 modes, token budgets, CLI flags, 3-tier gate, 4-tier metrics, DORA 5, licenses & roadmap |
| [`docs/benchmarks.md`](./docs/benchmarks.md) | Complete `N = 11` fixture benchmark tables, live CI run `47639177754`, `profile-ci.mjs` telemetry & reproduction |
| [`docs/research/README.md`](./docs/research/README.md) | Pre-implementation research synthesis, primary-source verification audit & Phase 2 Architecture Decision Record |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Clean-room authoring guidelines & 90-day `platform-baseline.md` refresh protocol |
| [`SECURITY.md`](./SECURITY.md) | Strictly read-only script guarantees, prompt-injection sanitization & private vulnerability reporting |
| [`CHANGELOG.md`](./CHANGELOG.md) | Release history (`v1.0.0`) |

## License & Credits

Licensed under **[Apache License 2.0](./LICENSE)** — governs the `ci-craft` skill repository, scripts, and documentation only; it does **not** claim rights over or impose redistribution obligations on workflow YAML files or test suites you author or generate inside your own repositories.

Authored 100% clean-room (never vendors third-party code or prose; see [third-party license disclosure](./docs/architecture.md#third-party-license--copyleft-disclosure)). Conceptual inspiration acknowledged from [`github/awesome-copilot`](https://github.com/github/awesome-copilot) (`MIT`) and [`starslingdev/skills`](https://github.com/starslingdev/skills) (`MIT`).
