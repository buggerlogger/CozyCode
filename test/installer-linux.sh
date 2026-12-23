#!/usr/bin/env bash
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
tmp=$(mktemp -d /tmp/cozy-install-XXXXXXXX)
cleanup() {
  [[ $tmp =~ ^/tmp/cozy-install-[A-Za-z0-9]{8}$ && $(realpath -e -- "$tmp") = "$tmp" && ! -L $tmp ]] || exit 2
  rm -rf -- "$tmp"
}
trap cleanup EXIT
export HOME="$tmp/test user مشروع"
unset XDG_DATA_HOME XDG_CONFIG_HOME OPENCODE_CONFIG_DIR
mkdir -p "$HOME/.config/opencode" "$HOME/.local/bin"
printf '%s\n' '{}' > "$HOME/.config/opencode/opencode.json"
if (($#)); then
  bundle=$(realpath -e -- "$1")
else
  bundle=$tmp/'demo release'
  bash "$repo/linux/package.sh" /usr/bin/true /usr/bin/false "$repo/LICENSE" "$bundle"
fi
setup=$bundle/install.sh
bin=$HOME/.local/bin
app=$HOME/.local/opt/cozycode
plugin=$HOME/.config/opencode/plugins/cozycode
launcher=$HOME/.local/share/applications/local.cozycode.app.desktop
fail() { echo "Unexpected result: $1" >&2; exit 1; }
reject() {
  if "$@" >"$tmp/log" 2>&1; then fail "installer should refuse"; fi
  grep -E 'Refusing|Unsafe|Check the|Preserved|Missing|Unexpected' "$tmp/log" >/dev/null || { cat "$tmp/log"; exit 1; }
}
echo keep > "$bin/cozycode"
reject bash "$setup"
[[ $(<"$bin/cozycode") = keep && ! -e $app ]] || fail "existing command overwritten"
rm -- "$bin/cozycode"
ln -s "$tmp" "$HOME/.config/opencode/plugins"
reject bash "$setup"
unlink "$HOME/.config/opencode/plugins"
mkdir "$tmp/old-glibc"
printf '%s\n' '#!/bin/sh' 'echo glibc 2.35' > "$tmp/old-glibc/getconf"
chmod +x "$tmp/old-glibc/getconf"
PATH="$tmp/old-glibc:$PATH" bash "$setup" 2>"$tmp/warning"
grep -q 'desktop needs glibc 2.39' "$tmp/warning" || fail "missing desktop compatibility warning"
bash "$setup"
"$app/install.sh" --verify
[[ $(realpath "$bin/cozycode") = "$app/app/opencode-cli" && $(realpath "$bin/cozycode-desktop") = "$app/app/cozycode-desktop" ]]
[[ -x $bin/cozycode && -x $bin/cozycode-desktop && -f $launcher ]]
cp -- "$plugin/index.js" "$tmp/saved"
echo local >> "$plugin/index.js"
reject "$app/install.sh" --uninstall
[[ -x $bin/cozycode ]] || fail "incomplete removal"
cp -- "$tmp/saved" "$plugin/index.js"
echo edited >> "$launcher"
reject "$app/install.sh" --uninstall
sed -i '$d' "$launcher"
echo extra > "$plugin/keep.txt"
"$app/install.sh" --uninstall
[[ $(<"$plugin/keep.txt") = extra && $(<"$HOME/.config/opencode/opencode.json") = '{}' ]]
[[ ! -e $app && ! -L $bin/cozycode && ! -L $bin/cozycode-desktop && ! -e $launcher && ! -e $plugin/index.js ]]
if ((! $#)); then
  echo modified >> "$bundle/app/opencode-cli"
  reject bash "$setup"
  [[ ! -e $app ]] || fail "invalid release installed"
fi
echo 'OK  Linux install, repeat, verification, conflicts, links, tampering and removal'
