# Tier 1 Stack Recipes (Deep Verified)

Pin major tags via `pinact run` (`--verify`).

## 1. JS / TS (Node.js)

- **Node `24` LTS** (`22` EOL Apr 2027). Put `pnpm/action-setup@v6` (`v6.1.1`)
  **before** `setup-node@v7`: **`v6+` auto-caches `npm` only** -- set
  `cache: "pnpm"` (`package-manager-cache: false` on releases). Never cache `node_modules`.
- `node --test`: built-in (`>=22`). **Vitest `v5`:** `.vitest/blob/`, `vitest related --changed`.
- **Playwright:** `--fully-parallel --shard`, blob (`compression-level: 0`) + `merge-reports`.
- **Jest `v30`:** `--shard`; **`--runInBand` hurts multi-core CI** (use `--maxWorkers=50%`).

```yaml
# pin via pinact
steps:
  - uses: actions/checkout@v7
    with: { persist-credentials: false }
  - uses: pnpm/action-setup@v6
    with: { run_install: false }
  - uses: actions/setup-node@v7
    with: { node-version: "24", cache: "pnpm" }
  - run: pnpm install --frozen-lockfile
  - run: pnpm exec playwright install --with-deps chromium
  - run: pnpm exec playwright test --fully-parallel --shard=${{ matrix.s }}/4 --reporter=blob --retries=2
  - if: ${{ !cancelled() }}
    uses: actions/upload-artifact@v7
    with: { name: "blob-${{ matrix.s }}", path: blob-report/, compression-level: 0, retention-days: 1 }
```

## 2. Python

- **`setup-uv`:** **no floating major tags `>= v8.0.0`**; pin exact semver/SHA
  (`v10.4.0` below) + `prune-cache: true`.
- **`pytest-xdist`:** `-n auto --dist worksteal`. **`pytest-rerunfailures`:** `MPL-2.0`.
- **`pytest-split`:** omit `--store-durations` under `xdist`; delta-merge on `main`.
- **`pytest-testmon`:** SQLite `.testmondata` locks under `xdist` (run serial on PRs).

```yaml
# pin major tags via pinact; setup-uv SHA is v10.4.0
test:
  runs-on: ubuntu-24.04
  timeout-minutes: 20
  strategy: { fail-fast: false, matrix: { g: [1, 2, 3, 4] } }
  steps:
    - uses: actions/checkout@v7
      with: { persist-credentials: false }
    - uses: astral-sh/setup-uv@1db35dd8eee11c5894872e0b383ae6c406cf738d # v10.4.0
      with: { enable-cache: true, cache-dependency-glob: uv.lock, prune-cache: true }
    - run: uv sync --locked --dev
    - uses: actions/cache/restore@v6
      with: { path: .test_durations, key: "pd-${{ github.sha }}", restore-keys: pd- }
    - run: '[ -f .test_durations ] && cp .test_durations .b || echo "{}" > .b'
    - run: uv run pytest --splits 4 --group ${{ matrix.g }} --splitting-algorithm least_duration --store-durations --reruns 2
    - if: ${{ github.ref == 'refs/heads/main' }}
      env: { G: "${{ matrix.g }}" }
      run: |
        python3 - <<'EOF'
        import json, os
        b, p = json.load(open(".b")), ".test_durations"
        a = json.load(open(p)) if os.path.exists(p) else {}
        json.dump({k: v for k, v in a.items() if b.get(k) != v}, open(f"d-{os.environ['G']}.json", "w"))
        EOF
    - if: ${{ github.ref == 'refs/heads/main' }}
      uses: actions/upload-artifact@v7
      with: { name: "pd-${{ matrix.g }}", path: "d-${{ matrix.g }}.json", retention-days: 1 }
merge:
  needs: [test]
  if: ${{ !cancelled() && github.ref == 'refs/heads/main' }}
  runs-on: ubuntu-24.04
  timeout-minutes: 5
  steps:
    - uses: actions/cache/restore@v6
      with: { path: .test_durations, key: "pd-${{ github.sha }}", restore-keys: pd- }
    - uses: actions/download-artifact@v8
      with: { path: ds, pattern: "pd-*", merge-multiple: true }
    - run: |
        python3 - <<'EOF'
        import glob, json, os
        p = ".test_durations"
        m = json.load(open(p)) if os.path.exists(p) else {}
        for f in sorted(glob.glob("ds/d-*.json")): m.update(json.load(open(f)))
        json.dump(m, open(p, "w"), sort_keys=True)
        EOF
    - uses: actions/cache/save@v6
      with: { path: .test_durations, key: "pd-${{ github.sha }}" }
```

## 3. Rust

- **`Swatinem/rust-cache@v2` (`LGPL-3.0`):** `uses:` only (never vendor); `CARGO_INCREMENTAL: 0`.
- **`taiki-e/install-action@v2`:** fast prebuilt binaries. **`sccache`:** prefer S3/R2/GCS (not GHA).
- **`cargo-nextest`:** archive `.tar.zst` once. **`upload-artifact@v7` `archive: false`
  ignores `name:`** (download exact filename). Partition `hash:`/`slice:`; run `cargo test --doc` separately.

```yaml
# pin via pinact
build:
  runs-on: ubuntu-24.04
  timeout-minutes: 25
  env: { CARGO_INCREMENTAL: 0 }
  steps:
    - uses: actions/checkout@v7
      with: { persist-credentials: false }
    - uses: Swatinem/rust-cache@v2 # LGPL-3.0
      with: { save-if: "${{ github.ref == 'refs/heads/main' }}" }
    - uses: taiki-e/install-action@v2
      with: { tool: cargo-nextest }
    - run: cargo nextest archive --workspace --archive-file nx.tar.zst
    - uses: actions/upload-artifact@v7
      with: { path: nx.tar.zst, archive: false, retention-days: 1 }
test:
  needs: [build]
  runs-on: ubuntu-24.04
  timeout-minutes: 15
  strategy: { fail-fast: false, matrix: { p: [1, 2, 3, 4] } }
  steps:
    - uses: taiki-e/install-action@v2
      with: { tool: cargo-nextest }
    - uses: actions/download-artifact@v8
      with: { name: nx.tar.zst, path: . }
    - run: cargo nextest run --archive-file nx.tar.zst --partition "hash:${{ matrix.p }}/4" --retries 2
```

## 4. Go

- `actions/setup-go@v7`: auto-caches `GOMODCACHE` + `GOCACHE` (`go.sum`).
- `go test -p <n> -parallel <m> -race -shuffle=on ./...` (watch `n * m`).
- `gotestsum --rerun-fails=2 --rerun-fails-abort-on-data-race`.

## 5. Docker, Polyglot & Ephemeral Postgres

- **`jdx/mise-action@v5`** (`# pin via pinact`; verify runtime live).
- **`moby/buildkit#1512`:** `mode=max` does **NOT** export
  `RUN --mount=type=cache`; put manifest-only `COPY` layers first or use
  remote BuildKit. Use `ubuntu-24.04-arm`, not QEMU.
- **Monorepos:** **Turborepo** (`MIT`, `turbo prune --docker`) | **Nx**
  (**`CVE-2025-36852`**: bucket cache deprecated -> OpenAPI HTTP) |
  **Moon** (`MIT`) | **Pants** (`Apache-2.0`, Py AST) | **Bazel** (v9).
- **`tmpfs` Postgres (CI ONLY):** NO `--name` in `services.options`! Use
  `job.services.postgres.id`. **PG 18+:** `VOLUME` `/var/lib/postgresql`
  (`PGDATA=/var/lib/postgresql/18/docker`).

```yaml
services:
  postgres:
    image: postgres:17-alpine
    env: { POSTGRES_USER: ci, POSTGRES_PASSWORD: ci, POSTGRES_DB: test }
    ports: ["5432:5432"]
    options: --tmpfs /var/lib/postgresql/data:rw,noatime,size=512m --health-cmd "pg_isready -U ci -d test" --health-interval 5s --health-retries 5
steps:
  - env: { PG_CONTAINER: "${{ job.services.postgres.id }}" }
    run: |
      docker exec "$PG_CONTAINER" psql -U ci -d test -v ON_ERROR_STOP=1 -c "ALTER SYSTEM SET fsync=off; ALTER SYSTEM SET synchronous_commit=off; ALTER SYSTEM SET full_page_writes=off; ALTER SYSTEM SET shared_buffers='256MB';"
      docker restart "$PG_CONTAINER"
      for i in $(seq 1 30); do docker exec "$PG_CONTAINER" pg_isready -U ci -d test && exit 0; sleep 1; done; exit 1
```
