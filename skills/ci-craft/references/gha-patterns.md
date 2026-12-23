# GitHub Actions Patterns

*Pin `uses:` via `pinact run`; tags in `assets/baseline.json`.*

## 1. Merge Queue & Platform Deltas

- **`merge_group`:** Required workflows need `merge_group:` (`cancel-in-progress: false`, `fail-fast: false`) or stall; split fast PR (`!github.event.pull_request.draft`) vs full `merge_group` + batch/bisect.
- **2026 deltas:** `vars.CI_LINUX_RUNNER || 'ubuntu-24.04'`; YAML `&`/`*`; `workflow_dispatch` **25 inputs**; Cache v2 **`200/min`** -> GHCR; `actions/scaleset`; `attest-build-provenance@v4.2.2`; `dash0hq/otel-cicd-action@v4` (no fork checkout on `workflow_run`).

## 2. Build-Once-Test-Many

Price splits via `ci-craft.mjs plan`; merge `<60s` slack-shadow jobs. Pre-pack `tar --zstd -cf "d-$P.tar.zst" dist/`. **`upload-artifact@v7` `archive: false` ignores `name:`** (`409`) — embed key in `path: "d-${{ matrix.p }}.tar.zst"` (`retention-days: 1`); fetch via `download-artifact@v8` `name:`.

## 3. Path Filter & Fail-Closed Gate (`ubuntu-slim`)

Gate only `if: always()` on `$0.002/m` `ubuntu-slim` (no Docker/`services:`). For `dorny/paths-filter@v4` (`pull-requests: read`), skip on `merge_group`/`schedule`/`workflow_dispatch` and output `steps.f.outcome=='skipped'||steps.f.outputs.k=='true'`:

```yaml
permissions: {}
jobs:
  diff: # --no-renames for blob:none
    runs-on: ubuntu-slim
    timeout-minutes: 5
    permissions: {contents: read}
    outputs: {m: "${{ steps.d.outputs.m }}"}
    steps:
    - {uses: actions/checkout@v7, with: {fetch-depth: 0, filter: blob:none, persist-credentials: false}}
    - id: d
      env: {B: "${{ github.event.pull_request.base.sha }}", P: "${{ github.event.before }}"}
      run: |
        set -euo pipefail; out(){ jq -Rsc 'split("\n")-[""]'|sed 's/^/m=/'>>"$GITHUB_OUTPUT"; }
        [[ -d packages ]]||{ printf ''|out; exit 0; }
        if [[ $GITHUB_EVENT_NAME == pull_request && -n $B ]]; then R="$B...HEAD"
        elif [[ $GITHUB_EVENT_NAME == push && -n $P && ! $P =~ ^0+$ ]]&&git cat-file -e "$P^{commit}" 2>/dev/null; then R="$P...HEAD"
        else find packages -mindepth 1 -maxdepth 1 -type d -printf '%f\n'|sort|out; exit 0; fi
        git diff --name-only --no-renames --diff-filter=ACMRD "$R" -- packages/|cut -d/ -f2|sort -u|while read -r d; do [[ -d "packages/$d" ]]&&echo "$d"; done|out
  pkg:
    needs: [diff]
    if: needs.diff.outputs.m != '[]'
    runs-on: ubuntu-24.04
    permissions: {contents: read}
    strategy: {fail-fast: false, matrix: {p: "${{ fromJSON(needs.diff.outputs.m) }}"}}
    steps: [{env: {P: "${{ matrix.p }}"}, run: './test.sh "$P"'}]
  gate:
    name: CI Gate
    needs: [diff, pkg]
    if: always()
    runs-on: ubuntu-slim
    steps:
    - env: {R: "${{ toJSON(needs.*.result) }}"}
      run: 'jq -ne --argjson r "$R" "(\$r|length>0)and(\$r|all(.==\"success\"or.==\"skipped\"))" >/dev/null'
```

## 4. Split Cache & GHCR Buildx

Save on `main` only (`cache-mode: none` on releases); split `main` push job in prod.

```yaml
jobs:
  image:
    runs-on: ${{ vars.CI_LINUX_RUNNER || 'ubuntu-24.04' }}
    timeout-minutes: 20
    permissions: {contents: read, packages: write}
    env: {IMG: ghcr.io/org/api} # lowercase org/repo
    steps:
    - {uses: actions/checkout@v7, with: {persist-credentials: false}}
    - {id: c, uses: actions/cache/restore@v6, with: {path: dist/, key: "d-${{ runner.os }}-${{ hashFiles('pnpm-lock.yaml','src/**') }}"}}
    - {if: "steps.c.outputs.cache-hit!='true'", run: ./build.sh}
    - {if: "github.ref=='refs/heads/main'&&steps.c.outputs.cache-hit!='true'", uses: actions/cache/save@v6, with: {path: dist/, key: "${{ steps.c.outputs.cache-primary-key }}"}}
    - uses: docker/setup-buildx-action@v4
    - {if: "github.ref=='refs/heads/main'", uses: docker/login-action@v4, with: {registry: ghcr.io, username: "${{ github.actor }}", password: "${{ secrets.GITHUB_TOKEN }}"}}
    - uses: docker/build-push-action@v7
      with:
        context: .
        push: ${{ github.ref == 'refs/heads/main' }}
        tags: ${{ env.IMG }}:${{ github.sha }}
        cache-from: type=registry,ref=${{ env.IMG }}:cache
        cache-to: ${{ github.ref == 'refs/heads/main' && format('type=registry,ref={0}:cache,mode=max', env.IMG) || '' }}
```

## 5. Output Taint, Composite Safety & AI Triggers

`$GITHUB_OUTPUT`/`$GITHUB_ENV` (`steps.*.outputs.*`) and `jobs.<id>.outputs` (`needs.*.outputs.*`) carry taint: never interpolate in `run:`, `sh -c`, or AI `prompt:` (`env:` for shell, allowlist exports). Local `./.github/{actions,workflows}/*` inherit `pull_request_target`/`workflow_run` secrets: ban untrusted `checkout` `ref:` and lock `with:` to `inputs:`.

```yaml
on: {issue_comment: {types: [created]}}
permissions: {}
jobs: # read-only; separate job writes safe-output
  agent:
    if: "contains(github.event.comment.body,'@agent') && contains(fromJSON('[\"OWNER\",\"MEMBER\",\"COLLABORATOR\"]'),github.event.comment.author_association)"
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    permissions: {contents: read}
    steps:
    - {uses: step-security/harden-runner@v2.24.0, with: {egress-policy: block, allowed-endpoints: "api.github.com:443 api.anthropic.com:443"}}
    - {uses: actions/checkout@v7, with: {persist-credentials: false}}
```

## 6. Composite Action & No-Node `gh api` Fallback

`uses: bilalabic/ci-craft@v2` runs in `<2s` on `ubuntu-slim` (`command: audit|plan|verify|orchestrate`, `sarif-file`).

```yaml
steps: # runs-on: ubuntu-slim
- {uses: actions/checkout@v7, with: {fetch-depth: 2, persist-credentials: false}}
- {uses: bilalabic/ci-craft@v2, with: {command: verify, before: HEAD~1}}
```

```sh
gh api --paginate "repos/<o>/<r>/actions/runs/<id>/jobs?filter=all&per_page=100" --jq '.jobs[]|select(.created_at and .started_at and .completed_at)|(.created_at|fromdateiso8601)as $c|(.started_at|fromdateiso8601)as $s|(.completed_at|fromdateiso8601)as $e|{a:.run_attempt,n:.name,l:.labels,q:([$s-$c,0]|max),s:([$e-$s,0]|max)}'
```
