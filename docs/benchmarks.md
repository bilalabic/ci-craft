# Validation & Benchmark Report

[← Back to README](../README.md) · [Installation](./installation.md) · [Architecture & CLI](./architecture.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/benchmarks-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/benchmarks-light.svg" />
  <img src="./assets/benchmarks-light.svg" alt="ci-craft isolated fixture benchmark results (N=11, Measured-Local)" width="100%" />
</picture>

*Summary chart provenance (`docs/assets/benchmarks-*.svg`): `Measured-Local` · `Measured-CI-Live` · `Replayed-Trace-Fixture` · `Static-Lint`.*

The repository includes an isolated verification harness in [`tests/`](../tests/) (excluded from user installs) covering spec compliance (`tests/validate-skill.mjs`), unit + synthetic trace replay + security regression tests (`tests/scripts.test.mjs`), and isolated temp-directory fixture benchmarks (`tests/benchmark-fixtures.mjs` using `process.hrtime.bigint()`, warmup runs, interleaved A/B ordering, and non-parametric stats).

---

## Local Verification & Fixture Benchmarks

<!-- BENCHMARK_RESULTS_START -->
> **Recorded Host Environment (`2026-12-06T10:26:29.131Z`):** `win32 10.0.26300 x64` · `AMD Ryzen AI 9 365 w/ Radeon 880M` (`20` logical cores) · `Node v24.21.0` · `W = 2` unrecorded warmup runs, `N = 11` measured interleaved A/B pairs (`--runs 11`, `process.hrtime.bigint()`), `R = 20` stability repeats (`git_commit: "uncommitted"`, post-QA Phase 4 verification).
>
> **Scope & Statistical Caveats:** All results below come from **isolated local `os.tmpdir()` fixture repositories and synthetic trace replays — NOT live cloud CI runner telemetry**. Do not extrapolate local millisecond wall-clock timings 1:1 to GitHub-hosted or GitLab-hosted runners. At `N = 11`, **`low_sample_warning: false`** (`N >= 10`), while **`p95_unreliable: true`** (`N < 20`), so R-7 interpolated `p95` is reported alongside `max` rather than used as a decision gate; verdicts require two-sided Mann-Whitney U (`p < 0.05`) **AND** the noise-floor gate (`|Δp50| > max(10%, 2 × MAD_before)`), with `iqr_separated` reported as a corroborating diagnostic.

### Compliance, Unit, Replay & Packaging Gates

| Check / Command | Provenance | Result | Details |
| :--- | :--- | :---: | :--- |
| `node tests/validate-skill.mjs` | `Static-Lint` | **PASS (`11/11`)** | `exit 0`; `12/12` skill files within hard line & conservative token caps; `39` text files UTF-8 no-BOM strict LF; `17` exact-case relative links; `13` YAML docs/blocks parsed; `yaml@2.9.1` (`ISC`, `0` transitive deps); `last_verified=2026-12-06` |
| `node --test tests/scripts.test.mjs` | `Replayed-Trace-Fixture` / `Static-Lint` | **PASS (`41/41`)** | `exit 0` (`5.06s`); `6/6` suites passing (`stats.mjs`, negative CLI + zero-arg usage, synthetic trace replays `R1–R9`, `gitlab-per-second`, `calc-breakeven.mjs`, `audit-ci.mjs`, plus security & bug regression tests) |
| `node skills/ci-craft/scripts/audit-ci.mjs --root . --format json --fail-on-error` | `Static-Lint` | **PASS (`0` findings)** | Self-dogfooding audit of `.github/workflows/ci.yml` (`0/0/0/0`, `exit 0`); `axes: { C1, T2, P3, O0 }`, `flags: ["flaky:suspected"]` (informational static cue only; routes `accelerate-and-cost-tune`, not `stabilize-flakiness`) |
| `gh skill publish --dry-run` | `Static-Lint` | **PASS** | Validated skill discovery, name/dir parity, required frontmatter, and zero `metadata.github-*` keys *(pre-`git init` notice expected before initial commit)* |
| `npx skills add ./ --list` | `Static-Lint` | **PASS (`1` skill)** | `Found 1 skill` (`ci-craft`), confirming zero duplication with `.claude-plugin/marketplace.json` (`exit 0`) |

### Isolated Fixture Validation & Benchmarks (`5/5` Passed · `41/41` Checks · `0` Temp Leftovers)

| Fixture | Provenance | Checks | Key Measured & Static Results |
| :--- | :--- | :---: | :--- |
| **Fixture 1 — Bootstrap** *(zero tests, zero CI)* | `Static-Lint`, `Measured-Local` | **PASS (`7/7`)** | Detected `C1/T0/P0/O0` → `bootstrap`; generated `node:test` suite passed `5/5` (`p50 = 0.1473s`, `IQR = 0.0016s`, range `0.1452s–0.1498s`); flipped-discount mutant killed (`true`); `0` crit/high findings (`2` total: medium unpinned `# pin via pinact`) |
| **Fixture 2 — Accelerate & Stabilize** *(24 tests, `48 === 48` programmatically counted `assert.*` calls, `pbkdf2Sync` 360k iters; combines `beforeEach`→`before` hoisting `24→6` + parallel execution)* | `Static-Lint`, `Measured-Local` | **PASS (`10/10`)** | **Speed (`N = 11`†):** `p50` **`1.2934s`** (`IQR = 0.0325s`, `MAD = 0.0234s`, `p95 = 1.3339s`, `max = 1.3501s`) → **`0.2058s`** (`IQR = 0.0161s`, `MAD = 0.0093s`, `p95 = 0.2529s`, `max = 0.2646s`) · **`6.2847x`** speedup (**`-84.09%`**, `Δ = -1.0876s`, `iqr_separated: true`, `U = 0`, `p = 0.000081` via `normal-tie-corrected` due to tie at `0.2076s`, noise floor `0.1293s`, `IMPROVED`). **Race stabilization (`R = 20`):** unawaited timer race test (deterministic pre-fix bug, no `Math.random()`) went from **`20/20` pre-fix failures → `20/20` post-fix passes** with **`0` `sleep()` calls added**. **Static audit:** **`35` findings across `16` unique GHA rules** → **`0` crit/high** (`6` total: medium unpinned `# pin via pinact`) |
| **Fixture 3 — Monorepo Partial Retrofit** *(3 active pkgs + deleted legacy dir)* | `Static-Lint`, `Measured-Local` | **PASS (`15/15`)** | Detected `C3`, `services/backend` (`T2`, `in_ci: true`), `apps/frontend` (`T0`, `in_ci: false`), `packages/shared` reverse-deps `["apps/frontend", "services/backend"]`; existing `services/backend/` untouched (`git status --porcelain` empty); `ci-gate` checks both `CHANGES_RESULT` and `TEST_RESULT` via `env:`; **`6/6`** git commit change-detection cases pass (`docs-only → []`, `frontend-only`, `backend-only`, `shared-transitive → ["backend","frontend","shared"]`, `root-workflow-fail-open`, `deleted-legacy-guard → []`). **Frontend selective (`N = 11`†):** `p50` **`0.3055s`** (`IQR = 0.0214s`, `MAD = 0.0105s`, `p95 = 0.3299s`, `max = 0.3347s`) → **`0.1117s`** (`IQR = 0.0193s`, `MAD = 0.0093s`, `p95 = 0.1282s`, `max = 0.1303s`) · **`2.735x`** (**`-63.44%`**, `Δ = -0.1938s`, `U = 0`, `exact-dp` `p = 0.000003`, noise floor `0.0306s`, `IMPROVED`). **Docs skip (`N = 11`†, no-op skip exit excl. `git diff`):** `p50` **`0.2654s`** (`IQR = 0.0085s`, `MAD = 0.0025s`, `p95 = 0.2935s`, `max = 0.2969s`) → **`0.0349s`** (`IQR = 0.003s`, `MAD = 0.0017s`, `p95 = 0.0374s`, `max = 0.0382s`) · **`7.6046x`** (**`-86.85%`**, `Δ = -0.2305s`, `U = 0`, `exact-dp` `p = 0.000003`, noise floor `0.0265s`, `IMPROVED`) |
| **Fixture 4A — Offline / Air-Gapped** | `Static-Lint` | **PASS (`5/5`)** | `audit-ci.mjs` exits `0` with valid JSON; live `profile-ci.mjs --repo example/offline-repo` (with auth tokens cleared and `PATH` stripped) exits `1` with structured JSON error (`Live gh query failed (verify gh auth / network): spawnSync gh ENOENT`) and no uncaught stack trace |
| **Fixture 4B — GitLab CI Static Audit** | `Static-Lint` | **PASS (`4/4`)** | Valid YAML before & after; caught **`6/6`** `GL-*` defects (`GL-ARTIFACT-NO-EXPIRE`, `GL-CACHE-NO-KEY-FILES`, `GL-CACHE-PULL-PUSH`, `GL-NO-INTERRUPTIBLE`, `GL-NO-NEEDS-DAG`, `GL-NO-RULES-CHANGES`) → **`0`** findings after |

*† Sample-size flag: `N = 11` (`low_sample_warning: false`, `p95_unreliable: true` since `N < 20`). Every A/B pair satisfied Mann-Whitney U `p < 0.05`, the practical noise-floor gate, and corroborating `iqr_separated: true`.*
<!-- BENCHMARK_RESULTS_END -->

---

## Live Cloud CI Self-Dogfooding (`Measured-CI-Live`)

Following repository publication (`v1.0.0`), the repository's own GitHub Actions workflow ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) ran cleanly on the first attempt before tagging `v1.0.0`.

- **Run ID:** [`47639177754`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754) (`push` on `main`, commit `10d56cf7091b6e787467a4ab9733a4ce3654315b`)
- **Release Tag:** [`v1.0.0`](https://github.com/bilalabic/ci-craft/releases/tag/v1.0.0) (annotated tag object `f41188fd2c903b87c97a0a561b025841555d593c`, published `2026-12-06T10:36:31Z`)
- **Timestamps (UTC):** `2026-12-06T10:34:36Z` → `2026-12-06T10:35:21Z` · **Conclusion:** `success`
- **Public Raw Artifact Check:** Unauthenticated `HEAD` on `raw.githubusercontent.com/bilalabic/ci-craft/main/skills/ci-craft/SKILL.md` returned `HTTP 200` with uncompressed `content-length: 12331` bytes (matching local `SKILL.md`, `6,205` bytes wire-compressed).

### Job Breakdown (Run `47639177754`)

| Job | Provenance | Conclusion | Duration | Started → Completed (UTC) | Verified Output |
| :--- | :--- | :---: | :---: | :--- | :--- |
| [`Validate & Test`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754/job/146049360327) | `Measured-CI-Live` | `success` | `37s` | `10:34:38Z` → `10:35:15Z` | Node `v24.22.3` (`linux 7.0.0-1020-azure x64`); `validate-skill.mjs` `11/11` PASS; `scripts.test.mjs` `41/41` pass (`0` fail/skipped); `benchmark-fixtures.mjs` `5/5` PASS; `gh skill publish --dry-run` exit `0` |
| [`Workflow Lint`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754/job/146049360619) | `Measured-CI-Live` | `success` | `9s` | `10:34:39Z` → `10:34:48Z` | `actionlint 1.7.12` (SHA256 checksum `OK`); `zizmor 1.33.1` workflow security audit passed |
| [`CI Gate`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754/job/146049543090) (`ubuntu-slim`) | `Measured-CI-Live` | `success` | `2s` | `10:35:18Z` → `10:35:20Z` | Required upstream jobs aggregator gate enforced |

---

## Live `profile-ci.mjs` Smoke Test Telemetry (`Measured-CI-Live`)

Executed live against the GitHub Actions REST API immediately after run `47639177754`:

```bash
node skills/ci-craft/scripts/profile-ci.mjs --repo bilalabic/ci-craft --workflow ci.yml --limit 5 --format json
```

Exit code: **`0`** · `warnings: []` · `synthetic_hint: false`

> **Sample-Size & Billing Caveats:** Only **`1`** completed run existed at publication time, so `profile-ci.mjs` correctly raised **`low_sample_warning: true`** (`N < 10`; `p95_unreliable: true` for `N < 20`). The `$0.014` estimate is the **modeled private-runner equivalent** (`whole-minute-ceil` rounding across `3` jobs = `3` billed minutes); GitHub Actions bills **public repositories at `$0.00`**.

### Key Telemetry Scalars

| Metric | Provenance | Value |
| :--- | :--- | :--- |
| `total_runs` / `passing_runs` | `Measured-CI-Live` | `1` / `1` (`low_sample_warning: true`) |
| `billing_model` | `Measured-CI-Live` | `whole-minute-ceil` |
| `critical_path_sec.p50` | `Measured-CI-Live` | **`39s`** (`n: 1`, `min/p50/p90/p95/max: 39`) |
| `queue_sec` | `Measured-CI-Live` | `p50: 6s`, `total_sec: 6s`, `share_pct: 13.33%` |
| `exec_sum_sec` | `Measured-CI-Live` | `48s` (`rounding_waste_sec: 132s` / `275%`) |
| `billed_min` | `Measured-CI-Live` | `3` min (`total_billed_min_incl_retries: 3` min) |
| `est_usd_per_successful_run` | `Projected-Model` *(from `Measured-CI-Live`)* | **`$0.014`** modeled private-runner equivalent *(actual public-repo GitHub charge: **`$0.00`**)* |
| `retry_flake` | `Measured-CI-Live` | `retried_runs: 0`, `retry_rate_pct: 0%`, `wasted_retry_min: 0` |
| `cache_quota` | `Measured-CI-Live` | `active_bytes: 115,179` / `limit_bytes: 10,737,418,240` (`0%` utilization), `sha_key_churn_count: 0` |
| `primary_bottleneck` | `Measured-CI-Live` | `exec` |

### Top Slow Steps (Run `47639177754`)

| Job | Step | `p50` Duration |
| :--- | :--- | :---: |
| `Validate & Test` | `Run isolated fixture benchmarks` | `23s` |
| `Validate & Test` | `Setup Node.js 24` | `4s` |
| `Validate & Test` | `Run script unit and trace replay tests` | `2s` |
| `Workflow Lint` | `Run zizmor workflow security audit` | `2s` |

---

## Reproducing Locally

Install dev dependencies (`yaml@2.9.1`, `ISC`, zero transitive deps) and execute the full validation suite (use **`npm.cmd`** instead of bare `npm` in Windows PowerShell 5.1):

```bash
npm ci --ignore-scripts
node tests/validate-skill.mjs
node --test tests/scripts.test.mjs
node tests/benchmark-fixtures.mjs
gh skill publish --dry-run
```

To run the benchmark harness with a custom interleaved iteration count (for example `N = 11`, matching the recorded table above):

```bash
node tests/benchmark-fixtures.mjs --runs 11
```

To profile live workflow telemetry against any GitHub repository (requires authenticated `gh` CLI):

```bash
node skills/ci-craft/scripts/profile-ci.mjs --repo bilalabic/ci-craft --workflow ci.yml --limit 20 --format md
```
