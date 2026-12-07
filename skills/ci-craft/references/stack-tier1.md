# Tier 1 Stack Recipes

*Pin via `pinact run`.*

## 1. JS / TS (Node.js)

- **Node 24/26 LTS** (no Corepack 25+). `pnpm/action-setup@v6` before `setup-node@v7` (`npm` auto-cache needs `packageManager`). No `node_modules` or double-cache.
- **Vitest v5:** `.vitest/blob/`, **`vitest run --changed [ref]`** (vs `vitest related --run <files...>`). **Jest v30:** `--maxWorkers=50%`.

```yaml
steps:
- uses: actions/checkout@v7
  with: {persist-credentials: false}
- uses: pnpm/action-setup@v6 # requires packageManager (else version:)
- uses: actions/setup-node@v7
  with: {node-version: "24", cache: pnpm}
- run: pnpm i --frozen-lockfile && pnpm exec playwright install --with-deps chromium
- run: pnpm exec playwright test --fully-parallel --shard=${{ matrix.s }}/4 --reporter=blob --retries=2
- {if: "!cancelled()", uses: actions/upload-artifact@v7, with: {name: "blob-${{ matrix.s }}", path: blob-report/, compression-level: 0, retention-days: 1}}
```

## 2. Python

- **`setup-uv`:** no float `>=v8`; pin **`v10.4.2`** SHA. `xdist`: `-n auto --dist worksteal`. `rerunfailures`: `MPL-2.0`. `testmon`: serial (SQLite).
- **`pytest-split`:** no `--store-durations` w/ `xdist`; key on `hashFiles` (not `github.sha`); reset cache to prune stale keys.

```yaml
test:
  runs-on: ubuntu-24.04
  timeout-minutes: 20
  outputs: {k: "${{ steps.c.outputs.cache-primary-key }}"}
  strategy: {fail-fast: false, matrix: {g: [1, 2, 3, 4]}}
  steps:
  - uses: actions/checkout@v7
    with: {persist-credentials: false}
  - uses: astral-sh/setup-uv@36300bab3f61b84e19f32b6bd26b7897f3c7e951 # v10.4.2
    with: {enable-cache: true, prune-cache: true}
  - run: uv sync --locked --dev
  - id: c
    uses: actions/cache/restore@v6
    with: {path: .test_durations, key: "pd-${{ hashFiles('**/test_*.py','**/*_test.py','pyproject.toml') }}", restore-keys: pd-}
  - run: cp .test_durations .b 2>/dev/null||true
  - run: uv run pytest --splits 4 --group ${{ matrix.g }} --store-durations --reruns 2
  - if: github.ref == 'refs/heads/main'
    env: {G: "${{ matrix.g }}"}
    run: |
      python3 - <<'EOF'
      import json,os
      def rd(p):
       try:
        with open(p) as f: d=json.load(f); return d if isinstance(d, dict) else {}
       except (OSError,ValueError): return {}
      b,a=rd(".b"),rd(".test_durations")
      with open(f"d-{os.environ['G']}.json","w") as o: json.dump({k:v for k,v in a.items() if b.get(k)!=v},o)
      EOF
  - {if: "github.ref == 'refs/heads/main'", uses: actions/upload-artifact@v7, with: {name: "pd-${{ matrix.g }}", path: "d-${{ matrix.g }}.json", retention-days: 1}}
merge:
  needs: [test]
  if: "!cancelled() && github.ref == 'refs/heads/main'"
  runs-on: ubuntu-24.04
  timeout-minutes: 5
  steps:
  - {id: c, uses: actions/cache/restore@v6, with: {path: .test_durations, key: "${{ needs.test.outputs.k }}", restore-keys: pd-}}
  - {uses: actions/download-artifact@v8, with: {path: ds, pattern: "pd-*", merge-multiple: true}}
  - id: m
    run: |
      python3 - <<'EOF'
      import glob,json,os
      def rd(p):
       try:
        with open(p) as f: d=json.load(f); return d if isinstance(d, dict) else {}
       except (OSError,ValueError): return {}
      fs=sorted(glob.glob("ds/d-*.json")); m=rd(".test_durations")
      for f in fs: m.update(rd(f))
      if fs and m:
       with open(".test_durations","w") as o: json.dump(m,o,sort_keys=True)
       with open(os.environ["GITHUB_OUTPUT"],"a") as g: g.write("s=1\n")
      EOF
  - {if: "steps.m.outputs.s == '1' && steps.c.outputs.cache-hit != 'true'", uses: actions/cache/save@v6, with: {path: .test_durations, key: "${{ needs.test.outputs.k }}"}}
```

## 3. Rust & Go

- **Rust:** `rust-cache@v2` (LGPL-3.0, `CARGO_INCREMENTAL: 0`). `sccache` -> S3/R2/GCS. `cargo test --doc` separately.
- **Go:** `setup-go@v7`; `go test -race -shuffle=on ./...`; `gotestsum --rerun-fails=2 --rerun-fails-abort-on-data-race`.

```yaml
build:
  runs-on: ubuntu-24.04
  timeout-minutes: 25
  env: {CARGO_INCREMENTAL: 0}
  steps:
  - {uses: actions/checkout@v7, with: {persist-credentials: false}}
  - {uses: Swatinem/rust-cache@v2, with: {save-if: "${{ github.ref == 'refs/heads/main' }}"}}
  - {uses: taiki-e/install-action@v2, with: {tool: cargo-nextest}}
  - run: cargo nextest archive --workspace --archive-file nx.tar.zst
  - {uses: actions/upload-artifact@v7, with: {path: nx.tar.zst, archive: false, retention-days: 1}}
test:
  needs: [build]
  runs-on: ubuntu-24.04
  timeout-minutes: 15
  strategy: {fail-fast: false, matrix: {p: [1, 2, 3, 4]}}
  steps:
  - {uses: actions/checkout@v7, with: {persist-credentials: false}} # opt. if self-contained
  - {uses: taiki-e/install-action@v2, with: {tool: cargo-nextest}}
  - {uses: actions/download-artifact@v8, with: {name: nx.tar.zst, path: .}}
  - run: cargo nextest run --archive-file nx.tar.zst --workspace-remap . --partition "hash:${{ matrix.p }}/4" --retries 2
```

## 4. Docker, Remote Caches & Postgres `tmpfs`

- `mise-action@v5` (`5.5.0`, `node24`). **Profile:** `docker buildx history inspect|logs|trace`.
- **Remote cache:** `turborepo-remote-cache` (MIT); **Nx** OpenAPI HTTP (`CVE-2025-36852`); `buchgr/bazel-remote` (Apache-2.0; Bazel/Pants Apache-2.0).
- **Postgres `tmpfs`:** no `--name`; no multi-stmt `psql -c` (`25001`) or `docker restart` (wipes `--tmpfs`; `tmpfs` skips disk `fsync`). **PG 18+:** `VOLUME /var/lib/postgresql` (`PGDATA=/var/lib/postgresql/18/docker`).

```yaml
services: # (a) reloadable only
  postgres:
    image: postgres:17-alpine
    env: {POSTGRES_USER: ci, POSTGRES_PASSWORD: ci, POSTGRES_DB: test}
    ports: ["5432:5432"]
    options: --tmpfs /var/lib/postgresql/data:rw,noatime,size=512m --shm-size=256m --health-cmd "pg_isready -U ci -d test" --health-interval 5s --health-retries 5
steps:
- env: {PG_CONTAINER: "${{ job.services.postgres.id }}"}
  run: docker exec "$PG_CONTAINER" psql -U ci -d test -v ON_ERROR_STOP=1 -c "ALTER SYSTEM SET synchronous_commit = off;" -c "SELECT pg_reload_conf();"
```

*(b) Non-reloadable:* `docker run -d --rm --tmpfs /var/lib/postgresql/data:rw,noatime,size=512m --shm-size=256m -p 5432:5432 -e POSTGRES_PASSWORD=ci postgres:17-alpine -c fsync=off -c full_page_writes=off -c shared_buffers=256MB`
