---
name: ci-craft
description: >-
  Designs, audits, stabilizes, and accelerates CI/CD pipelines and automated
  test suites (bootstrap, legacy test retrofit, flaky-test triage, latency and
  runner-cost tuning, and workflow security hardening). Use whenever setting up
  CI or tests from scratch, diagnosing slow PR checks or high runner spend
  (GitHub Actions, GitLab CI, Buildkite, CircleCI), fixing flaky or re-run
  tests, sharding suites or analyzing JUnit/Playwright timing reports, fixing
  Docker/BuildKit or dependency cache misses, adding selective monorepo path
  filters or merge queues, optimizing macOS/ARM64 runners, or auditing stale
  actions, SHA pinning, and workflow CVEs — even if the user does not mention
  CI/CD explicitly. Do not use for inner-loop feature TDD, debugging a single
  code-change test failure, UI component coding, app-layer security reviews, or
  production Terraform/Kubernetes CD.
license: Apache-2.0
compatibility: "Offline core works with any agent harness; optional Node.js >=22.0.0 runs bundled zero-dep .mjs scripts; gh/glab CLI optional for live API telemetry."
metadata:
  author: "bilalabic"
  version: "1.1.0"
  repository: "https://github.com/bilalabic/ci-craft"
---

# ci-craft

CI/CD & test dispatcher. Data: `assets/baseline.json`.

## 1. Non-Negotiable Invariants

- **Forks & security:** Untrusted `${{ }}` via `env:` only.
  Ban `cache-mode: write` & unsafe checkout/artifact exec on
  `pull_request_target`, `workflow_run`, `issue_comment`.
  Never log secrets or cache `.npmrc`/git creds.
- **Honesty:** Never drop meaningful tests, weaken gates,
  pad `sleep()`, raise timeouts blindly, or fabricate metrics/SHAs.
- **Prod & checks:** Never silently alter prod deploys,
  secondary CI, or required check names (2-step rename).
- **Never downgrade newer action majors** to match
  `baseline.json`; past `last_verified + 90d`, check `gh api`.
- **Reproducibility:** Preserve lockfiles & SHA pins;
  sanitize untrusted API/report labels.

## 2. Four-Phase Workflow

### 1. Inspect & Measure

Run `node <dir>/scripts/audit-ci.mjs --root . --format json`
(inline if no Node `>=22`):

- `C0-C3`: `C0` tiny, `C1` single, `C2` legacy, `C3` mono
  (`T` gap -> `T1 + [asymmetric]`; un-CI'd pkg -> `P1`).
- `T0-T2`: `T0` none, `T1` sparse, `T2` active. `[flaky]`
  `>=2%` measured; `flaky:suspected` is info-only.
- `P0-P3`: `P0` none, `P1` broken/unaggregated, `P2` PR+trunk,
  `P3` multi-tier. Flags: `[stale]`, `[insecure]`, `[multi-provider]`.
- `O0-O3`: `O0` offline, `O1` `<10` runs, `O2` `>=10`/trace,
  `O3` `O2` + JUnit/CTRF/Playwright timing.
- **Scope:** Always-on `Govern & Harden` + typically `<=2`
  modes/PR (`Bootstrap`, `Stabilize`, `Retrofit Tests/CI`,
  `Accelerate`).

`O2/O3`: `profile-ci.mjs` (`gh` / `glab` / `--input -`) &
`analyze-tests.mjs`. No-Node `gh` fallback:

```sh
gh api "repos/<o>/<r>/actions/runs/<id>/jobs?filter=all&per_page=100" --jq '.jobs[]|select(.created_at and .started_at and .completed_at)|{a:.run_attempt,n:.name,l:.labels,q:([((.started_at|fromdateiso8601)-(.created_at|fromdateiso8601)),0]|max),s:([((.completed_at|fromdateiso8601)-(.started_at|fromdateiso8601)),0]|max)}'
```

### 2. Plan & Price

- Map `primary_bottleneck` (`none|queue|retry|cache|exec|balanced`)
  to ranked `R1`/`R2`/`R3` reversible fixes.
- Check `calc-breakeven.mjs` (`cache` / `split`) **before**
  caching or sharding.
- **Binomial power:** Never rely on `5x` repeats for `2%`
  flakes (`9.6%` catch; `N=80`->`80%`, `N=149`->`95%`).

### 3. Apply & Verify

Minimal reversible diffs; fail-closed `if: always()` gate.
**3-Tier Ladder** (never use piped remote shell installers):

- **Tier A:** `actionlint`, `zizmor --offline --format=sarif`
  (`json` 0-based), `ghalint`, `pinact --verify`; `glab ci lint`.
- **Tier B (`:ro` Docker):** `rhysd/actionlint:1.7.12`,
  `ghcr.io/zizmorcore/zizmor:1.33.1 --offline`.
- **Tier C:** `audit-ci.mjs --fail-on-error`
  (`heuristic-fallback`; `--use-native` opt.).

### 4. Re-measure & Report

- Interleaved `A,B,A,B...` (`W>=2`; `N>=7` local, `N>=20` CI).
- `calc-breakeven.mjs bench --provenance <label>`: win **only**
  if `N>=5`, MW-U `p<0.05` (exact DP untied/small tied; normal
  tie-corrected otherwise) **AND** `|Δp50| > max(10%, 2xMAD_before)`;
  report `iqr_separated` & R-7 `p95` (unreliable if `N<20`).
- Tag provenance per `references/metrics-and-reporting.md`
  (no 1-PR DORA/SPACE/DevEx claims).

## 3. Post-Cutoff Tripwires

- **Node 24 (`baseline.json`):** `checkout@v7`, `setup-node@v7`,
  `cache@v6`, `upload-artifact@v7`, `download-artifact@v8`,
  `setup-python@v7`, `setup-go@v7`, `setup-dotnet@v6`,
  `setup-java@v6` (no `@v7`).
- **`setup-uv`:** No floating tags `>=v8`; exact `v10.4.2`/SHA.
- **`upload-artifact@v7` `archive: false`:** Ignores `name:` (`409`).
- **Postgres:** No `--name` in `services.options`; no
  `docker restart` on `tmpfs`; PG 18 `VOLUME` `/var/lib/postgresql`.
- **`dorny/paths-filter@v4`:** `pull-requests: read`; `merge_group` fail-open.
- **`ubuntu-slim`:** Container — no Docker / `services:`.
- **GitLab `fallback_keys`:** Exact-match only. No Corepack (Node 26).
- **Vitest:** `vitest run --changed` (not `related`).
- **CVEs:** `CVE-2025-30066` (`tj-actions`), `CVE-2025-36852` (Nx).
- **Sunsets:** `catchpoint`, `buildjet`, `cirrus`, `earthly`, `gh-actions-cache`.
- **License/EOL:** `gradle/actions@v6` split (`basic` MIT); EOL `.NET 8/9`, `Ruby 3.2`, `Node 20`.
- **Billing/API:** GHA `whole-minute-ceil` vs GitLab `per-second`; `?filter=all`.
- **Caches:** BuildKit `#1512` (`mode=max`). No `node_modules` or
  `github.sha` keys (small timing caches: `hashFiles`/`run_number`).

## 4. Routing (1-Hop)

|File|When|
|-|-|
|[baseline.json](assets/baseline.json)|Canonical tags, rates, EOLs, CVEs.|
|[platform-baseline.md](references/platform-baseline.md)|Tags, USD/min, Cache v2, licenses.|
|[testing-strategy.md](references/testing-strategy.md)|Bootstrap, retrofit, flakes, `N`.|
|[gha-patterns.md](references/gha-patterns.md)|GHA, merge queue, agent guards.|
|[gitlab-and-other-ci.md](references/gitlab-and-other-ci.md)|GitLab, Buildkite, CircleCI.|
|[stack-tier1.md](references/stack-tier1.md)|JS/TS, Py, Rust, Go, Docker, PG.|
|[stack-tier2.md](references/stack-tier2.md)|JVM/Gradle, .NET, Ruby/Rails.|
|[mobile-ci.md](references/mobile-ci.md)|macOS/iOS, Android KVM, Win AV.|
|[metrics-and-reporting.md](references/metrics-and-reporting.md)|Provenance, DORA 5, report.|
|[audit-ci.mjs](scripts/audit-ci.mjs)|Inventory & Tier C lint.|
|[profile-ci.mjs](scripts/profile-ci.mjs)|Live GHA/GitLab or replay.|
|[analyze-tests.mjs](scripts/analyze-tests.mjs)|JUnit/CTRF/Playwright (`O3`).|
|[calc-breakeven.mjs](scripts/calc-breakeven.mjs)|`cache`, `split`, `bench`.|

## 5. CLI Quick Reference & Stop Rules

Node `>=22`, zero deps, read-only, `schema_version: 1`, `--format json|md`, `-h`, exit `0/1/2`. `<dir>` = skill root.

- `node <dir>/scripts/audit-ci.mjs [--root .] [--mode all] [--use-native] [--fail-on-error]`
- `node <dir>/scripts/profile-ci.mjs [--platform auto] [--input <p|->] [--repo <o/r>] [--limit 20]`
- `node <dir>/scripts/analyze-tests.mjs --input <p|-> [--parser auto] [--shards <n>]`
- `node <dir>/scripts/calc-breakeven.mjs cache|split|bench ...` (`--provenance <l>`)

**Stop:** Halt before changing prod deploys, required checks, secondary CI, newer action majors, or unprovenanced claims.
