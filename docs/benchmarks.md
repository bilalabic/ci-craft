# Validation & Benchmark Report

[← Back to README](../README.md) · [Installation](./installation.md) · [Architecture & CLI](./architecture.md) · [OSS Examples](./examples/README.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/benchmarks-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./assets/benchmarks-light.svg" />
  <img src="./assets/benchmarks-light.svg" alt="ci-craft isolated fixture benchmarks (N=11, Measured-Local) and summary ledger (Measured-CI-Live, Replayed-Trace-Fixture, Static-Lint)" width="100%" />
</picture>

*Summary chart provenance (`docs/assets/benchmarks-*.svg`): `Measured-Local` · `Measured-CI-Live` · `Replayed-Trace-Fixture` · `Static-Lint`.*

The repository includes a multi-layer verification and benchmark harness in [`tests/`](../tests/) and [`evals/`](../evals/) (excluded from user installs):

- **Spec, budget, link, SVG & schema validator:** `tests/validate-skill.mjs` (`13` checks across all `32` skill files, repo docs, workflows, SVGs, `baseline.json`, and `evals/`).
- **4-axis `v1.2.0` vs. `v2.0.0` head-to-head benchmark & 16-vector fuzz suite:** `tests/torture-and-ab-bench.mjs` (`npm run bench:v2`).
- **Unit, AST/taint, planner, orchestrator, verifier, parser & trace-replay suite:** `tests/scripts.test.mjs`.
- **Offline behavioral eval-grader self-test:** `evals/graders/run-graders.mjs --self-test` (`12` tasks, `74` deterministic checks).
- **Isolated `os.tmpdir()` end-to-end fixture benchmarks:** `tests/benchmark-fixtures.mjs` (`process.hrtime.bigint()`, warmup runs, interleaved A/B pairs, and exact DP Mann-Whitney U).

---

## Compliance, Unit, Eval, Torture & Packaging Gates (`v2.0.0` · `2026-12-22`)

| Check / Command | Provenance | Result | Details |
| :--- | :--- | :---: | :--- |
| `node tests/validate-skill.mjs` | `Static-Lint` | **PASS (`13/13`)** | `32/32` skill files within hard line & conservative `B/2.8` caps (`SKILL.md: 85/250 L, 2,504/3,300 B/2.8`); all repo text files UTF-8 no-BOM strict LF (incl. `*.svg`); exact-case relative MD/HTML links across all repo `.md` files; YAML docs/blocks parsed via `yaml` (`ISC`); pinned workflow `uses:` bound against `owner/repo@<40-hex>` allowlist; `last_verified=2026-12-07` (`TTL=90d`); `6/6` SVGs strict XML/Camo OK; `baseline.json` + `evals/` (`48` triggers `24/24`, `12` tasks / `74` deterministic checks) synced |
| `npm run bench:v2` (`--runs 10`) | `Measured-Local` / `Static-Lint` | **PASS (`4/4` Axes)** | `36/36` torture recall (`+66.67 pp` vs. `v1.2.0`), `0/6` benign FP, `0` YAML AST divergences across `96` files; `6 → 1` ACI CLI spawns (`3.28×` faster, `-64.12%` tokens, `6/6` lossless); `0.00%` parallel wave collisions, `8/8` bad-diff catch rate (`0/3` valid-diff false rejects); `<92ms` P95 cold audit (`2.67×`), `<137ms` P95 20-wf monorepo (`6.53×`), `<70ms` P95 cold `verify`, `20/20` SHA-256 determinism, `16/16` fuzz vectors (`80` runs, `0` crashes) |
| `node --test tests/scripts.test.mjs` | `Replayed-Trace-Fixture` / `Static-Lint` | **PASS (`171/171`)** | `exit 0`; `18/18` suites passing (`0` fail) — unit, YAML 1.2 Line-AST, GHA expression & cross-job taint, `plan`/`simulateDagDelta`, `orchestrate` Bernstein waves, 7-guard `verify`, negative CLI, Unicode sanitization, `R1–R9` + GitLab trace replay, 6-format test-report parsers (DTD/XXE rejected), and breakeven/SPRT calculators |
| `node evals/graders/run-graders.mjs --self-test` | `Static-Lint` | **PASS (`12/12`)** | `12/12` tasks (`41` fixture files) pass golden-pass (`100%`) and golden-fail detection across **`74/74` deterministic checks** (`67` outcome + `7` protocol; `59` outcome strings + `13` protocol strings) |
| `node skills/ci-craft/scripts/ci-craft.mjs audit --root . --fail-on-error` | `Static-Lint` | **PASS (`0` findings)** | `exit 0`; self-dogfooding YAML 1.2 AST & taint audit of `.github/workflows/ci.yml` (`0/0/0/0`), gated on every commit in CI |
| `gh skill publish --dry-run` | `Static-Lint` | **PASS (`ok`)** | Executed inside `validate-skill.mjs` Check #11; `refs/tags/v*` ruleset `28923667` active; returns `ok` |
| `npx skills add ./ --list` | `Static-Lint` | **PASS (`1` skill)** | `Found 1 skill: ci-craft` (no duplicate entries across `.claude-plugin`, `.cursor-plugin`, `.codex-plugin`, or `.agents/plugins`, no `skills-lock.json` written) |

---

## 4-Axis Head-to-Head Benchmark — `v1.2.0` (`45161f0`) vs. `v2.0.0`

> **Recorded Host Environment (`2026-12-22T17:20:52.970Z`, `node tests/torture-and-ab-bench.mjs --runs 10`):** `win32 x64` · `AMD Ryzen AI 9 365` · `Node v24.21.0` · Head-to-head comparison against tagged `v1.2.0` (`45161f0`). Provenance: `Static-Lint` (Axis 1, Axis 3 static guards, Axis 4 determinism/fuzz) and `Measured-Local` (Axis 2 & Axis 4 cold subprocess wall-clock P50/P95).

### Axis 1 — Adversarial Torture Corpus (`36` Cases + `6` Benign Controls) & YAML AST Parity

| Torture Category | `v1.2.0` (`45161f0`) | `v2.0.0` | Lift / Result |
| :--- | :---: | :---: | :--- |
| **Cat A — Cross-Step `$GITHUB_OUTPUT` / `$GITHUB_ENV` Taint** | `0 / 5` (`0.00%`) | **`5 / 5` (`100.00%`)** | **`+100.00 pp`** (tracks step-to-step env/output sinks) |
| **Cat B — Cross-Job `needs.*.outputs` & `workflow_call`** | `0 / 5` (`0.00%`) | **`5 / 5` (`100.00%`)** | **`+100.00 pp`** (inter-job & reusable-workflow taint) |
| **Cat C — DAG Cycles, Dangling `needs:` & `CI Gate`** | `0 / 6` (`0.00%`) | **`6 / 6` (`100.00%`)** | **`+100.00 pp`** (graph cycle & fail-open gate checks) |
| **Cat D — Composites, `head_ref` & `actions/cache/save`** | `4 / 7` (`57.14%`) | **`7 / 7` (`100.00%`)** | **`+42.86 pp`** (`./` composite actions & low-trust cache writes) |
| **Cat E — YAML 1.2 `<<:`, `!reference`, `fromJSON`, `?`** | `8 / 13` (`61.54%`) | **`13 / 13` (`100.00%`)** | **`+38.46 pp`** (anchors/merges, GitLab `!reference`, complex keys) |
| **Total Torture Recall (`36` Adversarial Cases)** | `12 / 36` (`33.33%`) | **`36 / 36` (`100.00%`)** | **`+66.67 pp`** |
| **Benign Hardened Controls (False Positives)** | `0 / 6` (`0.00%` FP) | **`0 / 6` (`0.00%` FP)** | **`0` false positives** on properly `env:`-indirected & pinned workflows |
| **YAML 1.2 Line-AST Parity vs. `yaml@2`** | *(heuristic scanner)* | **`0` divergences / `96` files** | Exact structural parity across `96` workflow & fixture YAML files |

### Axis 2 — Agent-Computer Interface (ACI) Efficiency (`N = 10` Cold Runs)

| Metric | `v1.2.0` Multi-CLI Sequence | `v2.0.0` (`ci-craft.mjs plan --format compact`) | Delta / Speedup |
| :--- | :---: | :---: | :--- |
| **CLI Subprocess Spawns (Initial Turn)** | `6` spawns | **`1` spawn** | **`-83.33%` CLI turns** |
| **Cold Wall-Clock Latency (P50 / P95)** | `555.15 ms` / `791.82 ms` | **`169.43 ms` / `184.90 ms`** | **`3.28×` faster P50** (`<185ms` P95) |
| **Stdout Payload Size & Prompt Tokens (`B/4`)** | `20,957 B` (`5,240` tok) | **`7,520 B` (`1,880` tok)** | **`-64.12%` tokens** |
| **Decision-Field Completeness** | `6 / 6` fields | **`6 / 6` fields** | **100% lossless** (`repo_state`, findings, spine, counterfactual ROI, slices, gates) |

### Axis 3 — Parallel Work-Graph Coordination & 7-Guard Closed-Loop `verify`

| Evaluation Dimension | Naive / `v1.2.0` Baseline | `v2.0.0` (`orchestrate` + `verify`) | Outcome |
| :--- | :---: | :---: | :--- |
| **`T1` Single-Agent Complexity Gate** (`<= 2` files or `< 1.5×`) | Always fan-out / manual | **`PASS` (stays single-agent)** | Avoids multi-agent coordination tax on narrow edits |
| **`T1..T5` Parallel Wave File Collisions** | `58.67%` naive collision rate | **`0.00%` (`0` WW + `0` RW hazards)** | Bernstein-disjoint `owns_files[]` + explicit `read_only_deps[]` |
| **Bad-Diff Catch Rate (`BD1..BD8`)** *(deleted tests, `test.skip`, `sleep(5000)`, `continue-on-error: true`, orphaned required check, broken `needs:`, new `${{ }}` injection, footnote-spoofed report)* | `0 / 8` (`0.00%` w/ footnote; `12.50%` w/o) | **`8 / 8` (`100.00%`)** | Every regression & spoofed metric caught deterministically |
| **Valid-Diff False Rejects (`VD1..VD3`)** *(incl. 2-step required-check rename bridge)* | — | **`0 / 3` (`0.00%`)** | Zero false blocks on valid refactors and check-rename bridges |

### Axis 4 — Cold CLI Speed, `20/20` SHA-256 Determinism & 16-Vector Fuzz (`80` Runs)

| Scenario | `v1.2.0` Cold P50 / P95 | `v2.0.0` Cold P50 / P95 | Speedup / Guarantee |
| :--- | :---: | :---: | :--- |
| **`S1` — Cold `audit --mode all`** (`2` workflows, `16` files) | `237.73 / 255.93 ms` | **`89.12 / 91.90 ms`** | **`2.67×` faster** (`<100ms` P95) |
| **`S2` — Large Monorepo `audit`** (`20` workflows, `120` jobs, `400` files) | `753.97 / 837.73 ms` | **`115.45 / 136.63 ms`** | **`6.53×` faster** (`<150ms` P95) |
| **`S3` — Cold `profile-ci`** (`50` runs, `400` jobs) | — | **`81.36 / 107.99 ms`** | Sub-110ms P95 trace interval-union & billing rollup |
| **`S4` — Cold `analyze-tests`** (`2,000` test cases) | — | **`78.66 / 83.43 ms`** | Sub-85ms P95 report parsing & LPT shard preview |
| **`S5` — Cold `ci-craft.mjs verify`** (`7`-guard diff check) | *(new in `v2.0.0`)* | **`66.05 / 69.54 ms`** | **`<100ms` P95** pre-push / post-edit verification |
| **Output Determinism** (`20` repeated invocations) | — | **`20 / 20` identical SHA-256** | Zero wall-clock jitter or key-order drift in JSON/SARIF output |
| **Malformed-Input Fuzzing (`FZ01..FZ16`, `80` runs)** | `2` edge bugs (`FZ04`, `FZ07`) | **`0` crashes · `0` silent blindness** | Fixed `FZ04` duplicate-key shadow & `FZ07` UTF-8/UTF-16 BOM |

---

## Isolated Fixture Benchmarks (`N = 11` Interleaved Pairs)

> **Recorded Host Environment (`2026-12-07T15:13:50.639Z`, `node tests/benchmark-fixtures.mjs --runs 11`):** `win32 10.0.26300 x64` · `AMD Ryzen AI 9 365 w/ Radeon 880M` (`20` logical cores) · `Node v24.21.0` · `W = 2` unrecorded warmup runs, `N = 11` measured interleaved A/B pairs (`process.hrtime.bigint()`), `R = 20` stability repeats · `0` temp leftovers (`TEMP_BEFORE=0`, `TEMP_AFTER=0`). *(CI runs `benchmark-fixtures.mjs` with its fast default `--runs 7` smoke count; pass `--runs 11` locally to reproduce this table.)*
>
> **Scope & Statistical Caveats:** All results below come from **isolated local `os.tmpdir()` fixture repositories and synthetic trace replays — NOT live cloud CI runner telemetry**. Do not extrapolate local millisecond wall-clock timings 1:1 to GitHub-hosted or GitLab-hosted runners. At `N = 11`, **`low_sample_warning: false`** (`N >= 10`), while **`p95_unreliable: true`** (`N < 20`), so R-7 interpolated `p95` is reported alongside `max` rather than used as a decision gate; verdicts require two-sided Mann-Whitney U (`p < 0.05`) **AND** the noise-floor gate (`|Δp50| > max(10%, 2 × MAD_before)`), with `iqr_separated` reported as a corroborating diagnostic.

### Isolated Fixture Results (`5/5` Passed · `42/42` Checks · `0` Temp Leftovers)

| Fixture | Provenance | Checks | Key Measured & Static Results |
| :--- | :--- | :---: | :--- |
| **Fixture 1 — Bootstrap** *(zero tests, zero CI)* | `Static-Lint`, `Measured-Local` | **PASS (`7/7`)** | Detected `C1/T0/P0/O0` → `bootstrap`; generated `node:test` suite passed `5/5` (`p50 = 0.1549s`, `IQR = 0.0085s`, range `0.1478s–0.2303s`); flipped-discount mutant killed (`true`); `0` crit/high findings (`2` total: medium unpinned `# pin via pinact`) |
| **Fixture 2 — Accelerate & Stabilize** *(24 tests, `48 === 48` programmatically counted `assert.*` calls, `pbkdf2Sync` 360k iters; `beforeEach`→`before` hoisting + parallel execution)* | `Static-Lint`, `Measured-Local` | **PASS (`10/10`)** | **Speed (`N = 11`†):** `p50` **`1.2608s`** (`IQR = 0.0078s`, `MAD = 0.0041s`, `p95 = 1.2971s`, `max = 1.3213s`) → **`0.1926s`** (`IQR = 0.0055s`, `MAD = 0.0032s`, `p95 = 0.1985s`, `max = 0.2004s`) · **`6.5462x`** speedup (**`-84.72%`**, `Δ = -1.0682s`, `iqr_separated: true`, `U = 0`, `p = 0.000002835` via `exact-dp`, noise floor `0.1261s`, **`IMPROVED`**). **Race stabilization (`R = 20`):** deterministic unawaited timer race went **`20/20` pre-fix fail → `20/20` post-fix pass** (`0` `sleep()` calls added). **Static audit:** **`38` findings across `17` unique GHA rules** *(incl. `GHA-ARTIFACT-ARCHIVE-FALSE`)* → **`0` crit/high** (`6` total: medium unpinned `# pin via pinact`) |
| **Fixture 3 — Monorepo Partial Retrofit** *(3 active pkgs + deleted legacy dir)* | `Static-Lint`, `Measured-Local` | **PASS (`16/16`)** | Detected `C3`, `services/backend` (`T2`, `in_ci: true`), `apps/frontend` (`T0`, `in_ci: false`), `packages/shared` reverse-deps `["apps/frontend", "services/backend"]`; existing `services/backend/` untouched; **`7/7`** git `ACMRD` change-detection cases pass (`docs-only → []`, `frontend-only`, `backend-only`, `shared-transitive → ["backend","frontend","shared"]`, `root-workflow-fail-open`, `deleted-legacy-guard → []`, `deleted-file-in-shared → ["backend","frontend","shared"]`). **Frontend selective (`N = 11`†):** `p50` **`0.2643s`** (`IQR = 0.006s`, `MAD = 0.0025s`, `p95 = 0.3065s`, `max = 0.3237s`) → **`0.0979s`** (`IQR = 0.0022s`, `MAD = 0.0011s`, `p95 = 0.1097s`, `max = 0.1198s`) · **`2.6997x`** (**`-62.96%`**, `Δ = -0.1664s`, `U = 0`, `normal-tie-corrected` `p = 0.0000808`, noise floor `0.0264s`, **`IMPROVED`**). **Docs skip (`N = 11`†, no-op skip exit excl. `git diff`):** `p50` **`0.2611s`** (`IQR = 0.0025s`, `MAD = 0.0013s`, `p95 = 0.2677s`, `max = 0.269s`) → **`0.033s`** (`IQR = 0.001s`, `MAD = 0.0006s`, `p95 = 0.0341s`, `max = 0.0343s`) · **`7.9121x`** (**`-87.36%`**, `Δ = -0.2281s`, `U = 0`, `normal-tie-corrected` `p = 0.0000808`, noise floor `0.0261s`, **`IMPROVED`**) |
| **Fixture 4A — Offline / Air-Gapped** | `Static-Lint` | **PASS (`5/5`)** | `audit-ci.mjs` exits `0` with valid JSON; live `profile-ci.mjs --repo example/offline-repo` (with auth tokens cleared and `PATH` stripped) exits `1` with structured JSON error (`Live gh failed: spawnSync gh ENOENT`) and no uncaught stack trace |
| **Fixture 4B — GitLab CI Static Audit** | `Static-Lint` | **PASS (`4/4`)** | Valid YAML before & after; caught **`6/6`** `GL-*` defects (`GL-ARTIFACT-NO-EXPIRE`, `GL-CACHE-NO-KEY-FILES`, `GL-CACHE-PULL-PUSH`, `GL-NO-INTERRUPTIBLE`, `GL-NO-NEEDS-DAG`, `GL-NO-RULES-CHANGES`) → **`0`** findings after |

*† Sample-size flag: `N = 11` (`low_sample_warning: false`, `p95_unreliable: true` since `N < 20`). Every A/B pair satisfied Mann-Whitney U `p < 0.05`, the practical noise-floor gate, and corroborating `iqr_separated: true`.*

<details>
<summary>Historical <code>v1.1.0</code> <code>N = 11</code> Fixture Snapshot (<code>2026-12-07T09:11:42.483Z</code>, <code>5/5</code> fixtures · <code>42/42</code> checks)</summary>

Recorded on the same 20-core Windows host (`Node v24.21.0`, `W = 2`, `N = 11`, `R = 20`) prior to tagging `v1.1.0` (`cb9c20b`, base `482ab7a`, `13/13` spec checks, `67/67` script tests across `9` suites):

| Metric | Provenance | `v1.1.0` Before `p50` | `v1.1.0` After `p50` | Speedup / Delta | Stats |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **F1 — Bootstrap** (`7/7`, `5/5` pass) | `Measured-Local` | — | `0.1944s` | — | `IQR = 0.0105s`, range `0.171s–0.3227s`, mutant killed |
| **F2 — Accelerate & Stabilize** (`10/10`, `48 === 48`) | `Measured-Local` | `1.3439s` | `0.2188s` | **`6.1421x`** (`-83.72%`, `Δ -1.1251s`) | `U = 0`, `p = 0.000003` (`exact-dp`), `20/20` race fixed, `35` findings (`16` rules) → `0` crit/high |
| **F3 — Frontend selective** (`16/16`, `7/7` `ACMRD`) | `Measured-Local` | `0.3229s` | `0.1193s` | **`2.7066x`** (`-63.05%`, `Δ -0.2036s`) | `U = 0`, `p = 0.000003` (`exact-dp`), noise floor `0.0323s` |
| **F3 — Docs skip** (excl. `git diff`) | `Measured-Local` | `0.2761s` | `0.0367s` | **`7.5232x`** (`-86.71%`, `Δ -0.2394s`) | `U = 0`, `p = 0.000081` (`normal-tie-corrected`), noise floor `0.0276s` |
| **F4A / F4B** (`5/5` + `4/4`) | `Static-Lint` | — | — | `6/6` `GL-*` → `0` | Offline JSON error without stack trace |

</details>

<details>
<summary>Historical <code>v1.0.0</code> <code>N = 11</code> Fixture Snapshot (<code>2026-12-06T10:26:29.131Z</code>, <code>5/5</code> fixtures · <code>41/41</code> checks)</summary>

Recorded on the same 20-core Windows host (`Node v24.21.0`, `W = 2`, `N = 11`, `R = 20`) prior to tagging `v1.0.0` (`10d56cf`, `11/11` spec checks, `41/41` script tests):

| Metric | Provenance | `v1.0.0` Before `p50` | `v1.0.0` After `p50` | Speedup / Delta | Stats |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **F1 — Bootstrap** (`7/7`, `5/5` pass) | `Measured-Local` | — | `0.1473s` | — | `IQR = 0.0016s`, range `0.1452s–0.1498s`, mutant killed |
| **F2 — Accelerate & Stabilize** (`10/10`, `48 === 48`) | `Measured-Local` | `1.2934s` | `0.2058s` | **`6.2847x`** (`-84.09%`, `Δ -1.0876s`) | `U = 0`, `p = 0.000081` (`normal-tie-corrected`), `20/20` race fixed, `35` findings (`16` rules) → `0` crit/high |
| **F3 — Frontend selective** (`15/15`, `6/6` `ACMR`) | `Measured-Local` | `0.3055s` | `0.1117s` | **`2.735x`** (`-63.44%`, `Δ -0.1938s`) | `U = 0`, `p = 0.000003` (`exact-dp`), noise floor `0.0306s` |
| **F3 — Docs skip** (excl. `git diff`) | `Measured-Local` | `0.2654s` | `0.0349s` | **`7.6046x`** (`-86.85%`, `Δ -0.2305s`) | `U = 0`, `p = 0.000003` (`exact-dp`), noise floor `0.0265s` |
| **F4A / F4B** (`5/5` + `4/4`) | `Static-Lint` | — | — | `6/6` `GL-*` → `0` | Offline JSON error without stack trace |

</details>

---

## Live Cloud CI Self-Dogfooding (`Measured-CI-Live`, `N = 5`)

Completed pushes to `main` on [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) captured via `profile-ci.mjs` (runs `47639177754` and `47646495152` ran `3` jobs; starting with `v1.1.0` `47793400114`, the Node `22`/`24` matrix ran `4` jobs). For external real-world repositories, see **[`docs/examples/`](./examples/README.md)**.

| Run ID | Commit / Ref | Window (UTC) | Jobs | Conclusion | Critical Path | Queue *(non-overlap)* | Exec Sum | Billed Min | Private-List Eq. *(Public Actual)* |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| [`47639177754`](https://github.com/bilalabic/ci-craft/actions/runs/47639177754) | `10d56cf` (`v1.0.0`) | `2026-12-06T10:34:36Z → 10:35:21Z` | `3` | `success` | **`39s`** | `5s` *(raw `6s`)* | `48s` | `3 min` | `$0.014` *(**`$0.00`**)* |
| [`47646495152`](https://github.com/bilalabic/ci-craft/actions/runs/47646495152) | `482ab7a` (`main`) | `2026-12-06T11:56:49Z → 11:57:50Z` | `3` | `success` | **`52s`** | `7s` | `60s` | `3 min` | `$0.014` *(**`$0.00`**)* |
| [`47793400114`](https://github.com/bilalabic/ci-craft/actions/runs/47793400114) | `cb9c20b` (`v1.1.0`) | `2026-12-07T09:46:37Z → 09:47:33Z` | `4` | `success` | **`52s`** | `4s` | `102s` | `4 min` | `$0.020` *(**`$0.00`**)* |
| [`47794264673`](https://github.com/bilalabic/ci-craft/actions/runs/47794264673) | `823a518` (`main`) | `2026-12-07T09:51:41Z → 09:52:35Z` | `4` | `success` | **`49s`** | `3s` | `97s` | `4 min` | `$0.020` *(**`$0.00`**)* |
| [`47796643777`](https://github.com/bilalabic/ci-craft/actions/runs/47796643777) | `fa17662` (`main`) | `2026-12-07T10:05:48Z → 10:06:49Z` | `4` | `success` | **`55s`** | `3s` | `106s` | `4 min` | `$0.020` *(**`$0.00`**)* |
| **Combined (`N = 5`)** | `low_sample_warning: true` | `5` passing runs | `3–4` | **`5/5`** | **`p50: 52s`** | **`p50: 4s`** *(`8.18%`)* | **`413s`** | **`18 min`** | **`$0.088` / `$0.0176` avg** *(**`$0.00`**)* |

*Note on run `47639177754` queue time: `profile-ci.mjs` reports `5s` of non-overlapping wait outside active job execution (raw union queue across all `3` jobs was `6s`; combined `N = 5` non-overlapping total is `22s` vs. `25s` raw union).*

### Run Job Breakdown — `47796643777` (`fa17662`, `main`)

| Job | Runner | Conclusion | Duration | Started → Completed (UTC) |
| :--- | :--- | :---: | :---: | :--- |
| [`Validate & Test (Node 24)`](https://github.com/bilalabic/ci-craft/actions/runs/47796643777/job/146551944837) | `ubuntu-24.04` | `success` | **`52s`** | `10:05:51Z → 10:06:43Z` |
| [`Validate & Test (Node 22)`](https://github.com/bilalabic/ci-craft/actions/runs/47796643777/job/146551945581) | `ubuntu-24.04` | `success` | **`42s`** | `10:05:51Z → 10:06:33Z` |
| [`Workflow Lint`](https://github.com/bilalabic/ci-craft/actions/runs/47796643777/job/146551945512) | `ubuntu-24.04` | `success` | **`9s`** | `10:05:51Z → 10:06:00Z` |
| [`CI Gate`](https://github.com/bilalabic/ci-craft/actions/runs/47796643777/job/146552467670) | `ubuntu-slim` | `success` | **`3s`** | `10:06:45Z → 10:06:48Z` |

---

## Live `profile-ci.mjs` Telemetry Summary (`Measured-CI-Live`)

Captured live against the GitHub Actions REST API (`exit 0`, `repo_visibility: "public"`, `rate_basis: "private-list-equivalent"`, `unfetched_runs: 0`):

```bash
node skills/ci-craft/scripts/ci-craft.mjs profile --repo bilalabic/ci-craft --workflow ci.yml --limit 10 --format json
```

> **Sample-Size & Billing Caveats:** With `N = 5` completed runs, `profile` raises **`low_sample_warning: true`** (`N < 10`; `p95_unreliable: true` for `N < 20`). On public repositories, GitHub's `/timing` endpoint reports `total_ms: 0` (**actual GitHub Actions charge: `$0.00`**); modeled USD figures use private-runner list rates (`$0.014`/run for 3-job runs = `2 × $0.006` + `1 × $0.002`; **`$0.020`/run** for 4-job runs = `3 × $0.006` + `1 × $0.002`; average **`$0.0176`/run** across `N = 5`).

| Metric | Provenance | `N = 5` (`bilalabic/ci-craft`, `ci.yml`) |
| :--- | :--- | :---: |
| `total_runs` / `passing_runs` | `Measured-CI-Live` | **`5` / `5`** |
| `repo_visibility` / `rate_basis` | `Measured-CI-Live` | `public` / `private-list-equivalent` |
| `billing_model` | `Measured-CI-Live` | `whole-minute-ceil` |
| `critical_path_sec` (`p50` / `p95` / `IQR`) | `Measured-CI-Live` | **`52s`** / `54.4s` / `3s` *(range `39s–55s`)* |
| `queue_sec` (`p50` / `total` / `raw_union` / `share_pct`) | `Measured-CI-Live` | **`4s`** / `22s` / `25s` / **`8.18%`** |
| `run_start_queue_sec.p50` / `queue_sum_sec` | `Measured-CI-Live` | `2s` / `38s` |
| `exec_sum_sec` | `Measured-CI-Live` | **`413s`** |
| `billed_min` *(incl. retries)* | `Measured-CI-Live` | **`18 min`** (`18 min`) |
| `rounding_waste_sec` | `Measured-CI-Live` | **`667s`** (`161.5%` of exec / **`61.76%`** of billed) |
| `est_usd_total` / `est_usd_per_successful_run` | `Projected-Model` *(from `Measured-CI-Live`)* | `$0.088` / **`$0.0176`** avg *(4-job: `$0.020`; public actual: **`$0.00`**)* |
| `retry_flake` | `Measured-CI-Live` | `0` retried (`0%`, `0` wasted min) |
| `cache_quota` | `Measured-CI-Live` | `115,179 B` / `10 GiB` (`0%`, `0` SHA / `0` volatile keys) |
| `primary_bottleneck` | `Measured-CI-Live` | **`exec`** |

### Top Slow Jobs (`N = 5` Combined)

| Job | `n` | `min` (s) | `p50` (s) | `max` (s) |
| :--- | :---: | :---: | :---: | :---: |
| `Validate & Test (Node 24)` | `3` | `43` | **`48`** | `52` |
| `Validate & Test (Node 22)` | `3` | `37` | **`42`** | `43` |
| `Validate & Test` *(pre-matrix `v1.0.0`)* | `2` | `37` | **`42`** | `47` |
| `Workflow Lint` | `5` | `8` | **`9`** | `12` |
| `CI Gate` (`ubuntu-slim`) | `5` | `2` | **`3`** | `5` |

### External Public OSS Profiles

For real read-only `Measured-CI-Live` profiles beyond this repository (showing both `exec`-bound and `cache`-bound projects, including volatile cache key churn above `10 GiB`), see:

- **[`docs/examples/README.md`](./examples/README.md)** — index & billing caveat
- **[`docs/examples/rhysd-actionlint.md`](./examples/rhysd-actionlint.md)** — MIT, Go / TS / Wasm (`N = 10`, `p50 = 110s`, `36.54%` rounding waste of billed, `primary_bottleneck: exec`)
- **[`docs/examples/zizmorcore-zizmor.md`](./examples/zizmorcore-zizmor.md)** — MIT, Rust (`ci.yml`, `N = 10`, `102.95%` cache quota warning + `10` volatile keys, `primary_bottleneck: cache`)

---

## Reproducing Locally

Install dev dependencies (`yaml`, `ISC`, zero transitive deps) and run the full validation and benchmark suites (use **`npm.cmd`** instead of bare `npm` in Windows PowerShell 5.1; `validate-skill.mjs` runs `gh skill publish --dry-run` internally as Check #11):

```bash
npm ci --ignore-scripts
npm run check                                       # validate-skill --skip-gh, self-audit, scripts.test.mjs, run-graders --self-test
node tests/validate-skill.mjs                       # includes online gh skill publish --dry-run (Check #11)
node tests/torture-and-ab-bench.mjs --runs 10       # reproduces the 4-axis v1.2.0 vs v2.0.0 benchmark report (npm run bench:v2)
node tests/benchmark-fixtures.mjs --runs 11         # reproduces the N=11 isolated fixture table
```

To generate a one-shot causal ROI plan or profile live workflow telemetry against any GitHub repository (requires authenticated `gh` CLI) or GitLab project (requires `glab` CLI, or pipe JSON via `--input -`):

```bash
node skills/ci-craft/scripts/ci-craft.mjs plan --root . --repo bilalabic/ci-craft --format md
node skills/ci-craft/scripts/ci-craft.mjs profile --repo bilalabic/ci-craft --workflow ci.yml --limit 20 --format md
```
