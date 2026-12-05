#!/usr/bin/env bash
set -euo pipefail

# Builds (or refreshes) a Boat saved snapshot with all tShop CI toolchains and
# warmed caches pre-installed so GitHub Actions jobs using `from=<snapshot>`
# skip downloading Bun, JDK 21, FVM/Flutter, Android SDK/NDK/CMake, pub, Dart
# analyzer state, and Gradle caches.
#
# Usage:
#   ./scripts/build-boat-ci-snapshot.sh [snapshot-name]
#
# Then enable it in GitHub Actions:
#   gh variable set BOAT_CI_SNAPSHOT --body tshop-ci

SNAPSHOT_NAME="${1:-tshop-ci}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FLUTTER_VERSION="$(jq -r '.flutter' "${REPO_ROOT}/client/.fvmrc")"
BUN_VERSION="$(awk -F"'" '/default:/ {print $2; exit}' "${REPO_ROOT}/.github/actions/setup-bun/action.yml")"
CMDLINE_TOOLS_VERSION="15859902"

if ! command -v boat >/dev/null 2>&1 && [[ -x "$HOME/.ascii/bin/boat" ]]; then
  export PATH="$HOME/.ascii/bin:$PATH"
fi

for cmd in boat jq git tar; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Error: required command '$cmd' is not installed." >&2
    exit 1
  fi
done

echo "Creating Boat sandbox to build snapshot '${SNAPSHOT_NAME}' (Flutter ${FLUTTER_VERSION}, Bun ${BUN_VERSION})..."
SANDBOX_ID="$(boat new --type large --ttl 3600 --json | jq -r 'select(.event == "ready") | .id')"
if [[ -z "$SANDBOX_ID" ]]; then
  echo "Error: failed to create Boat sandbox (make sure you ran 'boat login')." >&2
  exit 1
fi

cleanup() {
  if [[ -n "${SANDBOX_ID:-}" ]]; then
    echo "Deleting temporary sandbox ${SANDBOX_ID}..."
    boat delete "$SANDBOX_ID" --yes >/dev/null 2>&1 || true
  fi
  rm -f "${ARCHIVE_PATH:-}" "${REMOTE_SCRIPT_PATH:-}"
}
trap cleanup EXIT

echo "Sandbox ready: ${SANDBOX_ID}"

ARCHIVE_PATH="$(mktemp /tmp/tshop-ci-warm-XXXXXX.tar.gz)"
git -C "$REPO_ROOT" archive --format=tar.gz -o "$ARCHIVE_PATH" HEAD
boat scp "$ARCHIVE_PATH" "${SANDBOX_ID}:/tmp/tshop-warm.tar.gz"

REMOTE_SCRIPT_PATH="$(mktemp /tmp/tshop-ci-setup-XXXXXX.sh)"
cat > "$REMOTE_SCRIPT_PATH" <<'REMOTE_EOF'
#!/usr/bin/env bash
set -euo pipefail

FLUTTER_VERSION="$1"
BUN_VERSION="$2"
CMDLINE_TOOLS_VERSION="$3"

export DEBIAN_FRONTEND=noninteractive
export FLUTTER_SUPPRESS_ANALYTICS=true

echo "==> Switching apt mirror to fr.archive.ubuntu.com (per Boat docs)"
if [[ -f /etc/apt/sources.list.d/ubuntu.sources ]]; then
  sudo sed -i 's#http://[a-z.]*archive.ubuntu.com#http://fr.archive.ubuntu.com#g' /etc/apt/sources.list.d/ubuntu.sources
fi
sudo apt-get update -qq
sudo apt-get install -y -qq --no-install-recommends unzip curl ca-certificates jq

echo "==> Installing Bun ${BUN_VERSION}"
curl -fsSL https://bun.sh/install | bash -s "bun-v${BUN_VERSION}"
export PATH="$HOME/.bun/bin:$PATH"
bun --version

echo "==> Installing Temurin JDK 21 to /opt/tshop-ci/jdk-21"
sudo mkdir -p /opt/tshop-ci/jdk-21
curl -fsSL "https://api.adoptium.net/v3/binary/latest/21/ga/linux/x64/jdk/hotspot/normal/eclipse" -o /tmp/jdk21.tar.gz
sudo tar -xzf /tmp/jdk21.tar.gz --strip-components=1 -C /opt/tshop-ci/jdk-21
rm -f /tmp/jdk21.tar.gz
export JAVA_HOME="/opt/tshop-ci/jdk-21"
export PATH="$JAVA_HOME/bin:$PATH"
java -version

echo "==> Installing FVM and Flutter ${FLUTTER_VERSION}"
curl -fsSL https://fvm.app/install.sh | bash
export PATH="$HOME/fvm/bin:$PATH"
fvm install "$FLUTTER_VERSION" --skip-pub-get

echo "==> Installing Android SDK cmdline-tools and packages to $HOME/.android/sdk"
ANDROID_SDK_DIR="$HOME/.android/sdk"
mkdir -p "$ANDROID_SDK_DIR/cmdline-tools"
curl -fsSL "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS_VERSION}_latest.zip" -o /tmp/cmdline-tools.zip
unzip -q -o /tmp/cmdline-tools.zip -d /tmp/cmdline-extract
rm -rf "$ANDROID_SDK_DIR/cmdline-tools/latest"
mv /tmp/cmdline-extract/cmdline-tools "$ANDROID_SDK_DIR/cmdline-tools/latest"
rm -rf /tmp/cmdline-tools.zip /tmp/cmdline-extract

export ANDROID_HOME="$ANDROID_SDK_DIR"
export ANDROID_SDK_ROOT="$ANDROID_SDK_DIR"
export PATH="$ANDROID_SDK_DIR/cmdline-tools/latest/bin:$ANDROID_SDK_DIR/platform-tools:$PATH"

yes | sdkmanager --licenses >/dev/null || true
sdkmanager \
  "platform-tools" \
  "build-tools;35.0.0" \
  "build-tools;36.0.0" \
  "platforms;android-35" \
  "platforms;android-36" \
  "ndk;28.2.13676358" \
  "cmake;3.22.1"

echo "==> Warming Bun, pub, Dart analyzer, and Gradle caches"
rm -rf /tmp/tshop-warm
mkdir -p /tmp/tshop-warm
tar -xzf /tmp/tshop-warm.tar.gz -C /tmp/tshop-warm
rm -f /tmp/tshop-warm.tar.gz

cd /tmp/tshop-warm
git init -q
git config user.email "ci@tshop.local"
git config user.name "tshop-ci"
git add -A
git commit -q -m "warm caches"

bun install --frozen-lockfile

cd /tmp/tshop-warm/client
fvm install --skip-pub-get
./flutterw precache --web --android --no-linux --no-ios --no-macos --no-windows --no-fuchsia
./flutterw pub get
./flutterw analyze --no-pub --fatal-infos
./flutterw build web --no-wasm-dry-run --base-href /demo/ --no-pub
./flutterw build apk --release --no-pub
./android/gradlew --stop || true

echo "==> Cleaning temporary warmup workspace"
cd "$HOME"
rm -rf /tmp/tshop-warm /tmp/setup-ci-snapshot.sh
REMOTE_EOF

boat scp "$REMOTE_SCRIPT_PATH" "${SANDBOX_ID}:/tmp/setup-ci-snapshot.sh"

echo "Installing toolchains and warming caches inside ${SANDBOX_ID}..."
boat exec "$SANDBOX_ID" --timeout 0 --stream -- bash /tmp/setup-ci-snapshot.sh "$FLUTTER_VERSION" "$BUN_VERSION" "$CMDLINE_TOOLS_VERSION"

echo "Saving Boat snapshot '${SNAPSHOT_NAME}'..."
boat snapshot "$SANDBOX_ID" "$SNAPSHOT_NAME"

echo ""
echo "Done! Saved snapshot '${SNAPSHOT_NAME}' is ready."
echo "Enable it for GitHub Actions with:"
echo "  gh variable set BOAT_CI_SNAPSHOT --body ${SNAPSHOT_NAME}"
