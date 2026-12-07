# Independent Verification & Audit Ledger — CI/CD Execution-Time Research Swarm

> [!NOTE]
> **ARCHIVAL SNAPSHOT (`2026-12-06`):** Point-in-time pre-implementation Phase 1 verification log preserved for provenance (byte/link totals reflect pre-redaction drafts; see [`docs/research/README.md`](./README.md)).  
> For active skill guidance, scripts, and baseline data, use [`skills/ci-craft/SKILL.md`](../../skills/ci-craft/SKILL.md).

**Verification Date:** 2026-12-06  
**Auditor:** `@verifier`  
**Audit Scope:** All 4 research scratch files under `<research-archive>/scratch/`  
**Constraint Check:** `<workspace>/` was **not** modified; researcher scratch files (`01-*.md`..`04-*.md`) were **not** directly edited by `@verifier` (all edits performed by owning researchers).

---

## Executive Verdict Summary

| Track | Owner | Scratch File | 7-Dim Coverage | Revision Rounds | Key Issues Caught & Resolved | Status |
| :---: | :--- | :--- | :---: | :---: | :--- | :---: |
| **1** | `@skills-scout` | `01-skills-and-tooling.md` (53 entries) | **53/53 (100%)** | 1 (`#14` → `#15`) | Example 6 `dorny/paths-filter` missing `pull-requests: read` + shallow checkout bug on `push`; Example 1 `jq` null-timestamp crash & top-5/top-10 mismatch; `CircleCI-Public/mcp-server-circleci` SPDX (`Apache-2.0`); `setup-node` `v7.2.0`; `setup-uv` no-floating-tags warning; Jan 2026 USD billing alignment | **PASS** |
| **2** | `@test-opt` | `02-test-optimization.md` (35 entries) | **35/35 (100%)** | 1 (`#17` → `#18`) | Workflow D `--name pg_ci` `docker create` collision bug → `job.services.postgres.id`; Workflow E missing `pull-requests: read` + unneeded checkout removed; Workflow B `shell: python` → `python3 - <<'EOF'`; `7–16 GB` → `8–16 GB` private RAM; `cache-mode` + Nov 2025 Pro/Team/Ent cache tiers; §3.3 inline verified URLs | **PASS** |
| **3** | `@cache-build` | `03-caching-incremental-builds.md` (~29 major tools/systems) | **Complete** *(plus explicit Compatibility lines added)* | 1 (`#12` → `#16`) | `filter: blob:none` mislabeled as `"treeless"` (×3) → `"blobless"`; outdated `"no job-level cache: read-only"` claim updated to mid-2026 `cache-mode`; `docker/login-action@v4`, `setup-go@v7`, `setup-java@v6` (no `@v7`), `setup-node` `v7.2.0`, `cachix` `@v17–@v18`; GHCR lowercase normalization + redundant `push:` removed in Snippet 7.4; Bazel remote-cache `Compatibility` lines + RunsOn license alignment | **PASS** *(see minor `pnpm/action-setup` caveat below)* |
| **4** | `@gha-benchmarks` | `04-workflow-runners-benchmarks.md` (13 runner platforms + 16 case studies / 19 rows) | **13/13 (100%)** | 1 (`#11` → `#13`) | `upload-artifact@v7` `archive: false` ignored `name:` runtime bug in Snippets 2 & 3 (`.tar.zst` mismatch on `download-artifact@v8`); PR-derived `${{ matrix.package }}` shell interpolation moved to `env:`; `actions/cache@v5` → `@v6`; `setup-node` `v5` vs `v6+` auto-cache + `cache-mode`; Uber #3 companion paper `arXiv:2501.03440` added; Ubicloud `$2.50` credit math clarified | **PASS** |

---

## Detailed Track Audits

### Track 1 — `01-skills-and-tooling.md` (`@skills-scout`) — **PASS**

- **Submission:** Board `#9` → Audit feedback `#14` → Revised `#15` → Verified via `read_file`.
- **7-Dimension Coverage:** Verified all 53 evaluated repositories/skills/plugins/tools include Architecture, Capabilities, Limitations, Maintenance Status, License (SPDX), Compatibility, and Reuse/Extension Potential. Negative-evidence search audit cleanly documents gaps across Antigravity Marketplace, `anthropics/skills`, `anthropics/claude-plugins-official`, `openai/skills`, and `openai/plugins`.
- **Independent `search_web` Spot-Checks (All Confirmed):**
  - `catchpoint/workflow-telemetry-action` returns HTTP 404 (removed/deleted); `step-security/workflow-telemetry-action` is an active drop-in replacement (`Apache-2.0`).
  - `dash0hq/otel-cicd-action` (transitioned from `corentinmusard`) and `zizmorcore/zizmor` (transitioned from `woodruffw`) confirmed active under new orgs.
  - Earthly Cloud / Satellites shut down **July 16, 2025** (announced April 2025).
  - `openai/skills` officially deprecated in favor of `openai/plugins` (`.codex-plugin/plugin.json`).
  - `actions/gh-actions-cache` officially archived and superseded by native `gh cache` in `cli/cli`.
  - `github/awesome-copilot` (`skills/github-actions-efficiency/SKILL.md`, `gh skills install`) confirmed active.
  - `starslingdev/skills` (`ci-speedup`, MIT, Python wall-clock vs runner-minutes methodology) confirmed active.
  - `pnpm/action-setup` **`v6.1.1`** (Nov 3, 2026) and companion `pnpm/setup` (for pnpm v11+) confirmed.
  - `rhysd/actionlint` `v1.7.12` (IANA timezone validation) and `suzuki-shunsuke/pinact` `v5.0.2` confirmed.
  - `kesin11/actions-timeline` `v4.0.0` confirmed (Node 24 noted for CLI runtime).
  - Copyleft licenses confirmed: `oxsecurity/megalinter` (`AGPL-3.0`), `grafana/shared-workflows` (`AGPL-3.0`), `Swatinem/rust-cache` (`LGPL-3.0`).
  - Resolved flagged uncertainty: `CircleCI-Public/mcp-server-circleci` confirmed **archived/deprecated**, license **`Apache-2.0`**.
- **Corrections Verified in Round 1 (`#15`):**
  1. Example 6 YAML: added `pull-requests: read` under `permissions:`; gated `actions/checkout@v7` in `changes` job to `if: ${{ github.event_name == 'push' }}` with `fetch-depth: 0` + `filter: blob:none` (PR events use REST API without checkout).
  2. Example 1 `jq`: added `select(.created_at != null and .started_at != null and .completed_at != null)` null-guard for skipped jobs; aligned comment to `top 5 slowest individual steps per job` matching `.[:5]`.
  3. Updated `CircleCI-Public/mcp-server-circleci` SPDX to `Apache-2.0`, `actions/setup-node@v7` patch to `v7.2.0` (Dec 2026, noting `v6+` npm-only auto-caching), and added `astral-sh/setup-uv` no-floating-tags warning (`>= v8.0.0`, Mar 2026).
  4. Replaced legacy integer `1×/2×/10×` billing multiplier wording in `#22` (and §4.1 #2) with Jan 1, 2026 per-minute USD rates cross-referenced to Track 4.
- **YAML / CLI Check:** All 6 examples use valid YAML keys, expressions, and current late-2026 major tags; no fabricated commit SHAs.

---

### Track 2 — `02-test-optimization.md` (`@test-opt`) — **PASS**

- **Submission:** Board `#10` → Audit feedback `#17` → Revised `#18` → Verified via `read_file` & `search_web`.
- **7-Dimension Coverage:** Verified all 35/35 projects/platforms include complete 7-dimension tables/blocks.
- **Independent `search_web` Spot-Checks (All Confirmed):**
  - Playwright **`v1.65.0` / `v1.65.1`** (Nov 2026), Vitest **`v5.1.2`** (late 2026; 5.0 moved outputs to `.vitest/`), Jest **`30.5.x`**, `pytest-rerunfailures` **`v16.7` (`MPL-2.0`)**, `cargo-nextest` **`0.9.152`** (`Apache-2.0 OR MIT`).
  - `buildkite/test-engine-client` (`bktec`) CLI migrated to `buildkite/bktest`.
  - `KnapsackPro/knapsack` archived in late 2024; `KnapsackPro/knapsack_pro-pytest`, `brentjo/junit-splitter`, and `jonabc/jest-shard` confirmed absent as canonical GitHub repos.
  - Shopify *Test Budget: Time Constrained CI Feedback* (`shopify.engineering/test-budget-time-constrained-ci-feedback`, Mar 7, 2022): 170,000+ monolith tests, APFD `0.7525` vs `0.6425`, 70% selective suite threshold confirmed.
  - Google Testing Blog (`testing.googleblog.com/2017/04/where-do-our-flaky-tests-come-from.html`, alongside companion May 2016 post *Flaky Tests at Google and How We Mitigate Them*): `1.5%` flaky runs & `16%` flaky tests confirmed.
  - `postgres:17-alpine` uses `/var/lib/postgresql/data`; **PostgreSQL 18+** official Docker image changed `VOLUME` to `/var/lib/postgresql` and `PGDATA` to `/var/lib/postgresql/18/docker`.
  - GHA `services.<id>.options` rejects duplicate `--name` (runner injects its own `--name` to `docker create`); official GitHub Docs confirm `job.services.<service_id>.id` (`string`) returns the container ID.
  - `scruplelesswizard/split-tests` & `donnerbart/split-tests-java-action`: no standard `LICENSE` file prominently listed in root (default copyright until author specifies); `ekstazi` root license remains unverified SPDX.
- **Corrections Verified in Round 1 (`#18`):**
  1. Workflow D: removed conflicting `--name pg_ci` from `services.postgres.options`; passed `PG_CONTAINER: ${{ job.services.postgres.id }}` via `env:` for `docker exec`/`docker restart`; added PG 18+ `VOLUME` `/var/lib/postgresql` (`PGDATA=/var/lib/postgresql/18/docker`) note in §4.1.
  2. Workflow E: added `pull-requests: read` to `permissions:`; dropped unneeded `actions/checkout@v7` in `changes` (REST API mode on PR only); passed `EVENT_NAME: ${{ github.event_name }}` via `env:`.
  3. Workflow B: replaced `shell: python` in `merge-durations` with `python3 - <<'EOF'` in bash for portability without `setup-python`.
  4. Cross-track alignment: updated `7–16 GB` → `8–16 GB` private runner RAM (L247); specified Pro/Team/Enterprise on Nov 2025 pay-as-you-go cache (`~$0.07/GB-mo`) + mid-2026 `cache-mode` (L350–351).
  5. Provenance & license polish: added verified inline primary URLs in §3.3 table and tightened default-copyright note for license-less split-tests actions (`§6 #1`).
  *(Note: Workflow C's `actions/upload-artifact@v7` with `archive: false` and `download-artifact@v8` matching exact filename `nextest-archive.tar.zst` was already correct on first submission!)*
- **YAML Check:** All 5 workflows (A–E) use valid GitHub Actions keys, expressions, and current late-2026 major tags; zero runtime collisions or missing scopes remain.

---

### Track 3 — `03-caching-incremental-builds.md` (`@cache-build`) — **PASS**

- **Submission:** Board `#8` → Audit feedback `#12` → Revised `#16` → Verified via `read_file`.
- **7-Dimension Coverage:** Complete across native `actions/cache`, ecosystem/compiler actions, external backends (with cross-reference to Track 4 for WarpBuild/Blacksmith/Namespace), Docker Buildx suite, 7 monorepo systems + Bazel remote cache/RBE tools, and path-filtering options.
- **Independent `search_web` Spot-Checks (All Confirmed):**
  - `actions/cache@v6` (ESM, Node 24, `runner >= v2.327.1`) and `@v5` (Node 24) confirmed.
  - Nov 2025 configurable GHA repo cache >10 GB (`~$0.07/GiB-month`, free 10 GB + 7d default retained, configurable up to 90/365d retention, standard 10 GB single-entry limit in `actions/cache`).
  - Mid-2026 workflow/job-level **`cache-mode`** (`read | write | write-only | none`, via `ACTIONS_CACHE_MODE`; `pull_request_target` defaults to `read`).
  - `astral-sh/setup-uv`: no reliable floating major tags (`>= v8`); commit SHA **`1db35dd8eee11c5894872e0b383ae6c406cf738d`** verified to match **`v10.4.0`**.
  - `gradle/actions@v6`: split licensing confirmed (MIT core + proprietary `gradle-actions-caching`); `v6.1.0` Safe Harbor clause + MIT `cache-provider: basic` confirmed.
  - `gradle/build-cache-node`: deprecated, discontinued end of Dec 2026, removed in **Develocity 2027.1** in favor of **Develocity Edge**.
  - `CVE-2025-36852` (**CREEP**, CVSS 9.4): Nx deprecated `@nx/s3-cache`, `@nx/gcs-cache`, `@nx/azure-cache`, `@nx/shared-fs-cache` on **May 21, 2026**; OpenAPI HTTP remote cache spec replacement confirmed.
  - `CVE-2025-30066` (`tj-actions/changed-files`, malicious commit **`0e58ed8671d6b60d0890c21b07f8835ace038e67`**, March 2025) & `CVE-2025-30154` (`reviewdog/action-setup`) confirmed.
  - `Bazel 9.3.3 LTS` (Nov 19, 2026, `WORKSPACE` removed in Bazel 9), `Gradle 9.9.3` (Nov 27, 2026), `Nx v24` (Oct 21, 2026) confirmed.
  - Licenses confirmed: `Swatinem/rust-cache` (`LGPL-3.0`), `falcondev-oss/github-actions-cache-server` (`MIT`, Rust), `boringcache/one` (`MIT`), `buildbuddy-io/buildbuddy` (`MIT` core + separate `enterprise/LICENSE`), `dorny/paths-filter@v4` (`v4.0.3`, `MIT`).
  - Action major tags confirmed: `actions/setup-go@v7` (ESM), `actions/setup-java@v6` (ESM, `v6.3.0+` opt-in problem matcher; **no `@v7`**), `docker/login-action@v4` (`v4.8.0`, Nov 2026), `actions/setup-node@v7` (`v7.2.0`, Dec 2026), `cachix/cachix-action` (`@v17`–`@v18`).
- **Corrections Verified in Round 1 (`#16`):**
  1. Replaced `"treeless"` → `"blobless"` for `filter: blob:none` in §6.3 and Snippets 7.5 & 7.6 (contrasted with `filter: tree:0`); removed unused `HEAD_SHA` env var in Snippet 7.6.
  2. Removed outdated `"no job-level cache: read-only"` claim and documented mid-2026 `cache-mode` in §1.6 and `actions/cache` evaluation.
  3. Updated `docker/login-action@v4`, `setup-go@v7`, `setup-java@v6`, `setup-node` `v7.2.0` (`package-manager-cache: false` + `v5` vs `v6+` note), `cachix` `@v17–@v18`, and §8 resolved verification notes.
  4. Fixed Snippet 7.4: added lowercase GHCR normalization (`${GITHUB_REPOSITORY,,}` → `steps.repo.outputs.name`) and removed redundant `push:` alongside conditional `outputs: type=registry,...`.
  5. Added explicit `Compatibility` (+ `Reuse`) lines to `buchgr/bazel-remote`, `BuildBuddy`, and `EngFlow`; added Track 4 pointer in §3.2; aligned RunsOn license (`MIT` IaC + proprietary core); added `May 21, 2026` + `CVSS 9.4` to CVE-2025-36852.
- **Minor Non-Blocking Caveat (discovered after `#12` during Track 1 check):**
  - Track 3 §2.1 (L162) & Snippet 7.2 (L724) still reference `pnpm/action-setup` `@v4` / `@v5`, whereas **`pnpm/action-setup@v6` (`v6.1.1`, released Nov 3, 2026)** is verified latest (used in Track 1). `@v4` remains functional, so synthesis should standardize on `@v6` (`v6.1.1`) + note `pnpm/setup` for pnpm v11+.

---

### Track 4 — `04-workflow-runners-benchmarks.md` (`@gha-benchmarks`) — **PASS**

- **Submission:** Board `#7` → Audit feedback `#11` → Revised `#13` → Verified via `read_file`.
- **7-Dimension Coverage:** Verified all 13/13 runner platforms/orchestrators (5 OSS/BYOC + 8 managed including baseline GitHub-hosted and sunsetted BuildJet/Cirrus) include all 7 dimensions.
- **Evidence Rigor:** All 16 grouped case studies (19 rows) explicitly tagged (`Engineering Postmortem`, `Peer-Reviewed Research`, `Vendor-Published (Open Harness)`, `Vendor-Published`), with 2024 historical vendor costs normalized against Jan 1, 2026 GitHub-hosted rates (`$0.008` → `$0.006/min`).
- **Independent `search_web` Spot-Checks (All Confirmed):**
  - `actions/checkout@v7` (default refusal of fork PR checkout under `pull_request_target`/`workflow_run`, opt-out `allow-unsafe-pr-checkout: true`, backported to v4/v5/v6).
  - `actions/upload-artifact@v7` (`archive: false`, single-file only, ignores `name:` in favor of filename) + `actions/download-artifact@v8` (Content-Type detection, `skip-decompress`, hash mismatch error default).
  - Jan 1, 2026 GHA pricing reductions (up to 39%): `$0.006/min` Linux x64 2-core, `$0.005/min` Linux ARM64 2-core, `$0.002/min` `ubuntu-slim` (1 vCPU / 5 GB RAM / 14 GB SSD / 15-min hard cap), `$0.010/min` Windows, `$0.062/min` macOS; Larger runners (`$0.012` 4-core x64, `$0.008` 4-core arm64, `$0.022` 8-core x64, `$0.042` 16-core, `$0.082` 32-core, `$0.162` 64-core, `$0.252` 96-core); postponed `$0.002/min` self-hosted platform fee.
  - Private standard Linux/Windows 2-vCPU RAM = **`8 GB`** (up from legacy 7 GB); public standard = 4 vCPU / 16 GB.
  - Reusable workflow limits: **10 nesting levels / 50 unique workflows** (expanded from legacy 4 / 20).
  - **BuildJet shut down March 31, 2026** (announced Feb 6, 2026).
  - **Cirrus Labs team joined OpenAI April 7, 2026**; Cirrus CI shut down **June 1, 2026**; `openai/tart` licensed **`FSL-1.1-ALv2`** (converts to `Apache-2.0` after 2 years).
  - `philips-labs/terraform-aws-github-runner` archived Jan 16, 2025 → moved to **`github-aws-runners/terraform-aws-github-runner`** (`MIT`).
  - `actions/actions-runner-controller` (ARC) latest `v0.15.1` (Oct 2026, `Apache-2.0`); `machulav/ec2-github-runner` active (`MIT`).
  - RunsOn flat annual pricing: Starter `€300/$350` (<50k jobs/mo), Growth `€900/$1,050` (<200k), Scale `€1,800/$2,100` (<500k), Enterprise `€3,600/$4,200` (500k+); open benchmark suite `runs-on-demo/benchmark-public` (`spotify-player`, `opencode`) verified.
  - Ubicloud pricing (`$0.00125/min` EPYC Genoa std, `$0.0020/min` Ryzen 9 premium, `$2.50/mo` credit, `AGPL-3.0`) and Depot base 2-vCPU overage (`$0.006/min`, per-second billing) verified.
  - Case studies spot-checked: Uber *"CI at Scale: Lean, Green, and Fast"* (**`arXiv:2501.03440`**, ICSE 2025: `-53%` CI resource, `-44%` CPU hours, `-37%` P95 wait — verified!), Sentry `monitor-your-ci-performance-using-sentry` (**Nov 10, 2026**, `71%` improvement — verified!), Canva (`80 min → <30 min`, low `15 min` — verified!), Slack E2E (`-60%` frontend build freq, `-50%` build/pipeline time on skipped runs — verified!), Slack Backend (`60 min → 10 min` via Bazel — verified!).
- **Corrections Verified in Round 1 (`#13`):**
  1. Fixed `upload-artifact@v7` `archive: false` quirk in §1.5 and Snippets 2 & 3 (removed ignored `name:` on upload, aligned Snippet 2 download to `name: dist-${{ matrix.package }}.tar.zst`, renamed Snippet 3 file to `test-summary.html`, documented single-file-only & 409 collision risks).
  2. Moved PR-derived `${{ matrix.package }}` and `${{ matrix.shard }}` to `env:` in Snippet 2 `run:` blocks.
  3. Updated `actions/cache@v5` → `actions/cache@v6`; updated §1.8 #4 with `setup-node` `v5` vs `v6+` auto-cache distinction and mid-2026 `cache-mode`.
  4. Cited Uber companion paper *"CI at Scale: Lean, Green, and Fast"* ([arXiv:2501.03440](https://arxiv.org/abs/2501.03440)) in row #3.
  5. Clarified Ubicloud `$2.50/mo` credit (`2,000 min` @ `$0.00125` vs `1,250 min` @ `$0.0020`); added `actions/setup-node@v7` to Snippet 1 `e2e-full`; fixed Namespace cross-ref `#13` → `#15`.

---

## Cross-Track Consistency Matrix (Late 2026 Baseline)

| Shared Fact / Action | Canonical Verified Value | Track 1 | Track 2 | Track 3 | Track 4 | Aligned? |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **`actions/checkout`** | `@v7` (Node 24, default fork-PR block on `pull_request_target`/`workflow_run`) | `@v7` | `@v7` | `@v7` | `@v7` | **Yes** |
| **`actions/cache`** | `@v6` (`v6.1.0`, ESM, Node 24, `runner >= v2.327.1`) | `@v6` | `@v6` | `@v6` | `@v6` *(fixed)* | **Yes** |
| **`actions/upload-artifact`** | `@v7` (`v7.0.2`, `archive: false` single-file, ignores `name:`) | `@v7` | `@v7` | N/A | `@v7` *(fixed)* | **Yes** |
| **`actions/download-artifact`** | `@v8` (Content-Type detection, `merge-multiple`) | `@v8` | `@v8` | N/A | `@v8` | **Yes** |
| **`actions/setup-node`** | `@v7` (`v7.2.0`, Dec 2026; `v6+` npm-only auto-cache) | `@v7` (`v7.2.0`) | `@v7` | `@v7` (`v7.2.0`) | `@v7` | **Yes** |
| **`actions/setup-python`** | `@v7` (`v7.1.0+`) | N/A | `@v7` | `@v7` | N/A | **Yes** |
| **`actions/setup-go`** | `@v7` (ESM) | N/A | N/A | `@v7` *(fixed)* | N/A | **Yes** |
| **`actions/setup-java`** | `@v6` (ESM, no `@v7`) | N/A | N/A | `@v6` *(fixed)* | N/A | **Yes** |
| **`pnpm/action-setup`** | **`@v6` (`v6.1.1`, Nov 3, 2026)** *(+ `pnpm/setup` for pnpm v11+)* | `@v6` (`v6.1.1`) | N/A | `@v4` / `@v5` | N/A | **Minor delta** *(use `@v6` in final report)* |
| **`astral-sh/setup-uv`** | `v10.4.x` (**no floating major tags `>= v8.0.0`**) | `v10.4.2` *(warn added)* | N/A | `v10.4.2+` (SHA `1db35dd`=`v10.4.0`) | N/A | **Yes** |
| **`dorny/paths-filter`** | `@v4` (`v4.0.3`, Node 24, needs `pull-requests: read` on PR) | `@v4` *(fixed)* | `@v4` *(fixed)* | `@v4` | N/A | **Yes** |
| **`docker/login-action`** | `@v4` (`v4.8.0`, Nov 2026) | N/A | N/A | `@v4` *(fixed)* | N/A | **Yes** |
| **`gradle/actions`** | `@v6` (`v6.1.0+`, split MIT + proprietary `gradle-actions-caching` + `basic` MIT) | `@v6` split | N/A | `@v6` split | N/A | **Yes** |
| **`tj-actions/changed-files`** | CVE-2025-30066 (Mar 14–15, 2025, `v1`–`v45.0.7` → `0e58ed8...`, >23k repos, active `v47.0.6`) | Yes | Yes | Yes | Yes | **Yes** |
| **GHA Cache Free Limit & Expansion** | 10 GB free (7d default); Nov 2025 configurable pay-as-you-go `~$0.07/GB-mo` (Pro/Team/Ent) | Ref T3 | Yes *(fixed)* | Yes | N/A | **Yes** |
| **GHA `cache-mode`** | Mid-2026 workflow/job-level `read\|write\|write-only\|none` (`pull_request_target` defaults to `read`) | Noted in `zizmor` | Yes *(fixed)* | Yes *(fixed)* | Yes *(fixed)* | **Yes** |
| **GHA Private Standard Runner RAM** | 2 vCPU / **8 GB RAM** / 14 GB SSD (up from legacy 7 GB) | N/A | 8 GB *(fixed)* | N/A | 8 GB | **Yes** |
| **GHA Jan 1, 2026 Hosted Pricing** | `$0.006` Linux x64, `$0.005` ARM64, `$0.002` `ubuntu-slim` (15m cap), `$0.010` Win, `$0.062` macOS | Yes *(fixed)* | Ref T4 | N/A | Yes | **Yes** |
| **Minimum Runner for Node 24** | `actions/runner >= v2.327.1` | `v2.327.1` | N/A | `v2.327.1` | `v2.327.1` | **Yes** |

---

## Remaining Unverified / Low-Impact Caveats for Final Synthesis

1. **`pnpm/action-setup` version delta:** Track 3 lists `@v4`/`@v5` while Track 1 verified **`@v6` (`v6.1.1`, Nov 3, 2026)** — coordinator synthesis should standardize on `@v6` (`v6.1.1`) and mention `pnpm/setup` for pnpm v11+.
2. **Exact star counts & minor patch numbers:** Marked `~` or `unverified` across tracks (continuously changing search-index snapshots), e.g., `step-security/workflow-telemetry-action` standalone stars, `buildkite/bktest` stars, `gotestsum` exact patch beyond `v1.13`, `Shopify/ci-queue` & `rwx-research/abq` exact tags, `tj-actions/changed-files` (~2.7k in T1, unverified in T3), `boringcache/one` stars.
3. **Absent / unverified SPDX licenses on niche tools:** `manutej/luxor-claude-marketplace` (no license), `scruplelesswizard/split-tests` & `donnerbart/split-tests-java-action` (no standard root `LICENSE` displayed — default copyright), `Ekstazi` (exact root `LICENSE` unverified). Final report should warn readers not to copy/vendor without verifying license rights.
4. **Live vendor pricing disclaimer:** Third-party SaaS list rates (Blacksmith, WarpBuild, Namespace, Depot, Ubicloud, Datadog, BuildPulse, Trunk, Mergify) fluctuate by commitment tier and should carry a "verify live pricing calculator before procurement" footnote.
5. **High-level scope omission note (minor, good for final report):** GitHub's native **Artifact Attestations / SBOM** impact on build time and **non-GitHub CI parity notes** (GitLab CI, Buildkite) are intentionally light because scope focuses on GitHub Actions; `ubuntu-26.04` / `macos-26` label rollout was verified active in late 2026, so workflows pinning `ubuntu-24.04` remain valid and reproducible while noting `ubuntu-latest` tracks newer Ubuntu LTS.

---

## Final Report Artifact QA Audit (`ci-cd-optimization-research-report.md`) — **PASS**

- **Artifact Path:** [`ci-cd-optimization-research-report.md`](./ci-cd-optimization-research-report.md)
- **Metadata File:** `ci-cd-optimization-research-report.md.metadata.json` (`"userFacing": true`, complete multi-line summary)
- **Size / Structure:** `1,770` lines · `218,139` bytes · all 10 required sections present (`#1`–`#10`).
- **Workspace Integrity Check:** `Get-ChildItem '<workspace>/' -Force` → **`0` items** (completely untouched).

### Automated & Manual Checks Performed (`2026-12-06`)

| QA Check | Result | Details |
| :--- | :---: | :--- |
| **Fenced Code Blocks** | **PASS** | `15` fenced blocks, all properly closed/balanced (`11` YAML + `1` bash + `2` Mermaid + `1` text tree). |
| **Duplicate Headers** | **PASS** | `0` duplicate `h1`–`h4` headings (no chunk-append collisions). |
| **Table Column Balance** | **PASS** | `0` mismatched pipe-column rows across the entire `1,770`-line report. |
| **KaTeX / Bare `$` Safety** | **PASS** | `$$...$$` display math balanced; `0` unescaped bare `$` outside code fences, inline backticks, or `$$` blocks; `0` double-backticks. |
| **GitHub Alerts** | **PASS** | `6` alerts total, `0` consecutive or nested alerts. |
| **Mermaid Diagrams** | **PASS** | 2 supported diagrams (`flowchart TD` L546, `flowchart LR` L1657); all labels with parentheses/special chars quoted; `0` HTML tags. |
| **Internal Anchor Links** | **PASS** | `24/24` `#anchor` links match GitHub-style slugified headings (`0` broken). |
| **Local `file:///` Links** | **PASS** | `5/5` scratch file links in §10.3 resolve to existing files on disk (`0` non-http/file/anchor links). |
| **7-Dimension Catalog Count & URLs** | **PASS** | `12` 7-dimension tables totaling **`132` rows** (matches metadata block exactly); `130/132` include clickable `https?://` links (sole 2 non-HTTP rows are Antigravity Marketplace catalog IDs and the inline POSIX `git diff` pattern). |
| **Cross-Track Standardization** | **PASS** | `pnpm/action-setup@v6` (`v6.1.1`, Nov 3, 2026) standardized throughout (`+ pnpm/setup` note); `checkout@v7`, `cache@v6`, `upload-artifact@v7`, `download-artifact@v8`, `setup-node@v7` (`v7.2.0`), `setup-python@v7`, `setup-go@v7`, `setup-java@v6` (no `@v7`), `docker/login-action@v4` (`v4.8.0`), `dorny/paths-filter@v4` (`v4.0.3`), `setup-uv` pinned SHA (`1db35dd...`), `8 GB` private runner RAM (`7 GB` only on macOS M1 + legacy note), `ubuntu-slim` `5 GB`/`15m`/`$0.002/min`, mid-2026 `cache-mode`, missing root `LICENSE` disclaimers on all 3 license-less repos + `Ekstazi` unverified SPDX. |
| **Manual Inspection of All 11 Examples (§6)** | **PASS** | Verified every Round-1 audit fix is reflected cleanly: null-safe `jq` + top-5 comment (Ex. 1); `compression-level: 0` Playwright blob merge (Ex. 2); `python3 - <<'EOF'` on `ubuntu-24.04` race-free `pytest-split` (Ex. 3); `cargo-nextest` `archive: false` w/ exact filename (Ex. 4); `tmpfs` PG 17 + `job.services.postgres.id` + PG 18 `VOLUME` note (Ex. 5); split `cache/{restore,save}@v6` + `lookup-only` (Ex. 6); `setup-uv` SHA + `pnpm@v6` + `rust-cache@v2` (Ex. 7); GHCR lowercase `${GITHUB_REPOSITORY,,}` + no redundant `push:` + `docker/login-action@v4` (Ex. 8); `dorny/paths-filter@v4` w/ `pull-requests: read` + `push`-only blobless checkout + `ubuntu-slim` `CI Gate` + `merge_group` (Ex. 9); dynamic `fromJSON` w/ `env:` injection guard + `archive: false` exact filename (Ex. 10); native `git diff` blobless job fragment (Ex. 11). |
| **Benchmarks & Arithmetic (§5, §7)** | **PASS** | `24` deduplicated benchmark rows w/ explicit evidence badges (`Peer-Reviewed`, `1st-Party Engineering Postmortem`, `Independent Open-Harness`, `Vendor-Published`) and Jan 2026 cost normalization (`$0.04 → $0.03` Depot Next.js, `−60%`). Spot-checked math (`44.5s` `+48%` `node_modules` regression, `17.6s` `−41%` `pnpm` store speedup, RunsOn `1.37×–2.54×` / `−27% to −61%`). |

**Minor Non-Blocking Notes:**
- Example 11 (`L1501`) is presented as a single job fragment under `jobs:` (no outer `jobs:` wrapper).
- Example 6 (`L1085`/`L1102`) runs `check-prewarmed` on `ubuntu-slim` (`Linux/X64`) matching `ubuntu-24.04` (`Linux/X64`); if `build-and-test` is switched to `ubuntu-24.04-arm`, align arch in the lookup key.
- **Final Verdict: `PASS` — Ready for delivery to user by `@coordinator`.**
