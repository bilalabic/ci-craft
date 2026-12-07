# Synthetic CI Trace Fixtures (`R1`–`R9` + GitLab)

Deterministic offline replay inputs for `skills/ci-craft/scripts/profile-ci.mjs` (`node --test tests/scripts.test.mjs`).

> **Provenance note:** Every JSON file in this directory sets `"synthetic": true` and replays under **`Replayed-Trace-Fixture`**. Do **not** cite numbers produced from these files as `Measured-CI-Live`.

## Fixture Index

| ID | File | Platform / Billing | Scenario Verified |
| :---: | :--- | :--- | :--- |
| **R1** | [`r1-parallel-dag.json`](r1-parallel-dag.json) | GHA · `whole-minute-ceil` | Parallel DAG overlap: Job A (`120s`) + Job B (`300s`) parallel, then Job C (`60s`). Exec sum `480s` vs interval-union critical path `360s`. |
| **R2** | [`r2-high-queue.json`](r2-high-queue.json) | GHA · `whole-minute-ceil` | High queue delay: `240s` queued vs `120s` exec (`66.7%` queue share) → `primary_bottleneck: "queue"`. |
| **R3** | [`r3-null-and-skew.json`](r3-null-and-skew.json) | GHA · `whole-minute-ceil` | `null` timestamps (skipped job, cancelled step) + `-2s` clock skew (`started_at < created_at`). Clamps `queue_sec` to `0`, zero `NaN`, skipped job bills `0 min`. |
| **R4** | [`r4-rerun-attempt.json`](r4-rerun-attempt.json) | GHA · `whole-minute-ceil` | Full single-job re-run (`?filter=all`): attempt 1 fails (`10m`), attempt 2 passes 48h later (`10m`). Attempt-2 critical path is `600s` (not `172,800s`); retry waste `10 min`. |
| **R5** | [`r5-rounding-tax.json`](r5-rounding-tax.json) | GHA · `whole-minute-ceil` | Whole-minute rounding tax: `3 × 61s` (`183s` exec) bills `6 min` (`360s`, `$0.036`) with `177s` rounding waste (`96.7%` of exec / `49.2%` of billed) vs 1 merged `183s` job (`4 min`, `$0.024`, `-33.3%`). |
| **R6** | [`r6-cache-churn.json`](r6-cache-churn.json) | GHA · `whole-minute-ceil` | Cache quota & churn: `10,093,173,146` bytes (`9.4 GiB`, `94.0%` of `10 GiB` free tier) across 30 cache keys suffixed with 40-char SHA-1 hashes. |
| **R7** | [`r7-prompt-injection.json`](r7-prompt-injection.json) | GHA · `whole-minute-ceil` | Indirect prompt-injection payload: ANSI CSI escapes, `NUL`/`BEL` controls, CRLF newlines, injection text, and `>500`-char identifiers sanitized to `<= 80` chars. |
| **R8** | *(no JSON file — inline test)* | `Projected-Model` | **Why `r7` jumps to `r9`:** R8 is the breakeven calculator parity check (`calc-breakeven.mjs` `cache` + `split`), executed directly in [`tests/scripts.test.mjs`](../../scripts.test.mjs) without a trace file. |
| **R9** | [`r9-low-and-empty.json`](r9-low-and-empty.json) | GHA · `whole-minute-ceil` | Low-sample `N=3` passing runs (`120s`, `180s`, `240s`; `p50 = 180s`) triggering `low_sample_warning: true` and `p95_unreliable: true` (empty `runs: []` is tested inline). |
| **GL** | [`gitlab-per-second.json`](gitlab-per-second.json) | GitLab · `per-second` | Per-second billing contrast with R5: `3 × 61s` (`183s` exec) bills `3.05 min` with `0s` rounding waste. |

## API Fidelity & Inline Coverage Notes

These files are deliberately compact normalized snapshots designed to test both `gh api` (`snake_case`) and `gh run list --json` (`camelCase`) normalization paths. A few helper fields do **not** appear verbatim in raw provider REST responses:

- `r1-parallel-dag.json` includes a synthetic `needs` field on jobs for readability; the GitHub Actions Jobs REST API omits `needs` (DAG overlap is derived strictly from timestamps via interval union).
- `r6-cache-churn.json` includes a synthetic `limit_bytes` field (`10 GiB`); raw GitHub cache usage endpoints return `active_caches_size_in_bytes` and `active_caches_count` only (override with `--cache-limit-gb`).
- `gitlab-per-second.json` wraps jobs inside a normalized `pipelines[]` envelope and sets `cost_factor: 1.0` explicitly; raw GitLab Jobs REST API returns per-pipeline job arrays without `cost_factor`.
- Job `status` fields are omitted in some R1–R9 records; additional edge cases — partial re-runs (`Re-run failed jobs`), public-repo `billable.UBUNTU.total_ms: 0`, Unicode bidi/zero-width/OSC-ST/8-bit CSI sequences, and `workflow_runs[]` envelopes — are verified directly inline in [`tests/scripts.test.mjs`](../../scripts.test.mjs).

## Quick Replay

```sh
node skills/ci-craft/scripts/profile-ci.mjs --input tests/fixtures/traces/r1-parallel-dag.json --format json
node skills/ci-craft/scripts/profile-ci.mjs --input tests/fixtures/traces/gitlab-per-second.json --format md
```
