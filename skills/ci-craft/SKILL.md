---
name: ci-craft
description: >-
  Designs, audits, stabilizes, and accelerates CI/CD pipelines and automated
  test suites. Use for CI/test bootstrap, legacy retrofit, causal CI planning,
  slow PR checks, DAG slack, runner spend (GitHub Actions, GitLab CI, Buildkite,
  CircleCI), pre-push hooks, coverage, flaky tests, sharding, timing reports,
  Docker/BuildKit or cache misses, monorepo path filters, merge queues,
  macOS/ARM64 runners, parallel multi-agent CI/test refactors, post-edit diff
  verification, stale actions, SHA pins, CVEs, cross-job output taint, AI-agent
  workflows, OIDC publishing, or cooldowns — even without saying CI/CD. Do not
  use for inner-loop feature TDD, debugging a single code-change failure, UI
  coding, app-layer security review, or prod Terraform/K8s CD.
license: Apache-2.0
compatibility: "Offline core; optional Node.js >=22 runs 0-dep ci-craft.mjs CLI; gh/glab optional for live data."
metadata:
  author: "bilalabic"
  version: "2.0.0"
  repository: "https://github.com/bilalabic/ci-craft"
---

# ci-craft

Make CI and test suites faster, cheaper, steadier, and safer, with numbers behind every claim. Answer narrow single-question prompts directly without full ceremony.

## Ground rules

- **Untrusted inputs.** Pass `${{ }}` to `run:` via `env:` (`"$VAR"`, no `eval`/`sh -c`); `env:` stops shell injection, **not** LLM prompt injection in AI `prompt:` inputs (`author_association` gate, read-only tokens, no `--yolo`, safe outputs). Cross-step `$GITHUB_OUTPUT` and cross-job `needs.*.outputs` carry taint too.
- **Privileged triggers.** Ban `cache-mode: write` and untrusted checkout/artifact execution on `pull_request_target`, `workflow_run`, and `issue_comment`. Never log secrets, cache `.npmrc`/credentials, or print unsanitized labels.
- **Integrity.** Do not delete tests, weaken gates, pad `sleep()`, inflate timeouts, or fabricate metrics/SHAs (offline: state `O0`, keep tag, mark SHA unresolved). Tag claims `Measured-Local`, `Measured-CI-Live`, `Replayed-Trace-Fixture`, `Static-Lint`, `Projected-Model`, or `Longitudinal-External` (DORA/SPACE/DevEx: 30-180d, not 1 PR).
- **Shared contracts.** Ask before changing production deploys, secondary CI, or required check names (2-step bridge). Never downgrade newer action majors; keep lockfiles/SHA pins; re-check `baseline.json` past `last_verified + 90d`.

## Workflow

### 1. Diagnose and plan

Run `node <dir>/scripts/ci-craft.mjs plan --root . [--trace <path>|--repo <o/r>] [--tests <glob>] [--required-checks <csv>] --format compact` (no-Node fallback: `references/gha-patterns.md`).

- Trust `plan`'s `repo_state` (`C0..3|T0..2|P0..3|O0..3`; quote `[flaky]` `>=2%`, `[asymmetric]`, `[stale]`, `[insecure]`, `[multi-provider]`) and `simulateDagDelta` (`merge_blocking_wall_sec` vs high-slack traps & slack-shadow merges).
- Read **only** the `<= 2` cited H2 `context_slices[]` (`{ file, start_line, end_line }`). Cap PRs at Govern & Harden + `<= 2` modes.
- Size flake reruns via `ci-craft.mjs calc flake`: `5` runs catch `2%` flakes `9.6%`; `N=80` (`80%`), `N=149` (`95%`, `--fail-fast`), or SPRT (`p1>0`).

### 2. Coordinate

- Stay **single-agent** for `<= 2` files or speedup `< 1.5x` (avoids coordination tax).
- For larger backlogs, run `node <dir>/scripts/ci-craft.mjs orchestrate --root . [--max-workers 4] --format compact` and dispatch along Bernstein-disjoint `owns_files[]` waves (no prose-only critic subagents).

### 3. Apply and static-check

Baseline (`git HEAD` or `node <dir>/scripts/ci-craft.mjs snapshot --root . --out <tmp>`). Write minimal diffs with a fail-closed `if: always()` gate checking `needs.*.result` (never pipe installers to a shell), then verify:

- **Tier A:** `actionlint`, `zizmor .` (`--offline` skips 4 online audits), `poutine`, `ghalint`, `pinact run --check --verify-comment` (offline `--fix=false --no-api`), `glab ci lint`.
- **Tier B:** `:ro` Docker (`rhysd/actionlint:1.7.12`, `ghcr.io/zizmorcore/zizmor:1.33.1 --offline`).
- **Tier C:** `ci-craft.mjs audit --root . --fail-on-error [--format sarif]`.

### 4. Verify diff and re-measure

- Run `node <dir>/scripts/ci-craft.mjs verify --before HEAD --after . [--claims <file>]` (`<100ms` 7-guard diff check: scope, required checks, deploys, `needs:`/`CI Gate` DAG, taint/security, anti-bar-lowering, AST claims).
- Confirm measured runs (`W>=2`, interleaved `A,B`, `N>=7` local / `N>=20` CI) via `ci-craft.mjs calc bench --before <csv> --after <csv> --provenance <label>` (MW-U `p<0.05` + `|Δp50| > max(10%, 2*MAD)`, `iqr_separated`).

## Post-cutoff tripwires

- **Node 24 majors:** `checkout@v7`, `setup-node@v7`, `cache@v6`, `upload-artifact@v7` (`archive: false` ignores `name:`), `download-artifact@v8`, `setup-python/go@v7`, `setup-java/dotnet@v6` (no `java@v7`), `pnpm/action-setup@v6` (before `setup-node`), `pnpm/setup@v3`, `setup-uv@v10.4.2` (no floating `>=v8`).
- **Runners:** `macos-13/14` retired; `ubuntu-22.04`/`macos-15` deprecated; `ubuntu-26.04*`/`xcode-27*` GA; `ubuntu-slim` has no Docker/`services:`.
- **DBs & tools:** PG: no `--name`, no `docker restart` on `tmpfs`; PG 18/19 `PGDATA` (`/var/lib/postgresql`, `.../19/docker`). `paths-filter@v4`: `pull-requests: read` + fail open on `merge_group`/`schedule`/`workflow_dispatch`. GitLab exact `fallback_keys`. Node 26 no Corepack. `vitest run --changed`.
- **Supply chain & sunsets:** npm classic tokens revoked `2025-12-09` -> OIDC; cooldowns `pnpm` min / `npm` days / `bun` sec. Audit `tj-actions`, Nx, `trivy-action`, TanStack OIDC, `run-gemini-cli`/`claude-code-action`. Sunsets: `catchpoint`, `buildjet`, `cirrus`, `earthly`, `gh-actions-cache`.
- **Licenses & EOLs:** `gradle/actions@v6` `basic` MIT; `gradle/build-cache-node` EOL `2026-12-31`. EOL: `.NET 8/9`, `Ruby 3.2`, `Node 20/25`, `Python 3.10`, `Go 1.24/1.25`, `PG 14`.
- **Billing & cache:** GHA `ceil(s/60)` vs GitLab per-sec; `?filter=all`; BuildKit `mode=max`; Cache v2 `200/min`; never cache `node_modules` or `github.sha` keys.

## Where to look

Node `>=22`, 0 deps (`exit 0/1/2`). Wrappers: `audit-ci.mjs`, `profile-ci.mjs`, `analyze-tests.mjs`, `calc-breakeven.mjs`.

|File|When|
|-|-|
|[ci-craft.mjs](scripts/ci-craft.mjs)|CLI: `plan`, `orchestrate`, `snapshot`, `audit`, `verify`, `calc`|
|[baseline.json](assets/baseline.json)|Tags/SHAs, rates, EOLs, CVEs|
|[platform-baseline.md](references/platform-baseline.md)|Runners, Cache v2, CVEs, cooldowns|
|[gha-patterns.md](references/gha-patterns.md)|Merge queue, taint, composite, AI|
|[gitlab-and-other-ci.md](references/gitlab-and-other-ci.md)|GitLab per-sec, Buildkite, CircleCI|
|[testing-strategy.md](references/testing-strategy.md)|Shape, DBs, sharding, SPRT, mutation|
|[stack-tier1.md](references/stack-tier1.md)|Native tools, JS/Py/Rust/Go/PG|
|[stack-tier2.md](references/stack-tier2.md)|JVM/Gradle, .NET, Ruby|
|[mobile-ci.md](references/mobile-ci.md)|Android KVM, iOS/macOS, Windows|
|[metrics-and-reporting.md](references/metrics-and-reporting.md)|Provenance, `verify` guards, template|
