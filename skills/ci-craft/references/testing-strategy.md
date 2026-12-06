# Testing Strategy & Flaky-Test Lifecycle

Rules for sizing, shaping, tiering, sharding, and stabilizing tests.
Load for `Bootstrap`, `Retrofit Tests`, or `Stabilize Flakiness`.

## 1. Test Size vs. Test Scope

CI schedules by **Size** (isolation), not **Scope** (*SWE at Google*, Ch. 11, 2020):

| Size | Boundary | Allowed Resources | Time |
|---|---|---|---|
| Small | 1 process | RAM; no net, DB, sleep | 1-50ms |
| Medium | 1 machine | `localhost`, `tmpfs` DB, stubs | 50ms-2s |
| Large | Multi-host | Deployed stack, live E2E | 3-30s+ |

- **Scope:** Unit, Integration, Contract, E2E (~80/15/5 guide).
- A "unit" test launching Docker is still **Medium**.
- **Hermeticity:** own setup/teardown; zero shared ambient state.

## 2. Architecture -> Test Shape

Match dominant layer to defect risk, not dogma (Fowler, 2021):

| Archetype | Shape | Primary Layer | Tip |
|---|---|---|---|
| Lib / parser / CLI | Pyramid | Small unit + property/fuzz | Install smoke |
| Rich web UI / SPA | Trophy | Types/lint + component int. | 3-10 E2E |
| Microservice / API | Honeycomb | Medium isolated service int. | 1-5 canaries |
| Legacy (`C2`) | Char. Funnel | Black-box seams on edits | Smoke list |
| Data / ETL | Contract | Schema + synthetic fixtures | Nightly QA |
| IaC / workflows | Static Funnel | `actionlint`, `zizmor` | Dry-run |

- **Pyramid** (Cohn/Vocke): wide fast base; thin UI top.
- **Trophy** (Dodds): static base + user-facing integration bulk.
- **Honeycomb** (Spotify): isolate each service; avoid live swamps.
- **Characterization** (Feathers): lock behavior *before* refactoring.

## 3. Anti-Coverage-Theater

**Goodhart's Law:** coverage stops measuring quality once targeted.

- **Global line `%` is diagnostic-only.** Inozemtseva & Holmes
  (ICSE 2014): size-controlled correlation w/ fault detection is weak
  to moderate. Find zero-coverage risks; never mandate global `%`.
- **Advisory diff coverage.** Ivankovic et al. (Google, ESEC/FSE 2019):
  review patch coverage (`60%` ok, `75%` good, `90%` high; ~80-85% med).
- **Diff-scoped mutation sampling.** Petrovic & Ivankovic (ICSE SEIP
  2018): mutate covered changed lines only, skip arid boilerplate
  (Stryker, `cargo-mutants`, `mutmut`, PIT). High-risk PRs or nightly.

### When NOT to Add Tests
- Trivial getters/setters, DTOs, or compiler-enforced types.
- 1:1 mock-mirroring (`toHaveBeenCalled()` masking SQL bugs).
- Combinatorial math via HTTP/browser instead of 2ms Small tests.
- Giant brittle snapshots no reviewer reads.
- Internal contracts inside one shared compiler graph.

## 4. Real Ephemeral Dependencies

| Dependency | Prefer | Reject |
|---|---|---|
| Pure in-memory | Real collaborator | Mocking local helpers |
| Clock / RNG / fs | Injected fake + tmpdir | `sleep()`, fixed `/tmp` |
| DB / cache | Real engine in `tmpfs` | SQLite for Postgres |
| 3rd-party HTTP | Wire stub (MSW/WireMock) | Live internet in PRs |
| Browser UI | Headless browser mode | Giant JSDOM polyfills |

Never swap SQLite for Postgres (hides JSONB, locks, constraints, TX).

**DB reset order (fast -> slow):**
1. `BEGIN`/`ROLLBACK` + savepoints (`<1ms`)
2. Per-worker DB/schema (`PYTEST_XDIST_WORKER`, `TEST_ENV_NUMBER`)
3. `CREATE DATABASE ... TEMPLATE` (`10-50ms`)
4. `TRUNCATE ... CASCADE` (`ACCESS EXCLUSIVE` lock)
5. Re-migrating or new container per class (**avoid**).

## 5. Four Feedback Tiers

| Tier | Trigger | `p50` / `p95` | Checks & Policy |
|---|---|---|---|
| 0: Local | Save / commit | `<10s` / `<30s` | Format, lint, touched Small |
| 1: PR | `pull_request` | `<5m` / `<10m` | Affected S+M; cancel PRs |
| 2: Merge | `merge_group`/`main` | `<10-15m` / `<20m` | Full S+M+E2E; never cancel |
| 3: Nightly | `cron` / tag | `30-90m` | Matrix, soak, cold build |

- Hooks `>60s` train `--no-verify`; keep Tier 0 fast or optional.
- Tier 1 forks: read-only cache. Tier 2: writes warm cache & timings.
- Tier 3 includes **cold-cache build** (`cache-mode: none`).
- **Bootstrap (`C0/C1`, `P0`):** start with Tier 1 only (`<2-3m`).

## 6. Sharding Spectrum & TIA

- **`<3m`:** vertical parallelism only (avoid setup + rounding tax).
- **`2-4` uniform:** static `--shard` / `--partition` (count/hash).
- **`4-12` zero-infra:** timing **LPT** (sort desc, assign lightest).
  Graham (1969): `C_max^LPT / C_max* <= 4/3 - 1/(3m)`.
  Straggler wall: never beats `max(p_j)` -- split per test first.
- **`8+` noisy / E2E:** dynamic queue (`ci-queue`, `abq`, Knapsack Pro,
  `bktest`, Currents.dev) absorbs boot stagger (`30-120s`) & retries.

### TIA Escape-Rate Rule
1. **Always pair selective PR tests w/ full `merge_group`/`main` suite.**
2. Force full run on lockfiles, `.github/workflows/**`, Dockerfiles,
   migrations, shared schemas, and new/edited/failed tests.
3. **Fail open** if `.testmondata` or timing cache is missing/corrupt.
4. Require only an `if: always()` aggregator gate job.

## 7. Flaky-Test Lifecycle & Quarantine

Luo et al. (**FSE 2014**): **45%** (`74/161`) = **Async Wait**, then
Concurrency & Order Dep. Google TAP (Micco, 2016): ~1.5% runs, ~16% tests.

1. **Reproduce:** `--repeat-each=5` / `-count=5` + `--order random`.
2. **Fix root cause:** deterministic clocks, events, isolated state.
   **NEVER** blind `sleep()`, raised timeouts, deleted tests, or weak asserts.
3. **Retries:** **native test-level** (~0.2% waste, tags culprit).
   **`nick-fields/retry` is infra-only** (`npm ci`, `docker pull`);
   wrapping tests wastes 100% compute and hides which test flaked.
4. **Quarantine TTL:** **owner + ticket + `14-30d` expiry**.
   Re-enable or escalate at expiry; forbid permanent graveyards.
5. **Hard gate:** **never run history-based prioritization while flake
   rate > 2%** (poisons failure-history rankers).

## 8. Companion Boundaries

Defer inner-loop authoring & framework syntax:
- TDD / debugging: `obra/superpowers`, `mattpocock/skills`.
- Browser / Vitest APIs: `playwright-cli`, `currents-dev`, `antfu/skills`.
- Monorepo DSLs: `vercel/turborepo`, `nrwl/nx-ai-agents-config`.
- Deep threat modeling: `getsentry/skills`.
