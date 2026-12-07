# Contributing to `ci-craft`

Contributions that improve accuracy, cross-platform reliability, test coverage, behavioral evals, or freshness of platform baselines are welcome. Please read these guidelines before opening a pull request.

## Repository Boundaries

- **`skills/ci-craft/` is the distributed skill tree (`16` files).** It must remain **100% zero-dependency** (no `package.json`, no `node_modules/`, no `metadata.json`, no symlinks, no test fixtures, no behavioral evals, no research reports).
- **`tests/`, `evals/`, and root `package.json`** are repository-only development, validation, and evaluation tooling (`"private": true`). Keep `devDependencies` minimal and strictly permissive (`MIT`, `Apache-2.0`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`).
- **Strict file formatting:** UTF-8 **without BOM**, **LF (`\n`)** line endings (including `*.svg`, enforced via `.gitattributes` so `skills-lock.json` v2 SHA-256 hashes match across Windows, macOS, and Linux), 2-space indentation, and a trailing newline.

## Local Validation Commands

Prerequisites: **Node.js `>= 22.0.0`** (CI tests both Node `22` and `24` LTS) and optional **GitHub CLI `gh >= 2.90.0`** for `gh skill publish --dry-run` (executed automatically inside `validate-skill.mjs` Check #11).

> **Windows PowerShell 5.1 note:** Default `ExecutionPolicy` blocks bare `npm`/`npx` (`.ps1` shims). Invoke `npm.cmd`, `npx.cmd`, and `node` directly, and avoid `&&` command chaining in PowerShell 5.1.

```bash
# Install repo-only devDependency (yaml)
npm ci --ignore-scripts

# 1. 13-check validator (spec, encoding/LF incl. SVGs, all MD/HTML links, budgets, YAML,
#    owner/repo@<sha> workflow pins, licenses, gh skill publish --dry-run, SVG XML/Camo,
#    baseline.json & evals/*.json schemas). Pass --skip-gh when running offline.
node tests/validate-skill.mjs

# 2. Self-dogfooding offline workflow audit
node skills/ci-craft/scripts/audit-ci.mjs --root . --mode audit --fail-on-error

# 3. Unit, negative CLI, regression, report-parser, and trace replay tests (R1–R9)
node --test tests/scripts.test.mjs

# 4. Isolated temp-directory fixture benchmarks (default --runs 7 matches CI smoke;
#    pass --runs 11 to reproduce the recorded N=11 snapshot in docs/benchmarks.md)
node tests/benchmark-fixtures.mjs
```

On Windows PowerShell 5.1:

```powershell
npm.cmd ci --ignore-scripts
node tests/validate-skill.mjs
node skills/ci-craft/scripts/audit-ci.mjs --root . --mode audit --fail-on-error
node --test tests/scripts.test.mjs
node tests/benchmark-fixtures.mjs --runs 11
```

Optional release packaging discovery check (run locally whenever modifying `.claude-plugin/marketplace.json`, requires `Node.js >= 22.20`):

```bash
npx skills add ./ --list   # expects: Found 1 skill (ci-craft)
```

Optional Tier-A workflow lint checks (when installed locally):

```bash
actionlint
zizmor --offline --strict-collection .github/workflows
```

## Non-Negotiable Authoring Rules

### 1. Clean-Room `Apache-2.0` Licensing

Every contribution submitted to this repository is licensed under **Apache License 2.0** (see [LICENSE](./LICENSE), §5).

- **Write all prose, YAML templates, and scripts clean-room.**
- **LINK/REFERENCE ONLY — NEVER copy or vendor** code, templates, or prose from:
  - Copyleft / ShareAlike sources (`AGPL-3.0`, `GPL-*`, `LGPL-3.0`, `MPL-2.0`, `CC-BY-SA-4.0`, e.g., `trailofbits/skills`, `oxsecurity/megalinter`, `grafana/shared-workflows`, `Swatinem/rust-cache`, `pytest-rerunfailures`).
  - Source-available or proprietary split-licensed components (`FSL-1.1-ALv2`, proprietary caching add-ons such as `gradle/actions` default cache provider).
  - Repositories **without a root `LICENSE` file** (default all-rights-reserved copyright).
- Always declare the SPDX license explicitly when introducing a new external tool with copyleft, split, or commercial terms inside `references/platform-baseline.md`.

### 2. Zero Raw Volatile Star Counts

**Never** embed raw GitHub star counts (or download badges claiming volatile numbers) inside `skills/ci-craft/`, `docs/`, `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, or `SECURITY.md`. Star counts go stale rapidly and add zero technical signal.

### 3. Honest Benchmarks & Anti-Hallucination

- **Never** fabricate 40-character commit SHAs, benchmark timings, API run histories, or tool pass results.
- Pin commit SHAs inside `.github/workflows/*.yml` strictly from live-verified `gh api` tag dereferencing (handling both lightweight and annotated tags) or `pinact run --verify`. Every non-local `uses:` must be bound as `owner/repo@<40-hex>` in `tests/validate-skill.mjs` Check #8.
- Tag every metric with one of the six canonical provenance labels (`Measured-Local`, `Measured-CI-Live`, `Replayed-Trace-Fixture`, `Static-Lint`, `Projected-Model`, `Longitudinal-External`).
- **Keep bundled scripts strictly read-only** (`GET` API reads and bounded local file reads only; never `child_process.exec()` or `shell: true`).
- **Never commit real or realistic-prefix credentials** in tests, docs, or fixtures. Construct secret-scanner negative test strings dynamically in memory.

### 4. Strict Token Budgets & 1-Hop References

- Keep `skills/ci-craft/SKILL.md` (`<= 250` lines, `<= 3,300` conservative `B/2.8` tokens), all **`8` `references/*.md`**, **`assets/baseline.json`**, and all **`6` `scripts/**/*.mjs`** files strictly within their per-file CI caps checked by `tests/validate-skill.mjs` (prose estimate `bytes / 4`, YAML/table conservative estimate `bytes / 2.8`).
- Keep all links from `SKILL.md` to `references/*.md` **one hop deep** with explicit conditional loading rules — avoid chained `reference -> reference` trees.
- Use exact filename casing so Markdown and HTML (`src`, `srcset`, `href`) links resolve on case-sensitive Linux/macOS filesystems as well as Windows NTFS.

## 90-Day `assets/baseline.json` & `platform-baseline.md` Refresh Protocol

Volatile facts (action major/patch tags, runner per-minute USD rates, language EOL dates, active CI CVEs, and sunsetted services) live in **`skills/ci-craft/assets/baseline.json`** (single machine-readable source consumed by `scripts/lib/baseline.mjs`) and its human/agent companion **`skills/ci-craft/references/platform-baseline.md`**. Both declare `last_verified` (`YYYY-MM-DD`) and `ttl_days: 90` — `validate-skill.mjs` Check #13 enforces that their `last_verified` dates match.

When `last_verified` approaches or exceeds 90 days (or upon a major runtime EOL, runner pricing change, or critical CI supply-chain CVE):

1. Verify latest releases live (read-only) before editing — never guess patch versions:
   ```bash
   gh api repos/actions/checkout/releases/latest --jq .tag_name
   gh api repos/actions/setup-node/releases/latest --jq .tag_name
   gh api repos/actions/cache/releases/latest --jq .tag_name
   gh api repos/actions/upload-artifact/releases/latest --jq .tag_name
   gh api repos/actions/download-artifact/releases/latest --jq .tag_name
   gh api repos/astral-sh/setup-uv/releases/latest --jq .tag_name
   ```
2. Check official vendor changelogs/docs for GitHub Actions & GitLab CI pricing, runner image retirements, Node/Python/Go/Rust/JVM/.NET/Ruby EOL dates, and known workflow security advisories.
3. Update **`skills/ci-craft/assets/baseline.json`** first (preserving `"schema_version": 1`), sync **`skills/ci-craft/references/platform-baseline.md`** (plus any script fallback defaults in `scripts/lib/baseline.mjs`), bump `last_verified` identically in both files to the current ISO-8601 UTC date (`YYYY-MM-DD`), and note any breaking changes in `CHANGELOG.md`.
4. If updating pinned action SHAs in `.github/workflows/ci.yml` (or `setup-uv` in docs/baseline), dereference annotated tags to their underlying commit SHA and update the `owner/repo@<sha>` allowlist in `tests/validate-skill.mjs`:
   ```bash
   gh api repos/actions/checkout/git/ref/tags/v7.0.1 --jq '{type: .object.type, sha: .object.sha}'
   # If type == "tag", follow:
   # gh api repos/actions/checkout/git/tags/<sha> --jq .object.sha
   ```
5. Run the full `13`-check validation suite (`node tests/validate-skill.mjs`), self-audit, `node --test tests/scripts.test.mjs`, and `node tests/benchmark-fixtures.mjs` before submitting the PR.

## `evals/` Maintenance & Quarterly Retirement Rule

Repository-level behavioral and trigger evaluations live under `evals/` (excluded from user installs and schema-checked by `validate-skill.mjs` Check #13):

- **`evals/triggers.json`:** `20` prompts (`10` positive, `5` borderline, `5` hard negative; `60/40` train/test split). Re-run after editing `SKILL.md` frontmatter `description`; target **`recall >= 0.90`** and **`FP <= 0.10`**.
- **`evals/evals.json`:** `8` paired `with_skill` vs. `without_skill` tasks verifying concrete engineering rubrics (no fabricated SHAs, no `sleep()` flaky fixes, rounding-tax math, fork-PR hardening, monorepo `C3` asymmetry, GitLab per-second billing, offline honesty). Add a regression task whenever fixing a major skill misbehavior.
- **Quarterly staleness & capability-uplift retirement rule:** As frontier models improve, textbook guidance adds prompt cost without improving pass rates. Once per quarter (or upon a major frontier-model generation release):
  1. Re-run `evals/evals.json` paired (`3` trials per task).
  2. If `without_skill` achieves **`3/3` (`100%`)** on a capability-uplift rule (general testing/CI advice rather than post-cutoff baselines, security invariants, or deterministic script workflows), **delete that redundant prose** from `skills/ci-craft/`.
  3. If `tokens(with_skill) / tokens(without_skill) > 1.25` while pass-rate uplift is `< +15 pp`, prune over-prescriptive rules to restore high signal-to-token efficiency.

## Optional Upstream Contributions

Because original fixes and reference patterns authored by `ci-craft` maintainers are owned by their respective contributors, maintainers may also choose to submit relevant upstream documentation or efficiency improvements directly to permissive community projects (such as `github/awesome-copilot` or ecosystem tool docs) under each upstream project's own license and contribution policy. Follow upstream licensing requirements and avoid cross-porting third-party PR code without contributor permission.
