# Tier 2 Stack Recipes

*JVM, .NET, and Ruby/Rails deltas. Pin via `pinact run`.*

## 1. JVM (Gradle & Maven)

- **`setup-java@v6` (no `@v7`):** `cache: "maven"` or `"sbt"` (not `"maven"` for sbt); pair `gradle/actions/setup-gradle@v6` for Gradle.
- **`setup-gradle@v6` split license:** default `enhanced` is proprietary; `v6.1.0+` adds Safe Harbor + **MIT `cache-provider: basic`**.
- **Gradle:** `--build-cache --configuration-cache --parallel`; cap `-Xmx` on 8 GB runners; `test-retry-gradle-plugin` (Apache-2.0). **`gradle/build-cache-node` EOL `2026-12-31`** -> Develocity Edge / `bazel-remote`.
- **Maven:** `mvn -T 1C`, `reuseForks=true`, `-Dsurefire.rerunFailingTestsCount=2`.

```yaml
jobs: # pin via pinact
  gradle:
    runs-on: ubuntu-24.04
    timeout-minutes: 25
    permissions: {contents: read}
    steps:
    - {uses: actions/checkout@v7, with: {persist-credentials: false}}
    - {uses: actions/setup-java@v6, with: {distribution: temurin, java-version: "21"}}
    - {uses: gradle/actions/setup-gradle@v6, with: {cache-provider: basic, cache-read-only: "${{ github.ref!='refs/heads/main' }}"}}
    - run: ./gradlew test --build-cache --configuration-cache --parallel
```

## 2. .NET (C# & Microsoft.Testing.Platform)

- **EOL:** `.NET 8/9` (`2026-11-10`) -> **`.NET 10` LTS / `11` STS** (`2028-11-14`). `setup-dotnet@v6` `cache: true` errors without `packages.lock.json` (fallback: `**/*.csproj`).
- **MTP:** opt in via `global.json` (`{"test":{"runner":"Microsoft.Testing.Platform"}}`) or `.NET 11+` `DOTNET_TEST_RUNNER`. Per project: `EnableMSTestRunner`, NUnit (`EnableNUnitRunner` + **`NUnit3TestAdapter>=5` + `<OutputType>Exe</OutputType>`**), `xunit.v3` (`UseMicrosoftTestingPlatformRunner`). **MTP `v2.3+`:** streaming TRX & `--crash-sequence`. `--project`/`--solution`/`--test-modules` mutually exclusive; VSTest: `--blame-hang-timeout 5m`.

```yaml
jobs: # pin via pinact
  dotnet:
    runs-on: ubuntu-24.04
    permissions: {contents: read}
    steps:
    - {uses: actions/checkout@v7, with: {persist-credentials: false}}
    - {uses: actions/setup-dotnet@v6, with: {dotnet-version: "10.0.x", cache: true, cache-dependency-path: "**/packages.lock.json"}}
    - run: dotnet restore --locked-mode && dotnet build -c Release --no-restore -m && dotnet test --solution App.sln -c Release --no-build --max-parallel-test-modules 4
```

## 3. Ruby & Rails

- **Ruby `3.3-4.0`** (`3.2` EOL `2026-03-31`; `3.3` approaching `2027-03-31`); rolling `ruby/setup-ruby@v1` (`bundler-cache: true`).
- **RSpec:** `--only-failures`, `--profile 10`, `--bisect`, `--order rand`.
- **Parallel:** `grosser/parallel_tests` (MIT; `KnapsackPro/knapsack` deprecated), Rails `parallelize`, **`Shopify/ci-queue`** (MIT, Redis `allkeys-lru`) for `8+` workers.
- **Cold CI:** test `DISABLE_BOOTSNAP=1` vs caching `tmp/cache/bootsnap`; benchmark `RUBY_YJIT_ENABLE=0` vs `1`.

```yaml
jobs: # pin via pinact
  ruby:
    runs-on: ubuntu-24.04
    permissions: {contents: read}
    steps:
    - {uses: actions/checkout@v7, with: {persist-credentials: false}}
    - {uses: ruby/setup-ruby@v1, with: {ruby-version: "3.4", bundler-cache: true}}
    - run: bundle exec rspec --profile 10 --order rand
```
