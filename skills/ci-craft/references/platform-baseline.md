# Platform Baseline

`last_verified: 2026-12-06` | `ttl_days: 90` | JSON: `assets/baseline.json`

Never downgrade a newer major tag. Refresh: `gh api repos/<o>/<r>/releases/latest --jq .tag_name`

## 1. GitHub Actions Tags (Node 24)

Node 20 retired on hosted runners; self-hosted `>=v2.327.1` (`>=v2.320.1` Cache v2). Pin SHAs w/ `pinact run` (`v5.0.2`). Runtime `node24` unless noted.

|Action|Tag (Patch)|Notes|
|-|-|-|
|actions/checkout|@v7 (7.0.1)|Blocks unsafe fork checkout on priv. events|
|actions/cache|@v6 (6.1.0)|`restore`/`save@v6`; Cache v2; `cache-mode`|
|actions/upload-artifact|@v7 (7.0.2)|`archive: false` ignores `name:` (409)|
|actions/download-artifact|@v8 (8.0.2)|`digest-mismatch: error` default|
|actions/setup-node|@v7 (7.2.0)|Auto-cache `npm` only w/ `packageManager`|
|actions/setup-python|@v7 (7.1.0)|`pip`/`pipenv`/`poetry` (not `uv`)|
|actions/setup-go|@v7 (7.1.0)|Auto-caches `GOMODCACHE`+`GOCACHE`|
|actions/setup-java|@v6 (6.3.0)|No `@v7`; pair `setup-gradle@v6`|
|actions/setup-dotnet|@v6 (6.1.0)|Strict `global.json`; `packages.lock.json`|
|pnpm/action-setup|@v6 (6.1.1)|Before `setup-node`; `pnpm/setup@v3` v11+|
|astral-sh/setup-uv|v10.4.2|No float `>=v8`; `36300bab3f61b84e19f32b6bd26b7897f3c7e951`|
|docker/login-action|@v4 (4.8.0)|Replaces `@v3`|
|docker/setup-buildx-action|@v4 (4.4.1)|`docker-container` driver|
|docker/setup-qemu-action|@v4 (4.4.0)|Skip on `ubuntu-24.04-arm`|
|docker/metadata-action|@v6 (6.2.0)|OCI tags/labels|
|docker/build-push-action|@v7 (7.4.0)|BuildKit `#1512` (`--mount=type=cache`)|
|docker/bake-action|@v7 (7.5.0)|`docker-bake.hcl` fan-out|
|dorny/paths-filter|@v4 (4.0.3)|`pull-requests: read`; `push` depth `0`|
|ruby/setup-ruby|@v1 (1.348.0)|Rolling `@v1`; `bundler-cache: true`|
|taiki-e/install-action|@v2 (2.90.15)|`composite`; static CLIs|
|jdx/mise-action|@v5 (5.5.0)|`node24` verified; polyglot|
|Swatinem/rust-cache|@v2 (2.9.3)|LGPL-3.0 (`uses:` only)|
|gradle/actions|@v6 (6.4.1)|Split lic.; `basic` MIT|
|step-security/workflow-telemetry-action|@v2 (2.0.0)|Replaces `catchpoint`|

## 2. Hosted Runners & USD/min (Jan 1, 2026)

`-39%` cut; private pools `$12`/`$18`/`$300` (Free/Pro-Team/Ent). Self-hosted `$0.002/m` **postponed**. Billing: `ceil(s/60)`. Public std (4c/16G Lin/Win) free.

|Standard|c/RAM/SSD|USD/m|Labels / Caveats|
|-|-|-|-|
|Ubuntu Slim|1/5G/14G|.002|`ubuntu-slim`; 15m; **container (no Docker/`services:`)**|
|Ubuntu x64|2/8G/14G|.006|`ubuntu-24.04`/`26.04` (`/dev/kvm`)|
|Ubuntu ARM|2/8G/14G|.005|`ubuntu-24.04-arm` (**no `/dev/kvm`**)|
|Windows|2/8G/14G|.010|`windows-2025`, `windows-11-arm`†|
|macOS|3/7G;4/14G|.062|`macos-15`/`26` (M1), `*-intel`|

Larger (public & private; ARM 33-40% cheaper 4-64c):

|c|RAM/SSD|Lx64|Larm|Wx64|Warm|Limits / Extras|
|-|-|-|-|-|-|-|
|2|8G/75G|.006|.005|-|.008†|Std jobs: 20/40/60/500|
|4|16G/150G|.012|.008|.022|.014|T4 GPU: .052 Lin/.102 Win|
|8|32G/300G|.022|.014|.042|.026|`macos_xl` M2 Pro: .102|
|16|64G/600G|.042|.026|.082|.050|`macos_l` Intel: .077|
|32|128G/1.2T|.082|.050|.162|.098|macOS cap: 5 (Ent 50)|
|64|256G/2T|.162|.098|.322|.194|Matrix max: 256/run|
|96|384G/2T|.252|-|.552|-|Reusable: 10 lvl / 50 uniq|

*†2c larger Win ARM (`$0.008/min`) is cheaper than std `windows-11-arm` (`$0.010/min`).*

## 3. Cache v2 & Runtime EOLs

- **Cache v2:** v1 off `2025-04-15`; min `cache` 3.4/4.2. Free `10 GB`/`7d` TTL; overage `~$0.07/GB-mo`; max `90d` pub/`365d` priv. **`cache-mode`:** `read|write|write-only|none` (low-trust `read`).

|Runtime|EOL|Date|Active Targets|
|-|-|-|-|
|.NET|8, 9|2026-11-10|10 LTS, 11 STS (2028-11-14)|
|Ruby|3.2|2026-03-31|3.3, 3.4, 4.0 (2025-12-25)|
|Node.js|20; 22|2026-04-30/2027-04-30|24 Maint. (2028-04-30), 26 LTS (2029-04-30, no Corepack)|

## 4. Sunsets, Renames, CVEs & Licenses

|Item|Kind|Date|Replacement / Fix|
|-|-|-|-|
|catchpoint telemetry|404|Pre-12/26|`step-security/workflow-telemetry-action@v2`|
|gh-actions-cache|Archived|Pre-2026|Native `gh cache`|
|BuildJet / Cirrus|Sunset|2026-03..06|Hosted/peer; `openai/tart` (FSL-1.1-ALv2)|
|Earthly Cloud|Shutdown|2025-07-16|`docker/bake-action@v7` / `dagger`|
|philips-labs runner|Rename|2025-01-16|`github-aws-runners/terraform-aws-github-runner`|
|Other renames|Moved|2025-2026|`dash0hq/otel-cicd-action`, `zizmorcore/zizmor`, `bktest`|
|tj-actions/changed-files|CVE-2025-30066|2025-03-14|`<=v45.0.7` -> `git diff`/`paths-filter@v4` (v47.0.6)|
|Nx bucket caches|CVE-2025-36852|2025-06-10|CREEP 9.4; dep. `2026-05-21` -> OpenAPI HTTP|
|gradle/actions@v6|Split lic.|2026|`cache-provider: basic` (MIT); `build-cache-node` EOL 2026-12-31|
|Copyleft tools|License|Ongoing|LGPL: `rust-cache`; AGPL: `megalinter`, `grafana/shared-workflows`, `ubicloud`; MPL: `pytest-rerunfailures`|

## 5. Managed Runners

|Platform|Model|2c Lin*|Billing|Notes|
|-|-|-|-|-|
|Ubicloud|KVM|.00125-.002|Min|Linux; AGPL-3.0|
|Blacksmith|Firecracker|~.004/.0025a|Min|Bare metal; Orgs|
|WarpBuild|SaaS/BYOC|~.004|Min/BYOC|Warm pools `<10s`|
|Namespace|Managed VM|~.004 base|1m min|NVMe; Mac 6c ~.06|
|Depot|EC2 1-ten.|$20/2k sub|Sec|Docker/Bazel cache|
|RunsOn|AWS BYOC|EC2+EUR 0-3.6k|AWS/sec|`>50k min/mo`|
|ARC / tart|K8s / Mac|Self-hosted|HW|Kata; 2 Mac VMs/host|

*\*`2026-12-06` USD/min ref (4c cold `1.37-2.54x` vs GHA); verify live.*
