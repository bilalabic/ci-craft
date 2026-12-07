# Live Profile: `rhysd/actionlint` (MIT)

[← All Examples](./README.md) · [Benchmarks](../benchmarks.md) · [README](../../README.md)

Read-only **`Measured-CI-Live`** snapshot of [`rhysd/actionlint`](https://github.com/rhysd/actionlint) (Go / TypeScript / WebAssembly static checker for GitHub Actions workflows, MIT license) captured on **`2026-12-07`**.

## Command

```bash
node skills/ci-craft/scripts/profile-ci.mjs \
  --repo rhysd/actionlint \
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
| **Runs sampled (`N`)** | **`10`** (`5` passing, `3` failing, `2` `action_required`) | `low_sample_warning: false` overall; passing `critical_path_sec` has `n = 5` (`p95_unreliable: true`) |
| **Event buckets** | `pull_request`: `6` (`3` pass, `1` fail, `2` `action_required`) · `schedule`: `4` (`2` pass, `2` fail) | Includes `CI`, `CodeQL`, and `Generate` workflows |
| **Billing model** | `whole-minute-ceil` | Per-job `ceil(sec / 60)` |
| **Critical path (passing)** | **`p50: 110s`** · `p95: 187.2s` · `IQR: 30s` · range `94s–199s` | Passing runs span `CodeQL` (`94s–140s`) and `CI` (`199s`) |
| **Queue wait** | **`p50: 2s`** · `total: 14s` *(raw union `23s`)* · share **`1.83%`** | Run-start queue `p50: 2s`; queue sum across jobs `74s` |
| **Exec sum / Billed min** | **`1,980s`** → **`52 min`** *(incl. retries: `52 min`)* | `3,120s` billed across all sampled jobs |
| **Rounding waste** | **`1,140s`** (**`57.58%`** of exec / **`36.54%`** of billed) | Driven by multi-OS matrix jobs crossing minute boundaries |
| **Modeled USD *(private-list eq.)*** | `$0.905` total · **`$0.181` / passing run** | Actual public-repo charge: **`$0.00`** |
| **Retries / flakes** | **`0`** (`0%`, `0 min` wasted) | All `10` sampled runs completed on attempt `1` |
| **Cache usage** | **`522,111,212 B`** / `10 GiB` (**`4.86%`**) | `quota_warning: false`; **`1`** SHA-like cache key detected (`sha_key_churn_warning: false`) |
| **`primary_bottleneck`** | **`exec`** | Execution dominates critical path (`queue` is `1.83%`, `retries` `0%`, `cache` `4.86%`) |

## Top Slow Jobs

| Job | `n` | `min` (s) | `p50` (s) | `p95` (s) | `max` (s) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `Analyze TypeScript` | `4` | `94` | `109.5` | `134.65` | `139` |
| `Unit tests (macos-26-intel, 1.26)` | `2` | `23` | `109` | `186.4` | `195` |
| `Analyze Go` | `4` | `75` | `88` | `97.1` | `98` |
| `Wasm` | `2` | `59` | `71` | `81.8` | `83` |
| `Unit tests (windows-11-arm, 1.26)` | `2` | `10` | `66` | `116.4` | `122` |
| `Lint` | `2` | `58` | `60` | `61.8` | `62` |

## Sampled Runs

| Run ID | Workflow | Event | Conclusion | Critical Path | Queue | Exec Sum | Billed Min |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `47461234679` | `Generate` | `schedule` | `failure` | `15s` | `2s` | `15s` | `1 min` |
| `47431636135` | `CodeQL` | `schedule` | `success` | `140s` | `1s` | `214s` | `5 min` |
| `46597476424` | `CI` | `pull_request` | `success` | `199s` | `2s` | `796s` | `18 min` |
| `46597476393` | `CodeQL` | `pull_request` | `success` | `110s` | `2s` | `201s` | `4 min` |
| `46594507567` | `CodeQL` | `pull_request` | `success` | `110s` | `2s` | `208s` | `4 min` |
| `46594507937` | `CI` | `pull_request` | `failure` | `59s` | `2s` | `345s` | `15 min` |
| `46092980560` | `Generate` | `schedule` | `failure` | `23s` | `2s` | `23s` | `1 min` |
| `46072304915` | `CodeQL` | `schedule` | `success` | `94s` | `1s` | `178s` | `4 min` |
| `45143971956` | `CodeQL` | `pull_request` | `action_required` | `0s` | `0s` | `0s` | `0 min` |
| `45143971960` | `CI` | `pull_request` | `action_required` | `0s` | `0s` | `0s` | `0 min` |

## Observations

- **Whole-minute rounding is sizable on the cross-OS matrix:** Across all `10` runs, `1,140s` of the `3,120s` billed (`36.54%`) is rounding overhead. In the passing `CI` run (`46597476424`), `796s` (`13.27 min`) of job time bills as `18 min`, while the failing `CI` run (`46594507937`) billed `15 min` for `345s` (`5.75 min`) of execution because short failed matrix jobs still round up to `1 min` each.
- **`Lint` sits right on the 60-second edge:** `Lint` ran `58s` and `62s` (`p50: 60s`), flipping between `1 min` and `2 min` billed on a 2-second swing.
- **Scoping `--workflow` matters when profiling PR latency:** Unfiltered `--limit 10` mixes `CodeQL`, `Generate`, and `CI` runs (and includes `2` `action_required` fork PRs with `0s` compute). For dedicated PR optimization, pass `--workflow ci.yaml` with a larger `--limit` (`>= 20`) to collect enough approved completed `CI` runs without mixing workflows.
- **Queue wait and cache quota are healthy:** Queue share is `1.83%` (`p50: 2s`) and cache utilization is `4.86%` of the 10 GiB default cap, with `1` SHA-like cache key worth keeping below churn thresholds.
