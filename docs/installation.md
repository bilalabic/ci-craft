# Installation Guide

[← Back to README](../README.md) · [Architecture & CLI](./architecture.md) · [Benchmarks](./benchmarks.md)

`ci-craft` conforms to the open [Agent Skills specification](https://agentskills.io/specification) at [`skills/ci-craft/SKILL.md`](../skills/ci-craft/SKILL.md), with a thin [`.claude-plugin/marketplace.json`](../.claude-plugin/marketplace.json) for native Claude Code marketplace installation. Everything inside [`skills/ci-craft/`](../skills/ci-craft/) is zero-dependency pure Markdown, static JSON (`assets/baseline.json`), and Node.js ESM (`.mjs`) with zero `node_modules` and zero symlinks.

---

## Prerequisites

| Component | Requirement | Notes |
| :--- | :--- | :--- |
| **Bundled CLI scripts** *(optional)* | **Node.js `>= 22.0.0`** | Required only to execute `audit-ci.mjs`, `profile-ci.mjs`, `analyze-tests.mjs`, and `calc-breakeven.mjs` (tested in CI on Node `22` & `24`). Minimal Node-less containers fall back to inline `gh api --jq` commands. |
| **Vercel Skills CLI** | **Node.js `>= 22.20`** | Required for `npx skills add` / `npx skills use` (writes deterministic `skills-lock.json` v2). On Windows PowerShell 5.1, use `npx.cmd` when execution policy blocks `.ps1` shims. |
| **GitHub CLI native installer** | **`gh >= 2.90.0`** | Zero Node.js required. Live GitHub Actions profiling (`profile-ci.mjs --platform gha --repo <owner/repo>`) also uses an authenticated `gh` session. |
| **GitLab CLI** *(optional)* | **`glab`** | Optional for live GitLab CI profiling (`profile-ci.mjs --platform gitlab --repo <group/project>`). Without `glab`, pipe exported JSON traces via `--input <path\|->`. |

---

## Universal Installers (Recommended)

```bash
# Vercel skills CLI (Node.js >= 22.20; use npx.cmd on Windows PowerShell 5.1)
npx skills add bilalabic/ci-craft
npx skills add bilalabic/ci-craft@v1.1.0 --skill ci-craft   # @<tag> pins a git release tag
npx skills add bilalabic/ci-craft -g                        # global user scope
npx skills add bilalabic/ci-craft --list                    # inspect available skills
npx skills use bilalabic/ci-craft@ci-craft --agent <agent>  # @<skill> ephemeral zero-install

# GitHub CLI native installer (gh >= 2.90.0; zero Node.js required)
gh skill install bilalabic/ci-craft ci-craft
gh skill install bilalabic/ci-craft ci-craft@v1.1.0         # pinned release tag
gh skill preview bilalabic/ci-craft ci-craft                # inspect before installing
gh skill list                                               # list installed skills
```

> [!NOTE]
> **Unpinned ref resolution (`gh skill` vs. `npx skills`):** Unpinned `gh skill install` resolves **tag-first** (the latest tagged GitHub release, falling back to default branch `main`), whereas unpinned `npx skills add` resolves **`main`-first** (default branch `HEAD`). Pin an explicit tag (`@v1.1.0`) when reproducible installs are required across teams. Notice also the `@` syntax difference in Vercel's CLI: `add repo@v1.1.0` specifies a **git tag**, while `use repo@ci-craft` specifies a **skill name**.

---

## Prompt-Based Install ("Tell Your AI Agent")

If you prefer letting your AI coding agent handle installation for its active harness, paste one of these prompts:

- **Latest release (project scope, reading `docs/installation.md` from `main` / `v1.1.0+`):**
  ```text
  Install the ci-craft skill from https://github.com/bilalabic/ci-craft (copying only skills/ci-craft/ without symlinks) following docs/installation.md on main.
  ```
- **Pinned `v1.1.0` release (supply-chain pinned):**
  ```text
  Install version v1.1.0 of the ci-craft skill from https://github.com/bilalabic/ci-craft (pinned tag v1.1.0, copying skills/ci-craft/ without symlinks) and verify SKILL.md is discoverable.
  ```

*(Historical note: `docs/installation.md` was added after `v1.0.0` (`10d56cf`), so agents checking out legacy tag `v1.0.0` will find setup instructions in that tag's root `README.md` instead.)*

---

## Cross-Agent Installation Matrix

| Agent / Harness | Project Skill Path | Global / User Path | Recommended Install Command |
| :--- | :--- | :--- | :--- |
| **Antigravity** (IDE / CLI / 2.0) | `.agents/skills/` | `~/.gemini/config/skills/` | `gh skill install bilalabic/ci-craft ci-craft --agent antigravity` *(also `antigravity-cli`, `antigravity2.0`)* or `npx skills add bilalabic/ci-craft` |
| **Claude Code** | `.claude/skills/` | `~/.claude/skills/` | In-chat: `/plugin marketplace add bilalabic/ci-craft` then `/plugin install ci-craft@ci-craft` *(invoked as **`/ci-craft:ci-craft`**)* — or `npx skills add bilalabic/ci-craft --skill ci-craft -a claude-code` / `gh skill install bilalabic/ci-craft ci-craft --agent claude-code --scope user` |
| **OpenAI Codex** | `.agents/skills/` | `~/.agents/skills/` | `npx skills add bilalabic/ci-craft` or `gh skill install bilalabic/ci-craft ci-craft --agent codex` |
| **Cursor** | `.cursor/skills/`, `.agents/skills/` | `~/.cursor/skills/`, `~/.agents/skills/` | `npx skills add bilalabic/ci-craft` or `gh skill install bilalabic/ci-craft ci-craft --agent cursor` |
| **GitHub Copilot** (VS Code / CLI) | `.github/skills/`, `.agents/skills/` | `~/.copilot/skills/`, `~/.agents/skills/` | `gh skill install bilalabic/ci-craft ci-craft` |
| **Gemini CLI** | `.gemini/skills/`, `.agents/skills/` | `~/.gemini/skills/`, `~/.agents/skills/` | `gemini skills install https://github.com/bilalabic/ci-craft` *(defaults to global user scope; pass `--scope workspace` for project scope)* or `npx skills add bilalabic/ci-craft` |
| **OpenCode** | `.agents/skills/` | `~/.config/opencode/skills/` | `npx skills add bilalabic/ci-craft` or `gh skill install bilalabic/ci-craft ci-craft --agent opencode` |
| **Manual Clone** *(no CLI installer)* | `.agents/skills/ci-craft/` | *(see agent column)* | Copy `skills/ci-craft/` directly into your agent's skill folder (avoid symlinks on Windows) |

---

## Manual Clone (No CLI Installer)

Copy **only** `skills/ci-craft/` into your harness's skill directory (`tests/`, `evals/`, `docs/`, and devDependencies are excluded from installed copies). Always remove any pre-existing target directory first so `cp -R` / `Copy-Item -Recurse` does not create a nested `ci-craft/ci-craft/` directory, and copy real files rather than creating symlinks on Windows.

### Bash (macOS / Linux / Git Bash)

```bash
rm -rf /tmp/ci-craft
git clone --depth 1 --branch v1.1.0 https://github.com/bilalabic/ci-craft.git /tmp/ci-craft
mkdir -p .agents/skills
rm -rf .agents/skills/ci-craft
cp -R /tmp/ci-craft/skills/ci-craft/. .agents/skills/ci-craft
rm -rf /tmp/ci-craft
```

### Windows PowerShell

```powershell
if (Test-Path "$env:TEMP\ci-craft") { Remove-Item -Recurse -Force "$env:TEMP\ci-craft" }
git clone --depth 1 --branch v1.1.0 https://github.com/bilalabic/ci-craft.git "$env:TEMP\ci-craft"
New-Item -ItemType Directory -Force -Path ".agents\skills" | Out-Null
if (Test-Path ".agents\skills\ci-craft") { Remove-Item -Recurse -Force ".agents\skills\ci-craft" }
Copy-Item -Recurse -Force "$env:TEMP\ci-craft\skills\ci-craft" ".agents\skills\ci-craft"
Remove-Item -Recurse -Force "$env:TEMP\ci-craft"
```

Replace `.agents/skills` (or `.agents\skills`) with the target project or global path from the matrix above (for example `.claude/skills`, `.cursor/skills`, or `.github/skills`).

### Air-Gapped / Offline Environments

Because `skills/ci-craft/` has **zero external dependencies**, you can download the `v1.1.0` release tarball on a connected machine, transfer it across your air gap, and copy `skills/ci-craft/` into your workspace skill path. Offline auditing (`audit-ci.mjs`), test-report analysis (`analyze-tests.mjs`), breakeven math (`calc-breakeven.mjs`), and trace replay (`profile-ci.mjs --input <trace.json>`) all run with zero network access.

---

## Verifying Installation

1. **Confirm `SKILL.md` is present** at `<skill-root>/ci-craft/SKILL.md`.
   - **If installed via `gh skill install`:** Do **not** compare raw `SKILL.md` byte counts against GitHub — `gh skill install` intentionally injects `metadata.github-*` source-tracking keys into YAML frontmatter so `gh skill update` can track provenance. Verify registration with:
     ```bash
     gh skill list
     ```
   - **If installed via raw clone, tarball, or `npx skills add`:** Raw byte-size comparisons apply strictly to unmodified copies without frontmatter injection: exact raw `SKILL.md` size is **`7,389` bytes** in `v1.1.0` (`148` lines; legacy `v1.0.0` was `12,331` bytes). Compare against `raw.githubusercontent.com/bilalabic/ci-craft/<tag>/skills/ci-craft/SKILL.md`.
2. **Optionally verify bundled script execution** (requires Node.js `>= 22.0.0`):
   ```bash
   node .agents/skills/ci-craft/scripts/audit-ci.mjs --help
   node .agents/skills/ci-craft/scripts/analyze-tests.mjs --help
   ```
3. **Start a fresh agent session** (some harnesses index newly added skills on session start) and ask *"Audit this repo's CI and tests with ci-craft"* — or invoke explicitly via `/ci-craft` (or **`/ci-craft:ci-craft`** when installed via Claude Code's native `/plugin` marketplace, or `$ci-craft`). See the [README usage table](../README.md#usage).

---

## Updating & Removing

### Updating

- **GitHub CLI (`gh >= 2.90.0`):**
  ```bash
  gh skill update --all
  ```
  > **Pinned installs:** Skills installed with an explicit tag (`@v1.1.0` / `--pin`) are skipped by `gh skill update --all` unless you pass **`--unpin`** (for example `gh skill update ci-craft --unpin`), or explicitly reinstall a newer pinned tag with `gh skill install bilalabic/ci-craft ci-craft@<new-tag>`.
- **Vercel Skills CLI:** Re-run `npx skills add bilalabic/ci-craft` (or specify `@<tag> --skill ci-craft` to move to a new pinned release tag; use `npx.cmd` on Windows PowerShell 5.1).
- **Claude Code marketplace:** Refresh the marketplace entry in Claude Code's plugin manager and re-run `/plugin install ci-craft@ci-craft`.
- **Manual clone:** Delete the existing `ci-craft/` skill directory and repeat the manual clone steps with the target release tag.

### Removing

Remove the installed `ci-craft` folder from the project or global skill path you installed into:

```bash
# Example for project-scoped .agents/skills/
rm -rf .agents/skills/ci-craft
```

```powershell
# Windows PowerShell
Remove-Item -Recurse -Force ".agents\skills\ci-craft"
```

- **Vercel Skills CLI (`npx skills add`):** Also remove the `ci-craft` entry from `skills-lock.json` (or delete `skills-lock.json` if it was the only installed skill) so no stale lockfile record remains.
- **GitHub CLI (`gh skill`):** Currently in preview without a dedicated uninstall subcommand; deleting the `ci-craft/` directory cleanly uninstalls it.
- **Claude Code marketplace:** Remove via `/plugin` management in-chat.

---

## Troubleshooting

- **`gh: unknown command "skill"`:** Upgrade GitHub CLI to **`gh >= 2.90.0`** (`gh --version`), or use `npx skills add bilalabic/ci-craft` / manual clone instead.
- **`npx` or `npm` fails in Windows PowerShell 5.1:** Use `npx.cmd` / `npm.cmd` when execution policy blocks PowerShell `.ps1` shims (for example `npx.cmd skills add bilalabic/ci-craft`). Also confirm `node --version` is **`>= v22.20`** for `npx skills`.
- **Symlink errors on Windows:** Always perform a recursive file copy (`Copy-Item -Recurse -Force` after removing any prior target directory) instead of symlinks when Developer Mode is disabled. `ci-craft` ships zero symlinks inside `skills/ci-craft/`.
- **Nested `ci-craft/ci-craft/SKILL.md` after manual update:** Delete the existing `.agents/skills/ci-craft` folder before running `cp -R` or `Copy-Item -Recurse`.
- **Node.js syntax/runtime errors when running `.mjs` scripts:** Confirm `node --version` reports **`v22.0.0` or newer**. Without Node.js 22+, you can still use the skill's Markdown guidance and its inline `gh api --jq` fallback.
- **Duplicate skill entries with `.claude-plugin/marketplace.json`:** Verified during release validation via `npx skills add ./ --list` (`Found 1 skill`: `ci-craft`); re-run locally after modifying `.claude-plugin/marketplace.json`. If you manually installed into **both** `.agents/skills/ci-craft` and `.claude/skills/ci-craft` in the same repo, keep only one copy for your harness.
- **Skill does not auto-trigger in chat:** Restart or start a new agent session so the harness reloads `SKILL.md` frontmatter, or trigger explicitly with `/ci-craft` (**`/ci-craft:ci-craft`** for Claude Code `/plugin` installs, or `$ci-craft`). Remember that `ci-craft` deliberately stays out of inner-loop feature TDD, debugging a single code-change test failure, UI component coding, app-layer security reviews, and production Terraform/Kubernetes CD deployments.
- **`profile-ci.mjs` fails in offline/unauthenticated shells:** Expected when querying `--repo` without network or `gh auth login` / `glab auth login` — it exits `1` with a structured JSON error (no stack trace). Pass `--input path/to/trace.json` (or `--input -`) for offline trace replay, or use `audit-ci.mjs` / `analyze-tests.mjs` for fully offline repository checks.
