# Changelog

All notable changes to **`ci-craft`** (`bilalabic/ci-craft`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

- **Frontier-optimized skill compression & 4-phase workflow:** Replaced rigid 7-step prose with **4 natural phases** (*Inspect & Measure → Plan & Price → Apply & Verify → Re-measure & Report*) and calibrated degrees of freedom (Low / Medium / High), cutting `SKILL.md` by **`-40.1%`** (`266 L / 12,331 B → 148 L / 7,389 B`) and all `9` distributed Markdown files to `42,080 B` (`-23.6%` incl. new `mobile-ci.md`; `-28.1%` across the original `8` `.md` files) while tightening CI caps (`SKILL.md <= 250 L / <= 3,300 B/2.8 tok`).
- **Expanded trigger routing `description` (`867/1,024` chars):** Improves positive recall across Docker/BuildKit caching, JUnit/Playwright timing analysis, merge queues, macOS/ARM64 runners, and Buildkite/CircleCI while sharpening negative boundaries.
- **Upgraded static validator & test harness (`tests/validate-skill.mjs`, `11 → 13` checks; `tests/scripts.test.mjs`, `41 → 67` tests across `9` suites; `tests/benchmark-fixtures.mjs`, `41 → 42` checks):** Validates Markdown and HTML (`src`/`srcset`/`href`) exact-case links across all `22` repo `.md` files (`138` links), enforces `owner/repo@<40-hex>` SHA binding on `.github/workflows/*.yml`, verifies `60` text files incl. `.svg` UTF-8/LF encoding plus XML & GitHub Camo safety (Check #12), and checks `assets/baseline.json` + `evals/*.json` (`20` triggers, `8` evals / `42` expectations) schema integrity (Check #13).
- **Dynamic release badge & UX docs (`README.md`, `docs/installation.md`, `docs/architecture.md`, `docs/benchmarks.md`, `CONTRIBUTING.md`):** Switched to dynamic Shields.io GitHub release badge; documented `Node >= 22.20` / `npx.cmd`, tag-first (`gh skill`) vs. `main`-first (`npx skills`) resolution, Claude Code `/ci-craft:ci-craft` namespace, `gh skill update --unpin`, safe non-nesting manual copies, `skills-lock.json` cleanup, `audit-ci.mjs` exit codes (`0`/`1`/`2`) & `-h`, sample offline audit output, all 4 chart provenance labels in `alt` text, and live CI run `47646495152` (`52s`).
- **Research archive hygiene (`docs/research/`, Option B):** Added `ARCHIVAL SNAPSHOT` callouts to all 3 historical files, expanded `docs/research/README.md` with full repository lineage (`Phase 1` → `v1.1.0`) and `P1-32` / `P2-48..55` errata table, and marked `docs/research/** linguist-documentation` in `.gitattributes` (plus explicit `*.svg text eol=lf`).
- **SVG visual sync (`docs/assets/architecture-{dark,light}.svg`, `benchmarks-{dark,light}.svg`):** Widened the top orbital label mask `<rect>` from `540px` to `576px` (`P2-08`) to prevent monospace clipping on macOS/Linux, synced architecture labels to 4 phases, 8 reference ticks, 4 CLI scripts, and `assets/baseline.json`, and cleaned axis/draft-comment polish items.

### Fixed

- **Critical copy-paste reference bugs (`P0-01`–`P0-03`):** Fixed Postgres `tmpfs` recipe (`psql -c` multi-statement `ALTER SYSTEM` transaction error + `docker restart` wiping `tmpfs`), removed guaranteed-miss GitLab `fallback_keys: [pnpm-store-]` (exact-match only), and corrected invalid `vitest related --changed` to `vitest run --changed`.
- **Reference recipe & methodology defects (`P1-07`–`P1-17`, `P2-14`–`P2-25`):** Fixed `pytest-split` cache key thrash and bare `json.load` crash, fail-open `CI Gate` `jq` check, `merge_group` `paths-filter` skip, missing GHCR `packages: write`, missing `cargo-nextest` checkout / `--workspace-remap .`, GitLab `lint` default-branch skip, `ubuntu-slim` missing Docker daemon caveat, `pnpm/action-setup` `packageManager`/`version:` note, cross-file contract alignment (`>= 2%`, `R1–R3`, `W >= 2`, `<dir>/scripts/...`, `primary_bottleneck`), and replaced insufficient `5–10×` flaky repeat guidance with a statistically powered binomial repeat table; refreshed `setup-uv` (`v10.4.2`), resolved stale `"Unverified"` patch notes, and clarified `CVE-2025-36852` dates.
- **`profile-ci.mjs` & `calc-breakeven.mjs` & `lib/stats.mjs` (`P1-18`–`P1-20`, `P2-32`–`P2-44`):** Fixed public-repo `/timing` `total_ms: 0` silent billing via `repo_visibility` + `rate_basis` warning, fixed partial re-run (`Re-run failed jobs`) wasted-minute inflation, fixed `resolveGhaRate` precedence for macOS/GPU/ARM large & mixed-case `--rates`, added pagination and `.github/workflows/` prefix handling, added `--provenance`, `--dl-mb-per-sec` / `--ul-mb-per-sec` (`MB/s` clarity), `--merged-rate-usd`, cross-subcommand flag validation, and `before.p50 === 0` `null` guard, and added exact permutation DP Mann-Whitney U for small tied samples (`exact-dp-tied`).
- **`audit-ci.mjs` (`P1-21`–`P1-30`, `P2-26`–`P2-31`):** Fixed GitLab flow-mapping rules (`default: { interruptible: true }`, `rules: [{ changes: ... }]`), 6 `GHA-EXPR-INJECTION` step/format/block-scalar bypasses, reusable-workflow caller `uses:` SHA checks & job-level `timeout-minutes` scoping, `actions/cache` `!` negation FP, `permissions: read-all` FP, comment/quote stripping and anchored runner-label checks, SHA pin comment `# vN` stale-major hint, GitLab `cache:` arrays & job-name delimiter boundaries, 7 polyglot monorepo detectors, and comment-stripped `axes.ci` (`P3`) classification.
- **Documentation & benchmark harness fixes (`P1-02`–`P1-05`, `P1-32`, `P2-45`):** Corrected false CI claim for `npx skills add ./ --list`, clarified raw byte verification vs. `gh skill install` frontmatter injection, fixed `C3` monorepo rollup wording (`T1` + `[asymmetric]`), refreshed stale compliance snapshot counts (`O1`), quoted invalid unquoted `env: ` YAML scalar in archived Phase 1 Example 10, and fixed `benchmark-fixtures.mjs` `--warmup 0`, `IMPROVED` assertion, and `ACMRD` diff filter.

### Security

- **`SECURITY.md` (`P1-01`):** Replaced code-wrapped advisory URL with a clickable [GitHub Security Advisories](https://github.com/bilalabic/ci-craft/security/advisories/new) link documenting Private Vulnerability Reporting, bounded `analyze-tests.mjs` parsing, optional live `glab` scope, and Unicode bidi/zero-width + OSC-ST sanitization in `sanitizeIdentifier()`.
- **Archival redaction (`P1-33`):** Redacted local workstation CLI authentication topology and classic OAuth token scope details from `docs/research/phase2-architecture-adr.md` (`15` redacted archive lines total).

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
  - `testing-strategy.md` (Pyramid/Trophy/Honeycomb/Characterization shapes, Google Test Sizes vs Scopes, anti-coverage-theater rules, tmpfs DB patterns, flake triage & quarantine TTLs)
  - `gha-patterns.md` (concurrency, `merge_group`, 3-dot merge-base `git diff`, `cache-mode`, Buildx caching, required `if: always()` aggregator gate, inline `gh api --jq` fallback)
  - `gitlab-and-other-ci.md` (GitLab CI late-2026 primitives with per-second billing plus 8-primitive cross-CI extension contract)
  - `stack-tier1.md` (JS/TS, Python, Rust, Go, Docker/Polyglot, PostgreSQL 17/18 service tmpfs)
  - `stack-tier2.md` (JVM/Gradle, `.NET 10/11` with Microsoft.Testing.Platform, Ruby `3.3–4.0` / Rails)
  - `metrics-and-reporting.md` (4-tier measurement hierarchy, 6 provenance labels, 5-metric DORA longitudinal boundary, before/after reporting template)
- **Repository-root validation & benchmark harness (`tests/`):** Spec compliance validator, encoding/BOM/CRLF and case-sensitive NTFS-safe link checker, dual token-budget checker, YAML parser validation (`yaml`, ISC, repo-only devDependency), synthetic trace replay unit suite (`R1–R9`), and isolated temp-directory fixture benchmarks.
- **Self-dogfooding CI workflow (`.github/workflows/ci.yml`):** SHA-pinned actions, `permissions: { contents: read }`, PR concurrency cancellation, `timeout-minutes` on every job, checksum-verified `actionlint`, `zizmor` security scan, and `ubuntu-slim` `ci-gate` aggregator.
- **Governance & research archive:** `LICENSE` (`Apache-2.0`), `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `.editorconfig`, `.gitattributes`, `.gitignore`, and Phase 1/2 research archive in `docs/research/` (local workstation paths redacted to portable tokens).

[1.1.0]: https://github.com/bilalabic/ci-craft/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/bilalabic/ci-craft/releases/tag/v1.0.0
