#!/usr/bin/env bash
# Runs without sudo. Install paths come exclusively from the fixed layout below.
set -euo pipefail
umask 022
fail() { printf '%s\n' "$*" >&2; exit 1; }
mode=${1:---install}
case "$mode" in
  --verify|--uninstall|--install) ;;
  *) fail "Use ./install.sh [--verify|--uninstall]" ;;
esac
[[ $# -le 1 && $(uname -sm) = "Linux x86_64" ]] || fail "This release needs x86-64 Linux."
[[ -n ${HOME:-} && $HOME = /* && $HOME != / && $HOME != */ && -d $HOME ]] || fail "Expected an absolute home directory."
[[ $HOME != *[[:cntrl:]]* && $HOME != *['"$%`\']* ]] || fail "This home directory cannot be safely represented in a desktop shortcut."
[[ $(realpath -e -- "$HOME") = "$HOME" ]] || fail "Set HOME to the physical home directory."
base=$HOME/.local/opt/cozycode
bin=$HOME/.local/bin
config=${OPENCODE_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/opencode}
plugin=$config/plugins/cozycode
apps=${XDG_DATA_HOME:-$HOME/.local/share}/applications
launcher=$apps/local.cozycode.app.desktop
source_dir=$(cd -- "$(dirname -- "$0")" && pwd -P)
files=(app/cozycode-desktop app/opencode-cli app/opencode-cli.version app/THIRD_PARTY_NOTICES.md app/cozycode.png LICENSE Start-here.txt install.sh)
for name in index.js catalog.js progress.js tools.js tui.js commands.js skills.js rewind.js recovery.js verification.js usage.js updates.js package.json gui/init.js gui/plugin.toml; do
  files+=("profile/plugins/cozycode/$name")
done
check_path() {
  local p=$1
  [[ $p = "$HOME/"* && ! -L $p && $(realpath -m -- "$p") = "$p" ]] || fail "Unsafe or linked destination: $p"
}
for dir in "$base" "$bin" "$plugin" "$apps" "$plugin/gui" "$base/app"; do check_path "$dir"; done
declare -A paths
for file in "${files[@]}"; do
  case $file in
    profile/plugins/cozycode/*) paths[$file]=$plugin/${file#profile/plugins/cozycode/} ;;
    *) paths[$file]=$base/$file ;;
  esac
done
paths[SHA256SUMS]=$base/SHA256SUMS
for dest in "${paths[@]}" "$launcher"; do check_path "$dest"; done
links=("$bin/cozycode" "$bin/cozycode-desktop")
targets=("$base/app/opencode-cli" "$base/app/cozycode-desktop")
shortcut() {
  printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=CozyCode' 'Comment=Work with a coding agent in a local project' \
    "Exec=\"$base/app/cozycode-desktop\"" "Icon=$base/app/cozycode.png" 'Terminal=false' \
    'StartupWMClass=local.cozycode.app' 'Categories=Development;'
}
# Match every digest to a known path. Never pass an untrusted path from a
# downloaded manifest to a copy, delete or checksum command.
verify_files() {
  local from=$1 sum line file path
  local -A hashes=()
  [[ -f $from/SHA256SUMS && ! -L $from/SHA256SUMS ]] || fail "Missing installation manifest."
  while IFS= read -r line; do
    [[ $line =~ ^([a-f0-9]{64})\ \ ([a-zA-Z0-9_./-]+)$ ]] || fail "Invalid release manifest."
    file=${BASH_REMATCH[2]}
    [[ -z ${hashes[$file]+set} ]] || fail "Duplicate release entry."
    hashes[$file]=${BASH_REMATCH[1]}
  done < "$from/SHA256SUMS"
  [[ ${#hashes[@]} = ${#files[@]} ]] || fail "Unexpected installation layout."
  for file in "${files[@]}"; do
    path=$from/$file
    if [[ $from = "$base" ]]; then path=${paths[$file]}; fi
    [[ -f $path && ! -L $path ]] || fail "Missing or linked file: $path"
    sum=$(sha256sum < "$path")
    [[ ${sum%% *} = "${hashes[$file]:-}" ]] || fail "Preserved modified file: $path"
  done
}
verify_install() {
  verify_files "$base"
  for i in 0 1; do
    [[ -x ${targets[$i]} && -L ${links[$i]} && $(readlink -- "${links[$i]}") = "${targets[$i]}" ]] || fail "Check the executable link: ${links[$i]}"
  done
  [[ -f $launcher ]] && shortcut | cmp -s - "$launcher" || fail "Check the desktop shortcut: $launcher"
}
if [[ $mode != --install || -e $base/SHA256SUMS ]]; then
  verify_install
  if [[ $mode = --uninstall ]]; then
    rm -- "${links[@]}" "$launcher" "${paths[@]}"
    rmdir -- "$plugin/gui" "$plugin" "$base/app" "$base" 2>/dev/null || true
    echo "CozyCode removed. Settings, history and other files are unchanged."
  else
    if [[ $mode = --install ]]; then
      cmp -s "$source_dir/SHA256SUMS" "$base/SHA256SUMS" || fail "Another release is installed. Run $base/install.sh --uninstall first."
    fi
    echo "Verified CozyCode 0.2.0, both executables, the profile and shortcuts."
  fi
  exit 0
fi
verify_files "$source_dir"
libc=$(getconf GNU_LIBC_VERSION 2>/dev/null || true)
if [[ $libc =~ ^glibc\ ([0-9]+)\.([0-9]+) ]]; then
  major=${BASH_REMATCH[1]}
  minor=${BASH_REMATCH[2]}
  if (( major < 2 || (major == 2 && minor < 39) )); then
    echo "Detected $libc. The desktop needs glibc 2.39 or newer. Try the terminal with cozycode --standalone." >&2
  fi
else
  echo "Could not detect glibc. This preview requires glibc Linux. The desktop needs glibc 2.39 or newer." >&2
fi
for path in "${paths[@]}" "${links[@]}" "$launcher"; do
  [[ ! -e $path && ! -L $path ]] || fail "Refusing to overwrite $path"
done
for dir in "$base" "$plugin"; do
  [[ ! -e $dir || ( -d $dir && -z $(find "$dir" -mindepth 1 -print -quit) ) ]] || fail "Not empty: $dir"
done
mkdir -p -- "$base/app" "$bin" "$apps" "$plugin/gui"
created=()
rollback() {
  if (( ${#created[@]} )); then rm -f -- "${created[@]}"; fi
}
trap rollback EXIT
set -C
for file in "${files[@]}" SHA256SUMS; do
  dest=${paths[$file]}
  check_path "$dest"
  exec 3>"$dest"
  created+=("$dest")
  cat -- "$source_dir/$file" >&3
  exec 3>&-
done
chmod 755 -- "${targets[@]}" "$base/install.sh"
for i in 0 1; do
  ln -sT -- "${targets[$i]}" "${links[$i]}"
  created+=("${links[$i]}")
done
shortcut > "$launcher"
created+=("$launcher")
verify_install
trap - EXIT
printf 'Installed CozyCode 0.2.0. Run "%s/cozycode" or open CozyCode from the applications menu.\n' "$bin"
case :$PATH: in *:"$bin":*) ;; *) echo 'Add $HOME/.local/bin to PATH for the short command.' ;; esac
