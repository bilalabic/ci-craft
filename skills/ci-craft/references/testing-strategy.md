# Testing Strategy & Flaky Lifecycle

## 1. Test Shape, Coverage & Diff Mutation

- **Shape** (schedule by isolation size): libraries -> Pyramid; SPAs -> Trophy; APIs -> Honeycomb; legacy `C2` -> Characterization Funnel on edited seams; IaC -> static + dry-run.
- **Coverage = diagnostic only** (never a global line `%` merge gate). Advisory diff cov: `60/75/90%`.
- **Diff-scoped mutation** (catches weak AI assertions): **StrykerJS** `--incremental --mutate "$CHANGED"` (*NOT `--since` — that's Stryker.NET!*); **`cargo-mutants --in-diff pr.diff`**; **PITest** incremental; **`mutmut`**.
- **Shuffle (order-dependence):** `go test -shuffle=on`, `pytest-randomly`, `vitest --sequence.shuffle`, `rspec --order rand`.

## 2. Ephemeral Databases & Pipeline Tiers

Real engines only (never swap SQLite for PG); stub 3rd-party HTTP (MSW/WireMock) + clock/RNG.
**Fast->slow:** savepoint rollback (`<1ms`) -> **PGlite** WASM PG (`~3 MB`, **single-conn only**) -> `tmpfs`+`UNLOGGED` -> `CREATE DATABASE ... TEMPLATE` -> CoW DB branching.

- **T0 pre-push:** `<10s`/`<30s` (lint+fast unit; `>60s` -> `--no-verify`). **T1 PR:** `<5m`/`<10m` (affected, cancel, fork RO cache). **T2 `merge_group`:** `<15m`/`<20m` (full, no cancel, writes cache). **T3 Nightly:** `30-90m` (soak, live evals, `cache-mode: none`).

## 3. Sharding, Timing Reports & Selective Execution

- `<3m`: vertical. `2-4` uniform: static `--shard`. `4-12`: LPT (`<=4/3-1/(3m)`). `8+` noisy/E2E: dynamic queue (`Shopify/ci-queue`, `abq`, Knapsack Pro, `bktest`).
- **Intra-job (`O3`):** `ci-craft.mjs plan --tests <glob>` (`analyze-tests.mjs --input <p|-> [--parser auto|junit|ctrf|playwright|go-json|vitest-json|trx] [--shards N]` -> `calc-breakeven.mjs split --tasks`).
- **TIA escape:** full run on `merge_group`/`main`, lockfiles, workflows, Dockerfiles, migrations, schemas, edited/failed tests; **fail open** on bad cache; `if: always()` gate.

## 4. Flake Lifecycle, Wald SPRT & AI `pass^k`

Luo et al. (`2014`): `~46%` (`74/161`) = Async Wait. `1-(1-p)^N`:

|`p`|`N=5`|`N=10`|`80%` `N`|`95%` `N`|`E[N]` `--fail-fast`|
|-:|-:|-:|-:|-:|-:|
|2%|9.6%|18.3%|80|149|47.5|
|5%|22.6%|40.1%|32|59|19.0|
|10%|41.0%|65.1%|16|29|9.5|

- **SPRT vs `N=149`:** Pair 0-fail `N=149` with **`--fail-fast`** (`E[N|p0]=47.5` vs `149`). `N=149, c=0` has **`25.8%`** false-alarm rate at `p1=0.2%` (**`52.6%`** at `p1=0.5%`) — use **`ci-craft.mjs calc flake`** (`calc-breakeven.mjs flake`, exact Markov DP Wald SPRT) when `p1>0` (`34-61%` savings vs equal-power fixed `N=313`).
- **Steps:** (1) Stress (`nextest --stress-count N`, `pytest --count=20`, `go test -count=20 -shuffle=on -race`, PW `--repeat-each=20`). (2) Fix root cause (no `sleep()`/raised timeouts/dropped tests). (3) Native test retries only (`nick-fields/retry` = infra-only). (4) Quarantine: owner + ticket + `14-30d` TTL. (5) Block history rankers if flake `>=2%`.
- **AI-app CI:** `pass@k` vs `pass^k` (`75%` -> **`pass^8 = 10.0%`**); lock PRs w/ VCR/MSW cassettes, run live `pass^k` nightly.

*Companions:* `obra/superpowers`, `mattpocock/skills`, `playwright-cli`, `antfu/skills`, `turborepo`, `nx-ai-agents-config`.
