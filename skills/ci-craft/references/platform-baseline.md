# Platform Baseline

`last_verified: 2026-12-07` | `ttl_days: 90` | JSON: `assets/baseline.json`
Never downgrade newer majors. Refresh: `gh api repos/<o>/<r>/releases/latest --jq .tag_name`

## 1. GHA Tags (Node 24; self-hosted `>=v2.327.1`, Cache v2 `>=v2.320.1`)

Pin w/ `pinact run` (`v5.0.2`). Runtime `node24` unless noted.

|Action|Tag (Patch)|Note|
|-|-|-|
|actions/checkout|@v7 (7.0.1)|Blocks unsafe fork checkout|
|actions/cache|@v6 (6.1.0)|restore/save@v6; Cache v2|
|actions/upload-artifact|@v7 (7.0.2)|`archive:false` ignores `name:`|
|actions/download-artifact|@v8 (8.0.2)|`digest-mismatch: error`|
|actions/setup-node|@v7 (7.2.0)|npm cache needs pkgMgr|
|actions/setup-python|@v7 (7.1.0)|pip/pipenv/poetry|
|actions/setup-go|@v7 (7.1.0)|GOMODCACHE+GOCACHE|
|actions/setup-java|@v6 (6.3.0)|No `@v7`; pair setup-gradle|
|actions/setup-dotnet|@v6 (6.1.0)|Needs `packages.lock.json`|
|pnpm/action-setup|@v6 (6.1.1)|Before setup-node|
|pnpm/setup|@v3 (3.2.0)|`node24`; standalone pnpm v11+ binary|
|astral-sh/setup-uv|v10.4.2|No float `>=v8`; `36300bab3f61b84e19f32b6bd26b7897f3c7e951`|
|docker/*|login@v4 (4.8.0), buildx@v4 (4.4.1), qemu@v4 (4.4.0), metadata@v6 (6.2.0), build-push@v7 (7.4.0), bake@v7 (7.5.0)|Skip qemu on ARM; BuildKit #1512|
|dorny/paths-filter|@v4 (4.0.3)|`pull-requests: read`|
|ruby/setup-ruby|@v1 (1.348.0)|Rolling `@v1`; `bundler-cache`|
|taiki-e/install-action|@v2 (2.90.16)|`composite`; static CLIs|
|jdx/mise-action|@v5 (5.5.0)|Polyglot|
|Swatinem/rust-cache|@v2 (2.9.3)|LGPL-3.0 (`uses:` only)|
|gradle/actions|@v6 (6.4.1)|Split lic.; `basic` MIT|
|step-security/workflow-telemetry-action|@v2 (2.0.0)|Replaces catchpoint|

## 2. Hosted Runners & USD/min (Jan 1, 2026)

`-39%` cut; self-hosted fee postponed; billing `ceil(s/60)`; public std free.
GA: `ubuntu-26.04`, `ubuntu-26.04-arm`, `ubuntu-latest->26.04`, `xcode-27`/`xcode-27-xlarge` (`2026-11-23`); VS 2026 label dep. (`2026-12-01`); Win `D:` ReFS (`2026-11-30`).
Retired: `macos-13` (`2025-12-04`), `macos-14` (`2026-11-02`). Dep.: `ubuntu-22.04` (`2027-04-17`), `macos-15` (`2027-11-29`).

|Std|c/RAM/SSD|$/m|Labels / Caveat|
|-|-|-|-|
|U-Slim|1/5G/14G|.002|`ubuntu-slim`, 15m, no Docker/`services:`|
|U-x64|2/8G/14G|.006|`ubuntu-24.04`/`26.04` (`/dev/kvm`)|
|U-ARM|2/8G/14G|.005|`ubuntu-24.04-arm`/`26.04-arm` (no kvm)|
|Win|2/8G/14G|.010|`windows-2025`, std `windows-11-arm`†|
|macOS|3/7G;4/14G|.062|`macos-15`/`26`, `xcode-27` (`-xlarge` .102)|

Larger (Lx64/Larm/Wx64/Warm): 2c `.006/.005/-/.008†`; 4c `.012/.008/.022/.014`; 8c `.022/.014/.042/.026`; 16c `.042/.026/.082/.050`; 32c `.082/.050/.162/.098`; 64c `.162/.098/.322/.194`; 96c `.252/-/.552/-`. T4 GPU `.052/.102`; `macos_l` `.077`, `macos_xl` `.102` (cap 5/Ent 50); matrix 256; reusable 10/50.
*†Std `windows-11-arm` `$0.010/min` vs 2c larger ARM `$0.008/min`.*

## 3. Cache v2 & EOLs

- **Cache v2:** v1 off `2025-04-15`; 10 GB / 7d free; `~$0.07/GB-mo`; max 90d pub/365d priv; **`200 uploads/min` per-repo**.
- **`cache-mode`:** **workflow/job-level** GHA keyword (`ACTIONS_CACHE_MODE`: `read|write|write-only|none`), NOT an `actions/cache@v6.1.0` `with:` input.
- **EOLs:** `.NET 8/9` (`2026-11-10`->10/11); `Ruby 3.2` (`2026-03-31`), `3.3` approaching `2027-03-31`; `Node 20` (`2026-04-30`), `22` (`2027-04-30`, no Corepack 26); `Python 3.10`; `Go 1.24/1.25`; `PG 14`; **`gradle/build-cache-node` (`2026-12-31`)**.

## 4. Verified 2025-2026 Advisories & Sunsets

|ID|Target|Fix / Note|
|-|-|-|
|CVE-2025-30154|reviewdog/action-setup @v1|>=v1.3.2 SHA|
|CVE-2025-30066|tj-actions/changed-files <=45.0.7|git diff / paths-filter@v4|
|CVE-2025-36852|@nx/*-cache buckets|dep 2026-05-21 -> OpenAPI|
|CVE-2025-54416|tj-actions/branch-names <=8.2.1|>=9.0.0 SHA / $GITHUB_HEAD_REF|
|CVE-2025-10894|nx (s1ngularity)|OIDC + env: + cooldown|
|GHSA-pwf7-47c3-mfhx|j178/prek-action <=1.0.5|>=1.0.6 SHA|
|CVE-2026-31976|xygeni/xygeni-action <6.4.0|03-03..10; >=6.4.0 SHA|
|CVE-2026-33634|trivy-action / setup-trivy|KEV; >=0.35.0, **setup-trivy >=v0.3.1 SHA**|
|CVE-2026-45321|TanStack OIDC (@tanstack/*)|KEV; environment: + zizmor online|
|CVE-2026-85706|GitLab CE/EE 18.7..19.1.7|>=19.1.8 + rotate tokens|
|GHSA-5xjx-3w67-w9x9|pypi-publish <=1.14.2|>=v1.14.3 SHA|
|CVE-2026-12537|run-gemini-cli <0.1.22|>=v0.1.22; ban --yolo|
|CVE-2026-85259|run-gemini-cli triage YAML|patch pre-2026-05-12 copied templates|
|CVE-2026-47751|claude-code-action <1.0.74 (med)|>=v1.0.74 SHA|
|CVE-2025-61260|Codex CLI <=0.23.0|disable untrusted repo MCP|

Sunsets/renames: catchpoint->`workflow-telemetry-action@v2`; `gh-actions-cache`->`gh cache`; BuildJet/Cirrus (`2026-03..06`)->hosted/`openai/tart`; Earthly (`2025-07-16`)->`bake-action@v7`; philips-labs->`github-aws-runners`; `dash0hq/otel-cicd-action`, `zizmorcore/zizmor`, `bktest`. Copyleft: LGPL `rust-cache`; AGPL `megalinter`, `ubicloud`; MPL `pytest-rerunfailures`.

## 5. OIDC Publishing & Cooldown Units

**npm classic tokens revoked `2025-12-09`** (OIDC or `<=90d` GAT). OIDC GA: npm, PyPI (`>=v1.14.3`), RubyGems, crates.io, NuGet. *Trap: `pnpm` `3` = 3 min, not 3 days.*

|Tool|Key (File)|Unit|3-Day (Default)|
|-|-|-|-|
|npm|min-release-age (.npmrc)|days|`min-release-age=3` (0)|
|pnpm|minimumReleaseAge (pnpm-workspace.yaml)|**min**|`minimumReleaseAge: 4320` (v11: `1440`)|
|Yarn Berry|npmMinimalAgeGate (.yarnrc.yml)|dur/min|`npmMinimalAgeGate: "3d"` (1d)|
|Bun|minimumReleaseAge (bunfig.toml)|**sec**|`minimumReleaseAge = 259200` (off)|
|uv|exclude-newer (pyproject.toml)|dur|`exclude-newer = "3 days"` (off)|
|Dependabot|cooldown.default-days (dependabot.yml)|days|`default-days: 3` (3)|
|Renovate|minimumReleaseAge (renovate.json)|dur|`"3 days"` (off)|

## 6. Managed Runners (`2026-12-07`; verify live)

Ubicloud `.00125-.002`/m (AGPL); Blacksmith `.004/.0025a`; WarpBuild `.004`; Namespace `.004` (Mac `~.06`); Depot `$20/2k` (sec); RunsOn AWS BYOC (`>50k m/mo`); ARC/`tart` (2 Mac VMs/host).
