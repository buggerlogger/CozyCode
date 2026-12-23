#!/usr/bin/env bash
# Native Linux x86-64 build. Use an unused directory outside this checkout.
set -euo pipefail
die() { echo "$*" >&2; exit 1; }
[[ $# -ge 1 && $# -le 2 && $(uname -sm) = "Linux x86_64" ]] ||
  die "Usage: bash linux/build.sh new-folder [--prepare-only|--headless]"
mode=${2:-full}
case $mode in full|--prepare-only|--headless) ;; *) die "Unknown build mode" ;; esac
repo=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
rev=bd15a6c20e7fc1af357e209f5627f184e644c40c
out=$(realpath -m -- "$1")
jobs=${COZYCODE_JOBS:-2}
[[ $jobs =~ ^[1-9][0-9]?$ ]] || die "COZYCODE_JOBS must be a positive integer."
[[ ! -e $out && ! -L $1 && $out != "$repo"/* ]] || die "Choose an unused output directory outside this repository."
if [[ $mode != --prepare-only ]]; then
  [[ $(bun --version) = 1.4.4 ]] || die "Use Bun 1.4.4."
fi
if [[ -n ${OPENCODE_WEB_DIR:-} ]]; then
  OPENCODE_WEB_DIR=$(realpath -e -- "$OPENCODE_WEB_DIR")
  [[ -s $OPENCODE_WEB_DIR/index.html ]] || die "Invalid prebuilt web client."
  export OPENCODE_WEB_DIR
fi
mkdir -- "$out"
src=$out/opencode
if [[ -n ${COZYCODE_LOCAL_SOURCE:-} ]]; then
  git clone --quiet --no-checkout --local -- "$COZYCODE_LOCAL_SOURCE" "$src"
else
  git clone --depth 1 --no-checkout --branch v2.6.6 https://github.com/anomalyco/opencode.git "$src"
fi
cd -- "$src"
[[ $(git rev-parse 'v2.6.6^{commit}') = "$rev" ]] || die "Unexpected OpenCode source revision."
git -c core.autocrlf=false checkout --quiet --detach "$rev"
git apply --check --whitespace=error-all "$repo/patches/opencode-2.6.6.patch"
git apply "$repo/patches/opencode-2.6.6.patch"
cp -- "$repo/profile/plugins/cozycode/updates.js" packages/cli/src/cozy-updates.js
echo "Prepared OpenCode $rev with the CozyCode patch."
if [[ $mode = --prepare-only ]]; then exit 0; fi

bun install --filter '@opencode/cli' --ignore-scripts --frozen-lockfile --linker isolated --no-progress --network-concurrency 8
export OPENCODE_CHANNEL=latest OPENCODE_VERSION=2.6.6
options=(--single --skip-install --outdir=dist-cozy)
if [[ $mode = --headless ]]; then
  options+=(--skip-web-ui)
else
  cd "$src/packages/desktop"
  export OPENCODE_RUNE_WINDOW_TITLE=CozyCode OPENCODE_RUNE_APP_NAME=CozyCode
  export OPENCODE_RUNE_VERSION=$OPENCODE_VERSION OPENCODE_RUNE_BUILD_CHANNEL=stable
  export OPENCODE_RUNE_BUNDLE_ID=local.cozycode.app OPENCODE_RUNE_URL_SCHEME=cozycode
  export OPENCODE_RUNE_COMMIT=$rev OPENCODE_RUNE_PACKAGED=1
  export CARGO_BUILD_JOBS=$jobs BINARYEN_CORES=$jobs GHOSTTY_VT_CACHE_DIR=$out/ghostty
  if [[ -z ${OPENCODE_WEB_DIR:-} ]]; then
    export CARGO_TARGET_DIR=$out/web-target OPENCODE_WEB_DIR=$out/site
    WASM_OPT=$(command -v wasm-opt) || die "Install wasm-opt for the web build."
    export WASM_OPT
    pwsh -NoProfile -File ./scripts/web.ps1 -NoServe -Out "$OPENCODE_WEB_DIR"
  fi
  export CARGO_TARGET_DIR=$out/native CARGO_PROFILE_RELEASE_QUICK_OPT_LEVEL=2
  export CC=gcc CXX=g++ OPENCODE_RUNE_CC=gcc
  export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$src=/cozy"$'\x1f'"--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo"$'\x1f'"--remap-path-prefix=${RUSTUP_HOME:-$HOME/.rustup}=/rustup"
  cargo build --locked --profile release-quick -p opencode-desktop --bin opencode-desktop -j "$jobs"
fi
cd "$src/packages/cli"
bun run script/build.ts "${options[@]}"
cli=$PWD/dist-cozy/cli-linux-x64/bin/opencode
if [[ $mode = --headless ]]; then
  install -m755 -- "$cli" "$out/cozycode"
  printf 'Built %s\n' "$out/cozycode"
else
  bash "$repo/linux/package.sh" "$out/native/release-quick/opencode-desktop" "$cli" \
    "$src/packages/desktop/THIRD_PARTY_NOTICES.md" "$out/CozyCode-v0.2.0-linux-x64"
fi
