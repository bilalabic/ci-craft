# GitLab CI/CD & Cross-CI Contract

*Load for `.gitlab-ci.yml` or non-GHA CI (`2026-12-06`).*

## 1. GitLab CI/CD Primitives

**Per-second billing:** `(d/60)*cost_factor` — **no rounding tax** (`--billing-model per-second`).

|Lever|Primitive|Caveats|
|-|-|-|
|DAG|`needs:` + `$[[ matrix.ID ]]`|`artifacts: false` trims transfer|
|Shard|`parallel: N`|1-indexed `CI_NODE_INDEX`/`TOTAL`|
|Dedup|`workflow:rules:`|`$CI_OPEN_MERGE_REQUESTS` -> `never`|
|Cancel|`interruptible:` + `auto_cancel:`|`false` on deploy|
|Queue|Merge Trains|Premium/Ultimate (`merge_group` peer)|
|Paths|`rules:changes:compare_to:`|Prepend default-branch `if:` rule|
|Cache|`key:files:` + `prefix:`|**10 files** (19.5; flag `increase_ci_cache_key_files_limit`); **`fallback_keys` exact-match only** (no prefix/wildcards; cannot read `-protected` from unprotected branches)|
|Policy|`cache:policy:`|`pull` test; `pull-push` build|
|Zip|`FF_USE_FASTZIP`, `zipzstd`|`GIT_DEPTH: "1"`; `fastest`|
|Artifacts|`expire_in:` + `reports:junit:`|Override 30d default|
|Reuse|`include:component:`|Replaces `template`; `!reference`|
|Docker|`dind` + `type=registry,mode=max`|BuildKit `#1512`|

- **Live `glab`:** `node <dir>/scripts/profile-ci.mjs --platform gitlab --repo <group/project>` (`Measured-CI-Live`). Piped `--input -` defaults to `Replayed-Trace-Fixture` (override via `--provenance`).
- **Lint:** `glab ci lint --dry-run --include-jobs` | `glab ci config compile`.

## 2. Hardened `.gitlab-ci.yml` Delta

*Corepack removed in Node 25+/26 LTS — `corepack enable` is `node:24-slim` only.*

```yaml
workflow:
  auto_cancel: { on_new_commit: interruptible }
  rules:
    - if: '$CI_PIPELINE_SOURCE == "merge_request_event"'
    - if: '$CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS'
      when: never
    - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'
default:
  image: node:24-slim
  interruptible: true
  timeout: 20m
variables: { FF_USE_FASTZIP: "true", CACHE_COMPRESSION_FORMAT: "zipzstd", GIT_DEPTH: "1" }
.deps:
  before_script: [corepack enable, pnpm config set store-dir .pnpm-store]
  cache:
    key: { prefix: "pnpm", files: [pnpm-lock.yaml, package.json] } # no prefix fallback_keys
    paths: [.pnpm-store]
    unprotect: false
prepare:
  extends: .deps
  cache: { policy: pull-push }
  script: [pnpm install --frozen-lockfile, pnpm build]
  artifacts: { paths: [dist/], expire_in: 1 day }
lint:
  needs: []
  extends: .deps
  cache: { policy: pull }
  rules:
    - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH' # compare_to yields 0 diff on trunk
    - changes: { paths: ["src/**", "package.json", "pnpm-lock.yaml"], compare_to: "refs/heads/main" } # adjust if != main
  script: [pnpm install --frozen-lockfile --prefer-offline, pnpm lint]
test:
  needs: [{ job: prepare, artifacts: true }]
  parallel: 4
  extends: .deps
  cache: { policy: pull }
  script:
    - pnpm install --frozen-lockfile --prefer-offline
    - pnpm test -- --shard="${CI_NODE_INDEX}/${CI_NODE_TOTAL}" --reporter=junit --outputFile="junit-${CI_NODE_INDEX}.xml" # Vitest
  artifacts: { when: always, expire_in: 3 days, reports: { junit: "junit-*.xml" } }
```

## 3. Cross-CI Primitives

|Platform|Billing|Shard|Change Detect|Gate|
|-|-|-|-|-|
|GHA|`ceil(s/60)`|`matrix`|`paths:`/`git diff`|`merge_group`|
|GitLab|`(s/60)*f`|`parallel: N`|`rules:changes`|Merge Trains|
|Buildkite|Self-hosted|`bktest`|Dynamic `upload`|Merge Queue|
|CircleCI|Per-sec|`split`|`path-filtering`|GH MQ API|
|Azure/Jenkins|Conc./self|`matrix`|`trigger.paths`|Auto-complete|

## 4. Normalized Trace (`schema_version: 1`)

`node <dir>/scripts/profile-ci.mjs --platform normalized --input trace.json`:

```json
{
  "schema_version": 1,
  "platform": "github-actions | gitlab-ci | buildkite | circleci | custom",
  "billing_model": "whole-minute-ceil | per-second | flat-concurrency",
  "runs": [{
    "id": "run-101", "workflow": "ci", "event": "pr", "branch": "main",
    "attempt": 1, "conclusion": "success", "created_at": "2026-12-06T08:00:00Z",
    "jobs": [{
      "name": "test", "conclusion": "success", "runner_labels": ["ubuntu-24.04"],
      "rate_usd_per_min": 0.006, "needs": ["build"],
      "created_at": "2026-12-06T08:00:01Z", "started_at": "2026-12-06T08:00:12Z",
      "completed_at": "2026-12-06T08:02:18Z",
      "steps": [{ "name": "pytest", "duration_sec": 92.4 }]
    }]
  }],
  "cache_usage": { "active_bytes": 0, "limit_bytes": 10737418240 }
}
```
