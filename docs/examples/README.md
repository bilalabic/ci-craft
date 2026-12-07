# Public OSS Profile Examples

[← Back to README](../../README.md) · [Benchmarks](../benchmarks.md) · [Architecture & CLI](../architecture.md)

These single-page reports are read-only **`Measured-CI-Live`** snapshots captured on **`2026-12-07`** by running `skills/ci-craft/scripts/profile-ci.mjs` against two public, **MIT-licensed** GitHub repositories using an authenticated `gh` CLI session (`GET` requests only, `--limit 10 --max-requests 25`).

> **Public-repo billing note:** GitHub Actions minutes on standard hosted runners are **`$0.00`** for public repositories (`/timing` reports `total_ms: 0`). Modeled USD values below carry `rate_basis: "private-list-equivalent"` — they estimate what the same workflow history would cost on private-repo list rates (`assets/baseline.json`).

| Repository | License | Stack | Scope | Runs *(Passing)* | Critical Path `p50` | Billed Min | Rounding Waste | Cache Usage | Primary Bottleneck |
| :--- | :---: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| [`rhysd/actionlint`](./rhysd-actionlint.md) | MIT | Go / TS / Wasm | All recent workflows | `10` *(`5`)* | `110s` | `52 min` | `36.54%` billed / `57.58%` exec | `4.86%` *(1 SHA key)* | `exec` |
| [`zizmorcore/zizmor`](./zizmorcore-zizmor.md) | MIT | Rust | `ci.yml` | `10` *(`1`)* | `488s` | `152 min` | `24.81%` billed / `33.00%` exec | `102.95%` *(quota warning)* | `cache` |

Re-run either command locally (with `gh auth login`) to inspect current runs — live numbers change as new commits land.
