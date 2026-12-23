# Metrics, Provenance & Reporting

## 1. Provenance Labels (`--provenance <label>`)

|Label|Source|Permitted Claim|
|-|-|-|
|Measured-Local|Local (`W>=2, N>=7`)|Local host deltas only|
|Measured-CI-Live|Live `gh`/`glab` API|Real `p50`/`p95`, retries|
|Replayed-Trace-Fixture|`--trace`/`--input`|Replay math (flag synthetic)|
|Static-Lint|Tier A/B/C & `verify`|Syntax, DAG, taint, diff guards|
|Projected-Model|DAG/Amdahl/LPT/rate|Pre-merge latency/cost estimate|
|Longitudinal-External|DORA 5/SPACE/DevEx|Hypothesized `30-180d` (not 1 PR)|

## 2. Causal Spine, DAG Slack & Economics

- **Wall & critical path:** `max(completed)-min(started)` per attempt; occupancy = interval union. Partial reruns keep highest `run_attempt`/job (`?filter=all`); `wasted_retry_min` = superseded attempts.
- **Spine vs slack:** `ci-craft.mjs plan --required-checks <csv>` (`simulateDagDelta`) separates the **merge-blocking spine** (`slack=0s`) from high-slack traps (`0s` PR gain, `+$` setup) and `<60-95s` **slack-shadow consolidations**.
- **Merge-path (`R/C/F`):** **`R`** (main-red min/wk), **`C`** (cost/merged PR incl. `merge_group` waste), **`F`** (`p90` feedback latency).
- **Billing, APFD & DORA 5:** `--dl-mb-per-sec` is **MB/s** (not Mbps). `whole-minute-ceil` vs GitLab `per-second`; public `/timing` `0` -> `private-list-equivalent`. Block APFD history rankers at flake `>=2%`. `primary_bottleneck`: `none|queue|retry|cache|exec|balanced`. DORA 5 (`30-180d` throughput + instability; 7 archetypes `2025-09`; Quick Check `2026-04`; broad survey paused `2026-09`) never credits 1 PR.

## 3. Diff Gate (`verify`) & Statistical Gate

- **`ci-craft.mjs verify --before <HEAD|snap> --after . [--packet <p>] [--claims <c.json>]` (`<100ms`, exit `2`):** **7 guards** — (1) `scope_lock` (`owns_files[]`), (2) `required_checks` (PR/`merge_group` & `workflow_run` kept or 2-step bridged; no hollow `exit 0` stubs), (3) `deploy_immutability` (prod `on:`/`environment:` unchanged), (4) `dag_integrity` (no `needs:` cycles/dangling IDs; `if: always()` gate covers all PR jobs/shards & checks `needs.*.result`), (5) `zero_new_regressions` (no new taint, widened `permissions:`, or downgrades), (6) `anti_bar_lowering` (no `sleep()` padding, deleted tests, blind timeouts, or unverified SHAs), (7) `claims_provenance` (AST/telemetry check on `.claims.json`; blocks `Measured-CI-Live` spoofing at `O0`/replays/models; `verify-report` compat).
- **Statistical gate (no `mean +/- SD`):** Stratify `event, branch, conclusion, runner_labels` (cache = `heuristic`). `W>=2`, interleaved `N>=7` local / `N>=20-30` CI (`N<5` `INCONCLUSIVE_LOW_N`, `N<10` `low_sample_warning`, `N<20` `p95_unreliable`). Win (`N>=5`): MW-U **`p<0.05`** **AND** **`|Δp50| > max(10%, 2*MAD_before)`** (`iqr_separated`).

## 4. Before/After Audit Template

```markdown
## CI Audit -- `<repo>` (`<YYYY-MM-DD>`)
- **State:** `C<0-3>|T<0-2>|P<0-3>|O<0-3>` | **Flags:** `[...]` | **Verify:** `Tier <A|B|C>` + `verify` (`PASS`)
- **Modes:** `Govern & Harden` + `<primary>` | **Slice:** `<event>,<branch>,<conclusion>,<labels>`

|Metric|Before (`N=`)|After (`N=`)|Delta|Provenance|
|-|-:|-:|-:|-|
|Spine `p50` (`IQR`)|`s` (`s`)|`s` (`s`)|`%`|`Measured-CI-Live\|Projected-Model`|
|Wall `p50` / Spine `p95` (`N>=20`)|`s` / `s`|`s` / `s`|`%`|`Measured-CI-Live`|
|1st-attempt flake|`%`|`%`|`pp`|`Measured-CI-Live`|
|Billed min / USD per run|`m` / `$`|`m` / `$`|`%`|`Projected-Model` (`<rate_basis>`)|
|Findings (crit/high)|`n`|`n`|`n`|`Static-Lint`|

|ID|Target (Spine / Slack)|Expected Wall / Cost Delta|Verification|
|-|-|-|-|
|`INT-01`|`<wf::job>` (`spine` \| `slack=<Ns>`)|`<Δspine s>`, `<Δ$/mo>` (`<Provenance>`)|`verify` (`PASS`)|

- **Stats:** MW-U `p=...` (`<method>`) | IQR sep: `<y/n>` | Floor `max(10%,2*MAD)=...`
- **Cost:** `<billing_model>` @ `$<rate>/min` (`<rate_basis>`, `<labels>`, `<date>`)
- **Skipped:** `<missing / pending N>=20>` | **Rollback:** revert `<sha>`, restore `<check>`.
```
