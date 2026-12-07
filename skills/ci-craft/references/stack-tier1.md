# Tier 1 Stack Recipes

*Pin via `pinact run`. Prefer native tool upgrades over larger runners.*

## 1. 2026 Native Toolchain Fast-Path

- **JS/TS:** `typescript@7` (`tsgo`, `~10x`; `typescript-go` archived); Oxlint + `tsgolint@7` (`oxfmt` beta — don't default); Vite 8 + Rolldown; Biome v2.
- **Python:** Astral `ty` `1.x` (GA `2026-12-01`) + `ruff` + `uv`.
- **Rust:** `mold` v3 / `wild-linker/wild` + `rustc` parallel frontend.
- **Build/Nix:** Bazel 9 (no `WORKSPACE`, Bzlmod only); `meta/buck2`; `magic-nix-cache-action@v15`.

## 2. JS / TS (Node.js)

Node 24/26 LTS (no Corepack 25+). `pnpm/action-setup@v6` before `setup-node@v7` (`packageManager` / `devEngines.packageManager`). No `node_modules` cache.
`node:test` (v24/v26): native erasable TS + `--test-rerun-failures`. Vitest v5: `.vitest/blob/`, `vitest run --changed`. Jest v30: `--maxWorkers=50%`. Playwright: `--fail-on-flaky-tests` + Speedboard merge.

```yaml
steps: # permissions: {contents: read}
- {uses: actions/checkout@v7, with: {persist-credentials: false}}
- uses: pnpm/action-setup@v6
- {uses: actions/setup-node@v7, with: {node-version: "24", cache: pnpm}}
- run: pnpm i --frozen-lockfile && pnpm exec playwright install --with-deps chromium
- {env: {S: "${{ matrix.s }}"}, run: 'pnpm exec playwright test --fully-parallel --shard="$S/4" --reporter=blob --retries=2'}
- {if: "!cancelled()", uses: actions/upload-artifact@v7, with: {name: "blob-${{ matrix.s }}", path: blob-report/, compression-level: 0, retention-days: 1}}
```

## 3. Python (`setup-uv` + `pytest-split`)

Pin **`v10.4.2`** SHA (`enable-cache: auto`; no float `>=v8`). `xdist`: `-n auto --dist worksteal` (no `--store-durations`). `rerunfailures`: MPL-2.0. `testmon`: serial.

```yaml
test:
  runs-on: ubuntu-24.04
  timeout-minutes: 20
  permissions: {contents: read}
  outputs: {k: "${{ steps.c.outputs.cache-primary-key }}"}
  strategy: {fail-fast: false, matrix: {g: [1, 2, 3, 4]}}
  steps:
  - {uses: actions/checkout@v7, with: {persist-credentials: false}}
  - {uses: astral-sh/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951, with: {enable-cache: auto, prune-cache: true}} # v10.4.2
  - {id: c, uses: actions/cache/restore@v6, with: {path: .test_durations, key: "pd-${{ hashFiles('**/test_*.py','**/*_test.py','pyproject.toml') }}", restore-keys: pd-}}
  - {env: {G: "${{ matrix.g }}"}, run: 'cp .test_durations .b 2>/dev/null||echo "{}">.b; uv sync --locked --dev && uv run pytest --splits 4 --group "$G" --store-durations --reruns 2; [[ $GITHUB_REF == refs/heads/main && -s .test_durations ]] && jq -n --slurpfile b .b --slurpfile a .test_durations "(\$a[0]//{})|with_entries(select((\$b[0]//{})[.key]!=.value))" > "d-$G.json" || true'}
  - {if: "github.ref == 'refs/heads/main'", uses: actions/upload-artifact@v7, with: {name: "pd-${{ matrix.g }}", path: "d-${{ matrix.g }}.json", retention-days: 1}}
merge:
  needs: [test]
  if: "success() && github.ref == 'refs/heads/main' && needs.test.outputs.k != ''"
  runs-on: ubuntu-24.04
  permissions: {contents: read}
  steps:
  - {id: c, uses: actions/cache/restore@v6, with: {path: .test_durations, key: "${{ needs.test.outputs.k }}", restore-keys: pd-}}
  - {uses: actions/download-artifact@v8, with: {path: ds, pattern: "pd-*", merge-multiple: true}}
  - {id: m, run: '[ -s .test_durations ]||echo "{}">.test_durations; jq -sS add .test_durations ds/d-*.json 2>/dev/null >.m && mv .m .test_durations && echo s=1>>"$GITHUB_OUTPUT" || true'}
  - {if: "steps.m.outputs.s=='1' && steps.c.outputs.cache-hit!='true'", uses: actions/cache/save@v6, with: {path: .test_durations, key: "${{ needs.test.outputs.k }}"}}
```

## 4. Rust & Go

- **Rust:** `rust-cache@v2` (LGPL-3.0, `CARGO_INCREMENTAL: 0`); `sccache` (S3/R2/GCS); `cargo-nextest -E 'rdeps(...)'`; `cargo test --doc` separately.
- **Go:** `setup-go@v7`; `go test -race -shuffle=on ./...`; **`testing/synctest`** (GA 1.25+, virtual clock, `net.Pipe`); `gotestsum --rerun-fails=2 --rerun-fails-abort-on-data-race`.

```yaml
build:
  runs-on: ubuntu-24.04
  permissions: {contents: read}
  env: {CARGO_INCREMENTAL: 0}
  steps:
  - {uses: actions/checkout@v7, with: {persist-credentials: false}}
  - {uses: Swatinem/rust-cache@v2, with: {save-if: "${{ github.ref=='refs/heads/main' }}"}}
  - {uses: taiki-e/install-action@v2, with: {tool: cargo-nextest}}
  - run: cargo nextest archive --workspace --archive-file nx.tar.zst
  - {uses: actions/upload-artifact@v7, with: {path: nx.tar.zst, archive: false, retention-days: 1}}
test: # add checkout + --workspace-remap . if tests read repo files
  needs: [build]
  runs-on: ubuntu-24.04
  permissions: {contents: read}
  strategy: {fail-fast: false, matrix: {p: [1, 2, 3, 4]}}
  steps:
  - {uses: taiki-e/install-action@v2, with: {tool: cargo-nextest}}
  - {uses: actions/download-artifact@v8, with: {name: nx.tar.zst}}
  - {env: {P: "${{ matrix.p }}"}, run: 'cargo nextest run --archive-file nx.tar.zst --partition "hash:$P/4" --retries 2'}
```

## 5. Docker, Remote Caches & Postgres

`mise-action@v5`; `docker buildx history inspect|logs|trace`. Caches: `turborepo-remote-cache` (MIT), Nx OpenAPI HTTP (`CVE-2025-36852`), `bazel-remote` (Apache-2.0).
**PGlite:** WASM PG (`~3 MB`, **single-conn caveat**). **PG `tmpfs`:** no `--name`, no `docker restart`, no multi-stmt `psql -c` (`25001`). Paths: **PG 17** `/var/lib/postgresql/data` | **PG 18** `/var/lib/postgresql` | **PG 19** `/var/lib/postgresql/19/docker`.

```yaml
services:
  postgres:
    image: postgres:17-alpine
    env: {POSTGRES_USER: ci, POSTGRES_PASSWORD: ci, POSTGRES_DB: test} # test-only password
    ports: ["5432:5432"]
    options: --tmpfs /var/lib/postgresql/data:rw,noatime,size=512m --shm-size=256m --health-cmd "pg_isready -U ci"
steps: [{env: {PG: "${{ job.services.postgres.id }}"}, run: 'docker exec "$PG" psql -U ci -d test -v ON_ERROR_STOP=1 -c "ALTER SYSTEM SET synchronous_commit=off;" -c "SELECT pg_reload_conf();"'}]
```

*Non-reloadable:* pass `-c fsync=off -c full_page_writes=off` to `docker run --tmpfs ... postgres:17-alpine`.
