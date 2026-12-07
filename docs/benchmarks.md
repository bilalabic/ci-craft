# Validation & Benchmark Report

[← Back to README](../README.md) · [Installation](./installation.md) · [Architecture & CLI](./architecture.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/benchmarks-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/benchmarks-light.svg" />
  <img src="./assets/benchmarks-light.svg" alt="ci-craft fixture benchmarks (N=11, Measured-Local) and summary ledger (Measured-CI-Live, Replayed-Trace-Fixture, Static-Lint)" width="100%" />
</picture>

*Summary chart provenance (`docs/assets/benchmarks-*.svg`): `Measured-Local` · `Measured-CI-Live` · `Replayed-Trace-Fixture` · `Static-Lint`.*

The repository includes an isolated verification harness in [`tests/`](../tests/) (excluded from user installs) covering spec, link, SVG, and schema compliance (`tests/validate-skill.mjs`), unit + synthetic trace replay + report-parser + security regression tests (`tests/scripts.test.mjs`), and isolated temp-directory fixture benchmarks (`tests/benchmark-fixtures.mjs` using `process.hrtime.bigint()`, warmup runs, interleaved A/B ordering, and non-parametric stats).

---

## Compliance, Unit, Replay & Packaging Gates (`v1.1.0` · `2026-12-07`)

| Check / Command | Provenance | Result | Details |
| :--- | :--- | :---: | :--- |
| `node tests/validate-skill.mjs` | `Static-Lint` | **PASS (`13/13`)** | `exit 0` (`0` warn, `0` skip, `0` fail); `16/16` skill files within hard line & conservative `B/2.8` caps (`description: 867/1024`, `compatibility: 149/500`); `60` text files UTF-8 no-BOM strict LF (incl. `*.svg`); `138` exact-case relative links (`23` HTML) across `22` `.md` files; `14` YAML docs/blocks; `4` pinned workflow `uses:` (`7` allowlisted `owner/repo@sha`); `yaml@2.9.1` (`ISC`); `last_verified=2026-12-06` (`1d` old, `TTL=90d`); `6/6` SVGs strict XML/Camo OK; `baseline.json` + `evals/` (`20` triggers, `8` evals / `42` expectations) synced |
| `node --test tests/scripts.test.mjs` | `Replayed-Trace-Fixture` / `Static-Lint` | **PASS (`67/67`)** | `exit 0` (`11.11s`); `9/9` suites passing (`0` fail) — includes all `41` original tests (`R1–R9`, `gitlab-per-second`), `P1-18..30` regressions, `P2-32/37/38/40..44`, `lib/baseline.mjs`, `windows-11-arm` pricing, Unicode bidi/ZW/OSC-ST/8-bit CSI, and `9` `analyze-tests.mjs` tests (JUnit/CTRF/Playwright, recursive `**` globs, `DOCTYPE`/`ENTITY` rejection) |
| `node skills/ci-craft/scripts/audit-ci.mjs --root . --mode all --fail-on-error` | `Static-Lint` | **PASS (`0` findings)** | `exit 0`; self-dogfooding audit of `.github/workflows/ci.yml` (`0/0/0/0`); `axes: { C1, T2, P3, O1 }`, `flags: []` (`source_files: 6`, `test_files: 3`, `loc: 1946`); also gated on every commit in `.github/workflows/ci.yml` |
| `gh skill publish --dry-run` | `Static-Lint` | **PASS** | Executed once inside `validate-skill.mjs` Check #11; surfaces missing tag-protection ruleset as an informational `[NOTE]` until a `refs/tags/v*` ruleset is enabled |
| `npx skills add ./ --list` | `Static-Lint` | **PASS (`1` skill)** | `exit 0` (`Found 1 skill: ci-craft`, zero duplication with `.claude-plugin/marketplace.json`, no `skills-lock.json` written; verified locally during release validation) |

---

## Isolated Fixture Benchmarks — `v1.1.0` (`N = 11` Interleaved Pairs)

> **Recorded Host Environment (`2026-12-07T09:11:42.483Z`, pre-tag `v1.1.0` verification on base `482ab7a`):** `win32 10.0.26300 x64` · `AMD Ryzen AI 9 365 w/ Radeon 880M` (`20` logical cores) · `Node v24.21.0` · `W = 2` unrecorded warmup runs, `N = 11` measured interleaved A/B pairs (`--runs 11`, `process.hrtime.bigint()`), `R = 20` stability repeats · `0` temp leftovers (`TEMP_BEFORE=0`, `TEMP_AFTER=0`). *(Note: CI runs `benchmark-fixtures.mjs` with its fast default `--runs 7` smoke count; pass `--runs 11` locally to match this table.)*
>
> **Scope & Statistical Caveats:** All results below come from **isolated local `os.tmpdir()` fixture repositories and synthetic trace replays — NOT live cloud CI runner telemetry**. Do not extrapolate local millisecond wall-clock timings 1:1 to GitHub-hosted or GitLab-hosted runners. At `N = 11`, **`low_sample_warning: false`** (`N >= 10`), while **`p95_unreliable: true`** (`N < 20`), so R-7 interpolated `p95` is reported alongside `max` rather than used as a decision gate; verdicts require two-sided Mann-Whitney U (`p < 0.05`) **AND** the noise-floor gate (`|Δp50| > max(10%, 2 × MAD_before)`), with `iqr_separated` reported as a corroborating diagnostic.

### `v1.1.0` Fixture Results (`5/5` Passed · `42/42` Checks · `0` Temp Leftovers)

| Fixture | Provenance | Checks | Key Measured & Static Results |
| :--- | :--- | :---: | :--- |
| **Fixture 1 — Bootstrap** *(zero tests, zero CI)* | `Static-Lint`, `Measured-Local` | **PASS (`7/7`)** | Detected `C1/T0/P0/O0` → `bootstrap`; generated `node:test` suite passed `5/5` (`p50 = 0.1944s`, `IQR = 0.0105s`, range `0.171s–0.3227s`); flipped-discount mutant killed (`true`); `0` crit/high findings (`2` total: medium unpinned `# pin via pinact`) |
| **Fixture 2 — Accelerate & Stabilize** *(24 tests, `48 === 48` programmatically counted `assert.*` calls, `pbkdf2Sync` 360k iters; `beforeEach`→`before` hoisting + parallel execution)* | `Static-Lint`, `Measured-Local` | **PASS (`10/10`)** | **Speed (`N = 11`†):** `p50` **`1.3439s`** (`IQR = 0.0902s`, `MAD = 0.0491s`, `p95 = 1.4461s`, `max = 1.4638s`) → **`0.2188s`** (`IQR = 0.0093s`, `MAD = 0.0036s`, `p95 = 0.2426s`, `max = 0.2485s`) · **`6.1421x`** speedup (**`-83.72%`**, `Δ = -1.1251s`, `iqr_separated: true`, `U = 0`, `p = 0.000003` via `exact-dp`, noise floor `0.1344s`, **`IMPROVED`**). **Race stabilization (`R = 20`):** deterministic unawaited timer race went **`20/20` pre-fix fail → `20/20` post-fix pass** (`0` `sleep()` calls added). **Static audit:** **`35` findings across `16` unique GHA rules** → **`0` crit/high** (`6` total: medium unpinned `# pin via pinact`) |
| **Fixture 3 — Monorepo Partial Retrofit** *(3 active pkgs + deleted legacy dir)* | `Static-Lint`, `Measured-Local` | **PASS (`16/16`)** | Detected `C3`, `services/backend` (`T2`, `in_ci: true`), `apps/frontend` (`T0`, `in_ci: false`), `packages/shared` reverse-deps `["apps/frontend", "services/backend"]`; existing `services/backend/` untouched; **`7/7`** git `ACMRD` change-detection cases pass (`docs-only → []`, `frontend-only`, `backend-only`, `shared-transitive → ["backend","frontend","shared"]`, `root-workflow-fail-open`, `deleted-legacy-guard → []`, `deleted-file-in-shared → ["backend","frontend","shared"]`). **Frontend selective (`N = 11`†):** `p50` **`0.3229s`** (`IQR = 0.0253s`, `MAD = 0.0128s`, `p95 = 0.3875s`, `max = 0.4039s`) → **`0.1193s`** (`IQR = 0.0124s`, `MAD = 0.0064s`, `p95 = 0.1393s`, `max = 0.1401s`) · **`2.7066x`** (**`-63.05%`**, `Δ = -0.2036s`, `U = 0`, `exact-dp` `p = 0.000003`, noise floor `0.0323s`, **`IMPROVED`**). **Docs skip (`N = 11`†, no-op skip exit excl. `git diff`):** `p50` **`0.2761s`** (`IQR = 0.0153s`, `MAD = 0.0091s`, `p95 = 0.3583s`, `max = 0.4193s`) → **`0.0367s`** (`IQR = 0.0026s`, `MAD = 0.002s`, `p95 = 0.0401s`, `max = 0.0407s`) · **`7.5232x`** (**`-86.71%`**, `Δ = -0.2394s`, `U = 0`, `normal-tie-corrected` `p = 0.000081`, noise floor `0.0276s`, **`IMPROVED`**) |
| **Fixture 4A — Offline / Air-Gapped** | `Static-Lint` | **PASS (`5/5`)** | `audit-ci.mjs` exits `0` with valid JSON; live `profile-ci.mjs --repo example/offline-repo` (with auth tokens cleared and `PATH` stripped) exits `1` with structured JSON error (`Live gh failed: spawnSync gh ENOENT`) and no uncaught stack trace |
| **Fixture 4B — GitLab CI Static Audit** | `Static-Lint` | **PASS (`4/4`)** | Valid YAML before & after; caught **`6/6`** `GL-*` defects (`GL-ARTIFACT-NO-EXPIRE`, `GL-CACHE-NO-KEY-FILES`, `GL-CACHE-PULL-PUSH`, `GL-NO-INTERRUPTIBLE`, `GL-NO-NEEDS-DAG`, `GL-NO-RULES-CHANGES`) → **`0`** findings after |

*† Sample-size flag: `N = 11` (`low_sample_warning: false`, `p95_unreliable: true` since `N < 20`). Every A/B pair satisfied Mann-Whitney U `p < 0.05`, the practical noise-floor gate, and corroborating `iqr_separated: true`.*

<details>
<summary>Historical <code>v1.0.0</code> <code>N = 11</code> Fixture Snapshot (<code>2026-12-06T10:26:29.131Z</code>, <code>5/5</code> fixtures · <code>41/41</code> checks)</summary>

Recorded on the same 20-core Windows host (`Node v24.21.0`, `W = 2`, `N = 11`, `R = 20`) prior to tagging `v1.0.0` (`10d56cf`, `11/11` spec checks, `41/41` script tests; `39` text files / `17` links at `10d56cf`, `42` text files / `23` links after `482ab7a`):

| Metric | Provenance | `v1.0.0` Before `p50` | `v1.0.0` After `p50` | Speedup / Delta | Stats |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **F1 — Bootstrap** (`7/7`, `5/5` pass) | `Measured-Local` | — | `0.1473s` | — | `IQR = 0.0016s`, range `0.1452s–0.1498s`, mutant killed |
| **F2 — Accelerate & Stabilize** (`10/10`, `48 === 48`) | `Measured-Local` | `1.2934s` | `0.2058s` | **`6.2847x`** (`-84.09%`, `Δ -1.0876s`) | `U = 0`, `p = 0.000081` (`normal-tie-corrected`), `20/20` race fixed, `35` findings (`16` rules) → `0` crit/high |
| **F3 — Frontend selective** (`15/15`, `6/6` `ACMR`) | `Measured-Local` | `0.3055s` | `0.1117s` | **`2.735x`** (`-63.44%`, `Δ -0.1938s`) | `U = 0`, `p = 0.000003` (`exact-dp`), noise floor `0.0306s` |
| **F3 — Docs skip** (excl. `git diff`) | `Measured-Local` | `0.2654s` | `0.0349s` | **`7.6046x`** (`-86.85%`, `Δ -0.2305s`) | `U = 0`, `p = 0.000003` (`exact-dp`), noise floor `0.0265s` |
| **F4A / F4B** (`5/5` + `4/4`) | `Static-Lint` | — | — | `6/6` `GL-*` → `0` | Offline JSON error without stack trace |

</details>

---

## Live Cloud CI Self-Dogfooding (`Measured-CI-Live`)

Completed pushes to `main` on [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) prior to publishing `v1.1.0`:

| Run ID | Commit / Ref | Window (UTC) | Conclusion | Critical Path | Queue | Exec Sum | Billed Min | Private-List Eq. *(Public Actual)* |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| [`47639177754`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754) | `10d56cf` (`v1.0.0`) | `2026-12-06T10:34:36Z → 10:35:21Z` | `success` | **`39s`** | `6s` | `48s` | `3 min` | `$0.014` *(**`$0.00`**)* |
| [`47646495152`](https://github.com/bilalabic/ci-craft/actions/runs/47646495152) | `482ab7a` (`main`) | `2026-12-06T11:56:49Z → 11:57:50Z` | `success` | **`52s`** | `7s` | `60s` | `3 min` | `$0.014` *(**`$0.00`**)* |
| **Combined (`N = 2`)** | `low_sample_warning: true` | `2` passing runs | `2/2` | **`p50: 45.5s`** | **`6.5s`** *(`12.5%`)* | `108s` | `6 min` | `$0.028` / `$0.014` per ok *(**`$0.00`**)* |

### Job Breakdown — Run `47646495152` (`482ab7a`, `main`)

| Job | Provenance | Conclusion | Duration | Notes |
| :--- | :--- | :---: | :---: | :--- |
| `Validate & Test` | `Measured-CI-Live` | `success` | **`47s`** | `validate-skill.mjs` `11/11` PASS (`42` text files, `23` links); `scripts.test.mjs` `41/41`; `benchmark-fixtures.mjs` `5/5` (`N = 7` default CI smoke, `32s`) |
| `Workflow Lint` | `Measured-CI-Live` | `success` | **`8s`** | `actionlint 1.7.12` (SHA256 verified) + `zizmor 1.33.1` passed |
| `CI Gate` (`ubuntu-slim`) | `Measured-CI-Live` | `success` | **`5s`** | Required upstream jobs aggregator gate enforced |

### Job Breakdown — Run `47639177754` (`10d56cf`, `v1.0.0` Release Baseline)

- **Release Tag:** [`v1.0.0`](https://github.com/bilalabic/ci-craft/releases/tag/v1.0.0) (annotated tag `f41188fd2c903b87c97a0a561b025841555d593c`, published `2026-12-06T10:36:31Z`; run passed on `main` right before tagging).
- **Public Raw Artifact Check (`v1.0.0`):** Unauthenticated `HEAD` on `raw.githubusercontent.com/bilalabic/ci-craft/v1.0.0/skills/ci-craft/SKILL.md` returned `HTTP 200` with uncompressed `content-length: 12331` bytes (`6,205` bytes wire-compressed).

| Job | Provenance | Conclusion | Duration | Started → Completed (UTC) | Verified Output |
| :--- | :--- | :---: | :---: | :--- | :--- |
| [`Validate & Test`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754/job/146049360327) | `Measured-CI-Live` | `success` | `37s` | `10:34:38Z` → `10:35:15Z` | Node `v24.22.3` (`linux 7.0.0-1020-azure x64`); `validate-skill.mjs` `11/11`; `scripts.test.mjs` `41/41`; `benchmark-fixtures.mjs` `5/5` (`N = 7` CI smoke, `23s`); `gh skill publish --dry-run` exit `0` |
| [`Workflow Lint`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754/job/146049360619) | `Measured-CI-Live` | `success` | `9s` | `10:34:39Z` → `10:34:48Z` | `actionlint 1.7.12` (SHA256 checksum `OK`); `zizmor 1.33.1` workflow security audit passed |
| [`CI Gate`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754/job/146049543090) (`ubuntu-slim`) | `Measured-CI-Live` | `success` | `2s` | `10:35:18Z` → `10:35:20Z` | Required upstream jobs aggregator gate enforced |

---

## Live `profile-ci.mjs` Telemetry Summary (`Measured-CI-Live`)

Re-verified live on `2026-12-07` against the GitHub Actions REST API (`exit 0`, `repo_visibility: "public"`, `rate_basis: "private-list-equivalent"`, explicit public-repo `$0.00` warning emitted):

```bash
node skills/ci-craft/scripts/profile-ci.mjs --repo bilalabic/ci-craft --workflow ci.yml --limit 5 --format json
```

> **Sample-Size & Billing Caveats:** With `N = 2` completed runs (`47639177754` and `47646495152`), `profile-ci.mjs` raises **`low_sample_warning: true`** (`N < 10`; `p95_unreliable: true` for `N < 20`). On public repositories, GitHub's `/timing` endpoint reports `total_ms: 0` (**actual GitHub Actions charge: `$0.00`**); the `$0.014`/run figure (`2 × $0.006` `ubuntu-24.04` + `1 × $0.002` `ubuntu-slim`) is the **modeled private-runner list equivalent** (`rate_basis: "private-list-equivalent"`).

| Metric | Provenance | `v1.0.0` (`N = 1`, `47639177754`) | Combined (`N = 2`, `+ 47646495152`) |
| :--- | :--- | :---: | :---: |
| `total_runs` / `passing_runs` | `Measured-CI-Live` | `1` / `1` | `2` / `2` |
| `repo_visibility` / `rate_basis` | `Measured-CI-Live` | — *(pre-`v1.1.0`)* | `public` / `private-list-equivalent` |
| `billing_model` | `Measured-CI-Live` | `whole-minute-ceil` | `whole-minute-ceil` |
| `critical_path_sec.p50` | `Measured-CI-Live` | **`39s`** | **`45.5s`** |
| `queue_sec.p50` (`share_pct`) | `Measured-CI-Live` | `6s` (`13.33%`) | `6.5s` (`12.5%`) |
| `exec_sum_sec` | `Measured-CI-Live` | `48s` | `108s` |
| `rounding_waste_sec` | `Measured-CI-Live` | `132s` (`275%` of exec / `73.3%` of billed) | `252s` (`233.33%` of exec / `70.0%` of billed) |
| `billed_min` *(incl. retries)* | `Measured-CI-Live` | `3` min (`3` min) | `6` min (`6` min) |
| `est_usd_per_successful_run` | `Projected-Model` *(from `Measured-CI-Live`)* | `$0.014` *(public actual: **`$0.00`**)* | `$0.014` *(public actual: **`$0.00`**)* |
| `retry_flake` | `Measured-CI-Live` | `0` retried (`0%`, `0` wasted min) | `0` retried (`0%`, `0` wasted min) |
| `cache_quota` *(run `47639177754`)* | `Measured-CI-Live` | `115,179` / `10,737,418,240` B (`0%`, `0` SHA churn) | — |
| `primary_bottleneck` | `Measured-CI-Live` | `exec` | `exec` |

### Top Slow Steps — Baseline Run `47639177754`

| Job | Step | `p50` Duration |
| :--- | :--- | :---: |
| `Validate & Test` | `Run isolated fixture benchmarks` *(default `N = 7`)* | `23s` |
| `Validate & Test` | `Setup Node.js 24` | `4s` |
| `Validate & Test` | `Run script unit and trace replay tests` | `2s` |
| `Workflow Lint` | `Run zizmor workflow security audit` | `2s` |

---

## Reproducing Locally

Install dev dependencies (`yaml@2.9.1`, `ISC`, zero transitive deps) and run the full validation suite (use **`npm.cmd`** instead of bare `npm` in Windows PowerShell 5.1; `validate-skill.mjs` runs `gh skill publish --dry-run` internally as Check #11):

```bash
npm ci --ignore-scripts
node tests/validate-skill.mjs
node skills/ci-craft/scripts/audit-ci.mjs --root . --mode audit --fail-on-error
node --test tests/scripts.test.mjs
node tests/benchmark-fixtures.mjs
```

To reproduce the `N = 11` interleaved benchmark table (`low_sample_warning: false`):

```bash
node tests/benchmark-fixtures.mjs --runs 11
```

To profile live workflow telemetry against any GitHub repository (requires authenticated `gh` CLI) or GitLab project (requires `glab` CLI, or pipe JSON via `--input -`):

```bash
node skills/ci-craft/scripts/profile-ci.mjs --repo bilalabic/ci-craft --workflow ci.yml --limit 20 --format md
```
