# Metrics, Provenance & Reporting

## 1. Provenance Labels (`--provenance <label>`)

|Label|Source|Permitted Claim|
|-|-|-|
|Measured-Local|Local (`W>=2, N>=7`)|Local only|
|Measured-CI-Live|Live `gh`/`glab`|Real `p50`/`p95`, retries|
|Replayed-Trace-Fixture|`--input` default|Script math (flag synth.)|
|Static-Lint|Tier A/B/C|Syntax & security|
|Projected-Model|Amdahl/LPT/rate|Pre-merge estimate|
|Longitudinal-External|DORA 5/SPACE/DevEx|Hypothesized `30-180d`|

## 2. Metrics, Spine & Economics

- **Wall / Critical path:** `max(completed)-min(started)` per attempt; critical path = interval union (busy-wall approx.). Partial reruns keep highest `run_attempt`/job; `wasted_retry_min` = superseded attempts.
- **Required-checks spine:** `profile-ci.mjs --required-checks <csv>` separates the **merge-blocking spine** (latency) from **wall-clock-neutral bill cuts**.
- **Merge-path (`R/C/F`):** **`R`** (main-red min/wk), **`C`** (cost/merged PR incl. discarded `merge_group` speculation), **`F`** (p90 feedback latency).
- **Claim check:** Verify report numbers & provenance against JSON via `.claims.json` + `calc-breakeven.mjs verify-report`.
- **Billing/APFD:** `--dl-mb-per-sec` is **MB/s** (not Mbps). `whole-minute-ceil` vs GitLab `per-second`. Public `/timing` `0` -> `private-list-equivalent`. Block APFD history rankers if flake `>=2%`. `primary_bottleneck`: `none|queue|retry|cache|exec|balanced`.
- **DORA 5 (`30-180d`, never 1 PR):** Throughput (deploy freq., lead time, recovery) + Instability (change fail, rework); 7 archetypes (`2025-09`); Quick Check (`2026-04`); broad survey paused (`2026-09`).

## 3. Statistical Gate (No `mean +/- SD`)

1. Stratify by `event`, `branch`, `conclusion`, `runner_labels` (cache hit = `heuristic`).
2. Warmup `W>=2`, interleaved `N>=7` local / `N>=20-30` CI. Flags: `N<10` `low_sample_warning`; `N<5` `INCONCLUSIVE_LOW_N`; `N<20` `p95_unreliable: true`.
3. **Win (`N>=5`, both):** MW-U **`p<0.05`** (`exact-dp`/`exact-dp-tied`/`normal-tie-corrected`) **AND** **`|delta_p50| > max(10%, 2*MAD_before)`**. Report `iqr_separated`.

## 4. Before/After Audit Template

```markdown
## CI Audit -- `<repo>` (`<YYYY-MM-DD>`)
- **State:** `C<0-3>|T<0-2>|P<0-3>|O<0-3>` | **Flags:** `[...]` | **Verify:** `Tier <A|B|C>` (`<tools>`)
- **Modes:** `Govern & Harden` + `<primary>` | **Slice:** `<event>,<branch>,<conclusion>,<labels>`

|Metric|Before (`N=`)|After (`N=`)|Delta|Provenance|
|-|-:|-:|-:|-|
|Wall `p50`|`s`|`s`|`%`|`Measured-CI-Live`|
|Spine/crit `p50` (`IQR`)|`s` (`s`)|`s` (`s`)|`%`|`Measured-CI-Live`|
|Crit `p95` (R-7, `N>=20`)|`s`|`s`|`%`|`Measured-CI-Live`|
|1st-attempt flake|`%`|`%`|`pp`|`Measured-CI-Live`|
|Billed min / run|`m`|`m`|`%`|`Measured-CI-Live\|Projected-Model`|
|Est. USD / run|`$`|`$`|`%`|`Projected-Model` (`<rate_basis>`)|
|Findings (crit/high)|`n`|`n`|`n`|`Static-Lint`|

- **Stats:** MW-U `p=...` (`<method>`) | IQR sep: `<y/n>` | Floor `max(10%,2*MAD)=...`
- **Cost:** `<billing_model>` @ `$<rate>/min` (`<rate_basis>`, `<labels>`, `<date>`)
- **Changes:** 1. `<change>` -- `R<1|2|3>` -- `<delta p50, USD/mo, flake>`
- **Skipped:** `<missing tools / pending N>=20>` | **Rollback:** revert `<sha>`, restore `<check>`.
```
