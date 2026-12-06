# Contributing to `ci-craft`

Contributions that improve accuracy, cross-platform reliability, test coverage, or freshness of platform baselines are welcome. Please read these guidelines before opening a pull request.

## Repository Boundaries

- **`skills/ci-craft/` is the distributed skill tree.** It must remain **100% zero-dependency** (no `package.json`, no `node_modules/`, no `metadata.json`, no symlinks, no test fixtures, no research reports).
- **`tests/` and root `package.json`** are repository-only development and validation tooling (`"private": true`). Keep `devDependencies` minimal and strictly permissive (`MIT`, `Apache-2.0`, `ISC`, `BSD-2-Clause`, `BSD-3-Clause`).
- **Strict file formatting:** UTF-8 **without BOM**, **LF (`\n`)** line endings (enforced via `.gitattributes` so `skills-lock.json` v2 SHA-256 hashes match across Windows, macOS, and Linux), 2-space indentation, and a trailing newline.

## Local Validation Commands

Prerequisites: **Node.js `>= 22.0.0`** (verified on Node `24`) and optional **GitHub CLI `gh >= 2.90.0`** for `gh skill publish --dry-run`.

> **Windows PowerShell 5.1 note:** Default `ExecutionPolicy` blocks bare `npm` (`npm.ps1`). Invoke `npm.cmd` and `node` directly, and avoid `&&` command chaining in PowerShell 5.1.

```bash
# Install repo-only devDependency (yaml)
npm ci --ignore-scripts

# 1. Static spec, encoding, case-sensitive links, token budgets, YAML & license checks
node tests/validate-skill.mjs

# 2. Unit, negative CLI, and synthetic trace replay tests (R1–R9)
node --test tests/scripts.test.mjs

# 3. Isolated temp-directory fixture benchmarks
node tests/benchmark-fixtures.mjs

# 4. Official GitHub CLI Agent Skills packaging check (if gh >= 2.90.0 is installed)
gh skill publish --dry-run
```

On Windows PowerShell 5.1:

```powershell
npm.cmd ci --ignore-scripts
node tests/validate-skill.mjs
node --test tests/scripts.test.mjs
node tests/benchmark-fixtures.mjs
gh skill publish --dry-run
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

**Never** embed raw GitHub star counts (or download badges claiming volatile numbers) inside `skills/ci-craft/`, `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, or `SECURITY.md`. Star counts go stale rapidly and add zero technical signal.

### 3. Honest Benchmarks & Anti-Hallucination

- **Never** fabricate 40-character commit SHAs, benchmark timings, API run histories, or tool pass results.
- Pin commit SHAs inside `.github/workflows/*.yml` strictly from live-verified `gh api` tag dereferencing (handling both lightweight and annotated tags) or `pinact run --verify`.
- Tag every metric with one of the six canonical provenance labels (`Measured-Local`, `Measured-CI-Live`, `Replayed-Trace-Fixture`, `Static-Lint`, `Projected-Model`, `Longitudinal-External`).
- **Keep bundled scripts strictly read-only** (`GET` API reads and local file reads only; never `child_process.exec()` or `shell: true`).
- **Never commit real or realistic-prefix credentials** in tests or fixtures. Construct secret-scanner negative test strings dynamically in memory.

### 4. Strict Token Budgets & 1-Hop References

- Keep `skills/ci-craft/SKILL.md` concise and strictly under its CI line and dual token-budget ceilings (`bytes / 4` prose estimate and `bytes / 2.8` YAML/table conservative estimate).
- Keep all links from `SKILL.md` to `references/*.md` **one hop deep** with explicit conditional loading rules — avoid chained `reference -> reference` trees.
- Use exact filename casing so links work on case-sensitive Linux/macOS filesystems as well as Windows NTFS.

## 90-Day `platform-baseline.md` Refresh Protocol

Volatile facts (action major/patch tags, runner per-minute USD rates, language EOL dates, active CI CVEs, and sunsetted services) are intentionally isolated in `skills/ci-craft/references/platform-baseline.md` with header metadata (`last_verified: YYYY-MM-DD`, `ttl_days: 90`).

When `last_verified` approaches or exceeds 90 days (or upon a major runtime EOL, runner pricing change, or critical CI supply-chain CVE):

1. Verify latest releases live (read-only) before editing — never guess patch versions:
   ```bash
   gh api repos/actions/checkout/releases/latest --jq .tag_name
   gh api repos/actions/setup-node/releases/latest --jq .tag_name
   gh api repos/actions/cache/releases/latest --jq .tag_name
   gh api repos/actions/upload-artifact/releases/latest --jq .tag_name
   gh api repos/actions/download-artifact/releases/latest --jq .tag_name
   ```
2. Check official vendor changelogs/docs for GitHub Actions & GitLab CI pricing, runner image retirements, Node/Python/Go/Rust/JVM/.NET/Ruby EOL dates, and known workflow security advisories.
3. Update `skills/ci-craft/references/platform-baseline.md` (and any affected default billing rates or scanner rules in `skills/ci-craft/scripts/`), bump `last_verified` to the current ISO-8601 UTC date (`YYYY-MM-DD`), and note any breaking changes in `CHANGELOG.md`.
4. If updating pinned action SHAs in `.github/workflows/ci.yml`, dereference annotated tags to their underlying commit SHA:
   ```bash
   gh api repos/actions/checkout/git/ref/tags/v7.0.1 --jq '{type: .object.type, sha: .object.sha}'
   # If type == "tag", follow:
   # gh api repos/actions/checkout/git/tags/<sha> --jq .object.sha
   ```
5. Run the full local validation suite (`validate-skill.mjs`, `scripts.test.mjs`, `benchmark-fixtures.mjs`, and `gh skill publish --dry-run`) before submitting the PR.

## Optional Upstream Contributions

Because original fixes and reference patterns authored by `ci-craft` maintainers are owned by their respective contributors, maintainers may also choose to submit relevant upstream documentation or efficiency improvements directly to permissive community projects (such as `github/awesome-copilot` or ecosystem tool docs) under each upstream project's own license and contribution policy. Follow upstream licensing requirements and avoid cross-porting third-party PR code without contributor permission.
