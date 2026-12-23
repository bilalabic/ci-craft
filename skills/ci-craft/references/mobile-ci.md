# Mobile & Windows CI Runners

*Runner USD/min table: `platform-baseline.md` & `assets/baseline.json`.*

## 1. Android Emulators (Linux x86_64 KVM)

- Run AVD on **`ubuntu-24.04`/`26.04` x86_64 `/dev/kvm`** (`90.3%` cheaper than macOS). **`ubuntu-*-arm` has NO `/dev/kvm`**.
- Headless: `-no-window -gpu swiftshader_indirect -no-audio -no-boot-anim`.

```yaml
jobs: # pin via pinact
  android-emu:
    runs-on: ubuntu-24.04 # x86_64 only
    timeout-minutes: 30
    permissions: {contents: read}
    steps:
    - {uses: actions/checkout@v7, with: {persist-credentials: false}}
    - run: |
        test -e /dev/kvm || { echo "Missing /dev/kvm"; exit 1; }
        echo 'KERNEL=="kvm", GROUP="kvm", MODE="0660"' | sudo tee /etc/udev/rules.d/99-kvm.rules >/dev/null
        sudo usermod -aG kvm "$USER" # run AVD via sg kvm -c or new session
        sudo udevadm control --reload-rules && sudo udevadm trigger --name-match=kvm
    - {uses: actions/setup-java@v6, with: {distribution: temurin, java-version: "21"}}
    - {uses: gradle/actions/setup-gradle@v6, with: {cache-provider: basic, cache-read-only: "${{ github.ref != 'refs/heads/main' }}"}}
```

## 2. iOS & Apple Silicon

- Restrict macOS to Xcode/XCTest/signing; offload lint/JS/API to Linux. **`xcode-27` / `xcode-27-xlarge`** GA `2026-11-23` (`macos-13/14` retired; `macos-15` deprecated `2027-11-29`).
- `COMPILATION_CACHE_ENABLE_CACHING=YES` + **`tuist/xcode-cache`**; pin `DEVELOPER_DIR`; `HOMEBREW_NO_AUTO_UPDATE=1`; `xcrun simctl boot`; stay `<10 GB`.
- **`openai/tart`:** Apple SLA max **2 VMs/host**. **AWS EC2 `mac-m4.metal`:** **`24h` min allocation** -> **`>=33%` util** breakeven vs GHA `macos-26`.

## 3. Windows Runner Gotchas

- **Defender AV (`2-4x` drag):** exclude build dirs only per org policy, or run cross-platform tests on Linux.
- `D:` uses **ReFS** (`2026-11-30`). `git config --system core.longpaths true`; enforce LF in `.gitattributes`.
- Default shell `pwsh`; **larger 2c Win ARM (`$0.008/m`) costs less than std `windows-11-arm` (`$0.010/m`)**.
