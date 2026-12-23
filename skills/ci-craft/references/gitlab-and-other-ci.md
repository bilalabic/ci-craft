# GitLab CI/CD & Cross-CI Contract

*`.gitlab-ci.yml` & non-GHA CI (`2026-12-07`). Per-sec billing: `(d/60)*cost_factor` (`--billing-model per-second`).*

## 1. GitLab Primitives & Per-Second Billing

|Lever|Primitive|Caveat|
|-|-|-|
|DAG / Shard|`needs:` / `parallel: N`|`artifacts: false`; 1-indexed `CI_NODE_INDEX`/`TOTAL`|
|Dedup / Cancel|`workflow:rules:` / `interruptible:`|`$CI_OPEN_MERGE_REQUESTS`->`never`; `false` on deploy|
|Queue / Paths|Merge Trains / `rules:changes:compare_to:`|Prepend default-branch `if:`|
|Cache|`key:files:` + `prefix:`|Default **2 files** (`10` needs opt-in flag `increase_ci_cache_key_files_limit`, off in 19.5); `fallback_keys` exact-match only|
|Policy / Zip|`cache:policy:` / `FF_USE_FASTZIP`|`pull` test, `pull-push` build; `zipzstd`, `GIT_DEPTH: "1"`|
|Artifacts|`expire_in:` + `reports:junit:`|Override 30d default|
|Reuse / Docker|`include:component:` / `dind`|`!reference`; `type=registry,mode=max` (`#1512`)|

- **Live `glab`:** `ci-craft.mjs plan --repo <g/p>` (`profile-ci.mjs --platform gitlab`, `Measured-CI-Live`); `--trace`/`--input` defaults to `Replayed-Trace-Fixture`.
- **Lint/sec:** `glab ci lint --dry-run --include-jobs` | `glab ci config compile` | **`poutine` (`v1.1.6`)** for GitLab CI static security checks.

## 2. Hardened `.gitlab-ci.yml` Template

*No Corepack in Node 25+/26 (`corepack enable` = `node:24-slim`). `unprotect: false` leaves first unprotected MR cache cold (`lint` with `needs: []` races cold unless after `prepare`).*

```yaml
workflow:
  auto_cancel: {on_new_commit: interruptible}
  rules:
  - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
  - if: '$CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS'
    when: never
  - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'
default: {image: node:24-slim, interruptible: true, timeout: 20m}
variables: {FF_USE_FASTZIP: "true", CACHE_COMPRESSION_FORMAT: zipzstd, GIT_DEPTH: "1"}
.deps:
  before_script: [corepack enable, pnpm config set store-dir .pnpm-store]
  cache:
    key: {prefix: pnpm, files: [pnpm-lock.yaml, package.json]}
    paths: [.pnpm-store]
    unprotect: false # cold on first unprotected MR
prepare:
  extends: .deps
  cache: {policy: pull-push}
  script: [pnpm install --frozen-lockfile, pnpm build]
  artifacts: {paths: [dist/], expire_in: 1 day}
lint:
  needs: []
  extends: .deps
  cache: {policy: pull}
  rules:
  - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'
  - changes: {paths: ["src/**", package.json, pnpm-lock.yaml], compare_to: "$CI_MERGE_REQUEST_TARGET_BRANCH_NAME"}
  script: [pnpm install --frozen-lockfile --prefer-offline, pnpm lint]
test:
  needs: [{job: prepare, artifacts: true}]
  parallel: 4
  extends: .deps
  cache: {policy: pull}
  script:
  - pnpm install --frozen-lockfile --prefer-offline
  - pnpm test --shard="${CI_NODE_INDEX}/${CI_NODE_TOTAL}" --reporter=junit --outputFile="junit-${CI_NODE_INDEX}.xml"
  artifacts: {when: always, expire_in: 3 days, reports: {junit: "junit-*.xml"}}
```

## 3. Other CI Deltas & Normalized Trace

- **CircleCI:** `CircleCI-Public/mcp-server-circleci` **deprecated `2026-10-21`** -> use CLI or hosted HTTP MCP + pipe via `--input -`. **Buildkite:** dynamic `upload` + `bktest`.
- Replay: `profile-ci.mjs --platform normalized --input trace.json`:

```json
{"schema_version":1,"platform":"github-actions|gitlab-ci|buildkite|circleci|custom","billing_model":"whole-minute-ceil|per-second|flat-concurrency","runs":[{"id":"run-101","workflow":"ci","event":"pr","branch":"main","attempt":1,"conclusion":"success","created_at":"2026-12-07T08:00:00Z","jobs":[{"name":"test","conclusion":"success","runner_labels":["ubuntu-24.04"],"rate_usd_per_min":0.006,"needs":["build"],"created_at":"2026-12-07T08:00:01Z","started_at":"2026-12-07T08:00:12Z","completed_at":"2026-12-07T08:02:18Z","steps":[{"name":"pytest","duration_sec":92.4}]}]}],"cache_usage":{"active_bytes":0,"limit_bytes":10737418240}}
```
