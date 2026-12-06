# Security Policy

## Supported Versions

Security fixes are applied to the latest tagged `1.x` release line on `main`.

| Version | Supported |
| :--- | :---: |
| `1.0.x` | Yes |
| `< 1.0.0` | No |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for suspected security vulnerabilities (such as command injection, path traversal, indirect prompt-injection bypasses, unsafe workflow template recommendations, or credential exposure).

Instead, report vulnerabilities privately via **GitHub Security Advisories** for this repository:

- **`https://github.com/bilalabic/ci-craft/security/advisories/new`**

Please include:

1. Affected file(s) and commit SHA or release tag (e.g., `v1.0.0`).
2. A clear description of the vulnerability and realistic impact.
3. Minimal reproduction steps or sanitized proof-of-concept payload (never include live tokens or private keys).
4. Suggested mitigation, if known.

We aim to acknowledge reports within **5 business days** and coordinate a patch and advisory timeline with the reporter before public disclosure.

## Built-In Security Guarantees

Every executable script shipped inside `skills/ci-craft/scripts/` (`audit-ci.mjs`, `profile-ci.mjs`, `calc-breakeven.mjs`, `lib/stats.mjs`) adheres to four strict, CI-tested security invariants:

1. **Strictly read-only execution:** Bundled scripts perform bounded, read-only local filesystem reads (skipping symlinks and enforcing workspace containment inside `--root`) and read-only HTTP `GET` API queries via `gh` when live GitHub Actions profiling is explicitly invoked (GitLab CI traces from `glab` or API exports are ingested offline via `--input <path|->`). They **never** modify repository files, create commits/PRs, dispatch/cancel workflows, delete caches, or install packages.
2. **Zero `exec()` / zero `shell: true`:** Subprocess calls exclusively use `execFileSync(bin, argv, { shell: false })` with static argument arrays and execution timeouts — never shell string interpolation. Repository slugs (`--repo`) reject path-traversal segments (`.` / `..`), leading `-`/`.` characters, and query/fragment delimiters; workflow filters (`--workflow`) disallow leading `-`, control characters, and path/query separators (passed as `--workflow=<value>`).
3. **Indirect prompt-injection sanitization:** Untrusted CI metadata controlled by external fork PR authors (branch names, workflow titles, job names, step names) can carry injected instructions or terminal escape sequences. Bundled profilers:
   - Never fetch or dump raw PR bodies, commit messages, or step logs into output.
   - Emit strictly typed numeric/enum metrics.
   - Strip ANSI escape sequences and ASCII control characters (`\x00–\x1f`, `\x7f`), collapse newlines/whitespace, and truncate untrusted identifier strings to `<= 80` characters via `sanitizeIdentifier()`.
   - Declare untrusted identifier fields explicitly in output metadata (`"untrusted_fields": ["workflow", "branch", "job", "step"]`).
4. **Zero credential or token logging:** Scripts never read `.env` files and never print `process.env`, `GITHUB_TOKEN`, `GH_TOKEN`, `GITLAB_TOKEN`, or auth headers to `stdout`, `stderr`, or error payloads.

## Supply-Chain & Workflow Hygiene

- **Zero runtime dependencies:** `skills/ci-craft/` contains zero third-party packages (`node_modules/`), zero binary blobs, and zero symlinks.
- **No `curl | sh` recommendations:** Neither the skill nor this repository recommends piping unverified remote scripts directly into a shell. Local tooling installs direct users to official package managers (`brew`, `winget`, `cargo`, `mise`, `aqua`), pinned read-only container invocations, or SHA-256 checksum-verified release archives.
- **Hardened workflow output:** Generated/recommended GitHub Actions workflows enforce explicit least-privilege `permissions:`, `persist-credentials: false`, `timeout-minutes:`, `env:` indirection for PR-derived `${{ }}` values inside `run:`, safe `cache-mode` handling, and commit-SHA pinning guidance (never fabricated 40-char hashes).
- **Static enforcement:** `tests/validate-skill.mjs` automatically rejects `exec(` / `shell: true`, `curl ... | sh`, unverified 40-char SHAs, and credential patterns on every commit, while `.github/workflows/ci.yml` dogfoods pinned action SHAs, checksum-verified `actionlint`, and `zizmor`.

## Scope & Limitations

`audit-ci.mjs` provides a fast offline **Tier-C heuristic static scan** when external analyzers are unavailable. It is **not** a substitute for full YAML 1.2 AST parsing, expression type-checking, ShellCheck, or taint/dataflow analysis. Always run `actionlint` and `zizmor` locally (Tier A/B) or in CI for authoritative workflow security verification.
