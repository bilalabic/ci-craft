# GitLab CI/CD & Cross-CI Contract

*Load when `.gitlab-ci.yml` or non-GHA CI exists. Verified `2026-12-06`.*

## 1. GitLab CI/CD Late-2026 Primitives

**Per-second billing:** `(job_duration_seconds / 60) * cost_factor` — **no GHA whole-minute rounding tax**. Only fixed overhead `O_job` penalizes splits (use `--billing-model per-second` in `calc-breakeven.mjs`).

|Lever|Primitive|Late-2026 Caveats|
|-|-|-|
|DAG|`needs:` + `artifacts: false` + `$[[ matrix.ID ]]`|Breaks stage barriers; 1:1 matrix mapping|
|Sharding|`parallel: N` (`CI_NODE_INDEX`/`TOTAL`), `parallel:matrix:`|1-indexed (Playwright, Vitest, `pytest-split`)|
|MR dedup|`workflow:rules:` (`$CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS`)|Set `when: never` to stop duplicate MR+branch runs|
|Auto-cancel|`interruptible: true` + `workflow:auto_cancel:on_new_commit:`|`interruptible\|conservative\|none`; `false` on deploy|
|Merge queue|Merge Trains (Premium/Ultimate)|Speculative MR stacking (`merge_group` peer)|
|Path filter|`rules:changes:paths:` + `compare_to: 'refs/heads/main'`|True on new branches/tags/schedules without `compare_to:`|
|Cache key|`cache:key:files:` + `fallback_keys:` (max 5)|Up to **10 files** (GitLab 19.5); no vars in `files:`; `unprotect: false`|
|Cache policy|`cache:policy: pull \| push \| pull-push`|Use `pull` on parallel test jobs; `pull-push` on build|
|Fastzip/clone|`FF_USE_FASTZIP: "true"`, `zipzstd`, `GIT_DEPTH: "1"`|`CACHE_COMPRESSION_LEVEL: "fastest"` + `ARTIFACT_COMPRESSION_LEVEL: "fast"`|
|Artifacts|`artifacts:expire_in:` + `reports:junit:`|Override 30d default; JUnit feeds MR summaries|
|Reuse|`include:component:` (CI/CD Catalog) + `!reference`|Typed `inputs:`; replaces `include:template`|
|Docker cache|`docker:dind` + `docker-container` + `type=registry,mode=max`|BuildKit `#1512`: omits `--mount=type=cache`|

`glab` telemetry (exposes `duration` & `queued_duration` in sec) and validation:

```sh
glab ci list -F json
glab ci get -F json --with-job-details
glab api "projects/:fullpath/pipelines/<PIPELINE_ID>/jobs"
glab ci lint --dry-run --include-jobs
glab ci config compile
```

## 2. Hardened `.gitlab-ci.yml` Example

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

variables:
  FF_USE_FASTZIP: "true"
  CACHE_COMPRESSION_FORMAT: "zipzstd"
  CACHE_COMPRESSION_LEVEL: "fastest"
  ARTIFACT_COMPRESSION_LEVEL: "fast"
  GIT_DEPTH: "1"

stages: [prepare, verify, deploy]

.deps:
  before_script:
    - corepack enable
    - pnpm config set store-dir .pnpm-store
  cache:
    key: { files: [pnpm-lock.yaml, package.json] }
    paths: [.pnpm-store]
    fallback_keys: [pnpm-store-]
    unprotect: false

prepare:
  stage: prepare
  extends: .deps
  cache: { policy: pull-push }
  script: [pnpm install --frozen-lockfile, pnpm build]
  artifacts: { paths: [dist/], expire_in: 1 day }

lint:
  stage: verify
  needs: []
  extends: .deps
  cache: { policy: pull }
  rules:
    - changes: { paths: ["src/**", "package.json", "pnpm-lock.yaml"], compare_to: "refs/heads/main" }
  script: [pnpm install --frozen-lockfile --prefer-offline, pnpm lint]

test:
  stage: verify
  needs: [{ job: prepare, artifacts: true }]
  parallel: 4
  extends: .deps
  cache: { policy: pull }
  script:
    - pnpm install --frozen-lockfile --prefer-offline
    - pnpm test -- --shard="${CI_NODE_INDEX}/${CI_NODE_TOTAL}" --reporter=junit --outputFile="junit-${CI_NODE_INDEX}.xml"
  artifacts: { when: always, expire_in: 3 days, reports: { junit: "junit-*.xml" } }

deploy:
  stage: deploy
  interruptible: false
  needs: [{ job: prepare, artifacts: true }, { job: test, artifacts: false }]
  rules: [{ if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH' }]
  script: [./scripts/deploy.sh]
```

## 3. Portable 8-Primitive Cross-CI Contract

|Primitive|GHA|GitLab CI|Buildkite|CircleCI|Azure Pipelines|Jenkins|
|-|-|-|-|-|-|-|
|Trigger/Concurrency|`concurrency:`|`auto_cancel`+`interruptible`|`cancel_intermediate_builds`|Auto-cancel redundant|`batch:`/PR cancel|`disableConcurrentBuilds`|
|Merge Gate|`merge_group`|Merge Trains|Merge Queue|GH MQ API|PR auto-complete|External queue|
|DAG `needs`|`needs:`|`needs:`+`$[[ matrix.* ]]`|`depends_on:`|`requires:`|`dependsOn:`|`parallel {}`|
|Matrix/Shard|`strategy.matrix`|`parallel: N`/`matrix`|`parallelism:`+`bktest`|`parallelism:`+`split`|`matrix`/`parallel:`|`parallel`|
|Dep Cache|`cache@v6`|`key:files`+`policy: pull`|Agent/S3 plugin|`restore/save_cache`|`Cache@2`|Agent/Stash|
|Change Detect|`paths:`/`git diff`|`rules:changes:compare_to`|Dynamic `upload`|`path-filtering` orb|`trigger.paths`|`changeset`|
|Artifacts|`upload-artifact@v7`|`expire_in`+`junit`|`artifact upload`|`store_artifacts`|`PublishBuildArtifacts`|`archiveArtifacts`|
|Billing/Tel.|`ceil(s/60)` min|`(s/60)*factor` sec|Self-hosted/job|Per-sec (chk min)|Concurrency/min|Self-hosted|

### Normalized Trace Schema (`schema_version: 1`)

Feed to `node scripts/profile-ci.mjs --platform normalized --input trace.json`:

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
