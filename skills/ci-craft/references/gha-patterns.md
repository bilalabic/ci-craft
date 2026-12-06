# GitHub Actions Patterns

*Pin `uses:` to 40-char SHAs via `pinact run`. Tags live in `platform-baseline.md`.*

## 1. Concurrency & 3-Tier `merge_group`

- **T1 `pull_request`:** lint/types/affected. **T2 `merge_group`:** full suite/E2E (**required workflows must list `merge_group:` or hang**). **T3 `schedule`:** nightly cold-cache.
- 1 running + 1 pending per `group`; include `merge_group.head_sha` so PR pushes never abort queue runs.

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

## 2. DAG, Checkout & Build-Once-Test-Many

- **Split:** `O_split+max(t1,t2)<O_single+t1+t2` (`calc-breakeven.mjs split`); merge sub-60s jobs.
- **Checkout:** `fetch-depth: 1`, `persist-credentials: false`. History: `fetch-depth: 0` + `filter: blob:none` (**blobless**, not treeless `tree:0`). `sparse-checkout` (cone mode) on ephemeral runners only.
- **`upload-artifact@v7` `archive: false`:** ignores `name:` (uses basename); put matrix key in filename (prevents 409). Read via `download-artifact@v8`; `retention-days: 1`; `compression-level: 0` for zips.

```yaml
jobs:
  build:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    strategy: { fail-fast: false, matrix: { p: [api, web] } }
    steps:
    - uses: actions/checkout@v7 # pin via pinact
      with: { persist-credentials: false }
    - env: { P: "${{ matrix.p }}" }
      run: ./build.sh "$P" && tar --zstd -cf "d-$P.tar.zst" "packages/$P/dist"
    - uses: actions/upload-artifact@v7 # pin via pinact
      with: { path: "d-${{ matrix.p }}.tar.zst", archive: false, retention-days: 1 }
  test:
    needs: [build]
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    strategy: { fail-fast: false, matrix: { p: [api, web], s: [1, 2] } }
    steps:
    - uses: actions/download-artifact@v8 # pin via pinact
      with: { name: "d-${{ matrix.p }}.tar.zst" }
    - env: { P: "${{ matrix.p }}", S: "${{ matrix.s }}" }
      run: tar --zstd -xf "d-$P.tar.zst" && ./test.sh "$P" --shard="$S/2"
```

## 3. Path Filter & `ubuntu-slim` Gate

Require **only** an `if: always()` gate on `ubuntu-slim` (`$0.002/min`, `<=15m`) to avoid skipped-check deadlocks. **`dorny/paths-filter@v4`** needs `pull-requests: read` (PR REST, 3k cap) + `push` blobless checkout; **3-dot `git diff`** has no 3k cap/3rd-party risk (`--diff-filter=ACMR` + `-d` guard; fails open on `merge_group`/`^0+$`).

```yaml
jobs:
  diff:
    runs-on: ubuntu-slim
    timeout-minutes: 5
    permissions: { contents: read, pull-requests: read }
    outputs: { api: "${{ steps.f.outputs.api }}", m: "${{ steps.d.outputs.m }}" }
    steps:
    - if: ${{ github.event_name == 'push' }} # drop if using step d
      uses: actions/checkout@v7 # pin via pinact
      with: { fetch-depth: 0, filter: 'blob:none', persist-credentials: false }
    - id: f
      if: ${{ github.event_name != 'merge_group' }}
      uses: dorny/paths-filter@v4 # pin via pinact
      with: { filters: "api: ['services/api/**','packages/shared/**']" }
    - id: d
      env: { E: "${{ github.event_name }}", B: "${{ github.event.pull_request.base.sha }}", P: "${{ github.event.before }}" }
      run: |
        set -euo pipefail
        if [[ $E == pull_request && -n $B ]]; then R="$B...HEAD"
        elif [[ $E == push && -n $P && ! $P =~ ^0+$ ]] && git cat-file -e "$P^{commit}" 2>/dev/null; then R="$P...HEAD"
        else find packages -mindepth 1 -maxdepth 1 -type d -printf '%f\n'|sort|jq -Rsc 'split("\n")-[""]'|sed 's/^/m=/'>>"$GITHUB_OUTPUT"; exit 0; fi
        git diff --name-only --diff-filter=ACMR "$R" -- packages/|cut -d/ -f2|sort -u|while read -r d; do [[ ! -d "packages/$d" ]]||echo "$d"; done|jq -Rsc 'split("\n")-[""]'|sed 's/^/m=/'>>"$GITHUB_OUTPUT"
  gate:
    name: CI Gate
    needs: [diff]
    if: ${{ always() }}
    runs-on: ubuntu-slim
    timeout-minutes: 5
    steps:
    - env: { R: "${{ toJSON(needs.*.result) }}" }
      run: echo "$R"|jq -e 'any(.=="failure" or .=="cancelled")'>/dev/null && exit 1 || true
```

## 4. Split Cache, `cache-mode` & Buildx

- **Split `restore`/`save@v6` + `lookup-only`:** save on `main` pushes only; `restore-keys` searches current ref before `main`.
- **`cache-mode`:** `none` on releases (`package-manager-cache: false`); keep `read` on low-trust events; skip double-caching.
- **Buildx:** lowercase `${GITHUB_REPOSITORY,,}`; omit `push:` w/ `outputs: type=registry`. **BuildKit `#1512`:** `mode=max` omits `--mount=type=cache`.

```yaml
steps:
- id: r
  env: { E: "${{ github.event_name }}", F: "${{ github.ref }}" }
  run: |
    echo "n=${GITHUB_REPOSITORY,,}" >> "$GITHUB_OUTPUT"
    [[ $E == push && $F == refs/heads/main ]] && echo m=1 >> "$GITHUB_OUTPUT" || echo m=0 >> "$GITHUB_OUTPUT"
- id: lk
  uses: actions/cache/restore@v6 # pin via pinact
  with: { path: dist/, key: "d-${{ runner.os }}-${{ hashFiles('pnpm-lock.yaml') }}", lookup-only: true }
- if: ${{ steps.r.outputs.m == '1' && steps.lk.outputs.cache-hit != 'true' }}
  uses: actions/cache/save@v6 # pin via pinact
  with: { path: dist/, key: "${{ steps.lk.outputs.cache-primary-key }}" }
- uses: docker/setup-buildx-action@v4 # pin via pinact
- if: ${{ steps.r.outputs.m == '1' }}
  uses: docker/login-action@v4 # pin via pinact
  with: { registry: ghcr.io, username: "${{ github.actor }}", password: "${{ secrets.GITHUB_TOKEN }}" }
- uses: docker/build-push-action@v7 # pin via pinact
  with:
    context: .
    tags: "ghcr.io/${{ steps.r.outputs.n }}/api:${{ github.sha }}"
    outputs: "${{ steps.r.outputs.m == '1' && 'type=registry' || '' }}"
    cache-from: "type=registry,ref=ghcr.io/${{ steps.r.outputs.n }}/api:cache"
    cache-to: "${{ steps.r.outputs.m == '1' && format('type=registry,ref=ghcr.io/{0}/api:cache,mode=max', steps.r.outputs.n) || '' }}"
```

## 5. Security & Verification

Route PR `${{ }}` via `env:` + `"$VAR"`. Newline-separated (PS 5.1):

```sh
# Tier A (zizmor json=0-based, sarif=1-based)
actionlint -format '{{json .}}'
zizmor --offline --format=sarif .github/workflows/
ghalint run
pinact run
pinact run --verify
# Tier B (pinned tag, read-only)
docker run --rm -v "${PWD}:/repo:ro" -w /repo rhysd/actionlint:<tag>
docker run --rm -v "${PWD}:/work:ro" ghcr.io/zizmorcore/zizmor:<tag> --offline /work
# Tier C (offline)
node scripts/audit-ci.mjs --mode audit --format json
```

## 6. Zero-Node `gh api --jq` Fallback

Embedded `gojq` (PS 5.1/bash). Use `?filter=all` (default `latest` hides retries), `startedAt,attempt`, `.labels`, null-guards, skew clamp:

```sh
gh run list --workflow ci.yml --status completed --limit 20 --json databaseId,conclusion,event,createdAt,startedAt,attempt
gh api --paginate "repos/{owner}/{repo}/actions/runs/<ID>/jobs?filter=all&per_page=100" --jq '.jobs[]|select(.created_at and .started_at and .completed_at)|{a:.run_attempt,j:.name,l:.labels,q:([0,((.started_at|fromdateiso8601)-(.created_at|fromdateiso8601))]|max),e:([0,((.completed_at|fromdateiso8601)-(.started_at|fromdateiso8601))]|max)}'
gh api repos/{owner}/{repo}/actions/cache/usage
```
