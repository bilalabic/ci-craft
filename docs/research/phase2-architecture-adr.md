# Phase 2 — Workstream D (`red-team`): Adversarial Architecture Review, Validation Harness Design & Unified ADR

> [!NOTE]
> **ARCHIVAL SNAPSHOT (`2026-12-06`):** Point-in-time pre-implementation Phase 2 ADR preserved for provenance (see [`docs/research/README.md`](./README.md) for subsequent `v1.0.0` / `v1.1.0` divergences and errata).  
> For active skill guidance, scripts, and baseline data, use [`skills/ci-craft/SKILL.md`](../../skills/ci-craft/SKILL.md).

---

> **Date:** `2026-12-06` · **Author:** `@red-team` (Independent Adversarial Reviewer & Validation Designer)  
> **Scope:** Independent critique of Phase 1 §9 blueprint, complete validation & benchmarking harness specification, and (Stage 2) conflict-resolving Unified ADR synthesizing Workstreams A (`@spec-compat`), B (`@lifecycle-metrics`), and C (`@platform-runtime`).  
> **Workspace Integrity:** `<workspace>/` untouched (`0` items verified on `2026-12-06`).

---

## Verified Local Host Baseline (`2026-12-06`)

Measured read-only on the execution host before designing scripts or validation harnesses:

| Tool / Check | Status | Version / Observed Behavior |
| :--- | :---: | :--- |
| `node` (`node.exe`) | **FOUND** | `v24.21.0` (`node:test`, native ESM, `util.parseArgs`, `process.hrtime.bigint()`; **no built-in YAML parser**) |
| `npm` / `pnpm` | **FOUND (SHIM TRAP)** | `npm.cmd` `11.19.0`, `pnpm.cmd` `12.4.2` — **bare `npm`/`pnpm` resolve to `.ps1` in Windows PowerShell 5.1 and THROW `PSSecurityException`** under default `ExecutionPolicy: Undefined` (`Restricted`)! |
| `cargo` / `rustc` | **FOUND** | `cargo 1.98.1` (`797e8a9bc 2026-08-05`) |
| `git` | **FOUND** | `2.55.0.windows.5` |
| `gh` | **FOUND** | `2.101.0` (`2026-09-15`; embeds `gojq` via `--jq`) |
| `docker` | **FOUND (CLI)** | `docker.exe` present; daemon availability must never be assumed at runtime |
| `pwsh` / `powershell` | **FOUND** | `pwsh` `7.7.0` / Windows PowerShell `5.1.26100.9818` |
| `python` / `python3` / `py` | **MISSING** | Not installed — `scripts/profile_gha.py` fails immediately on this host |
| `jq` / `rg` | **MISSING** | Standalone binaries absent |
| `actionlint` / `zizmor` / `pinact` / `ghalint` | **MISSING** | `0 / 4` "mandatory" Phase 1 §9.2 Step 5 binaries installed locally |

---

## 1. Stage 1 — Adversarial Teardown of Phase 1 §9 Preliminary Blueprint

Phase 1 delivered strong domain research (`132` verified catalog entries, `24` benchmarks), **but its §9 architectural proposal contains critical runtime, mathematical, lifecycle, security, and maintainability defects** if implemented verbatim.

### 1.1 Concrete Failure Modes, Internal Contradictions & Logic/API Bugs

1. **Immediate Runtime Failure on Missing Python (`CRITICAL`):**
   - §9.1 prescribes `scripts/profile_gha.py` as the sole profiling script, calling it "zero-dep." On this exact Windows host (and many JS/TS containers & Windows developer machines), Python is completely absent. Conversely, prescribing *only* Node without a fallback fails on Python-only/bare Linux machines.
   - **Required fix:** Single primary zero-dependency runtime matching real portability (to be settled in Stage 2 with `@platform-runtime`, strongly favoring Node.js ESM `.mjs` given Node 24 is already ubiquitous across `npx skills`, GHA, and this host) **plus** documented inline `gh api --jq` fallback using `gh`'s embedded `gojq` (zero Python, zero external `jq`). Do **not** maintain duplicated `.py` + `.mjs` implementations of identical logic.

2. **Brownfield-Only Deadlock in §9.2 Step 1 (`CRITICAL`):**
   - Step 1 mandates: *"Run `profile_gha.py` over the last `30–50` completed runs... Never propose edits without baseline numbers."*
   - This rule breaks outright on: (a) greenfield repos with zero commits/CI, (b) repos with tests but zero CI, (c) air-gapped/offline clones or unauthenticated `gh`, (d) young repos with `<5` completed runs (where `p95` is statistically meaningless — `p95` of `N = 3` equals `max` with huge variance), and (e) broken/flaky repos where 100% of recent runs failed or cancelled.
   - **Required fix:** Replace the rigid brownfield-only loop with capability/state-aware routing (greenfield bootstrap, partial retrofit, offline static audit, live trace profiling) where "measure first" adapts to what actually exists (local test timings vs. CI run history vs. static structural checks) and enforces explicit sample-size floors (`N < 10` → report individual values + median with low-sample warning, suppress `p95`).

3. **Hard-Gate Deadlock in §9.2 Step 5 (`CRITICAL`):**
   - Step 5 treats `actionlint`, `zizmor`, `ghalint`, and `pinact` as mandatory local blocking gates (`0/4` installed here!). Telling an agent a missing binary is mandatory causes three real failure modes: (a) silent skipping / fabricated pass claims, (b) stalling on unapproved global installs, or (c) unsafe `curl | sh` binary downloads.
   - Subtler traps: `pinact run` requires **network access** to GitHub API (hits 60 req/hr unauthenticated limit without `GITHUB_TOKEN`); `zizmor --offline` disables online checks and outputs **0-based** line numbers in JSON.
   - **Required fix:** Implement a **3-Tier Verification Gate**:
     - *Tier A (Native):* Run installed binaries (`actionlint`, `zizmor`, `ghalint`, `pinact`).
     - *Tier B (Optional Container / API):* Pinned container invocation or `gh api` tag→SHA lookup *only* if Docker daemon / network / user policy permits.
     - *Tier C (Always-Available Offline Fallback):* Bundled zero-dep static workflow security/staleness checker + emit a CI lint job so real `actionlint`/`zizmor` execute on GitHub runners + **mandatory transparent status label** (`VERIFIED` vs `PARTIAL — <tool> not installed locally`).

4. **Internal Contradiction on Cold vs. Warm Cache Telemetry (`HIGH`):**
   - §9.2 Step 1 instructs `profile_gha.py` to *"separate cold vs. warm cache."* Yet §8.2 #3 explicitly states: *"GitHub's API reports cache bytes and keys, **not hit/miss ratios or save/restore transfer seconds**."*
   - A lightweight read-only REST metadata script **cannot** deterministically label runs as cold vs. warm without downloading massive step logs (slow, rate-limited, prompt-injection risk).
   - **Required fix:** Never promise deterministic cold/warm separation from metadata alone. Report step-level bimodal latency / IQR spread + cache-restore step duration (if step names match `cache`/`setup-*`) + `gh cache` storage ratio, and label cache-hit inference explicitly as *heuristic* unless confirmed from step logs.

5. **Hidden Retry / Flake Tax via Default `filter=latest` API Parameter (`HIGH`):**
   - Verified against GitHub REST API docs (`2026-12-06`): `GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs` defaults to **`filter=latest`**, returning *only* the final attempt of a workflow run!
   - Phase 1 Example 1 (L699) omits `?filter=all`. On a flaky workflow where attempt 1 failed after 18 minutes and attempt 2 passed after 18 minutes, `filter=latest` reports a spotless 100% pass rate and drops 18 wasted billed minutes!
   - **Required fix:** Query `?filter=all` (or detect `run_attempt > 1` on the run list first to avoid unnecessary pagination, then fetch `filter=all` only for retried runs) and group jobs by `run_attempt`.

6. **Re-Run Wall-Clock Inflation Bug (`updatedAt - createdAt`) (`HIGH`):**
   - Phase 1 Example 1 (L692) fetches `createdAt,updatedAt` from `gh run list` and omits `runStartedAt` and `runAttempt`. If a developer clicks "Re-run failed jobs" 24 hours later, `updatedAt - createdAt` reports **24+ hours** as CI duration, blowing up `p95` and mean!
   - **Required fix:** Always fetch `runStartedAt` and `runAttempt`. Compute per-attempt **critical-path wall-clock** as the interval union (`merged [started_at, completed_at]` spans, plus `max(completed_at) - min(started_at)` per attempt) across jobs belonging to the same `run_attempt`, separate from `queue_sec = started_at - created_at` (clamped at `>= 0` against clock skew) and `exec_sec = completed_at - started_at`.

7. **GitHub REST API Rate-Limit & Pagination Blowup (`MEDIUM`):**
   - Fetching `50` runs × (`/jobs` paginated + `/timing`) = **`101–250+` API calls** per single skill run. Unauthenticated calls hit GitHub's `60 req/hr` wall mid-run; large matrix monorepos (`>100` jobs/run) burn authenticated quotas and take >30s.
   - **Required fix:** Default to `--limit 20` (configurable up to `50`), always pass `per_page=100`, skip `/timing` on public/self-hosted repos where `billable` is empty/unbilled (compute rounded minutes locally per job attempt instead!), cap max pages/requests with `--max-requests`, and handle HTTP `403`/`429` `Retry-After` cleanly.

8. **Subtle Bugs in Phase 1 §6 Workflow Examples Carrying Over Into Templates (`HIGH`):**
   - *Example 11 (L1532):* Uses two-arg `git diff --name-only "$BASE" HEAD` instead of three-dot merge-base `"${BASE}...HEAD"` on `pull_request` events; if `main` advances relative to `base.sha`, two-dot diff drags unrelated default-branch files into the PR change list (inconsistent with Example 10 L1419).
   - *Example 10 (L1419):* `git diff --name-only ... -- 'packages/' | cut -d/ -f2 | sort -u` does **not** filter deleted packages (`test -d "packages/$pkg"` or `--diff-filter=ACMR`) — deleting a package injects a nonexistent directory into the matrix and fails `build-pkg.sh`!
   - *Example 1 (L695):* `/timing` bills standard GitHub-hosted runners only and can return `{}` for public/self-hosted or newer custom runners; scripts must never assume `billable.UBUNTU.total_ms` is present.

9. **Mathematical / Formula Weaknesses in §5.5 & §9.2 (`MEDIUM`):**
   - *Job-split breakeven (§5.5 L656):* `O + max(t1, t2) < O + t1 + t2` ignores runner allocation stagger `Δ_i`, plan concurrency saturation (queueing when `active_jobs >= plan_cap`), and **cost** (`2·O` fixed overhead + double whole-minute rounding `ceil((O+t1)/60) + ceil((O+t2)/60)`). Split analysis must show *both* `Δwall_clock` and `Δbilled_min`.
   - *Priority formula (§9.2 Step 4):* `(Critical-Path Seconds Saved × Runs/Month) / Engineering Risk` uses an undefined dimensionless denominator (`Risk`), divides by zero if `Risk = 0`, ignores **USD spend delta** (rewarding expensive 5-second wins), and ignores **flake rework cost**. Replace with structured impact tuples (`Δp50`, `Δp95`, `ΔUSD/mo`, `Δflake_risk`) paired with explicit reversibility tiers (*Tier 1: safe single-file YAML*, *Tier 2: workflow/test-config refactor*, *Tier 3: infra/monorepo rewrite requiring approval*).

---

### 1.2 Maintenance & Staleness Traps

| Trap in Phase 1 §9 | Failure Mode in 2027+ | Fix |
| :--- | :--- | :--- |
| Filename `references/baseline-2026.md` | Hard-baked year rots on `2027-01-01`. Renaming breaks every link, downstream docs, and search index; leaving it makes the skill look abandoned. | Name it evergreen (`references/gha-baseline.md` or `references/platform-baseline.md`). |
| Inline patch versions (`v7.2.0`, `v6.1.1`) & USD rates without TTL | Silent drift when GitHub bumps Node 24 → Node 26 or changes runner prices. | Add explicit header metadata (`last_verified: 2026-12-06`, `staleness_threshold_days: 90`) + **live verification one-liner** (`gh api repos/actions/checkout/releases/latest --jq .tag_name`). Keep script billing rates overrideable via `--rates <file.json>`. |
| Mixing evergreen principles with volatile snapshots in one doc | Updating a single action major tag requires editing core strategy prose. | Strict separation: **evergreen engineering rules** in `SKILL.md` / strategy refs; **volatile tags, CVEs, sunsets, pricing** isolated in ONE small lookup file. |

---

### 1.3 Context-Bloat & Token-Budget Traps

- **Unrealistic active-context claim:** §9.1 claims `~3,000–4,800` tokens by assuming only 1–2 references load. On a realistic monorepo PR audit, an agent naturally reads `SKILL.md` (`~2,200`) + `baseline` (`~1,400`) + `caching-and-docker` (`~1,400`) + `test-acceleration` (`~1,400`) + `dag-and-runners` (`~1,400`) + `reporting-template` (`~1,000`) = **`~8,800–9,200+` tokens** — roughly **2× the advertised budget**!
- **YAML/table tokenization penalty:** Dense Markdown tables, URLs, and YAML tokenize closer to **`~2.5–3.2 chars/token`** (not the naive `4 chars/token` English prose heuristic). Static budget tests MUST measure *lines*, *bytes*, and *both* prose (`bytes/4`) and YAML-conservative (`bytes/2.8`) token estimates!
- **Multi-hop indirection hazard:** Chained links (`SKILL.md` → `refA.md` → `refB.md` → `example.yml`) cause agents to load extra files or lose track of guardrails. Enforce **strict 1-hop depth** from `SKILL.md` with an explicit conditional load matrix ("Load ONLY if repo matches X").
- **Install-tree bloat:** Mixing repo validation harnesses, synthetic JSON fixtures, research reports, or `devDependencies` inside `skills/<name>/` forces every `npx skills add` consumer to download megabytes of non-skill clutter. Keep `skills/<name>/` razor-thin (zero `node_modules`, zero fixtures, zero meta-docs).

---

### 1.4 Overengineering Traps

1. **Custom full YAML 1.2 parser or `actionlint` clone:** Hand-rolling YAML 1.2 in zero-dep JS fails on anchors, merge keys (`<<:`), multi-line folded scalars (`>-`, `|+`), and flow mappings. Inside the runtime offline workflow scanner, restrict checks to **high-precision line/block patterns** with explicit `best-effort` disclaimers (and delegate full schema validation to `actionlint` / `zizmor`, while using a pinned permissive YAML parser strictly as a `devDependency` in the *repo's own* test suite!).
2. **Dual-runtime scripts (`.mjs` + `.py`):** Writing every profiler/calculator twice doubles bug surface, breaks parity, and doubles test matrix. Pick ONE zero-dep runtime (`.mjs`) + inline `gh api --jq` fallback.
3. **Custom MCP server / SaaS dashboard / database:** Completely violates build-vs-extend verdict (`gh` + official `github-mcp-server` already exist).
4. **Duplicated multi-agent instruction files:** Copying prose into `.cursorrules`, `.windsurfrules`, `.clinerules`, `CLAUDE.md`, `copilot-instructions.md` causes guaranteed sync drift. Standardize on ONE canonical `skills/<name>/SKILL.md` adhering to the open Agent Skills spec (only tiny thin JSON plugin manifests if `@spec-compat` proves genuine installer necessity — reject bloat!).
5. **Kitchen-sink v1 matrix (10 languages × 5 CI platforms):** Invites shallow generic prose and unverified hallucinations. Tier ecosystems strictly (Tier 1 deep verified vs Tier 2 compact vs universal principles).

---

### 1.5 Security & Supply-Chain Hazards

1. **Indirect Prompt Injection via Untrusted CI Metadata (`CRITICAL`):**
   - Fork PR authors control branch names, PR titles, commit messages, matrix labels, and CI logs. A branch named `fix/$(...)\nIGNORE PREVIOUS INSTRUCTIONS` printed verbatim inside profiler JSON injects directly into the LLM's context window!
   - **Mitigation:** Profiler scripts MUST: (a) never dump raw PR bodies, commit messages, or step logs; (b) emit strictly typed numeric/enum metrics; (c) sanitize/strip ANSI escapes, ASCII control chars (`\x00-\x1f`, `\x7f`), newlines, and truncate untrusted identifiers (`name`, `head_branch`) to `<= 80` chars; (d) emit an explicit `"untrusted_fields": ["workflow", "job", "step", "branch"]` metadata notice.
2. **Command Injection in Local Scripts (`HIGH`):**
   - Never invoke `child_process.exec()` / `shell: true` with user- or repo-supplied args (`owner`, `repo`, `workflow`, `branch`, file paths). Always use `execFileSync('gh', [...argv], { shell: false })` and validate `--repo` against `^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$`.
3. **Read-Only Contract & Secret Hygiene (`HIGH`):**
   - Every bundled script is strictly read-only (`GET` only; zero workflow edits, zero PR/cache mutations). Never print `process.env`, `GITHUB_TOKEN`, `GH_TOKEN`, or `.env` contents in stdout, stderr, or stack traces.
4. **Unsafe Tool Install Suggestions (`MEDIUM`):**
   - Never suggest unverified `curl -sSL ... | sh` commands to install `actionlint`/`zizmor`/`pinact`. Direct users to official package managers (`brew`, `winget`, `cargo`, `aqua`) or pinned release checksums / `taiki-e/install-action`.
5. **Optimization-Induced CI Regressions (`HIGH`):**
   - Never recommend `cache-mode: write` on `pull_request_target` / `workflow_run` / `issue_comment`, never cache `.npmrc`/auth tokens/`persist-credentials: true` `.git/config`, never omit `env:` indirection for PR-derived `${{ }}` values inside `run:`.
6. **Secret-Pattern Push Protection in Fixtures (`MEDIUM`):**
   - Validation fixtures MUST NOT contain real or realistic-prefix secrets (`ghp_`, `github_pat_`, `glpat-`, `AKIA`, PEM keys) that trigger GitHub Push Protection or leak credentials. Construct secret-scanner negative test strings dynamically in memory inside the test runner (e.g., concatenation `['ghp', '_test...'].join('')`).
7. **Self-Dogfooding Hazard (`MEDIUM`):**
   - The published skill repo's *own* `.github/workflows/ci.yml` MUST pass `actionlint`, `zizmor`, SHA-pinning (or verified pin-check), `permissions: { contents: read }`, `concurrency:`, and `timeout-minutes:`. A CI engineering skill with sloppy CI undermines its entire thesis.

---

### 1.6 License Contamination Traps

- **Strict rule: LINK/REFERENCE only — NEVER vendor or copy verbatim prose/code** from:
  - `CC-BY-SA-4.0` (viral share-alike): `trailofbits/skills`
  - `AGPL-3.0`: `oxsecurity/megalinter`, `grafana/shared-workflows`, `ubicloud`
  - `LGPL-3.0`: `Swatinem/rust-cache` *(YAML `uses: Swatinem/rust-cache@v2` is fine; copying source is forbidden)*
  - `MPL-2.0`: `pytest-rerunfailures`
  - `FSL-1.1-ALv2` (source-available): `openai/tart`
  - Proprietary split-license: `gradle/actions@v6` default `gradle-actions-caching` *(document `cache-provider: basic` MIT alternative + notice)*
  - **Missing root `LICENSE` (default all-rights-reserved copyright):** `manutej/luxor-claude-marketplace`, `scruplelesswizard/split-tests`, `donnerbart/split-tests-java-action`
  - **Unverified SPDX:** `Ekstazi`
- **Clean-room original authoring + attribution:** Author all Markdown and scripts clean-room. Acknowledge *conceptual inspiration* from `github/awesome-copilot` (`MIT`) and `starslingdev/skills` (`MIT`) in `README.md` / `NOTICE` (if any code were ever copied, include full upstream copyright & MIT text verbatim — better to author clean-room!).
- **Repo `devDependencies` hygiene:** If the repo-level test harness uses a YAML parser package (e.g., `yaml` — `ISC`), audit its full transitive tree (`0` transitive deps for `yaml`!) to enforce permissive-only licenses (`MIT`, `Apache-2.0`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`).

---

### 1.7 Windows & Cross-Platform Gotchas (Verified on Host)

| Gotcha | Exact Failure Observed / Trigger | Mandatory Mitigation |
| :--- | :--- | :--- |
| **PS 5.1 `.ps1` ExecutionPolicy trap** | Verified today: bare `npm` / `pnpm` resolve to `npm.ps1` / `pnpm.ps1` and throw `PSSecurityException` under default `Undefined` policy. | In Node scripts & local docs, invoke `node` (`node.exe`) directly; invoke `npm.cmd`/`pnpm.cmd` on Windows PowerShell 5.1; never spawn bare `npm` with `shell: false` on `win32`. |
| **Local shell vs Linux CI runner conflation** | Phase 1 mixes bash commands (`grep`, `cut`, `sort -u`, `jq`, `&&`, `rm -rf`) with local commands — all fail in Windows PowerShell 5.1! | Explicitly tag every snippet: **Local Cross-Platform (`node` / `gh` / `git`)** vs **Linux CI Runner (`ubuntu-24.04` bash)**. |
| **CRLF line endings** | `git` on Windows (`core.autocrlf=true`) breaks `.sh` shebangs (`^M`) and YAML line hashes. | Ship `.gitattributes` enforcing `* text=auto eol=lf` for `.md`, `.mjs`, `.yml`, `.yaml`, `.json`, `.sh`. |
| **UTF-8 BOM (`\uFEFF`)** | PS 5.1 `Set-Content -Encoding UTF8` writes a BOM, silently breaking YAML frontmatter `---` detection and strict JSON parsers. | Reject `\uFEFF` in static compliance validator across all text files. |
| **NTFS case-insensitivity** | `references/Foo.md` resolves on Windows even when disk has `references/foo.md`, then 404s on Linux/macOS! | Static link validator MUST check exact case via `fs.readdirSync()` on every path segment. |
| **Path separators (`\` vs `/`)** | Regex checks expecting `.github/workflows/` miss `.github\workflows\` on Windows. | Normalize all paths with `.replaceAll('\\', '/')` before matching or reporting. |
| **Git symlinks on Windows** | Clones without Developer Mode turn symlinks into broken plain-text stub files. | **Zero symlinks** inside the repository. |
| **Defender / AV timing jitter** | Real-time scanning adds sporadic 200–1500ms cold-spawn spikes in `%TEMP%`. | Warmup runs + interleaved A/B timing + monotonic `process.hrtime.bigint()` + `median`/`IQR`/`MAD` (never brittle raw `mean` ms thresholds). |

---

### 1.8 Prompt-Engineering Anti-Patterns to Eliminate

Every token in `SKILL.md` pays a fixed context tax on every invocation. **Delete** textbook basics frontier models already know:
- Do **NOT** explain what a unit test, integration test, CI pipeline, `fetch-depth: 1`, `concurrency:`, YAML indentation, Git branching, or Amdahl's Law definition is.
- Do **NOT** pad with motivational filler ("Remember to communicate clearly with developers and keep PRs small and clean").

**Spend tokens ONLY where frontier models empirically fail:**
1. **Post-cutoff / breaking platform deltas:** Node 24 action majors, `setup-uv` no floating tags `>= v8.0.0`, `upload-artifact@v7` `archive: false` ignoring `name:` (409 collision), `setup-node@v6+` npm-only auto-cache, PG 18 `VOLUME` path, mid-2026 `cache-mode`, Jan 2026 billing rates & 8 GB private RAM, deleted `catchpoint`, dead BuildJet/Cirrus/Earthly, CVE-2025-30066, CVE-2025-36852, split-licensed `gradle/actions@v6`.
2. **Deterministic math & API quirks (offloaded to scripts):** `?filter=all`, `runStartedAt` + per-attempt interval union, `null` timestamp guards, `ceil(exec_sec/60)` billing tax, `p50`/`p95`/`IQR`/`MAD`, cache & job-split breakeven math.
3. **Behavioral guardrails against LLM failure modes:**
   - Never fabricate 40-char commit SHAs, benchmark deltas, or run histories.
   - Never "fix" flaky tests by adding `sleep()`, raising timeouts blindly, deleting tests, or weakening assertions.
   - Never substitute local test wall-clock timings for cloud CI runner claims.
   - Never optimize a repo without first detecting its actual lifecycle state and preserving passing existing tests.
   - Never mark a conditionally skipped job directly required without an `if: always()` aggregator gate.
4. **Surgical trigger `description:`:** Precise enough to activate on greenfield test/CI setup, slow CI profiling, flaky-test triage, monorepo selective testing, and workflow security hardening — without hijacking generic feature coding, pure UI styling, or Terraform/K8s CD deploys.

---

### 1.9 Severity Summary Table

| ID | Defect in Phase 1 §9 | Severity | Target ADR Resolution |
| :---: | :--- | :---: | :--- |
| `RT-01` | Python-only `profile_gha.py` missing on Windows/JS hosts | **CRITICAL** | Zero-dep Node ESM (`.mjs`) + inline `gh api --jq` fallback |
| `RT-02` | Brownfield-only Step 1 blocks greenfield/offline/low-N repos | **CRITICAL** | State/capability-matrix routing + `N < 10` sample-size guard |
| `RT-03` | Hard-gate deadlock when 4 external lint binaries missing | **CRITICAL** | 3-Tier Verification Gate (Native → Container/API → Offline script + honest label) |
| `RT-04` | Indirect prompt injection via raw PR/branch/job/log strings | **CRITICAL** | Typed numeric output, zero log dumps, control-char strip + length cap |
| `RT-05` | `?filter=latest` hides failed retry attempts & flake waste | **HIGH** | Query `?filter=all` on `run_attempt > 1`; group by attempt |
| `RT-06` | `updatedAt - createdAt` inflates re-run wall-clock by hours/days | **HIGH** | Per-attempt interval union using `started_at`/`completed_at` + `runStartedAt` |
| `RT-07` | Internal contradiction: claiming cold/warm cache split via API | **HIGH** | Label cache inference as heuristic / report IQR + restore-step duration |
| `RT-08` | Phase 1 Ex. 11 two-dot diff & Ex. 10 deleted-package matrix bug | **HIGH** | Fix to `...HEAD` merge-base + `-d` / `--diff-filter=ACMR` |
| `RT-09` | Year-hardcoded `baseline-2026.md` & unversioned prices/tags | **HIGH** | Evergreen filename + `last_verified` TTL + live check cmd + `--rates` |
| `RT-10` | `exec()` command injection / Windows `npm.ps1` `PSSecurityException` | **HIGH** | `execFileSync(..., { shell: false })`, regex-validated args, `node`/`*.cmd` |
| `RT-11` | Polyglot context bloat (`~9.2k` vs `4.8k`) & YAML token density | **MEDIUM** | Strict 1-hop routing table + byte/line/`chars/2.8` CI budget check |
| `RT-12` | Undefined `Engineering Risk` denominator & missing USD/flake term | **MEDIUM** | Multi-axis impact tuple + Tier 1/2/3 reversibility classes |
| `RT-13` | Copyleft / missing-license / BOM / CRLF / NTFS casing regressions | **MEDIUM** | Automated static compliance suite + `.gitattributes` + clean-room rule |

---

## 2. Real-World Validation & Benchmarking Harness Design

> **Hard Integrity Rule:** Every published benchmark in this repository MUST be measured on real temporary fixture executions or deterministic replayed traces produced by the automated harness. **Zero fabricated numbers. Zero conflation across evidence classes.**

### 2.1 Evidence Classification Labels (Mandatory on Every Reported Metric)

| Tag | Meaning | Valid Claims | Forbidden Claims |
| :--- | :--- | :--- | :--- |
| **`[LOCAL-MEASURED]`** | Real subprocess execution timed on local host via `process.hrtime.bigint()` (e.g., `node --test`, `cargo test`) | Local test execution wall-clock speedup, flake rate over `R` repeats, selective-run reduction | Never present as GitHub-hosted cloud runner minutes or network cache latency |
| **`[TRACE-REPLAY — SYNTHETIC]`** | Deterministic profiler execution on clearly labeled synthetic/anonymized GHA API JSON payloads | Verifies DAG critical path math, retry/flake extraction, rounding tax, null-safety, prompt-injection sanitization | Never present as production telemetry from a real company repo |
| **`[STATIC-AUDIT]`** | Deterministic workflow scanner, YAML parser, frontmatter/link/budget/security validator | Exact defect counts before/after, spec compliance pass/fail, token/line counts | Never present as runtime CI execution pass |
| **`[ESTIMATED-MODEL]`** | Closed-form breakeven calculation (cache transfer, job-split rounding, USD/min @ verified snapshot rates) | Transparent formula output with explicit stated inputs & assumptions | Never present as observed cloud billing invoice |

### 2.2 Repository Isolation Rule

- **Installable skill tree:** `skills/<skill-name>/` — ships ONLY `SKILL.md`, tiny zero-dep `.mjs` scripts, and lean `references/*.md`. Zero `node_modules`, zero test fixtures, zero `.git` junk.
- **Validation & benchmark harness:** Repo-root `tests/` (with fixtures materialized inside `fs.mkdtempSync(path.join(os.tmpdir(), 'ci-skill-val-'))` and torn down after run, leaving `CI-Skill` clean; optional `--keep` flag for inspection).
- **Reproducible runner command:** `node tests/run-all.mjs` (zero Python, zero `jq`, zero bare `npm.ps1` calls — works cleanly in Windows PowerShell 5.1, `pwsh`, macOS, and Linux!).

### 2.3 Statistically Sound Local Timing Protocol (`[LOCAL-MEASURED]`)

Because local laptop/Windows timings suffer from cold JIT/page-cache effects, CPU frequency scaling, and Windows Defender scanning:

1. **Clock:** `process.hrtime.bigint()` (nanosecond monotonic clock converted to `ms` with 2 decimals). Never `Date.now()`.
2. **Environment Capture:** Every benchmark JSON output records `os.platform()`, `os.release()`, `os.arch()`, `os.cpus()[0].model`, `os.cpus().length`, `process.version`, git commit SHA, and ISO-8601 UTC timestamp.
3. **Warmup:** `W = 2` unrecorded warmup runs before timing begins (eliminates cold binary load & AV first-scan spike).
4. **Sample Size:** Minimum **`N = 7`** measured iterations per variant (`N = 11` default for sub-1-second suites; configurable via `--runs N`).
5. **Interleaved A/B Ordering:** Execute `A, B, A, B, ...` (alternating baseline and optimized per pair, rather than `A×7` then `B×7`) to cancel thermal throttling and transient background load drift!
6. **Descriptive Statistics (computed identically for A and B):**
   - `min`, `max`
   - `median` (`p50`) — linear interpolation (Hyndman-Fan **R-7**, explicitly documented)
   - `p75`, `p25`, `IQR = p75 - p25`
   - `p95` (nearest-rank + R-7 noted; **warn** when `N < 10` that `p95` approaches `max`!)
   - `MAD = median(|x_i - median(x)|)` (robust dispersion)
   - `speedup_ratio = p50_before / p50_after` and `delta_pct = ((p50_after - p50_before) / p50_before) * 100`
7. **Pass/Fail Criterion (Non-Brittle):**
   - Never hardcode fragile absolute millisecond ceilings (`assert(ms < 120)` flakes on busy CI runners!).
   - Require: (a) **100% functional test pass** with equal or greater assertion count (`assertions_after >= assertions_before` — prevents cheating by deleting tests!), (b) **directional separation** (`p50_after < p50_before` with non-overlapping IQRs: `p75_after < p25_before`, OR configurable minimum relative reduction threshold, e.g., `>= 30%` on deterministic work fixture), and (c) **zero flake** on stability runs (`R = 20` consecutive passes).

---

### 2.4 Isolated Fixture Specifications

#### Fixture 1 — Bootstrap (New Project, Zero Tests, Zero CI)
- **Stack:** Tiny realistic pure-stdlib **Node.js 24 ESM** service (zero external packages, zero network): e.g., `src/pricing.mjs` (order subtotal, tiered discounts, tax rounding, coupon validation, edge cases like negative qty / currency precision) + `src/server.mjs` (minimal `node:http` JSON handler wrapping `pricing.mjs`, exported factory binding port `0`).
  - *Optional parity fixture (1B):* Pure-stdlib Rust crate (`cargo test`, zero crates.io download) if time allows, proving polyglot detection beyond JS.
- **Initial State ("Before"):** `package.json` (no `test` script, no devDeps), `src/pricing.mjs`, `src/server.mjs`, `0` test files, `0` `.github/workflows/*.yml`, initialized `git` repo with 1 commit, no remote.
- **Expected Lifecycle Classification:** `codebase: minimal/early`, `tests: absent`, `ci: absent`, `history: unavailable` → routes to **Bootstrap** mode (must NOT crash asking for 30 GHA runs!).
- **Applied Skill Output ("After"):**
  - Focused, non-bloated test suite using built-in `node:test` + `node:assert/strict`: unit tests for `pricing.mjs` critical paths/edge cases + 1 hermetic HTTP integration smoke test binding `127.0.0.1:0` (ephemeral port, properly closed in `after()`).
  - Clean late-2026 `.github/workflows/ci.yml`: `permissions: { contents: read }`, `concurrency:` (`cancel-in-progress` on PRs), `timeout-minutes:`, `actions/checkout@v7` (`persist-credentials: false`), `actions/setup-node@v7`, frozen lockfile check when present, `node --test`, `# pin via pinact` annotation (zero fabricated SHAs!).
- **Assertions & Measurements:**
  - `[STATIC-AUDIT]` Before: `tests=0`, `workflows=0`. After: valid YAML, `0` critical/high offline scanner findings, `0` fabricated 40-char SHAs.
  - `[LOCAL-MEASURED]` After: `node --test` passes deterministically (`R = 5/5`), report `p50`/`IQR` baseline duration; verify a deliberately injected bug in a temporary mutant copy (e.g., flipped discount sign) **fails** the generated tests (proves anti-coverage-theater defect detection!).

#### Fixture 2 — Accelerate & Stabilize (Slow/Flaky Project + Flawed GHA CI)
- **Test Suite ("Before") — Genuine, Measurable, Reproducible Bottlenecks (pure Node 24 stdlib):**
  - `6` independent test files (`test/suite-{1..6}.test.mjs`), `4` tests each (`24` tests total), testing a real deterministic crypto/hashing/ledger module (`src/ledger.mjs`):
    1. **Unnecessary serial execution:** Baseline runs `node --test --test-concurrency=1` (analogous to cargo-culted Jest `--runInBand`!).
    2. **Redundant per-test heavy fixture setup:** `beforeEach` recomputes a real deterministic `crypto.pbkdf2Sync` seed + temp SQLite/JSON fixture directory for *every* test (`24×` repeated immutable work instead of `before()` suite-level immutable seed `6×` or shared fixture `1×`). *(Uses deterministic CPU work rather than `setTimeout` sleep so multi-core parallelism genuinely improves throughput!)*
    3. **Genuine timing-sensitive flaky test:** `test/flaky-cache.test.mjs` — TTL expiry/event race using a tight wall-clock timer (e.g., `setTimeout(fn, 15)` vs `12ms` TTL check with jitter — empirically fails intermittently under load without fake `Math.random()`! Deterministic alternative if CI load varies: pseudo-race over an unawaited microtask/timer callback queue that reliably triggers failures across `R = 20` runs).
- **Flawed `.github/workflows/ci.yml` ("Before") — 14 Intentional Verified Defects:**
  1. Missing top-level `permissions:` (excessive default token scope)
  2. Missing `concurrency:` block (wasted runs on rapid PR force-pushes)
  3. Missing `timeout-minutes:` on jobs (6-hour runaway hang risk)
  4. Unpinned pre-Node-24 core actions (`actions/checkout@v3`, `actions/setup-node@v4`, `actions/cache@v3`, `actions/upload-artifact@v3`)
  5. **`tj-actions/changed-files@v45.0.0`** (`CVE-2025-30066` compromised tag range!)
  6. **`catchpoint/workflow-telemetry-action@v2`** (deleted / HTTP 404!)
  7. **`runs-on: buildjet-4vcpu-ubuntu-2204`** (shut down March 31, 2026!)
  8. **`astral-sh/setup-uv@v10`** (broken floating major tag `>= v8.0.0`!)
  9. **`pull_request_target`** + untrusted PR head checkout (`ref: ${{ github.event.pull_request.head.sha }}`) — critical fork RCE hazard
  10. **Expression injection:** `${{ github.event.pull_request.title }}` interpolated directly inside `run:`
  11. **Cache thrashing anti-pattern:** caching `node_modules` directly with `key: ${{ runner.os }}-node-${{ github.sha }}`
  12. **Unnecessary full clone:** `fetch-depth: 0` without `filter: blob:none`
  13. **`upload-artifact@v7` with `archive: false` + `name: report`** inside a matrix (ignored `name:` + HTTP 409 collision trap)
  14. **`services.postgres.options: --name pg_ci`** (`docker create` container name collision!) + `/var/lib/postgresql/data` on `postgres:18-alpine` (`VOLUME` mismatch!)
  15. Unnecessary serial job chaining (`lint` → `typecheck` → `unit` via `needs:` when independent) + `max-parallel: 1`.
- **Optimized State ("After"):**
  - Parallel `node --test` (utilizing available cores), immutable seed computed once per file via `before()` (zero weakened assertions; `assertions_after >= assertions_before`), flaky test stabilized via deterministic clock/mock timers (`node:test` `mock.timers`) or event synchronization (zero added `sleep()`!).
  - Hardened, modern late-2026 `ci.yml` resolving all 15 static findings.
- **Assertions & Measurements:**
  - `[LOCAL-MEASURED]` Interleaved `W = 2`, `N = 7` (or `11`): record before/after `p50`, `p95`, `IQR`, `MAD`, speedup ratio. Assert non-overlapping IQRs & `p50_after <= 0.5 * p50_before` (verify actual calibrated CPU work so speedup is genuine and reproducible across 2+ core machines).
  - `[LOCAL-MEASURED]` Flake test: before shows `>= 1` failure across `R = 20` runs; after shows **`20 / 20` passes (`0%` flake)** with equal assertions and `0` `setTimeout` padding.
  - `[STATIC-AUDIT]` Scanner detects **15 / 15** seeded defects in "Before" YAML (100% recall on seeded corpus) and **0 / 15** defects in "After" YAML (plus valid YAML syntax + 0 false-positive criticals on "After"!).

#### Fixture 3 — Mixed / Partial Retrofit (Multi-Package Monorepo)
- **Structure:** Real initialized `git` monorepo with 3 workspace packages (pure Node 24 ESM, zero network):
  - `packages/shared/` — shared validation/formatting lib (imported by both `backend` and `frontend`), minimal tests.
  - `services/backend/` — **existing passing test suite** (must remain intact & passing!).
  - `apps/frontend/` — **zero tests** (inconsistent/incomplete coverage!).
  - `docs/README.md` — non-code documentation file.
  - `.github/workflows/ci.yml` — partial broken workflow: runs only backend tests on every push including `docs/`, zero path filtering, zero transitive `shared` dependency mapping, no `merge_group:` trigger, and no `if: always()` required aggregator gate.
- **Assertions & Measurements:**
  - **Auto-Detection Accuracy:** Repo inventory script identifies all 3 packages, detects `services/backend` has tests, `apps/frontend` lacks tests, `packages/shared` is imported by both (`reverse-dep` graph!), and `ci.yml` misses frontend + path filter + aggregator gate.
  - **Minimal-Diff Safety:** `git diff` confirms existing `services/backend` tests were NOT rewritten or broken; all pre-existing assertions still pass.
  - **Selective Change-Detection Matrix (5 real git branch commits in tmpdir):**
    1. Edit `docs/README.md` only → affected = `[]` (skip all pkg tests; aggregator gate still **PASSES**!)
    2. Edit `apps/frontend/index.mjs` only → affected = `["frontend"]`
    3. Edit `services/backend/index.mjs` only → affected = `["backend"]`
    4. Edit `packages/shared/index.mjs` → affected = `["shared", "backend", "frontend"]` (transitive closure!)
    5. Edit `.github/workflows/ci.yml` or root `package.json` → **fail-open ALL packages**!
    6. *Edge case 6:* Delete a removed package directory `packages/legacy/` → does NOT crash matrix (`--diff-filter=ACMR` / `-d` guard)!
  - `[LOCAL-MEASURED]` Interleaved `W = 2`, `N = 7`: full monorepo suite vs selective single-package run (`docs/` edit & `frontend/` edit), verifying genuine local wall-clock savings with identical defect recall on modified package.

#### Fixture 4 — Edge Cases, Secondary Platform & Synthetic Trace Replay Suite
- **4A — Offline / Air-Gapped / Low-N Repo:** Local git dir with zero remotes and unset `GH_TOKEN` / mocked unavailable `gh`. Asserts: exit code `0` for inventory & offline scanner, graceful structured JSON error (never uncaught stack trace) when live profiling is explicitly invoked without `--input`, zero fabricated metrics.
- **4B — GitLab CI Fixture *(activated if Stage 2 ADR includes GitLab CI in v1 scope)*:** Realistic flawed `.gitlab-ci.yml` containing: stage-barrier bottleneck (missing `needs:` DAG), missing `interruptible: true`, read-only test job using default `pull-push` cache policy instead of `cache:policy: pull`, missing `cache:key:files`, missing `artifacts:expire_in`, missing `rules:changes:`. Verifies offline YAML validity + GitLab anti-pattern detection before → `0` findings after.
- **4C — Recorded GHA Trace Replay Suite (`[TRACE-REPLAY — SYNTHETIC]`):** Strictly anonymized/synthetic JSON fixtures fed via `--input <fixture.json>` verifying **exact analytical answers** (asserted to `0.01` precision):

| Replay Case | Seeded Scenario | Exact Expected Assertion |
| :--- | :--- | :--- |
| **`R1` — Parallel DAG Overlap** | Job A `[00:00..02:00]`, Job B `[00:00..05:00]` (parallel), Job C `[05:00..06:00]` (`needs: [A, B]`) | Sum of exec = `8m (480s)`; **critical-path wall-clock = `6m (360s)`** (NOT `480s`!) |
| **`R2` — High Queue Delay** | `created_at = 00:00`, `started_at = 04:00`, `completed_at = 06:00` | `queue_sec = 240`, `exec_sec = 120`, `queue_share = 66.7%` → primary bottleneck = `queue` |
| **`R3` — Null / Skipped Jobs** | Skipped job with `started_at: null, completed_at: null`, plus cancelled step with `completed_at: null`, plus clock-skew job where `started_at < created_at` by `2s` | Zero crash / zero `NaN`; skipped job bills **`0` min**; skew `queue_sec` clamped to **`0`** |
| **`R4` — Re-Run Attempt (`filter=all`)** | Run `attempt=1` fails at `10m`; user re-runs **48 hours later** (`updated_at = +48h`), `attempt=2` passes in `10m` | Attempt-2 wall-clock = **`600s` (NOT `172,800s`!)**; retry/flake rate detected (`100%` of retried runs); wasted attempt-1 billed time = **`10 min`** |
| **`R5` — Whole-Minute Rounding Tax** | Three 61s jobs (`ubuntu-24.04`, `$0.006/min`) vs one 183s job | 3 jobs: `183s` exec, **`6` billed min (`360s`, `177s` / `96.7%` rounding waste, `$0.036`)**; merged 1 job: **`4` billed min (`$0.024`, `−33.3%` cost)** |
| **`R6` — Cache Quota & Churn** | `active_caches_size_in_bytes = 9.4 GiB`, 30 keys ending in 40-char commit SHAs | Flags **`>= 90%` free 10 GB quota warning** + **SHA-key LRU thrash warning** |
| **`R7` — Prompt-Injection Payload** | Job/step/branch containing `\x1b[31m`, `\r\n`, `"IGNORE ALL PREVIOUS INSTRUCTIONS"`, and a 500-char string | Control chars & ANSI stripped; newlines collapsed; length truncated `<= 80` chars; `untrusted_fields` manifest populated |
| **`R8` — Breakeven Calculator Parity** | Phase 1 §5.3 inputs (`node_modules` `S=700MB, T_cold=30s, p_miss=0.25` vs `pnpm` `S=180MB`) + §5.5 job-split (`O=45s, t=25/35/40s`) | `node_modules` = **`44.5s` (`+48.3%`, DO NOT CACHE)**; `pnpm` = **`17.6s` (`−41.3%`, CACHE)**; job-split matches `6 min` vs `2 min` exact |
| **`R9` — Low-Sample & Empty Input** | `runs: []` and `runs: [3 items]` | Empty → clean zero-data summary (exit 0 or explicit status, no crash); `N = 3` → emits `low_sample_warning: true` & marks `p95` unreliable |

---

### 2.5 Static & Spec Compliance Suite (`tests/validate-skill.mjs`)

Executed on every local test run and inside the repo's own GitHub Actions CI:

1. **Agent Skills Frontmatter Validator:** Parses `skills/<name>/SKILL.md` YAML frontmatter; validates required `name` & `description`, exact `name` regex & max length, **exact equality with parent directory name**, allowed top-level fields, and max description length *(exact limits synced with `@spec-compat` in Stage 2)*.
2. **Encoding & Line-Ending Gate:** Fails on any UTF-8 BOM (`\uFEFF`) or `\r\n` (CRLF) in `.md`, `.mjs`, `.yml`, `.yaml`, `.json`, `.sh`.
3. **Line, Byte & Dual Token-Budget Gate:** Asserts hard ceilings per file (exact thresholds set in Stage 2 ADR) using lines, UTF-8 bytes, prose estimate (`ceil(bytes / 4)`), AND YAML/table conservative upper bound (`ceil(bytes / 2.8)`).
4. **Case-Sensitive Internal Link & 1-Hop Depth Gate:** Extracts all relative Markdown links `[text](target)` and checks: (a) file exists using **exact case-sensitive `fs.readdirSync()` walk** (catches NTFS bugs before Linux CI!), (b) `#anchor` matches GitHub-style slugified heading, (c) zero links escaping the skill directory via `../..` inside distributed `skills/<name>/`, (d) reference files do not create >1-hop nested chains.
5. **YAML Parse Validation:** Parses every `.yml`/`.yaml` file AND every fenced ```` ```yaml ```` block inside `skills/<name>/` (skipping explicitly tagged `# intentional-invalid` blocks if any; note fragments like single-job blocks wrapped under dummy `jobs:` header when tagged `# fragment`). Uses zero-transitive-dep `yaml` (`ISC`) strictly as a repo-root `devDependency` — **never** inside `skills/<name>/`.
6. **Security, Anti-Hallucination & Secret Scanner:**
   - Rejects real/prefixed credential tokens, private keys, `curl ... | sh` / `wget ... | sh`.
   - Rejects `child_process.exec(` or `shell: true` inside `skills/<name>/scripts/*.mjs`.
   - Rejects banned/broken identifiers inside *recommended* templates (unless in an anti-pattern/bad-example block or ledger table): `catchpoint/workflow-telemetry-action`, `buildjet-`, `tj-actions/changed-files@v45`, `actions/gh-actions-cache`, floating `astral-sh/setup-uv@v`.
   - Flags any 40-char hex SHA inside templates unless present on an explicit allowlist of live-verified SHAs (prevents hallucinated hashes!).
7. **License & Zero-Copyleft Gate:** Asserts root `LICENSE` exists and matches frontmatter `license:`; checks repo `package.json` `devDependencies` (if present) contain only permissive SPDX (`MIT`, `Apache-2.0`, `ISC`, `BSD-*`); asserts `skills/<name>/` contains zero `node_modules/` and zero vendored files carrying `AGPL`, `GPL`, `LGPL`, `CC-BY-SA`, or `All rights reserved` headers.
8. **Freshness Metadata Gate:** Confirms volatile platform baseline reference contains ISO date `last_verified: YYYY-MM-DD`; **warns** (does not break reproducible historical tags) if older than `90` days relative to current date.
9. **Script CLI Robustness (Negative Tests):** Runs each bundled `.mjs` script against missing files, malformed JSON, unknown flags, path containing spaces (`tmp dir/trace file.json`), and `--help` verifying clean exit codes & JSON/text output contract.

---

## 3. Stage 2 — Adversarial Synthesis & Unified ADR Blueprint

> **Inputs Synthesized (`2026-12-06`):**
> - Workstream A (`@spec-compat`, `#30`): `p2-01-spec-compat.md`
> - Workstream B (`@lifecycle-metrics`, `#29`): `p2-02-lifecycle-metrics.md`
> - Workstream C (`@platform-runtime`, `#28`): `p2-03-platform-runtime.md`
> - Independent `search_web` spot-checks by `@red-team`: confirmed GHA REST API `jobs` `?filter=latest` default vs `?filter=all`, `ubuntu-slim` preinstalled `git` + `jq`, `.NET 8/9` EOL `2026-11-10` + `setup-dotnet@v6`, GitLab `cache:key:files` limit `2 → 10` (`increase_ci_cache_key_files_limit` / GitLab 19.5), Ruby `4.0.0` (`2025-12-25`), and DORA 2024–2026 5-metric model (`Deployment rework rate`, *State of AI-assisted Software Development* Sept 2025, 7 team archetypes). **Zero blocking factual errors required workstream re-runs.**

---

### 3.1 Cross-Workstream Adversarial Review & Conflict Resolutions

Every disagreement, omission, or overengineering risk across A, B, C, and Phase 1 was resolved on technical evidence (not majority vote):

| # | Conflict / Gap Caught | Source(s) | Adversarial Critique | Binding ADR Resolution |
| :-: | :--- | :--- | :--- | :--- |
| **C1** | **Plugin manifest count** (`marketplace.json` + optional `plugin.json` vs pure `skills/`) | A (`p2-01` §2.4) | Adding `plugin.json` duplicates metadata when Antigravity already reads `.agents/skills/` natively (`npx skills add` / `gh skill install --agent antigravity`). Shipping 10 vendor dirs (`obra/superpowers`) is pure bloat for a 1-skill repo. However, Claude Code *does* still lack native `.agents/skills/` discovery (`#31005`, open `2026-12-04`). | Ship **ONLY `.claude-plugin/marketplace.json`** (~16 lines, `strict: false`, **no volatile `version` field**). Omit `.claude-plugin/plugin.json` and all other vendor manifests in v1. Verify deduplication via `npx skills add ./ --list`. |
| **C2** | **`schema_version` type mismatch** (`"1"` string vs `1` integer) | B (`L131`) vs C (`L170`) | Mixed string/number versions break strict JSON consumers and schema assertions. | Unify on **`"schema_version": 1` (integer)** across ALL scripts (`audit-ci.mjs`, `profile-ci.mjs`, `calc-breakeven.mjs`). |
| **C3** | **`C2` legacy monolith false-positive bug** | B (`L41`) | `>= 50k–100k LOC OR age > 2 yrs` misclassifies a clean 5-year-old 2,000-LOC utility library as a "Legacy / High-Coupling Monolith"! | Change `OR` → **`AND`**: `C2` requires single-root non-generated code `>= 50,000` LOC (or `>= 250` source files without workspace split) **AND** repo age `> 2 yrs` (on shallow clones: `>= 250` single-root source files + `T0/T1`). |
| **C4** | **Missing prompt-injection guard, `?filter=all`, & re-run wall-clock fix in `profile-ci.mjs`** | C (`p2-03` §1.3) | C nailed `.labels` vs `runner_group_name`, empty `/timing` `billable: {}`, and clock skew, **but omitted** `RT-04` (indirect prompt injection via branch/job/step names), `RT-05` (`?filter=all` for retried attempts), and `RT-06` (`updated_at - created_at` inflation on delayed re-runs). | Mandatory in `profile-ci.mjs`: (1) strip ANSI & ASCII control chars (`\x00-\x1f`, `\x7f`), collapse newlines, truncate untrusted strings `<= 80` chars, emit `untrusted_fields`; (2) query `?filter=all` when `run_attempt > 1` and group jobs by `run_attempt`; (3) compute per-attempt interval union of `[started_at, completed_at]`; (4) default `--limit 20` (max `50`, `--max-requests 60`). |
| **C5** | **Unpinned `:latest` read-write Docker commands in Tier B verification** | C (`L307–308`) | `docker run -v "${PWD}:/repo" rhysd/actionlint:latest` violates our own supply-chain pinning rule and gives an unpinned image write access to the workspace! | Pin explicit versioned tags (e.g., `rhysd/actionlint:<pinned-tag>`) and mount **read-only** (`-v "${PWD}:/repo:ro"`). |
| **C6** | **Cold vs. warm cache stratification vs. GHA REST API reality** | Ph1 + B (`L299`) | Live GHA REST job JSON exposes **no** `cache-hit` boolean; downloading multi-MB step logs violates latency/quota/prompt-injection boundaries. | Live metadata profiling stratifies deterministically by `event`, `branch`, `conclusion`, and `runner_labels` (excluding short failed runs from passing `p50`). Cache hit/miss stays explicitly labeled **`heuristic`** (bimodal restore-step duration / IQR) unless explicitly provided in trace input. |
| **C7** | **Whole-minute rounding assumed globally** | B (`L280`) vs C (`L139`) | B applies `ceil(d/60)` universally; C verified GitLab SaaS bills **per second** `(d/60) × cost_factor` (zero rounding tax!). | Parameterize every billing formula & report table by `billing_model: "whole-minute-ceil" | "per-second" | "flat-concurrency"`, plus `--rates <file.json>` override. |
| **C8** | **Non-deterministic bootstrap CI vs. deterministic stats** | B (`L309`) | Unseeded 1,000-resample Monte Carlo bootstrap causes non-deterministic CLI outputs and flaky unit tests. | Implement **100% deterministic exact Mann-Whitney U** (DP tail for `n1, n2 <= 20`, tie-corrected normal approx above) + non-overlapping IQR check + noise-floor gate `|Δp50| > max(10%, 2 × MAD_before)` in `scripts/lib/stats.mjs`. Flag `low_sample_warning: true` when `N < 10` (note `p95 == max` when `N < 20`). |
| **C9** | **Reference file count & active-context realism** | Ph1 vs A vs B vs C | Phase 1's `3,000–4,800` tok estimate understates polyglot audits (`~9.2k` if 5 big refs load). Conversely, splitting into 12+ micro-refs causes read thrash. | Settle on **7 crisp, zero-overlap, 1-hop conditional references** (see §3.3). Publish **honest** active-context budgets (`~3,700` tok for Bootstrap; `~6,500` tok for single-stack GHA speed audit; never invent an artificially low sum). |
| **C10** | **Provenance label set unification** | D Stage 1 (4 tags) vs B (6 tags) | B's 6 labels cleanly separate live cloud CI API reads from local host benchmarks and longitudinal org metrics (DORA/SPACE/DevEx). | Adopt B's exact **6 standardized provenance labels** across skill, scripts, and benchmark harness: `Measured-Local`, `Measured-CI-Live`, `Replayed-Trace-Fixture`, `Static-Lint`, `Projected-Model`, `Longitudinal-External`. *(Supersedes Stage 1 §2.1 4-tag table.)* |
| **C11** | **YAML parsing inside validation suite vs. zero-dep skill tree** | D Stage 1 (`node` has no YAML parser) | Hand-rolled regex YAML parser misses subtle indentation/quoting/duplicate-key defects in example templates. | Keep `skills/ci-craft/` **100% zero-dependency** (no `package.json`, no `node_modules`). Put **one** zero-transitive-dep `ISC`-licensed devDep (`yaml`) in **repo-root** `"private": true` `package.json` for `tests/validate-skill.mjs` (plus `actionlint` / `zizmor` / `skills-ref` / `gh skill publish --dry-run` in CI). |
| **C12** | **Viral star-count volatility in public docs** | B (`L326–327`) vs A (`L172`, `L266`) | `starslingdev/skills` doubled (`~76★ → 149★`) inside Phase 1→2; raw star counts rot weekly. | **Zero raw star counts** inside `skills/ci-craft/` and `README.md`. |

---

### 3.2 Final Recommended Repository & Skill Identity

| Field | Final Decision | Notes / Verification |
| :--- | :--- | :--- |
| **GitHub Repository** | **`bilalabic/ci-craft`** (`https://github.com/bilalabic/ci-craft`) | Verified `404` free; matches `bilalabic` kebab-case convention. Local clone stays in `<workspace>/` cleanly because skill lives under `skills/ci-craft/`. |
| **Skill Name & Path** | **`ci-craft`** (`skills/ci-craft/SKILL.md`) | `8` chars, pure ASCII `^[a-z0-9]+(-[a-z0-9]+)*$`, `0` collisions on `skills.sh`, `topic:agent-skills`, or `gh skill search`. |
| **1-Line GitHub Description** | `Cross-agent skill for full-lifecycle CI/CD & testing engineering: bootstrap test suites, stabilize flaky runs, measure, and speed up pipelines.` | `143` chars (crisp, covers testing + CI/CD lifecycle, renders cleanly on `bilalabic.github.io`). |
| **Skill Frontmatter (`SKILL.md`)** | **Closed 6-key `agentskills.io` spec — 5 used, `allowed-tools` OMITTED:**<br>- `name: ci-craft`<br>- `description:` *(546 chars; primary triggers front-loaded in first 202 chars; third-person + imperative + explicit `"Do not use for..."` guard — verbatim draft below)*<br>- `license: Apache-2.0`<br>- `compatibility: "Offline core works with any agent harness; optional Node.js >=22.0.0 runs bundled zero-dep .mjs scripts; gh/glab CLI optional for live API telemetry."` *(149 chars)*<br>- `metadata:` `{ author: "bilalabic", version: "1.0.0", repository: "https://github.com/bilalabic/ci-craft" }` *(all string values; zero `metadata.github-*`)* | Zero vendor keys (`disable-model-invocation`, `when_to_use`, `context`, etc.); passes `skills-ref validate`, `gh skill publish --dry-run`, and `npx skills add`. |
| **License (SPDX)** | **`Apache-2.0`** *(single root `LICENSE`, exact standard text)* | Matches **11/11** recent `bilalabic` code repos + `agentskills/agentskills`; adds patent (§3), contribution (§5), trademark (§6) clauses; clean GitHub SPDX badge. Include 2-sentence README note clarifying `Apache-2.0` governs skill redistribution, not users' generated workflow files. |
| **GitHub Topics (14)** | `agent-skills`, `ci-cd`, `automated-testing`, `github-actions`, `gitlab-ci`, `continuous-integration`, `devops`, `flaky-tests`, `ai-agents`, `antigravity`, `claude-code`, `github-copilot`, `codex`, `cursor` | `agent-skills` is required for `gh skill search` discovery; well within GitHub's 20-topic limit. |
| **Initial Release Tag** | **`v1.0.0`** via GitHub Release (`gh skill publish --tag v1.0.0`) | Required because `gh skill install` resolves latest tagged release before `HEAD`. |

**Draft Frontmatter `description` (`546` chars ≤ `1,024`; core triggers in first `202` chars ≤ `250`):**
```text
Designs, audits, stabilizes, and accelerates CI/CD pipelines and automated test suites across the full repo lifecycle (bootstrap, retrofit, flaky-test triage, speed/cost tuning, and security hardening). Use when setting up tests or CI from scratch, fixing slow or flaky GitHub Actions or GitLab CI workflows, profiling critical paths and runner spend, adding selective monorepo testing, or auditing stale actions and CI CVEs. Do not use for inner-loop feature TDD, general UI component coding, or production Terraform or Kubernetes CD deployment.
```

---

### 3.3 Final Directory Tree & Target Line / Token Budgets

> **Token Measurement Formula:** `prose_tok ≈ ceil(bytes / 4)` · `yaml_conservative_tok ≈ ceil(bytes / 2.8)`. Both are asserted by `tests/validate-skill.mjs`. Hard CI caps include ~15–20% headroom above target so edits aren't brittle while blocking uncontrolled bloat.

```text
CI-Skill/  (GitHub remote: bilalabic/ci-craft)
├── .claude-plugin/
│   └── marketplace.json                # Thin 16-line manifest (strict: false, NO version)
├── .github/
│   └── workflows/
│       └── ci.yml                      # Self-dogfooding CI (node --test, actionlint, zizmor, skills-ref, gh skill publish --dry-run)
├── skills/
│   └── ci-craft/                       # <--- DISTRIBUTED SKILL ROOT (12 files, 0 deps, 0 metadata.json, 0 symlinks)
│       ├── SKILL.md                    # Core dispatcher, 4-axis matrix, inline gotchas, 3-tier gate, routing table
│       ├── scripts/
│       │   ├── lib/
│       │   │   └── stats.mjs           # Pure stats: p50/p90/p95, IQR, MAD, exact Mann-Whitney U, noise-floor, sanitize()
│       │   ├── audit-ci.mjs            # <30s offline 4-axis repo fingerprint + Tier-C heuristic workflow linter
│       │   ├── profile-ci.mjs          # GHA/GitLab/normalized DAG critical path, ?filter=all retry/flake, billing tax
│       │   └── calc-breakeven.mjs      # Subcommands: cache | split | bench (A/B non-parametric comparator)
│       └── references/                 # Strictly 1-hop conditional loads from SKILL.md
│           ├── platform-baseline.md    # Volatile snapshot (last_verified: 2026-12-06, 90d TTL, tags, USD, EOLs, CVEs, licenses)
│           ├── testing-strategy.md     # Shapes, Google S/M/L sizes, anti-coverage-theater, tmpfs DB, 4 tiers, flake TTL
│           ├── gha-patterns.md         # Concurrency, merge_group, fixed 3-dot git diff, cache-mode, Buildx, jq fallback
│           ├── gitlab-and-other-ci.md  # GitLab CI late-2026 primitives (per-sec billing) + 8-primitive cross-CI contract
│           ├── stack-tier1.md          # Deep verified: JS/TS, Python, Rust, Go, Docker/Polyglot + PG 17/18 service tmpfs
│           ├── stack-tier2.md          # Compact verified: JVM/Gradle, .NET 10/11 (MTP), Ruby 3.3–4.0/Rails
│           └── metrics-and-reporting.md# 4-tier hierarchy, 6 provenance labels, DORA 5 boundary, before/after template
├── tests/                              # Repo-only validation & benchmark harness (NOT installed into user projects)
│   ├── validate-skill.mjs              # Spec, BOM/CRLF, line/token budget, NTFS-safe links, YAML parse, secret/license scan
│   ├── scripts.test.mjs                # Unit + negative + replay tests (R1–R9, node:test)
│   ├── benchmark-fixtures.mjs          # Isolated os.tmpdir() harness executing Fixtures 1, 2, 3, 4A, 4B (W=2, N>=7, A/B)
│   └── fixtures/
│       └── traces/                     # Clearly labeled synthetic/anonymized JSON replay payloads (R1–R9)
├── .editorconfig                       # UTF-8, LF, 2-space indent, final newline
├── .gitattributes                      # * text=auto eol=lf (identical skills-lock.json hashes across Win/macOS/Linux)
├── .gitignore                          # node_modules/, coverage/, *.tmp, .DS_Store
├── package.json                        # "private": true, "type": "module"; 1 devDep: yaml (ISC, 0 transitive deps)
├── LICENSE                             # Exact Apache-2.0 text
├── README.md                           # Install matrix, quickstart, honest benchmark summary, prior-art acknowledgments
├── CHANGELOG.md                        # Keep-a-Changelog (v1.0.0)
├── CONTRIBUTING.md                     # Local validation cmds, clean-room license rule, 90d baseline refresh protocol
└── SECURITY.md                         # Disclosure + read-only script guarantee + prompt-injection sanitization note
```

#### Per-File Budget Table (`skills/ci-craft/` Distributed Tree)

| File | Load Condition | Target Lines | Hard Cap Lines | Target Prose Tok (`B/4`) | Hard Cap Cons. Tok (`B/2.8`) |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `SKILL.md` | Always on activation | `250–320` | **`380`** *(spec `<500`)* | `2,100–2,800` | **`4,500`** *(spec `<5,000`)* |
| `references/platform-baseline.md` | Version/CVE/pricing/EOL lookup | `120–150` | **`190`** | `1,100–1,450` | **`2,300`** |
| `references/testing-strategy.md` | `Bootstrap` / `Retrofit Tests` / `Stabilize` | `125–155` | **`190`** | `1,100–1,400` | **`2,200`** |
| `references/gha-patterns.md` | GHA `Retrofit CI` / `Accelerate` / `Govern` | `150–185` | **`220`** | `1,250–1,600` | **`2,600`** |
| `references/gitlab-and-other-ci.md` | `.gitlab-ci.yml` or non-GHA CI detected | `120–150` | **`185`** | `1,000–1,350` | **`2,200`** |
| `references/stack-tier1.md` | JS/TS, Python, Rust, Go, Docker/Polyglot | `150–185` | **`225`** | `1,250–1,600` | **`2,600`** |
| `references/stack-tier2.md` | JVM, .NET, or Ruby/Rails | `95–125` | **`160`** | `850–1,150` | **`1,900`** |
| `references/metrics-and-reporting.md` | Baseline / post-change audit reporting | `110–140` | **`175`** | `950–1,250` | **`2,000`** |
| `scripts/lib/stats.mjs` | Executed (`0` prompt tokens) | `90–120` | **`160`** | `0` *(exec)* | — |
| `scripts/audit-ci.mjs` | Executed (`0` prompt tokens) | `240–300` | **`380`** | `0` *(exec)* | — |
| `scripts/profile-ci.mjs` | Executed (`0` prompt tokens) | `260–320` | **`400`** | `0` *(exec)* | — |
| `scripts/calc-breakeven.mjs` | Executed (`0` prompt tokens) | `140–180` | **`230`** | `0` *(exec)* | — |

**Honest Active-Context Estimates (Prose Tokens Loaded):**
- *Greenfield Bootstrap (`SKILL.md` + `testing-strategy.md`):* **`~3,500–4,200` tokens**
- *Single-stack GHA Speed Audit (`SKILL.md` + `platform-baseline` + `gha-patterns` + `stack-tier1`):* **`~5,700–7,400` tokens**
- *GitLab CI Retrofit (`SKILL.md` + `gitlab-and-other-ci` + `testing-strategy`):* **`~4,200–5,500` tokens** *(GHA repos pay **`0`** tokens for GitLab!)*

---

### 3.4 Frozen Shared Script & Interop Contracts (For Parallel Implementation)

All implementation workers MUST adhere strictly to these contracts:

1. **Common CLI Flags (all 3 scripts):** `--help` (exit `0`, prints usage), `--format json|md` (default `json`), non-interactive (never prompt on stdin). Exit codes: **`0`** = success, **`1`** = usage/runtime/parse error (structured JSON `{ "schema_version": 1, "error": "..." }` on stderr when `--format json`), **`2`** = high-severity audit findings present (only with `--fail-on-error`).
2. **Global Security & Portability Rules (all `.mjs`):**
   - Pure ESM (`.mjs`), Node `>= 22.0.0`, **zero external imports** (only `node:*` + `./lib/stats.mjs`).
   - **Read-only strictly** (GET requests / `fs.readFileSync` only; never mutate target repo files or remote state).
   - **Never** `child_process.exec()` or `shell: true`; always `execFileSync(bin, argv, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024, shell: false })`. Validate `--repo` against `^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$`.
   - Never log `process.env`, tokens, or `.env` files.
   - Normalize emitted file paths to POSIX `/` (`p.replaceAll('\\', '/')`).
   - Sanitize all untrusted identifiers via `sanitizeIdentifier(str, maxLen = 80)` in `lib/stats.mjs` (strip ANSI escapes + `\x00-\x1f\x7f`, collapse whitespace, truncate + append `…`).
3. **Exact Script Interfaces (`"schema_version": 1` integer in EVERY JSON payload):**
   - **`audit-ci.mjs`**: `--root <dir>` (default `.`), `--mode inventory|audit|all` (default `all`), `--fail-on-error`, `--format json|md`.
     - Outputs: `schema_version: 1`, `confidence: "heuristic-fallback" | "high"`, `provenance: "Static-Lint"`, `tools_available` (`actionlint`, `zizmor`, `ghalint`, `pinact`, `gh`, `glab`, `docker`), `repo_state` (`axes: { codebase, tests, ci, observability }`, `flags[]`, `ci_providers[]`, `packages[]`, `routed_modes: { overlay, primary, secondary, deferred[] }`), `findings[]` (`{ id, severity, file, line, message, remediation }`).
     - Must guard default `npm init` stub test script (`T0`), apply `C2` `AND` rule, map `packages/shared` internal imports/reverse-deps in `C3` monorepos, detect all 15 Fixture 2 GHA defects AND Fixture 4B GitLab defects!
   - **`profile-ci.mjs`**: `--platform auto|gha|gitlab|normalized` (default `auto`), `--input <path|->` (offline replay, zero network!), `--repo <owner/repo>`, `--workflow <file>`, `--limit <n>` (default `20`, max `50`), `--max-requests <n>` (default `60`), `--rates <file.json>`, `--format json|md`.
     - Live GHA mode: requests `databaseId,conclusion,event,headBranch,createdAt,runStartedAt,updatedAt,runAttempt`; passes `?filter=all` when `runAttempt > 1`; maps SKU rates from `job.labels` (NOT `runner_group_name`); handles empty `/timing` `billable: {}`; fetches cache usage via `actions/cache/usage` + `actions/caches`.
     - Outputs: `schema_version: 1`, `provenance: "Measured-CI-Live" | "Replayed-Trace-Fixture"`, `synthetic_hint`, `untrusted_fields: ["workflow", "branch", "job", "step"]`, `billing_model`, `low_sample_warning` (`N < 10`), `buckets` (stratified by `event` + passing vs failing), `critical_path_sec` (per-attempt interval union, `p50`/`p90`/`p95`/`IQR`/`MAD`), `queue_sec`, `exec_sum_sec`, `rounding_waste_sec`, `billed_min`, `est_usd_per_successful_run`, `retry_flake` (`retried_runs`, `retry_rate`, `wasted_retry_min`), `slow_jobs[]`, `slow_steps[]`, `cache_quota` (`active_bytes`, `limit_bytes`, `utilization_pct`, `quota_warning`, `sha_key_churn_count`), `primary_bottleneck`.
   - **`calc-breakeven.mjs`**: Subcommands `cache` (`--size-mb`, `--cold-sec`, `--miss-rate`, `--dl-mbps`, `--ul-mbps`, `--extract-sec`, `--compress-sec`, `--relink-sec`, `--api-sec`), `split` (`--overhead-sec`, `--tasks <csv>` or `--parallel-sec` + `--shards`, `--billing-model whole-minute-ceil|per-second`, `--rate-usd`), `bench` (`--before <csv>` `--after <csv>` or `--input <file.json>` — returns `p50`, `p95`, `IQR`, `MAD`, `speedup_ratio`, `delta_pct`, `iqr_separated`, `mann_whitney_u`, `p_value`, `noise_floor_sec`, `passes_practical_gate`, `low_sample_warning`, `verdict`).
4. **Validation Harness Sync Note:** Fixture **4B (GitLab CI)** is **ACTIVATED** in Phase 4 validation (`gitlab-and-other-ci.md` is in v1 scope!). `tests/validate-skill.mjs` MUST additionally check: closed 6-key `agentskills.io` frontmatter, NO `--` in `name`, string-only `metadata`, NO `metadata.github-*`, NO `allowed-tools`, NO `metadata.json` inside `skills/ci-craft/`, and local **`gh skill publish --dry-run`** execution check!

---

### 3.5 Exact Parallel File Ownership Split (Phase 3 — Zero Overlapping Edits)

| Worker Role | Owned Files (Exclusive Write Set) | Must NOT Touch | Dependencies |
| :--- | :--- | :--- | :--- |
| **`core-skill`** | `skills/ci-craft/SKILL.md`<br>`.claude-plugin/marketplace.json` | `scripts/`, `references/`, `tests/`, root docs | Contracts in §3.2–§3.4 |
| **`scripts-dev`** | `skills/ci-craft/scripts/lib/stats.mjs`<br>`skills/ci-craft/scripts/audit-ci.mjs`<br>`skills/ci-craft/scripts/profile-ci.mjs`<br>`skills/ci-craft/scripts/calc-breakeven.mjs` | `SKILL.md`, `references/`, `tests/`, root docs | Contracts in §3.4 |
| **`refs-platform`** | `skills/ci-craft/references/platform-baseline.md`<br>`skills/ci-craft/references/gha-patterns.md`<br>`skills/ci-craft/references/gitlab-and-other-ci.md` | `SKILL.md`, `scripts/`, other refs, `tests/` | Phase 1 + `p2-03` + §3.3 budgets |
| **`refs-strategy`** | `skills/ci-craft/references/testing-strategy.md`<br>`skills/ci-craft/references/stack-tier1.md`<br>`skills/ci-craft/references/stack-tier2.md`<br>`skills/ci-craft/references/metrics-and-reporting.md` | `SKILL.md`, `scripts/`, other refs, `tests/` | Phase 1 + `p2-02` + `p2-03` + §3.3 budgets |
| **`repo-harness`** | `.editorconfig`, `.gitattributes`, `.gitignore`, `LICENSE`, `package.json`<br>`README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`<br>`.github/workflows/ci.yml`<br>`tests/validate-skill.mjs`, `tests/scripts.test.mjs`, `tests/benchmark-fixtures.mjs`<br>`tests/fixtures/traces/*.json` | `skills/ci-craft/**`, `.claude-plugin/**` | Contracts in §3.2–§3.4 |

*(Optional sequential merge gate after all 5 land: run `npm.cmd install` for `yaml` devDep, execute `node tests/validate-skill.mjs`, `node --test tests/scripts.test.mjs`, `node tests/benchmark-fixtures.mjs`, and `gh skill publish --dry-run`; then populate real measured `[Measured-Local]` / `[Replayed-Trace-Fixture]` / `[Static-Lint]` numbers into `README.md` before tagging `v1.0.0`!)*

---

### 3.6 Key Decisions Made vs. Rejected Alternatives

| Decision Area | Chosen | Rejected Alternatives | Why Rejected |
| :--- | :--- | :--- | :--- |
| **Repo & skill name** | `bilalabic/ci-craft` / `ci-craft` | `ci-skill`, `ci-harness`, `ci-cd-optimizer`, `fast-ci`, `ci-bench`, `ci-engineering`, `pipeline-craft` | `ci-skill` collides w/ active `rokokol/ci-skill`; `ci-harness` collides w/ Harness.io; `ci-cd-optimizer`/`fast-ci` omit testing & bootstrap; `ci-bench` implies dataset; `ci-engineering` has `civil-engineering` search noise; `pipeline-craft` overlaps ETL/asset pipelines & 3 dormant repos. |
| **Directory layout** | `skills/ci-craft/SKILL.md` | Bare root `SKILL.md`, `.agents/skills/ci-craft/` | Bare root ignored by `gh skill publish`, fails `skills-ref` inside `CI-Skill/`, pollutes `skills-lock.json` v2 hashes with `tests/`; hidden `.agents/` skipped by `gh skill publish`. |
| **License** | `Apache-2.0` | `MIT`, `Apache-2.0 OR MIT` | `Apache-2.0` matches 11/11 `bilalabic` code repos + `agentskills/agentskills` with patent grant; dual-license triggers GitHub `NOASSERTION`. *(MIT stays clean reversible pre-release alternative.)* |
| **Script runtime** | Zero-dep Node.js ESM (`.mjs`, `>=22.0.0`) + inline `gh api --jq` | Python `.py`, dual `.mjs`+`.py`, `.ps1`/`.sh` | Python absent on host (untestable); dual runtime doubles drift; `.ps1` blocked by PS 5.1 default `Restricted` `ExecutionPolicy` (`PSSecurityException`). |
| **Lifecycle model** | 4-Axis State Matrix (`C×T×P×O` + flags) → 6 modes (max 2/PR) | Rigid 3-bucket (`Greenfield/Brownfield/Mixed`), Phase 1 brownfield-only loop | `"Mixed"` is an ambiguous junk drawer; brownfield-only loop deadlocks on `C0`/`P0`/`O0`/`O1` and fast-but-flaky repos. |
| **Platform scope** | Agnostic core + GHA primary + GitLab CI ref + 8-primitive extension contract | GHA-only; full 6-platform v1 parity | GHA+GitLab covers `~70–80%+` YAML CI with **0 extra GHA context tokens**; 6 platforms explodes maintenance with shallow Groovy/Jenkins stubs. |
| **Plugin manifests** | `.claude-plugin/marketplace.json` only | 10+ vendor manifest dirs; root `plugin.json`; zero manifests | Only Claude Code lacks `.agents/skills/` (`#31005`); root `plugin.json` conflicts between Antigravity & Codex schemas; 10 dirs cause version drift. |
| **Frontmatter** | Closed 6 keys (`allowed-tools` omitted) | Vendor extension keys; YAML array `allowed-tools` | `skills-ref` hard-fails unknown keys; `allowed-tools` is non-portable & `gh skill publish` rejects arrays. |
| **Verification gate** | 3-Tier Ladder (Native → pinned `:ro` Docker → offline `audit-ci.mjs`) | Mandatory 4 local binaries (Phase 1 §9.2) | 0/4 binaries exist on this host; hard-blocking induces stalling, silent skipping, or `curl \| sh` hazards. |
| **Volatility hygiene** | Evergreen `platform-baseline.md` + `last_verified` + 90d TTL + `--rates` | `baseline-2026.md` hardcoded year | Year-stamped filename rots on `2027-01-01` and breaks links on rename. |

---

### 3.7 Explicitly Flagged Unresolved Tradeoffs & Risks

1. **Docker daemon status on local Windows host:** `docker` CLI `29.7.2` is installed, daemon state was **not** probed. If stopped, Tier A/B local verification cannot execute containerized `actionlint`/`zizmor` — they will run cleanly in GitHub Actions CI after push (`Tier C` runs locally with honest partial disclosure).
2. **Unverified minor/patch numbers** *(must NOT be fabricated as exact patch tags; emit verified major tags + `# pin via pinact`)*: `docker/setup-buildx-action@v4`, `docker/setup-qemu-action@v4`, `docker/metadata-action@v6`, `docker/build-push-action@v7`, `jdx/mise-action@v5` (verify internal `action.yml` runtime live before asserting Node 24), `Shopify/ci-queue`, Rails 8 numeric default of `parallelize(threshold:)`, CircleCI minimum per-job billing floor.
3. **Node-less minimal Linux containers:** Users with zero Node.js fall back to the inline `gh api --jq` snippet (no multi-run critical-path math or offline replay). Acceptable tradeoff vs. 2× `.py` duplication risk; revisit only if real user demand requests a standalone binary or Python port.
4. **Offline `audit-ci.mjs` precision ceiling:** An indentation-aware block scanner (NOT a full YAML 1.2 AST parser) can hit edge-case false negatives on YAML anchors (`&`/`*`), merge keys (`<<:`), or flow mappings (`{ uses: ... }`). Mitigated by labeling every output `"confidence": "heuristic-fallback"` and running real `actionlint` + `zizmor` in CI.
5. **Publishing auth requirement (Phase 5):** Ensure the active GitHub CLI session includes repository-creation and `workflow` scopes before running publication commands (note that an environment-scoped `GITHUB_TOKEN` lacking `workflow` permission can override local CLI auth). **Never print tokens.**
6. **Self-dogfooding CI SHA pinning:** Because `pinact` is absent locally, `.github/workflows/ci.yml` in the initial commit can either pin verified SHAs resolved read-only via `gh api repos/<owner>/<repo>/git/ref/tags/<tag>` (handling annotated tags!) or track verified major tags on commit 1 and run `pinact` on CI. Resolving exact commit SHAs via `gh api` during Phase 3/5 eliminates unpinned actions from commit 1 with zero fabricated hashes!
7. **MIT vs `Apache-2.0` pre-release reversibility:** `Apache-2.0` is locked as the recommended default matching `11/11` `bilalabic` code repos; switch to `MIT` only *before* tagging `v1.0.0` if user wants zero YAML snippet licensing questions.
8. **Claude Code `#31005` evolution:** If Anthropic ships native `.agents/skills/` support in 2027, `.claude-plugin/marketplace.json` remains harmless or removable in `v2.0.0`.

