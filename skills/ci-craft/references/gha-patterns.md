# GitHub Actions Patterns

*Pin `uses:` via `pinact run`. Tags: `platform-baseline.md`.*

## 1. Merge Queue & Platform Deltas

- **`merge_group` hang:** Required workflows must include `merge_group:` or hang; keep `cancel-in-progress: false` + `fail-fast: false` on `merge_group`. Fast PR lane (`!github.event.pull_request.draft`) vs full `merge_group` lane; batch/bisect trims discarded speculation.
- **2026 deltas:** `runs-on: ${{ vars.CI_LINUX_RUNNER || 'ubuntu-24.04' }}`; YAML `&`/`*` anchors; `workflow_dispatch` **25 inputs**; Cache v2 **`200 uploads/min`** -> GHCR cache; `actions/scaleset`; `actions/attest-build-provenance@v4.2.2`; OTel `cicd.*` (`dash0hq/otel-cicd-action@v4`, no fork checkout on `workflow_run`).

## 2. Build-Once-Test-Many

Run `calc-breakeven.mjs split`; merge `<60s` jobs. Pre-pack `tar --zstd -cf "d-$P.tar.zst" dist/`. **`upload-artifact@v7` `archive: false` ignores `name:`** (`409` on collisions) — embed the matrix key in `path: "d-${{ matrix.p }}.tar.zst"` (`retention-days: 1`), then fetch via `download-artifact@v8` `name: "d-${{ matrix.p }}.tar.zst"` across test shards (`permissions: {contents: read}`).

## 3. Path Filter & Gate (`ubuntu-slim`)

Require only `if: always()` gate on `ubuntu-slim` (`$.002/m`, no Docker/`services:`).

```yaml
permissions: {}
jobs: # pin via pinact
  diff-a: # fail-open on merge_group, schedule, workflow_dispatch
    runs-on: ubuntu-slim
    timeout-minutes: 5
    permissions: {contents: read, pull-requests: read}
    outputs: {api: "${{ steps.f.outcome == 'skipped' || steps.f.outputs.api == 'true' }}"}
    steps:
    - {if: "github.event_name == 'push'", uses: actions/checkout@v7, with: {fetch-depth: 0, filter: blob:none, persist-credentials: false}}
    - {id: f, if: "!contains(fromJSON('[\"merge_group\",\"schedule\",\"workflow_dispatch\"]'), github.event_name)", uses: dorny/paths-filter@v4, with: {filters: "api: ['api/**']"}}
  diff-b: # --no-renames avoids blob:none lazy fetch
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
        [[ -d packages ]] || { printf ''|out; exit 0; }
        if [[ $GITHUB_EVENT_NAME == pull_request && -n $B ]]; then R="$B...HEAD"
        elif [[ $GITHUB_EVENT_NAME == push && -n $P && ! $P =~ ^0+$ ]] && git cat-file -e "$P^{commit}" 2>/dev/null; then R="$P...HEAD"
        else find packages -mindepth 1 -maxdepth 1 -type d -printf '%f\n'|sort|out; exit 0; fi
        git diff --name-only --no-renames --diff-filter=ACMRD "$R" -- packages/|cut -d/ -f2|sort -u|while read -r d; do [[ -d "packages/$d" ]]&&echo "$d"; done|out
  pkg: {needs: [diff-b], if: "needs.diff-b.outputs.m != '[]'", runs-on: ubuntu-24.04, permissions: {contents: read}, strategy: {matrix: {p: "${{ fromJSON(needs.diff-b.outputs.m) }}"}}, steps: [{env: {P: "${{ matrix.p }}"}, run: './test.sh "$P"'}]}
  gate: {name: CI Gate, needs: [diff-a, diff-b, pkg], if: always(), runs-on: ubuntu-slim, steps: [{env: {R: "${{ toJSON(needs.*.result) }}"}, run: 'jq -ne --argjson r "$R" "(\$r|length>0) and (\$r|all(.==\"success\" or .==\"skipped\"))" >/dev/null'}]}
```

## 4. Split Cache & GHCR Buildx

Save on `main` only (`cache-mode: none` on releases). **Prefer a separate `main` push job** so PRs stay `packages: read`.

```yaml
jobs: # pin via pinact
  image:
    runs-on: ${{ vars.CI_LINUX_RUNNER || 'ubuntu-24.04' }}
    timeout-minutes: 20
    permissions: {contents: read, packages: write} # split push job in prod
    steps:
    - {uses: actions/checkout@v7, with: {persist-credentials: false}}
    - {id: r, run: 'm=0; [[ $GITHUB_EVENT_NAME == push && $GITHUB_REF == refs/heads/main ]] && m=1; printf "n=%s\nm=%s\n" "${GITHUB_REPOSITORY,,}" "$m" >> "$GITHUB_OUTPUT"'}
    - {id: c, uses: actions/cache/restore@v6, with: {path: dist/, key: "d-${{ runner.os }}-${{ hashFiles('pnpm-lock.yaml','src/**') }}"}}
    - {if: "steps.c.outputs.cache-hit != 'true'", run: ./build.sh}
    - {if: "steps.r.outputs.m=='1' && steps.c.outputs.cache-hit!='true'", uses: actions/cache/save@v6, with: {path: dist/, key: "${{ steps.c.outputs.cache-primary-key }}"}}
    - uses: docker/setup-buildx-action@v4
    - {if: "steps.r.outputs.m=='1'", uses: docker/login-action@v4, with: {registry: ghcr.io, username: "${{ github.actor }}", password: "${{ secrets.GITHUB_TOKEN }}"}}
    - uses: docker/build-push-action@v7
      with:
        context: .
        push: ${{ steps.r.outputs.m == '1' }}
        tags: ghcr.io/${{ steps.r.outputs.n }}/api:${{ github.sha }}
        cache-from: type=registry,ref=ghcr.io/${{ steps.r.outputs.n }}/api:cache
        cache-to: "${{ steps.r.outputs.m=='1' && format('type=registry,ref=ghcr.io/{0}/api:cache,mode=max',steps.r.outputs.n) || '' }}"
```

## 5. Hardened AI-Agent Trigger (`gh-aw`)

```yaml
on: {issue_comment: {types: [created]}}
permissions: {}
jobs: # read-only agent; separate write job consumes safe-output artifact
  agent:
    if: "contains(github.event.comment.body,'@agent') && contains(fromJSON('[\"OWNER\",\"MEMBER\",\"COLLABORATOR\"]'),github.event.comment.author_association)"
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    permissions: {contents: read}
    steps:
    - {uses: step-security/harden-runner@v2.24.0, with: {egress-policy: block, allowed-endpoints: "api.github.com:443 api.anthropic.com:443"}} # pin via pinact
    - {uses: actions/checkout@v7, with: {persist-credentials: false}} # pin via pinact
```

## 6. Verify & No-Node `gh api` Fallback

`:ro` Docker: `rhysd/actionlint:1.7.12`, `ghcr.io/zizmorcore/zizmor:1.33.1 --offline /repo` (`-v "${PWD}:/repo:ro"`).

```sh
gh api --paginate "repos/<o>/<r>/actions/runs/<id>/jobs?filter=all&per_page=100" --jq '.jobs[]|select(.created_at and .started_at and .completed_at)|{a:.run_attempt,n:.name,l:.labels,q:([((.started_at|fromdateiso8601)-(.created_at|fromdateiso8601)),0]|max),s:([((.completed_at|fromdateiso8601)-(.started_at|fromdateiso8601)),0]|max)}'
```
