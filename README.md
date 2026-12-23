<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.svg" />
  <img src="./docs/assets/banner-light.svg" alt="ci-craft — Full-lifecycle CI/CD and testing engineering skill for AI coding agents" width="100%" />
</picture>

<br />

<p><strong>Cross-agent skill, CLI, and GitHub Action for full-lifecycle CI/CD and testing engineering:</strong><br />bootstrap test suites, stabilize flaky runs, retrofit monorepos, simulate DAG ROI, catch cross-job taint, and verify diffs in &lt;100ms.</p>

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

Most CI/CD guides assume you already have a passing test suite, clean workflow YAML, and weeks of run telemetry. Real repositories start everywhere: empty directories, untested legacy monoliths, asymmetric monorepos, flaky suites hidden behind retries, or multi-workflow pipelines where optimizing a non-critical job saves zero wall-clock seconds.

- **One-shot causal planning (`<170ms`):** `ci-craft.mjs plan` fingerprints `C×T×P×O`, parses YAML 1.2 workflow ASTs and cross-job `$GITHUB_OUTPUT` / `needs.*.outputs` taint, ranks interventions with `simulateDagDelta` counterfactual math (separating `merge_blocking_wall_sec` gains from high-slack traps), and cites `<= 2` H2 `context_slices[]` per task.
- **Coordinated refactors & `<100ms` diff guard:** Keeps small edits single-agent (`<= 2` files or `< 1.5×` speedup), compiles larger backlogs into Bernstein-disjoint `owns_files[]` waves (`orchestrate`), and checks 7 post-edit guards (`verify --before HEAD --after .`) so tests, required checks, deploys, and taint boundaries never regress.
- **Practical testing & deterministic math:** Matches test shapes to architecture, sizes flake checks with binomial and Wald SPRT math instead of `sleep()`, parses 6 test-report formats (`JUnit`, `CTRF`, `Playwright`, `go test -json`, `Vitest JSON`, `.NET TRX`), and computes DAG critical paths, rounding waste, cache/split/runner breakeven, and exact Mann-Whitney U gates locally.
- **Four zero-dependency surfaces:** Universal [Agent Skills](https://agentskills.io/specification) tree ([`skills/ci-craft/`](./skills/ci-craft/), `32` files, `0` runtime deps, Node `>= 22.0.0`), unified `ci-craft.mjs` CLI (`+ 4` v1-compatible wrappers), zero-container composite GitHub Action ([`action.yml`](./action.yml), `<1s` on `ubuntu-slim` / Node 24), and pre-push / PR diff verifier.

## Install

Install with the **Vercel Skills CLI** (`Node.js >= 22.20`; use `npx.cmd` on Windows PowerShell 5.1):

```bash
npx skills add bilalabic/ci-craft
```

Or with the **GitHub CLI** (`gh >= 2.90.0`, zero Node.js required; resolves latest release tag first):

```bash
gh skill install bilalabic/ci-craft ci-craft
```

Or run directly in **GitHub Actions** (`<1s` composite action on `ubuntu-slim` / Node 24, optional SARIF 2.1.0 output):

```yaml
- uses: bilalabic/ci-craft@v2.0.0
  with:
    command: audit # audit | plan | verify | orchestrate
    sarif-file: ci-craft.sarif
```

**Or tell your AI agent:**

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
| **Pinned release (`v2.0.0`)** | `npx skills add bilalabic/ci-craft@v2.0.0 --skill ci-craft` or `gh skill install bilalabic/ci-craft ci-craft@v2.0.0` |

See **[`docs/installation.md`](./docs/installation.md)** for per-agent paths, `action.yml` options, raw vs. `gh skill` verification, manual Bash & PowerShell clone, `--pin` / `--unpin` updates, removal, and troubleshooting.

</details>

## Usage

Ask your AI coding agent naturally:

| Scenario | Example Prompt |
| :--- | :--- |
| **Bootstrap** *(no tests, no CI)* | *"Set up a fast, lean test harness and GitHub Actions CI workflow for this service without premature sharding or boilerplate coverage tests."* |
| **Stabilize Flakiness** | *"Our PR checks pass only after re-running failed jobs. Profile recent run attempts with retries included, pinpoint flaky tests, and propose root-cause fixes rather than blind timeouts."* |
| **Retrofit Monorepo** | *"Audit our monorepo packages and workflows, keep existing passing backend tests intact, add a missing frontend test baseline, and wire selective path filtering with a required aggregator check."* |
| **Accelerate & Cost-Tune** | *"Run a causal CI plan over our last 20 GitHub Actions runs and test timing reports, check DAG slack and rounding waste, and apply the top reversible speed and cost wins with diff verification."* |

Invoke explicitly via `/ci-craft` (**`/ci-craft:ci-craft`** for Claude Code `/plugin` installs, or `$ci-craft`), or run `ci-craft.mjs` directly — see **[`docs/architecture.md#direct-cli-usage`](./docs/architecture.md#direct-cli-usage)**. `ci-craft` stays out of inner-loop feature TDD, debugging a single code-change failure, UI coding, app-layer security reviews, and production Terraform/Kubernetes CD.

<details>
<summary>Sample fixture trace &amp; offline audit output (<code>ci-craft.mjs profile</code> + <code>ci-craft.mjs audit</code>)</summary>

Fixture trace replay (`node skills/ci-craft/scripts/ci-craft.mjs profile --input tests/fixtures/traces/r5-rounding-tax.json --format md` — three 61s jobs billed as 2 min each):

```markdown
## CI Profile Summary (`gha` · `Replayed-Trace-Fixture`)
- Runs: **1** (passing: **1**, low_sample: `true`) | Billing: `whole-minute-ceil`
- Critical path (passing): p50 **61s**, p95 **61s**, IQR **0s** | Queue p50: **0s** (0%)
- Exec: **183s** | Billed: **6 min** | Waste: **177s** (49.17% billed / 96.72% exec) | USD/success: **$0.036 (private-list eq.)**
- Retries: **0** (0%, wasted **0 min**) | Cache: **0%** (SHA keys: 0) | Bottleneck: **`exec`**
```

Sample offline workflow audit excerpt (`evals/fixtures/task-05` fixture, `ci-craft.mjs audit --root evals/fixtures/task-05 --mode all --format md`):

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
  <img src="./docs/assets/architecture-light.svg" alt="ci-craft 4-phase closed-loop workflow (Diagnose and Plan, Coordinate, Causal ROI Hub, Apply and Lint, Verify and Report) and progressive disclosure architecture" width="100%" />
</picture>

- **Closed-loop 4-phase workflow:** *Diagnose & Plan → Coordinate → Apply & Lint → Verify & Report* — combining `<170ms` one-shot `C×T×P×O` + `simulateDagDelta` causal planning, single-agent vs. Bernstein-wave routing, 3-tier static/taint checks, and `<100ms` 7-guard diff verification under the always-on **Govern & Harden** overlay (`<= 2` routed modes/PR).
- **H2 slice-level progressive disclosure (`32` distributed files):** Loads compact `SKILL.md` (`85` lines, **`-43.2%`** vs. `v1.0.0`, `2,504 / 3,300` conservative tokens) plus **`<= 2` H2 `context_slices[]`** (`34` indexed H2 sections across `8` domain guides — GitHub Actions repos pay **`0`** tokens for GitLab docs), backed by `assets/baseline.json`.
- **Unified zero-dep CLI & AST engines (`0` prompt tokens):** `ci-craft.mjs` (`plan`, `diagnose`, `orchestrate`, `snapshot`, `verify`, `audit`, `profile`, `tests`, `calc` with `--format json|compact|md|sarif`), `4` backward-compatible wrappers, and `17` modular `scripts/lib/*.mjs` modules (YAML 1.2 Line-AST, GHA expression parser, cross-job taint tracker, DAG counterfactual simulator, Bernstein wave compiler, 7-guard diff verifier).

See [full architecture, token budgets, `evals/`, and CLI reference](./docs/architecture.md).

## Verified Results

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/benchmarks-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/benchmarks-light.svg" />
  <img src="./docs/assets/benchmarks-light.svg" alt="ci-craft isolated fixture benchmarks (N=11, Measured-Local) and summary ledger (Measured-CI-Live, Replayed-Trace-Fixture, Static-Lint)" width="100%" />
</picture>

*Head-to-head `v1.2.0` vs. `v2.0.0` benchmarks (`npm run bench:v2`) and isolated `os.tmpdir()` fixture benchmarks (`N = 11` interleaved A/B pairs, `W = 2` warmups; `p95` unreliable at `N < 20`) are local measurements — not 1:1 cloud-runner extrapolations.*

- **`v2.0.0` 4-axis head-to-head lift:** Adversarial torture recall **`12/36` (`33.33%`) → `36/36` (`100.00%`, `+66.67 pp`)** across cross-step `$GITHUB_OUTPUT`, cross-job `needs.*.outputs`, DAG cycles/`CI Gate`, composites, and YAML 1.2 `<<:`/`!reference`/`fromJSON` (`0/6` benign FP, `0` YAML AST divergences across `96` files); ACI turns **`6 → 1` (`-83.33%`)**, **`3.28×` faster** (`169.43ms` P50), **`-64.12%` tokens** (`6/6` decision fields lossless); **`0.00%`** wave collisions (`58.67%` naive), **`8/8`** bad-diff catches in **`66.05ms` P50** `verify` (`0/3` valid-diff false rejects); cold `audit` **`89.12ms` P50 (`2.67×`)** and 20-workflow monorepo **`115.45ms` P50 (`6.53×`)**, `20/20` SHA-256 determinism, `16`-vector fuzz `0` crashes.
- **Isolated fixtures (`N = 11`) & live CI (`N = 5`):** Fixture 2 `p50` `1.2608s → 0.1926s` (**`6.55×`**, `-84.72%`, `20/20` timer race fixed, `0` `sleep()`); Fixture 3 frontend selective **`2.70×`** (`-62.96%`) & docs skip **`7.91×`** (`-87.36%`, `7/7` git `ACMRD` cases); live `main` dogfooding runs span `39s–55s` (**`p50 = 52s`**, `$0.0176`/run modeled private-list eq., **`$0.00`** public actual).
- **Compliance & behavioral gates:** `13/13` spec/link/SVG/schema validator checks (`32/32` files within budget), **`171/171`** unit/AST/taint/replay tests (`18` suites), **`5/5`** isolated fixtures (`42/42` checks), **`0`** self-audit findings, and repo-level `evals/` (`48` triggers in a `24/24` train/test split, `12` tasks / `41` fixture files / `74` deterministic checks: `12/12` `run-graders.mjs --self-test` PASS).

See [full benchmark report, 4-axis A/B tables, and live telemetry](./docs/benchmarks.md) and [live public OSS examples](./docs/examples/README.md).

## Supported Platforms, Stacks & Agents

| Category | Supported Scope |
| :--- | :--- |
| **CI/CD Platforms** | **GitHub Actions** *(primary + root `action.yml`)* · **GitLab CI/CD** *(secondary, live optional `glab`, per-second billing)* · 8-primitive cross-CI contract for **Buildkite**, **CircleCI**, **Azure Pipelines**, **Jenkins** |
| **Language Tiers** | **Tier 1:** JS/TS, Python, Rust, Go, Docker/OCI, PG 17–19 · **Tier 2:** JVM/Gradle, `.NET 10/11`, Ruby `3.3–4.0` · **Mobile:** iOS/Xcode 26–27, Android x86_64 KVM · **Tier 3:** Universal |
| **AI Agents** | Antigravity, Claude Code, OpenAI Codex, Cursor, GitHub Copilot, Gemini CLI, OpenCode, and any [Agent Skills](https://agentskills.io/specification) harness |

## Documentation

| Document | Contents |
| :--- | :--- |
| [`docs/installation.md`](./docs/installation.md) | 4 distribution surfaces, per-agent paths, `action.yml`, manual clone, `--unpin`, removal & troubleshooting |
| [`docs/architecture.md`](./docs/architecture.md) | Closed-loop phases, YAML 1.2 AST/taint, `simulateDagDelta`, waves, 7-guard `verify`, `32`-file budgets & CLI flags |
| [`docs/benchmarks.md`](./docs/benchmarks.md) | `v1.2.0` vs. `v2.0.0` 4-axis A/B report, `N = 11` fixture snapshot, `N = 5` live CI telemetry & repro |
| [`docs/examples/README.md`](./docs/examples/README.md) | Real read-only `Measured-CI-Live` snapshots of public MIT repositories (`rhysd/actionlint`, `zizmorcore/zizmor`) |
| [`docs/research/README.md`](./docs/research/README.md) | Pre-implementation research archive, repository lineage & audit errata *(excluded from installs)* |
| [`CONTRIBUTING.md`](./CONTRIBUTING.md) | Contribution guidelines, `npm run check`, `npm run bench:v2`, `32`-file budgets, `baseline.json` refresh & `evals/` |
| [`SECURITY.md`](./SECURITY.md) | Non-mutating guarantees, YAML 1.2 AST/taint scope, static literal subprocess calls, sanitization & reporting |
| [`CHANGELOG.md`](./CHANGELOG.md) | Release history (`v2.0.0`, `v1.2.0`, `v1.1.0`, `v1.0.0`) |

## License

[Apache-2.0](./LICENSE) — applies to this repository only, not workflows or tests you create with it.
