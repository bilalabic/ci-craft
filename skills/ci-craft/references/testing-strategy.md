# Testing Strategy & Flaky Lifecycle

Load for `Bootstrap`, `Retrofit Tests`, `Stabilize Flakiness`.

## 1. Size & Shape Selection

Schedule by **Size** (isolation): **S** 1-proc RAM (`1-50ms`),
**M** 1-host `tmpfs` (`50ms-2s`), **L** multi-host (`3-30s+`).
Docker in a "unit" test is **M**. Keep tests hermetic.

|Archetype|Shape|Primary|Tip|
|-|-|-|-|
|Lib / CLI|Pyramid|S unit + fuzz|Smoke|
|Web UI / SPA|Trophy|Types + comp. int.|3-10 E2E|
|API / service|Honeycomb|M isolated int.|1-5 canary|
|Legacy (`C2`)|Char. Funnel|Seam tests on edits|Smoke|
|Data / ETL|Contract|Schema + fixtures|Nightly|
|IaC / CI|Static|`actionlint`/`zizmor`|Dry-run|

## 2. Anti-Coverage-Theater & Ephemeral Deps

- **Global line `%` is diagnostic only** (never a merge gate).
- **Advisory diff cov:** `60%` ok, `75%` good, `90%` high.
- **Diff mutation:** changed covered lines only
  (Stryker, `cargo-mutants`, `mutmut`, PIT).
- **Skip:** getters/DTOs, 1:1 mock-mirroring, browser math,
  unread snapshots.
- **Real engines:** never swap SQLite for Postgres; stub only
  3rd-party HTTP (MSW/WireMock) + fake clock/RNG/tmpdir.
- **DB reset (fast->slow):** `ROLLBACK` savepoints (`<1ms`) ->
  per-worker DB/schema -> `CREATE DATABASE ... TEMPLATE` ->
  `TRUNCATE CASCADE` -> avoid re-migrate per class.

## 3. Four Feedback Tiers

|Tier|Trigger|`p50`/`p95`|Policy|
|-|-|-|-|
|0 Local|pre-push|`<10s`/`<30s`|Lint + S (`>60s` -> `--no-verify`)|
|1 PR|`pull_request`|`<5m`/`<10m`|Affected S+M; cancel; fork RO cache|
|2 Merge|`merge_group`|`<15m`/`<20m`|Full suite; never cancel; writes cache|
|3 Nightly|`cron`/tag|`30-90m`|Matrix, soak, `cache-mode: none`|

## 4. Sharding, Intra-Job Timing & TIA

- `<3m`: vertical only. `2-4` uniform: static `--shard`.
- `4-12`: timing **LPT** (`<= 4/3 - 1/(3m)`); never beats
  straggler `max(p_j)`. `8+` noisy/E2E: dynamic queue
  (`Shopify/ci-queue`, `abq`, Knapsack Pro, `bktest`).
- **Intra-job (`O2->O3`):** parse JUnit/CTRF/Playwright JSON:
  `node <dir>/scripts/analyze-tests.mjs --input <file|-> [--parser auto|junit|ctrf|playwright] [--shards N]`
  Pass `tasks_csv` to `calc-breakeven.mjs split --tasks`.
- **TIA escape rules:** pair PR selection w/ full `merge_group`/
  `main`; force full run on lockfiles, workflows, Dockerfiles,
  migrations, schemas, edited/failed tests; **fail open** on
  missing/corrupt timing cache; require `if: always()` gate.

## 5. Flaky Lifecycle & Binomial Power

Luo et al. (FSE 2014): **`~46%` (`74/161`)** = Async Wait.
Naive `5-10x` misses low-rate flakes (`1 - (1 - p)^N`):

|`p`|`N=5`|`N=10`|`N=20`|`80%` `N`|`95%` `N`|
|-:|-:|-:|-:|-:|-:|
|`2%`|`9.6%`|`18.3%`|`33.2%`|`80`|`149`|
|`5%`|`22.6%`|`40.1%`|`64.2%`|`32`|`59`|
|`10%`|`41.0%`|`65.1%`|`87.8%`|`16`|`29`|

1. **Stress:** `cargo nextest run --stress-count N`,
   `pytest --count=20`, `go test -count=20 -shuffle=on -race`,
   Playwright `--repeat-each=20` (`--trace=on-first-retry`).
2. **Fix root cause:** deterministic clocks/events; **never**
   `sleep()`, raised timeouts, deleted tests, weak asserts.
3. **Retries:** native test-level only. **`nick-fields/retry`
   is infra-only** (`npm ci`, `docker pull`).
4. **Quarantine:** owner + ticket + **`14-30d` TTL**.
5. **Gate:** **block history prioritization if flake `>= 2%`**
   (`< 2%` allows; matches `[flaky]` floor).

## 6. Companions

Defer authoring: TDD (`obra/superpowers`, `mattpocock/skills`),
Playwright/Vitest (`playwright-cli`, `antfu/skills`), monorepo
DSLs (`turborepo`, `nx-ai-agents-config`), threat modeling.
