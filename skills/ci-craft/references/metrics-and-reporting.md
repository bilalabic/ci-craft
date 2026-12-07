# Metrics, Provenance & Reporting

*Canonical provenance labels, stats gate, and report template.*

## 1. Six Provenance Labels

Tag every number. Override via `--provenance <label>` on
`calc-breakeven.mjs bench`, `analyze-tests.mjs`, and `profile-ci.mjs --input -`:

|Label|Source|Permitted Claim|
|-|-|-|
|`Measured-Local`|Local (`W>=2, N>=7`)|Local only; not cloud CI|
|`Measured-CI-Live`|Live `gh`/`glab` runs|Real `p50`/`p95`, retries|
|`Replayed-Trace-Fixture`|`--input` JSON default|Script math (**flag synth.**)|
|`Static-Lint`|Tier A/B/C scanner|Syntax & security findings|
|`Projected-Model`|Amdahl/LPT/rate math|Pre-merge estimate|
|`Longitudinal-External`|DORA 5, SPACE, DevEx|Hypothesized `30-180d` link|

## 2. Metrics, Bottlenecks & DORA 5

- **Wall:** `max(completed) - min(started)` **per attempt**.
- **Critical path:** per-attempt interval union (**busy-wall approx.**). Partial re-runs use highest `run_attempt`/job; `wasted_retry_min` = superseded attempts only.
- **Cost / rounding:** `--dl-mb-per-sec` is **MB/s** (not Mbps). `whole-minute-ceil` (`waste_pct_of_billed` vs `exec`) vs GitLab `per-second`. Public repos (`/timing` `total_ms: 0`) -> `rate_basis: "private-list-equivalent"`.
- **APFD:** **block history rankers if flake `>= 2%`** (`[flaky]` floor).
- **`primary_bottleneck`:** `none | queue | retry | cache | exec | balanced`.
- **DORA 5 + 7 archetypes (`30-180d`; never credit 1 PR):** *Throughput* (deploy freq., lead time, recovery) + *Instability* (change fail, deployment rework [Oct 2024]). Sept 2025: **7 team archetypes**; Apr 2026 Quick Check added rework; Sept 2026 paused broad survey. SPACE / DevEx.

## 3. Statistical Gate (No `mean +/- SD`)

1. **Stratify:** `event`, `branch`, `conclusion`, `runner_labels` (cache hit = `heuristic`).
2. **Samples:** warmup **`W >= 2`**, interleaved local **`N >= 7`**; CI **`N >= 20-30`**.
3. **Flags:** `N<10` `low_sample_warning`; `N<5` `INCONCLUSIVE_LOW_N`; `N<20` **`p95_unreliable: true`** (R-7 approaches `max`).
4. **Win (`N >= 5`, both):** MW-U **`p < 0.05`** (`exact-dp` untied `n<=20`, `exact-dp-tied` small tied, `normal-tie-corrected` fallback) **AND** **`|delta_p50| > max(10%, 2*MAD_before)`**. Report `iqr_separated` diagnostically.

## 4. Before/After Audit Template

```markdown
## CI Audit -- `<repo>` (`<YYYY-MM-DD>`)

- **State:** `C<0-3> | T<0-2> | P<0-3> | O<0-3>` | **Flags:** `[...]`
- **Modes:** `Govern & Harden` + `<primary>` + `<secondary|none>`
- **Verify:** `Tier <A|B|C>` (`<tools>` -- `<VERIFIED|PARTIAL>`)
- **Slice:** `<event>`, `<branch>`, `<conclusion>`, `<runner_labels>`

|Metric|Before (`N=`)|After (`N=`)|Delta|Provenance|
|-|---:|---:|---:|-|
|Wall `p50` (per attempt)|`s`|`s`|`%`|`Measured-CI-Live`|
|Critical-path `p50` (`IQR`, busy-wall)|`s` (`s`)|`s` (`s`)|`%`|`Measured-CI-Live`|
|Critical-path `p95` (R-7, `N>=20`)|`s`|`s`|`%`|`Measured-CI-Live`|
|1st-attempt flake / retry|`%`|`%`|`pp`|`Measured-CI-Live`|
|Billed min / success run|`m`|`m`|`%`|`Measured-CI-Live \| Projected-Model`|
|Est. USD / success run|`$`|`$`|`%`|`Projected-Model` (`<rate_basis>`)|
|Static findings (crit/high)|`n`|`n`|`n`|`Static-Lint`|

- **Stats:** MW-U `p=...` (`<mw_method>`) | IQR sep: `<y/n>` | Floor `max(10%,2*MAD)=...`
- **Cost:** `<billing_model>` @ `$<rate>/min` (`<rate_basis>`, `<runner_labels>`, `<date>`)

### Changes & Trade-Offs
1. `<change>` -- `R<1|2|3>` -- `<delta p50, USD/mo, flake>`

### Skipped / Unverified
- `<e.g., Tier A tools missing; post-merge N>=20 pending>`

### Rollback Plan
- Revert `<sha>` / `<file>`; restore required check `<name>`.
```
