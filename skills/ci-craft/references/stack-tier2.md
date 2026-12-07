# Tier 2 Stack Recipes

*JVM, .NET, and Ruby/Rails deltas. Pin major tags via `pinact run`.*

## 1. JVM (Gradle & Maven)

- **`setup-java@v6` (no `@v7`):** `cache: "maven"` for Maven/sbt; pair w/ `gradle/actions/setup-gradle@v6` for Gradle.
- **`setup-gradle@v6` split license:** default `enhanced` is
  proprietary; `v6.1.0+` adds Safe Harbor + **MIT `cache-provider: basic`**.
  Flag before enabling `enhanced` on private repos.
- **Gradle:** `--build-cache --configuration-cache --parallel`; cap `-Xmx` on 8 GB runners. Retry: `test-retry-gradle-plugin` (`Apache-2.0`).
- **Cache node:** Docker Hub `gradle/build-cache-node` **EOL `2026-12-31`** -> Develocity Edge or `buchgr/bazel-remote` (`Apache-2.0`).
- **Maven:** `mvn -T 1C`, `reuseForks=true` (watch `-T x forkCount`), `-Dsurefire.rerunFailingTestsCount=2`.

```yaml
jobs: # pin via pinact
  gradle:
    runs-on: ubuntu-24.04
    timeout-minutes: 25
    steps:
    - uses: actions/checkout@v7
      with: { persist-credentials: false }
    - uses: actions/setup-java@v6 # no @v7
      with: { distribution: temurin, java-version: "21" }
    - uses: gradle/actions/setup-gradle@v6 # split license
      with: { cache-provider: basic, cache-read-only: "${{ github.ref != 'refs/heads/main' }}" } # MIT
    - run: ./gradlew test --build-cache --configuration-cache --parallel
```

## 2. .NET (C# / F#)

- **EOL:** `.NET 8/9` EOL `2026-11-10` -> target **`.NET 10` LTS / `11` STS** (`2028-11-14`).
- **`setup-dotnet@v6`:** strict `global.json`; `cache: true` **errors without `packages.lock.json`** (fallback: `**/*.csproj`).
- **MTP vs. VSTest:** opt into `.NET 10+` **MTP** via `global.json`
  (`{"test":{"runner":"Microsoft.Testing.Platform"}}`) or `.NET 11+`
  `DOTNET_TEST_RUNNER`. All-or-nothing per test project
  (`EnableMSTestRunner`, NUnit 5 `EnableNUnitRunner`, `xunit.v3`
  `UseMicrosoftTestingPlatformRunner`). `--project`/`--solution`/`--test-modules`
  are mutually exclusive; VSTest uses `--blame-hang-timeout 5m`.

```yaml
jobs: # pin via pinact
  dotnet:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
    - uses: actions/checkout@v7
      with: { persist-credentials: false }
    - uses: actions/setup-dotnet@v6
      with: { dotnet-version: "10.0.x", cache: true, cache-dependency-path: "**/packages.lock.json" }
    - run: dotnet restore --locked-mode
    - run: dotnet build -c Release --no-restore -m
    - run: dotnet test --solution App.sln -c Release --no-build --max-parallel-test-modules 4 # MTP only
```

## 3. Ruby / Rails

- **Ruby `3.3-4.0`** (`3.2` EOL `2026-03-31`); rolling `ruby/setup-ruby@v1` (`bundler-cache: true`).
- **RSpec:** `--only-failures` (persisted status file), `--profile 10`, `--bisect` + `--order random`.
- **Parallel:** `grosser/parallel_tests` (`MIT`, `TEST_ENV_NUMBER`; `KnapsackPro/knapsack` **README-archived/deprecated**). Rails `parallelize(workers: :number_of_processors, with: :processes)`. **`Shopify/ci-queue`** (`MIT`, Redis `allkeys-lru`) for `8+` workers.
- **Cold CI:** test `DISABLE_BOOTSNAP=1` on single-shot uncached jobs (checkout resets `mtime`s) vs cache `tmp/cache/bootsnap`. Benchmark `RUBY_YJIT_ENABLE=0` vs `1`.

```yaml
jobs: # pin via pinact
  ruby:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
    - uses: actions/checkout@v7
      with: { persist-credentials: false }
    - uses: ruby/setup-ruby@v1 # rolling @v1
      with: { ruby-version: "3.4", bundler-cache: true }
    - run: bundle exec rspec --profile 10 --order random
```
