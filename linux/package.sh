#!/usr/bin/env bash
# Assemble a relocatable, per-user x64 Linux release from compiled artifacts.
set -euo pipefail
[[ $# = 4 ]] || { echo "Usage: $0 desktop cli THIRD_PARTY_NOTICES.md new-folder" >&2; exit 2; }
repo=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
desktop=$(realpath -e -- "$1")
cli=$(realpath -e -- "$2")
notices=$(realpath -e -- "$3")
target=$(realpath -m -- "$4")
archive=$target.tar.gz
for outfile in "$target" "$archive" "$archive.sha256"; do
  [[ ! -e $outfile && ! -L $outfile ]] || { echo "Choose a new staging folder." >&2; exit 1; }
done
[[ -x $cli && -x $desktop && -s $notices ]] || { echo "Missing package input" >&2; exit 1; }
export LC_ALL=C
for program in "$cli" "$desktop"; do
  readelf -h "$program" | grep 'Machine:.*X86-64' >/dev/null
done
mkdir -p -- "$(dirname -- "$target")"
mkdir -- "$target"
cd -- "$target"
install -Dm755 -- "$cli" app/opencode-cli
install -Dm755 -- "$desktop" app/cozycode-desktop
printf '2.6.6' >app/opencode-cli.version
install -m644 -- "$notices" app/THIRD_PARTY_NOTICES.md
install -m644 -- "$repo/assets/cozycode.png" app/cozycode.png
install -m644 -- "$repo/LICENSE" "$repo/linux/Start-here.txt" .
install -m755 -- "$repo/linux/install.sh" .
for file in index.js catalog.js progress.js tools.js tui.js commands.js skills.js rewind.js recovery.js guard.js verification.js usage.js updates.js package.json gui/init.js gui/plugin.toml; do
  rel=profile/plugins/cozycode/$file
  install -Dm644 -- "$repo/$rel" "$rel"
done
find . -type f ! -name SHA256SUMS -printf '%P\0' | sort -z | xargs -0 sha256sum > SHA256SUMS
sha256sum --quiet --strict -c SHA256SUMS
cd ..
tar --sort=name --owner=0 --group=0 --numeric-owner -cf - -- "$(basename -- "$target")" | gzip -n > "$archive"
sha256sum "$(basename -- "$archive")" | tee "$archive.sha256"
