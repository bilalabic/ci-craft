# Platform Baseline

`last_verified: 2026-12-06` | `ttl_days: 90`

Refresh tags live if past TTL or unlisted:

```sh
gh api repos/<owner>/<repo>/releases/latest --jq .tag_name
```

## 1. GitHub Actions Tags (Node 24 Mandate)

Node 20 retired on hosted runners; self-hosted `actions/runner` needs `>= v2.327.1` (`>= v2.320.1` for Cache v2). Pin `uses:` to 40-char SHAs via `pinact run`. Runtime below is Node 24 unless noted.

|Action|Tag (Patch)|Key Late-2026 Notes|
|-|-|-|
|actions/checkout|`@v7`|Blocks unsafe fork PR checkout on `pull_request_target`/`workflow_run`|
|actions/cache|`@v6` (v6.1.0)|`restore@v6`/`save@v6`; Cache v2; honors `cache-mode`|
|actions/upload-artifact|`@v7` (v7.0.2)|`archive: false` single-file ignores `name:` (clash -> 409)|
|actions/download-artifact|`@v8`|Ahead of upload; reads `archive: false`, `merge-multiple`|
|actions/setup-node|`@v7` (v7.2.0)|`v6+` auto-caches `npm` only (`package-manager-cache: false`)|
|actions/setup-python|`@v7` (v7.1+)|Caches `pip`/`pipenv`/`poetry` (not `uv`)|
|actions/setup-go|`@v7`|Auto-caches `GOMODCACHE` + `GOCACHE` with `go.sum`|
|actions/setup-java|`@v6` (v6.3+)|No `@v7`; prefer `gradle/actions/setup-gradle@v6`|
|actions/setup-dotnet|`@v6` (v6.1.0)|Strict `global.json`; `cache: true` requires `packages.lock.json`|
|pnpm/action-setup|`@v6` (v6.1.1)|Run before `setup-node@v7`; `pnpm/setup` for pnpm v11+|
|astral-sh/setup-uv|`v10.4.x` exact|No floating tags `>= v8.0.0`; `v10.4.0` SHA `1db35dd8eee11c5894872e0b383ae6c406cf738d`|
|docker/login-action|`@v4` (v4.8.0)|Replaces `@v3`|
|docker/setup-buildx-action|`@v4`|Unverified patch; needed for `docker-container` driver|
|docker/setup-qemu-action|`@v4`|Unverified patch; skip on Linux ARM64 (`ubuntu-24.04-arm`)|
|docker/metadata-action|`@v6`|Unverified patch; OCI tags/labels|
|docker/build-push-action|`@v7`|Unverified patch; BuildKit `#1512` (`--mount=type=cache`)|
|docker/bake-action|`@v7` (v7.5.x)|Multi-service `docker-bake.hcl` fan-out|
|dorny/paths-filter|`@v4` (v4.0.3)|PR needs `pull-requests: read`; `push` needs `fetch-depth: 0`|
|ruby/setup-ruby|`@v1` (v1.347+)|Rolling `@v1` tracks Node 24; `bundler-cache: true`|
|taiki-e/install-action|`@v2` (v2.90+)|Composite (no Node); fast static CLIs|
|jdx/mise-action|`@v5`|JS (patch/runtime unverified — check live)|

## 2. Hosted Runner Specs & USD/min (Jan 1, 2026)

Up to -39% rate cut; private monthly pools: `$12` Free, `$18` Pro/Team, `$300` Ent. Proposed **`$0.002/min` self-hosted fee is postponed** (`$0.000`). Whole-minute billing rounding (`ceil(s/60)`). **Public standard runners (4c/16GB Linux/Win) are free & unlimited.**

|Standard (Private)|vCPU/RAM/SSD|USD/min|Labels / Notes|
|-|-|-|-|
|Ubuntu Slim (x64)|1/5GB/14GB|$0.002|`ubuntu-slim`; 15m hard cap|
|Ubuntu x64|2/8GB/14GB|$0.006|`ubuntu-24.04`/`26.04` (was $0.008; 8GB RAM)|
|Ubuntu ARM64|2/8GB/14GB|$0.005|`ubuntu-24.04-arm` (-16.7%)|
|Windows x64/arm64|2/8GB/14GB|$0.010|`windows-2025`, `windows-11-arm`|
|macOS arm64/x64|3/7GB; 4/14GB|$0.062|`macos-15`/`26` (M1), `*-intel`|

Larger runners (Team/Ent; billed public & private; ARM64 33-40% cheaper on 4-64c):

|vCPU|RAM/SSD|Lin x64|Lin ARM|Win x64|Win ARM|Extra / Plan Limits|
|-|-|-|-|-|-|-|
|2|8G/75G|$0.006|$0.005|-|$0.008|Std jobs: 20/40/60/500|
|4|16G/150G|$0.012|$0.008|$0.022|$0.014|T4 GPU: $0.052 Lin / $0.102 Win|
|8|32G/300G|$0.022|$0.014|$0.042|$0.026|5c M2 Pro (`macos_xl`): $0.102|
|16|64G/600G|$0.042|$0.026|$0.082|$0.050|12c Intel (`macos_l`): $0.077|
|32|128G/1.2T|$0.082|$0.050|$0.162|$0.098|macOS cap: 5 (Ent: 50)|
|64|256G/2T|$0.162|$0.098|$0.322|$0.194|Matrix max: 256/run|
|96|384G/2T|$0.252|-|$0.552|-|Reusable wf: 10 lvl / 50 uniq|

## 3. Cache Service v2 & Quotas

- **v1 off `2025-04-15`:** v2 uses Azure Blob + Twirp; min `cache` v3.4.0/v4.2.0 (`@actions/cache >= 4.0.0`).
- **Nov 2025 quotas:** `10 GB` free / `7d` idle TTL (hourly LRU; 10 GB max entry). Overages `~$0.07/GB-mo`; retention up to `90d` public / `365d` private.
- **Mid-2026 `cache-mode`:** `read | write | write-only | none`. Low-trust events (`pull_request_target`, `issue_comment`, `workflow_run`) default to `read`.

## 4. Runtime EOL Snapshot

|Runtime|Flag / EOL|EOL Date|Target Active Versions|
|-|-|-|-|
|.NET|8 (LTS) & 9 (STS)|2026-11-10|10 (LTS) & 11 (STS), EOL 2028-11-14|
|Ruby|3.2|2026-03-31|3.3, 3.4, 4.0 (4.0: 2025-12-25)|
|Node.js|20 (EOL); 22 (<5mo)|2026-04-30 / 2027-04-30|24 LTS (2028-04-30), 26 Active LTS|

## 5. Sunsets, Renames, CVEs & Licenses

|Item|Kind|Date|Impact|Replacement / Fix|
|-|-|-|-|-|
|catchpoint/workflow-telemetry-action|404|Pre-12/26|Deleted|step-security/workflow-telemetry-action|
|actions/gh-actions-cache|Archived|Pre-2026|Read-only|Native `gh cache`|
|BuildJet|Shutdown|2026-03-31|Terminated|Hosted/peer runners; `cache@v6`|
|Cirrus Runners/CI|Sunset|2026-04/06|Off Apr-Jun|`openai/tart` (`FSL-1.1-ALv2`)|
|Earthly Cloud|Shutdown|2025-07-16|OSS inactive|`docker/bake-action@v7` / `dagger`|
|philips-labs runner|Rename|2025-01-16|Archived|`github-aws-runners` (`dash0hq`, `zizmorcore`, `bktest`)|
|tj-actions/changed-files|CVE-2025-30066|2025-03-14|v1-v45.0.7|Native `git diff` / `paths-filter@v4` (fix v47.0.6)|
|Nx bucket caches|CVE-2025-36852|2026-05-21|CREEP (9.4)|OpenAPI HTTP remote cache|
|gradle/actions@v6|Split lic.|2026|Default prop.|`cache-provider: basic` (MIT); cache-node EOL Dec 2026|
|Copyleft refs|License|Ongoing|LGPL/AGPL|`LGPL-3.0`: `Swatinem/rust-cache`; `AGPL-3.0`: `megalinter`, `grafana/shared-workflows`, `ubicloud`; `MPL-2.0`: `pytest-rerunfailures`; `CC-BY-SA-4.0`: `trailofbits/skills`|

## 6. Managed Runner Landscape

*Snapshot `2026-12-06` — verify live pricing before procurement. 4c x64 cold builds: `1.37x-2.54x` vs GHA.*

|Platform|Model|Ref 2c Lin*|Billing|Notes|
|-|-|-|-|-|
|Ubicloud|SaaS/OSS KVM|$0.00125-$0.0020|Per-min|Linux-only; `AGPL-3.0`|
|Blacksmith|Firecracker|~$0.004 / $0.0025 arm|Per-min|Bare metal; Orgs only|
|WarpBuild|SaaS/BYOC|~$0.004|Per-min/BYOC|Warm pools (`<10s`)|
|Namespace|Managed VM|~$0.004 base|1m min|NVMe CoW; macOS `6c ~$0.06`|
|Depot|EC2 single-ten.|$20/2k sub|Per-sec|No 1m min; Docker/Bazel cache|
|RunsOn|AWS BYOC|EC2 + EUR 0-3.6k/yr|AWS/sec|Heavy AWS (`>50k min/mo`)|
|ARC / tart|K8s / Mac|Self-hosted|Node/HW|Kata for forks; 2 Mac VMs/host|
