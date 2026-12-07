# Contributing to `ci-craft`

Contributions that improve accuracy, cross-platform reliability, test coverage, behavioral evals, or freshness of platform baselines are welcome. Please read these guidelines before opening a pull request.

## Repository Boundaries

- **`skills/ci-craft/` is the distributed skill tree (`16` files).** It must remain **100% zero-dependency** (no `package.json`, no `node_modules/`, no `metadata.json`, no symlinks, no test fixtures, no behavioral evals, no research reports).
- **`tests/`, `evals/`, and root `package.json`** are repository-only development, validation, and evaluation tooling (`"private": true`). Keep `devDependencies` minimal and strictly permissive (`MIT`, `Apache-2.0`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`).
- **Thin plugin manifests:** `.claude-plugin/marketplace.json`, `.cursor-plugin/plugin.json`, `.codex-plugin/plugin.json`, and `.agents/plugins/marketplace.json` point directly at `skills/ci-craft/` without duplicating prose.
- **Strict file formatting:** UTF-8 **without BOM**, **LF (`\n`)** line endings (including `*.svg`, enforced via `.gitattributes` so `skills-lock.json` v2 SHA-256 hashes match across Windows, macOS, and Linux), 2-space indentation, and a trailing newline.

## Local Validation Commands

Prerequisites: **Node.js `>= 22.0.0`** (CI tests Ubuntu Node `22`, `24` & `26` and Windows Node `24`) and optional **GitHub CLI `gh >= 2.90.0`** for `gh skill publish --dry-run` (executed automatically inside `validate-skill.mjs` Check #11).

> **Windows PowerShell 5.1 note:** Default `ExecutionPolicy` blocks bare `npm`/`npx` (`.ps1` shims). Invoke `npm.cmd`, `npx.cmd`, and `node` directly, and avoid `&&` command chaining in PowerShell 5.1.

```bash
# Install repo-only devDependency (yaml)
npm ci --ignore-scripts

# Fast offline shortcut: runs validate-skill.mjs --skip-gh, self-audit,
# node --test tests/scripts.test.mjs, and evals/graders/run-graders.mjs --self-test
npm run check

# Or run each gate individually:
# 1. 13-check validator (spec, encoding/LF incl. SVGs, exact-case MD/HTML links, budgets, YAML,
#    owner/repo@<sha> workflow pins, licenses, gh skill publish --dry-run, SVG XML/Camo,
#    baseline.json & evals/*.json schemas). Pass --skip-gh when running offline.
node tests/validate-skill.mjs

# 2. Self-dogfooding offline workflow audit
node skills/ci-craft/scripts/audit-ci.mjs --root . --mode audit --fail-on-error

# 3. Unit, negative CLI, regression, report-parser, and trace replay tests (R1–R9)
node --test tests/scripts.test.mjs

# 4. Offline eval-grader self-test ($0 API cost; verifies all 10 tasks golden-pass & golden-fail)
node evals/graders/run-graders.mjs --self-test

# 5. Isolated temp-directory fixture benchmarks (default --runs 7 matches CI smoke;
#    pass --runs 11 to reproduce the recorded N=11 snapshot in docs/benchmarks.md)
node tests/benchmark-fixtures.mjs
```

On Windows PowerShell 5.1:

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run check
node tests/validate-skill.mjs
node tests/benchmark-fixtures.mjs --runs 11
```

Optional release packaging discovery check (run locally whenever modifying plugin manifests, requires `Node.js >= 22.20`):

```bash
npx skills add ./ --list   # expects: Found 1 skill (ci-craft)
```

Optional Tier-A workflow lint checks (when installed locally):

```bash
actionlint
zizmor .                   # pass --offline to skip the 4 online audits
poutine analyze_local .    # optional supply-chain analyzer (v1.1.6+)
pinact run --check --verify-comment   # offline: pinact run --fix=false --no-api
```

## Authoring Guidelines

### 1. Licensing

Every contribution submitted to this repository is licensed under **Apache License 2.0** (see [LICENSE](./LICENSE), §5). Write original prose, templates, and scripts, and link to external tools instead of copying code or docs from copyleft, source-available, or unlicensed repositories. When introducing a copyleft, split-licensed, or commercial tool, record its SPDX license in `references/platform-baseline.md`.

### 2. Benchmarks, Pins, Dependabot & Script Safety

- Pin commit SHAs inside `.github/workflows/*.yml` from live-verified `gh api` tag dereferencing (handling both lightweight and annotated tags) or `pinact run --check --verify-comment`. Every non-local `uses:` must be bound as `owner/repo@<40-hex>` in `tests/validate-skill.mjs` Check #8.
- **Dependabot PRs (`.github/dependabot.yml`, weekly `github-actions` + `npm` with `7d` release cooldown):** When an automated `github-actions` bump updates a pinned commit SHA in `.github/workflows/*.yml`, verify the upstream tag points to that commit and add the new `owner/repo@<40-hex>` entry to `ALLOWLISTED_ACTION_SHAS` in `tests/validate-skill.mjs` (Check #8) so CI passes without loosening pin enforcement.
- Record benchmark timings, run histories, and tool outputs from actual executions, and tag each metric with one of the six canonical provenance labels (`Measured-Local`, `Measured-CI-Live`, `Replayed-Trace-Fixture`, `Static-Lint`, `Projected-Model`, `Longitudinal-External`).
- Skip raw GitHub star/download counts and internal audit IDs in user-facing docs so pages stay readable and evergreen.
- Keep bundled scripts read-only (`GET` API reads and bounded local file reads only; static literal `execFileSync` only — never `child_process.exec()` or `shell: true`).
- Do not commit real or realistic-prefix credentials in tests, docs, or fixtures. Construct secret-scanner negative test strings dynamically in memory.

### 3. Strict Token Budgets & 1-Hop References

- Keep `skills/ci-craft/SKILL.md` (`<= 250` lines, `<= 3,300` conservative `B/2.8` tokens), all **`8` `references/*.md`**, **`assets/baseline.json`**, and all **`6` `scripts/**/*.mjs`** files strictly within their per-file CI caps checked by `tests/validate-skill.mjs` (prose estimate `bytes / 4`, YAML/table conservative estimate `bytes / 2.8`).
- Keep all links from `SKILL.md` to `references/*.md` **one hop deep** with explicit conditional loading rules (`<= 2` refs/task default) — avoid chained `reference -> reference` trees.
- Use exact filename casing so Markdown and HTML (`src`, `srcset`, `href`) links resolve on case-sensitive Linux/macOS filesystems as well as Windows NTFS.

## 90-Day `assets/baseline.json` & `platform-baseline.md` Refresh Protocol

Volatile facts (action major/patch tags, runner per-minute USD rates, runner image lifecycle, language EOL dates, active CI CVEs, and sunsetted services) live in **`skills/ci-craft/assets/baseline.json`** (single machine-readable source consumed by `scripts/lib/baseline.mjs`) and its human/agent companion **`skills/ci-craft/references/platform-baseline.md`**. Both declare `last_verified` (`YYYY-MM-DD`) and `ttl_days: 90` — `validate-skill.mjs` Check #13 enforces that their `last_verified` dates match.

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
5. Run `npm run check`, `node tests/validate-skill.mjs` (with `gh` authenticated), and `node tests/benchmark-fixtures.mjs` before submitting the PR.

## `evals/` Maintenance & Quarterly Retirement Rule

Repository-level behavioral and trigger evaluations live under `evals/` (excluded from user installs and schema-checked by `validate-skill.mjs` Check #13; see [`evals/README.md`](./evals/README.md)):

- **`evals/triggers.json`:** **`40`** prompts (`16` positive, `10` borderline, `14` negative) split **`20/20`** (`50/50` train / held-out test, `10` trigger + `10` no-trigger per split, `3` trials per prompt). Tune `SKILL.md` frontmatter `description` on `train` only; evaluate held-out `test` against **`recall >= 0.90`** and **`FP <= 0.10`**.
- **`evals/evals.json` + `evals/fixtures/`:** **`10`** materialized paired `with_skill` vs. `without_skill` tasks (`29` fixture files, **`61`** deterministic checks split into fair `outcome_checks` vs. `with_skill`-only `protocol_checks`). Add a regression task and fixture whenever fixing a major skill misbehavior.
- **`evals/graders/run-graders.mjs`:** Run `node evals/graders/run-graders.mjs --self-test` after modifying any task check (`10/10` golden-pass and golden-fail expected).
- **Quarterly staleness & capability-uplift retirement rule (`5/5 × 2`):** As base models absorb older guidance, textbook advice adds prompt cost without improving outcomes. Once per quarter (or upon a major model generation release):
  1. Re-run `evals/evals.json` paired (`k = 5` trials per condition), recording `pass@k`, `pass^k`, and `token_overhead_ratio`.
  2. Delete redundant capability-uplift prose from `skills/ci-craft/` only when `without_skill` scores **`100%` (`5/5`) across `2` consecutive sweeps** (lowering false-retirement probability at `p = 0.70` from `34.3%` under a single `3/3` run to `2.8%`).
  3. If `tokens(with_skill) / tokens(without_skill) > 1.25` while `outcome_checks` lift is `< +15 pp`, prune over-prescriptive rules to restore signal-to-token efficiency.
