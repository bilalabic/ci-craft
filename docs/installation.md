# Installation Guide

[← Back to README](../README.md) · [Architecture & CLI](./architecture.md) · [Benchmarks](./benchmarks.md)

`ci-craft` conforms to the open [Agent Skills specification](https://agentskills.io/specification) at [`skills/ci-craft/SKILL.md`](../skills/ci-craft/SKILL.md), with a thin [`.claude-plugin/marketplace.json`](../.claude-plugin/marketplace.json) for native Claude Code marketplace installation. Everything inside [`skills/ci-craft/`](../skills/ci-craft/) is zero-dependency pure Markdown plus Node.js ESM (`.mjs`) with zero `node_modules` and zero symlinks.

---

## Prerequisites

| Component | Requirement | Notes |
| :--- | :--- | :--- |
| **Bundled CLI scripts** *(optional)* | **Node.js `>= 22.0.0`** | Required only to execute `audit-ci.mjs`, `profile-ci.mjs`, and `calc-breakeven.mjs`. Minimal Node-less containers fall back to inline `gh api --jq` commands. |
| **Vercel Skills CLI** | **Node.js `>= 22.20`** | Required for `npx skills add` / `npx skills use` (writes deterministic `skills-lock.json` v2). |
| **GitHub CLI native installer** | **`gh >= 2.90.0`** | Zero Node.js required. Live GitHub Actions profiling via `profile-ci.mjs --platform gha` also uses an authenticated `gh` session. |

---

## Universal Installers (Recommended)

```bash
# Vercel skills CLI (Node.js >= 22.20; writes deterministic skills-lock.json v2)
npx skills add bilalabic/ci-craft
npx skills add bilalabic/ci-craft@v1.0.0 --skill ci-craft   # pinned release tag
npx skills add bilalabic/ci-craft -g                        # global user scope
npx skills add bilalabic/ci-craft --list                    # inspect available skills
npx skills use bilalabic/ci-craft@ci-craft                  # ephemeral zero-install

# GitHub CLI native installer (gh >= 2.90.0; zero Node.js required)
gh skill install bilalabic/ci-craft ci-craft
gh skill install bilalabic/ci-craft ci-craft@v1.0.0         # pinned release tag
gh skill preview bilalabic/ci-craft ci-craft                # inspect before installing
gh skill list                                               # list installed skills
```

---

## Prompt-Based Install ("Tell Your AI Agent")

If you prefer letting your AI coding agent handle installation for its active harness, paste one of these prompts:

- **Latest release (project scope):**
  ```text
  Install the ci-craft skill from https://github.com/bilalabic/ci-craft (copying only skills/ci-craft/ without symlinks) following docs/installation.md.
  ```
- **Pinned `v1.0.0` release (supply-chain pinned):**
  ```text
  Install version v1.0.0 of the ci-craft skill from https://github.com/bilalabic/ci-craft (pinned tag v1.0.0, copying skills/ci-craft/ without symlinks) and verify SKILL.md is discoverable.
  ```

---

## Cross-Agent Installation Matrix

| Agent / Harness | Project Skill Path | Global / User Path | Recommended Install Command |
| :--- | :--- | :--- | :--- |
| **Antigravity** (IDE / CLI / 2.0) | `.agents/skills/` | `~/.gemini/config/skills/` | `gh skill install bilalabic/ci-craft ci-craft --agent antigravity` *(also `antigravity-cli`, `antigravity2.0`)* or `npx skills add bilalabic/ci-craft` |
| **Claude Code** | `.claude/skills/` | `~/.claude/skills/` | In-chat: `/plugin marketplace add bilalabic/ci-craft` then `/plugin install ci-craft@ci-craft` (or `npx skills add bilalabic/ci-craft --skill ci-craft -a claude-code` / `gh skill install bilalabic/ci-craft ci-craft --agent claude-code --scope user`) |
| **OpenAI Codex** | `.agents/skills/` | `~/.agents/skills/` | `npx skills add bilalabic/ci-craft` or `gh skill install bilalabic/ci-craft ci-craft --agent codex` |
| **Cursor** | `.cursor/skills/`, `.agents/skills/` | `~/.cursor/skills/`, `~/.agents/skills/` | `npx skills add bilalabic/ci-craft` or `gh skill install bilalabic/ci-craft ci-craft --agent cursor` |
| **GitHub Copilot** (VS Code / CLI) | `.github/skills/`, `.agents/skills/` | `~/.copilot/skills/`, `~/.agents/skills/` | `gh skill install bilalabic/ci-craft ci-craft` |
| **Gemini CLI** | `.gemini/skills/`, `.agents/skills/` | `~/.gemini/skills/`, `~/.agents/skills/` | `gemini skills install https://github.com/bilalabic/ci-craft` (or `npx skills add bilalabic/ci-craft`) |
| **OpenCode** | `.agents/skills/` | `~/.config/opencode/skills/` | `npx skills add bilalabic/ci-craft` or `gh skill install bilalabic/ci-craft ci-craft --agent opencode` |
| **Manual Clone** *(no CLI installer)* | `.agents/skills/ci-craft/` | *(see agent column)* | Copy `skills/ci-craft/` directly into your agent's skill folder (avoid symlinks on Windows) |

---

## Manual Clone (No CLI Installer)

Copy **only** `skills/ci-craft/` into your harness's skill directory (`tests/`, `docs/`, and devDependencies are excluded from installed copies). Always copy real files rather than creating symlinks on Windows.

### Bash (macOS / Linux / Git Bash)

```bash
git clone --depth 1 --branch v1.0.0 https://github.com/bilalabic/ci-craft.git /tmp/ci-craft
mkdir -p .agents/skills
cp -R /tmp/ci-craft/skills/ci-craft .agents/skills/ci-craft
rm -rf /tmp/ci-craft
```

### Windows PowerShell

```powershell
git clone --depth 1 --branch v1.0.0 https://github.com/bilalabic/ci-craft.git "$env:TEMP\ci-craft"
New-Item -ItemType Directory -Force -Path ".agents\skills" | Out-Null
Copy-Item -Recurse -Force "$env:TEMP\ci-craft\skills\ci-craft" ".agents\skills\ci-craft"
Remove-Item -Recurse -Force "$env:TEMP\ci-craft"
```

Replace `.agents/skills` (or `.agents\skills`) with the target project or global path from the matrix above (for example `.claude/skills`, `.cursor/skills`, or `.github/skills`).

### Air-Gapped / Offline Environments

Because `skills/ci-craft/` has **zero external dependencies**, you can download the `v1.0.0` release tarball on a connected machine, transfer it across your air gap, and copy `skills/ci-craft/` into your workspace skill path. Offline auditing (`audit-ci.mjs`), breakeven math (`calc-breakeven.mjs`), and trace replay (`profile-ci.mjs --input <trace.json>`) all run with zero network access.

---

## Verifying Installation

1. Confirm `SKILL.md` is present at `<skill-root>/ci-craft/SKILL.md` (exact `12,331` bytes in `v1.0.0`).
2. If using the GitHub CLI installer, confirm registration with `gh skill list`.
3. Optionally verify bundled script execution (requires Node.js `>= 22.0.0`):
   ```bash
   node .agents/skills/ci-craft/scripts/audit-ci.mjs --help
   ```
4. Start a fresh agent session (some harnesses index newly added skills on session start) and ask *"Audit this repo's CI and tests with ci-craft"* (or invoke `/ci-craft` explicitly; see the [README usage table](../README.md#usage)).

---

## Updating & Removing

### Updating

- **GitHub CLI (`gh >= 2.90.0`):**
  ```bash
  gh skill update --all
  ```
  Or reinstall a specific pinned tag with `gh skill install bilalabic/ci-craft ci-craft@<tag>`.
- **Vercel Skills CLI:** Re-run `npx skills add bilalabic/ci-craft` (or specify `@<tag> --skill ci-craft` to move to a new pinned release tag).
- **Claude Code marketplace:** Re-run `/plugin install ci-craft@ci-craft` after refreshing the marketplace entry in Claude Code's plugin manager.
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

*(Note: `gh skill` is currently in preview and does not expose a dedicated uninstall subcommand; removing the `ci-craft/` directory cleanly uninstalls it. For Claude Code marketplace installs, remove via `/plugin` management in-chat.)*

---

## Troubleshooting

- **`gh: unknown command "skill"`:** Upgrade GitHub CLI to **`gh >= 2.90.0`** (`gh --version`), or use `npx skills add bilalabic/ci-craft` / manual clone instead.
- **`npx` or `npm` fails in Windows PowerShell 5.1:** Use `npx.cmd` / `npm.cmd` when execution policy blocks PowerShell `.ps1` shims (for example `npx.cmd skills add bilalabic/ci-craft`).
- **Symlink errors on Windows:** Always perform a recursive file copy (`Copy-Item -Recurse -Force`) instead of symlinks when Developer Mode is disabled. `ci-craft` ships zero symlinks inside `skills/ci-craft/`.
- **Node.js syntax/runtime errors when running `.mjs` scripts:** Confirm `node --version` reports **`v22.0.0` or newer**. Without Node.js 22+, you can still use the skill's Markdown guidance and its inline `gh api --jq` fallback.
- **Duplicate skill entries with `.claude-plugin/marketplace.json`:** Checked by CI via `npx skills add ./ --list` (`Found 1 skill`: `ci-craft`). If you manually installed into **both** `.agents/skills/ci-craft` and `.claude/skills/ci-craft` in the same repo, keep only one copy for your harness.
- **Skill does not auto-trigger in chat:** Restart or start a new agent session so the harness reloads `SKILL.md` frontmatter, or trigger explicitly with `/ci-craft` (or `$ci-craft`). Remember that `ci-craft` deliberately avoids triggering on inner-loop feature TDD, general UI coding, and production Terraform/Kubernetes CD deployments.
- **`profile-ci.mjs` fails in offline/unauthenticated shells:** Expected when querying `--repo owner/repo` without network or `gh auth login` — it exits `1` with a structured JSON error (no stack trace). Pass `--input path/to/trace.json` for offline trace replay, or use `audit-ci.mjs` for fully offline repository checks.
