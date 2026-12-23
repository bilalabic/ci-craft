# Security Policy

## Supported Versions

Security fixes are applied to the latest tagged `2.x` release line on `main`. GitHub **Immutable Releases** is enabled on this repository so published release tags and assets cannot be silently overwritten.

| Version | Supported |
| :--- | :---: |
| `2.0.x` | Yes |
| `1.2.x` | Upgrade to `2.0.x` |
| `< 1.2.0` | No |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for suspected security vulnerabilities (such as command injection, path traversal, indirect prompt-injection bypasses, unsafe workflow template recommendations, or credential exposure).

Instead, report vulnerabilities privately through GitHub **Private Vulnerability Reporting** via [GitHub Security Advisories](https://github.com/bilalabic/ci-craft/security/advisories/new) (`Security` → `Advisories` → `Report a vulnerability`).

Please include:

1. Affected file(s) and commit SHA or release tag (e.g., `v2.0.0`).
2. A clear description of the vulnerability and realistic impact.
3. Minimal reproduction steps or sanitized proof-of-concept payload (never include live tokens or private keys).
4. Suggested mitigation, if known.

We aim to acknowledge private reports within **5 business days** and coordinate a patch and advisory timeline with the reporter before public disclosure.

## Built-In Security Guarantees

The `5` CLI entrypoints shipped inside `skills/ci-craft/scripts/` (`ci-craft.mjs` plus the `4` backward-compatible wrappers `audit-ci.mjs`, `profile-ci.mjs`, `analyze-tests.mjs`, and `calc-breakeven.mjs`) and their `17` shared library modules (`scripts/lib/*.mjs`) adhere to four CI-tested security invariants:

1. **Non-mutating repository execution:** Bundled scripts perform bounded, read-only workspace and git tree inspection (skipping symlinks, enforcing workspace containment inside `--root`, rejecting UTF-16 / malformed BOM blind spots, and capping file reads) plus optional read-only HTTP `GET` API queries via `gh` (GitHub Actions) or `glab` (GitLab CI) only when live profiling (`--repo`) is explicitly requested. Optional `--use-native` linting delegates read-only to installed `actionlint`, `zizmor`, and `poutine` (`zizmor` runs `--offline` by default unless `--online` is explicitly passed). Only explicit caller-requested report export flags (`snapshot --out <file>` and `audit --sarif-file <path>`) write an output artifact; scripts **never** modify tracked repository workflows or tests, create commits/PRs, dispatch/cancel workflows, delete caches, or install packages.
2. **Static literal subprocess calls (zero `exec()` / zero `shell: true`):** Every subprocess call uses a static single-quoted literal executable name (`execFileSync('<bin>', argv, { shell: false })` or `spawnSync('<bin>', argv, { shell: false })`), fixed argument arrays, and execution timeouts — never dynamic binary paths or shell string interpolation. Repository slugs and GitLab project paths (`--repo`) reject path-traversal segments (`.` / `..`), leading `-`/`.` characters, and query/fragment delimiters; workflow filters (`--workflow`) disallow `..`, leading `-`, control characters, and query separators. The root composite GitHub Action ([`action.yml`](./action.yml)) passes all inputs through `env:` variables with allowlisted `case` checks and `set -f` glob-disabled array splitting (never `eval`).
3. **Indirect prompt-injection sanitization:** Untrusted CI metadata and test reports controlled by external fork PR authors (branch names, workflow titles, job/step names, test/suite/file names) can carry injected instructions or concealed Unicode sequences. Bundled scripts:
   - Never fetch or dump raw PR bodies, commit messages, or step logs into output.
   - Emit strictly typed numeric/enum metrics.
   - Strip ANSI/CSI/OSC-ST/8-bit-CSI escape sequences, ASCII control characters (`\x00–\x1f`, `\x7f`), Unicode format / bidirectional / zero-width spoofing characters (`\p{Cf}`), variation selectors (`U+180B–U+180F`, `U+FE00–U+FE0F`, `U+E0100–U+E01EF`), Unicode Tags (`U+E0000–U+E007F`), and Zalgo combining-mark runs (`\p{M}{3,}`), collapse newlines/whitespace, and truncate untrusted identifier strings to `<= 80` characters via `sanitizeIdentifier()`.
   - Declare untrusted identifier fields explicitly in JSON output metadata (`untrusted_fields`).
4. **Zero credential or token logging:** Scripts never read `.env` files, never access `process.env` inside `skills/ci-craft/scripts/`, and never print `GITHUB_TOKEN`, `GH_TOKEN`, `GITLAB_TOKEN`, or auth headers to `stdout`, `stderr`, or error payloads.

## Supply-Chain & Workflow Hygiene

- **Zero runtime dependencies:** `skills/ci-craft/` (`32` files) contains zero third-party packages (`node_modules/`), zero binary blobs, and zero symlinks.
- **No `curl | sh` recommendations:** Neither the skill nor this repository recommends piping unverified remote scripts directly into a shell. Local tooling installs direct users to official package managers (`brew`, `winget`, `cargo`, `mise`, `aqua`), pinned read-only container invocations, or SHA-256 checksum-verified release archives.
- **Immutable releases & tag protection:** GitHub Immutable Releases and a `refs/tags/v*` repository ruleset protect published `v*` release tags from deletion or force-pushing.
- **Hardened workflow output & closed-loop diff guard:** Generated/recommended GitHub Actions workflows enforce explicit least-privilege `permissions:`, `persist-credentials: false`, `timeout-minutes:`, `env:` indirection for PR-derived `${{ }}` values inside `run:`, cross-step (`$GITHUB_OUTPUT` / `$GITHUB_ENV`) and cross-job (`needs.*.outputs` / `workflow_call`) taint isolation, AI-agent prompt-injection boundary guards (`author_association` + read-only + safe outputs), safe `cache-mode` handling, and commit-SHA pinning. Post-edit verification (`ci-craft.mjs verify --before HEAD --after .`) checks 7 deterministic guards in `<100ms` to block newly introduced expression injections, weakened `continue-on-error: true` gates, orphaned required checks, or deleted/skipped tests.
- **Static enforcement:** `tests/validate-skill.mjs` (`13` automated checks) rejects `exec(` / `shell: true`, `process.env` inside bundled scripts, `curl ... | sh`, unpinned `.github/workflows/*.yml` `uses:` tags, unallowlisted `owner/repo@<sha>` hashes, unsafe SVG constructs (scripts, filters, gradients, external URLs), and credential patterns on every commit, while `.github/workflows/ci.yml` dogfoods pinned action SHAs, Ubuntu Node `22`/`24`/`26` and Windows Node `24` testing, self-audit (`ci-craft.mjs audit --root . --fail-on-error`), checksum-verified `actionlint`, and `zizmor`.

## Scope & Limitations

`ci-craft.mjs audit` (and `audit-ci.mjs`) parses workflows with a zero-dependency **YAML 1.2 Line-AST** (`yaml-lite.mjs` — handling anchors/aliases, `<<:` merge keys, GitLab `!reference`, `fromJSON`, and duplicate-key shadowing), GitHub Actions expression parser (`expr-gha.mjs`), joined workflow/composite graph (`workflow-graph.mjs`), and **cross-step / cross-job taint engine** (`taint.mjs`). While this catches multi-step `$GITHUB_OUTPUT`, `$GITHUB_ENV`, `needs.*.outputs`, `workflow_call`, composite action, and DAG cycle/gate hazards offline (`36/36` on the adversarial torture corpus), offline static analysis cannot verify remote GitHub commit/tag existence (such as `impostor-commit` checks) or run full embedded shell AST linting (`ShellCheck`). Always run `actionlint`, `zizmor` (including `--online` when reviewing untrusted tags or commits), and `poutine` locally (`--use-native` / Tier A–B) or in CI for defense in depth.

`ci-craft.mjs tests` (`analyze-tests.mjs`) performs strictly bounded, read-only parsing of **JUnit XML**, **CTRF JSON**, **Playwright JSON**, **`go test -json` (`go-json`)**, **Vitest JSON (`vitest-json`)**, and **`.NET TRX` (`trx`)** test reports. Both XML parsers (JUnit and `.NET TRX`) reject `<!DOCTYPE` / `<!ENTITY` declarations (no DTD/XXE resolution) and never use `eval()`. Always treat parsed test names and file paths from untrusted pull requests as untrusted data. Live `glab` profiling in `profile-ci.mjs --platform gitlab --repo <group/project>` is strictly optional and read-only; without `glab` authentication, pipe sanitized exports via `--input <path|->`.
