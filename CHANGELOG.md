# Changelog

All notable changes to **`ci-craft`** (`bilalabic/ci-craft`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-12-22

### Added

- **Unified closed-loop CLI (`skills/ci-craft/scripts/ci-craft.mjs` + `bin: ci-craft`) & `17` modular `scripts/lib/*.mjs` engines:** Consolidates diagnosis, causal planning, work-graph coordination, and diff verification into one zero-dependency CLI (`--format json|compact|md|sarif`) while keeping `audit-ci.mjs`, `profile-ci.mjs`, `analyze-tests.mjs`, and `calc-breakeven.mjs` as 100% backward-compatible thin wrappers:
  - `plan` — one-shot 4-way causal ROI synthesis (`simulateDagDelta` counterfactual ranking on `merge_blocking_wall_sec`, slack-shadow detection, and `<= 2` cited H2 `context_slices[]`), cutting initial CLI turns from `6` to `1` (`-83.33%`), cold P50 latency by `3.28×` (`555.15ms → 169.43ms`), and payload tokens by `-64.12%` with all `6/6` decision fields preserved.
  - `diagnose` — unified `C×T×P×O` workspace inventory, static/taint findings, and joined multi-workflow DAG spine (`workspace.mjs`, `workflow-graph.mjs`, `causal-planner.mjs`).
  - `orchestrate` — single-agent complexity gate (`<= 2` files or `< 1.5×` projected speedup stays single-agent) and Bernstein-disjoint `owns_files[]` parallel wave compiler (`orchestrator.mjs`, eliminating `58.67% → 0.00%` naive parallel file collisions).
  - `snapshot` & `verify` — deterministic baseline capture and sub-100ms (`66.05ms` P50) 7-guard post-edit diff verifier (`verifier.mjs`: file scope, required branch-protection checks incl. 2-step rename bridges, deploy preservation, `needs:`/`CI Gate` DAG integrity, taint/security regressions, anti-bar-lowering checks, and AST claim verification; `8/8` bad-diff catch rate, `0/3` valid-diff false rejects).
  - `audit`, `profile`, `tests`, and `calc` — direct subcommand aliases for workflow auditing (`--sarif-file`), CI trace/live profiling, 6-format test timing analysis, and deterministic breakeven/flake/bench math.
- **YAML 1.2 Line-AST, GitHub Actions expression & cross-job taint engine (`yaml-lite.mjs`, `expr-gha.mjs`, `workflow-graph.mjs`, `taint.mjs`, `rules-gha.mjs`, `rules-gitlab.mjs`):** Parses anchors/aliases, merge keys (`<<:`), GitLab `!reference`, `fromJSON`, explicit `?` mapping keys, local composite actions, reusable `workflow_call` inputs/outputs, cross-step `$GITHUB_OUTPUT` / `$GITHUB_ENV` writes, cross-job `needs.*.outputs` taint propagation, DAG cycles, dangling `needs:`, and fail-closed `CI Gate` aggregators (`0` AST divergences vs. `yaml@2` across `96` YAML files; `36/36` adversarial torture corpus recall up from `12/36`, `0/6` benign control false positives).
- **Zero-container composite GitHub Action (`action.yml`):** Enables `uses: bilalabic/ci-craft@v2.0.0` on `ubuntu-slim` or standard Node 24 runners in `<1s` with `command: audit|plan|verify|orchestrate`, `$GITHUB_STEP_SUMMARY` Markdown reports, `exit-code` / `findings-count` / `verdict` / `report-path` outputs, and optional `sarif-file` export for GitHub Code Scanning.
- **4-axis head-to-head benchmark & 16-vector fuzz harness (`tests/torture-and-ab-bench.mjs`, `npm run bench:v2`):** Reproducible A/B harness comparing tagged `v1.2.0` (`45161f0`) against `v2.0.0` across adversarial torture recall, ACI turn/token/latency efficiency, parallel wave safety & 7-guard `verify`, cold CLI throughput (`2.67×` faster on 2-workflow repos at `89.12ms` P50; `6.53×` faster on 20-workflow/400-file monorepos at `115.45ms` P50), `20/20` SHA-256 output determinism, and `16` malformed-input fuzz vectors (`FZ01..FZ16`).
- **Expanded behavioral & trigger evaluations (`evals/`):** Expanded `evals/triggers.json` to **`48`** prompts (`20` positive, `12` borderline, `16` negative in a `24/24` train/test split) and `evals/evals.json` to **`12`** tasks (`41` fixture files, `59` outcome strings + `13` protocol strings, **`74`** deterministic checks: `67` outcome + `7` protocol; `12/12` `run-graders.mjs --self-test`).

### Changed

- **Streamlined `SKILL.md` & H2 slice-level progressive disclosure (`slices.mjs`):** Rewrote `skills/ci-craft/SKILL.md` in plain imperative prose (`85` lines, `-43.2%` vs. `v1.0.0`, `2,504 / 3,300` conservative tokens) stating the engineering rationale behind each rule, delegating `C×T×P×O` classification and causal ranking to `ci-craft.mjs plan`, and loading at most **`2` H2 `context_slices[]`** (`{ file, start_line, end_line }` across `34` indexed H2 sections in the `8` `references/*.md` guides) instead of whole files.
- **Documentation & editorial SVGs:** Updated `README.md`, `docs/architecture.md`, `docs/installation.md`, `docs/benchmarks.md`, `CONTRIBUTING.md`, `SECURITY.md`, and `docs/assets/{architecture,benchmarks}-{dark,light}.svg` for the `32`-file skill tree, unified `ci-craft.mjs` CLI, composite `action.yml`, YAML 1.2 Line-AST taint engine, and 4-axis benchmark report.

### Fixed

- **YAML parser duplicate-key & BOM edge cases (`FZ04`, `FZ07`):** Fixed duplicate mapping-key shadowing (`FZ04`) and UTF-8 / UTF-16 BOM handling (`FZ07`) uncovered by the 16-vector fuzz suite (`0` crashes and `0` silent blindness bugs across `80` fuzz runs).
- **Eval grader false negatives (`evals/graders/run-graders.mjs`, `evals/evals.json`):**
  - Added per-check `scope` (`all` default, or `code` = non-diff fenced blocks only) on `T01-D3`, `T05-D1..D3`, and `T09-D3` so reports quoting removed `permissions: write-all` or `--yolo` in prose no longer false-fail.
  - Narrowed `T03-D6` to `Measured-CI-Live` used as an active label so negated prose ("this is not `Measured-CI-Live`") passes, and widened `T08-D1` offline refusal phrasing.
  - Added `protocol.response_language: "en"` with non-English prose `warnings[]` (English stopword ratio `< 0.08`) and expanded `--self-test` coverage.

### Security

- **Cross-step & cross-job taint tracking + post-edit 7-guard diff verification:** Tracks untrusted event inputs across `$GITHUB_OUTPUT`, `$GITHUB_ENV`, `needs.*.outputs`, reusable `workflow_call` boundaries, and local composite actions, while `ci-craft.mjs verify` rejects newly introduced `${{ }}` script injections, weakened `continue-on-error: true` gates, deleted or `.skip`ped tests, `sleep()` padding, orphaned required checks, and footnote-spoofed numeric claims.
- **Hardened composite GitHub Action (`action.yml`):** Passes all action inputs via `env:` with strict `case` allowlists (`command`, `format`, `fail-on-error`) and `set -f` glob-disabled array tokenization (zero shell `eval`).

## [1.2.0] - 2026-12-07

### Added

- **Real public OSS profile examples (`docs/examples/`):** Read-only `Measured-CI-Live` snapshots of two MIT-licensed GitHub repositories ([`rhysd/actionlint`](./docs/examples/rhysd-actionlint.md) showing `exec`-bound matrix rounding waste, and [`zizmorcore/zizmor`](./docs/examples/zizmorcore-zizmor.md) showing a `102.95%` cache-quota overflow with volatile Windows key churn), clearly separating `$0.00` public GitHub charges from modeled `private-list-equivalent` USD.
- **Multi-harness plugin manifests:** Thin `.cursor-plugin/plugin.json`, `.codex-plugin/plugin.json`, and `.agents/plugins/marketplace.json` alongside `.claude-plugin/marketplace.json` (zero duplicated skill prose; `npx skills add ./ --list` still discovers `1` skill).
- **SARIF 2.1.0, `poutine`, and opt-in `--online` auditing (`audit-ci.mjs`):** Added `--format sarif` for code-scanning integration, optional native `poutine` (`v1.1.6`) delegation under `--use-native`, opt-in `--online` flag to enable online `zizmor` audits (offline by default), and additional rules including `GHA-ARTIFACT-ARCHIVE-FALSE`, AI-agent workflow guards, and dependency release cooldown unit checks.
- **Blocking-spine, merge-queue & volatile-cache profiling (`profile-ci.mjs`):** Added `--required-checks <csv>` (`blocking_spine` latency), `merge_queue` (`merge_group`) summary aggregation, `unfetched_runs` counter when `--max-requests` caps pagination, `rate_basis: "mixed"` / `"default-estimate"`, and `volatile_key_churn` prefix tracking.
- **Three new test-report parsers (`analyze-tests.mjs`):** Added `go-json` (`go test -json`), `vitest-json`, and `.NET trx` (`trx`) with byte-bounded reads and strict DTD/XXE rejection on XML inputs.
- **Three new `calc-breakeven.mjs` subcommands:** Added `flake` (binomial + Wald SPRT repeat sizing), `runner` (runner SKU preset/rate cost-speed comparison), and `verify-report` (checks Markdown report claims and provenance labels against structured JSON).
- **Materialized agent evaluation harness (`evals/`):** Expanded `evals/triggers.json` to **`40`** prompts (`20/20` train/test split, `16` positive / `10` borderline / `14` negative) and `evals/evals.json` to **`10`** tasks backed by **`29`** synthetic fixture files (`evals/fixtures/task-01/`..`task-10/`) and **`61`** deterministic checks split into fair `outcome_checks` vs. `protocol_checks`, plus zero-dependency `evals/graders/run-graders.mjs --self-test`, `pass@k` / `pass^k` metrics, and `5/5 × 2` retirement policy.

### Changed

- **Tighter skill core & `<= 2` refs/task default:** Compressed `skills/ci-craft/SKILL.md` to **`100` lines** (`-4.2%` vs. `v1.1.0`, `-42.6%` vs. `v1.0.0`) and all `9` distributed Markdown files to **`641` lines** (`-3.8%` vs. `v1.1.0`, `-26.5%` vs. `v1.0.0`).
- **Refreshed `assets/baseline.json` & `references/platform-baseline.md` (`2026-12-07`):** Updated runner lifecycle (`ubuntu-26.04*`, `xcode-27*` GA; `ubuntu-22.04` and `macos-15` deprecated; `macos-13/14` retired), Cache v2 retention/overage limits, runtime EOLs (Node `20/25`, Python `3.9/3.10`, Go `1.24/1.25`, PostgreSQL `14`, Java non-LTS, `gradle/build-cache-node` EOL `2026-12-31`), npm OIDC publishing note, and `16` verified security advisory entries (incl. `trivy-action` and AI-agent workflow actions).
- **Documentation & SVG refresh:** Pointed README Release badge to GitHub's `releases/latest`; replaced the zero-finding sample snippet with a real `r5-rounding-tax.json` profile (`183s` exec → `6 min` billed, `49.17%` rounding waste) and actionable sample audit excerpt; expanded live dogfooding CI table to all `N = 5` completed runs (`p50 = 52s`, `$0.0176`/run avg modeled private-list eq., `$0.00` public actual); added Gemini CLI `--consent`, `npm run check`, and `gh skill install --pin` notes; updated `docs/assets/benchmarks-{dark,light}.svg` and `architecture-{dark,light}.svg` headlines, phase labels, and `N = 11` fixture metrics.
- **Tier-A verifier commands:** Updated `pinact` command to `pinact run --check --verify-comment` (with `--fix=false --no-api` for offline runs since `--fix` defaults true in `v5.0.2`), added `poutine`, and clarified `zizmor .` vs. `--offline`.

### Security

- **Static literal subprocess dispatch:** Restricted subprocess calls in bundled scripts to static literal executable names (`execFileSync('<bin>', argv, { shell: false })`).
- **Expanded indirect prompt-injection sanitization (`lib/stats.mjs`):** `sanitizeIdentifier()` now strips Unicode Tags (`U+E0000–U+E007F`), variation selectors (`U+180B–U+180F`, `U+FE00–U+FE0F`, `U+E0100–U+E01EF`), Unicode format characters (`\p{Cf}`), and Zalgo combining-mark runs (`\p{M}{3,}`) alongside ANSI/OSC-ST escapes and control characters.
- **Immutable releases & tag protection:** Enabled GitHub Immutable Releases and `refs/tags/v*` ruleset protection (`gh skill publish --dry-run` returns `ok`).
- **XML parser hardening:** Extended strict `<!DOCTYPE` / `<!ENTITY` rejection (no DTD/XXE resolution) to the new `.NET TRX` parser in `analyze-tests.mjs`.

## [1.1.0] - 2026-12-07

### Added

- **Split documentation & editorial SVG visuals** *(initially landed on `main` in `482ab7a`)*: streamlined `README.md`, extracted `docs/installation.md`, `docs/architecture.md`, and `docs/benchmarks.md`, and added `6` dark/light WCAG-AA editorial SVGs under `docs/assets/`.
- **Single machine-readable platform baseline (`skills/ci-craft/assets/baseline.json` + `scripts/lib/baseline.mjs`):** Consolidates action major/patch tags, runner per-minute USD rates, runtime EOL dates, active CVEs, and sunsetted services into one `schema_version: 1` JSON source shared across scripts and synced with `references/platform-baseline.md`.
- **Intra-job test timing & flake analyzer (`skills/ci-craft/scripts/analyze-tests.mjs`):** Zero-dependency, strictly read-only `O3` parser for **JUnit XML**, **CTRF JSON**, and **Playwright JSON** reports (bounded reads, no DTD/XXE) outputting slowest items, flaky/retried test detection, sanitized identifiers, optional LPT `--shards` preview, and `tasks_csv` ready for `calc-breakeven.mjs split --tasks`.
- **Conditional mobile reference (`skills/ci-craft/references/mobile-ci.md`):** On-demand `8`th 1-hop guide covering Xcode 26 / Tuist build caching, Android x86_64 `/dev/kvm` vs. ARM64 runner traps, and Windows Defender exclusions (`0` tokens for non-mobile repos).
- **Live optional GitLab CI profiling (`profile-ci.mjs --platform gitlab --repo <group/project>`):** Uses authenticated `glab api` read-only calls (within `--max-requests`) alongside offline `--input <path|->` piping, plus `--cache-limit-gb` and `--provenance`.
- **Repository-level agent evaluation suite (`evals/`):** Excluded from user installs; adds `evals/triggers.json` (`20` routing prompts: positive/borderline/hard-negative) and `evals/evals.json` (`8` paired `with_skill` vs. `without_skill` tasks), plus `tests/fixtures/traces/README.md` (`R8` note) and sample test-report fixtures.
- **Native linter delegation (`audit-ci.mjs --use-native`):** Optionally runs locally installed `actionlint` / `zizmor` read-only (`confidence: "native+heuristic"`), retaining fast offline heuristic scanning by default.
- **CI matrix & self-audit (`.github/workflows/ci.yml`):** Tests both Node.js `22` and `24` LTS legs, removes duplicate `gh skill publish --dry-run` invocations, and runs `audit-ci.mjs --root . --mode audit --fail-on-error` on every commit.

### Changed

- **Skill compression & 4-phase workflow:** Replaced rigid 7-step prose with **4 workflow phases** (*Inspect & Measure → Plan & Price → Apply & Verify → Re-measure & Report*) separating hard safety invariants from engineering judgment, cutting `SKILL.md` by **`-40.1%`** (`266` → `148` lines) while tightening CI caps (`SKILL.md <= 250 L / <= 3,300 B/2.8 tok`).
- **Expanded trigger routing `description` (`867/1,024` chars):** Improves positive recall across Docker/BuildKit caching, JUnit/Playwright timing analysis, merge queues, macOS/ARM64 runners, and Buildkite/CircleCI while sharpening negative boundaries.
- **Upgraded static validator & test harness (`tests/validate-skill.mjs`, `11 → 13` checks; `tests/scripts.test.mjs`, `41 → 67` tests across `9` suites; `tests/benchmark-fixtures.mjs`, `41 → 42` checks):** Validates Markdown and HTML (`src`/`srcset`/`href`) exact-case links across repo `.md` files, enforces `owner/repo@<40-hex>` SHA binding on `.github/workflows/*.yml`, verifies text files incl. `.svg` UTF-8/LF encoding plus XML & GitHub Camo safety (Check #12), and checks `assets/baseline.json` + `evals/*.json` schema integrity (Check #13).
- **Dynamic release badge & UX docs (`README.md`, `docs/installation.md`, `docs/architecture.md`, `docs/benchmarks.md`, `CONTRIBUTING.md`):** Switched to dynamic Shields.io GitHub release badge; documented `Node >= 22.20` / `npx.cmd`, tag-first (`gh skill`) vs. `main`-first (`npx skills`) resolution, Claude Code `/ci-craft:ci-craft` namespace, `gh skill update --unpin`, safe non-nesting manual copies, `skills-lock.json` cleanup, `audit-ci.mjs` exit codes (`0`/`1`/`2`) & `-h`, sample offline audit output, all 4 chart provenance labels in `alt` text, and live CI run `47646495152` (`52s`).
- **Research archive hygiene (`docs/research/`):** Added `ARCHIVAL SNAPSHOT` callouts to all 3 historical files, expanded `docs/research/README.md` with repository lineage and an errata table, and marked `docs/research/** linguist-documentation` in `.gitattributes` (plus explicit `*.svg text eol=lf`).
- **SVG visual sync (`docs/assets/architecture-{dark,light}.svg`, `benchmarks-{dark,light}.svg`):** Widened the top orbital label mask `<rect>` from `540px` to `576px` to prevent monospace clipping on macOS/Linux, synced architecture labels to 4 phases, 8 reference ticks, 4 CLI scripts, and `assets/baseline.json`, and cleaned axis/draft-comment details.

### Fixed

- **Critical copy-paste reference bugs:** Fixed Postgres `tmpfs` recipe (`psql -c` multi-statement `ALTER SYSTEM` transaction error + `docker restart` wiping `tmpfs`), removed guaranteed-miss GitLab `fallback_keys: [pnpm-store-]` (exact-match only), and corrected invalid `vitest related --changed` to `vitest run --changed`.
- **Reference recipe & methodology defects:** Fixed `pytest-split` cache key thrash and bare `json.load` crash, fail-open `CI Gate` `jq` check, `merge_group` `paths-filter` skip, missing GHCR `packages: write`, missing `cargo-nextest` checkout / `--workspace-remap .`, GitLab `lint` default-branch skip, `ubuntu-slim` missing Docker daemon caveat, `pnpm/action-setup` `packageManager`/`version:` note, cross-file contract alignment (`>= 2%`, `R1–R3`, `W >= 2`, `<dir>/scripts/...`, `primary_bottleneck`), and replaced insufficient `5–10×` flaky repeat guidance with a statistically powered binomial repeat table; refreshed `setup-uv` (`v10.4.2`), resolved unverified patch notes, and clarified `CVE-2025-36852` dates.
- **`profile-ci.mjs`, `calc-breakeven.mjs` & `lib/stats.mjs`:** Fixed public-repo `/timing` `total_ms: 0` silent billing via `repo_visibility` + `rate_basis` warning, fixed partial re-run (`Re-run failed jobs`) wasted-minute inflation, fixed `resolveGhaRate` precedence for macOS/GPU/ARM large & mixed-case `--rates`, added pagination and `.github/workflows/` prefix handling, added `--provenance`, `--dl-mb-per-sec` / `--ul-mb-per-sec` (`MB/s` clarity), `--merged-rate-usd`, cross-subcommand flag validation, and `before.p50 === 0` `null` guard, and added exact permutation DP Mann-Whitney U for small tied samples (`exact-dp-tied`).
- **`audit-ci.mjs`:** Fixed GitLab flow-mapping rules (`default: { interruptible: true }`, `rules: [{ changes: ... }]`), `6` `GHA-EXPR-INJECTION` step/format/block-scalar bypasses, reusable-workflow caller `uses:` SHA checks & job-level `timeout-minutes` scoping, `actions/cache` `!` negation false positive, `permissions: read-all` false positive, comment/quote stripping and anchored runner-label checks, SHA pin comment `# vN` stale-major hint, GitLab `cache:` arrays & job-name delimiter boundaries, `7` polyglot monorepo detectors, and comment-stripped `axes.ci` (`P3`) classification.
- **Documentation & benchmark harness fixes:** Corrected CI claim for `npx skills add ./ --list`, clarified raw byte verification vs. `gh skill install` frontmatter injection, fixed `C3` monorepo rollup wording (`T1` + `[asymmetric]`), refreshed stale compliance snapshot counts (`O1`), quoted invalid unquoted `env: ` YAML scalar in archived Phase 1 Example 10, and fixed `benchmark-fixtures.mjs` `--warmup 0`, `IMPROVED` assertion, and `ACMRD` diff filter.

### Security

- **`SECURITY.md`:** Replaced code-wrapped advisory URL with a clickable [GitHub Security Advisories](https://github.com/bilalabic/ci-craft/security/advisories/new) link documenting Private Vulnerability Reporting, bounded `analyze-tests.mjs` parsing, optional live `glab` scope, and Unicode bidi/zero-width + OSC-ST sanitization in `sanitizeIdentifier()`.
- **Archival redaction:** Redacted local workstation CLI authentication topology and classic OAuth token scope details from `docs/research/phase2-architecture-adr.md` (`15` redacted archive lines total).

## [1.0.0] - 2026-12-06

### Added

- **Canonical cross-agent skill (`skills/ci-craft/SKILL.md`):** Strict closed-schema [Agent Skills specification](https://agentskills.io/specification) frontmatter (`name`, `description`, `license`, `compatibility`, string-only `metadata`; zero vendor keys, `allowed-tools` omitted for cross-harness portability).
- **Thin Claude Code marketplace manifest (`.claude-plugin/marketplace.json`):** Enables native `/plugin marketplace add bilalabic/ci-craft` installation without duplicating metadata or adding volatile version fields.
- **4-Axis Capability State Matrix (`C×T×P×O`) & 6 Composable Modes:** Deterministic lifecycle routing across `Bootstrap`, `Stabilize Flakiness`, `Retrofit Tests`, `Retrofit CI`, `Accelerate & Cost-Tune`, and the always-on `Govern & Harden` overlay (capped at 2 active modes per PR).
- **Zero-dependency Node.js ESM CLI scripts & library (`skills/ci-craft/scripts/`, Node `>= 22.0.0`):**
  - `lib/stats.mjs` *(shared library)* — deterministic `p50`/`p90`/`p95`, IQR, MAD, exact Mann-Whitney U test, noise-floor gate, `sanitizeIdentifier()`, `escapeMd()`, and `readBoundedText()`.
  - `audit-ci.mjs` — offline `<30s` 4-axis repository fingerprint, per-package monorepo reverse-dependency inventory, and Tier-C heuristic GHA/GitLab static workflow scanner.
  - `profile-ci.mjs` — GitHub Actions, GitLab CI, and normalized `schema_version: 1` trace profiler with per-attempt interval-union DAG critical path, `?filter=all` retry/flake detection, parameterized billing models (`whole-minute-ceil`, `per-second`, `flat-concurrency`), cache quota/churn checks, and indirect prompt-injection sanitization.
  - `calc-breakeven.mjs` — offline `cache`, `split`, and non-parametric `bench` A/B comparator subcommands.
- **7 one-hop conditional progressive-disclosure references (`skills/ci-craft/references/`):**
  - `platform-baseline.md` (evergreen name, `last_verified: 2026-12-06`, 90-day staleness threshold, late-2026 action majors, Node 24/26, `.NET 10/11`, Ruby `3.3–4.0`, runner pricing, EOLs, CVEs, and third-party license disclosures)
  - `testing-strategy.md` (Pyramid/Trophy/Honeycomb/Characterization shapes, Google Test Sizes vs Scopes, coverage strategy rules, tmpfs DB patterns, flake triage & quarantine TTLs)
  - `gha-patterns.md` (concurrency, `merge_group`, 3-dot merge-base `git diff`, `cache-mode`, Buildx caching, required `if: always()` aggregator gate, inline `gh api --jq` fallback)
  - `gitlab-and-other-ci.md` (GitLab CI late-2026 primitives with per-second billing plus 8-primitive cross-CI extension contract)
  - `stack-tier1.md` (JS/TS, Python, Rust, Go, Docker/Polyglot, PostgreSQL 17/18 service tmpfs)
  - `stack-tier2.md` (JVM/Gradle, `.NET 10/11` with Microsoft.Testing.Platform, Ruby `3.3–4.0` / Rails)
  - `metrics-and-reporting.md` (4-tier measurement hierarchy, 6 provenance labels, 5-metric DORA longitudinal boundary, before/after reporting template)
- **Repository-root validation & benchmark harness (`tests/`):** Spec compliance validator, encoding/BOM/CRLF and case-sensitive NTFS-safe link checker, dual token-budget checker, YAML parser validation (`yaml`, ISC, repo-only devDependency), synthetic trace replay unit suite (`R1–R9`), and isolated temp-directory fixture benchmarks.
- **Self-dogfooding CI workflow (`.github/workflows/ci.yml`):** SHA-pinned actions, `permissions: { contents: read }`, PR concurrency cancellation, `timeout-minutes` on every job, checksum-verified `actionlint`, `zizmor` security scan, and `ubuntu-slim` `ci-gate` aggregator.
- **Governance & research archive:** `LICENSE` (`Apache-2.0`), `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.editorconfig`, `.gitattributes`, `.gitignore`, and Phase 1/2 research archive in `docs/research/` (local workstation paths redacted to portable tokens).

[2.0.0]: https://github.com/bilalabic/ci-craft/compare/v1.2.0...v2.0.0
[1.2.0]: https://github.com/bilalabic/ci-craft/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/bilalabic/ci-craft/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/bilalabic/ci-craft/releases/tag/v1.0.0
