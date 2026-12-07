# Security Policy

## Supported Versions

Security fixes are applied to the latest tagged `1.x` release line on `main`. GitHub **Immutable Releases** is enabled on this repository so published release tags and assets cannot be silently overwritten.

| Version | Supported |
| :--- | :---: |
| `1.2.x` | Yes |
| `1.1.x` | Upgrade to `1.2.x` |
| `1.0.x` | Upgrade to `1.2.x` |
| `< 1.0.0` | No |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for suspected security vulnerabilities (such as command injection, path traversal, indirect prompt-injection bypasses, unsafe workflow template recommendations, or credential exposure).

Instead, report vulnerabilities privately through GitHub **Private Vulnerability Reporting** via [GitHub Security Advisories](https://github.com/bilalabic/ci-craft/security/advisories/new) (`Security` → `Advisories` → `Report a vulnerability`).

Please include:

1. Affected file(s) and commit SHA or release tag (e.g., `v1.2.0`).
2. A clear description of the vulnerability and realistic impact.
3. Minimal reproduction steps or sanitized proof-of-concept payload (never include live tokens or private keys).
4. Suggested mitigation, if known.

We aim to acknowledge private reports within **5 business days** and coordinate a patch and advisory timeline with the reporter before public disclosure.

## Built-In Security Guarantees

The `4` CLI scripts shipped inside `skills/ci-craft/scripts/` (`audit-ci.mjs`, `profile-ci.mjs`, `analyze-tests.mjs`, `calc-breakeven.mjs`) and their `2` shared library modules (`lib/stats.mjs`, `lib/baseline.mjs`) adhere to four strict, CI-tested security invariants:

1. **Strictly read-only execution:** Bundled scripts perform bounded, read-only local filesystem reads (skipping symlinks and enforcing workspace containment inside `--root`, plus byte-bounded reads in `analyze-tests.mjs`) and optional read-only HTTP `GET` API queries via `gh` (GitHub Actions) or `glab` (GitLab CI) only when live profiling (`--repo`) is explicitly invoked. Optional `--use-native` linting in `audit-ci.mjs` runs installed `actionlint`, `zizmor`, and `poutine` read-only; `zizmor` runs `--offline` by default unless the caller explicitly passes `--online` to enable its network-backed audits (such as `impostor-commit`). Scripts **never** modify repository files, create commits/PRs, dispatch/cancel workflows, delete caches, or install packages.
2. **Static literal `execFileSync` (zero `exec()` / zero `shell: true`):** Every subprocess invocation uses a static literal executable name with `execFileSync('<bin>', argv, { shell: false })`, fixed argument arrays, and execution timeouts — never dynamic binary paths or shell string interpolation. Repository slugs and GitLab project paths (`--repo`) reject path-traversal segments (`.` / `..`), leading `-`/`.` characters, and query/fragment delimiters; workflow filters (`--workflow`) disallow `..`, leading `-`, control characters, and query separators.
3. **Indirect prompt-injection sanitization:** Untrusted CI metadata and test reports controlled by external fork PR authors (branch names, workflow titles, job/step names, test/suite/file names) can carry injected instructions or concealed Unicode sequences. Bundled scripts:
   - Never fetch or dump raw PR bodies, commit messages, or step logs into output.
   - Emit strictly typed numeric/enum metrics.
   - Strip ANSI/CSI/OSC-ST/8-bit-CSI escape sequences, ASCII control characters (`\x00–\x1f`, `\x7f`), Unicode format / bidirectional / zero-width spoofing characters (`\p{Cf}`), variation selectors (`U+180B–U+180F`, `U+FE00–U+FE0F`, `U+E0100–U+E01EF`), Unicode Tags (`U+E0000–U+E007F`), and Zalgo combining-mark runs (`\p{M}{3,}`), collapse newlines/whitespace, and truncate untrusted identifier strings to `<= 80` characters via `sanitizeIdentifier()`.
   - Declare untrusted identifier fields explicitly in JSON output metadata (`untrusted_fields` in `audit-ci.mjs`, `profile-ci.mjs`, and `analyze-tests.mjs`).
4. **Zero credential or token logging:** Scripts never read `.env` files and never print `process.env`, `GITHUB_TOKEN`, `GH_TOKEN`, `GITLAB_TOKEN`, or auth headers to `stdout`, `stderr`, or error payloads.

## Supply-Chain & Workflow Hygiene

- **Zero runtime dependencies:** `skills/ci-craft/` contains zero third-party packages (`node_modules/`), zero binary blobs, and zero symlinks.
- **No `curl | sh` recommendations:** Neither the skill nor this repository recommends piping unverified remote scripts directly into a shell. Local tooling installs direct users to official package managers (`brew`, `winget`, `cargo`, `mise`, `aqua`), pinned read-only container invocations, or SHA-256 checksum-verified release archives.
- **Immutable releases & tag protection:** GitHub Immutable Releases and a `refs/tags/v*` repository ruleset protect published `v*` release tags from deletion or force-pushing.
- **Hardened workflow output:** Generated/recommended GitHub Actions workflows enforce explicit least-privilege `permissions:`, `persist-credentials: false`, `timeout-minutes:`, `env:` indirection for PR-derived `${{ }}` values inside `run:`, AI-agent prompt-injection boundary guards (`author_association` + read-only + safe outputs), safe `cache-mode` handling, and commit-SHA pinning guidance.
- **Static enforcement:** `tests/validate-skill.mjs` (`13` automated checks) rejects `exec(` / `shell: true`, `curl ... | sh`, unpinned `.github/workflows/*.yml` `uses:` tags, unallowlisted `owner/repo@<sha>` hashes, unsafe SVG constructs (scripts, filters, gradients, external URLs), and credential patterns on every commit, while `.github/workflows/ci.yml` dogfoods pinned action SHAs, Ubuntu Node `22`/`24`/`26` and Windows Node `24` testing, self-audit (`audit-ci.mjs --fail-on-error`), checksum-verified `actionlint`, and `zizmor`.

## Scope & Limitations

`audit-ci.mjs` defaults to a fast offline **Tier-C heuristic static scan** (`"confidence": "heuristic-fallback"`) when external analyzers are unavailable (or `"native+heuristic"` when `--use-native` delegates to local `actionlint`, `zizmor`, and optional `poutine`). Heuristic scanning is **not** a substitute for full YAML 1.2 AST parsing, expression type-checking, ShellCheck, or taint/dataflow analysis. Always run `actionlint`, `zizmor` (including online audits via `--online` when reviewing untrusted tags/commits), and `poutine` locally (Tier A/B) or in CI for authoritative workflow security verification.

`analyze-tests.mjs` performs strictly bounded, read-only parsing of **JUnit XML**, **CTRF JSON**, **Playwright JSON**, **`go test -json` (`go-json`)**, **Vitest JSON (`vitest-json`)**, and **`.NET TRX` (`trx`)** test reports. Both XML parsers (JUnit and `.NET TRX`) reject `<!DOCTYPE` / `<!ENTITY` declarations (no DTD/XXE resolution) and never use `eval()`. Always treat parsed test names and file paths from untrusted pull requests as untrusted data. Live `glab` profiling in `profile-ci.mjs --platform gitlab --repo <group/project>` is strictly optional and read-only; without `glab` authentication, pipe sanitized exports via `--input <path|->`.
