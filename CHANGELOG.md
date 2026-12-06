# Changelog

All notable changes to **`ci-craft`** (`bilalabic/ci-craft`) are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-06

### Added

- **Canonical cross-agent skill (`skills/ci-craft/SKILL.md`):** Strict closed-schema [Agent Skills specification](https://agentskills.io/specification) frontmatter (`name`, `description`, `license`, `compatibility`, string-only `metadata`; zero vendor keys, `allowed-tools` omitted for cross-harness portability).
- **Thin Claude Code marketplace manifest (`.claude-plugin/marketplace.json`):** Enables native `/plugin marketplace add bilalabic/ci-craft` installation without duplicating metadata or adding volatile version fields.
- **4-Axis Capability State Matrix (`C×T×P×O`) & 6 Composable Modes:** Deterministic lifecycle routing across `Bootstrap`, `Stabilize Flakiness`, `Retrofit Tests`, `Retrofit CI`, `Accelerate & Cost-Tune`, and the always-on `Govern & Harden` overlay (capped at 2 active modes per PR).
- **Zero-dependency Node.js ESM CLI scripts (`skills/ci-craft/scripts/`, Node `>= 22.0.0`):**
  - `lib/stats.mjs` — deterministic `p50`/`p90`/`p95`, IQR, MAD, exact Mann-Whitney U test, noise-floor gate, and `sanitizeIdentifier()`.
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

[1.0.0]: https://github.com/bilalabic/ci-craft/releases/tag/v1.0.0
