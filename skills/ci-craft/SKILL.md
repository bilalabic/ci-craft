---
name: ci-craft
description: "Designs, audits, stabilizes, and accelerates CI/CD pipelines and automated test suites across the full repo lifecycle (bootstrap, retrofit, flaky-test triage, speed/cost tuning, and security hardening). Use when setting up tests or CI from scratch, fixing slow or flaky GitHub Actions or GitLab CI workflows, profiling critical paths and runner spend, adding selective monorepo testing, or auditing stale actions and CI CVEs. Do not use for inner-loop feature TDD, general UI component coding, or production Terraform or Kubernetes CD deployment."
license: Apache-2.0
compatibility: "Offline core works with any agent harness; optional Node.js >=22.0.0 runs bundled zero-dep .mjs scripts; gh/glab CLI optional for live API telemetry."
metadata:
  author: "bilalabic"
  version: "1.0.0"
  repository: "https://github.com/bilalabic/ci-craft"
---

# ci-craft

CI/CD and automated testing engineering dispatcher.

## 1. Core Optimization Rules

- **Defect recall:** Never remove meaningful tests, weaken
  assertions (`after >= before`), add `sleep()`, or raise
  timeouts blindly.
- **No coverage theater:** Global line `%` is diagnostic only
  (Goodhart's Law). Use risk-weighted boundary tests, advisory
  diff coverage, and diff-scoped mutation sampling.
- **Baseline first:** Measure per `O0-O3` before editing.
  Never fabricate timings, history, or 40-char SHAs.
- **Minimal, reversible diffs:** Keep working infra, passing
  tests, and required check names intact (note renames).
- **Secrets & forks:** Never log tokens/`.env`; disallow
  `cache-mode: write` on `pull_request_target`, `workflow_run`,
  or `issue_comment`; never cache `.npmrc`/git credentials.
- **Prod & multi-CI:** Never silently alter prod deploy jobs
  or delete a secondary CI provider unapproved.
- **Trade-offs:** State speed vs. USD vs. recall trade-offs;
  disclose every skipped or unverified step.

## 2. 4-Axis State Matrix & Mode Routing

Exclude `.git`, `node_modules`, `target`, `dist`, `build`,
`vendor`, `.venv`, lockfiles, generated files, `migrations/`,
and `docs/`.

### Codebase (`C0-C3`)

- `C0`: `0-2` non-generated source files, no workspace marker.
- `C1`: Single manifest root (not `C2`/`C3`).
- `C2` (**`AND` rule**): single-root `>= 50k` LOC (or `>= 250`
  source files) **AND** repo age `> 2 yrs` (shallow clone:
  `>= 250` files **AND** `T0`/`T1`).
- `C3`: Workspace marker (`pnpm-workspace.yaml`, `workspaces`,
  Cargo `[workspace]`, `go.work`, `settings.gradle*`,
  `turbo.json`, `nx.json`, `pants.toml`, `MODULE.bazel`,
  multi-project `*.sln`) or `>= 2` manifest roots.

### Tests (`T0-T2` + Flags)

- `T0`: `0` test files, no runner (`npm init` stub = `T0`).
- `T1`: `< 1:10` test/source ratio, stubs, or `C3` tier gap.
- `T2`: Configured runner across active packages.
- `[flaky]`: `O2`/`O3` measured pass-after-fail retry/flake
  rate `>= 2%` (routes `stabilize-flakiness`). Offline
  `O0`/`O1` static cues emit `flaky:suspected` (informational
  only; no auto-route) until `5-10x` local repeat confirms.
- `[slow]`: Local `> 60s`, or CI `p50 > 5m` / `p95 > 10m`.
- `[shallow]`: Mock-mirroring, empty assertions, no boundary.

### CI (`P0-P3` + Flags)

- `P0`: No CI config file.
- `P1`: Skips tests, failing trunk, `>= 2` overlapping
  providers, or `C3` workflows lacking an aggregator check.
- `P2`: Single-tier lint/build/test on PR + trunk.
- `P3`: Multi-tier (PR + `main`/`merge_group` + scheduled).
- `[stale]`: Pre-Node-24 tags, dead tools, EOL runtimes (§4).
- `[insecure]`: Missing/broad `permissions:`, unsafe
  `pull_request_target`, unpinned 3rd-party tags, CVEs (§4),
  `${{ }}` in `run:`, or missing `timeout-minutes`.

### Observability (`O0-O3`)

- `O0`: Offline, no remote, no auth CLI, no trace fixture.
- `O1`: `< 10` runs (low power; suppress `p95`).
- `O2`: `>= 10` runs (`20-30` ideal) or JSON trace fixture.
- `O3`: `O2` + JUnit/blob/nextest timings or OTel `cicd.*`.

**`C3` per-package rule:** Compute `(T, P)` per package; on
any `>= 1` tier gap (`T0`+`T1`, `T0`+`T2`, or `T1`+`T2`), flag
`asymmetric` and roll `T` to `T1` (else keep the shared tier;
`P` is `P1` if any active package is absent from CI).

### 6 Composable Modes (Max 2 Active per PR)

Strict safety precedence (stage overflow into later PRs):

- **Overlay — Govern & Harden:** Always on; never defer
  critical CVEs or fork RCE behind speed.
- **1. Bootstrap** (`C0`/early `C1`+`T0`+`P0`): 1 runner,
  `1-3` smoke tests, 1 lean CI (`< 3m`).
- **2. Stabilize Flakiness** (`[flaky]`): Root-cause fix;
  quarantine only with owner + TTL `<= 14-30d`.
  **Blocks history-based test prioritization.**
- **3. Retrofit Tests** (`T0`/`T1`/`[shallow]`): Top `1-3`
  risk seams per PR; no global `%` chasing.
- **4. Retrofit CI** (`P0`/`P1`): Unified PR gate +
  `if: always()` aggregator check before path filters.
- **5. Accelerate & Cost-Tune** (`P2-P3`+`T2`): On `O0`/`O1`,
  static hygiene + local profiling only.

## 3. 7-Step Execution Loop

### 1. Scope & State Inventory (`< 30s`, read-only)

Run:
`node skills/ci-craft/scripts/audit-ci.mjs --root . --format json`
If Node `< 22`/absent, inspect manifests and workflows inline.
Load only matching 1-hop `references/*.md` files.
If date > `last_verified + 90d` in `platform-baseline.md`,
check `gh api repos/<o>/<r>/releases/latest --jq .tag_name`.

### 2. Baseline Measurement

- `O2`/`O3`: run `profile-ci.mjs` (live or `--input`).
  Stratify by `event`, `branch`, `conclusion` (exclude short
  failures from passing `p50`), and `runner_labels`.
  Cache hit/miss from metadata is **heuristic**.
- `O0`/`O1` / local: interleaved `A,B,A,B...`
  (`W >= 2` warmup, `N >= 7` runs).
- Node-less `gh` fallback (embedded `gojq`, single run):
  ```sh
  gh api "repos/<o>/<r>/actions/runs/<id>/jobs?filter=all&per_page=100" --jq '.jobs[]|select(.created_at and .started_at and .completed_at)|{a:.run_attempt,n:.name,l:.labels,q:([((.started_at|fromdateiso8601)-(.created_at|fromdateiso8601)),0]|max),s:([((.completed_at|fromdateiso8601)-(.started_at|fromdateiso8601)),0]|max)}'
  ```

### 3. Bottleneck Classification & Ranked Plan

Classify `critical_path`, `queue`, `setup`, `cache`,
`serial/flaky`, or `rounding`.
Check `calc-breakeven.mjs` **before** caching or sharding.
Rank by `(Δp50, Δp95, ΔUSD/mo, Δflake_risk)` and reversibility
(`R1` YAML, `R2` workflow/test refactor, `R3` infra rewrite).

### 4. Minimal, Reversible Implementation

Preserve working infra and keep `assertions >= baseline`.
Pass untrusted `${{ }}` through `env:`.
Gate path-filtered jobs with an `if: always()` aggregator.

### 5. 3-Tier Verification Ladder

Never skip silently; **never use piped remote shell installers**.

- **Tier A (native):** `actionlint`,
  `zizmor --offline --format=sarif` (`json` is 0-based lines),
  `ghalint`, `pinact` (`--verify`).
  GitLab: `glab ci lint --dry-run --include-jobs`.
- **Tier B (pinned read-only Docker):**
  ```sh
  docker run --rm -v "${PWD}:/repo:ro" -w /repo rhysd/actionlint:1.7.12
  docker run --rm -v "${PWD}:/repo:ro" ghcr.io/zizmorcore/zizmor:1.33.1 --offline /repo
  ```
  Installs: package managers or `taiki-e/install-action@v2`.
- **Tier C (offline):**
  `audit-ci.mjs --mode audit --fail-on-error`,
  labeled **`heuristic-fallback`**; add Tier A in CI.

### 6. Post-Change Check & Noise-Floor Gate

Run `calc-breakeven.mjs bench`.
Report `p50`, `IQR`, `MAD`, `p95` (R-7 linear interpolation;
flagged `p95_unreliable: true` when `N < 20`, approaches `max`
on small samples; `low_sample_warning` if `N < 10`), and `N`.
Claim a win **only** when `N >= 5`, exact Mann-Whitney U
**`p < 0.05`**, **AND** **`|Δp50| > max(10%, 2×MAD_before)`**
(report `iqr_separated` as a corroborating diagnostic; small-`N`
separated IQRs without `p < 0.05` return `INCONCLUSIVE_LOW_N`).

### 7. Honest Report (6 Provenance Labels)

Tag every metric. **Never claim 1-PR DORA/SPACE/DevEx gains**
(DORA 5 incl. Deployment Rework Rate needs `30-180d`):

- `Measured-Local`: local `W>=2, N>=7`; never 1:1 cloud.
- `Measured-CI-Live`: live `gh`/`glab` completed runs.
- `Replayed-Trace-Fixture`: `--input` JSON (flag synthetic).
- `Static-Lint`: Tier A/B/C audit (state exact tier).
- `Projected-Model`: breakeven/Amdahl/USD (pre-merge).
- `Longitudinal-External`: DORA 5 / SPACE / DevEx only.

## 4. Inline High-Impact Gotchas (Late 2026)

- **Node 24 tags:** `checkout@v7`, `setup-node@v7`,
  `cache@v6`, `upload-artifact@v7`, `download-artifact@v8`,
  `setup-python@v7`, `setup-go@v7`, `setup-dotnet@v6`,
  `setup-java@v6` (*no `@v7`*).
- **`setup-uv`:** No floating tags `>= v8.0.0`; pin exact
  `vX.Y.Z`/SHA (`ruby/setup-ruby@v1` stays rolling).
- **`upload-artifact@v7` `archive: false`:** Ignores `name:`;
  HTTP `409` matrix collisions without unique filenames.
- **Postgres service:** No `--name` in
  `services.postgres.options`. PG `18` `VOLUME` is
  `/var/lib/postgresql` (`PGDATA=.../18/docker`).
- **`dorny/paths-filter@v4`:** Needs `pull-requests: read`;
  `push` needs `fetch-depth: 0` + `filter: blob:none`.
  Raw diff: `"${BASE}...HEAD"` + `--diff-filter=ACMR` / `-d`.
- **CVEs:** Block `tj-actions/changed-files` (`CVE-2025-30066`,
  `<= v45.0.7`) and Nx bucket plugins (`CVE-2025-36852`).
- **Dead tools:** `catchpoint` telemetry (deleted, 404);
  BuildJet & Cirrus (sunset); Earthly (inactive);
  `actions/gh-actions-cache` (archived).
- **License & EOL:** `gradle/actions@v6` split license
  (`cache-provider: basic` MIT). EOL: `.NET 8/9`, `Ruby 3.2`,
  `Node 20`.
- **BuildKit / caches:** `mode=max` skips
  `RUN --mount=type=cache` (`moby/buildkit#1512`).
  Never cache `node_modules` or SHA keys.
- **Billing:** GHA = **`whole-minute-ceil`** (`ceil(d/60)`);
  GitLab SaaS = **`per-second`** (`(d/60) x cost_factor`).
- **GHA API:** Pass **`?filter=all`** when `run_attempt > 1`.
  Merge per-attempt intervals (not `updated_at - created_at`).
  Map rates via **`job.labels`**; tolerate empty `/timing`.
- **Prompt injection:** Sanitize untrusted API labels
  (strip ANSI/`\x00-\x1f`/`\x7f`, collapse newlines,
  cap `<= 80` chars); never dump raw logs.
- **Windows PS 5.1:** No `&&`/`||`; invoke `node`,
  **`npm.cmd`**, **`pnpm.cmd`** (`.ps1` shims blocked).

## 5. Progressive-Disclosure Routing (1-Hop)

| File | Load / Run When |
| :--- | :--- |
| [platform-baseline.md](references/platform-baseline.md) | Tags, USD, EOLs, CVEs, licenses. |
| [testing-strategy.md](references/testing-strategy.md) | `Bootstrap`, `Retrofit Tests`, `Stabilize`. |
| [gha-patterns.md](references/gha-patterns.md) | GHA `Retrofit CI`, `Accelerate`, `Govern`. |
| [gitlab-and-other-ci.md](references/gitlab-and-other-ci.md) | `.gitlab-ci.yml` or other CI. |
| [stack-tier1.md](references/stack-tier1.md) | JS/TS, Python, Rust, Go, Docker, PG. |
| [stack-tier2.md](references/stack-tier2.md) | JVM/Gradle, .NET 10/11, Ruby/Rails. |
| [metrics-and-reporting.md](references/metrics-and-reporting.md) | Baseline / post-change reports. |
| [audit-ci.mjs](scripts/audit-ci.mjs) | Step 1 inventory; Step 5 Tier C. |
| [profile-ci.mjs](scripts/profile-ci.mjs) | Step 2 live / `--input` replay. |
| [calc-breakeven.mjs](scripts/calc-breakeven.mjs) | Step 3 `cache`/`split`; Step 6 `bench`. |

## 6. Script Quick Reference

Node `>= 22.0.0`, zero deps, read-only, `"schema_version": 1`.
Common: `--help`, `--format json|md` (default `json`).
Exits: `0` ok, `1` error, `2` critical/high findings (`--fail-on-error`).
`<dir>` = skill root (e.g. `skills/ci-craft` or `.agents/skills/ci-craft`).

### `audit-ci.mjs`

`node <dir>/scripts/audit-ci.mjs --root <dir> --mode inventory|audit|all [--fail-on-error] [--format json|md]`

### `profile-ci.mjs`

`node <dir>/scripts/profile-ci.mjs --platform auto|gha|gitlab|normalized [--input <path|->] [--repo <owner/repo>] [--workflow <file>] [--limit 20] [--max-requests 60] [--rates <file.json>] [--format json|md]`

### `calc-breakeven.mjs`

- `cache`: `--size-mb` `--cold-sec` `--miss-rate` `--dl-mbps`
  `--ul-mbps` `--extract-sec` `--compress-sec` `--relink-sec`
  `--api-sec`
- `split`: `--overhead-sec` `--tasks <csv>` (or
  `--parallel-sec` + `--shards`)
  `--billing-model whole-minute-ceil|per-second|flat-concurrency`
  `--rate-usd` (opt: `--var-overhead-sec`, `--merge-sec`,
  `--merged-cores`, `--merged-exec-sec`)
- `bench`: `--before <csv> --after <csv>` (or
  `--input <file.json|->`)
