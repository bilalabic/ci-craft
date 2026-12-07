---
name: ci-craft
description: >-
  Designs, audits, stabilizes, and accelerates CI/CD pipelines and automated
  test suites (bootstrap, legacy retrofit, flaky triage, latency/cost, workflow
  security). Use when setting up CI or tests, diagnosing slow PR checks or
  runner spend (GitHub Actions, GitLab CI, Buildkite, CircleCI), adding pre-push
  hooks or coverage strategy, fixing flaky tests, sharding or timing reports,
  Docker/BuildKit or cache misses, monorepo path filters or merge queues,
  macOS/ARM64 runners, or auditing stale actions, SHA pins, CVEs, AI-agent
  workflow security, OIDC publishing, or dependency release cooldowns — even
  without saying CI/CD. Do not use for inner-loop feature TDD, debugging a
  single code-change failure, UI coding, app-layer security review, or prod
  Terraform/K8s CD.
license: Apache-2.0
compatibility: "Offline core; optional Node.js >=22 runs 0-dep .mjs scripts; gh/glab optional for live telemetry."
metadata:
  author: "bilalabic"
  version: "1.2.0"
  repository: "https://github.com/bilalabic/ci-craft"
---

# ci-craft

CI/CD & test dispatcher. Data: `assets/baseline.json`.

## 1. Non-Negotiable Invariants

- **Forks & security:** Untrusted `${{ }}` via `env:` only — stops **shell** injection, NOT **LLM prompt** injection in AI-agent `prompt:` inputs (`author_association` + read-only + safe outputs). Ban `cache-mode: write` & unsafe checkout/artifact exec on `pull_request_target`, `workflow_run`, `issue_comment`. Never log secrets or cache `.npmrc`/creds.
- **Honesty:** Never drop meaningful tests, weaken gates, pad `sleep()`, raise timeouts blindly, or fabricate metrics/SHAs.
- **Prod & checks:** Never silently alter prod deploys, secondary CI, or required check names (2-step rename).
- **Freshness & locks:** Never downgrade newer action majors; past `last_verified+90d`, check `gh api`. Preserve lockfiles/SHA pins; sanitize untrusted labels.

## 2. Four-Phase Workflow

*Fast path: skip full `C/T/P/O` ceremony for narrow single-question requests.*

### 1. Inspect & Measure
Run `audit-ci.mjs --root . --format json` (inline w/o Node `>=22`):
- `C0-C3`: tiny/single/legacy/mono (`T` gap->`T1+[asymmetric]`; un-CI'd pkg->`P1`).
- `T0-T2`: none/sparse/active (`[flaky]` `>=2%`; `flaky:suspected` info-only).
- `P0-P3`: none/broken/PR+trunk/multi-tier (`[stale]`, `[insecure]`, `[multi-provider]`).
- `O0-O3`: offline/`<10` runs/`>=10` or trace/`O2`+timings.
- **Scope:** `Govern & Harden` + `<=2` modes/PR (`Bootstrap`, `Stabilize`, `Retrofit`, `Accelerate`).
`O2/O3`: `profile-ci.mjs`, `analyze-tests.mjs`. No-Node `gh api --jq`: `references/gha-patterns.md`.

### 2. Plan & Price
- `primary_bottleneck` (`none|queue|retry|cache|exec|balanced`) -> `R1/R2/R3` reversible fixes.
- Run `calc-breakeven.mjs` (`cache|split|runner`) before caching/sharding/runner changes.
- **Flakes:** `5x` misses `2%` (`9.6%` catch; `N=80`->`80%`, `N=149`->`95%` w/ `--fail-fast`, or `flake` SPRT if `p1>0`).

### 3. Apply & Verify
Minimal reversible diffs; `if: always()` gate. Never pipe remote installers:
- **Tier A:** `actionlint`, `zizmor .` (`--offline` skips 4 online audits), `poutine`, `ghalint`, `pinact run --check --verify-comment` (`--fix` defaults true in `v5.0.2`; offline: `pinact run --fix=false --no-api`), `glab ci lint`.
- **Tier B (`:ro` Docker):** `rhysd/actionlint:1.7.12`, `ghcr.io/zizmorcore/zizmor:1.33.1 --offline`.
- **Tier C:** `audit-ci.mjs --fail-on-error` (`--use-native`, `--online`).

### 4. Re-measure & Report
- Interleaved `A,B,A,B...` (`W>=2`; `N>=7` local, `N>=20` CI).
- `bench --provenance <l>`: win iff `N>=5`, MW-U `p<0.05` & `|delta_p50|>max(10%,2xMAD_before)`; report `iqr_separated` & R-7 `p95` (`N<20` unreliable).
- Provenance: `references/metrics-and-reporting.md` (opt. `verify-report`; no 1-PR DORA/SPACE/DevEx).

## 3. Post-Cutoff Tripwires

- **Node 24:** `checkout@v7`, `setup-node@v7`, `cache@v6`, `upload-artifact@v7` (`archive:false` ignores `name:`), `download-artifact@v8`, `setup-python@v7`, `setup-go@v7`, `setup-dotnet@v6`, `setup-java@v6` (no `@v7`), `pnpm/setup@v3` (`node24`), `setup-uv` exact `v10.4.2`/SHA (no float `>=v8`).
- **Runners:** retired `macos-13/14`; dep. `ubuntu-22.04`/`macos-15`; GA `ubuntu-26.04*`, `xcode-27*`. `ubuntu-slim`: container (no Docker/`services:`).
- **DB/Tools:** PG: no `--name`, no `docker restart` on `tmpfs`; PG 18 `/var/lib/postgresql`, PG 19 `.../19/docker`. `paths-filter@v4`: `pull-requests: read`, fail-open `merge_group`/`schedule`/`workflow_dispatch`. GitLab `fallback_keys`: exact-match. No Corepack (Node 26). Vitest: `--changed`.
- **Tokens/Cooldown:** npm classic tokens revoked (`2025-12-09`) -> OIDC publishing. Cooldown units: `pnpm` **min**, `npm` **days**, `bun` **sec**.
- **CVEs:** `tj-actions`, Nx, `trivy-action`, TanStack OIDC, AI-agent actions (`run-gemini-cli`, `claude-code-action`).
- **Sunsets:** `catchpoint`, `buildjet`, `cirrus`, `earthly`, `gh-actions-cache`.
- **Lic/EOL:** `gradle/actions@v6` (`basic` MIT); **`gradle/build-cache-node` EOL `2026-12-31`**; EOL `.NET 8/9`, `Ruby 3.2`, `Node 20`, `Py 3.10`, `Go 1.24/1.25`, `PG 14`.
- **Billing/Cache:** GHA `ceil(s/60)` vs GitLab per-sec; `?filter=all`. BuildKit `#1512` (`mode=max`); Cache v2 `200 uploads/min`; no `node_modules`/`github.sha` keys.

## 4. Routing (1-Hop) -- Load `<= 2` refs/task

|File|When|
|-|-|
|[baseline.json](assets/baseline.json)|Tags, rates, EOLs, CVEs|
|[platform-baseline.md](references/platform-baseline.md)|Runners, Cache v2, CVEs, cooldowns|
|[testing-strategy.md](references/testing-strategy.md)|Bootstrap, SPRT flakes, mutation|
|[gha-patterns.md](references/gha-patterns.md)|GHA, merge queue, AI guards|
|[gitlab-and-other-ci.md](references/gitlab-and-other-ci.md)|GitLab, Buildkite, CircleCI|
|[stack-tier1.md](references/stack-tier1.md)|Native tools, JS/Py/Rust/Go/PG|
|[stack-tier2.md](references/stack-tier2.md)|JVM/Gradle, .NET, Ruby|
|[mobile-ci.md](references/mobile-ci.md)|macOS/iOS, Android KVM, Win|
|[metrics-and-reporting.md](references/metrics-and-reporting.md)|Provenance, spine, DORA 5|
|[audit-ci.mjs](scripts/audit-ci.mjs)|Inventory & Tier C lint|
|[profile-ci.mjs](scripts/profile-ci.mjs)|Live GHA/GitLab or replay|
|[analyze-tests.mjs](scripts/analyze-tests.mjs)|Test timing parsers (`O3`)|
|[calc-breakeven.mjs](scripts/calc-breakeven.mjs)|cache, split, bench, flake, runner|

## 5. CLI Quick Reference & Stop Rules

Node `>=22`, 0 deps, read-only, `schema_version: 1`, `--format json|md`, `-h`, exit `0/1/2`. Prefix: `node <dir>/scripts/`:
- `audit-ci.mjs [--root .] [--mode all] [--use-native] [--online] [--format sarif] [--fail-on-error]`
- `profile-ci.mjs [--platform auto] [--input <p|->] [--repo <o/r>] [--limit 20] [--required-checks <csv>]`
- `analyze-tests.mjs --input <p|-> [--parser auto|junit|ctrf|playwright|go-json|vitest-json|trx] [--shards <n>]`
- `calc-breakeven.mjs cache|split|bench|flake|runner|verify-report ...` (`--provenance <l>`)

**Stop:** Halt before altering prod deploys, required checks, secondary CI, newer action majors, or unprovenanced claims.
