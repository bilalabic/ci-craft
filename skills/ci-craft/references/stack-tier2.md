# Tier 2 Stack Recipes (Compact Verified)

Late-2026 recipes for JVM, .NET, and Ruby/Rails.
Pin every major tag via `pinact run` (`--verify`).

## 1. JVM (Gradle & Maven)

- **`actions/setup-java@v6`:** **no `@v7` exists!** Use `cache: "maven"` for
  Maven/sbt; pair w/ `setup-gradle@v6` for Gradle (avoids lock-file cache).
- **`gradle/actions/setup-gradle@v6` split-license alert:**
  - `MIT` core + **proprietary** default `gradle-actions-caching` (`enhanced`).
  - `v6.1.0+` adds **Safe Harbor** + 100% **`MIT` `cache-provider: basic`**.
  - Always flag on private repos before enabling `enhanced`.
- **Gradle:** `--build-cache --configuration-cache --parallel`.
  Tune `maxParallelForks` + `forkEvery`; cap `-Xmx` on **8 GB** runners.
- **Retries:** `test-retry-gradle-plugin` (`Apache-2.0`: `maxRetries`,
  `maxFailures`, `failOnPassedAfterRetry`).
- **Build cache:** `gradle/build-cache-node` deprecated (Dec 2026; removed
  Develocity `2027.1`) -> **Develocity Edge** or `buchgr/bazel-remote`.
- **Maven Surefire:** `mvn -T 1C`, `forkCount` (`0.5C`-`1C`),
  `reuseForks=true`. Watch `-T x forkCount`. Retry:
  `-Dsurefire.rerunFailingTestsCount=2`.

```yaml
# pin via pinact
jobs:
  gradle:
    runs-on: ubuntu-24.04
    timeout-minutes: 25
    steps:
      - uses: actions/checkout@v7
        with: { persist-credentials: false }
      - uses: actions/setup-java@v6 # no @v7
        with: { distribution: temurin, java-version: "21" }
      - uses: gradle/actions/setup-gradle@v6 # split license
        with:
          cache-provider: basic # 100% MIT
          cache-read-only: "${{ github.ref != 'refs/heads/main' }}"
      - run: ./gradlew test --build-cache --configuration-cache --parallel
```

## 2. .NET (C# / F#)

- **EOL:** **`.NET 8` & `9` EOL `2026-11-10`!**
  Target **`.NET 10` LTS** or **`11` STS** (both EOL `2028-11-14`).
- **`actions/setup-dotnet@v6`** (`v6.1.0`, Node 24): strict `global.json`
  needs exact `sdk.version` when `rollForward` is set.
- **NuGet:** `Directory.Packages.props` + `packages.lock.json`
  (`RestorePackagesWithLockFile`). `cache: true` **errors without
  `packages.lock.json`** (fallback: `cache-dependency-path: "**/*.csproj"`).
- Split `dotnet restore --locked-mode` -> `build --no-restore -m` ->
  `test --no-build`.
- **Microsoft.Testing.Platform (MTP) vs. VSTest:**
  - *MTP (`.NET 10+` `Exe`):* opt in via `global.json`
    (`{"test":{"runner":"Microsoft.Testing.Platform"}}`) or `.NET 11+`
    `DOTNET_TEST_RUNNER=Microsoft.Testing.Platform`.
  - *All-or-nothing:* every test project must enable MTP
    (MSTest `EnableMSTestRunner`, NUnit `5+` `EnableNUnitRunner`,
    `xunit.v3` `UseMicrosoftTestingPlatformRunner`).
  - Flags `--project`/`--solution`/`--test-modules` are mutually exclusive.
    Use `--max-parallel-test-modules` + `--retry-failed-tests`.
  - *VSTest:* `-m`, `-- RunConfiguration.MaxCpuCount=0`,
    **`--blame-hang-timeout 5m`**.

```yaml
# pin via pinact
jobs:
  dotnet:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v7
        with: { persist-credentials: false }
      - uses: actions/setup-dotnet@v6 # v6.1.0
        with:
          dotnet-version: "10.0.x"
          cache: true
          cache-dependency-path: "**/packages.lock.json"
      - run: dotnet restore --locked-mode
      - run: dotnet build -c Release --no-restore -m
      - run: dotnet test --solution App.sln -c Release --no-build --max-parallel-test-modules 4
```

## 3. Ruby / Rails

- **Runtime:** **Ruby `3.3-4.0`** (**`3.2` EOL `2026-03-31`**).
- **`ruby/setup-ruby@v1`:** rolling `@v1` (Node 24 + builds); set
  **`bundler-cache: true`**.
- **RSpec:** `--only-failures`, `--next-failure` (needs persisted
  `example_status_persistence_file_path`), `--profile 10`, `--bisect`
  (w/ `--order random`).
- **Parallelism:**
  - `grosser/parallel_tests` (`MIT`, `TEST_ENV_NUMBER`; `KnapsackPro/knapsack`
    **archived**).
  - Rails: `parallelize(workers: :number_of_processors, with: :processes)`
    (`:threads` if thread-safe; check `threshold:`). Minitest: `MT_CPU`.
  - **`Shopify/ci-queue`** (`MIT`): Redis (`allkeys-lru`) queue for `8+`
    workers (verify tag & `rspec-queue` adapter live).
- **Cold-CI trade-offs (measure first):**
  - **Bootsnap:** checkout resets `mtime`s; test `DISABLE_BOOTSNAP=1` on
    single-shot uncached jobs. Cache `tmp/cache/bootsnap` for multi-worker
    boots (`bootsnap precompile --gemfile`).
  - **YJIT:** benchmark `RUBY_YJIT_ENABLE=0` vs `1` on short spec runs.

```yaml
# pin via pinact
jobs:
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
