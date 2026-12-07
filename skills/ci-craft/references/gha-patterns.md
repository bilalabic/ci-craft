# GitHub Actions Patterns

*Pin `uses:` via `pinact run`. Tags: `platform-baseline.md`, `assets/baseline.json`.*

## 1. Concurrency, `merge_group` & AI-Agent Guards

- **Required workflows must list `merge_group:` or hang.** Rename: add gate -> merge -> update ruleset -> drop old.
- **AI-agent guards:** draft fast gate (`!github.event.pull_request.draft`); `cancel-in-progress: false` + `fail-fast: false` on `merge_group` (batch + bisect); `<30s` `pre-push` parity; strict `timeout-minutes`.

```yaml
on:
  push: { branches: [main] }
  pull_request:
  merge_group: { types: [checks_requested] }
  schedule: [{ cron: '0 3 * * *' }]
concurrency:
  group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.event.merge_group.head_sha || github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}
```

## 2. Build-Once-Test-Many

Run `<dir>/scripts/calc-breakeven.mjs split`; merge `<60s` jobs. `archive: false` ignores `name:` (embed matrix key).

```yaml
jobs:
  build:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    strategy: {fail-fast: false, matrix: {p: [api, web]}}
    steps:
    - {uses: actions/checkout@v7, with: {persist-credentials: false}}
    - {env: {P: "${{ matrix.p }}"}, run: ./build.sh "$P" && tar --zstd -cf "d-$P.tar.zst" "packages/$P/dist"}
    - {uses: actions/upload-artifact@v7, with: {path: "d-${{ matrix.p }}.tar.zst", archive: false, retention-days: 1}}
  test:
    needs: [build]
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    strategy: {fail-fast: false, matrix: {p: [api, web], s: [1, 2]}}
    steps:
    - {uses: actions/checkout@v7, with: {persist-credentials: false}} # omit if test.sh archived
    - {uses: actions/download-artifact@v8, with: {name: "d-${{ matrix.p }}.tar.zst"}}
    - {env: {P: "${{ matrix.p }}", S: "${{ matrix.s }}"}, run: tar --zstd -xf "d-$P.tar.zst" && ./test.sh "$P" --shard="$S/2"}
```

## 3. Path Filter & Gate (`ubuntu-slim`)

Require **only** an `if: always()` gate on `ubuntu-slim` (`$.002/m`, `<=15m`; **container: no Docker/`services:`**).

```yaml
jobs:
  diff-a: # Option A: paths-filter (3k cap)
    runs-on: ubuntu-slim
    timeout-minutes: 5
    permissions: {contents: read, pull-requests: read}
    outputs: {api: "${{ github.event_name == 'merge_group' || steps.f.outputs.api == 'true' }}"}
    steps:
    - {if: github.event_name == 'push', uses: actions/checkout@v7, with: {fetch-depth: 0, filter: blob:none, persist-credentials: false}}
    - {id: f, if: github.event_name != 'merge_group', uses: dorny/paths-filter@v4, with: {filters: "api: ['api/**','shared/**']"}}
  diff-b: # Option B: zero-dep 3-dot git diff
    runs-on: ubuntu-slim
    timeout-minutes: 5
    outputs: {m: "${{ steps.d.outputs.m }}"}
    steps:
    - {uses: actions/checkout@v7, with: {fetch-depth: 0, filter: blob:none, persist-credentials: false}}
    - id: d
      env: {B: "${{ github.event.pull_request.base.sha }}", P: "${{ github.event.before }}"}
      run: |
        set -euo pipefail
        out(){ jq -Rsc 'split("\n")-[""]'|sed 's/^/m=/'>>"$GITHUB_OUTPUT"; }
        [[ -d packages ]] || { printf ''|out; exit 0; }
        if [[ $GITHUB_EVENT_NAME == pull_request && -n $B ]]; then R="$B...HEAD"
        elif [[ $GITHUB_EVENT_NAME == push && -n $P && ! $P =~ ^0+$ ]] && git cat-file -e "$P^{commit}" 2>/dev/null; then R="$P...HEAD"
        else find packages -mindepth 1 -maxdepth 1 -type d -printf '%f\n'|sort|out; exit 0; fi
        git diff --name-only --diff-filter=ACMRD "$R" -- packages/|cut -d/ -f2|sort -u|while IFS= read -r d; do [[ ! -d "packages/$d" ]]||echo "$d"; done|out
  gate:
    name: CI Gate
    needs: [diff-a, diff-b]
    if: always()
    runs-on: ubuntu-slim
    timeout-minutes: 5
    steps:
    - env: {R: "${{ toJSON(needs.*.result) }}"}
      run: printf '%s\n' "$R" | jq -e 'type == "array" and length > 0 and all(. == "success" or . == "skipped")' >/dev/null
```

## 4. Split Cache, Forks & GHCR Buildx

Save on `main` only (`cache-mode: none` on releases). Key `dist/` w/ source hash. Never run untrusted fork artifacts in `workflow_run` w/ write secrets.

```yaml
jobs:
  image:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    permissions: {contents: read, packages: write}
    steps:
    - id: r
      run: |
        m=0; [[ $GITHUB_EVENT_NAME == push && $GITHUB_REF == refs/heads/main ]] && m=1
        printf 'n=%s\nm=%s\n' "${GITHUB_REPOSITORY,,}" "$m" >> "$GITHUB_OUTPUT"
    - {id: c, uses: actions/cache/restore@v6, with: {path: dist/, key: "d-${{ runner.os }}-${{ hashFiles('pnpm-lock.yaml','src/**') }}", lookup-only: true}}
    - {if: "steps.r.outputs.m=='1' && steps.c.outputs.cache-hit!='true'", uses: actions/cache/save@v6, with: {path: dist/, key: "${{ steps.c.outputs.cache-primary-key }}"}}
    - uses: docker/setup-buildx-action@v4
    - {if: "steps.r.outputs.m=='1'", uses: docker/login-action@v4, with: {registry: ghcr.io, username: "${{ github.actor }}", password: "${{ secrets.GITHUB_TOKEN }}"}} # private: login on PRs for cache-from
    - uses: docker/build-push-action@v7
      with:
        tags: ghcr.io/${{ steps.r.outputs.n }}/api:${{ github.sha }}
        outputs: "${{ steps.r.outputs.m=='1' && 'type=registry' || '' }}"
        cache-from: type=registry,ref=ghcr.io/${{ steps.r.outputs.n }}/api:cache
        cache-to: "${{ steps.r.outputs.m=='1' && format('type=registry,ref=ghcr.io/{0}/api:cache,mode=max', steps.r.outputs.n) || '' }}"
```

## 5. Verification

```sh
docker run --rm -v "${PWD}:/repo:ro" -w /repo rhysd/actionlint:1.7.12
docker run --rm -v "${PWD}:/repo:ro" ghcr.io/zizmorcore/zizmor:1.33.1 --offline /repo
node <dir>/scripts/audit-ci.mjs --mode audit --format json # opt: --use-native
```

*`gh api --paginate` (`?filter=all`, `--slurp`): see `SKILL.md`.*
