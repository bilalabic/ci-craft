# Live Profile: `zizmorcore/zizmor` (MIT)

[← All Examples](./README.md) · [Benchmarks](../benchmarks.md) · [README](../../README.md)

Read-only **`Measured-CI-Live`** snapshot of [`zizmorcore/zizmor`](https://github.com/zizmorcore/zizmor) (Rust static analysis tool for GitHub Actions workflows, MIT license) scoped to `.github/workflows/ci.yml` and captured on **`2026-12-07`**.

## Command

```bash
node skills/ci-craft/scripts/profile-ci.mjs \
  --repo zizmorcore/zizmor \
  --workflow ci.yml \
  --limit 10 \
  --max-requests 25 \
  --format md
```

*(Matching `--format json` run executed alongside it for detailed fields below.)*

## Snapshot Summary (`Measured-CI-Live`)

| Metric | Value | Notes |
| :--- | :--- | :--- |
| **Captured date (UTC)** | `2026-12-07` | Read-only REST `GET` queries (`unfetched_runs: 0`) |
| **Repo visibility / rate basis** | `public` / `private-list-equivalent` | Actual public GHA charge is **`$0.00`** |
| **Runs sampled (`N`)** | **`10`** (`1` passing, `4` failing, `5` cancelled) | `low_sample_warning: false` overall; passing `critical_path_sec` has `n = 1` (`p95_unreliable: true`) |
| **Event buckets** | `pull_request`: `10` (`1` pass, `4` fail, `5` cancelled) | Scoped to `.github/workflows/ci.yml` |
| **Billing model** | `whole-minute-ceil` | Per-job `ceil(sec / 60)` |
| **Critical path (passing)** | **`p50: 488s`** (`8m 08s`) · `n = 1` (`47831963593`) | Failing run `47832178304` reached `907s`; other failing runs stopped at `165s–174s` |
| **Queue wait** | **`p50: 5s`** · `total: 41s` *(raw union `78s`)* · share **`1.90%`** | Run-start queue `p50: 2s`; queue sum across jobs `233s` |
| **Exec sum / Billed min** | **`6,857s`** → **`152 min`** *(incl. retries: `152 min`)* | `9,120s` billed across all sampled jobs |
| **Rounding waste** | **`2,263s`** (**`33.00%`** of exec / **`24.81%`** of billed) | Lower share than micro-job repos because Rust test jobs run `1–15 min` |
| **Modeled USD *(private-list eq.)*** | `$3.052` total · **`$3.052` / passing run** | Driven by `1` passing run in the window plus macOS/Windows matrix runners; actual public charge **`$0.00`** |
| **Retries / flakes** | **`0`** (`0%`, `0 min` wasted) | All `10` sampled runs completed on attempt `1` |
| **Cache usage** | **`11,054,691,032 B`** / `10 GiB` (**`102.95%`**) | **`quota_warning: true`**; `0` SHA keys, **`10` volatile keys** (**`volatile_key_churn_warning: true`**) |
| **`primary_bottleneck`** | **`cache`** | Triggered by active cache volume exceeding the default `10 GiB` quota alongside volatile key churn |

## Volatile Cache Key Prefixes

`profile-ci.mjs` flagged **`2`** prefixes accumulating **`5`** distinct active keys each (`10` total):

| Prefix | Distinct Active Keys |
| :--- | :---: |
| `v0-rust-test-Windows_NT-arm64-6ac19715-` | `5` |
| `v0-rust-test-Windows_NT-x64-22569867-` | `5` |

## Top Slow Jobs

| Job | `n` | `min` (s) | `p50` (s) | `p95` (s) | `max` (s) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `Test (windows-11-arm)` | `8` | `43` | `160` | `376.9` | `414` |
| `Test (windows-latest)` | `8` | `54` | `130.5` | `450.15` | `482` |
| `Test (macos-latest)` | `8` | `55` | `87` | `745.2` | `902` |
| `Test (ubuntu-latest)` | `8` | `63` | `69` | `319.6` | `321` |
| `Test schema` | `8` | `43` | `45.5` | `158.05` | `164` |
| `Lint` | `8` | `23` | `27` | `139.8` | `144` |
| `Test site build` | `8` | `10` | `12` | `14` | `14` |
| `All tests pass` | `8` | `5` | `5` | `5.65` | `6` |

Slowest recorded step medians: `Test (windows-11-arm)` `Test` (`95.5s`), `Test (windows-latest)` `Test` (`78s`), `Test (macos-latest)` `Test` (`50s`), `Test (windows-11-arm)` `Run Swatinem/rust-cache@v2.9.3` (`36s`), `Test (ubuntu-latest)` `Test` (`36s`).

## Sampled Runs

| Run ID | Workflow | Event | Conclusion | Critical Path | Queue | Exec Sum | Billed Min |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `47832178304` | `CI` | `pull_request` | `failure` | `907s` | `3s` | `2,338s` | `44 min` |
| `47831963593` | `CI` | `pull_request` | `success` | `488s` | `5s` | `1,875s` | `37 min` |
| `47753480615` | `CI` | `pull_request` | `failure` | `174s` | `5s` | `547s` | `13 min` |
| `47753478605` | `CI` | `pull_request` | `failure` | `165s` | `5s` | `547s` | `14 min` |
| `47753479210` | `CI` | `pull_request` | `failure` | `167s` | `6s` | `568s` | `14 min` |
| `47753478027` | `CI` | `pull_request` | `cancelled` | `0s` | `0s` | `0s` | `0 min` |
| `47753336015` | `CI` | `pull_request` | `cancelled` | `72s` | `5s` | `328s` | `10 min` |
| `47753333494` | `CI` | `pull_request` | `cancelled` | `74s` | `6s` | `308s` | `9 min` |
| `47753334331` | `CI` | `pull_request` | `cancelled` | `74s` | `6s` | `346s` | `11 min` |
| `47753334429` | `CI` | `pull_request` | `cancelled` | `0s` | `0s` | `0s` | `0 min` |

## Observations

- **Cache quota overflow (`102.95%` of `10 GiB`):** Active cache bytes (`10.30 GiB`) sit above the default `10 GiB` free tier, risking LRU eviction before GitHub's 7-day retention window — matching the wide gap between warm and cold `Test (macos-latest)` durations (`min 55s`, `p50 87s`, `max 902s`). Note: if the repository has raised its cache limit above `10 GiB`, re-run with `--cache-limit-gb <n>`.
- **Windows `rust-cache` key churn:** `Swatinem/rust-cache@v2.9.3` accounts for `10` volatile keys across `Windows_NT-arm64` and `Windows_NT-x64` (`5` distinct entries per prefix) and takes `p50: 36s` on `windows-11-arm`. Checking `cache-on-failure` or cleaning closed-PR cache entries helps keep active volume below `10 GiB`.
- **PR concurrency cancellation is working:** `5` of `10` PR runs were cancelled early (`0s` or `72s–74s` critical path instead of `488s–907s`), limiting compute spent on superseded pushes.
- **Interpret `USD/success` carefully when pass count is `1`:** With only `1` passing run in this 10-run window, `est_usd_per_successful_run` assigns all `10` runs' modeled private-list cost (`$3.052`) to that single success. Sample `--limit 20` or `--limit 30` before treating per-success cost or `p50`/`p95` passing latency as a stable baseline.
