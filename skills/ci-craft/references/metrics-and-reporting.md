# Metrics, Provenance & Audit Reporting

Hierarchy, provenance labels, statistics, and audit template.
Load when writing baseline or post-change reports.

## 1. Four-Tier Metrics Hierarchy

| Tier | Metric | Definition / Formula | Guardrail |
|---|---|---|---|
| T1 | Wall `p50`/`p95` | `max(completed) - min(started)` | Full Tier 2 gate |
| T1 | Critical path | Per-attempt interval union | Off-path = 0s |
| T1 | Queue wait | `max(0, started - created)` | Cap vs slow code |
| T1 | Setup ratio | `(checkout+setup+cache+install)/job` | Shard `K`x cost |
| T1 | Cache delta | `T_res+T_warm+T_save` vs `T_cold` | 10 GB quota |
| T1 | Rounding tax | Per `billing_model` (below) | Micro-job split |
| T1 | Cost / *success* | `sum(billed_min*rate)/n_success` | Incl. retries |
| T2 | TTFF | `min(fail_end) - run.created` | Lint first |
| T2 | PR latency | Push -> last required check | Cancel restarts |
| T2 | Skipped ratio | `skipped_jobs / total_jobs` | Recall guard |
| T2 | Selection P/R | Precision/recall vs full suite | Config bypass |
| T2 | APFD | `1 - sum(TF_i)/(n*m) + 1/(2*n)` | **Flaky bias!** |
| T3 | 1st-try flake | Fail->pass same SHA (`filter=all`) | Final green hides |
| T3 | Retry tax | `count(attempt>1)/total` + min | Masks races |
| T3 | Escape rate | Post-merge fails / merged PRs | Anti-skip guard |
| T3 | Quarantine age | Count + `median(today - date)` | `14-30d` TTL |
| T4 | DORA 5 | Throughput (3) + Instability (2) | **30-180d ext.** |

- **`billing_model`:** GHA `whole-minute-ceil` (`ceil(d/60)*60 - d`),
  GitLab `per-second` (no rounding), or `flat-concurrency`.
- **APFD flaky bias:** history rankers promote flaky tests to #1;
  gate prioritization on flake rate `<= 2%`.

### Tier 4 Delivery Lenses (Longitudinal `30-180d`)
- **DORA 5-metric, 2-factor model** (`dora.dev`, 2024-2026):
  - *Throughput:* `Deployment frequency`, `Change lead time`,
    `Failed deployment recovery time`.
  - *Instability:* `Change fail rate`, `Deployment rework rate`
    (added Oct 2024).
  - Sept 2025 retired 4-tier labels (*Elite/High/Medium/Low*) for
    **7 team archetypes**; Apr 2026 Quick Check added rework rate;
    Sept 2026 paused annual broad survey (5 metrics remain active).
- **SPACE** (Forsgren et al., 2021): 5 dims; pick `>=3`, survey+telemetry.
- **DevEx** (Noda et al., 2023): feedback loops, cognitive load, flow.
- **Rule:** never credit one CI PR with DORA/SPACE/DevEx gains.

## 2. Mandatory Six Provenance Labels

Tag every reported number with **one** label:

| Label | Source | Permitted Claim |
|---|---|---|
| `Measured-Local` | Local timing (`hrtime.bigint`) | Local only; not cloud CI |
| `Measured-CI-Live` | CI API (`gh`/`glab`) live runs | Real `p50`/`p95`, retries, USD |
| `Replayed-Trace-Fixture` | JSON trace (`--input`) | Script math (**note synthetic**) |
| `Static-Lint` | `actionlint`/`zizmor`/scanner | Syntax & security findings |
| `Projected-Model` | Amdahl/LPT/cache/rate math | Pre-merge estimate |
| `Longitudinal-External` | DORA 5, SPACE, DevEx, prod | Hypothesized `30-180d` link |

## 3. Statistical Comparison Protocol

Times are right-skewed (Georges OOPSLA 2007; Maricq OSDI 2018).
Never report bare `mean +/- SD`.

1. **Stratify:** `event`, `branch`, `conclusion`, `runner_labels`
   (exclude fast fails from passing `p50`; null-guard skipped times).
   Live cache hit/miss from REST metadata is **`heuristic`**.
2. **Warmup:** discard **`W >= 1-2`** unrecorded runs locally.
3. **Samples:**
   - Local interleaved **A/B** (`A,B,A,B`): **`N >= 7`** (`5` low-power).
   - Live CI: **`N >= 20-30`** (`30-50` ideal).
   - **`N < 10`:** emit `low_sample_warning` (`N < 5`: `INCONCLUSIVE_LOW_N`).
   - **`N < 20`:** R-7 `p95` approaches `max`; flag `p95_unreliable: true` (pair w/ `max`).
4. **Report:** `p50`, `IQR` (`p75-p25`), `MAD`, `p95` (R-7), `N`.
5. **Pass gate (BOTH required, `N >= 5`):**
   - **Exact Mann-Whitney U:** **`p < 0.05`** (two-sided).
   - **Noise floor:** **`|delta_p50| > max(10%, 2 * MAD_before)`**.
   - Report `iqr_separated` as a corroborating diagnostic (not a hard blocker or
     override; `N < 10` w/ separated IQR + noise pass but `p >= 0.05` -> `INCONCLUSIVE_LOW_N`).

## 4. Before/After Audit Report Template

```markdown
## CI Audit -- `<repo>` (`<YYYY-MM-DD>`)

- **State:** `C<0-3> | T<0-2> | P<0-3> | O<0-3>` | **Flags:** `[...]`
- **Modes:** `Govern & Harden` + `<primary>` + `<secondary|none>`
- **Verify:** `Tier <A|B|C>` (`<tools>` -- `<VERIFIED|PARTIAL>`)
- **Slice:** `<event>`, `<branch>`, `<conclusion>`, `<runner_labels>`

| Metric | Before (`N=`) | After (`N=`) | Delta | Provenance |
|---|---:|---:|---:|---|
| Critical-path `p50` (`IQR`) | `s` (`s`) | `s` (`s`) | `%` | `Measured-CI-Live` |
| Critical-path `p95` (`N>=20`) | `s` | `s` | `%` | `Measured-CI-Live` |
| 1st-attempt flake / retry | `%` | `%` | `pp` | `Measured-CI-Live` |
| Billed min / success run | `m` | `m` | `%` | `Projected-Model` |
| Est. USD / success run | `$` | `$` | `%` | `Projected-Model` |
| Static findings (crit/high) | `n` | `n` | `n` | `Static-Lint` |

- **Stats:** MW-U `p=...` | IQR sep: `<y/n>` | Floor `max(10%,2*MAD)=...`
- **Cost:** `billing_model: <whole-minute-ceil|per-second|flat-concurrency>`
  @ `$<rate>/min` (`<runner_labels>`, `<date>`)

### Changes & Trade-Offs
1. `<change>` -- Rev `Tier <1|2|3>` -- `<delta p50, USD/mo, flake>`

### Skipped / Unverified
- `<e.g., Tier A tools missing; post-merge N>=20 pending>`

### Rollback Plan
- Revert `<sha>` / `<file>`; restore required check `<name>`.
```
