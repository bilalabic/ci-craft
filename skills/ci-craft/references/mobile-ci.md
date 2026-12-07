# Mobile & Windows CI Runners

*Load only for mobile or Windows repos (`assets/baseline.json`).*

## 1. Cost Leverage (Jan 2026)

|Runner|USD/m|vs. Lx64|Constraint|
|-|-:|-:|-|
|`ubuntu-24.04` x86_64|`$.006`|`1.0x`|**`/dev/kvm`** (**90.3% cheaper** than Mac)|
|`ubuntu-24.04-arm`|`$.005`|`0.83x`|**NO `/dev/kvm`** (never AVD)|
|`windows-2025` / `11-arm`|`$.010`|`1.67x`|2c larger ARM `$.008`; AV `2-4x` drag|
|`macos-15` / `26` (M1)|`$.062`|`10.3x`|Cap 5 (Ent: 50); iOS/Xcode only|
|`macos_l` / `macos_xl`|`$.077/.102`|`12.8/17x`|Intel 12c / M2 Pro 5c|

## 2. Android Emulators (x86_64 KVM)

- Run AVD instrumentation on **`ubuntu-24.04` x86_64 `/dev/kvm`** (`90.3%` cheaper than `macos-15/26`).
- **Critical trap:** **`ubuntu-24.04-arm` has NO `/dev/kvm`** — never route Android emulators to ARM64 runners.
- Use headless flags: `-no-window -gpu swiftshader_indirect -no-audio -no-boot-anim`.

```yaml
jobs: # pin via pinact
  android-emu:
    runs-on: ubuntu-24.04 # x86_64 only (no /dev/kvm on ARM!)
    timeout-minutes: 30
    steps:
    - uses: actions/checkout@v7
      with: { persist-credentials: false }
    - run: |
        test -e /dev/kvm || { echo "Missing /dev/kvm"; exit 1; }
        echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666"' | sudo tee /etc/udev/rules.d/99-kvm.rules >/dev/null
        sudo udevadm control --reload-rules && sudo udevadm trigger --name-match=kvm
    - uses: actions/setup-java@v6 # no @v7
      with: { distribution: temurin, java-version: "21" }
    - uses: gradle/actions/setup-gradle@v6
      with: { cache-provider: basic, cache-read-only: "${{ github.ref != 'refs/heads/main' }}" }
```

## 3. iOS / Apple Silicon (`macos-15/26`)

- Keep macOS strictly for Xcode/XCTest/signing; offload lint, JS bundling, and API tests to Linux.
- **Xcode 26 compilation caching** (`COMPILATION_CACHE_ENABLE_CACHING=YES`) + **`tuist/xcode-cache`** (remote CAS).
- Pin `DEVELOPER_DIR`, set `HOMEBREW_NO_AUTO_UPDATE=1`, pre-boot simulator (`xcrun simctl boot`), cap DerivedData/SPM under the `10 GB` quota.
- Self-hosted SLA: max **2 macOS VMs/host** (`openai/tart`).

## 4. Windows Runner Gotchas

- **Windows Defender AV (`2-4x` overhead):** stalls `node_modules`, Cargo `target/`, and NuGet. Exclude build dirs only per org policy, or run cross-platform suites on Linux.
- **Paths / CRLF:** `git config --system core.longpaths true` (260-char cap); enforce LF via `.gitattributes`.
- Default GHA shell is `pwsh` (larger 2c Win ARM `$.008/m` < std `$.010/m`).
