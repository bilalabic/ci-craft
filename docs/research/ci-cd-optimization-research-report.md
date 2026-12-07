# Comprehensive Technical Research Report: CI/CD Execution-Time Optimization & Automated Testing Acceleration

> [!NOTE]
> **ARCHIVAL SNAPSHOT (`2026-12-06`):** Point-in-time pre-implementation Phase 1 research record preserved for provenance (includes superseded §9 blueprint and known §6 errata — see [`docs/research/README.md`](./README.md)).  
> For active skill guidance, scripts, and baseline data, use [`skills/ci-craft/SKILL.md`](../../skills/ci-craft/SKILL.md).

---

> **Snapshot Date:** `2026-12-06` · **Primary Platform Scope:** GitHub Actions (with cross-CI notes where applicable) · **Research Status:** Independently Verified (`PASS` across all 4 tracks; see [Section 10](#10-research-methodology-verification-ledger--disclaimers))  
> **Non-Implementation Notice:** This document is strictly a research and evaluation report. **No agent skill, workflow file, script, or modification was created inside `<workspace>/`.** Section 9 presents an architectural proposal only.

| Metadata Field | Value |
| :--- | :--- |
| **Report Focus** | Existing CI/CD & test-acceleration solutions, agent skills, quantitative optimization models, verified late-2026 YAML implementations, empirical benchmarks, and build-vs-extend synthesis |
| **Catalog Breadth** | **132** 7-dimension evaluation rows (**~127 distinct** repositories, actions, skills, MCP servers, SaaS platforms, and runner orchestrators) |
| **Benchmark Evidence** | **24 verified benchmark & case-study rows** (peer-reviewed papers, 1st-party engineering postmortems, independent open-harness suites, and normalized vendor publications) |
| **Platform Baseline** | Late-2026 GitHub Actions: Node.js 24 runtime mandate (`actions/runner >= v2.327.1`), Cache Service v2, Jan 1, 2026 billing rates, Nov 2025 configurable cache quotas, mid-2026 `cache-mode` |
| **Live Pricing Caveat** | All third-party SaaS rates reflect `2026-12-06` snapshot list quotes; verify live pricing calculators before procurement |

---

## 1. Executive Summary

**Bottom Line Up Front (BLUF):** Organizations running GitHub Actions already have mature, battle-tested **execution** tooling for every individual bottleneck—`gh` CLI and OpenTelemetry for telemetry, `actionlint` / `zizmor` / `pinact` for workflow safety, native test sharders and `cargo-nextest` / `pytest-split` / `rwx-research/captain` for test parallelism, `actions/cache@v6` / `setup-uv` / `Swatinem/rust-cache` / Buildx / Turborepo / Nx / Bazel for caching and incremental builds, and high-clock drop-in runners (Ubicloud, Namespace, Blacksmith, WarpBuild, Depot, RunsOn) for compute. **What is conspicuously absent is a measurement-driven, security-hardened AI coding agent skill that unifies critical-path profiling, workflow DAG tuning, build/cache breakeven math, and test-suite acceleration under a late-2026 GitHub Actions baseline.**

### Headline Verified Findings

- **First-party agent skill gap (negative evidence confirmed):** As of `2026-12-06`, **zero** dedicated GitHub Actions execution-time optimization skills ship inside the Antigravity Marketplace, [`anthropics/skills`](https://github.com/anthropics/skills) (`~204k+` stars), [`anthropics/claude-plugins-official`](https://github.com/anthropics/claude-plugins-official) (`~48k+` stars), [`openai/skills`](https://github.com/openai/skills) (deprecated), or [`openai/plugins`](https://github.com/openai/plugins). Only two public skills meaningfully target GHA speed: [`github/awesome-copilot`](https://github.com/github/awesome-copilot) (`github-actions-efficiency`, reference-only `MIT`) and [`starslingdev/skills`](https://github.com/starslingdev/skills) (`ci-speedup`, `~76` stars, `MIT`, includes Python `wall_clock.py`).
- **Avoid work before buying faster CPUs:** In production engineering postmortems, Shopify measured **68%** of core monolith CI duration occurring *before the first test ran* (cutting p95 from `45 min → 18 min`, `−60%`), while Slack cut frontend E2E asset rebuild frequency by **`−60%`** via `git diff` + CDN asset caching and reduced backend builds **`60 min → ~10 min`** (`−83%`) with Bazel. Meta's peer-reviewed Predictive Test Selection (`arXiv:1810.05286`) executed **`~33%`** of transitively dependent tests to halve test infrastructure cost (`−50%`) at **`>99.9%`** faulty-change recall.
- **2025–2026 platform shifts render most existing templates stale:** Node.js 20 retired on hosted runners in favor of **Node.js 24** (`actions/checkout@v7`, `actions/cache@v6`, `actions/upload-artifact@v7`, `actions/download-artifact@v8`, `actions/setup-node@v7`, `pnpm/action-setup@v6`). Legacy Cache Service v1 shut down **April 15, 2025**. On **January 1, 2026**, GitHub cut hosted runner rates by **up to 39%** (standard private Linux x64 dropped from `$0.008` to `$0.006/min`; native ARM64 is `$0.005/min`; `ubuntu-slim` is `$0.002/min`).
- **Major ecosystem sunsets, CVEs & licensing splits require active detection:** Legacy blogs and LLM training data routinely recommend **deleted** `catchpoint/workflow-telemetry-action` (HTTP 404), **archived** `actions/gh-actions-cache`, **inactive** `earthly/earthly` (Cloud shut down July 16, 2025), **shut down** BuildJet (March 31, 2026), **sunset** Cirrus Runners / Cirrus CI (April–June 2026), **compromised** `tj-actions/changed-files` tags (`CVE-2025-30066`, `v1`–`v45.0.7`), **deprecated** Nx bucket-cache plugins (`CVE-2025-36852` / CREEP, CVSS 9.4, May 21, 2026), and **split-licensed** `gradle/actions@v6` (MIT core + proprietary `gradle-actions-caching`).
- **Cold-build hardware ceiling:** Independent/open-harness 4-vCPU x64 cold-build tests (`runs-on-demo/benchmark-public`) show **`1.37×–2.54×`** speedups (`−27%` to `−61%`) over GitHub-hosted baselines via higher single-core clocks and local NVMe, while native ARM64 eliminates the **`~10×`** QEMU emulation tax.

### Build vs. Extend Verdict (Summary)

**Recommendation: Build a new, ultra-lightweight, composable `SKILL.md` (MIT/Apache-2.0) — *not* a monolithic runner, cache server, or custom linter — borrowing structural patterns from `github-actions-efficiency` and critical-path math principles from `starslingdev/skills`.** *(Full multi-criteria evaluation in [Section 8.4](#84-build-vs-extend-decision-analysis); optional upstream contributions noted in a hybrid strategy.)*

- **Reuse & invoke** existing deterministic tools (`gh api`, `gh cache`, `actionlint`, `zizmor`, `ghalint`, `pinact`, native framework sharders, `dorny/paths-filter@v4`, `setup-uv`, `Swatinem/rust-cache`, Buildx).
- **Author** only the missing **orchestration & engineering judgment layer**: progressive-disclosure references (`<2,500` core tokens), a tiny read-only baseline profiler script (`p50`/`p90`/`p95`, queue vs. run vs. billed-minute rounding, critical-path extraction), explicit breakeven calculators (cache transfer & job-splitting), a late-2026 version/deprecation/CVE guard list, and a mandatory post-edit static verification gate.

---

### Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Late-2026 GitHub Actions Platform Baseline & Breaking Landscape](#2-late-2026-github-actions-platform-baseline--breaking-landscape)
3. [Existing AI Agent Skills, Plugins & MCP Ecosystem Analysis](#3-existing-ai-agent-skills-plugins--mcp-ecosystem-analysis)
4. [Comprehensive Existing Solutions Catalog (7-Dimension Evaluations)](#4-comprehensive-existing-solutions-catalog-7-dimension-evaluations)
   - [4.1 Profiling, Observability, Telemetry & Static Analysis Tools](#41-profiling-observability-telemetry--static-analysis-tools)
   - [4.2 Official & Community Reusable Workflows, Starter Suites & Setup/Lint Actions](#42-official--community-reusable-workflows-starter-suites--setuplint-actions)
   - [4.3 Test Parallelism, Sharding, Dynamic Queues & Flaky-Test Orchestration](#43-test-parallelism-sharding-dynamic-queues--flaky-test-orchestration)
   - [4.4 Selective Testing & Test Impact Analysis (TIA / PTS)](#44-selective-testing--test-impact-analysis-tia--pts)
   - [4.5 Native & Ecosystem Dependency/Compiler Caching & External Cache Backends](#45-native--ecosystem-dependencycompiler-caching--external-cache-backends)
   - [4.6 Docker & BuildKit Layer Caching](#46-docker--buildkit-layer-caching)
   - [4.7 Incremental Builds & Monorepo Orchestration](#47-incremental-builds--monorepo-orchestration)
   - [4.8 Path Filtering & Change Detection (incl. CVE-2025-30066)](#48-path-filtering--change-detection-incl-cve-2025-30066)
   - [4.9 Runner Orchestrators & Managed Faster-Runner Platforms](#49-runner-orchestrators--managed-faster-runner-platforms)
5. [Proven Optimization Techniques & Quantitative Models](#5-proven-optimization-techniques--quantitative-models)
6. [Verified Implementation Examples (Late-2026 CLI & GitHub Actions YAML)](#6-verified-implementation-examples-late-2026-cli--github-actions-yaml)
7. [Real-World Engineering Case Studies & Benchmarks](#7-real-world-engineering-case-studies--benchmarks)
8. [Comparative Analysis & Strategic Synthesis](#8-comparative-analysis--strategic-synthesis)
9. [Recommended Architecture & Scope for a Future Lightweight Agent Skill (Proposal Only)](#9-recommended-architecture--scope-for-a-future-lightweight-agent-skill-proposal-only)
10. [Research Methodology, Verification Ledger & Disclaimers](#10-research-methodology-verification-ledger--disclaimers)

---

## 2. Late-2026 GitHub Actions Platform Baseline & Breaking Landscape

Any CI optimization audit performed in late 2026 must anchor against GitHub's current runtime, action, cache, and billing baseline rather than pre-2025 blog advice.

> [!IMPORTANT]
> **Node.js 24 Runtime Mandate:** GitHub retired Node.js 20 (EOL April 2026) from GitHub-hosted runners in favor of **Node.js 24**. Self-hosted runners (`actions/runner`) must run **`>= v2.327.1`** for Node.js 24 actions (and `>= v2.320.1` minimum for Cache Service v2). Workflows pinning `ubuntu-24.04` remain valid and reproducible while `ubuntu-26.04` / `macos-26` rollout proceeds on `*-latest`.

### 2.1 Canonical Core GitHub Actions Major Versions (Verified `2026-12-06`)

| Action | Canonical Link | Verified Tag / Patch | Runtime / Module | Breaking Changes & Key Optimization Notes |
| :--- | :--- | :--- | :--- | :--- |
| **`actions/checkout`** | [github.com/actions/checkout](https://github.com/actions/checkout) | **`@v7`** *(June 2026)* | Node 24 / ESM | Refuses untrusted fork PR checkouts under `pull_request_target` / `workflow_run` by default (`allow-unsafe-pr-checkout: true` opt-out; backported to v4–v6 July 2026). Auth tokens stored in `$RUNNER_TEMP` since `v6`. |
| **`actions/cache`** | [github.com/actions/cache](https://github.com/actions/cache) | **`@v6`** (`v6.1.0`) | Node 24 / ESM | Includes `cache/restore@v6` and `cache/save@v6`. Targets Cache Service v2 (`@actions/cache >= 4.0.0`). Respects mid-2026 `cache-mode`. |
| **`actions/upload-artifact`** | [github.com/actions/upload-artifact](https://github.com/actions/upload-artifact) | **`@v7`** (`v7.0.2`, Oct 2026) | Node 24 | Supports **`archive: false`** (Feb 26, 2026) for **single-file** non-zipped uploads — **ignores `name:`** (uses exact basename; matrix collisions raise HTTP 409). Hardened HTTP 429 `Retry-After` handling. |
| **`actions/download-artifact`** | [github.com/actions/download-artifact](https://github.com/actions/download-artifact) | **`@v8`** | Node 24 | Independent major ahead of `upload-artifact`. Content-Type detection, `skip-decompress`, hash-mismatch error default, `merge-multiple: true`. Required to consume `archive: false` artifacts cleanly. |
| **`actions/setup-node`** | [github.com/actions/setup-node](https://github.com/actions/setup-node) | **`@v7`** (`v7.2.0`, Dec 2026) | Node 24 | **`v6+` narrowed implicit auto-caching strictly to `npm`** (unlike `v5`, which auto-cached `npm`/`yarn`/`pnpm`). Disable via `package-manager-cache: false` (or `cache-mode: none`) on clean release jobs. |
| **`actions/setup-python`** | [github.com/actions/setup-python](https://github.com/actions/setup-python) | **`@v7`** (`v7.1.0+`) | Node 24 | Built-in download cache for `pip`, `pipenv`, `poetry` (does not manage `uv`). |
| **`actions/setup-go`** | [github.com/actions/setup-go](https://github.com/actions/setup-go) | **`@v7`** | Node 24 / ESM | Auto-caches `GOMODCACHE` + `GOCACHE` when `go.sum` exists (`@v6` moved to Node 24). |
| **`actions/setup-java`** | [github.com/actions/setup-java](https://github.com/actions/setup-java) | **`@v6`** (`v6.3.0+`) | Node 24 / ESM | **No `@v7` exists** as of `2026-12-06`. `v6.3.0+` adds opt-in `problem-matcher`. Prefer `gradle/actions/setup-gradle@v6` for Gradle. |
| **`pnpm/action-setup`** | [github.com/pnpm/action-setup](https://github.com/pnpm/action-setup) | **`@v6`** (`v6.1.1`, Nov 3, 2026) | Node 24 | Standardized across this report *(also note companion `pnpm/setup` targeting pnpm v11+)*. Run *before* `setup-node@v7` when using `cache: 'pnpm'`. |
| **`astral-sh/setup-uv`** | [github.com/astral-sh/setup-uv](https://github.com/astral-sh/setup-uv) | **`v10.4.2`** *(exact/SHA only)* | Node 24 | **No floating major/minor tags `>= v8.0.0` (Mar 2026).** Writing `@v10` fails; pin exact semver or verified commit SHA (e.g., `1db35dd8eee11c5894872e0b383ae6c406cf738d` = `v10.4.0`). |
| **`docker/login-action`** | [github.com/docker/login-action](https://github.com/docker/login-action) | **`@v4`** (`v4.8.0`, Nov 2026) | Node 24 | Pair with `docker/setup-buildx-action@v4`, `docker/build-push-action@v7`, `docker/bake-action@v7` (`v7.5.x`). |
| **`dorny/paths-filter`** | [github.com/dorny/paths-filter](https://github.com/dorny/paths-filter) | **`@v4`** (`v4.0.3`) | Node 24 | Requires `pull-requests: read` on `pull_request` events (uses REST API with no checkout needed); `push` events require `git diff` + `fetch-depth: 0`. |

### 2.2 January 1, 2026 GitHub-Hosted Runner Specs & Billing Rates

Effective **January 1, 2026** ([GitHub Changelog, Dec 16, 2025](https://github.blog/changelog/2025-12-16-coming-soon-simpler-pricing-and-a-better-experience-for-github-actions/)), GitHub reduced hosted runner per-minute rates by **up to 39%**, moved private monthly allowances to a USD compute pool (**`$12/mo`** Free `~2,000` std Linux min, **`$18/mo`** Pro/Team `~3,000` min, **`$300/mo`** Enterprise Cloud `~50,000` min), and replaced legacy integer `1×/2×/10×` billing multiplier shorthand with direct per-minute USD rates. GitHub **postponed** its proposed `$0.002/min` self-hosted runner platform fee (self-hosted remains **`$0.000/min`** billed by GitHub). Every GitHub-hosted job is still billed **rounded up to the next full minute**.

#### Standard GitHub-Hosted Runners *(Free & Unlimited on Public Repos)*

| OS / Environment | Arch | Public Spec (vCPU / RAM / SSD) | Private Spec (vCPU / RAM / SSD) | Private Rate (`USD/min`) | Representative Labels |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Ubuntu Slim** *(container, 15m hard cap)* | x64 | 1 / 5 GB / 14 GB | 1 / 5 GB / 14 GB | **`$0.002`** *(−67% vs std)* | `ubuntu-slim` |
| **Ubuntu Linux** | x64 | 4 / 16 GB / 14 GB | 2 / **8 GB** / 14 GB | **`$0.006`** *(was `$0.008`)* | `ubuntu-latest`, `ubuntu-24.04`, `ubuntu-26.04`, `ubuntu-22.04` |
| **Ubuntu Linux (ARM64)** | arm64 | 4 / 16 GB / 14 GB | 2 / **8 GB** / 14 GB | **`$0.005`** *(−16.7% vs x64)* | `ubuntu-24.04-arm`, `ubuntu-26.04-arm`, `ubuntu-22.04-arm` |
| **Windows Server** | x64 | 4 / 16 GB / 14 GB | 2 / **8 GB** / 14 GB | **`$0.010`** | `windows-latest`, `windows-2025`, `windows-2022` |
| **Windows 11 (ARM64)** | arm64 | 4 / 16 GB / 14 GB | 2 / **8 GB** / 14 GB | **`$0.010`** | `windows-11-arm`, `windows-11-vs2026-arm` |
| **macOS (Apple Silicon M1)** | arm64 | 3 / 7 GB / 14 GB | 3 / 7 GB / 14 GB | **`$0.062`** | `macos-15`, `macos-26` |
| **macOS (Intel)** | x64 | 4 / 14 GB / 14 GB | 4 / 14 GB / 14 GB | **`$0.062`** | `macos-15-intel`, `macos-26-intel` |

*(Note: Official 2026 GitHub Docs specify **8 GB RAM** for private standard 2-vCPU Linux and Windows VMs, up from the legacy 7 GB figure still echoed in older guides.)*

#### Larger GitHub-Hosted Runners *(Team & Enterprise Cloud; Billed on Both Public & Private Repos)*

| vCPU | RAM / SSD (Linux & Win) | Linux x64 (`USD/min`) | Linux ARM64 (`USD/min`) | Windows x64 (`USD/min`) | Windows ARM64 (`USD/min`) | macOS (`USD/min`) |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **2** | 8 GB / 75 GB | `$0.006` *(adv)* | `$0.005` | — | `$0.008` | — |
| **4** | 16 GB / 150 GB | `$0.012` | `$0.008` | `$0.022` | `$0.014` | — |
| **5** | Apple M2 Pro | — | — | — | — | `$0.102` (`macos_xl`) |
| **8** | 32 GB / 300 GB | `$0.022` | `$0.014` | `$0.042` | `$0.026` | — |
| **12** | Intel x64 | — | — | — | — | `$0.077` (`macos_l`) |
| **16** | 64 GB / 600 GB | `$0.042` | `$0.026` | `$0.082` | `$0.050` | — |
| **32** | 128 GB / 1,200 GB | `$0.082` | `$0.050` | `$0.162` | `$0.098` | — |
| **64** | 256 GB / 2,040 GB | `$0.162` | `$0.098` | `$0.322` | `$0.194` | — |
| **96** | 384 GB / 2,040 GB | `$0.252` | — | `$0.552` | — | — |
| **4 + GPU** | 1× NVIDIA Tesla T4 | `$0.052` (`linux_4_core_gpu`) | — | `$0.102` (`windows_4_core_gpu`) | — | — |

*(Larger ARM64 Linux runners are **33%–40% cheaper** than equivalent x64 SKUs across 4–64 vCPU.)*

#### Platform Concurrency & Execution Limits

| GitHub Plan | Max Concurrent Jobs (Standard) | Max Concurrent macOS Jobs | Max Matrix Jobs / Run | Reusable Workflow Limits | Max Re-runs |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Free** | 20 | 5 | 256 | **10 levels / 50 unique** *(up from 4 / 20)* | 50 |
| **Pro** | 40 | 5 | 256 | 10 levels / 50 unique | 50 |
| **Team** | 60 | 5 | 256 | 10 levels / 50 unique | 50 |
| **Enterprise** | 500 | 50 | 256 | 10 levels / 50 unique | 50 |

### 2.3 Cache Service v2, Configurable >10 GB Quotas & Mid-2026 `cache-mode`

- **Cache Service v2 Migration (2025):** GitHub migrated its backend to Azure Blob Storage fronted by a **Twirp** RPC control plane (`ACTIONS_RESULTS_URL`), reporting up to **`~80%` faster cache upload duration** *(vendor-reported, GitHub Changelog)*. The legacy v1 cache service was permanently shut down on **April 15, 2025** (`actions/cache@v1`/`@v2` are broken; minimum versions are `v3.4.0` / `v4.2.0` and `@actions/cache >= 4.0.0`).
- **Configurable >10 GB Cache Storage (Nov 20, 2025):** Repositories retain **10 GB free** with a **7-day default idle TTL** (hourly LRU eviction sweeps). On **Pro, Team, and Enterprise** plans, admins can expand repository limits above 10 GB on a pay-as-you-go basis at **`~$0.07/GB-month`** (accrued hourly via GB-hours; reverts to read-only when spending caps trip) and customize idle retention up to **90 days (public)** or **365 days (private/internal)**. Individual entries in `actions/cache` remain capped at **10 GB**.
- **Declarative `cache-mode` (mid-2026):** GitHub Actions added workflow- and job-level **`cache-mode: read | write | write-only | none`** (exposed to runners via `ACTIONS_CACHE_MODE`), propagating downward without escalation into reusable workflows. Low-trust default-branch triggers (`pull_request_target`, `issue_comment`, `workflow_run`) now **default to `cache-mode: read`** to prevent untrusted fork PRs from poisoning `main`'s cache scope (overriding to `write` / `write-only` emits a security warning annotation).

### 2.4 Critical 2025–2026 Shutdowns, Renames, CVEs & Licensing Alerts

> [!WARNING]
> **Audit Anti-Staleness Rule:** Every item below represents a real production breakage, security exposure, or licensing trap verified on `2026-12-06`. Any CI optimization review should grep `.github/workflows/**` for these identifiers first.

| Item / Identifier | Category | Effective Date | Status / Impact | Required Action / Replacement |
| :--- | :--- | :---: | :--- | :--- |
| `catchpoint/workflow-telemetry-action` | Deletion | Unverified | **HTTP 404 (Deleted)** — hard-fails "Set up job" | Migrate to [`step-security/workflow-telemetry-action`](https://github.com/step-security/workflow-telemetry-action) (`Apache-2.0`) |
| **BuildJet** (`buildjet-*`, `buildjet/cache`) | Shutdown | **Mar 31, 2026** | **All runners terminated** (announced Feb 6, 2026) | Migrate to `ubuntu-24.04`/`-arm`, Ubicloud, Blacksmith, WarpBuild, Namespace, or RunsOn; `actions/cache@v6` |
| **Cirrus Runners / Cirrus CI** | Sunset / Acqui-hire | **Apr 7 / Jun 1, 2026** | Team joined OpenAI; onboarding halted Apr 7; Cirrus CI off Jun 1 | Migrate managed runners; OSS VM tool moved to [`openai/tart`](https://github.com/openai/tart) (`FSL-1.1-ALv2`, commercial host fees dropped) |
| **`earthly/earthly`** | Inactive / Shutdown | **Jul 16, 2025** | Earthly Cloud / Satellites shut down; OSS inactive | Migrate to [`docker/bake-action@v7`](https://github.com/docker/bake-action) or [`dagger/dagger`](https://github.com/dagger/dagger) |
| **`actions/gh-actions-cache`** | Archived | Pre-2026 | Archived / read-only `gh` extension | Use native `gh cache list` / `gh cache delete` inside [`cli/cli`](https://github.com/cli/cli) |
| **`openai/skills`** | Deprecated | 2026 | Deprecated Codex skill repo | Use [`openai/plugins`](https://github.com/openai/plugins) (`.codex-plugin/plugin.json`) |
| **`CircleCI-Public/mcp-server-circleci`** | Archived | 2026 | Archived local MCP (`Apache-2.0`) | Use CircleCI hosted OAuth2 MCP / CLI MCP |
| **`KnapsackPro/knapsack`** | Archived | Late 2024 | Archived static Ruby gem | Use [`KnapsackPro/knapsack_pro-ruby`](https://github.com/KnapsackPro/knapsack_pro-ruby) or [`grosser/parallel_tests`](https://github.com/grosser/parallel_tests) |
| **Org Transfers / Renames** | Migration | 2025–2026 | `corentinmusard`→[`dash0hq/otel-cicd-action`](https://github.com/dash0hq/otel-cicd-action); `woodruffw`→[`zizmorcore/zizmor`](https://github.com/zizmorcore/zizmor); `philips-labs`→[`github-aws-runners/terraform-aws-github-runner`](https://github.com/github-aws-runners/terraform-aws-github-runner) (archived Jan 16, 2025); `bktec`→[`buildkite/bktest`](https://github.com/buildkite/bktest); RWX `Mint`→`RWX`; Launchable→**CloudBees Smart Tests** | Update repository references, module paths, and pinned SHAs |
| **`tj-actions/changed-files`** | **CVE-2025-30066** | **Mar 14–15, 2025** | Tags `v1`–`v45.0.7` repointed to `0e58ed8671d6b60d0890c21b07f8835ace038e67` (`memdump.py`, `>23k` repos); chained via `reviewdog/action-setup` (`CVE-2025-30154`) | Rotate exposed secrets; replace with native `git diff` or SHA-pinned [`dorny/paths-filter@v4`](https://github.com/dorny/paths-filter) (active remediation `v47.0.6`) |
| **Nx bucket cache plugins** | **CVE-2025-36852** ("CREEP", CVSS 9.4) | **May 21, 2026** | `@nx/s3-cache`, `@nx/gcs-cache`, `@nx/azure-cache`, `@nx/shared-fs-cache` deprecated (single-credential cache poisoning) | Migrate self-hosted caches to Nx OpenAPI HTTP remote cache spec (`NX_SELF_HOSTED_REMOTE_CACHE_SERVER`) |
| **`gradle/actions@v6`** | Split Licensing | 2026 | Default `gradle-actions-caching` is **proprietary** (`v6.1.0` adds Safe Harbor + MIT `cache-provider: basic`) | Surface license notice on private repos; set `cache-provider: basic` if strict OSS required |
| **`gradle/build-cache-node`** | Deprecation | Dec 2026 / **2027.1** | Discontinued end of Dec 2026; removed in Develocity 2027.1 | Replace with licensed **Develocity Edge** or generic HTTP `GET`/`PUT` cache (e.g., [`buchgr/bazel-remote`](https://github.com/buchgr/bazel-remote)) |
| **Copyleft / Missing Licenses** | License Hygiene | Ongoing | `AGPL-3.0`: `oxsecurity/megalinter`, `grafana/shared-workflows`, `ubicloud`; `LGPL-3.0`: `Swatinem/rust-cache`; `MPL-2.0`: `pytest-rerunfailures`; `CC-BY-SA-4.0`: `trailofbits/skills`; **No root `LICENSE` (default copyright)**: `manutej/luxor-claude-marketplace`, `scruplelesswizard/split-tests`, `donnerbart/split-tests-java-action`; **Unverified SPDX**: `Ekstazi` | Check org compliance before forking/embedding; **do not copy or vendor license-less repos** without verifying rights |

---

## 3. Existing AI Agent Skills, Plugins & MCP Ecosystem Analysis

### 3.1 Negative-Evidence Audit (Ecosystem Catalogs Queried on `2026-12-06`)

To verify whether a dedicated CI/CD execution-time optimization skill already exists rather than assuming a gap, every major first-party and community registry was queried on `2026-12-06`:

| Channel / Catalog Queried | Query / Method | Relevant Hits Found | Dedicated CI Speed / Optimization Skill? |
| :--- | :--- | :--- | :---: |
| **Antigravity Marketplace** (`search_marketplace`, `kind: all`) | `["github actions", "ci/cd", "workflow"]`, `["ci optimization", "test suite", "github"]`, `["datadog", "dagger", "docker"]`, `["buildkite", "circleci", "gitlab"]` | `harness-antigravity` (Harness pipelines), `endor-labs-agent-kit` (CI/CD security posture), `datadog` (MCP logs/metrics/traces); **0 results** for `ci optimization`, `test suite`, `github`, `dagger`, `docker`, `buildkite`, `circleci`, `gitlab`. | **No** |
| [**`anthropics/skills`**](https://github.com/anthropics/skills) | `search_web` inspecting all 19 official skills | `webapp-testing` (Playwright functional verification), `skill-creator`, `mcp-builder`; remaining 16 cover docs/creative/API/comms. | **No** (`0` CI/GHA skills) |
| [**`anthropics/claude-plugins-official`**](https://github.com/anthropics/claude-plugins-official) | `search_web` on official Claude Code directory | Feature dev, code simplification, PR review, security guidance, git/commit tools, GitHub connector. | **No** |
| [**`openai/skills`**](https://github.com/openai/skills) `[DEPRECATED]` & [**`openai/plugins`**](https://github.com/openai/plugins) | `search_web` on `.curated`/`.system`/`.experimental` & plugins | `gh-fix-ci` (inspects and repairs **failing** PR checks via `gh`). | **No** (fix-only) |
| [**`skills.sh`**](https://skills.sh) | `site:skills.sh "github actions" OR "ci-cd" OR "cicd" OR "workflow"` | `github-actions-efficiency`, `optimise-github-actions` / `ci-speedup`, `github-actions-templates`, `github-workflows`, `ci-cd-pipeline-patterns`, `github-actions-hardening`, `gha-security-review`. | **Partial** (2 speed skills) |
| [**`github/awesome-copilot`**](https://github.com/github/awesome-copilot) | `site:github.com/github/awesome-copilot` | `skills/github-actions-efficiency/SKILL.md`, `instructions/github-actions-ci-cd-best-practices.instructions.md`, `skills/create-github-action-workflow-specification/SKILL.md`. | **Yes** *(prompt/ref-only)* |
| [**`wshobson/agents`**](https://github.com/wshobson/agents) | `search_web` on `cicd-automation` plugin | `github-actions-templates`, `gitlab-ci-patterns`, `deployment-pipeline-design`. | **No** (authoring only) |
| [**`VoltAgent/awesome-agent-skills`**](https://github.com/VoltAgent/awesome-agent-skills) | `search_web` on curated catalog | Aggregates external community GHA/GitLab/Jenkins/Expo CI skills. | **Indirect** (index only) |
| [**`PatrickJS/awesome-cursorrules`**](https://github.com/PatrickJS/awesome-cursorrules) & `cursor.directory` | `search_web` on `.cursorrules` / `.mdc` | Generic textbook GHA rules (`fetch-depth: 1`, `paths-ignore`, `cache: 'npm'`). | **No** (static checklists) |
| [**`getsentry/skills`**](https://github.com/getsentry/skills) & [**`trailofbits/skills`**](https://github.com/trailofbits/skills) | `search_web` on GHA security skills | `gha-security-review` (Sentry), `agentic-actions-auditor` (Trail of Bits). | **No** (security companions) |

### 3.2 Deep Dive: The Only Two Public GitHub Actions Speed Skills

1. **[`github/awesome-copilot`](https://github.com/github/awesome-copilot) — `skills/github-actions-efficiency/SKILL.md` (`MIT`, parent `~41.5k+` stars):**
   - **Strengths:** Clean progressive-disclosure layout (`SKILL.md` dispatcher + conditionally loaded `references/{actions,patterns,reporting,review-rubric}.md`), installable via `gh skills install github/awesome-copilot github-actions-efficiency`. Enforces a disciplined 4-stage loop (*Measure First → Apply Guardrails → Select Top 3 Fixes → Verify & Report*) with reusable before/after markdown templates.
   - **Gaps:** Contains **no bundled executable script**; instructs the LLM to run ad-hoc `rg` / `gh` commands, making p50/p90 math, queue-vs-run splits, and critical-path solving error-prone. Stops at workflow YAML — ignores test-suite internals, cache breakeven / thrashing detection, Docker BuildKit traps, and OTel tracing. Community snippets can lag Node.js 24 bumps.
2. **[`starslingdev/skills`](https://github.com/starslingdev/skills) — `ci-speedup` & `ci-score` (`MIT`, `~76` stars):**
   - **Strengths:** Closest existing prior art to a rigorous measurement-driven skill. Pairs `SKILL.md` with Python helper scripts (notably `scripts/wall_clock.py`; *note: verified no `measure.mjs` exists despite an erroneous search snippet*). Crucially separates **critical-path merge-wait wall-clock time** from **billed runner-minutes** (including whole-minute rounding waste, failure/cancellation waste, and median/p90 durations) using a cross-cutting bound cascade rather than naive additive sums. `ci-score` runs 11 offline YAML best-practice checks.
   - **Gaps:** Early-stage vendor repo (`~76` stars, exact latest commit/tag `unverified`), requires Python 3 + authenticated `gh` locally, and focuses heavily on YAML/scheduling waste rather than internal test-runner profiling (pytest fixtures, JVM forks, Playwright tracing), monorepo build systems, or static security gates (`actionlint` + `zizmor` + `pinact`).

### 3.3 Full 7-Dimension Evaluation Table — Agent Skills, Plugins, Rules & CI MCP Servers

| Project / Asset | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**`github/awesome-copilot`**](https://github.com/github/awesome-copilot) (`github-actions-efficiency`) | Progressive-disclosure `SKILL.md` + 4 `references/*.md` files; zero bundled scripts. | 4-stage audit loop, concurrency/paths/cache/matrix checks, standardized before/after report & rubric (`gh skills install`). | Ad-hoc LLM CLI calls (no deterministic critical-path math); YAML-only; no test/Docker/cache-hit internals; tags may lag Node 24. | **Active** (`~41.5k+` parent stars; exact skill commit date `unverified`). | `MIT` | GHA; language/OS-agnostic; open `SKILL.md` standard (Copilot, Claude, Codex, Cursor, Antigravity). | **High** — adopt directory layout & reporting rubric; pair with deterministic profiler & static gates. |
| [**`starslingdev/skills`**](https://github.com/starslingdev/skills) (`ci-speedup`, `ci-score`) | `SKILL.md` + Python scripts (`scripts/wall_clock.py`, eval runners) querying `gh` CLI. | Critical-path merge-wait bounds vs. billed rounded runner-minutes, p50/p90, duplicate main re-runs, draft-PR waste; 11 offline YAML checks (`ci-score`). | Small community (`~76` stars, early-stage vendor); needs Python 3 + `gh`; limited intra-test/build-cache depth; GHA-only. | **Active** (`~76` stars; exact latest tag `unverified`). | `MIT` | GHA; Python 3 + `gh` (Linux/macOS/Win); Claude Code, Cursor, Codex, Gemini CLI, Antigravity. | **Very High** — strongest prior art for wall-clock vs. runner-minute math (`wall_clock.py`). |
| [**`wshobson/agents`**](https://github.com/wshobson/agents) (`cicd-automation`) | Multi-harness plugin monorepo; declarative `SKILL.md` + templates, no scripts. | `github-actions-templates`, `gitlab-ci-patterns`, `deployment-pipeline-design` (canary/blue-green). | Authoring-focused, **not** optimization; zero timing/cache queries; legacy `@v4` snippets; no `actionlint`/`zizmor` gate. | **Active** (`~42k+` parent stars; plugin commit date `unverified`). | `MIT` | GHA & GitLab CI; Claude, Cursor, Codex, Copilot, Antigravity. | **Low–Medium** — reference only for greenfield scaffolding. |
| [**`manutej/luxor-claude-marketplace`**](https://github.com/manutej/luxor-claude-marketplace) (`ci-cd-pipeline-patterns`) | Community Claude marketplace hosting declarative `SKILL.md` docs. | Generic cross-platform testing, release, and deployment guidance. | **No standard root `LICENSE` file** (default all-rights-reserved copyright); textbook depth; zero scripts. | **Unverified** (stars & recency `unverified`). | **None specified** *(default copyright)* | Generic CI/CD; `SKILL.md` harnesses. | **None** — **do not copy/vendor** due to missing license & shallow depth. |
| [**`openai/skills`**](https://github.com/openai/skills) (`gh-fix-ci`) & [**`openai/plugins`**](https://github.com/openai/plugins) | Deprecated `.curated`/`.system`/`.experimental` skill tree replaced by plugin bundle catalog (`.codex-plugin/plugin.json`). | `gh-fix-ci` fetches failing PR logs via `gh`, summarizes root cause, drafts fix plan, applies after approval. | `openai/skills` **officially deprecated**; pass/fail remediation only (no speed/cost optimization); inconsistent fork re-licensing. | `skills`: **Deprecated** (`~29.3k` stars). `plugins`: **Active** (`~8.6k` stars; tag `unverified`). | `Apache-2.0` *(per-vendor manifests in `plugins`)* | GHA via `gh`; Codex, ChatGPT plugins, `SKILL.md` ports. | **Medium (UX only)** — mirror approval-gated failure recovery when edits break checks. |
| [**`anthropics/skills`**](https://github.com/anthropics/skills) & [**`anthropics/claude-plugins-official`**](https://github.com/anthropics/claude-plugins-official) | 19 modular reference `SKILL.md` packs; managed `.claude-plugin/plugin.json` registry (auto-closes direct PRs). | Docs (`docx`/`pdf`/`pptx`/`xlsx`), `webapp-testing`, `skill-creator`, `mcp-builder`; code review/security plugins. | **Zero CI/CD optimization skills** (negative baseline); `anthropics/skills` has mixed per-folder licensing. | **Highly Active** (`~204k+` / `~48k+` stars). | Mixed per-folder (`Apache-2.0` / source-avail.) & `Apache-2.0` | Claude Code/API/ai; portable `SKILL.md` conventions. | **Reference standard** — follow `skill-creator` conventions; proves official catalog gap. |
| [**`getsentry/skills`**](https://github.com/getsentry/skills) (`gha-security-review`) | Declarative attacker-perspective `SKILL.md` threat-modeling guide. | Audits `pull_request_target`, expression injection, token scopes, unpinned tags, cache poisoning, filename injection; generates PoCs. | Security-only (zero timing optimization); non-deterministic LLM review (must complement `zizmor`). | **Active** (`~1.2k+` parent stars; commit date `unverified`). | `Apache-2.0` | GHA; Claude, Codex, Cursor, Antigravity (`SKILL.md`). | **High (companion)** — guard against regressions introduced by aggressive caching/filters. |
| [**`trailofbits/skills`**](https://github.com/trailofbits/skills) (`agentic-actions-auditor`) | Security-audit `SKILL.md` prompts & checklists for AI agents inside CI. | Inspects `claude-code-action`/Codex/Gemini workflows for untrusted input injection, env intermediaries, wildcard allowlists. | Narrow AI-in-CI security focus; **`CC-BY-SA-4.0`** share-alike restricts verbatim mixing into MIT/Apache docs. | **Active** (`~8.4k+` parent stars; commit date `unverified`). | **`CC-BY-SA-4.0`** | GHA; Claude, Codex, `SKILL.md` harnesses. | **Reference only** — do not copy verbatim into permissive skills due to SA clause. |
| [**`VoltAgent/awesome-agent-skills`**](https://github.com/VoltAgent/awesome-agent-skills) | Curated awesome-list + Claude Code plugin marketplace aggregator. | Indexes external community DevOps/GHA/GitLab/Jenkins skills. | High variance in downstream quality, staleness, and external licenses; no native profiling depth. | **Active** (`~37.7k+` stars). | `MIT` *(linked skills vary)* | Claude Code, Codex, Cursor, Antigravity. | **Distribution channel** — publish mature skills here; not a technical building block. |
| [**`PatrickJS/awesome-cursorrules`**](https://github.com/PatrickJS/awesome-cursorrules) | Curated directory of `.cursorrules` / `.mdc` markdown rules. | Basic GHA authoring rules (`fetch-depth: 1`, `paths-ignore`, matrix syntax). | Zero telemetry, zero late-2026 runtime awareness; static tips only. | **Active** (`~41k+` stars). | `CC0-1.0` | Cursor `.mdc`; adaptable to system prompts. | **Discovery only** — confirms why static prompt checklists are insufficient. |
| [**`github/github-mcp-server`**](https://github.com/github/github-mcp-server) | Official Go MCP server (native binary, Docker `ghcr.io/github/github-mcp-server`, or hosted `api.githubcopilot.com/mcp/`). | `--toolsets actions` exposes workflows, runs, jobs, `get_workflow_run_usage`, logs, artifacts, trigger/cancel/rerun. | Single-endpoint REST wrapper — **no** multi-run p50/p90 or critical-path math; raw logs bloat context; lacks `gh cache` parity. | **Active** (`v2.x`, `~32k–34.8k+` stars; patch `unverified`). | `MIT` | GHA; any MCP client (Antigravity, Claude, Cursor, Copilot, Codex). | **High (sandboxed fallback)** — use when shell is unavailable; prefer `gh api` + scripts for bulk math. |
| [**`github/gh-aw`**](https://github.com/github/gh-aw) | GitHub Next CLI compiler translating `.md` natural-language workflows into SHA-pinned `.lock.yml`. | Scheduled/event-driven CI triage, regression analysis, optimization PRs with read-only defaults, firewall egress, safe outputs. | Experimental; adds LLM latency/cost — **unsuitable for PR hot path** (use on `cron` / `workflow_run`); commits `.lock.yml`. | **Active** (`~5.8k` stars; tag `unverified`). | `MIT` | GHA Linux; Copilot CLI, Claude Code, Codex engines. | **High (async runtime)** — ideal delivery mechanism for weekly scheduled CI hygiene PRs. |
| [**`anthropics/claude-code-action`**](https://github.com/anthropics/claude-code-action) | Official GitHub Action embedding Claude Code via Agent SDK inside runners. | `@claude` mentions, scheduled audits, `--allowedTools`, `--max-turns` caps, dynamic plugin loading, JSON output. | Runaway cost risk without `--max-turns` / `concurrency:`; needs prompt-injection hardening (`zizmor` + `agentic-actions-auditor`). | **Active** (`v1.0` GA, `~10.2k` stars). | `MIT` | GHA; Direct API, AWS Bedrock, Google Vertex AI, Microsoft Foundry. | **Medium–High** — CI delivery host for running an optimization skill asynchronously. |
| [**`buildkite/buildkite-mcp-server`**](https://github.com/buildkite/buildkite-mcp-server) | Standalone MCP server wrapping Buildkite REST/GraphQL APIs. | Queries Buildkite pipelines, builds, jobs, and Test Engine results. | Buildkite-specific; small community (`~57` stars). | **Active** (`~57` stars). | `MIT` | Buildkite; standard MCP clients. | **Low for GHA** — reference only for future cross-CI extension. |
| [**`CircleCI-Public/mcp-server-circleci`**](https://github.com/CircleCI-Public/mcp-server-circleci) | Legacy local MCP wrapper for CircleCI API. | Historical build inspection and flaky test queries. | **Archived / Deprecated** in favor of hosted OAuth2 CircleCI MCP and CLI MCP. | **Archived** (`~94` stars). | `Apache-2.0` | Legacy CircleCI setups only. | **None** — use CircleCI hosted/CLI MCP if supporting CircleCI. |
| [**`ko1ynnky/github-actions-mcp-server`**](https://github.com/ko1ynnky/github-actions-mcp-server) | Community MCP server wrapping GitHub Actions API. | Workflow listing, dispatch, log retrieval. | Redundant with official `github/github-mcp-server`; tiny user base (`~1–40` stars). | **Low adoption** (`~1–40` stars; recency `unverified`). | `MIT` | GHA; MCP clients. | **None** — prefer official `github/github-mcp-server`. |
| **Antigravity Marketplace Partner Plugins** (`datadog`, `harness-antigravity`, `endor-labs-agent-kit`) | Partner-packaged Antigravity MCP servers & workflow skills (`antigravity-plugins-partners/plugin/*`). | `datadog`: logs/metrics/traces; `harness-antigravity`: Harness CI; `endor-labs-agent-kit`: SCA/SAST/CI security. | None optimize GHA execution time; all require active vendor SaaS accounts. | **Active** (versions not exposed by `search_marketplace`). | Proprietary / vendor terms | Antigravity IDE / CLI + respective vendor SaaS. | **Optional integration** — query existing Datadog CI Visibility data via MCP if already licensed. |

---

## 4. Comprehensive Existing Solutions Catalog (7-Dimension Evaluations)

Every major verified repository, tool, platform, and action across all four research tracks is consolidated below into **single authoritative, deduplicated entries** with cross-references where tools span multiple categories (e.g., `Trunk`, `Develocity`, `Datadog`, `dorny/paths-filter`, `tj-actions/changed-files`, `Swatinem/rust-cache`, `gradle/actions`, `RunsOn`, `Depot`, `Blacksmith`, `WarpBuild`, `Namespace`). Approximate star counts (`~`) reflect search-indexed snapshots on `2026-12-06`.

### 4.1 Profiling, Observability, Telemetry & Static Analysis Tools

| Project / Platform | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`catchpoint/workflow-telemetry-action`** *(URL dead: `https://github.com/catchpoint/workflow-telemetry-action`)* | Former Node.js pre/post runner daemon (ex-Foresight) rendering Job Summary charts. | Previously captured per-step CPU, RAM, disk I/O, and network telemetry locally. | **REMOVED / HTTP 404** — hard-fails "Set up job" on any workflow still referencing it. | **Deleted / 404** (historically `~404–414` stars; deletion date `unverified`). | `Apache-2.0` *(historical)* | No longer resolvable on GHA. | **Do not use** — flag and remove; replace with `step-security/workflow-telemetry-action`. |
| [**`step-security/workflow-telemetry-action`**](https://github.com/step-security/workflow-telemetry-action) | Node.js GitHub Action (`main` + `post` hook) acting as drop-in Catchpoint replacement. | Samples host CPU, RAM, disk/network I/O, and process telemetry across workflow steps. | Small standalone star count; slight sampling overhead; no cross-run historical DB. | **Active** (stars `~0–few`, exact count & latest tag `unverified`). | `Apache-2.0` | GHA (primarily Linux; Win/macOS parity `unverified`); lang-agnostic. | **Medium** — temporary diagnostic step to prove CPU vs. RAM vs. I/O saturation before resizing runners. |
| [**`step-security/harden-runner`**](https://github.com/step-security/harden-runner) | First-step runner agent (eBPF/proc/network interception on Linux) streaming to StepSecurity backend. | Monitors per-step outbound network egress, process trees, and file integrity; `block` mode stops exfiltration (e.g., CVE-2025-30066 pattern). | Security EDR first, not a CPU flamegraph profiler; minor boot overhead; private repos require paid plan; `block` mode needs allowlists. | **Active** (`~1.3k+` stars, `v2.24.0`). | `Apache-2.0` *(hosted backend SaaS)* | GHA Ubuntu/Linux hosted & ARC/self-hosted runners. | **Companion** — surfaces unexpected redundant downloads and enforces runtime safety. |
| [**`dash0hq/otel-cicd-action`**](https://github.com/dash0hq/otel-cicd-action) *(ex-`corentinmusard`)* | Post-workflow GHA action (`workflow_run`) translating GitHub API timings into OTLP spans. | Nested `workflow → job → step` waterfall traces aligned with OTel `cicd.*` semantic conventions; queue-time visibility; zero hot-path overhead. | No intra-step spans without `TRACEPARENT`; needs OTLP backend; bills `>=1` rounded Linux min per exported run. | **Active** (`~92` stars, `v4.2.0`, mid-2026). | `MIT` | GHA; any OTLP backend (Tempo, Jaeger, Honeycomb, Datadog, Dash0). | **High** — default recommended vendor-neutral open-source trace exporter. |
| [**`inception-health/otel-export-trace-action`**](https://github.com/inception-health/otel-export-trace-action) | Post-run GHA action exporting job/step timing spans over OTLP/HTTP or gRPC (upstream ancestor of Dash0 fork). | Standard OTLP trace export with custom headers and service metadata. | Slower evolution on modern OTel `cicd.*` conventions; verify Node 24 readiness. | **Mature / slower cadence** (`~125–127` stars, `v1.8.0`, date `unverified`). | `MIT` | GHA; OTLP backends. | **Low–Medium** — prefer `dash0hq/otel-cicd-action@v4` for greenfield setups. |
| [**`opentelemetry-collector-contrib`** (`githubreceiver`)](https://github.com/open-telemetry/opentelemetry-collector-contrib/tree/main/receiver/githubreceiver) | Webhook-driven Go receiver inside CNCF OpenTelemetry Collector Contrib. | Org-wide zero-YAML, **zero runner-minute** OTLP traces & metrics (`cicd.*` RC SemConv) from `workflow_run` / `workflow_job` webhooks. | **Alpha** stability (traces & metrics); requires hosting a public HTTPS webhook receiver; no sub-step spans. | **Active** (biweekly collector releases). | `Apache-2.0` | GHA webhooks; any OTel backend; Linux/K8s. | **Very High (org scale)** — eliminates per-run exporter minute overhead. |
| [**`honeycombio/gha-buildevents`**](https://github.com/honeycombio/gha-buildevents) & [**`buildevents`**](https://github.com/honeycombio/buildevents) | Go CLI (`buildevents cmd ...`) + companion GHA action emitting hierarchical build spans. | **Intra-step sub-command tracing** with high-cardinality fields (cache hit, shard ID, branch). | Intrusive (must wrap shell commands in YAML); Honeycomb-centric UX; verify Node 24 readiness for `gha-buildevents`. | **Active** (`~59` / `~232` stars; exact tags `unverified`). | `MIT` / `Apache-2.0` | Cross-CI Go CLI; GHA for wrapper action. | **Medium** — useful when job-step granularity is too coarse inside monolithic scripts. |
| [**GitHub Actions Native Metrics & REST API**](https://docs.github.com/en/actions) | First-party hosted UI dashboards (*Usage* + *Performance*) backed by REST endpoints (`/timing`, `/jobs`, `/cache/usage`). | Zero-setup queue times, durations, failure rates, cache bytes, and per-OS billable timing breakdown. | Raw Usage UI omits per-minute rounding & OS price diffs; limited REST parity for cross-repo histograms; billing sync lag; **no cache hit-rate endpoint**. | **Active** (first-party platform). | Proprietary (GitHub SaaS) | GHA only (partial self-hosted coverage). | **Foundational** — primary zero-install telemetry source via `gh api`. |
| [**`cli/cli`** (`gh`)](https://github.com/cli/cli) | Official Go CLI for GitHub REST/GraphQL APIs + extension manager (`gh extension`, `gh skills`). | `gh run list/view`, `gh api --paginate --jq`, native **`gh cache list/delete`** (replacing `gh-actions-cache`). | Raw JSON only (no built-in p50/p90 or critical-path math); subject to API rate limits during bulk pagination. | **Highly Active** (`~43k–47k+` stars, `v2.105.0+`). | `MIT` | Linux/macOS/Windows; all shell-capable coding agents. | **Mandatory interface** — reuse auth/HTTP plumbing instead of custom API clients. |
| [**`actions/gh-actions-cache`**](https://github.com/actions/gh-actions-cache) | Former Go `gh` CLI extension for cache endpoints. | Listed/deleted caches by key/branch. | **ARCHIVED / read-only**; superseded by built-in `gh cache`. | **Archived** (`~338` stars). | `MIT` | Legacy `gh` CLI only. | **None** — replace with native `gh cache`. |
| [**`fchimpan/gh-workflow-stats`**](https://github.com/fchimpan/gh-workflow-stats) | Go `gh` CLI extension (`gh extension install`) computing local statistics from GitHub API history. | Workflow/job/step duration stats (avg/min/max/percentiles), success/failure rates, `--json` output with zero YAML edits. | API calls scale with sampled history; no cross-job critical-path DAG bounds or billing rounding waste; small maintainer pool. | **Active** (`~113` stars, `v0.4.1`, date `unverified`). | `MIT` | GHA via `gh` CLI; Linux/macOS/Windows. | **High** — instant zero-YAML quantitative baseline for agents. |
| [**`kesin11/actions-timeline`**](https://github.com/kesin11/actions-timeline) | Post-run GHA action reading Jobs API to render Gantt HTML + **Mermaid Gantt** in `$GITHUB_STEP_SUMMARY`. | Visualizes parallel concurrency, queue waits, critical path, and step durations directly in GitHub UI with zero backend. | Single-run view only (no multi-week percentiles); Mermaid readability degrades above `~50+` matrix jobs; verify action Node 24 notes (`v4.0.0` notes Node 24 CLI runtime). | **Active** (`~336–337` stars, `v4.0.0`). | `MIT` | GHA; language/OS-agnostic. | **High** — ideal PR before/after proof readable by humans and text-native agents. |
| [**`kesin11/CIAnalyzer`**](https://github.com/kesin11/CIAnalyzer) | Scheduled Node/TS collector CLI polling multi-CI APIs and exporting normalized rows. | Exports workflow/job/step durations & test reports to BigQuery, GCS, PostgreSQL, or local JSON for self-hosted BI. | Requires external warehouse, dashboard setup, and cron; not an interactive local audit tool. | **Active** (`~115` stars, `v8.0.2`, date `unverified`). | `MIT` | Multi-CI (GHA, CircleCI, Jenkins, Bitrise); Node.js. | **Medium** — good zero-SaaS SQL warehouse option. |
| [**`Labbs/github-actions-exporter`**](https://github.com/Labbs/github-actions-exporter) *(ex-Spendesk)* | Long-running Go Prometheus exporter polling GitHub API and serving `/metrics`. | Workflow/job counts, statuses, durations, billing usage, and self-hosted runner pool metrics for Grafana. | Polling consumes GitHub API quota at scale (webhooks scale better); no step trace waterfalls. | **Active** (`~256` stars; tag `unverified`). | `MIT` | GHA + Prometheus/Grafana; Docker/K8s. | **Low–Medium** — use for existing Prometheus stacks; otherwise prefer OTel `githubreceiver`. |
| [**`rhysd/actionlint`**](https://github.com/rhysd/actionlint) | Fast standalone Go CLI static analyzer with optional embedded/delegated `shellcheck` & `pyflakes`. | Validates GHA YAML schema, strict `${{ }}` expression types, `needs:` DAG cycles, reusable workflow signatures, globs, cron + IANA timezones, bash/Python linting, `-format '{{json .}}'`. | Correctness only — does **not** flag missing caches, absent `concurrency:`, or slow jobs; cannot validate arbitrary remote third-party action inputs offline. | **Active** (`~4.5k+` stars, `v1.7.12`, Mar 30, 2026). | `MIT` | GHA; Linux/macOS/Win/Docker/WASM. | **Mandatory gate** — run after *every* agent workflow edit. |
| [**`zizmorcore/zizmor`**](https://github.com/zizmorcore/zizmor) *(ex-`woodruffw`)* | Fast Rust CLI security static analyzer (`--offline` or API-enriched; JSON & SARIF v2.1.0). | Catches **`cache-poisoning`** (respects `cache-mode: none`), `unpinned-uses`, `template-injection`, `pull_request_target`, `excessive-permissions`, `artipacked`. | Security-only (never flags missing caches); JSON line indices are **0-based** (off-by-one trap for automated patchers). | **Very Active** (`~7.2k+` stars, `v1.33.x+`, exact patch `unverified`). | `MIT` | GHA; Linux/macOS/Win (binary, `uvx`, Homebrew, Docker). | **Mandatory gate** — pair with `actionlint` whenever optimizing caching/filters/matrices. |
| [**`suzuki-shunsuke/ghalint`**](https://github.com/suzuki-shunsuke/ghalint) | Lightweight Go CLI policy linter for workflows and `action.yaml`. | Enforces **`timeout-minutes`** on jobs (prevents 360-min / 6-hr hung-runner bills), immutable refs, secret/env exposure hygiene, least-privilege perms. | Small opinionated ruleset; overlaps `zizmor` on several security rules; no expression typing or timing analysis. | **Active** (`~269` stars, `v1.6.0`). | `MIT` | GHA; Linux/macOS/Win. | **Medium** — valuable specifically for enforcing `timeout-minutes`. |
| [**`suzuki-shunsuke/pinact`**](https://github.com/suzuki-shunsuke/pinact) | Go CLI parsing YAML ASTs, resolving GitHub tags via API, and rewriting `uses:` to full 40-char SHAs. | Auto-pins actions & `workflow_call` refs (`# vX.Y.Z`), updates pins (`-u`), and detects spoofed version comments (`--verify`). | Needs `GITHUB_TOKEN` to avoid rate limits; verifies immutability, not upstream code safety. | **Highly Active** (`~1.3k` stars, `v5.0.2`, Oct 2026). | `MIT` | GHA workflows & composite actions; Linux/macOS/Win. | **High** — run automatically post-edit to eliminate hallucinated or mutable action refs. |
| [**`nektos/act`**](https://github.com/nektos/act) | Go CLI running `.github/workflows/*.yml` locally in Docker containers simulating hosted runner images. | Fast local iteration on syntax, step order, matrices, composite actions; dry-run graph (`act -n`/`-g`). | **Does NOT benchmark real GHA timing**; Docker Engine centric (Podman limited); Linux-focused; mocks needed for OIDC/Cache v2/concurrency. | **Active** (`~72.5k+` stars, `v0.2.99`). | `MIT` | GHA; Docker on Linux/macOS/Win (WSL2). | **Medium** — functional smoke-testing only; always time on real GitHub runners. |
| [**`dagger/dagger`**](https://github.com/dagger/dagger) *(+ `dagger/container-use`)* | Programmable CI engine (`dagql` + BuildKit `DagOp` nodes); typed SDK pipelines executed identically locally & in CI. | Content-addressed DAG caching, native OTel step/cmd tracing, `dagger mcp` server, isolated agent sandboxes (`container-use`). | High migration cost (rewrite YAML into code); needs privileged engine container; cold engine overhead on ephemeral runners without remote cache; pre-1.0. | **Very Active** (`~16.6k+` stars, `v0.21.12`). | `Apache-2.0` *(Dagger Cloud SaaS)* | CI-agnostic (GHA, GitLab, Buildkite, local); Go/Py/TS/PHP/Java SDKs. | **High (Tier-3 redesigns)** — overkill for quick YAML wins; strong for chronic local-vs-CI drift. |
| [**`earthly/earthly`**](https://github.com/earthly/earthly) | Former BuildKit-based `Earthfile` build runner & remote satellites. | Previously offered containerized builds & remote runners. | **INACTIVE / UNMAINTAINED** — Earthly Cloud / Satellites shut down **July 16, 2025**. | **Inactive** (`~12k+` historical stars). | `MPL-2.0` | Legacy Linux/Docker only. | **Do not adopt** — migrate to `docker/bake-action` or `dagger/dagger`. |
| [**Datadog CI Visibility**](https://www.datadoghq.com/product/ci-cd-monitoring/) ([`DataDog/datadog-ci`](https://github.com/DataDog/datadog-ci)) | SaaS ingesting GHA webhooks + CLI/tracer instrumentation; Antigravity `datadog` MCP plugin. | Pipeline/job/step waterfalls, failure clustering, flaky tests, coverage, *Test Optimization / ITR* *(see §4.4)*. | Vendor lock-in; no APM-grade inline shell CPU flamegraphs; per-active-committer billing (historically `~$8` Pipeline + `~$20` Test Opt/committer/mo; verify live rates). | **Active** (CLI `~164` stars, `v5.29.x`). | Proprietary SaaS / `Apache-2.0` CLI | Multi-CI (GHA, GitLab, Jenkins, CircleCI, Buildkite). | **Integrate if licensed** — query via MCP rather than adding separate instrumentation. |
| [**BuildPulse**](https://buildpulse.io) ([`test-reporter-action`](https://github.com/BuildPulseLLC/test-reporter-action) / [`buildpulse-action`](https://github.com/buildpulse/buildpulse-action)) | Hybrid SaaS ingesting JUnit XML via MIT GHA uploader (`@v3` recommended; legacy `@v2`). Also sells runners. | Git-aware statistical flaky detection, disruption ranking, API auto-quarantine lists, coverage. | Test-level only (no Docker/cache/CPU profiling); vendor list price `~$119/mo` Test Intel (runners from `~$0.004/min`, 3k free min/mo). | **Active** (`~1` star v3 / `~7` stars v2 — used via SaaS docs). | Proprietary SaaS / `MIT` actions | GHA, CircleCI, Semaphore; any JUnit XML runner. | **Reference** for flaky-test retry-tax elimination. |
| [**Trunk Flaky Tests**](https://trunk.io/flaky-tests) ([`analytics-uploader`](https://github.com/trunk-io/analytics-uploader) & [`analytics-cli`](https://github.com/trunk-io/analytics-cli)) *(dedup T1+T2)* | Rust OSS CLI (`analytics-cli`) + GHA uploader parsing JUnit XML, Bazel BEP, or XCResult into Trunk SaaS. | Health states (`healthy`/`flaky`/`broken`), AI failure clustering, **non-invasive exit-code quarantine**, optional Merge Queue batching. | Does not perform dynamic test sharding or host CPU profiling; hosted SaaS required; free for public & `<=5` private committers (Team price `unverified`). | **Active** (`~5` stars uploader `v2.1.x` / `~9` stars CLI). | Proprietary SaaS / `MIT` CLI & action | CI- & lang-agnostic (JUnit XML, Bazel BEP, XCResult); strong GHA integration. | **High reference** for exit-code quarantine wrapping any JUnit runner. |
| [**Mergify CI Insights**](https://mergify.com) | GitHub App + SaaS observability tightly coupled with Mergify Merge Queue & stacked PRs. | Self-hosted runner capacity tracking, slow/failing job detection, flaky auto-retry (*Test Engine*). | GitHub-only; shorter retention on lower tiers (7d Free, 30d Max); Max listed around `$21/active dev/mo` (rolling 30d window). | **Active** commercial SaaS. | Proprietary SaaS *(OSS free tier)* | GitHub / GitHub Actions. | **Reference** when adopting Mergify Merge Queue + GHA insights together. |
| [**Develocity**](https://gradle.com/develocity/) *(dedup T1+T2+T3; ex-Gradle Enterprise)* | Enterprise DPE server (cloud/self-hosted) ingesting **Build Scans** via build plugins + OIDC GHA summaries. | Intra-build task waterfalls, **cache miss input-diff root causes**, remote cache (**Develocity Edge**), **Test Distribution**, and ML **PTS** *(see §4.4 & §4.7)*. | Restricted to Gradle, Maven, Bazel, sbt; high custom enterprise pricing (no public list rate); free `scans.gradle.com` publishes public URLs. | **Active** flagship (Gradle, Inc.). | Proprietary Commercial | GHA & all major CIs; JVM/Bazel/sbt; Linux/macOS/Win. | **Gold standard** for JVM/Bazel intra-build diagnostics; mimic *Relevant + Remaining* PTS & offline simulator ideas. |

---

### 4.2 Official & Community Reusable Workflows, Starter Suites & Setup/Lint Actions

*(Deduplication cross-references: `dorny/paths-filter` & `tj-actions/changed-files` are in [§4.8](#48-path-filtering--change-detection-incl-cve-2025-30066); `astral-sh/setup-uv`, `gradle/actions`, `Swatinem/rust-cache`, and `pnpm/action-setup` are in [§4.5](#45-native--ecosystem-dependencycompiler-caching--external-cache-backends).)*

| Repository | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**`actions/starter-workflows`**](https://github.com/actions/starter-workflows) | Official copy-once template repo backing GitHub's "New workflow" tab (`.yml` + `.properties.json`). | Minimal onboarding templates across Node, Python, Go, Java, Rust, .NET, CodeQL, Pages; reference schema for org `.github/workflow-templates/`. | **Copy-once drift** — upstream fixes never propagate; omits `concurrency:`, `paths:`, sharding, `timeout-minutes`, aggressive caching; PRs restricted. | **Active** (`~12.3k+` stars). | `MIT` | GHA; multi-lang; all OSes. | **Low for speed** — represents the unoptimized baseline; graduate orgs to `workflow_call`. |
| [**`grafana/shared-workflows`**](https://github.com/grafana/shared-workflows) | Centralized versioned `on: workflow_call` monorepo pinned by semver/SHA (e.g., `reusable-zizmor.yml`). | Standardizes security checks, TechDocs publishing, ephemeral GitHub App token minting, least-privilege `contents: read` defaults. | Tailored to Grafana conventions; **`AGPL-3.0`** copyleft license; over-fragmenting `workflow_call` spawns extra job VMs. | **Active** (`~28` stars, `v0.3.x+`, exact tag `unverified`). | **`AGPL-3.0`** | GHA (`workflow_call`); Linux. | **Reference only** — review legal terms before copying; don't invoke external org internal workflows directly. |
| [**`canonical/operator-workflows`**](https://github.com/canonical/operator-workflows) | Domain-segmented collection of public `workflow_call` repos (siblings: `launchpad-actions`, `documentation-workflows`, `data-platform-workflows`). | Standardizes E2E testing, Sphinx docs checks, and charm packing across hundreds of repos; propagates speed fixes via single central PR. | Domain-specific (Juju charms, Sphinx, Launchpad); frequent `secrets: inherit` warrants security scrutiny in untrusted orgs. | **Active** (`~13` stars). | `Apache-2.0` | GHA (`workflow_call`); Ubuntu/Linux. | **High architectural blueprint** — shows permissive domain-split reusable workflow design. |
| [**`super-linter/super-linter`**](https://github.com/super-linter/super-linter) | Containerized GHA action bundling dozens of linters inside `full` and `slim` Docker images. | Drop-in polyglot linting (`YAML`, Bash, Dockerfile, Markdown, JS/TS, Py, Go, `actionlint`); parallel execution; diff-base changed-file mode. | **Common CI bottleneck:** pulling multi-GB `full` image on cold runners wastes `~1–3+ min` *(unverified exact — varies by runner cache)*; no per-linter incremental block cache. | **Active** (`~10.7k` stars, `v9.x`). | `MIT` | GHA Linux w/ Docker; polyglot. | **Frequent optimization target** — switch to `slim`, diff-only, or replace with 2–3 native fast linters (`ruff`/`biome`). |
| [**`oxsecurity/megalinter`**](https://github.com/oxsecurity/megalinter) | Python multiprocessing fork/rewrite of Super-Linter; stack-specific Docker "flavors" or `npx mega-linter-runner --native`. | Concurrent execution (`PARALLEL_PROCESS_NUMBER`), file batching (1 spawn per *N* files), slim flavors; `v10.x` adds agent integrations & fix advisors. | Still incurs Docker pull unless `--native` or narrow flavor; lacks universal incremental caching; **`AGPL-3.0`** copyleft. | **Active** (`~2.7k` stars, `v10.2.0`). | **`AGPL-3.0`** | Multi-CI (GHA, GitLab, Azure, Jenkins, Bitbucket); Docker or `--native`. | **Medium** — prefer narrow flavors or native linters for speed; note `AGPL-3.0` if forking. |
| [**`taiki-e/install-action`**](https://github.com/taiki-e/install-action) | Composite shell action fetching checksum-verified prebuilt binaries from GitHub Releases w/ arch detection. | Installs `cargo-nextest`, `cargo-llvm-cov`, `actionlint`, `zizmor`, `cross`, etc. in **seconds** instead of `2–10+ min` `cargo install` compiles. | Relies on upstream prebuilt binaries for target OS/arch; high release churn (`v2.90.x`) needs Renovate/Dependabot when SHA-pinned. | **Very Active** (`~550+` stars, `v2.90.3`). | `MIT OR Apache-2.0` | GHA Linux (x64/arm64), macOS, Windows. | **Very High** — #1 quick win whenever a workflow runs `cargo install`. |
| [**`jdx/mise-action`**](https://github.com/jdx/mise-action) | GHA action wrapping Rust `mise` (ex-`rtx`) reading `mise.toml` / `.tool-versions` with built-in caching. | Replaces serial chains of `setup-node` + `setup-python` + `setup-go` with **one parallelized, cached setup step**; local/CI parity (`min_version`, `mise_env`). | Requires `mise` adoption; huge multi-SDK bundles can press against 10 GB repo cache cap. | **Active** (`~410+` stars, `v5.5.0`). | `MIT` | GHA Linux/macOS/Win; polyglot (Node, Py, Go, Rust, Ruby, Java, CLIs). | **High** — ideal for polyglot monorepos paying serial toolchain setup overhead. |

---

### 4.3 Test Parallelism, Sharding, Dynamic Queues & Flaky-Test Orchestration

> [!NOTE]
> **Verified Non-Existent / Archived Test-Splitting Aliases:** During `2026-12-06` verification, three widely cited informal slugs were confirmed **absent** as canonical public GitHub repositories: `KnapsackPro/knapsack_pro-pytest` (Knapsack Pro publishes official MIT clients only for Ruby and JS/TS — Python users use `pytest-split`, `captain`, or Knapsack Pro's REST API), `brentjo/junit-splitter`, and `jonabc/jest-shard`. Additionally, `KnapsackPro/knapsack` is **archived**, and `buildkite/test-engine-client` (`bktec`) migrated active CLI development to [`buildkite/bktest`](https://github.com/buildkite/bktest).

#### Cross-Ecosystem Native Runner Capability Matrix

| Ecosystem | Runner / Plugin | Vertical Parallelism | Horizontal Sharding | Split Granularity | Native Changed / TIA | Native Test-Level Retry | Built-In Multi-Shard Merge |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **JS/TS (E2E)** | Playwright | `workers` (processes) | `--shard=x/y` | File (default) or **test** (`fullyParallel`) | No (external) | `retries: N` + `--fail-on-flaky-tests` | Yes (`blob` + `merge-reports`) |
| **JS/TS (Unit)** | Vitest | `--pool` (`forks`/`threads`/`vm*`) | `--shard=x/y` | File | `--changed`, `vitest related` | `retry: N` | Yes (`--reporter=blob` + `--merge-reports`) |
| **JS/TS (Unit)** | Jest | `--maxWorkers` | `--shard=x/y` (v28+) | File | `--onlyChanged`, `--changedSince`, `--findRelatedTests` | `jest.retryTimes(N)` | No (external merge) |
| **Python** | `pytest` + `pytest-xdist` | `-n auto` / `--dist` | Pair w/ `pytest-split` | Test / scope / file / group | Via `pytest-testmon` | Via `pytest-rerunfailures` | No (external JUnit merge) |
| **Python** | `pytest-split` | Pair w/ `xdist` *(read-only!)* | `--splits N --group G` | Test (duration-based) | No | No | Custom JSON merge ([Ex. 3](#example-3-race-free-pytest-split-with-delta-merged-test_durations)) |
| **Rust** | `cargo-nextest` | Process-per-test (`-j`) | `--partition hash:M/N` / `slice:M/N` | Individual test | Filtersets | `--retries N` / TOML profile | No (external JUnit merge) |
| **Go** | `go test` + `gotestsum` | `-p` (pkgs) × `-parallel` (tests) | External pkg/test split | Package / test | Go build/test cache | `gotestsum --rerun-fails=N` | No (external JUnit merge) |
| **JVM** | Gradle | `maxParallelForks` | Develocity Test Dist. | Class (forked JVM) | Incremental tasks / PTS | `test-retry-gradle-plugin` | `test-report-aggregation` |
| **JVM** | Maven Surefire/Failsafe | `forkCount` + `reuseForks` | External JUnit / Develocity | Class / method | Ekstazi / Develocity PTS | `rerunFailingTestsCount` | No (external JUnit merge) |
| **Ruby** | RSpec + `parallel_tests` | `parallel_test -n N` | `--only-group X` | File / runtime log | External | `rspec-retry` / `--only-failures` | No (external merge) |
| **.NET** | `dotnet test` (MTP) | `--max-parallel-test-modules` | External via `--list-tests` | Assembly / class / method | No | `--retry-failed-tests N` | No (external TRX merge) |
| **C++** | CTest / GoogleTest | `ctest --parallel N` | `GTEST_TOTAL_SHARDS` / `INDEX` | Test case (GTest) / binary | No | `ctest --rerun-failed` | No (external merge) |

#### 7-Dimension Evaluation Table — Native Test Runners & Plugins

| Tool / Repository | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**Playwright**](https://github.com/microsoft/playwright) | Multi-process Node runner orchestrating Chromium/Firefox/WebKit; blob reporter emits raw zip event streams. | `--shard`, `fullyParallel: true` (test-level split), `merge-reports` (HTML/JUnit/JSON), fresh-worker `retries`, `--fail-on-flaky-tests`, `trace: 'on-first-retry'`. | **Count-based, not duration-based** sharding (no built-in LPT or dynamic queue); heavy browser binary installs need caching/images. | **Active** (`~90k+` stars, `v1.65.0`/`v1.65.1`, Nov 2026). | `Apache-2.0` | GHA (Linux/macOS/Win); JS/TS primary runner. | **High** — Reporter API, blob streams; pairs w/ Argos CI & Currents.dev. |
| [**Vitest**](https://github.com/vitest-dev/vitest) | Vite-powered runner sharing transform/module graphs; pluggable pools (`forks`, `threads`, `vmThreads`, `vmForks`). | File `--shard`, `--reporter=blob` (outputs in `.vitest/` since v5.0) + `--merge-reports` (incl. coverage), `vitest related --changed`, native ESM/TS, `retry`. | Static file-level split ignores duration/test count; `--changed` needs git history; `vmThreads` has ESM/memory caveats; blob unavailable in watch mode. | **Active** (`~17.7k` stars, `v5.1.2`). | `MIT` | GHA (Linux/macOS/Win); JS/TS (Node, jsdom, happy-dom, browser). | **High** — custom sequencers can implement LPT sharding using cached timings. |
| [**Jest**](https://github.com/jestjs/jest) | Multi-process Node runner (`jest-worker`, `jest-haste-map`, isolated VM contexts, pluggable `TestSequencer`). | `--shard=x/y`, tunable `--maxWorkers` *(avoid cargo-cult `--runInBand` on multi-core CI!)*, `--changedSince`, `--findRelatedTests`, `jest.retryTimes(N)`. | High per-worker V8 memory; no built-in blob merge; rougher ESM than Vitest; no native cross-run JUnit duration balancing. | **Active** (`~45.5k` stars, `v30.5.2`). | `MIT` | GHA (Linux/macOS/Win); JS/TS, React Native. | **High** — `TestSequencer.shard()` / `sort()` allow drop-in LPT balancing. |
| [**`pytest-xdist`**](https://github.com/pytest-dev/pytest-xdist) | Multi-process controller/worker pytest plugin over `execnet`; injects `PYTEST_XDIST_WORKER` (`gw0`..). | `-n auto`, 5 schedulers (`load`, `loadscope`, `loadfile`, `loadgroup`, `worksteal`), crash recovery, remote execution. | Every worker collects full suite; session fixtures run per worker unless locked; **incompatible w/ local SQLite `pytest-testmon`**. | **Active** (`~1.9k` stars, `v3.8.0`). | `MIT` | GHA (Linux/macOS/Win); Python / `pytest` (`~15k` stars, `MIT`). | **High** — composes horizontally with `pytest-split` at read time. |
| [**`pytest-split`**](https://github.com/jerry-git/pytest-split) | Lightweight pytest collection-hook plugin reading/writing flat JSON duration maps (`.test_durations`). | `--splits` / `--group`, `duration_based_chunks` (fixture locality) & `least_duration` (LPT-like, works w/ `pytest-randomly`), `--store-durations` / `--clean-durations`. | Static upfront split; **`--store-durations` write-races across matrix shards & `xdist` workers** — must merge per-shard deltas downstream on default branch. | **Active** (`~330` stars, `v0.10.0`). | `MIT` | GHA (Linux/macOS/Win); Python / `pytest`. | **High** — tiny readable JSON format trivial to merge with Python/`jq`. |
| [**`pytest-rerunfailures`**](https://github.com/pytest-dev/pytest-rerunfailures) | Pytest execution-hook plugin re-running setup/call/teardown on test failure. | `--reruns N --reruns-delay S`, `@pytest.mark.flaky`, `--only-rerun` / `--rerun-except` regex filters, JUnit logging. | Runs in same worker (cannot isolate segfaults/crashes); incompatible w/ stateful non-idempotent tests. | **Active** (`~487` stars, `v16.7`, Sept 2026). | **`MPL-2.0`** *(file-level copyleft)* | GHA (Linux/macOS/Win); Python / `pytest` + `xdist`. | **Medium–High** — drop-in flake suppression; pair w/ JUnit flake tracking. |
| [**`cargo-nextest`**](https://github.com/nextest-rs/nextest) | Rust CLI (`tokio` async supervisor) executing **each test in its own OS process** across all workspace binaries; `.tar.zst` archives. | Up to **3× faster** than `cargo test` *(project benchmark)*; `--archive-file` build-once (no `rustc`/`cargo` on test runners!); `--partition hash:` / `slice:`; retries, test-groups, leak detection. | **Does NOT run Rust doctests** (run `cargo test --doc` separately); process spawn overhead on Windows / micro-unit suites; count/hash split only. | **Active** (`~3.4k+` stars, `0.9.152+`, attested binaries). | `Apache-2.0 OR MIT` | GHA (Linux x64/arm64, macOS, Win); fast install via `taiki-e/install-action@v2`. | **Very High** — gold standard for Rust CI; pairs w/ `upload-artifact@v7` `archive: false`. |
| [**`gotestsum`**](https://github.com/gotestyourself/gotestsum) | Single Go binary consuming `go test -json` event streams and re-invoking `go test -run` on failures. | Clean CI logs, JUnit XML (`--junitfile`), `--rerun-fails=N`, `--rerun-fails-max-failures`, **`--rerun-fails-abort-on-data-race`**, `--raw-command`. | No built-in multi-machine sharding; watch `go test` `-p × -parallel` concurrency multiplication; subtest/stateful `TestMain` caveats. | **Active** (`~2.7k+` stars, `v1.12`/`v1.13` line, exact patch `unverified`). | `Apache-2.0` | GHA (Linux/macOS/Win); Go toolchain. | **High** — feeds JUnit XML directly into timing splitters & flake trackers. |
| [**Gradle**](https://github.com/gradle/gradle) + [**`test-retry-gradle-plugin`**](https://github.com/gradle/test-retry-gradle-plugin) | Daemonized JVM build tool executing `Test` tasks across forked worker JVMs over local sockets. | `maxParallelForks`, `forkEvery`, `--parallel`, `test-report-aggregation`, selective retries (`maxRetries`, `maxFailures`, `failOnPassedAfterRetry`). | No free OSS multi-machine test distribution (needs Develocity or external JUnit splitter); watch JVM heap sizing on **8 GB** private runners. | **Active** (retry plugin `~268` stars, `v1.6.6`, Sept 2026). | `Apache-2.0` *(Develocity proprietary)* | GHA (Linux/macOS/Win); Java/Kotlin/Groovy/Scala. | **High** — combine w/ JUnit 5 parallel execution & Gradle cache (§4.7). |
| [**Apache Maven Surefire / Failsafe**](https://github.com/apache/maven-surefire) | Standard ASF Maven lifecycle plugins spawning isolated worker JVMs via booter JARs. | `forkCount` (`1C`/`0.5C`), `reuseForks=true` (amortizes Spring boot), built-in `rerunFailingTestsCount`, `-Dtest=` selectors, JUnit XML. | No native cross-machine sharding; watch `mvn -T × forkCount` multiplication; `reuseForks=false` imposes heavy cold-start penalty. | **Active** (core ASF; GitHub mirror stars `unverified`). | `Apache-2.0` | GHA (Linux/macOS/Win); JVM (JUnit 4/5, TestNG). | **High** — integrates cleanly w/ external JUnit XML splitters & Develocity. |
| [**`grosser/parallel_tests`**](https://github.com/grosser/parallel_tests) | Multi-process Ruby CLI wrapper injecting `TEST_ENV_NUMBER` for per-worker DBs. | Local vertical splitting (`-n`), horizontal group slicing (`--only-group`), `--runtime-log` balancing, Rails DB setup helpers. | Static upfront grouping (vulnerable to stragglers vs. `ci-queue` / `rspecq`); needs per-worker Rails DBs. | **Active** (`~3.5k` stars, RubyGems `v5.8.0`, Sept 2026). | `MIT` | GHA (Linux/macOS); Ruby (RSpec, Minitest, Cucumber, Spinach). | **High** — standard baseline before moving to dynamic Redis queues. |
| [**Microsoft.Testing.Platform**](https://github.com/microsoft/testfx) | Lean standalone executable .NET testing platform (.NET 10+ SDK) succeeding legacy VSTest. | `--max-parallel-test-modules`, `--retry-failed-tests` extension, `--list-tests` discovery, NativeAOT support, no fragile `.runsettings`. | No built-in cross-runner duration sharding; migrating legacy VSTest requires explicit opt-in & flag updates. | **Active** (`~1.1k` stars, Microsoft-backed). | `MIT` | GHA (Linux/macOS/Win); .NET (MSTest, NUnit, xUnit v3, TUnit). | **High** — clean `--list-tests` protocol for generic CI sharders. |
| [**GoogleTest**](https://github.com/google/googletest) & CTest | Compiled C++ test framework w/ env-var modulo sharding + CMake CTest process driver. | Zero-dep `GTEST_TOTAL_SHARDS` / `GTEST_SHARD_INDEX` (0-based), `ctest -j`, `--rerun-failed`, `--schedule-random`, `CTestCostData.txt`. | Count-based sharding (ignores duration skew); must build C++ binaries once & ship as artifacts to avoid rebuilding per shard. | **Active** (`~38k–40k+` stars). | `BSD-3-Clause` | GHA (Linux/macOS/Win); C/C++ (CMake, Bazel, Meson). | **High** — cache `CTestCostData.txt` or feed GTest XML to LPT splitters. |

#### 7-Dimension Evaluation Table — Dedicated Dynamic Queues, Timing Splitters & Retry Wrappers

| Tool / Platform | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**`Shopify/ci-queue`**](https://github.com/Shopify/ci-queue) | Distributed dynamic test queue (Ruby + multi-runner integrations); leader election over Redis (`allkeys-lru`). | Test-level dynamic balancing, heartbeat/lease recovery for dead workers, **cross-worker requeue** of flakes, order-leak reporting. | Requires reachable shared **Redis** instance across matrix runners (TLS/auth/ops overhead); strongest in Ruby. | **Active** (`~240+` stars; exact tag `unverified`). | `MIT` | CI-agnostic (GHA, Buildkite w/ shared Redis); Linux/macOS; primary Ruby. | **High** — battle-tested on Shopify's 170,000+ test monolith. |
| [**`rwx-research/abq`**](https://github.com/rwx-research/abq) | Universal dynamic test-queue coordinator written in **Rust** over TCP + native runner adapters. | Individual test-level balancing, **deterministic worker sequence replay** (debugs state pollution!), standalone or w/ RWX Cloud & Captain. | Needs network reachability between queue coordinator and GHA runners; requires framework-specific native adapter. | **Active** (`~110` stars; exact tag `unverified`). | `MIT` | GHA, RWX (ex-Mint), Buildkite, CircleCI, GitLab; Linux/macOS. | **High** — open native-runner protocol supports custom language adapters. |
| [**`skroutz/rspecq`**](https://github.com/skroutz/rspecq) | Redis-backed dynamic test queue & aggregated reporter built for RSpec. | Dynamic RSpec example balancing via Redis, slowest-first scheduling, failed example requeue, unified reporter. | Ruby/RSpec only; requires shared Redis accessible by all CI runners. | **Active** (`~176` stars, git tags; last commit `unverified`). | `MIT` | GHA (w/ external Redis), Buildkite, Jenkins; Ruby/RSpec. | **Medium** — strong drop-in for RSpec shops with existing Redis. |
| [**`sorry-cypress/sorry-cypress`**](https://github.com/sorry-cypress/sorry-cypress) | Self-hosted Cypress Cloud alternative (director, GraphQL, UI, MongoDB, S3/MinIO). | Free self-hosted Cypress parallelization, dynamic spec balancing, video/screenshot hosting, PR checks. | **Cypress v12.6+ / v13+ block 3rd-party dashboards** (`cypress-cloud`); Cypress-only; slower release cadence as focus shifted to Currents.dev. | **Active (slowed)** (`~2.8k` stars). | `MIT` | Self-hosted Docker/K8s/AWS + GHA; legacy/compatible Cypress only. | **Low** for greenfield (prefer Playwright); medium for pinned Cypress. |
| [**`rwx-research/captain`**](https://github.com/rwx-research/captain) | Language-agnostic CLI wrapper parsing ~15 test frameworks; standalone OSS or RWX Cloud connected. | Timing-based `captain partition`, targeted test-level `captain run` retries, flaky detection & **non-blocking quarantine**. | Standalone OSS uses static local timing files (caller handles caching); dashboards/managed quarantine need RWX Cloud. | **Active** (`~102` stars, 80+ releases through 2025–2026). | `MIT` *(RWX Cloud SaaS)* | GHA (`--index`/`--total`), RWX, CircleCI, Buildkite, GitLab; ~15 frameworks. | **Very High** — best unified OSS CLI for polyglot partition + retry + quarantine. |
| [**`r7kamura/split-tests-by-timings`**](https://github.com/r7kamura/split-tests-by-timings) | CircleCI-inspired GHA action parsing historical JUnit XML reports against a glob. | Language-agnostic static timing split + cold-start fallback; outputs space-separated file list. | Static file split only; caller must persist JUnit XML via `actions/cache`; small single-maintainer repo (`v0.x`). | **Maintained / Low-churn** (`~43` stars, `v0.5.0`, date `unverified`). | `MIT` | GHA; lang-agnostic (requires JUnit XML w/ file attrs). | **Medium** — SHA-pin or easily vendor given small codebase. |
| [**`scruplelesswizard/split-tests`**](https://github.com/scruplelesswizard/split-tests) | Composite GHA action splitting test paths by file count, line count, or JUnit XML durations. | Multi-mode language-agnostic splitting for matrix consumption. | Small community; **no standard root `LICENSE` displayed** (default copyright — do not copy/vendor without verifying!). | **Niche / Low-churn** (`~34` stars, `@v1`, date `unverified`). | **Unverified / No root `LICENSE`** *(default copyright)* | GHA; pytest, RSpec, Jest, Go. | **Low until license verified** — prefer `r7kamura` or `captain`. |
| [**`donnerbart/split-tests-java-action`**](https://github.com/donnerbart/split-tests-java-action) | JVM-focused GHA action reading Java JUnit XML logs to emit balanced JSON test-class matrices. | Dynamic matrix JSON for Maven Surefire/Failsafe and Gradle integration suites. | Tiny user base (`~0–few` stars); git-branch timing storage pollutes history; **no standard root `LICENSE` displayed** (default copyright). | **Niche** (`~0–few` stars, `v1.0.35`). | **Unverified / No root `LICENSE`** *(default copyright)* | GHA; Java/JVM (Maven, Gradle). | **Low** — avoid vendoring without author license clarification. |
| [**`KnapsackPro/knapsack`**](https://github.com/KnapsackPro/knapsack) | Legacy static Ruby gem allocating tests from a committed JSON timing report. | Basic static Ruby time-based splitting without API access. | **ARCHIVED / unmaintained**; manual report updates; no dynamic queue mode. | **ARCHIVED** (late 2024; stars `unverified`). | `MIT` *(historical)* | Legacy Ruby (RSpec/Minitest/Cucumber). | **None** — use `parallel_tests`, `ci-queue`, or `knapsack_pro-ruby`. |
| **Knapsack Pro** ([Ruby](https://github.com/KnapsackPro/knapsack_pro-ruby) / [JS](https://github.com/KnapsackPro/knapsack-pro-js)) | Thin OSS wrapper clients talking to proprietary hosted scheduling API (with local fallback mode). | **Queue Mode** (dynamic slowest-first batches absorbing jitter/retries) + Regular Mode (static); RSpec split-by-example. | Paid SaaS for private repos; **no official `knapsack_pro-pytest` repo** (Python must call REST API directly). | **Active** (`~152` stars Ruby / `~6` stars newer JS monorepo). | `MIT` clients / Proprietary SaaS | All major CIs incl. GHA; Ruby & JS/TS (Jest, Vitest, Playwright, Cypress). | **High** for zero-ops dynamic Queue Mode. |
| **Buildkite Test Engine** ([`buildkite/bktest`](https://github.com/buildkite/bktest) & legacy [`test-engine-client`](https://github.com/buildkite/test-engine-client)) | Unified Go/multi-lang client monorepo (`bktest`, replacing `bktec`) + collectors → Buildkite SaaS. | Historical-timing dynamic splitting, auto retries, muting/skipping known flaky/broken tests, reliability dashboards. | Proprietary SaaS backend tuned for Buildkite Pipelines (GHA requires API/webhook wiring). | **Active** (`v3.7.0` line; `bktest` stars `unverified`). | `MIT` client / Proprietary SaaS | Buildkite primary; usable on GHA via CLI/API; 10+ lang collectors. | **High** — modular collector/orchestrator client design. |
| [**Currents.dev**](https://currents.dev/) | Commercial SaaS E2E control plane + lightweight Playwright/Cypress SDKs/reporters. | Dynamic historical-duration balancing, selective retry, centralized trace/video viewer, AI triage; claims `30%–50%+` duration savings *(vendor)*. | Closed-source SaaS (per-test/seat pricing); browser E2E only (Playwright/Cypress), not unit tests across Py/Go/Rust/JVM. | **Active** (by `sorry-cypress` creator ecosystem). | Proprietary SaaS *(some `Apache-2.0` helpers)* | GHA (first-class App), GitLab, CircleCI, Buildkite; Playwright & Cypress. | **High** if outsourcing Playwright dynamic sharding & trace hosting. |
| [**Argos CI**](https://github.com/argos-ci/argos) | Open-source visual regression platform w/ `@argos-ci/playwright` SDK & CLI. | **Shard-aware visual report aggregator** — parallel shards upload independently without artifact merge bottlenecks. | Visual regression only — does **not** split or balance test durations (pair w/ Playwright `--shard`). | **Active** (`~670+` stars). | `MIT` *(optional Cloud SaaS)* | GHA; Playwright, Cypress, Storybook, WebdriverIO. | **High** — self-hostable complement to sharded Playwright suites. |
| [**`nick-fields/retry`**](https://github.com/nick-fields/retry) | GHA action wrapping an arbitrary shell `command:` string in a retry loop. | `max_attempts`, `timeout_minutes`, `retry_wait_seconds` for **infrastructure/network steps** (`npm ci`, `docker pull`, API 502s). | **Coarse step-level granularity:** if 1 of 500 tests fails, re-runs **all 500 (100% compute waste!)** and hides which test flaked. Watch shell injection in `command:`. | **Active** (`~570+` stars, `v3.0.2`, `v4` pre). | `MIT` | GHA (Linux/macOS/Win); shell-agnostic. | **Infra steps ONLY** — never use as primary retry wrapper for test suites. |

*(Cross-reference: See **Trunk Flaky Tests** in [§4.1](#41-profiling-observability-telemetry--static-analysis-tools) for exit-code quarantine across JUnit/BEP/XCResult.)*

---

### 4.4 Selective Testing & Test Impact Analysis (TIA / PTS)

| Tool / Platform | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**`pytest-testmon`**](https://github.com/tarpas/pytest-testmon) | Pytest plugin wrapping `coverage.py` per-test dynamic contexts + AST block checksums in SQLite (`.testmondata`) or hosted `testmon.net`. | Fine-grained function/block-level change selection without static over-selection; detects package/env shifts. | Tracing overhead on baseline; misses non-Python assets (SQL migrations, templates, env vars); **SQLite locks/corrupts under `pytest-xdist` concurrent writes** (run serial on PRs or use `testmon.net`). | **Active** (`~1,000` stars, `v2.2.0`). | `MIT` *(optional `testmon.net` SaaS)* | GHA (Linux/macOS/Win); Python / `pytest`. | **High** — cache `.testmondata` on `main` for read-only PR selection; pair w/ full merge-queue suite. |
| [**CloudBees Smart Tests**](https://www.cloudbees.com/capabilities/smart-tests) *(ex-Launchable)* | SaaS ML/LLM Predictive Test Selection (founded by K. Kawaguchi & H. Singh; acquired by CloudBees); CLI sends commit metadata + JUnit results. | Risk-ranked subset curves (`confidence`/`time` targets), log failure clustering, flaky insights; vendor reports up to `90%` test reduction. | Cold-start training period; probabilistic (needs full merge-queue/nightly safety net); enterprise sales / AWS Marketplace pricing (no fixed self-serve rate). | **Active** (CloudBees DevSecOps suite). | Proprietary SaaS *(verify current CLI license; hist. `Apache-2.0`)* | All major CIs incl. GHA; multi-lang (pytest, Maven/Gradle, Jest, Cypress, Go, CTest, mobile, Bazel). | **High** for large enterprises with slow cross-service/E2E suites where static graphs fail. |
| [**Codecov ATS**](https://github.com/codecov/codecov-ats) | Sentry/Codecov coverage-backed TIA querying per-test coverage graph → `tests_to_run`/`tests_to_skip`. *(Test Analytics merged in `codecov-action`.)* | Reuses existing coverage pipelines for selection; separates flaky vs. deterministic failures; patch coverage checks. | **Beta / early maturity**; narrow verified footprint (primarily Python/pytest on Linux/macOS); per-test coverage adds baseline overhead. | **Active — Beta** (`~4` stars; Test Analytics is GA). | `MIT` action / Proprietary SaaS *(OSS free tier)* | GHA; ATS focused on Python/pytest (Linux/macOS); Analytics is lang-agnostic (JUnit XML). | **Medium** — evaluate maturity vs. `pytest-testmon` or Datadog ITR before gating PRs. |
| [**Datadog Test Optimization (ITR)**](https://docs.datadoghq.com/tests/) | SaaS observability-integrated TIA using `dd-trace` language tracers recording per-test coverage + spans + git diff. | **Intelligent Test Runner**, Auto Test Retries, **Early Flake Detection** (re-runs new tests `N×`), Flaky lifecycle (`Active`/`Quarantined`/`Disabled`/`Fixed`). | Per-committer commercial SaaS cost (cross-ref §4.1); tracer runtime overhead; Datadog ecosystem lock-in. | **Active** (flagship CI Visibility product). | Proprietary SaaS *(OSS tracers: `Apache-2.0`/`BSD-3-Clause`)* | GHA (Linux/macOS/Win); JS/TS, Py, Java/Kotlin, .NET, Ruby, Go, Swift. | **High** if already licensed for Datadog APM / CI Visibility. |
| [**Gradle Develocity PTS & Test Dist.**](https://docs.gradle.com/develocity/) *(cross-ref §4.1 & §4.7)* | Central Develocity server receiving Build Scans; ML PTS model + elastic remote Test Distribution agents. | Pre-rollout **PTS Simulator** (back-tests weeks of scans), `Conservative`/`Standard`/`Fast` profiles, **Relevant (PR) + Remaining (post-merge)** dual modes, remote distribution. | High enterprise license cost; requires Develocity server + agent pools; primarily JVM (Gradle/Maven). | **Active** (Gradle, Inc.). | Proprietary Commercial | GHA (hosted/self-hosted); Gradle & Maven. | **High** for large JVM enterprises; reuse the *Relevant + Remaining* safety pattern anywhere. |
| [**Ekstazi**](http://ekstazi.org/) | Lightweight JVM bytecode instrumentation agent tracking dynamic **`.class` file-level** dependencies per test class (UT Austin / UIUC research). | Skips test classes whose transitively loaded `.class` checksums didn't change; lower overhead than line-level tracing. | Research heritage (slower velocity); misses external state (DB schemas, HTTP, configs); verify JDK 17/21+ support; **exact root `LICENSE` SPDX unverified**. | **Mature / Low-activity research tool**. | **Unverified SPDX** *(hist. permissive — verify before use)* | Linux/macOS/Win; Java/JVM (Maven, Ant, JUnit). | **Medium** — wait for SPDX/JDK verification; strong architectural proof for file/class-level RTS. |

---

### 4.5 Native & Ecosystem Dependency/Compiler Caching & External Cache Backends

#### 7-Dimension Evaluation Table — Native & Ecosystem Caching Actions / Compiler Caches

| Tool / Action | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**`actions/cache`**](https://github.com/actions/cache) (`@v6`) | Node 24 TypeScript (ESM in v6) → `@actions/cache` → Twirp RPC (`ACTIONS_RESULTS_URL`) + Azure Blob SAS multipart + `tar`/`zstd`. | Exact & prefix (`restore-keys`), split `restore`/`save`, `lookup-only`, `save-always`, `fail-on-cache-miss`, `enableCrossOsArchive`, `upload-chunk-size`, honors mid-2026 `cache-mode`. | 10 GB free repo cap (overage `~$0.07/GB-mo`); **10 GB single-entry limit**; 7d default idle TTL; immutable keys (no CDC delta); `~50–100 MB/s` Azure Blob throughput; no built-in cryptographic signing. | **Active** (`~5.6k+` stars; `v6.1.0`, `v5.1.0`, `v4.3.0`). | `MIT` | GHA Linux/macOS/Win (x64 & ARM64); runner `>= v2.327.1` for v5/v6. | **High** — underpins `setup-*` actions; redirectable to self-hosted Twirp v2 servers. |
| [**`actions/setup-node`**](https://github.com/actions/setup-node) (`@v7`) | Official Node.js installer hooking `@actions/cache` for package manager download stores (not `node_modules`). | `cache: 'npm' \| 'yarn' \| 'pnpm'`, monorepo `cache-dependency-path`, auto store discovery. **`v6+` narrowed implicit auto-caching to `npm` only** (vs. `v5` all three); disable w/ `package-manager-cache: false`. | Does not skip `npm ci` / `pnpm install`; requires `pnpm` installed first for `cache: 'pnpm'`; writes on miss unless job sets `cache-mode: read`. | **Active** (`~5.0k+` stars; `v7.2.0`, Dec 2026). | `MIT` | GHA Linux/macOS/Win; npm, Yarn, pnpm. | **Standard baseline** — combine w/ `pnpm/action-setup@v6` or split `cache/restore` for read-only PRs. |
| [**`pnpm/action-setup`**](https://github.com/pnpm/action-setup) (`@v6`) *(+ `pnpm/setup`)* | Official action provisioning `pnpm` (honoring `packageManager` in `package.json`); companion **`pnpm/setup`** targets pnpm v11+. | Content-addressable hard-linked store installs + strict `--frozen-lockfile`, eliminating duplicated `node_modules` across workspaces. | Must run *before* `setup-node@v7` when using `cache: 'pnpm'`; **never double-cache both `node_modules` and pnpm store**. | **Active** (`~1.3k` stars; **`v6.1.1`**, Nov 3, 2026). | `MIT` | GHA Linux/macOS/Win; Node.js / JS / TS. | **High** — standardized JS/TS monorepo setup action. |
| [**`astral-sh/setup-uv`**](https://github.com/astral-sh/setup-uv) *(dedup T1+T3)* | TypeScript GHA action downloading checksum-verified Rust `uv` binary + optional `UV_CACHE_DIR` caching w/ post-job `uv cache prune --ci`. | `enable-cache: auto\|true\|false`, `prune-cache: true` (drops easily re-downloaded prebuilt wheels while preserving compiled sdists!), `uv sync --locked` hard-link installs. *(10–100× claims are vendor-benchmarked.)* | **NO floating major/minor tags since `v8.0.0` (Mar 2026)!** `@v10` fails (`Unable to resolve action`); must pin exact semver (`@v10.4.2`) or commit SHA (`1db35dd...` = `v10.4.0`). Leaving `prune-cache: false` bloats caches w/ ML wheels. | **Very Active** (`~920–1k+` stars; `v10.4.2`). | `MIT` *(`uv`: `MIT OR Apache-2.0`)* | GHA Linux (x64/arm64), macOS, Win; Python. | **Very High** — highest-leverage Python CI optimization; exemplary pinning policy. |
| [**`actions/setup-python`**](https://github.com/actions/setup-python) (`@v7`) | Official CPython/PyPy/GraalPy installer + `@actions/cache` for `pip`, `pipenv`, `poetry` wheel/HTTP caches. | Single-line `cache: 'pip' \| 'pipenv' \| 'poetry'`, multi-file `cache-dependency-path`. | Caches download archives rather than installed envs (`pip` still resolves/unpacks); no auto-pruning; no native `uv` support. | **Active** (`~2.3k+` stars; `v7.1.0+`). | `MIT` | GHA Linux/macOS/Win; Python (legacy pip/poetry). | **Baseline** — migrating installer to `uv` generally outperforms tuning `pip` cache alone. |
| [**`actions/setup-go`**](https://github.com/actions/setup-go) (`@v7`) | Official Go toolchain installer caching **both** `GOMODCACHE` and `GOCACHE` via `@actions/cache`. | Zero-config caching enabled automatically when `go.sum` exists; monorepo `cache-dependency-path`. | Keying `GOCACHE` strictly on `go.sum` freezes compiled objects once an exact `go.sum` hit exists (immutable GHA keys); large repos can exceed native compile speed. | **Active** (`~1.8k+` stars; `@v7` ESM). | `MIT` | GHA Linux/macOS/Win; Go. | **Strong default** — huge repos should consider `cache: false` + Go 1.24+ `GOCACHEPROG` remote cache. |
| [**`actions/setup-java`**](https://github.com/actions/setup-java) (`@v6`) | Official multi-vendor JDK installer + `@actions/cache` wrapper for Maven (`~/.m2`), Gradle (`~/.gradle`), sbt. | Temurin/Corretto/Zulu/GraalVM provisioning + `cache: 'maven' \| 'gradle' \| 'sbt'`; opt-in `problem-matcher` (`v6.3.0+`). | **No `@v7` release exists.** Naive whole-directory Gradle caching includes lock files (use `gradle/actions/setup-gradle@v6` instead); mixes Maven snapshots & immutable deps. | **Active** (`~2.0k+` stars; `@v6` ESM, `v6.3.0+`). | `MIT` | GHA Linux/macOS/Win; JVM (Java/Kotlin/Scala). | **Good default for Maven/sbt**; pair w/ `setup-gradle` for Gradle. |
| [**`gradle/actions`**](https://github.com/gradle/actions) (`setup-gradle@v6`) *(dedup T1+T3)* | Official Gradle suite (succeeds `gradle-build-action`). `v6` splits MIT core from proprietary `gradle-actions-caching` engine. | Separates immutable Maven Central jars from wrapper, local build cache & configuration cache; `cache-read-only: true`; encryption; Develocity Build Scan summaries + OIDC; **`cache-provider: enhanced\|basic`**. | **Split licensing alert (`v6`+):** default `enhanced` engine is **proprietary** (free public; free preview private). `v6.1.0` added **Safe Harbor clause** + 100% MIT `cache-provider: basic` (less efficient). | **Active** (`~339–359` stars; `@v6`, `v6.1.0+`, exact patch `unverified`). | **Split:** `MIT` core & `basic` + **Proprietary** `enhanced` | GHA Linux/macOS/Win; Gradle/JVM/Android/Kotlin. | **High** — strictly superior to `setup-java` for Gradle; **always flag v6 license on private repos**. |
| [**`Swatinem/rust-cache`**](https://github.com/Swatinem/rust-cache) (`@v2`) *(dedup T1+T3)* | TypeScript GHA action running `cargo metadata` + smart pruning before `@actions/cache`. | Caches registry index, `.crate` archives (*excludes* unpacked `src/`), git deps & **pruned `target/`**; `shared-key`, `save-if`, `cache-on-failure`, `workspaces`. | Directory tarball granularity (`target/` `>2–5 GB` strains 10 GB cap & transfer time); no dev-laptop sharing; **`LGPL-3.0`** copyleft license. | **Active** (`~2.0k+` stars; `v2.9.3`). | **`LGPL-3.0`** | GHA Linux/macOS/Win; Rust / Cargo workspaces. | **Default Rust choice** — invoke as action (note `LGPL-3.0` if modifying/vendoring source). |
| [**`mozilla/sccache`**](https://github.com/mozilla/sccache) & [**`sccache-action`**](https://github.com/mozilla-actions/sccache-action) | Rust client-server compiler wrapper (`RUSTC_WRAPPER=sccache`) hashing preprocessed inputs + compiler + flags → remote store. | Per-compilation-unit (`.o`, `.rlib`) caching across branches, matrices, CI & laptops; S3/GCS/Azure/Redis/WebDAV/GHA (OpenDAL); `sccache-dist`. | Requires `CARGO_INCREMENTAL=0`; skips some proc-macros & final linking; **`SCCACHE_GHA_ENABLED=true` spawns hundreds of small GHA entries** (RTT + LRU thrashing — prefer S3/R2/GCS!). | **Active** (`~8.0k` / `~210+` stars; `v0.19`–`v0.20.1` / action `v0.0.11`). | `Apache-2.0` | Cross-OS; GHA + any CI + local; Rust, C, C++, CUDA, MSVC. | **High** for large Rust/C++ matrices backed by S3/R2/GCS. |
| [**`hendrikmuhs/ccache-action`**](https://github.com/hendrikmuhs/ccache-action) (`@v1`) | Thin GHA wrapper configuring `ccache` (or `sccache`) + rolling timestamped `@actions/cache` tarball + hit-rate stats. | Supports C/C++/CUDA, `max-size` eviction cap, `append-timestamp`, `save` toggle for read-only PRs, MSVC/MSYS2/macOS/Linux. | Timestamped rolling keys create a **new entry every run** (fast quota burn unless `save:` gated to `main` & `max-size` bounded); single-tarball granularity. | **Active / stable** (`~189+` stars; `v1.2.x`). | `MIT` | GHA Linux/macOS/Win; CMake/Meson/Make/Ninja. | **Easy drop-in** for small/medium C/C++ repos without S3. |
| [**`ruby/setup-ruby`**](https://github.com/ruby/setup-ruby) (`@v1`) | Official Ruby team action downloading prebuilt Ruby + running `bundle install` + `@actions/cache` on `vendor/bundle`. | One-line `bundler-cache: true`; hashes Ruby ABI, OS, `Gemfile.lock`, platform; skips native C-extension recompiles on exact hits. | Compiled gems couple keys tightly to OS glibc/OpenSSL patch versions; larger archives than raw download caches on huge Rails apps. | **Active** (`~1.0k+` stars; `@v1`). | `MIT` | GHA Linux/macOS/Win; CRuby, JRuby, TruffleRuby. | **Gold standard** for Ruby CI — preferred over manual `actions/cache`. |
| [**`cachix/cachix-action`**](https://github.com/cachix/cachix-action) | Official action connecting Nix on GHA to Cachix managed (or S3-backed) binary cache (`.nar` + `.narinfo`). | Async `cachix watch-exec` streaming; bypasses 10 GB GHA cap & 7d TTL; cryptographically signed closures shared w/ laptops; read-only on fork PRs without token. | Requires Nix adoption; commercial storage tiers for private caches beyond free allowances; WAN upload speeds bound saves. | **Active** (`~340+` stars; `@v17`–`@v18`). | `Apache-2.0` | GHA Linux/macOS (requires Nix installed). | **Essential** for Nix CI (see Supabase case study, §7). |

#### External & Drop-In Cache Backends — Throughput Comparison *(with Provenance Separation)*

| Backend / Provider | Storage Architecture | YAML Changes? | Reported Throughput / Latency | Benchmark Source Type | Storage Cap |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **GitHub Native (Azure Blob, v2)** | Twirp RPC + Azure Blob SAS (`tar+zstd`) | None (baseline) | **`~50–100 MB/s`**; 1 GB `~10–20+ s`; 4 GB restore **`~30–33 s`** | 3rd-party suites *(RunsOn, Avrea)* | 10 GB free; `~$0.07/GB-mo` above |
| **RunsOn (`runs-on/cache` & Magic Cache)** | In-VPC AWS S3 via S3 Gateway Endpoint | Magic Cache: **none** (`extras=s3-cache`) | **`200–300+ MiB/s`** upload & download | Vendor-published *(RunsOn)* | Unlimited (S3 lifecycle) |
| **WarpBuild (`WarpCache`)** | Edge-accelerated distributed cache w/ parallel fetch | None on WarpBuild runners | **`~200 MB/s`** *(vendor)*; 4 GB restore **`~8–23 s`** *(RunsOn suite)* | Mixed: Vendor / 3rd-party suite | Unlimited (tier-based) |
| **Blacksmith** | Bare-metal/microVM co-located cache | None on Blacksmith runners | 4 GB restore **`~8–13 s`**; up to **`~260+ MiB/s`** (M4 Pro) | 3rd-party suites *(RunsOn, Avrea, TechCompare)* | Managed per plan |
| **Namespace Cache Volumes** | **Local NVMe** w/ instant CoW snapshot forking | Declare volume mount / proxy | Initial 4 GB **`~16–18 s`** *(3rd-party)*; warm CoW: **multi-GB/s NVMe** *(vendor docs)* | Mixed: 3rd-party / Vendor arch. | Managed NVMe quotas |
| **Depot Cache (Storage V2 / Metal)** | Dedicated **NVMe SSD + Ceph** + RAM disk (up to `12.5 Gbps`) | `depot/use-action` or Depot runners | Multi-× over EBS *(no standardized indep. MB/s verified)* | Vendor-published *(Depot blog)* | Managed per plan |
| [**`falcondev-oss/github-actions-cache-server`**](https://github.com/falcondev-oss/github-actions-cache-server) | Self-hosted Rust Twirp v2 → S3/GCS/Azure/disk | **None** (runner env URL) | Same-region object store / NIC bound | Architecture-bound | Unlimited (self-managed) |

*(Note: RunsOn and Avrea are themselves runner vendors operating public cross-provider benchmark harnesses; treat cross-vendor comparisons accordingly.)*

#### 7-Dimension Evaluation Table — Standalone External Cache Backends & Libraries

*(Full runner-platform 7-dimension evaluations for **RunsOn**, **WarpBuild**, **Blacksmith**, **Namespace**, and **Depot** live in [§4.9](#49-runner-orchestrators--managed-faster-runner-platforms) to avoid duplication.)*

| Project | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**`falcondev-oss/github-actions-cache-server`**](https://github.com/falcondev-oss/github-actions-cache-server) | Self-hosted **Rust** server implementing GitHub's **Twirp v2** API (`ACTIONS_RESULTS_URL`) + SQLite/PG/MySQL + S3/GCS/Azure/FS. | Zero workflow YAML changes; accelerates `actions/cache`, all `setup-*`, `rust-cache`, `sccache`, BuildKit `type=gha`; multi-arch Docker + Helm chart. | **Self-hosted runners only**; operators manage TLS, HA, backups, token auth, and cleanup. | **Active** (`~475+` stars, `v10+` line). | `MIT` | K8s (ARC), VM, bare-metal self-hosted runners; cloud-agnostic. | **Top OSS choice** for self-hosted / ARC fleets wanting fast unbounded caching. |
| [**`runs-on/cache`**](https://github.com/runs-on/cache) *(legacy)* & Magic Cache *(cross-ref §4.9)* | Legacy S3 fork of `actions/cache`; succeeded by **Magic Cache** EC2 proxy routing over AWS S3 Gateway Endpoint (zero NAT fee). | `200–300+ MiB/s` VPC-local transfers; bypasses 10 GB repo cap via S3 lifecycle; Magic Cache requires zero YAML edits. | `runs-on/cache` marked **legacy**; Magic Cache tied to RunsOn AWS EC2 runners. | Legacy (`~144` stars); Magic Cache active in RunsOn. | `MIT` (`runs-on/cache`); platform split *(see §4.9)* | Self-hosted AWS EC2 w/ IAM S3 access (Linux/Win). | Outside RunsOn, prefer `falcondev-oss` for native Twirp v2 compatibility. |
| [**BoringCache**](https://boringcache.com) ([`boringcache/one`](https://github.com/boringcache/one)) | Decoupled control plane + direct runner-to-object-storage signed URLs using **content-defined chunking (CDC)**. | Single `.boringcache.toml` for Cargo, sccache, Bazel, Gradle, Nx, Turbo, Docker; **OIDC (`id-token: write`)**; **`trust-policy: auto`** (read-only on untrusted PRs). | Very new entrant (launched late 2026 by BoringTech Ltd); smaller track record; stars `unverified`; commercial storage plane. | **Early / Active** (late 2026; stars `unverified`). | `MIT` action / Proprietary SaaS | GHA, local dev, coding agents, multi-CI. | Strong blueprint for CDC caching + OIDC trust boundaries; monitor maturity. |
| [**Depot Cache**](https://depot.dev) ([`depot/use-action`](https://github.com/depot/use-action)) *(cross-ref §4.9)* | Storage V2 / Metal: host-local **NVMe + Ceph** distributed block + RAM disk; intercepts `ACTIONS_CACHE_URL` / Buildx. | Persistent BuildKit cache (keeps `RUN --mount=type=cache` warm!), native multi-arch (`amd64`+`arm64`) without QEMU, up to `12.5 Gbps`. | Proprietary hosted SaaS (BYOC on higher tiers); per-minute/storage subscription fees. | **Active** commercial platform. | Proprietary SaaS *(verify wrapper repo licenses)* | GHA, GitLab, Buildkite, local CLI via Buildx plugin. | **High drop-in ROI** for Docker-heavy CI hitting `type=gha` eviction or QEMU latency. |
| [**`tonistiigi/go-actions-cache`**](https://github.com/tonistiigi/go-actions-cache) | Low-level Go client library implementing GitHub Actions Cache API (incl. v2 `ACTIONS_RESULTS_URL`), embedded in Moby BuildKit. | Powers BuildKit `--cache-from/to type=gha`; handles `ACTIONS_RUNTIME_TOKEN`, chunking, OCI blob transfer. | Library only (not a user-facing action); inherits all GHA cache caps (10 GB default, 7d TTL, branch scoping). | **Maintained** (`~47` stars, core BuildKit dep). | `MIT` | Go tooling, BuildKit, Buildx, Dagger. | **High reference value** for custom Go cache tools or `GOCACHEPROG` plugins. |

---

### 4.6 Docker & BuildKit Layer Caching

Ephemeral hosted runners wipe the local BuildKit store after every job. Remote caching requires **`docker-container`** (or `kubernetes` / `remote` / `cloud`) driver via `docker/setup-buildx-action@v4`.

| BuildKit Backend | Configuration Syntax | Storage Ceiling | Speed Profile | Best Fit | Primary Pitfalls |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`type=gha`** | `type=gha,scope=<svc>,mode=max` | Shares repo **10 GB free** cap (pay-as-you-go above); 7d TTL | `~50–100 MB/s` (Azure Blob) | Small single-image repos; zero external infra | Rapid LRU thrashing w/ `mode=max`; competes w/ `actions/cache`; omits `scope=` → overwrite |
| **`type=registry`** (OCI / GHCR) | `type=registry,ref=ghcr.io/org/app:buildcache,mode=max,image-manifest=true,oci-mediatypes=true` | Registry quota (free for public GHCR packages) | Network-bound OCI pulls/pushes; `compression=zstd` speeds unpack | Multi-stage builds, monorepos, `>10 GB` caches | Restrict `cache-to` to `main` (avoid PR overwrites); **GHCR requires lowercase repo names** |
| **`type=s3`** | `type=s3,region=...,bucket=...,name=<svc>,mode=max` | Unlimited (S3 lifecycle) | Fast on AWS self-hosted runners (`upload_parallelism`) | AWS self-hosted / VPC runners | Needs IAM/OIDC; cross-cloud latency on Azure-hosted GHA |
| **Remote BuildKit** (Depot / Docker Build Cloud) | `driver: cloud` or `depot/use-action` | Persistent remote EBS / NVMe+Ceph | **Fastest** — zero layer import/export serialization | Multi-arch (`amd64`+`arm64`), Rust/C++/Next.js images | Subscription fees; sloppy `.dockerignore` uploads giant context over WAN |

- **`mode=min` (default) vs. `mode=max`:** `mode=min` exports *only* layers referenced in the final image — skipping intermediate `builder` stages in multi-stage Dockerfiles. `mode=max` exports **every stage's layers** (multiplies size `2×–10×`; always pair with explicit `scope=` and main-only `cache-to` writes).
- **The `RUN --mount=type=cache` Export Trap ([`moby/buildkit#1512`](https://github.com/moby/buildkit/issues/1512)):** `--cache-to type=gha,mode=max` and `type=registry,mode=max` do **NOT** export `RUN --mount=type=cache` directories (`/root/.cache/pip`, `/root/.npm`, `/go/pkg/mod`, `/root/.cargo`), which live as mutable daemon-local snapshots. On ephemeral hosted runners, lockfile invalidation starts cache mounts **completely empty**. Mitigate via (1) persistent remote BuildKit builders (Depot, Docker Build Cloud, K8s BuildKit), (2) deterministic manifest-only layers (`COPY package.json pnpm-lock.yaml ./` → `RUN pnpm install`) *before* `COPY . .`, or (3) measured host-cache bridges (`type=local`).

| Tool / Platform | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**`docker/setup-buildx-action`**](https://github.com/docker/setup-buildx-action) | Boots & configures Buildx builder (`docker-container`, `kubernetes`, `remote`, `cloud`). | Daemon TOML (`buildkitd-config`), QEMU/multi-node builders, GC thresholds, `driver: cloud`. | Spawning `docker-container` adds `~5–15 s` bootstrap overhead per job on ephemeral runners. | **Active** (`~1.4k+` stars, **`@v4`**). | `Apache-2.0` | GHA Linux/macOS/Win; all BuildKit targets. | **Mandatory foundation** for Buildx remote caching on GHA. |
| [**`docker/build-push-action`**](https://github.com/docker/build-push-action) | TypeScript wrapper around `docker buildx build` talking to Moby BuildKit. | Multi-platform builds, `cache-from`/`cache-to`, SBOM/provenance attestations, BuildKit secrets. | Single target per step; needs `setup-buildx-action` for `gha`/`s3`/`mode=max`. | **Active** (`~5.4k+` stars, **`@v7`**). | `Apache-2.0` | GHA Linux/Win (macOS via remote); OCI images. | Standard action; pair w/ [`docker/login-action@v4`](https://github.com/docker/login-action) (`v4.8.0`). |
| [**`docker/bake-action`**](https://github.com/docker/bake-action) | Wrapper around `docker buildx bake` for declarative HCL/JSON/Compose build graphs (`docker-bake.hcl`). | Parallelizes multiple related targets in **one** BuildKit daemon, sharing base stages & cache mounts natively. | HCL learning curve; matrix debugging less transparent than separate GHA jobs. | **Active** (`~300+` stars, **`@v7`**, `v7.5.x`). | `Apache-2.0` | GHA Linux/Win; Compose, JSON, HCL specs. | **High payoff in monorepos** building 3+ related images (also Earthly replacement). |
| [**Docker Build Cloud**](https://www.docker.com/products/build-cloud/) | Managed BuildKit client-server SaaS: isolated EC2 daemons + persistent EBS cache per org. | Persistent remote layers **+ `RUN --mount=type=cache`**, native `amd64`/`arm64` (no QEMU), shared dev+CI cache. | Commercial build-minute quotas (Docker Pro/Team/Business); EBS slower than bare-metal NVMe under heavy I/O. | **Active** (Docker Inc.). | Proprietary SaaS | GHA (`driver: cloud`), GitLab, Jenkins, Docker Desktop. | Zero-Dockerfile-change upgrade off `type=gha`/`registry`. |

---

### 4.7 Incremental Builds & Monorepo Orchestration

| System | Engine | Granularity | Affected Detection | Remote Cache Protocol | Remote Exec (RBE)? | Adoption Cost |
| :--- | :--- | :--- | :--- | :--- | :---: | :---: |
| **Turborepo** | Rust | Package/task-level | `--affected` / `--filter=[origin/main...]` | Vercel HTTP REST (open spec) | No | **Low** (hours) |
| **Nx** | Rust + TS | Project/target + inferred graph | `nx affected -t test,build` | OpenAPI HTTP *(bucket plugins deprecated May 2026!)* | DTE (Nx Cloud Agents) | **Low–Med** (days) |
| **Moon** | Rust | Project/task + toolchain hash | `moon check --affected` | HTTP / REAPI-compatible | No | **Low–Med** (days) |
| **Gradle** | Java/Kotlin | Task-level + classpath ABI | Subproject task graph | HTTP `GET`/`PUT` *(Build Cache Node deprecated!)* | Test Dist. (Develocity) | **Low** (JVM std) |
| **Pants** | Rust + Python | **File/target-level** *(auto inference!)* | `--changed-since --changed-dependents=transitive` | Bazel **REAPI** (gRPC) | **Yes** (REAPI) | **Med** (1–2 wks) |
| **Bazel** | Java/C++ | **Action-level** (hermetic) | `bazel query` / `rdeps` / `bazel-diff` | **REAPI** (CAS + AC) | **Yes** (native) | **High** (months) |
| **Buck2** | Rust (DICE) | **Action-level** (lazy hermetic) | `uquery` / `cquery` / `bxl` | **REAPI** (native) | **Yes** (native) | **Very High** (months+) |

#### 7-Dimension Evaluation Table — Monorepo Orchestrators & Remote Cache / RBE Servers

| System / Tool | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**Turborepo**](https://github.com/vercel/turborepo) + [**`ducktors/turborepo-remote-cache`**](https://github.com/ducktors/turborepo-remote-cache) | Rust task scheduler hashing inputs/env/outputs → HTTP remote cache; `ducktors` is Node/Fastify server over S3/GCS/Azure/MinIO. | Parallel DAG, `--affected`, **`turbo prune --docker`** (massive Docker cache win!), terminal log replay, artifact signing (`TURBO_REMOTE_CACHE_SIGNATURE_KEY`). | JS/TS-centric; **non-hermetic** (undeclared env vars cause false hits); no remote execution. | **Very Active** (`~31.4k` stars, `v2.11.x`; `ducktors` `~1.5k`, `v3.0.5`). | `MIT` (both) | Linux/macOS/Win; npm/yarn/pnpm/bun; any CI. | **Fastest ROI** for JS/TS monorepos (2–40 packages). |
| [**Nx**](https://github.com/nrwl/nx) + [Nx Cloud](https://nx.dev) | Rust daemon + TS plugin ecosystem inferring tasks dynamically; local cache, OpenAPI HTTP remote cache, or Nx Cloud. | `nx affected`, Crystal inferred configs, **Nx Atomizer** (splits slow Playwright/Cypress per file across agents), `@nx/conformance` & `@nx/owners` open-sourced (`MIT`). | **CVE-2025-36852 ("CREEP", CVSS 9.4, May 21, 2026):** deprecated `@nx/s3-cache`, `@nx/gcs-cache`, `@nx/azure-cache`, `@nx/shared-fs-cache` (single-credential poisoning). Must use OpenAPI HTTP cache server; DTE requires commercial Nx Cloud. | **Very Active** (`~29.0k` stars; **`v24`** Oct 2026, `v23` LTS). | `MIT` core / Commercial Nx Cloud | Linux/macOS/Win; GHA native; JS/TS + JVM/Go/Rust/.NET/Py plugins. | **High** for medium–large JS/hybrid monorepos needing E2E atomization & task graph plugins. |
| [**Moon**](https://github.com/moonrepo/moon) | Single-binary Rust monorepo build tool + `proto` pinned toolchain manager (`moon.yml`). | Content hashing incl. toolchain versions; `moon ci --job=0 --jobTotal=4` affected sharding; HTTP/REAPI remote caching. | Smaller ecosystem than Nx/Turbo; non-hermetic task execution; no RBE. | **Very Active** (`~4.2k` stars, `v2.6.8`). | `MIT` | Linux/macOS/Win; JS/TS, Rust, Go, Py, Ruby, PHP, Bun, Deno. | Strong middle ground for polyglot web + backend monorepos. |
| [**Gradle Build Cache**](https://github.com/gradle/gradle) *(cross-ref Develocity §4.1)* | Task-level local + HTTP `GET`/`PUT` remote cache w/ Java/Kotlin classpath ABI normalization & Configuration Cache. | Skips tasks (`FROM-CACHE`), avoids downstream recompiles on private non-ABI edits; `--build-cache --configuration-cache --parallel`. | **`gradle/build-cache-node` deprecated** (discontinued end Dec 2026, removed in **Develocity 2027.1**); successor **Develocity Edge** requires commercial license (OSS users can use generic HTTP cache e.g. `bazel-remote`). | **Very Active** (`~19.0k` stars, **`9.9.3`**, Nov 27, 2026). | `Apache-2.0` *(Develocity commercial)* | JVM/Android/Kotlin/Swift/C++; Linux/macOS/Win; GHA via `setup-gradle`. | **Standard** for every Gradle repo — enable immediately in `gradle.properties`. |
| [**Pants**](https://github.com/pantsbuild/pants) | Rust async memoized rule engine + typed Python plugins; static AST parsing infers **file-level deps automatically**. | Zero-boilerplate `BUILD` files, `--changed-since --changed-dependents=transitive` per-file Python tests, sandboxed runs, native REAPI cache & RBE. | Smaller ecosystem than Bazel (strongest in **Python**, solid Go/JVM/Docker/Terraform; weaker massive C++/mobile); normalizes legacy `setup.py`. | **Active** (`~3.9k` stars, `v2.32.2`). | `Apache-2.0` | Linux/macOS (Win via WSL2); GHA friendly; REAPI servers. | **Highest ROI incremental build system** for Python-heavy polyglot monorepos. |
| [**Bazel**](https://github.com/bazelbuild/bazel) | Hermetic action-level build/test system (Java/C++ Skyframe + Starlark; Google + BUILD Foundation). **Bazel 9 removed legacy `WORKSPACE` → Bzlmod.** | Sandboxed hermeticity, CAS+AC over REAPI, Build Without the Bytes (`--remote_download_minimal`), massive RBE scale, `query`/`cquery`/`aquery`. | Steep learning curve; `BUILD.bazel` maintenance (helped by Gazelle); JVM daemon RAM (`~1–4 GB`); months-long migration. | **Very Active** (`~26.2k` stars, **`9.3.3` LTS**, Nov 19, 2026). | `Apache-2.0` | Linux/macOS/Win; GHA (`bazel-contrib/setup-bazel`); polyglot. | Industry benchmark for 100+ dev enterprise monorepos. |
| [**`buchgr/bazel-remote`**](https://github.com/buchgr/bazel-remote) | Standalone Go HTTP/1.1 + gRPC REAPI v2 remote cache w/ local LRU disk + optional S3/GCS proxy & zstd. | Zero-cost self-hosted remote cache serving Bazel, Buck2, Pants, Gradle HTTP cache, `GOCACHEPROG` bridges. | **Cache only** — no remote execution (RBE) and no Build Event UI. | **Active** (`~793` stars, `v2.6.4`). | `Apache-2.0` | Linux/macOS/Win & multi-arch containers; self-hosted VM/K8s/Docker; REAPI v2 + HTTP clients. | **High** — simplest zero-license self-hosted remote cache. |
| [**BuildBuddy**](https://github.com/buildbuddy-io/buildbuddy) | Open-core Bazel platform: BEP UI, remote cache, RBE w/ Firecracker microVMs, hosted workflows. | Cloud SaaS or self-hosted on-prem; invocation profiling, cache stats, elastic Firecracker sandboxes. | Enterprise RBE, SSO, multi-tenancy & HA scaling sit under separate `enterprise/LICENSE`. | **Active** (`~808` stars). | **Open-Core** (`MIT` core + commercial `enterprise/`) | GHA (hosted & self-hosted), GitLab, Buildkite, local; Linux x64/ARM64 RBE; Bazel/Buck2/Pants. | **High** — drop-in managed or self-hosted RBE + BEP observability via `.bazelrc`. |
| [**EngFlow**](https://www.engflow.com) | Commercial ultra-scale RBE, remote caching, and invocation profiling (1 to 100,000+ cores; ex-Bazel core founders). | Turnkey Cloud, BYOC (AWS/GCP/Azure), or on-prem RBE clusters + deep Bazel/Gradle/Maven analytics. | Fully proprietary; enterprise pricing; overkill for small teams. | **Active** commercial. | Proprietary *(restricted trials)* | GHA, Buildkite, Jenkins, GitLab, local; Linux/macOS/Win workers; REAPI v2 + JVM. | Turnkey enterprise RBE — avoid building custom RBE clusters below dedicated-infra scale. |
| [**Buck2**](https://github.com/facebook/buck2) | Meta's ground-up Rust rewrite of Buck; unified lazy incremental **DICE** engine + Starlark Prelude rules. | Fast incremental recomputation, low daemon latency, native REAPI RBE, virtual FS hybrid exec, `bxl` graph scripting. | Smaller external rule ecosystem & fewer turnkey managed RBE options than Bazel; rolling bi-monthly tags (no LTS); high ops cost. | **Active** (`~4.2k+` stars, rolling bi-monthly). | `MIT OR Apache-2.0` | Linux/macOS/Win; C++, Rust, Py, Kotlin, Swift, OCaml, Go; REAPI backends. | Compelling for C++/Rust-heavy orgs w/ dedicated build-infra teams. |

---

### 4.8 Path Filtering & Change Detection (incl. CVE-2025-30066)

> [!CAUTION]
> **CVE-2025-30066 (`tj-actions/changed-files`, March 14–15, 2025):** First detected by StepSecurity Harden-Runner and traced by Unit 42 / Wiz to an upstream compromise of `reviewdog/action-setup@v1` (**CVE-2025-30154**), attackers used stolen maintainer credentials to retroactively repoint mutable tags **`v1` through `v45.0.7`** to malicious commit **`0e58ed8671d6b60d0890c21b07f8835ace038e67`**. The payload executed `memdump.py`, dumping runner worker process memory (GitHub PATs, AWS keys, npm tokens, SSH/RSA keys) as double-base64-encoded strings into workflow logs across **`>23,000` repositories**. Workflows pinned to immutable 40-char SHAs were unaffected.

| Option / Repository | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**Native `on.*.paths` / `paths-ignore`**](https://docs.github.com/en/actions/writing-workflows/workflow-syntax-for-github-actions) | Built-in GitHub Actions webhook-time workflow filter (`push` & `pull_request`). | Skips launching the **entire workflow** (zero runner boot, zero billed minutes). | **3,000-file evaluation cap** (silently skips matches past file 3,000; raised from 300). **Required-check deadlock:** leaves Branch Protection in `Expected — Waiting for status` forever! | **Active** (native GHA). | Proprietary (GitHub SaaS) | GHA only; workflow-level only. | Use **only** on non-required workflows (never as a security boundary). |
| [**`dorny/paths-filter`**](https://github.com/dorny/paths-filter) (`@v4`) *(dedup T1+T2+T3)* | Node 24 TypeScript action; **dual backends**: REST API `pulls/{n}/files` on PRs (no checkout!) vs. local `git diff` on `push`. | Job/step-level boolean & JSON outputs (`fromJSON` matrix), negations, `some-with-excludes`, `list-files: csv`, auto `git safe.directory`, avoids workflow-level deadlock. | **3,000-file PR REST API truncation**; **`pull_request` requires `pull-requests: read`**; `push` breaks on shallow `fetch-depth: 1`; lexical globs miss transitive imports; adds prerequisite job (`ubuntu-slim` cuts cost). | **Active** (`~2.3k–3.5k` stars, **`v4.0.3`**, Node 24). | `MIT` | GHA Linux/macOS/Win; lang-agnostic. | **Default declarative choice** — pin to 40-char SHA + pair w/ single `ci-gate` job ([Ex. 9](#example-9-dornypaths-filterv4--ubuntu-slim-required-gate--merge_group)). |
| [**`tj-actions/changed-files`**](https://github.com/tj-actions/changed-files) *(dedup T1+T2+T3)* | Composite/shell + Node action combining `git` CLI and GitHub API fallback. | Rich status filters (added/copied/modified/deleted/renamed), directory extraction, JSON matrices, submodule tracking. | **CVE-2025-30066 compromise history** (see alert above); broad script surface; banned by many enterprise security policies; shallow-clone setup required. | **Active** post-remediation (`~2.7k+` stars [T1; unverified T3], **`v47.0.6`**). | `MIT` *(verify repo `LICENSE`)* | GHA Linux/macOS/Win. | **Low** — prefer native `git diff` or SHA-pinned `dorny/paths-filter@v4`. Mandatory SHA pin if retained. |
| **Native `git diff --name-only` pattern** | 10–15 lines of inline POSIX bash after `actions/checkout@v7` w/ `fetch-depth: 0` + **`filter: blob:none`** *(blobless partial clone)*. | **No 3,000-file REST API cap**, zero API rate-limit burn, **zero third-party supply-chain risk**, identical on `pull_request` & `push`. | Must explicitly handle `ZERO_SHA` (initial/force pushes), partial clone flags, and spaces/quotes in paths. | Universal (`git` CLI). | Public-domain pattern | Any GHA runner w/ `git`. | **Very High** — safest zero-dependency router ([Ex. 11](#example-11-zero-dependency-native-git-diff-path-filter)). |

---

### 4.9 Runner Orchestrators & Managed Faster-Runner Platforms

#### Quick Comparison Matrix *(verify live pricing calculators before procurement)*

| Platform / Project | Model | Isolation | Baseline Linux 2-vCPU Rate* | Billing Granularity | OS / Arch Support | Cache Colocation | Status (`2026-12-06`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| **GitHub-Hosted Standard** | Managed SaaS (Azure) | Ephemeral VM (`slim`: container) | `$0.006` x64 · `$0.005` arm64 · `$0.002` slim | Per-min (round up) | Linux/Win (x64+arm64), macOS (Intel+M1) | GHA Cache v2 (Azure) | **Active** |
| **GitHub-Hosted Larger** | Managed SaaS (Azure) | Ephemeral VM | `$0.012/min` (4c x64) · `$0.008` (4c arm64) | Per-min (round up) | Linux/Win (x64+arm64), macOS, T4 GPU | GHA Cache v2 (Azure) | **Active** |
| **ARC** | Self-hosted K8s operator | Ephemeral pod (DinD/Kata) | Raw K8s + `$0` GitHub fee | Node billing | Linux (x64+arm64), lim. Win | BYO (S3 / `falcondev-oss`) | **Active** |
| **RunsOn** | BYOC in AWS VPC | Ephemeral EC2 Spot/OD | Raw EC2 + `€0–€3,600/yr` flat | AWS per-second | Linux/Win (x64+arm64), GPU | Magic Cache (local S3) | **Active** |
| **`terraform-aws-github-runner`** | BYOC in AWS VPC | Ephemeral EC2 (Lambda) | Raw EC2 + Lambda | AWS per-second | Linux/Win (x64+arm64) | BYO (S3/ECR) | **Active** *(moved)* |
| **`ec2-github-runner`** | Action-driven AWS EC2 | On-demand EC2 per job | Raw EC2 | AWS per-second | Linux/Win (x64+arm64) | BYO (S3/EBS) | **Active** |
| **Tart (`openai/tart`)** | Self-hosted Apple Silicon | Ephemeral VM (`Virtualization.fw`) | Raw Mac hardware | Owned/leased Mac | macOS & Linux (arm64) | OCI registry / local | **Active** *(moved)* |
| **Blacksmith** | Managed SaaS (bare metal) | Firecracker microVM | `~$0.004` x64 · `~$0.0025` arm64 | Per-minute | Linux (x64+arm64), Win, macOS M4 (`~$0.08`) | Co-located + NVMe sticky | **Active** |
| **WarpBuild** | Managed SaaS **or** BYOC | Ephemeral VM (warm `<10s`) | `~$0.004/min` x64 | Per-min / BYOC | Linux (x64+arm64), Win, macOS | Free native cache & snaps | **Active** |
| **Namespace** | Managed SaaS | Isolated VM w/ egress rules | Compute units (`~$0.004/min` base) | 1m min; `<15s` down | Linux (x64+arm64), Win, macOS (6c `~$0.06`) | NVMe CoW Cache Volumes | **Active** |
| **Depot** | Managed SaaS (AWS EC2) | Single-tenant EC2 | Sub: `$20`/2k · `$200`/20k (`~$0.006` over) | **Per-second** *(no 1m min)* | Linux (x64+arm64), Win, macOS | Dist. cache (`12.5 Gbps`) | **Active** |
| **Ubicloud** | Managed SaaS **or** OSS | KVM VM on bare metal + JIT | **`$0.00125`** EPYC · **`$0.0020`** Ryzen 9 | Per-min (`$2.50/mo` cr.) | Linux (x64+arm64) | Managed / local cache | **Active** |
| **BuildJet** | Legacy Managed SaaS | — | N/A | N/A | N/A | N/A | **SHUT DOWN** *(Mar 31, 2026)* |
| **Cirrus Runners / CI** | Legacy Managed SaaS | — | N/A | N/A | N/A | N/A | **SUNSET** *(Apr/Jun 2026)* |

#### 7-Dimension Evaluation Table — All 13 Runner Platforms & Orchestrators

| Platform / Repository | 1. Architecture | 2. Capabilities | 3. Limitations | 4. Maintenance Status | 5. License (SPDX) | 6. Compatibility | 7. Reuse / Extension Potential |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [**GitHub-Hosted Runners**](https://docs.github.com/en/actions/using-github-hosted-runners) *(Baseline)* | Azure Hyper-V ephemeral single-tenant VMs from `actions/runner-images`; `ubuntu-slim` is 1-vCPU shared-VM container. | Zero setup, free unlimited public 4-vCPU/16 GB (incl. ARM64), `ubuntu-slim` (`$0.002/min`), Larger up to 96 vCPU / 384 GB, T4 GPU, VNET injection (Ent), native macOS. | Slower single-core clocks & disk I/O than bare-metal peers; whole-min rounding; 14 GB std SSD; macOS capped at 5 concurrent (Free/Pro/Team). | **Active** (Jan 1, 2026 price cut up to 39%). | Proprietary SaaS *(`runner`/`runner-images`: `MIT`)* | Native reference implementation for all GHA workflows. | Baseline standard; Packer templates widely reused. |
| [**ARC**](https://github.com/actions/actions-runner-controller) (`actions/actions-runner-controller`) | Official GitHub K8s operator (`AutoscalingRunnerSet` CRDs); `ghalistener` long-polls API → ephemeral runner pods. | Zero-to-N autoscaling, Helm charts, custom images, DinD/K8s hooks, private VPC/registry access. | High K8s ops cost; **shared host kernel unsafe for untrusted public forks** without Kata/gVisor; 45–120s+ cold node boot; privileged DinD. | **Active** (`v0.15.1`, Oct 2026). | `Apache-2.0` | EKS/GKE/AKS/bare-metal K8s; GH.com & GHES; Linux x64/arm64 (lim. Win). | **High** — pair w/ Karpenter Spot pools & `falcondev-oss` cache server. |
| [**RunsOn**](https://github.com/runs-on/runs-on) ([runs-on.com](https://runs-on.com)) *(dedup T3+T4)* | BYOC server in user AWS VPC (CloudFormation/Terraform); webhook → ephemeral EC2 Spot (w/ OD fallback) + JIT token. | Raw EC2 cost (zero markup), x64/Graviton/Win/GPU/AMD `m8azn`, **Magic Cache** (`200–300+ MiB/s` local S3), custom AMIs, AWS EDP eligible. | AWS-only; `~25–45s` cold EC2 boot unless pre-warmed; proprietary server/agent core binaries. Flat tiers: `€0/yr` OSS; Starter `€300`/`$350` (`<50k` jobs/mo), Growth `€900`/`$1,050` (`<200k`), Scale `€1,800`/`$2,100` (`<500k`), Ent `€3,600`/`$4,200`. | **Active** (publishes `runs-on-demo/benchmark-public`). | **Split:** `MIT` IaC + **Proprietary** core | Drop-in `runs-on=runs-on=...` label; personal & org repos. | **High for AWS shops** — extreme ROI above `~50k–100k` min/mo. |
| [**`terraform-aws-github-runner`**](https://github.com/github-aws-runners/terraform-aws-github-runner) *(ex-`philips-labs`)* | Serverless AWS Terraform module: API GW + Lambda → SQS → scale-up Lambda → ephemeral EC2 Spot/OD + reaper Lambda. | 100% OSS zero-license AWS fleet, Linux/Win x64/arm64, Packer AMIs, warm `pool` submodule, GitHub App auth. | Higher AWS/Terraform ops footprint than RunsOn; no built-in drop-in `actions/cache` proxy (wire S3/`falcondev-oss` separately). | **Active** *(legacy `philips-labs` archived Jan 16, 2025)*. | `MIT` | AWS + Terraform/OpenTofu; standard `self-hosted` labels. | **Very High** — ideal for strict OSS-only enterprise procurement. |
| [**`machulav/ec2-github-runner`**](https://github.com/machulav/ec2-github-runner) | Workflow-driven JS GHA action (no persistent daemon): starter job boots EC2 → worker runs → `always()` job terminates. | Zero persistent control plane; fast setup for sporadic GPU / private-VPC integration tests; Spot + custom AMIs. | **3 jobs per build** (`60–120s+` boot/reg delay + starter/stopper min); orphan EC2 risk if hard-killed (add billing alarms/reaper). | **Active** (community-maintained). | `MIT` | Any GHA workflow w/ AWS OIDC creds; Linux/Win/GPU. | **Moderate** — tactical fit for occasional heavy jobs only. |
| [**Tart**](https://github.com/openai/tart) *(ex-`cirruslabs/tart`)* | macOS & Linux ARM64 virtualization CLI built on Apple `Virtualization.framework`; stores VM disks in OCI registries. | Near-native Apple Silicon speed, ephemeral VM isolation, `packer-plugin-tart`, pairs w/ `orchard` orchestrator for private Mac CI farms. | Apple license caps **max 2 concurrent macOS VMs per physical Mac host**; requires genuine Apple Silicon hardware. | **Active** *(moved to OpenAI Apr 7, 2026; commercial host fees dropped)*. | **`FSL-1.1-ALv2`** *(converts to `Apache-2.0` after 2 yrs)* | Apple Silicon hosts; OCI registries; GHA/Buildkite/GitLab. | **Very High** — standard foundation for self-hosted macOS CI. |
| [**Blacksmith**](https://www.blacksmith.sh) *(dedup T3+T4)* | Bare-metal servers w/ high-clock CPUs + NVMe SSDs isolating each ephemeral job inside a **Firecracker microVM**. | 1-line `runs-on:` swap; `1.8×–2×+` single-core lift; co-located cache (`8–13s` 4 GB); NVMe sticky disks & Docker cache (`+` `$0.50/GB/mo`); static IPs (`+` `$100/IP/mo`); `3k` free trial min. | **GitHub Organizations only** (no personal accounts); multi-tenant hosted (no self-hosted); add-on fees. | **Active** (incl. Apple Silicon M4). | Proprietary SaaS | GitHub App + standard images + transparent `actions/cache`. | High workflow agility (instant fallback to `ubuntu-latest`). |
| [**WarpBuild**](https://www.warpbuild.com) *(dedup T3+T4)* | Dual-mode **Managed Cloud or BYOC** (AWS/GCP/Azure VPCs) using **Warm Pools** of pre-provisioned ephemeral VMs (`<10s` start). | 2 to 192 vCPU; Linux x64/arm64, Win, macOS; free native `WarpCache` (`~200 MB/s` vendor claim), VM snapshots & Docker cache; BYOC targets `~40%` savings vs ARC *(vendor claim)*. | Closed-source orchestration plane; BYOC requires enterprise setup & cloud quota management. | **Active**. | Proprietary SaaS / BYOC | 1-line `runs-on:` via GitHub App. | **High flexibility** — start Managed, graduate to multi-cloud BYOC. |
| [**Namespace**](https://namespace.so) *(dedup T3+T4)* | Isolated ephemeral VMs uniting GHA runners, remote container builders, Bazel RBE & developer **Devboxes** w/ **egress policy rules**. | Top-tier cold builds (`2.26×` in RunsOn suite); **NVMe CoW Cache Volumes**; compute-unit billing (1 unit = 1 vCPU+2 GB/min × `1×` Lin / `2×` Win / `10×` Mac; `<15s` rounded down); Team `$100/mo`, Biz `$250/mo`. | Compute-unit pricing requires extra calculation; prepaid plans suit steady load; closed-source SaaS. | **Active**. | Proprietary SaaS | Drop-in `namespace-profile-*`; Docker/Bazel/macOS/Win/Linux. | **High synergy** uniting local Devboxes, remote Docker & CI cache. |
| [**Depot**](https://depot.dev) *(dedup T3+T4)* | Single-tenant ephemeral AWS EC2 tightly integrated w/ Depot remote BuildKit & NVMe+Ceph cache (`12.5 Gbps`). | **Per-second billing (no 1-min minimum!)**; remote cache for Docker/Bazel/Turbo/Gradle/Go/Rust/`actions/cache`; native multi-arch builds; Dev `$20/mo` (2k min), Startup `$200/mo` (20k min), `~$0.006/min` overage ref. | **GitHub Organizations only**; requires monthly subscription; bare-metal Ryzen/EPYC peers can beat pure raw CPU-per-dollar. | **Active**. | Proprietary SaaS | 1-line `depot-ubuntu-24.04` + `depot/build-push-action`. | **Strongest modular fit** for short jobs + Docker/Bazel caching. |
| [**Ubicloud**](https://github.com/ubicloud/ubicloud) ([ubicloud.com](https://www.ubicloud.com)) | **Open-source IaaS** launching Linux **KVM VMs** on bare metal (Hetzner, Leaseweb, AWS) w/ GitHub JIT tokens. | **`$0.00125/min`** std 2-vCPU EPYC Genoa (`~4.8×` cheaper than GHA!) · **`$0.0020/min`** Ryzen 9 Premium; **`$2.50/mo` free credit** (`2,000` std min or `1,250` prem min); self-hostable. | **Linux-only** core runner fleet (no native macOS); smaller enterprise catalog; **`AGPL-3.0`** copyleft if exposing modified service. | **Active** (full cloud platform). | **`AGPL-3.0`** | Drop-in `ubicloud-standard-2`/`-4`, ARM64, Ryzen 9. | **Exceptional** — ultra-low SaaS cost + open self-host escape hatch. |
| [**BuildJet**](https://buildjet.com) | *(Historical)* Bare-metal AMD EPYC / ARM64 VMs (`buildjet-*` + `buildjet/cache`). | *(No longer operational.)* | **All runner infra terminated March 31, 2026** (announced Feb 6, 2026). Legacy labels **hard-fail**. | **SHUT DOWN**. | Proprietary (defunct) | None — migrate immediately. | **None** — flag & replace during any audit. |
| [**Cirrus Runners / CI**](https://cirruslabs.org) | *(Historical)* Managed Apple Silicon (Tart) & Linux runners + Cirrus CI. | *(Closed to new customers.)* | Onboarding halted **April 7, 2026**; standalone Cirrus CI shut down **June 1, 2026** (team joined OpenAI). | **SUNSET / Acqui-hired**. | Proprietary *(OSS engine → `openai/tart`)* | Migrate to GHA macOS, Namespace, Blacksmith M4, WarpBuild, or `openai/tart`. | **None** for managed SaaS; reuse **`openai/tart`**. |

#### Quick Runner Selection Matrix

| Scenario | Recommended Runner Choice | Rationale |
| :--- | :--- | :--- |
| Public open-source repo | GitHub-hosted `ubuntu-24.04` / `ubuntu-24.04-arm` (4 vCPU / 16 GB) | Free & unlimited; native ARM64 removes QEMU tax. |
| Trivial control-plane job (`<15m`, no DinD) | GitHub-hosted **`ubuntu-slim`** | `$0.002/min` (`−67%` vs standard Linux); fast container start. |
| Private repo, light spend (`<` `$200/mo`) | GitHub-hosted `ubuntu-24.04-arm` (`$0.005`) or x64 (`$0.006`) | Zero vendor ops; draws from monthly `$12/$18/$300` allowance. |
| Lowest-cost drop-in Linux SaaS / OSS | **Ubicloud** (`$0.00125` EPYC / `$0.0020` Ryzen 9) | `~4.8×` cheaper than GHA; `AGPL-3.0` self-host escape hatch. |
| Max cold-build speed (1-line SaaS swap) | **Namespace**, **Blacksmith**, or **WarpBuild** | `1.6×–2.3×` cold build speedups + fast co-located caching. |
| Docker/Bazel-heavy + many short jobs | **Depot** | **Per-second billing** (no 1-min rounding) + `12.5 Gbps` cache. |
| Heavy AWS VPC shop (`>50k min/mo`) | **RunsOn** (flat `€300–€3,600/yr`) or `terraform-aws-github-runner` (`MIT`) | Raw AWS Spot/OD pricing, zero egress, EDP eligible. |
| Existing Kubernetes platform team | **ARC** (`Apache-2.0`) + Kata/gVisor (if untrusted) | Unified K8s governance + `falcondev-oss` cache server. |
| Heavy macOS / iOS Apple Silicon fleet | **Namespace** (`6c` `~$0.06/m`), **Blacksmith M4**, or self-hosted **`openai/tart`** | Escapes 5-job macOS concurrency cap on Free/Pro/Team. |

---

## 5. Proven Optimization Techniques & Quantitative Models

Blindly optimizing a job *off* the critical path lowers wall-clock latency by **0 seconds**, and blindly caching or sharding short jobs frequently *increases* both runtime and billing. Every quantitative model below pairs with its verified operational bounds.

### 5.1 Measurement & Critical-Path Profiling Protocol

Capture baseline telemetry across the **last 30–50 completed runs** separately for `pull_request` and `main` pushes — and separate **cold-cache vs. warm-cache** populations before measuring deltas:

| Metric | Definition | Why Average Alone Misleads |
| :--- | :--- | :--- |
| **Wall-Clock (`p50`, `p90`, `p95`)** | `completed_at - run_started_at` | Mean is distorted by fast failing/cancelled runs; `p95` exposes real developer pain (cache misses + flaky retries). |
| **Queue / Provisioning Delay** | `job.started_at - job.created_at` | Separates concurrency-cap starvation / runner cold-starts from slow code. |
| **Billable Runner-Minutes** | Sum over jobs of `ceil(duration_sec / 60) * rate` *(GHA)* vs. `(duration_sec / 60) * rate` *(per-sec)* | Exposes **whole-minute rounding tax**: ten `65s` jobs do `10.8 min` of work but bill **`20.0 min`** on GitHub (`+85%` penalty!). |
| **Cache Hit Rate & Delta** | `hits / (hits + misses)` + `median(restore_time)` + `t_miss - t_hit` | A 95% hit rate with a 90s bloated download can be *slower* than a 30s clean install. |
| **Flaky Rerun Waste Ratio** | `minutes(re-run attempts on unchanged SHA) / total_minutes` | Quantifies direct retry tax + merge-queue eviction cascades. |
| **Cancellation Savings** | `count(cancelled runs)` + avg elapsed time before cancel | Confirms `concurrency.cancel-in-progress` fires on rapid PR pushes. |

#### Amdahl's Law on CI DAGs *(Theoretical Bound)*

Model a workflow as a weighted Directed Acyclic Graph `G = (V, E)`, where each job `v` has duration `w(v) = O_v + T_v` (fixed overhead + productive work) and edges correspond to `needs:` dependencies. The workflow critical path `T_crit` is:

$$
T_{\text{crit}} = \max_{\text{path } P \subseteq G} \sum_{v \in P} w(v)
$$

Sharding a critical-path job across *N* parallel workers — with irreducible serial fraction `s = 1 - p` (checkout, setup, migrations, result merge) and straggler imbalance factor `alpha = max(t_i) / mean(t) >= 1` — yields makespan and cost inflation (before rounding):

$$
T(N) = O_{\text{job}} + T_{\text{serial}} + \alpha \cdot \frac{T_{\text{parallel}}}{N} + T_{\text{merge}}
$$

$$
\frac{\text{Cost}(N)}{\text{Cost}(1)} = \frac{N \cdot O_{\text{job}} + N \cdot T_{\text{serial}} + T_{\text{parallel}}}{O_{\text{job}} + T_{\text{serial}} + T_{\text{parallel}}}
$$

Maximum asymptotic speedup is hard-capped at `1 / s`: if `O_job = 90s` and `T_parallel = 180s` (`s = 0.33`), even infinite shards cannot beat **90 seconds** (`3×`).

```mermaid
flowchart TD
    Start["Profile 30-50 completed runs (p50/p90/p95 via gh api)"] --> Bucket["Decompose into 4 buckets: Queue, Setup, Cache/Artifact IO, Build/Test"]
    Bucket --> QCheck{"Queue time > 20% of run?"}
    QCheck -->|Yes| QFix["Add concurrency cancel-in-progress; check plan cap or macOS max-parallel; consider BYOC/ARC"]
    QCheck -->|No| SCheck{"Redundant runs or unchanged paths?"}
    SCheck -->|Yes| SFix["Add dorny/paths-filter v4 or git diff + ubuntu-slim gate + merge_group tiers"]
    SCheck -->|No| CCheck{"Setup or Cache/IO dominates?"}
    CCheck -->|Yes| CFix["Run cache breakeven check; switch to pnpm/uv prune/rust-cache/Buildx registry; upload-artifact v7"]
    CCheck -->|No| TCheck{"Single-runner test duration?"}
    TCheck -->|"< 3 min"| TSmall["Vertical parallelism only (avoid sharding overhead); merge micro-jobs"]
    TCheck -->|"3-12 min"| TMed["Tune workers + tmpfs Postgres + test-level retries + build-once artifacts"]
    TCheck -->|"12-30 min"| TLarge["Timing-based LPT sharding (pytest-split/captain) + PR dependency filter"]
    TCheck -->|"30+ min"| TXL["Dynamic queue (ci-queue/abq/Knapsack/Currents) + TIA/PTS + full merge_group"]
    QFix --> Gate["Run actionlint + zizmor + ghalint + pinact"]
    SFix --> Gate
    CFix --> Gate
    TSmall --> Gate
    TMed --> Gate
    TLarge --> Gate
    TXL --> Gate
    Gate --> Verify{"15-30 post-change runs faster at p50/p95?"}
    Verify -->|Yes| Done["Ship & record before/after report (wall-clock + USD/min)"]
    Verify -->|No| Start
```

---

### 5.2 Parallelism, Sharding & Test Selection Theory

For *n* independent test units with durations `p_1, ..., p_n` across *m* parallel runners (fixed setup `T_setup`, boot jitter `Delta_i >= 0`), the parallel makespan obeys **[Theoretical Bound]**:

$$
T(m) \ge \min_i (T_{\text{setup}} + \Delta_i) + \max\!\left(\max_{1 \le j \le n} p_j,\; \frac{1}{m}\sum_{j=1}^{n} p_j\right)
$$

- **Serial Straggler Wall:** Adding runners *never* breaks below `max(p_j)`. Switching from file-level to test-level granularity (Playwright `fullyParallel: true`, `cargo-nextest`, `pytest-split`) often beats adding shards.
- **Graham's 1969 LPT Bound *(Timing-Based Static Splitting)*:** Sorting descending (`p_1 >= p_2 >= ... >= p_n`) and greedily assigning each test to the lightest shard guarantees **[Theoretical Bound]**:

$$
\frac{C_{\max}^{\text{LPT}}}{C_{\max}^*} \le \frac{4}{3} - \frac{1}{3m}
$$

  At `m = 2`, the worst-case ratio is `7/6 ≈ 1.167`; as `m → ∞`, it approaches `4/3 ≈ 1.333` (vs. `2 - 1/m` for unsorted scheduling). On cloud CI, noisy CPUs, staggered runner allocation (`Delta_i` of `30–120s`), and flaky retries violate LPT's static assumptions — pushing `8+` shard suites toward **dynamic work-stealing queues** (`ci-queue`, `abq`, Knapsack Pro Queue Mode, Buildkite `bktest`, Currents.dev).

- **Deconstructing the Jest `--runInBand` Myth:** On severely constrained 1-vCPU containers, spawning `N - 1` Node workers caused V8 heap duplication and OOM thrashing — turning `--runInBand` into cargo-culted advice. On modern multi-core runners (`2–4+` vCPU), `--runInBand` leaves cores idle; tune `--maxWorkers=50%` (or explicit integer `2`–`4`) empirically instead.

#### Selective Testing Escape-Rate Mitigation (4 Non-Negotiable Invariants)

1. **Two-Tier Gate:** Run selective/TIA/PTS ("Relevant Tests") on `pull_request`; run the **full suite** (or Develocity-style "Remaining Tests") on `merge_group` / `push` to `main` / nightly.
2. **Always-Run Bypass Rules:** Force full runs on edits to lockfiles (`pnpm-lock.yaml`, `uv.lock`, `Cargo.lock`, `go.sum`, `build.gradle*`), `.github/workflows/**`, Dockerfiles, DB migrations, shared core schemas, and newly added/modified/previously-failed/flaky tests.
3. **Fail Open on Cold/Corrupt Cache:** If `.testmondata` or timing history is missing, execute the **full** suite — never skip silently.
4. **Required Aggregator Gate Job:** Never make a conditionally skipped check directly required; point Branch Protection / Rulesets strictly at a single `if: always()` gate job ([Ex. 9](#example-9-dornypaths-filterv4--ubuntu-slim-required-gate--merge_group)).

| Tier | Approach | Signal Used | Precision (Skip Rate) | Escape Risk | Setup Cost |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Coarse Path Filter** | Directory/glob rules | `git diff` paths | Low–Med | High if shared libs omitted | Very Low |
| **2. Static Dependency Graph** | Transitive import closure | AST imports, `package.json`, `BUILD` | Medium | Very Low for code; misses config/dynamic | Low–Med |
| **3. Dynamic Coverage Mapping** | Per-test block/file traces | Runtime coverage DB | **High** (`60%–85%` on small diffs) | Low for code; misses SQL/env/reflection | Med–High |
| **4. ML Predictive (PTS)** | Historical co-failure models | Churn, co-failure, module distance | **Very High** (`50%–90%` tunable) | Controlled probabilistic (`0.1%–5%`) | High |

---

### 5.3 Intelligent Caching & Breakeven Economics

Caching a compressed archive of size `S_c` (MB) saves wall-clock time *only* when expected runtime beats a clean cold install `T_cold`:

$$
T_{\text{expected}} = T_{\text{api}} + (1 - p_{\text{miss}})\left(\frac{S_c}{B_{\text{dl}}} + T_{\text{extract}} + T_{\text{relink}}\right) + p_{\text{miss}}\left(T_{\text{cold}} + T_{\text{compress}} + \frac{S_c}{B_{\text{ul}}}\right) < T_{\text{cold}}
$$

**Worked Example** (`50,000`-file JS repo on `ubuntu-latest`, `T_api = 2s`, native Azure Blob `B_dl = B_ul = 70 MB/s`, `p_miss = 0.25`, `T_cold = 30s` w/ `pnpm`):
- **Anti-pattern — Caching `node_modules` directly** (`S_c = 700 MB`, high tiny-file IOPS `T_extract = T_compress = 25s`):
  - Warm hit: `2 + 10 + 25 + 0 = 37s` *(already slower than 30s cold!)*
  - Miss: `2 + 30 + 25 + 10 = 67s`
  - Expected: `0.75(37) + 0.25(67) =` **`44.5s` (`+48%` regression vs. no cache!)**
- **Best practice — Caching `pnpm` content-addressable store** (`S_c = 180 MB`, `T_extract = 3s`, hard-link `T_relink = 3s`, `T_compress = 4s`):
  - Warm hit: `2 + 2.6 + 3 + 3 = 10.6s`
  - Expected: `0.75(10.6) + 0.25(2 + 30 + 4 + 2.6) =` **`17.6s` (`−41%` speedup!)**
- **Same rule for Python `uv`:** `uv cache prune --ci` (`prune-cache: true`) strips easily re-downloaded prebuilt wheels while keeping compiled sdists — often shrinking a `~150 MB` wheel-only cache to **`<10 KB`**.

**Native GHA Cache Gotchas:**
- **`restore-keys` search order:** Evaluates (1) exact primary key on current ref, (2) prefix match on primary key on current ref, (3) `restore-keys` sequentially on current ref (most recently created wins), and *only then* repeats 1–3 on base branch → default branch. A stale partial cache on a long-lived PR branch can shadow a newer exact cache on `main`!
- **Keying on `github.sha` / `github.run_id` causes LRU thrashing:** Above `~50 PRs/day`, write caches **only on `push` to `main`** (read-only PR restore via `cache/restore@v6` or `cache-mode: read`).
- **`zstd` asymmetry:** Decompression hits `~400 MB/s–1.5+ GB/s/core` while fast compression (`1–3`) hits `~200–500 MB/s`; Azure Blob WAN throughput (`~50–100 MB/s`) and small-file filesystem IOPS dominate restore latency.
- **Double-caching trap:** Never cache identical artifacts via both `actions/cache` and Buildx `type=gha,mode=max` — both consume the same 10 GB repo cap.

---

### 5.4 Test Environment & Database Acceleration

- **Ephemeral RAM-backed PostgreSQL (`tmpfs` + non-durable flags):** CI databases are discarded at job end — crash-recovery guarantees waste disk latency. Combining `--tmpfs` with `fsync=off`, `synchronous_commit=off`, `full_page_writes=off`, `shared_buffers=256MB` (and optionally `UNLOGGED` tables / `autovacuum=off`) commonly yields **`5×–10×` speedups** on write-heavy integration suites *(community/engineering reports — varies by I/O vs. CPU ratio; **never use in production**)*.
  - **PostgreSQL 18+ `VOLUME` change:** PostgreSQL 16/17 images store data at `/var/lib/postgresql/data`; **PostgreSQL 18+** moved `VOLUME` to `/var/lib/postgresql` with `PGDATA=/var/lib/postgresql/18/docker`.
  - **GHA `services:` pitfall:** `services.<id>.options` maps strictly to **`docker create`**, NOT container entrypoint args (`-c fsync=off` fails). Never pass `--name` inside `options:` (runner injects its own `--name` and collides!) — use **`${{ job.services.<id>.id }}`** with `ALTER SYSTEM` + `docker restart` ([Ex. 5](#example-5-ram-backed-tmpfs-non-durable-postgresql-service-container)).
- **DB Reset Speed Hierarchy (fastest → slowest):** (1) Transaction `BEGIN`/`ROLLBACK` + savepoints (`sub-ms`) → (2) Per-worker DB/schema (`PYTEST_XDIST_WORKER` / `TEST_ENV_NUMBER`) → (3) `CREATE DATABASE test_w1 TEMPLATE test_tpl` (`~10–50ms`) → (4) `TRUNCATE ... RESTART IDENTITY CASCADE` (`~5–50ms`, acquires `ACCESS EXCLUSIVE` lock) → (5) Re-running migrations or fresh container per test class (**worst anti-pattern**).
- **Testcontainers Tuning:** (1) Pre-pull pinned minimal images (`alpine`) in parallel early; (2) mount container data dirs on `tmpfs`; (3) set `TESTCONTAINERS_RYUK_DISABLED=true` **strictly on ephemeral GitHub-hosted runners** (*never* on persistent self-hosted runners or containers leak!); (4) use singleton reusable containers (`.withReuse(true)`) instead of spawning per test class.
- **Retry-Only-Failed vs. Step-Level Retry:** Retrying 1 flaky test out of 500 via native test retries (`Playwright --retries=2`, `pytest-rerunfailures`, `cargo-nextest --retries`, `gotestsum --rerun-fails=2`, `test-retry-gradle-plugin`, Surefire `rerunFailingTestsCount`, MTP `--retry-failed-tests`) wastes **`~0.2%`** extra runtime and tags the test `flaky`. Wrapping the step in `nick-fields/retry` re-runs **500/500 tests (`100%` waste)** and hides which test flaked. Reserve step retries strictly for network/infra blips (`npm ci`, `docker pull`). Also use **Early Flake Detection** (`--repeat-each=5` / `-count=5` on newly added tests) and structured quarantine (`Active → Quarantined → Fixed` with SLA tickets).

---

### 5.5 Workflow Architecture & DAG Optimization

- **Concurrency (`concurrency:`):** At most 1 running + 1 pending per case-insensitive `group` key (even when `cancel-in-progress: false`, a 3rd queued run cancels the 2nd pending run — ideal for coalescing production deploys!). Use `cancel-in-progress: ${{ github.event_name == 'pull_request' }}` and include `github.event.merge_group.head_sha` in mixed workflows so PR pushes never abort Merge Queue builds.
- **Three-Tier Merge Queue Architecture:**
  - *Tier 1 (`pull_request`, 2–8 min):* lint, format, types, affected unit tests, diff SAST.
  - *Tier 2 (`merge_group`, 8–20 min):* full unit/integration, cross-package builds, core E2E, multi-arch images, migrations *(must declare `on: merge_group:` on required workflows or PRs hang!)*.
  - *Tier 3 (`schedule` / tags / `workflow_dispatch`, 30–120+ min):* full cross-OS matrices, fuzzing, load/perf, DAST/soak.
- **Job-Split Breakeven Formula:** Every job pays fixed overhead `O_job = t_queue + t_provision + t_checkout + t_setup + t_cache + t_artifact + t_cleanup` (`~30–120s` on hosted Linux) plus whole-minute billing rounding. Splitting two independent tasks `(t_1, t_2)` reduces wall-clock time iff:

$$
O + \max(t_1, t_2) < O + t_1 + t_2 \iff \min(t_1, t_2) > \Delta O_{\text{var}}
$$

  **Worked Example** (`O = 45s`, `lint = 25s`, `typecheck = 35s`, `unit = 40s`):
  - *3 separate `ubuntu-latest` jobs (`$0.006/min`):* `70s, 80s, 85s` → wall-clock **`85s`**, bills `2+2+2 =` **`6 min` (`$0.036`)**.
  - *1 merged job (backgrounded `&` + `wait`) on 2-vCPU:* `45s + ~55s = 100s` → wall-clock `+15s`, bills **`2 min` (`$0.012`, `−67%` cost!)**.
  - *1 merged job on 4-vCPU (`$0.012/min`):* `45s + 40s = 85s` → **same wall-clock (`85s`), bills `2 min` (`$0.024`, `−33%` cost!)**.
  - *Cross-SKU offload:* Moving a 10-min lint off `macos-15` (`$0.062/min`) to `ubuntu-slim` (`$0.002/min`) saves **`$0.60/run`**.
- **Checkout & Artifact Tuning:** Keep `fetch-depth: 1` and `persist-credentials: false` on read-only jobs. Combine `fetch-depth: 0` with **`filter: blob:none`** *(blobless partial clone — distinct from treeless `filter: tree:0`)* when history is needed; add `sparse-checkout` + `sparse-checkout-cone-mode: true` in massive monorepos *(caveat: avoid on persistent workspace-reusing self-hosted runners!)*. Pre-pack `50k+` small files via `tar --zstd` (preserves POSIX executable bits & symlinks); use `compression-level: 0` for directories of pre-compressed zips, or **`upload-artifact@v7` `archive: false`** for **single files** (omits `name:`, pairs w/ `download-artifact@v8`, use unique matrix filenames to avoid HTTP 409). Set `retention-days: 1` on intermediate artifacts (default is 90 days!).
- **Matrix & Action-Type Overhead:** Replace full Cartesian cross-products (e.g., `3 OS × 4 runtimes × 3 DBs = 36 jobs`) with sparse diagonal `include:` matrices on PRs (`6–8 jobs`, **`−78% to −83%` compute**). Prefer **Composite actions** (`~0–2s`) or **`node24` JS actions** (`~1–3s`) over **Docker container actions** (`10–60s+` image pull, or **`1–5+ min`** if building a `Dockerfile` on-the-fly!). Never use QEMU for ARM64 Linux — native `ubuntu-24.04-arm` is **cheaper** (`$0.005` vs `$0.006/min`).

---

### 5.6 Security & Supply-Chain Guardrails During CI Optimization

Speed optimizations must never widen attack surface (illustrated by **Adnan Khan's [Cacheract](https://github.com/AdnanKhan/Cacheract)** cache-poisoning PoC, **CVE-2025-30066**, and **CVE-2025-36852**):

1. **Full 40-char SHA pinning:** Pin third-party (and ideally first-party) `uses:` refs to immutable commit SHAs via `pinact run` (`# vX.Y.Z` verified via `pinact run --verify`) + Dependabot/Renovate. Enforce org-wide "Require actions to be pinned to a full-length commit SHA".
2. **Minimal `permissions:`:** Default top-level `permissions: { contents: read }` (or `{}`), elevating per-job only (`packages: write`, `id-token: write`, `pull-requests: read`). Prefer **OIDC** (`id-token: write`) over long-lived static secrets.
3. **Cache isolation & `cache-mode`:** Set **`cache-mode: none`** (and `package-manager-cache: false` on `setup-node@v7`) inside signing/release/publishing workflows; run clean locked installs (`--frozen-lockfile` / `--locked` / `--require-hashes`). Never override default `cache-mode: read` on `pull_request_target` / `workflow_run` / `issue_comment`.
4. **Fork PR checkout protection:** Rely on `actions/checkout@v7` default refusal of untrusted fork PR checkouts under `pull_request_target` / `workflow_run`; treat `allow-unsafe-pr-checkout: true` as a critical security review gate.
5. **No untrusted `${{ }}` shell interpolation:** Always route PR-derived strings (titles, branches, `matrix.package` from changed paths, commit messages) through `env:` variables and quote `"$VAR"` in bash.
6. **Automated gates:** Run `actionlint`, `zizmor`, and `ghalint` in CI on every workflow PR.

---

## 6. Verified Implementation Examples (Late-2026 CLI & GitHub Actions YAML)

> [!TIP]
> **Immutable Pinning Reminder:** To avoid copying unverified hashes, snippets below use verified late-2026 major tags (except `astral-sh/setup-uv`, which enforces full semver/SHA pinning and includes a verified `v10.4.0` commit SHA). Run **`pinact run && pinact run --verify`** before committing to pin every `uses:` line to its exact 40-character SHA.

### Example 1: Null-Safe `gh api` + `jq` Baseline Profiler, Static Gate & Async OTel

```bash
# 1. Last 30 completed runs of primary CI workflow
gh run list --workflow ci.yml --status completed --limit 30 \
  --json databaseId,conclusion,event,headBranch,createdAt,updatedAt

# 2. Billable run timing & OS breakdown (active REST endpoint)
gh api repos/{owner}/{repo}/actions/runs/<RUN_ID>/timing

# 3. Per-job queue delay, execution time, and top 5 slowest individual steps per job
#    Null-guarded against skipped jobs/steps to prevent jq fromdateiso8601 crashes
gh api --paginate repos/{owner}/{repo}/actions/runs/<RUN_ID>/jobs \
  --jq '
    .jobs[]
    | select(.created_at != null and .started_at != null and .completed_at != null)
    | {
      job: .name,
      conclusion: .conclusion,
      runner: .runner_group_name,
      queue_sec: (((.started_at | fromdateiso8601) - (.created_at | fromdateiso8601))),
      exec_sec:  (((.completed_at | fromdateiso8601) - (.started_at | fromdateiso8601))),
      slow_steps: [
        .steps[]
        | select(.completed_at != null and .started_at != null)
        | { step: .name, sec: ((.completed_at | fromdateiso8601) - (.started_at | fromdateiso8601)) }
      ] | sort_by(-.sec) | .[:5]
    }'

# 4. Native Actions cache audit (replaces archived actions/gh-actions-cache)
gh api repos/{owner}/{repo}/actions/cache/usage
gh cache list --limit 50 --sort size_in_bytes --order desc

# 5. Optional multi-run summary via fchimpan/gh-workflow-stats (v0.4.1)
gh workflow-stats --org <OWNER> --repo <REPO> -f ci.yml --json

# 6. Mandatory post-edit static verification gate (note: zizmor JSON lines are 0-based!)
actionlint -format '{{json .}}'
zizmor --offline --format=json .github/workflows/
ghalint run
pinact run && pinact run --verify
```

**Optional async OTel export (`dash0hq/otel-cicd-action@v4` — zero hot-path overhead; `workflow_run` bills `>=1` rounded Linux min/run):**

```yaml
name: CI Telemetry Export
on:
  workflow_run:
    workflows: ["CI"]
    types: [completed]
permissions:
  actions: read
  contents: read
concurrency:
  group: ci-telemetry-${{ github.event.workflow_run.id }}
  cancel-in-progress: false
jobs:
  export-otel:
    runs-on: ubuntu-slim
    timeout-minutes: 5
    steps:
      - uses: dash0hq/otel-cicd-action@v4 # v4.2.0 — pin SHA via `pinact run`
        with:
          githubToken: ${{ secrets.GITHUB_TOKEN }}
          otlpEndpoint: ${{ vars.OTEL_EXPORTER_OTLP_ENDPOINT }}
          otlpHeaders: ${{ secrets.OTEL_EXPORTER_OTLP_HEADERS }}
          runId: ${{ github.event.workflow_run.id }}
```

### Example 2: Playwright Test-Level Sharding + Blob Reporter & HTML Merge

```yaml
name: Playwright Sharded E2E
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
concurrency:
  group: playwright-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

jobs:
  e2e:
    name: Playwright Shard ${{ matrix.shard }} / ${{ strategy.job-total }}
    timeout-minutes: 30
    runs-on: ubuntu-24.04
    strategy:
      fail-fast: false
      matrix:
        shard: [1, 2, 3, 4]
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: '22'
          cache: 'npm'
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - name: Run Playwright shard (test-level split)
        run: >-
          npx playwright test
          --fully-parallel
          --shard=${{ matrix.shard }}/${{ strategy.job-total }}
          --reporter=blob
          --retries=2
      - name: Upload blob report (skip double-zip; already .zip)
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v7
        with:
          name: blob-report-${{ matrix.shard }}
          path: blob-report/
          compression-level: 0
          retention-days: 1

  merge-reports:
    if: ${{ !cancelled() }}
    needs: [e2e]
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: '22'
          cache: 'npm'
      - run: npm ci
      - uses: actions/download-artifact@v8
        with:
          path: all-blob-reports
          pattern: blob-report-*
          merge-multiple: true
      - run: npx playwright merge-reports --reporter=html ./all-blob-reports
      - uses: actions/upload-artifact@v7
        with:
          name: playwright-html-report
          path: playwright-report/
          retention-days: 14
```

### Example 3: Race-Free `pytest-split` with Delta-Merged `.test_durations`

*(Note: When composing `pytest-split` with `pytest-xdist` `-n auto --dist worksteal`, keep collection deterministic and **omit `--store-durations`** during parallel worker execution; refresh durations from a serial job or merged `--junitxml` reports.)*

```yaml
name: Pytest Duration-Split CI
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read

jobs:
  test:
    name: Pytest Group ${{ matrix.group }} / ${{ strategy.job-total }}
    timeout-minutes: 25
    runs-on: ubuntu-24.04
    strategy:
      fail-fast: false
      matrix:
        group: [1, 2, 3, 4]
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/setup-python@v7
        with:
          python-version: '3.12'
          cache: 'pip'
      - run: pip install -r requirements-dev.txt pytest-split pytest-rerunfailures

      - name: Restore cached test durations (read-only)
        uses: actions/cache/restore@v6
        with:
          path: .test_durations
          key: pytest-durations-${{ runner.os }}-${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}
          restore-keys: |
            pytest-durations-${{ runner.os }}-

      - name: Snapshot baseline durations
        run: '[ -f .test_durations ] && cp .test_durations .test_durations.base || echo "{}" > .test_durations.base'

      - name: Run shard (serial within shard for race-free duration capture)
        run: >-
          pytest
          --splits ${{ strategy.job-total }}
          --group ${{ matrix.group }}
          --splitting-algorithm least_duration
          --store-durations
          --durations-path .test_durations
          --reruns 2
          --reruns-delay 1
          --junitxml=junit-${{ matrix.group }}.xml

      - name: Extract shard delta (default branch only)
        if: ${{ !cancelled() && github.event_name == 'push' && github.ref == format('refs/heads/{0}', github.event.repository.default_branch) }}
        env:
          SHARD_ID: ${{ matrix.group }}
        run: |
          python3 - <<'EOF'
          import json, os
          with open(".test_durations.base") as f:
              base = json.load(f)
          after = json.load(open(".test_durations")) if os.path.exists(".test_durations") else {}
          delta = {k: v for k, v in after.items() if k not in base or base[k] != v}
          with open(f"durations-delta-{os.environ['SHARD_ID']}.json", "w") as f:
              json.dump(delta, f)
          EOF

      - name: Upload shard duration delta
        if: ${{ !cancelled() && github.event_name == 'push' && github.ref == format('refs/heads/{0}', github.event.repository.default_branch) }}
        uses: actions/upload-artifact@v7
        with:
          name: pytest-delta-${{ matrix.group }}
          path: durations-delta-${{ matrix.group }}.json
          retention-days: 1

  merge-durations:
    needs: [test]
    if: ${{ !cancelled() && github.event_name == 'push' && github.ref == format('refs/heads/{0}', github.event.repository.default_branch) }}
    runs-on: ubuntu-24.04 # Ensures preinstalled python3; use `ubuntu-slim` if rewriting the merge step with `jq`
    timeout-minutes: 5
    steps:
      - uses: actions/cache/restore@v6
        with:
          path: .test_durations
          key: pytest-durations-${{ runner.os }}-${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}
          restore-keys: |
            pytest-durations-${{ runner.os }}-
      - uses: actions/download-artifact@v8
        with:
          path: deltas
          pattern: pytest-delta-*
          merge-multiple: true
      - name: Merge shard deltas into .test_durations
        run: |
          python3 - <<'EOF'
          import glob, json, os
          merged = json.load(open(".test_durations")) if os.path.exists(".test_durations") else {}
          for p in sorted(glob.glob("deltas/durations-delta-*.json")):
              with open(p) as f:
                  merged.update(json.load(f))
          with open(".test_durations", "w") as f:
              json.dump(merged, f, indent=2, sort_keys=True)
          print(f"Merged recorded tests: {len(merged)}")
          EOF
      - uses: actions/cache/save@v6
        with:
          path: .test_durations
          key: pytest-durations-${{ runner.os }}-${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}
```

### Example 4: `cargo-nextest` Build-Once, Archive & Hash-Partition (`archive: false`)

```yaml
name: Rust Nextest Archive & Partition
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read

jobs:
  build-tests:
    timeout-minutes: 30
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: dtolnay/rust-toolchain@stable # Pin SHA via pinact
      - uses: taiki-e/install-action@v2     # Pin SHA via pinact
        with:
          tool: cargo-nextest
      - run: cargo nextest archive --workspace --archive-file nextest-archive.tar.zst
      # archive: false accepts a single file ONLY and ignores `name:` (artifact name == basename)
      - uses: actions/upload-artifact@v7
        with:
          path: nextest-archive.tar.zst
          archive: false
          retention-days: 1

  run-tests:
    needs: [build-tests]
    timeout-minutes: 20
    runs-on: ubuntu-24.04
    strategy:
      fail-fast: false
      matrix:
        partition: [1, 2, 3, 4]
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: taiki-e/install-action@v2 # No rustc/cargo needed on test shards!
        with:
          tool: cargo-nextest
      - uses: actions/download-artifact@v8
        with:
          name: nextest-archive.tar.zst # Exact filename required when archive: false
          path: .
      - run: >-
          cargo nextest run
          --archive-file nextest-archive.tar.zst
          --workspace-remap .
          --partition hash:${{ matrix.partition }}/${{ strategy.job-total }}
          --retries 2
          --no-fail-fast

  doctests:
    name: Rust Doctests (not run by nextest)
    timeout-minutes: 20
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: dtolnay/rust-toolchain@stable
      - run: cargo test --doc --workspace
```

### Example 5: RAM-Backed (`tmpfs`) Non-Durable PostgreSQL Service Container

*(Verified for **`postgres:17-alpine`**. For **PostgreSQL 18+**, mount `--tmpfs /var/lib/postgresql:rw,noatime,size=512m` because PG 18 changed `VOLUME` to `/var/lib/postgresql` with `PGDATA=/var/lib/postgresql/18/docker`. Never pass `--name` inside `options:` — use `job.services.postgres.id`.)*

```yaml
name: Fast Ephemeral Postgres Integration Tests
on: [pull_request]
permissions:
  contents: read

jobs:
  integration:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    services:
      postgres:
        image: postgres:17-alpine
        env:
          POSTGRES_USER: ci_user
          POSTGRES_PASSWORD: ci_password
          POSTGRES_DB: ci_test
        ports:
          - 5432:5432
        options: >-
          --tmpfs /var/lib/postgresql/data:rw,noatime,size=512m
          --health-cmd "pg_isready -U ci_user -d ci_test"
          --health-interval 5s
          --health-timeout 5s
          --health-retries 5
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - name: Apply non-durable Postgres flags (CI ephemeral ONLY!)
        env:
          PG_CONTAINER: ${{ job.services.postgres.id }}
        run: |
          docker exec "$PG_CONTAINER" psql -U ci_user -d ci_test -v ON_ERROR_STOP=1 -c "
            ALTER SYSTEM SET fsync = 'off';
            ALTER SYSTEM SET synchronous_commit = 'off';
            ALTER SYSTEM SET full_page_writes = 'off';
            ALTER SYSTEM SET shared_buffers = '256MB';
          "
          docker restart "$PG_CONTAINER"
          for i in $(seq 1 30); do
            docker exec "$PG_CONTAINER" pg_isready -U ci_user -d ci_test >/dev/null 2>&1 && exit 0
            sleep 1
          done
          echo "PostgreSQL failed to restart in time" >&2
          exit 1
      - name: Run integration suite
        env:
          DATABASE_URL: postgres://ci_user:ci_password@localhost:5432/ci_test
        run: echo "Execute per-worker integration tests against $DATABASE_URL"
```

### Example 6: Split `actions/cache/{restore,save}@v6` + `lookup-only` Skip Pattern

```yaml
name: Split Cache & Lookup Example
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read

jobs:
  check-prewarmed:
    runs-on: ubuntu-slim
    timeout-minutes: 5
    outputs:
      exists: ${{ steps.lookup.outputs.cache-hit }}
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - id: lookup
        uses: actions/cache/restore@v6
        with:
          path: dist/
          key: dist-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('src/**', 'pnpm-lock.yaml') }}
          lookup-only: true

  build-and-test:
    needs: check-prewarmed
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - id: restore-deps
        uses: actions/cache/restore@v6
        with:
          path: ~/.cache/my-toolchain
          key: toolchain-${{ runner.os }}-${{ runner.arch }}-${{ hashFiles('**/deps.lock') }}
          restore-keys: |
            toolchain-${{ runner.os }}-${{ runner.arch }}-
      - if: steps.restore-deps.outputs.cache-hit != 'true'
        run: ./scripts/install-deps.sh
      # Save immediately on main only — prevents PR thrashing & preserves cache if tests fail
      - if: |
          github.event_name == 'push' &&
          github.ref == 'refs/heads/main' &&
          steps.restore-deps.outputs.cache-hit != 'true'
        uses: actions/cache/save@v6
        with:
          path: ~/.cache/my-toolchain
          key: ${{ steps.restore-deps.outputs.cache-primary-key }}
      - if: needs.check-prewarmed.outputs.exists != 'true'
        run: ./scripts/build.sh
      - run: ./scripts/test.sh
```

### Example 7: Python `uv` (Verified SHA), Node `pnpm@v6` Store & Rust `rust-cache@v2`

```yaml
name: Ecosystem Best-Practice Caching
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read

jobs:
  python-ci:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      # NEVER use floating @v10 — setup-uv dropped floating major/minor tags at v8.0.0!
      - uses: astral-sh/setup-uv@1db35dd8eee11c5894872e0b383ae6c406cf738d # v10.4.0 (update SHA for v10.4.2+)
        with:
          enable-cache: true
          cache-dependency-glob: "uv.lock"
          prune-cache: true # Runs `uv cache prune --ci` before saving
      - run: uv sync --locked --dev
      - run: uv run pytest

  node-ci:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      # Must run BEFORE setup-node so setup-node resolves `pnpm store path`
      - uses: pnpm/action-setup@v6 # v6.1.1 (use pnpm/setup for pnpm v11+); pin SHA via pinact
        with:
          run_install: false
      - uses: actions/setup-node@v7 # v7.2.0; caches global pnpm store (NOT node_modules)
        with:
          node-version-file: ".nvmrc"
          cache: "pnpm"
          cache-dependency-path: "pnpm-lock.yaml"
      - run: pnpm install --frozen-lockfile
      - run: pnpm test

  rust-ci:
    runs-on: ubuntu-24.04
    timeout-minutes: 25
    env:
      CARGO_INCREMENTAL: 0 # Prevents incremental DB bloat in CI caches
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: Swatinem/rust-cache@v2 # v2.9.3 (LGPL-3.0); pin SHA via pinact
        with:
          shared-key: "rust-ci-main"
          save-if: ${{ github.ref == 'refs/heads/main' }}
          cache-on-failure: true
      - run: cargo test --workspace --locked
```

### Example 8: Docker Buildx GHCR Lowercase Normalization + `mode=max` (vs. Scoped `type=gha`)

```yaml
name: Docker Multi-Stage Build & Cache
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read

jobs:
  build-registry-cache:
    name: Build (GHCR OCI Cache — recommended for >2 GB / multi-service)
    runs-on: ubuntu-24.04
    timeout-minutes: 25
    permissions:
      contents: read
      packages: write
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: docker/setup-buildx-action@v4 # docker-container driver required for mode=max
      - name: Normalize repository name to lowercase (required by GHCR)
        id: repo
        run: echo "name=${GITHUB_REPOSITORY,,}" >> "$GITHUB_OUTPUT"
      - name: Log in to GHCR
        if: github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository
        uses: docker/login-action@v4 # v4.8.0 (Nov 2026) — pin SHA via pinact
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}
      - name: Build and conditionally push (read-only cache on PRs)
        uses: docker/build-push-action@v7
        with:
          context: .
          tags: ghcr.io/${{ steps.repo.outputs.name }}/api:${{ github.sha }}
          # `outputs: type=registry,...` implies push; omit redundant `push:` key.
          outputs: >-
            ${{ (github.event_name == 'push' && github.ref == 'refs/heads/main')
            && 'type=registry,oci-mediatypes=true,compression=zstd'
            || '' }}
          cache-from: type=registry,ref=ghcr.io/${{ steps.repo.outputs.name }}/api:buildcache
          cache-to: >-
            ${{ (github.event_name == 'push' && github.ref == 'refs/heads/main')
            && format('type=registry,ref=ghcr.io/{0}/api:buildcache,mode=max,image-manifest=true,oci-mediatypes=true,compression=zstd', steps.repo.outputs.name)
            || '' }}

  build-gha-cache:
    name: Build (Scoped GHA Cache — small single-service repos)
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: docker/setup-buildx-action@v4
      - uses: docker/build-push-action@v7
        with:
          context: .
          push: false
          cache-from: type=gha,scope=api-linux-amd64
          cache-to: >-
            ${{ (github.event_name == 'push' && github.ref == 'refs/heads/main')
            && 'type=gha,scope=api-linux-amd64,mode=max'
            || '' }}
```

### Example 9: `dorny/paths-filter@v4` + `ubuntu-slim` Required Gate + `merge_group`

*(Configure **only `CI Gate`** as the required check in Branch Protection / Rulesets to prevent skipped-check deadlocks.)*

```yaml
name: Selective PR + Full Merge Queue CI
on:
  push:
    branches: [main]
  pull_request:
  merge_group:
    types: [checks_requested]

permissions:
  contents: read
  pull-requests: read # Required by dorny/paths-filter@v4 PR Files REST API mode

concurrency:
  group: >-
    ${{ github.workflow }}-${{
      github.event.pull_request.number ||
      github.event.merge_group.head_sha ||
      github.ref
    }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

jobs:
  changes:
    runs-on: ubuntu-slim
    timeout-minutes: 5 # <= 15 min hard cap on ubuntu-slim
    outputs:
      run_all: ${{ steps.mode.outputs.run_all }}
      backend: ${{ steps.filter.outputs.backend }}
      frontend: ${{ steps.filter.outputs.frontend }}
    steps:
      - id: mode
        env:
          EVENT_NAME: ${{ github.event_name }}
        run: |
          if [ "$EVENT_NAME" = "merge_group" ]; then
            echo "run_all=true" >> "$GITHUB_OUTPUT"
          else
            echo "run_all=false" >> "$GITHUB_OUTPUT"
          fi

      # pull_request uses GitHub REST API (no checkout needed).
      # push uses git diff, which breaks on default fetch-depth: 1; use blobless partial clone.
      - if: ${{ github.event_name == 'push' }}
        uses: actions/checkout@v7
        with:
          fetch-depth: 0
          filter: blob:none
          persist-credentials: false

      - id: filter
        if: ${{ steps.mode.outputs.run_all == 'false' }}
        uses: dorny/paths-filter@v4 # v4.0.3 (Node 24) — pin 40-char SHA via pinact
        with:
          filters: |
            backend:
              - 'services/backend/**'
              - 'packages/shared/**'
              - '.github/workflows/**'
              - 'uv.lock'
              - 'migrations/**'
            frontend:
              - 'apps/frontend/**'
              - 'packages/shared/**'
              - '.github/workflows/**'
              - 'pnpm-lock.yaml'

  backend-test:
    needs: [changes]
    if: ${{ needs.changes.outputs.run_all == 'true' || needs.changes.outputs.backend == 'true' }}
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - run: echo "Run backend test suite"

  frontend-test:
    needs: [changes]
    if: ${{ needs.changes.outputs.run_all == 'true' || needs.changes.outputs.frontend == 'true' }}
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - run: echo "Run frontend test suite"

  ci-gate:
    name: CI Gate
    needs: [changes, backend-test, frontend-test]
    if: ${{ always() }}
    runs-on: ubuntu-slim
    timeout-minutes: 5
    steps:
      - env:
          CHANGES_RESULT: ${{ needs.changes.result }}
          BACKEND_RESULT: ${{ needs.backend-test.result }}
          FRONTEND_RESULT: ${{ needs.frontend-test.result }}
        run: |
          if [ "$CHANGES_RESULT" != "success" ]; then
            echo "changes job failed ($CHANGES_RESULT)" >&2
            exit 1
          fi
          for res in "$BACKEND_RESULT" "$FRONTEND_RESULT"; do
            if [ "$res" != "success" ] && [ "$res" != "skipped" ]; then
              echo "Upstream job did not pass ($res)" >&2
              exit 1
            fi
          done
          echo "All applicable checks succeeded or were legitimately skipped."
```

### Example 10: Dynamic `fromJSON` Build-Once-Test-Many (`upload-artifact@v7` `archive: false`)

```yaml
name: Dynamic Monorepo Build-Once-Test-Many
on:
  pull_request:
    branches: [main]
  merge_group:
    types: [checks_requested]
permissions:
  contents: read
concurrency:
  group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.event.merge_group.head_sha || github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

jobs:
  plan:
    runs-on: ubuntu-slim
    timeout-minutes: 5
    outputs:
      matrix: ${{ steps.detect.outputs.matrix }}
      has_targets: ${{ steps.detect.outputs.has_targets }}
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          filter: blob:none
          persist-credentials: false
      - id: detect
        env:
          EVENT_NAME: ${{ github.event_name }}
          BASE_SHA: ${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha }}
        run: |
          if [ "$EVENT_NAME" = "merge_group" ]; then
            TARGETS='["api","web","worker"]'
          else
            CHANGED=$(git diff --name-only "${BASE_SHA}...HEAD" -- 'packages/' | cut -d/ -f2 | sort -u)
            TARGETS=$(printf '%s\n' "$CHANGED" | jq -R -s -c 'split("\n") | map(select(length > 0))')
          fi
          COUNT=$(echo "$TARGETS" | jq 'length')
          echo "matrix=$TARGETS" >> "$GITHUB_OUTPUT"
          echo "has_targets=$([ "$COUNT" -gt 0 ] && echo true || echo false)" >> "$GITHUB_OUTPUT"

  build:
    needs: plan
    if: needs.plan.outputs.has_targets == 'true'
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    strategy:
      fail-fast: false
      matrix:
        package: ${{ fromJSON(needs.plan.outputs.matrix) }}
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - name: "Build & pack package (env: avoids shell injection on PR-derived paths)"
        env:
          PKG: ${{ matrix.package }}
        run: |
          ./scripts/build-pkg.sh "$PKG"
          tar --zstd -cf "dist-${PKG}.tar.zst" "packages/${PKG}/dist"
      - uses: actions/upload-artifact@v7
        with:
          # Unique filename prevents HTTP 409 collision; `name:` is ignored with archive: false
          path: dist-${{ matrix.package }}.tar.zst
          archive: false
          retention-days: 1
          if-no-files-found: error

  test:
    needs: [plan, build]
    if: needs.plan.outputs.has_targets == 'true'
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    strategy:
      fail-fast: false
      max-parallel: 12
      matrix:
        package: ${{ fromJSON(needs.plan.outputs.matrix) }}
        shard: [1, 2]
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/download-artifact@v8
        with:
          name: dist-${{ matrix.package }}.tar.zst
      - name: Unpack & run sharded tests
        env:
          PKG: ${{ matrix.package }}
          SHARD: ${{ matrix.shard }}
        run: |
          tar --zstd -xf "dist-${PKG}.tar.zst"
          ./scripts/test-pkg.sh "$PKG" --shard="${SHARD}/2"

  ci-gate:
    name: CI Gate
    if: always()
    needs: [plan, build, test]
    runs-on: ubuntu-slim
    timeout-minutes: 5
    steps:
      - env:
          RESULTS: ${{ toJSON(needs.*.result) }}
        run: |
          echo "Upstream job results: $RESULTS"
          if echo "$RESULTS" | jq -e 'any(. == "failure" or . == "cancelled")' >/dev/null; then
            echo "::error::One or more required upstream jobs failed or were cancelled."
            exit 1
          fi
```

### Example 11: Zero-Dependency Native `git diff` Path Filter

*(Eliminates third-party supply-chain exposure like CVE-2025-30066 **and** bypasses GitHub REST API's 3,000-file truncation ceiling.)*

```yaml
  changes-native:
    name: Detect changes (native git diff)
    runs-on: ubuntu-slim
    timeout-minutes: 5
    outputs:
      backend: ${{ steps.diff.outputs.backend }}
      frontend: ${{ steps.diff.outputs.frontend }}
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          filter: blob:none # Blobless partial clone (commits & trees, skips file blobs)
          persist-credentials: false
      - id: diff
        env:
          EVENT_NAME: ${{ github.event_name }}
          PR_BASE_SHA: ${{ github.event.pull_request.base.sha }}
          PUSH_BEFORE: ${{ github.event.before }}
        run: |
          set -euo pipefail
          ZERO_SHA="0000000000000000000000000000000000000000"
          if [[ "$EVENT_NAME" == "pull_request" ]]; then
            BASE="$PR_BASE_SHA"
          elif [[ -n "$PUSH_BEFORE" && "$PUSH_BEFORE" != "$ZERO_SHA" ]] && git cat-file -e "${PUSH_BEFORE}^{commit}" 2>/dev/null; then
            BASE="$PUSH_BEFORE"
          else
            # Fail open on initial branch push or unreachable force-push commit
            echo "backend=true" >> "$GITHUB_OUTPUT"
            echo "frontend=true" >> "$GITHUB_OUTPUT"
            exit 0
          fi
          CHANGED=$(git diff --name-only "$BASE" HEAD)
          if echo "$CHANGED" | grep -qE '^(services/backend/|packages/shared/|\.github/workflows/ci\.yml)'; then
            echo "backend=true" >> "$GITHUB_OUTPUT"
          else
            echo "backend=false" >> "$GITHUB_OUTPUT"
          fi
          if echo "$CHANGED" | grep -qE '^(apps/frontend/|packages/shared/|\.github/workflows/ci\.yml)'; then
            echo "frontend=true" >> "$GITHUB_OUTPUT"
          else
            echo "frontend=false" >> "$GITHUB_OUTPUT"
          fi
```

---

## 7. Real-World Engineering Case Studies & Benchmarks

Every empirical claim below is tagged with an explicit **Evidence Classification Badge** so readers distinguish peer-reviewed studies and first-party production postmortems from vendor-published benchmarks:

- **`Peer-Reviewed`** — Academic paper (`arXiv` / ICSE) paired with production validation.
- **`1st-Party Engineering Postmortem`** — Direct engineering report on the team's own production CI system *(note where the author also sells a related product)*.
- **`Independent Open-Harness`** — Inspectable, reproducible public benchmark harness (`runs-on-demo/benchmark-public`; note RunsOn is itself a runner vendor operating the harness).
- **`Vendor-Published`** — Commercial vendor benchmark comparing its own product vs. GitHub-hosted baselines *(normalize pre-2026 dollar figures against GitHub's Jan 1, 2026 rate cut from `$0.008` → `$0.006/min`)*.

### 7.1 Master Empirical Benchmark Matrix *(24 Verified Rows, Deduplicated Across Tracks 2 & 4)*

| # | Organization / Source | Date | Stack / Scale | Primary Bottleneck | Key Techniques Applied | Baseline → Optimized | Headline Delta | Evidence Badge |
| :-: | :--- | :---: | :--- | :--- | :--- | :--- | :---: | :--- |
| 1 | **Meta PTS** ([Blog](https://engineering.fb.com/2018/11/21/core-data/predictive-test-selection/) · [arXiv:1810.05286](https://arxiv.org/abs/1810.05286)) | 2018-11-21 | Meta production monorepo (ICSE-SEIP 2019) | Transitive dependency explosion triggering huge test suites | ML Predictive Test Selection running `~33%` of dependent tests | Full transitive suite → `~1/3` executed (`>99.9%` fault recall, `>95%` failure recall) | **`−67%`** test volume · **`−50%`** infra cost (`2×`) | `Peer-Reviewed` |
| 2 | **Uber — SubmitQueue ML** ([Blog](https://www.uber.com/blog/slashing-ci-costs-at-uber/) · [arXiv:2501.03440](https://arxiv.org/abs/2501.03440)) | 2025-06-23 | Uber monorepo SubmitQueue (ICSE 2025 paper) | Redundant speculative CI compute & long tail latency | ML build-time prediction + probabilistic scheduling | Pre-ML SubmitQueue → probabilistic scheduler *(companion paper metrics)* | **`−53%`** CI resource · **`−44%`** CPU · **`−37%`** p95 wait | `Peer-Reviewed` |
| 3 | **Uber — Large Diff Bypass** ([Blog](https://www.uber.com/blog/bypassing-large-diffs-in-submitqueue/)) | 2023-08-31 | Uber monorepo SubmitQueue | Head-of-line blocking by hours-long large diffs | Out-of-order landing via speculative tree path verification (BLRD) | Serialized queue wait → out-of-order bypass | **`−74%`** wait time to land | `1st-Party Engineering Postmortem` |
| 4 | **Uber — Go Monorepo** ([Blog](https://www.uber.com/blog/how-we-halved-go-monorepo-ci-build-time/)) | 2022-06-22 | Go monorepo (`50M+` LoC) | Coarse Bazel build/test dependency graphs | Fine-grained Bazel dependency pruning & target graph refactoring | Baseline Go monorepo CI turnaround → pruned graph | **`~−50%`** turnaround time | `1st-Party Engineering Postmortem` |
| 5 | **GitHub** ([Blog](https://github.blog/2024-03-06-how-github-uses-merge-queue-to-ship-hundreds-of-changes-every-day/)) | 2024-03-06 | `github/github` (`500+` eng, `2,500` PRs/mo) | Merge contention & 15-PR legacy train cap | GitHub Merge Queue (`merge_group`), batching & speculative builds | `15` changes max/deploy → `30+` changes/deploy | **`−33%`** avg wait to ship (`2×+` batch) | `1st-Party Engineering Postmortem` *(1st-party product)* |
| 6 | **Shopify — Fast CI** ([Post 1](https://shopify.engineering/spark-joy-by-running-fewer-tests) · [Post 2](https://shopify.engineering/keeping-developers-happy-with-a-fast-ci)) | 2020–2021 | Core Rails monolith (`170,000+` tests, `ci-queue`) | **68%** pre-test overhead + full suite on every PR | Dynamic selective testing, overhead trimming, stabilization | p95 **`45 min → 18 min`** (target `<10m`); stability `88% → 97%`; full `<2%` PRs | **`−60%`** p95 time · **`~−25%`** compute | `1st-Party Engineering Postmortem` |
| 7 | **Shopify — Test Budget** ([Blog](https://shopify.engineering/test-budget-time-constrained-ci-feedback)) | 2022-03-07 | Core Rails monolith (`170,000+` tests) | Time-constrained feedback on large selective suites | Prioritized risk-ranked *Test Budget* cutoff (median selective `~40%` of global) | APFD `0.6425 → 0.7525`; running **`70%`** of selective suite surfaced target failures | `50%` failures at p5 cutoff; **`+0.11`** APFD | `1st-Party Engineering Postmortem` |
| 8 | **Google TAP Flakiness** ([Testing Blog](https://testing.googleblog.com/2017/04/where-do-our-flaky-tests-come-from.html)) | 2017-04 | Google monorepo (TAP; companion May 2016 post) | Baseline flakiness problem sizing | Empirical measurement across massive repo | **`~1.5%`** of all test runs flaky; **`~16%`** of unique tests show flakiness | Baseline sizing benchmark | `1st-Party Engineering Postmortem` |
| 9 | **Slack — E2E Pipeline** ([Blog](https://slack.engineering/optimizing-our-e2e-pipeline/)) | 2025-04-14 | Monorepo E2E (`~200+` tests) | Rebuilding frontend assets on non-frontend diffs (`~50%` waste) | `git diff` change detection + internal CDN caching of built assets | `~10 min` (`5m` build + `5m` test) → skip redundant frontend build | **`−60%`** build freq · **`−50%`** skipped-run time | `1st-Party Engineering Postmortem` |
| 10 | **Slack — Backend** ([Blog](https://slack.engineering/build-better-software-to-build-software-better/)) | 2025-11-06 | Quip & Slack Canvas backend | Monolithic 60-min builds blocking pre-merge PRs | Frontend/backend decoupling + Bazel build graph | **`60 min → ~10 min`** | **Up to `−83%`** (`6×` speedup) | `1st-Party Engineering Postmortem` |
| 11 | **Slack — Mobile** ([Blog](https://slack.engineering/mobile-developer-experience-at-slack/)) | 2022-10-12 | iOS & Android mobile apps | Monolithic Xcodebuild & serial Android tests | iOS: Bazel + `bazel-diff` + disk cache; Android: `Fuel` on Firebase | iOS **`50m → 9m`** avg (`4.5m` min); Android **`50+m → <20m`** | **`−82%`** iOS · **`>−60%`** Android | `1st-Party Engineering Postmortem` |
| 12 | **Canva** ([Blog](https://canva.dev/blog/engineering/faster-continuous-integration-builds-at-canva/)) | 2024-07-30 | Monorepo (`100k+` build graph nodes) | E2E on critical path 80% of time + flaky retries + Bazel misses | Critical-path analysis, E2E CPU tuning (`−7–10m`), flake fixes, Bazel dedup | Avg PR CI-to-merge **`~80 min → <30 min`** (low **`15 min`**) | **`>−62.5%`** *(up to `−81%`)* | `1st-Party Engineering Postmortem` |
| 13 | **Rust (`rustc` / Kobzol)** ([Blog](https://kobzol.github.io/rust/ci/2023/07/30/how-to-improve-rust-compilers-ci-in-2023.html)) | 2023-07-30 | `rust-lang/rust` GHA PGO try builds | Unused docs/Clippy builds, duplicate rustc rebuilds, LLVM LTO | Skip unused (`−10m`), drop duplicate (`−15m`), drop initial LLVM LTO (`>1000s → ~70s`) | **`150 min (2.5 hr) → ~60+ min`** | **`~−55% to −60%`** | `1st-Party Engineering Postmortem` *(OSS maintainer)* |
| 14 | **Supabase** ([Blog](https://supabase.com/blog/packaging-supabase-with-nix)) | 2024-04-25 | Postgres packaging on GHA | Non-deterministic repeated source/extension builds | Nix deterministic builds + binary caching inside GHA | **`~40 min → 1–5 min`** | **`−87.5% to −97.5%`** | `1st-Party Engineering Postmortem` |
| 15 | **PostHog** ([Blog](https://posthog.com/blog/setting-up-super-fast-cypress-tests-on-github-actions)) | 2020-06-10 | Python/JS app + Cypress on GHA | Cold installs & serial Cypress tests | `pip`/Yarn/build caching + parallel Cypress | **`>10 min → ~5 min`** | **`~−50%`** | `1st-Party Engineering Postmortem` |
| 16 | **Jamf** *(Develocity PTS case study)* | Pre-2026 | Large JVM/Gradle fleet (`thousands` builds/mo) | Pre-rollout PTS accuracy validation | Multi-week Develocity PTS offline Simulator | Verified **`99%+`** prediction accuracy prior to global rollout | **`99%+`** recall accuracy | `1st-Party Engineering Postmortem` *(case study)* |
| 17 | **RunsOn Open Suite** ([Site](https://runs-on.com/benchmarks) · [Repo](https://github.com/runs-on-demo/benchmark-public)) | 2025–2026 | 4-vCPU x64 cold builds (`spotify-player` + `opencode`) | Slower default cloud vCPU clock & disk I/O | Drop-in runner swap w/ caches disabled (median) | GHA **`6m 06s`** → Avrea `2m 24s` · Namespace `2m 42s` · Blacksmith `3m 22s` · RunsOn `3m 38s` · WarpBuild `3m 46s` · Ubicloud `4m 27s` | **`−27% to −61%`** (`1.37×–2.54×`) | `Independent Open-Harness` *(vendor-operated)* |
| 18 | **Sentry** ([Blog](https://blog.sentry.io/monitor-your-ci-performance-using-sentry/)) | 2026-11-10 | CI workflows w/ Sentry span tracing | Opaque sum-of-minutes hiding job/step variance (`9m` vs `15m`) | Distributed span tracing over workflows/jobs/steps | Relative reduction reported *(no raw aggregate minute totals published)* | **`−71%`** CI run time | `Vendor-Published` *(1st-party eng. blog)* |
| 19 | **Depot — Next.js** ([Blog](https://depot.dev/blog/comparing-github-actions-and-depot-runners-for-2x-faster-builds)) | 2024-09-20 | Next.js cached build (2-vCPU Linux) | Slow GHA cache I/O + 1-min rounding (`4m+ → 5m`) | Depot runner + remote cache + per-second billing | GHA 5 min (`$0.04` @ 2024 / **`$0.03` @ 2026**) → Depot **`$0.012`** | **`−57%`** time · **`−60%`** cost *(2026 norm.)* | `Vendor-Published` |
| 20 | **Depot — Bazel gRPC** ([Blog](https://depot.dev/blog/faster-bazel-builds-with-remote-cache)) | 2025-02-25 | gRPC Bazel build | Cacheless / slow remote cache throughput | Depot runner + high-throughput Bazel remote cache | GHA `35.88m` cold / `19.75m` cached → Depot `15.23m` cold / **`1.55m`** cached | **`−92%`** vs GHA cached | `Vendor-Published` |
| 21 | **Blacksmith — Jest** ([Blog](https://www.blacksmith.sh/blog/how-to-run-jest-tests-faster-in-github-actions)) | 2024-04-29 | Jest test suite on GHA | Serial / 2-vCPU test saturation | Vertical (16 vCPU) vs. horizontal sharding (`8×` 2-vCPU) | 2-vCPU `~19m` → 16-vCPU **`3m 34s`** · `8×2` shard **`2m 44s`** | **`−81%`** vert · **`~−85%`** shard (`~+25%` cost) | `Vendor-Published` |
| 22 | **Ubicloud — ARM64** ([Blog](https://www.ubicloud.com/blog/ubicloud-hosted-arm-runners-100x-better-price-performance)) | 2024-01-17 | PostHog ARM64 container build | QEMU software emulation on x64 | Native ARM64 KVM bare-metal runners | x64 QEMU → Native ARM64 *(pre-dates GHA std ARM64 pricing)* | **`−90%`** (`10–10.5×` faster) | `Vendor-Published` |
| 23 | **GitHub Platform** ([Artifacts v4](https://github.blog/changelog/2023-12-14-github-actions-artifacts-v4-is-now-generally-available/) · Cache v2) | 2023 / 2025 | GitHub-hosted artifact & cache backends | Legacy backend serialization & upload latency | Azure Blob immutable Artifacts v4; Twirp Cache Service v2 | Worst-case artifact transfer `−90%`; cache upload `−80%` | Up to **`−90%`** art. / **`~−80%`** cache ul | `Vendor-Published` *(1st-party)* |
| 24 | **Test Tool Claims** (`cargo-nextest`, Develocity PTS, CloudBees Smart Tests, Currents.dev) | 2025–2026 | Rust workspaces / enterprise JVM / E2E suites | Serial test binaries / full suites / static sharding | Process-per-test / ML PTS / dynamic E2E queue | `cargo-nextest`: **`3×`** (100% tests); Develocity PTS: **`50%–70%`**; CloudBees: up to **`90%`**; Currents: **`30%–50%+`** | `30%–90%` | `Vendor-Published` |

### 7.2 Detailed Open-Harness 4-vCPU x64 Cold-Build Breakdown *(Row #17)*

| Provider (4 vCPU x64, caches disabled) | Rust Cold (`spotify-player`) | TypeScript Cold (`opencode`) | Combined Median | Speedup vs. GHA |
| :--- | :---: | :---: | :---: | :---: |
| **GitHub-Hosted (Baseline)** | `4m 01s` (`241s`) | `2m 05s` (`125s`) | **`6m 06s` (`366s`)** | `1.00×` |
| **Avrea** *(tracked in same dataset)* | `1m 36s` (`96s`) | `48s` | **`2m 24s` (`144s`)** | **`2.54×`** |
| **Namespace** | `1m 46s` (`106s`) | `56s` | **`2m 42s` (`162s`)** | **`2.26×`** |
| **Blacksmith** | `2m 02s` (`122s`) | `1m 20s` (`80s`) | **`3m 22s` (`202s`)** | **`1.81×`** |
| **RunsOn** (`m8azn.xlarge`) | `1m 55s` (`115s`) | `1m 43s` (`103s`) | **`3m 38s` (`218s`)** | **`1.68×`** |
| **WarpBuild** | `2m 28s` (`148s`) | `1m 18s` (`78s`) | **`3m 46s` (`226s`)** | **`1.62×`** |
| **Ubicloud (Premium)** | `2m 44s` (`164s`) | `1m 43s` (`103s`) | **`4m 27s` (`267s`)** | **`1.37×`** |

### 7.3 January 2026 Cost-Normalization Key Takeaways

1. **Adjust historical vendor savings claims downward for GitHub's `−25%` to `−39%` Jan 1, 2026 price cut:** Depot's Sept 2024 Next.js comparison (#19) cited `$0.04` on GitHub (`5 min × $0.008/min` → `−70%` savings). At GitHub's 2026 `$0.006/min` rate, `5 min` costs `$0.03` — Depot's `$0.012` still saves **`−60%`**, driven primarily by **per-second billing** and faster completion.
2. **Sharding vs. vertical scaling trades `~+25%` cost for lower wall-clock:** Blacksmith's Jest study (#21) showed `8×` 2-vCPU shards beat one 16-vCPU VM (`2m 44s` vs `3m 34s`) at `~+25%` compute overhead from duplicated checkout/setup.
3. **Never ship QEMU for ARM64 Linux builds:** Native ARM64 is **`10×` faster** (#22) *and* **`16.7%–40%` cheaper** on GitHub-hosted runners in 2026.

---

## 8. Comparative Analysis & Strategic Synthesis

### 8.1 What Already Works Well & Should Be Reused

1. **Zero-infrastructure telemetry:** [`cli/cli`](https://github.com/cli/cli) (`gh api`, `gh run`, `gh cache`), [`fchimpan/gh-workflow-stats`](https://github.com/fchimpan/gh-workflow-stats), and [`kesin11/actions-timeline`](https://github.com/kesin11/actions-timeline) cover raw job/step timestamps, historical percentiles, cache storage inspection, and Mermaid Gantt summaries with zero SaaS sign-up.
2. **Deterministic workflow safety trio:** [`rhysd/actionlint`](https://github.com/rhysd/actionlint) (schema + `${{ }}` typing + ShellCheck + Pyflakes) + [`zizmorcore/zizmor`](https://github.com/zizmorcore/zizmor) (`cache-poisoning`, injection, permissions) + [`suzuki-shunsuke/pinact`](https://github.com/suzuki-shunsuke/pinact) (immutable 40-char SHA pinning & verification), optionally paired with [`suzuki-shunsuke/ghalint`](https://github.com/suzuki-shunsuke/ghalint) (`timeout-minutes`).
3. **Open-source runtime, binary, & ecosystem caching actions:** [`taiki-e/install-action`](https://github.com/taiki-e/install-action), [`jdx/mise-action`](https://github.com/jdx/mise-action), [`astral-sh/setup-uv`](https://github.com/astral-sh/setup-uv) (`prune-cache: true`), [`pnpm/action-setup@v6`](https://github.com/pnpm/action-setup), [`Swatinem/rust-cache@v2`](https://github.com/Swatinem/rust-cache), and [`ruby/setup-ruby`](https://github.com/ruby/setup-ruby).
4. **Native test-runner primitives & unified OSS wrappers:** Playwright `--fully-parallel --shard` + blob merge, Vitest `--reporter=blob` + `related --changed`, `pytest-xdist` + `pytest-split` + `pytest-testmon`, `cargo-nextest` archives, `gotestsum --rerun-fails`, and [`rwx-research/captain`](https://github.com/rwx-research/captain) / [`Shopify/ci-queue`](https://github.com/Shopify/ci-queue) / [`rwx-research/abq`](https://github.com/rwx-research/abq).
5. **Self-hosted cache & runner foundations:** [`falcondev-oss/github-actions-cache-server`](https://github.com/falcondev-oss/github-actions-cache-server) (`MIT`, Twirp v2), [`buchgr/bazel-remote`](https://github.com/buchgr/bazel-remote), [`actions/actions-runner-controller`](https://github.com/actions/actions-runner-controller), [`github-aws-runners/terraform-aws-github-runner`](https://github.com/github-aws-runners/terraform-aws-github-runner), [`openai/tart`](https://github.com/openai/tart), and [`ubicloud/ubicloud`](https://github.com/ubicloud/ubicloud).
6. **Prior-art skill design patterns:** Progressive disclosure (`SKILL.md` + `references/*.md`) from `github-actions-efficiency`, and critical-path vs. billed runner-minute separation (`wall_clock.py`) from `starslingdev/skills`.

### 8.2 What Is Missing or Poorly Implemented Across the Ecosystem

1. **No unified agent skill bridges *workflow YAML* + *build/cache layer* + *test-suite internals*.** Existing skills stop at `.github/workflows/*.yml`, missing the #1 bottleneck once basic YAML waste is cleared: what happens *inside* the slowest `run:` step (unsharded E2E specs, un-`tmpfs`'d Postgres, cold compiler caches, `RUN --mount=type=cache` misses, `node_modules` anti-patterns).
2. **Pervasive staleness in LLM training data, templates, and community rules:** Legacy `@v4` pre-Node-24 tags, deleted `catchpoint/workflow-telemetry-action` (404), archived `actions/gh-actions-cache`, shut-down BuildJet / Cirrus / Earthly, floating `setup-uv@v10` (broken since `v8.0.0`), PG 17 vs. PG 18 `VOLUME` paths, and outdated `upload-artifact@v7` `archive: false` `name:` usage.
3. **Missing native cache *effectiveness* telemetry:** GitHub's API reports cache *bytes* and *keys* (`gh cache list`), **not hit/miss ratios or save/restore transfer seconds**. Very few lightweight scripts detect thrashing caches (`T_expected > T_cold`).
4. **Absent quantitative breakeven guardrails:** Almost no existing guide computes whether sharding a 4-minute job actually increases cost via whole-minute billing rounding (`ceil(d/60)`), or whether caching `node_modules` is slower than clean `pnpm`.
5. **No mandatory security + correctness gate in speed skills:** Aggressive caching, `pull_request_target`, dynamic matrices, and changed-file scripts introduce injection and cache-poisoning regressions unless gated by `actionlint` + `zizmor` + `pinact`.
6. **Blind spots on licensing & supply-chain governance:** Existing prompts rarely surface `AGPL-3.0`/`LGPL-3.0`/`MPL-2.0` obligations, `gradle/actions@v6` split licensing, `CVE-2025-30066`, `CVE-2025-36852`, or absent root `LICENSE` files.
7. **Zero first-party skills** in Antigravity Marketplace, `anthropics/skills`, `claude-plugins-official`, or `openai/plugins`.

### 8.3 Where Existing Tools Overlap (Overlap & Redundancy Matrix)

| Problem Space | Overlapping Solutions | Practical Selection Rule |
| :--- | :--- | :--- |
| **GHA API access (agents)** | `gh` CLI vs. `github/github-mcp-server` vs. community GHA MCPs | **`gh` CLI + local scripts** for bulk pagination/math; **official `github-mcp-server`** when shell is unavailable; **skip** small community MCP forks. |
| **GHA cache CLI** | Native `gh cache` vs. `actions/gh-actions-cache` | Always **`gh cache`** (`gh-actions-cache` is archived). |
| **OTel trace export** | `dash0hq/otel-cicd-action` vs. `inception-health` vs. OTel `githubreceiver` | Single/few repos: **`dash0hq/otel-cicd-action@v4`**. Org-wide zero-minute cost: **`githubreceiver`** (accepting Alpha). |
| **Runner telemetry** | Catchpoint (404) vs. `step-security/workflow-telemetry-action` vs. `harden-runner` | Never Catchpoint (**404**). Ad-hoc CPU/RAM/I/O: **`workflow-telemetry-action`**. Continuous egress EDR: **`harden-runner`**. |
| **Workflow static linting** | `actionlint` vs. `zizmor` vs. `ghalint` vs. `gha-security-review` | Combine **`actionlint`** (correctness) + **`zizmor`** (security); add **`ghalint`** for `timeout-minutes`; layer **`gha-security-review`** for business-logic threats. |
| **Polyglot linting** | `super-linter` vs. `megalinter` vs. native linters (`ruff`/`biome`) | Fastest CI: **native prebuilt linters**. Drop-in polyglot: `megalinter` narrow flavor (`AGPL-3.0`) or `super-linter` **`slim`** (`MIT`). |
| **Path filtering** | Native `paths:` vs. `dorny/paths-filter@v4` vs. `tj-actions/changed-files` vs. `git diff` | Non-required workflow: **native `paths:`**. Required checks: **native `git diff`** (zero dep, no 3k cap) or SHA-pinned **`dorny/paths-filter@v4`**. Avoid unpinned `tj-actions`. |
| **Local parity / DAGs** | `nektos/act` vs. `dagger/dagger` vs. `earthly/earthly` | Never Earthly (**inactive**). Keep GHA YAML dry-runs: **`nektos/act`**. Full programmable BuildKit DAG + OTel: **`dagger/dagger`**. |
| **Self-hosted GHA cache** | `falcondev-oss` vs. `runs-on/cache` vs. BoringCache vs. Depot | Custom self-hosted / ARC: **`falcondev-oss`** (`MIT`, Twirp v2, zero YAML change). On RunsOn: **Magic Cache**. Hosted Docker/multi-CI: **Depot** (or monitor BoringCache). |
| **Monorepo builds** | Turborepo vs. Nx vs. Moon vs. Pants vs. Bazel vs. Buck2 | Small–med JS: **Turborepo**. JS + E2E atomization: **Nx**. Polyglot web/backend: **Moon**. Python-heavy polyglot: **Pants**. Enterprise 100+ dev RBE: **Bazel** (or **Buck2** for C++/Rust infra teams). |
| **Test splitting** | Native `--shard` vs. `pytest-split`/`captain` vs. `ci-queue`/`abq` vs. Knapsack/Currents | `2–4` uniform shards: **native `--shard`**. `4–12` shards zero-infra: **LPT timing splitter**. `8+` noisy/E2E shards: **dynamic queue** (OSS Redis/Rust or SaaS). |
| **Test retries** | `nick-fields/retry` vs. native test-level retries | **`nick-fields/retry`** strictly for network/infra blips; **native runner retries** for all test assertions. |
| **Flaky analytics SaaS** | Datadog vs. BuildPulse vs. Trunk vs. Mergify | Match existing stack: Datadog (APM shops), Trunk/Mergify (w/ Merge Queue), BuildPulse (standalone / runner-bundled). |

### 8.4 Build vs. Extend Decision Analysis

| Evaluation Criterion | Option A: Extend `github/awesome-copilot` (`github-actions-efficiency`) | Option B: Extend `starslingdev/skills` (`ci-speedup`) | Option C: Build New Lightweight Composable `SKILL.md` | Option D: **Hybrid Strategy** *(New Composable Skill + Upstream PRs)* |
| :--- | :---: | :---: | :---: | :---: |
| **Deterministic Profiling Script** | Poor *(upstream repo favors prompt-only markdown; high review friction for Python/JQ scripts)* | Strong *(already has `wall_clock.py`)* | **Strong** *(minimal, self-contained, zero-dep read-only profiler)* | **Strong** |
| **Full-Stack Depth (YAML + Cache + Tests + Docker + Runners)** | Weak *(scoped strictly to generic GHA YAML efficiency)* | Moderate *(strong scheduling math; thin test/Docker/cache)* | **Complete** *(progressive-disclosure stack refs loaded only when matched)* | **Complete** |
| **Late-2026 Baseline & Antigravity Compatibility** | Moderate *(Copilot-centric governance)* | Moderate *(early-stage vendor repo, `~76` stars)* | **Exact control** *(Node 24 tags, CVE/sunset ledger, Antigravity native)* | **Exact control** |
| **Maintenance & Upstream Coupling Risk** | Medium *(slow org PR turnaround; cannot enforce opinionated security gates)* | High *(small vendor repo ownership & roadmap drift)* | Low *(tiny `<2.5k`-token core + slim reference sheets; zero custom binaries)* | **Low** |
| **Ecosystem Reuse / Anti-NIH Score** | High | High | High *(wraps `gh`, `actionlint`, `zizmor`, `pinact`, native sharders)* | **Highest** *(also shares late-2026 fixes upstream!)* |
| **Time to Production Value** | Slow (PR review cycle) | Slow (external fork/PR) | **Fast (1–2 days)** | **Fast** *(ship locally first, optionally upstream small fixes)* |

**Justified Verdict:** **Choose Option C (or Option D Hybrid) — Build a NEW, ultra-lightweight, composable `SKILL.md` package licensed under `MIT` or `Apache-2.0`**, *strictly* as an orchestration and judgment layer — **zero** new CI engine, cache server, linter binary, or test-splitting framework. Borrow the progressive-disclosure folder structure from `github/awesome-copilot` (`MIT`) and the critical-path vs. billed-minute methodology inspired by `starslingdev/skills` (`MIT`, with clean attribution if reusing any code). Optionally contribute targeted late-2026 tag/deprecation fixes back upstream to `github/awesome-copilot`.

```mermaid
flowchart LR
    subgraph Skill["Proposed Lightweight Agent Skill (Orchestration & Judgment)"]
        Core["SKILL.md core (<2,500 tokens): 6-step loop & rules"]
        Refs["On-demand references: cache math, test split, Docker, runners, 2026 ledger"]
        Prof["Tiny read-only script: p50/p90/p95, critical path, rounding tax"]
    end
    subgraph Exec["Existing Deterministic Tools (Do NOT Reimplement)"]
        GH["gh CLI / github-mcp-server + gh-workflow-stats"]
        Lint["actionlint + zizmor + ghalint + pinact"]
        Test["Playwright / Vitest / pytest-split / cargo-nextest / captain"]
        Cache["actions/cache v6 / setup-uv / pnpm v6 / rust-cache / Buildx"]
        Mono["Turborepo / Nx / Pants / Bazel / dorny paths-filter v4"]
    end
    Core --> Prof
    Core --> Refs
    Prof -->|"Read-only API queries"| GH
    Core -->|"Generate targeted diffs"| Test
    Core -->|"Generate targeted diffs"| Cache
    Core -->|"Generate targeted diffs"| Mono
    Core -->|"Mandatory pre-PR gate"| Lint
```

---

## 9. Recommended Architecture & Scope for a Future Lightweight Agent Skill (Proposal Only)

> [!NOTE]
> **Proposal Only — Not Implemented:** Per task constraints, **none** of the files below have been created in `<workspace>/`. This section serves solely as an actionable blueprint for a future implementation phase.

### 9.1 Progressive-Disclosure Layout & Target Token Budget

```text
ci-cd-optimizer/
├── SKILL.md                      # Lean dispatcher + 6-step loop + guardrails
├── scripts/
│   └── profile_gha.py            # Read-only stdlib Python wrapper over `gh api`
└── references/                   # Loaded ONLY when matched to repo stack
    ├── baseline-2026.md          # Current action majors, pricing, CVEs, sunsets, licenses
    ├── caching-and-docker.md     # Breakeven math, split restore/save, Buildx #1512
    ├── test-acceleration.md      # Stack recipes (JS/TS, Py, Rust, Go, JVM, tmpfs PG)
    ├── dag-and-runners.md        # Concurrency, merge_group, ubuntu-slim, runner matrix
    └── reporting-template.md     # Standardized before/after wall-clock + USD table
```

| File | Always Loaded? | Target Size (approx. tokens) | Purpose |
| :--- | :---: | :---: | :--- |
| `SKILL.md` | Yes (when triggered) | **`1,500–2,200`** | Core decision loop, stop rules, breakeven triggers, verification commands |
| `scripts/profile_gha.py` | Executed (not pasted) | **`0` context tokens** *(outputs compact JSON)* | Computes `p50`/`p90`/`p95`, queue vs. exec, critical path, rounding waste, cache GB |
| Each `references/*.md` | Conditional (1–2 per run) | **`800–1,400` each** | Copy-safe late-2026 snippets & stack caveats |
| **Total Typical Active Context** | — | **`~3,000–4,800` tokens** | Prevents bloated mega-prompts while preserving deep accuracy |

### 9.2 Six-Step Agent Execution Loop

1. **Profile First (Read-Only):** Run `profile_gha.py` over the last `30–50` completed runs (separating `pull_request` vs. `main`, cold vs. warm cache, `p50`/`p90`/`p95`). Never propose edits without baseline numbers.
2. **Classify Primary Bottleneck:** Assign the critical path to one of four buckets: **Queue/Provisioning**, **Redundant Triggers / Unchanged Paths**, **Setup / Cache / Artifact I/O**, or **Build / Test Execution** (plus flaky re-run tax).
3. **Check Repo Hygiene & Anti-Staleness Ledger:** Scan `.github/workflows/**` for deleted/sunset deps (`catchpoint`, `buildjet-*`, `cirrus`, `earthly`), `CVE-2025-30066` tag ranges, `CVE-2025-36852` Nx bucket plugins, pre-Node-24 action majors, missing `timeout-minutes`, missing `concurrency:`, and copyleft/split/missing licenses.
4. **Propose Ranked Top-3 Changes:** Score candidates by `(Critical-Path Seconds Saved × Runs/Month) / Engineering Risk`, showing **both** projected wall-clock merge-wait delta *and* whole-minute billed USD delta (checking cache & job-split breakeven equations before adding caches or shards!). Wait for approval before invasive Tier-3 rewrites (monorepo build system / runner migration).
5. **Apply & Run Mandatory Static Gate:** After minimal scoped edits, execute `actionlint -format '{{json .}}'`, `zizmor --offline --format=json .github/workflows/` *(remember 0-based lines!)*, `ghalint run`, and `pinact run && pinact run --verify`. Never skip fixing reported `cache-poisoning`, `template-injection`, or missing-permission errors.
6. **Verify Post-Change Delta:** Instruct/schedule verification across `15–30` post-merge runs comparing cold vs. warm `p50`/`p95`, total rounded billable USD, and post-merge trunk break rate (confirming zero defect-recall regression).

### 9.3 Anti-Hallucination Traps Built Into the Skill

| Common LLM Mistake | Deterministic Guardrail Rule |
| :--- | :--- |
| Emitting fabricated 40-char commit SHAs | **Never invent a SHA.** Emit verified tag + `# pin via pinact`, then run `pinact run` locally. |
| Writing `uses: astral-sh/setup-uv@v10` | Floating major/minor tags removed at `v8.0.0` (Mar 2026) — pin exact semver or SHA. |
| Passing `name:` with `upload-artifact@v7` `archive: false` | Single file only; `name:` is ignored (uses basename); unique filenames inside matrices to avoid HTTP 409. |
| Passing `--name` or `-c fsync=off` in `services.postgres.options` | `options:` maps to `docker create` (runner injects `--name`). Use `job.services.postgres.id` + `ALTER SYSTEM`. |
| Using `/var/lib/postgresql/data` on PostgreSQL 18+ | PG 18 changed `VOLUME` to `/var/lib/postgresql` (`PGDATA=/var/lib/postgresql/18/docker`). |
| Omitting `pull-requests: read` or `fetch-depth: 0` on `dorny/paths-filter@v4` | PR REST API needs `pull-requests: read` (no checkout); `push` needs `fetch-depth: 0` + `filter: blob:none` (**blobless**). |
| Claiming `--cache-to mode=max` exports `RUN --mount=type=cache` | False (`moby/buildkit#1512`); daemon-local snapshots require persistent BuildKit or manifest-only layers. |
| Interpolating `${{ matrix.package }}` directly inside `run:` | Route PR-derived matrix values through `env:` and double-quote `"$VAR"`. |
| Recommending `KnapsackPro/knapsack_pro-pytest` / `brentjo/junit-splitter` | Non-existent canonical repos — route to `pytest-split` / `r7kamura/split-tests-by-timings` / `captain`. |
| Mixing `pytest-split --store-durations` across concurrent shards / `xdist` | Causes silent write races — capture delta artifacts and merge on default branch only. |
| Referencing `actions/setup-java@v7` or `pnpm/action-setup@v4` | Latest verified: `actions/setup-java@v6` (no `@v7`), `pnpm/action-setup@v6` (`v6.1.1`). |

### 9.4 Explicit Non-Goals / Out of Scope

- **Not a custom CI runner, SaaS dashboard, cache proxy, or static analyzer** — delegate execution strictly to existing tools (`gh`, `actionlint`, `zizmor`, `pinact`, `falcondev-oss`, `captain`).
- **Not a hot-path PR gate** — never invoke an LLM agent synchronously inside blocking PR workflows solely to optimize CI (use interactive dev sessions or asynchronous scheduled `github/gh-aw` / `claude-code-action` runs).
- **Not a production deployment / Terraform / CD orchestrator** — scope stays strictly on build, lint, cache, test, and workflow execution speed/cost.
- **Not a local benchmark harness** — never claim `nektos/act` wall-clock numbers represent GitHub-hosted cloud runner speedups.

---

## 10. Research Methodology, Verification Ledger & Disclaimers

All facts, release tags, CVEs, licensing terms, benchmark claims, and pricing snapshots were gathered via live web search and `search_marketplace` queries on **`2026-12-06`**, split across four specialist tracks (`@skills-scout`, `@test-opt`, `@cache-build`, `@gha-benchmarks`) and independently audited via `search_web` spot-checks and YAML/CLI inspection by `@verifier`. Every track passed after one revision round (`4/4 PASS`).

### 10.1 Independent Verification Summary

| Track | Owner | Items Audited | 7-Dim Coverage | Key Issues Caught & Corrected Before Synthesis | Verdict |
| :---: | :--- | :--- | :---: | :--- | :---: |
| **1** | `@skills-scout` | 53 entries | **53/53 (100%)** | Fixed `dorny/paths-filter` missing `pull-requests: read` + shallow `push` checkout; `jq` null-timestamp crash & top-5 comment; `CircleCI-Public/mcp-server-circleci` `Apache-2.0`; `setup-node` `v7.2.0`; `setup-uv` no-floating-tags; Jan 2026 USD rates | **PASS** |
| **2** | `@test-opt` | 35 entries | **35/35 (100%)** | Fixed `--name pg_ci` `docker create` collision → `job.services.postgres.id`; `pull-requests: read` + dropped unneeded PR checkout; `shell: python` → `python3 - <<'EOF'`; `7 → 8 GB` private RAM; `cache-mode` + Nov 2025 cache tiers; inline primary URLs | **PASS** |
| **3** | `@cache-build` | `~29` major systems | **Complete** | Fixed `"treeless"` → `"blobless"` (`filter: blob:none`, ×3); updated mid-2026 `cache-mode`; aligned `docker/login-action@v4`, `setup-go@v7`, `setup-java@v6` (no `@v7`), `cachix@v17–@v18`; GHCR lowercase + removed redundant `push:`; added Bazel remote-cache `Compatibility` lines *(minor `pnpm/action-setup` `@v4/@v5` delta standardized to `@v6` `v6.1.1` here)* | **PASS** |
| **4** | `@gha-benchmarks` | 13 runners + 16 case studies (19 rows) | **13/13 (100%)** | Fixed `upload-artifact@v7` `archive: false` ignored `name:` bug; moved PR-derived `${{ matrix.* }}` to `env:`; `cache@v5 → @v6`; `setup-node` `v5` vs `v6+` auto-cache; added Uber `arXiv:2501.03440`; clarified Ubicloud `$2.50` credit math | **PASS** |

### 10.2 Volatile Metadata, Licensing & Scope Disclaimers

1. **Approximate star counts & rolling patches:** GitHub star counts (`~`) and minor patches drift continuously after `2026-12-06`; unverified fields are explicitly flagged rather than interpolated.
2. **Missing / unverified SPDX licenses:** Do **not** copy, fork, or vendor code from `manutej/luxor-claude-marketplace`, `scruplelesswizard/split-tests`, or `donnerbart/split-tests-java-action` without author clarification (no standard root `LICENSE` displayed → default all-rights-reserved copyright). Verify root SPDX on `Ekstazi` and `tj-actions/changed-files` before enterprise redistribution.
3. **Live vendor pricing:** Third-party SaaS list prices (Blacksmith, WarpBuild, Namespace, Depot, Ubicloud, Datadog, BuildPulse, Trunk, Mergify, CloudBees, Develocity) fluctuate by volume tier and contract commitment — verify live calculators before procurement.
4. **Intentional scope boundaries:** GitHub's native **Artifact Attestations / SBOM** build-time impact and deep **non-GitHub CI parity** (GitLab CI, Buildkite Pipelines, CircleCI) are intentionally light given the primary GitHub Actions focus. Workflows pinning `ubuntu-24.04` remain reproducible while `ubuntu-26.04` / `macos-26` rollout proceeds on `*-latest`.
5. **Workspace integrity:** `<workspace>/` was inspected by zero write operations and remains completely untouched.

### 10.3 Exhaustive Raw Research Scratch Files

- Verification Audit Ledger: [verification-log.md](./verification-log.md)
- Track 1 — Existing Skills, Plugins, Telemetry & Reusable Workflows: `<research-archive>/scratch/01-skills-and-tooling.md`
- Track 2 — Automated Testing Acceleration & Sharding: `<research-archive>/scratch/02-test-optimization.md`
- Track 3 — Intelligent Caching, Incremental Builds & Path Filtering: `<research-archive>/scratch/03-caching-incremental-builds.md`
- Track 4 — Workflow Architecture, Runners & Real-World Benchmarks: `<research-archive>/scratch/04-workflow-runners-benchmarks.md`
