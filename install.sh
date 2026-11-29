#!/usr/bin/env bash
# QMK-Agent-Indicator installer.
#
# ts/src is the single source of truth for the VIA control layer. This script
# copies the shared modules into opencode_plugin/src (so OpenCode can load the
# plugin by local path) and installs npm dependencies.
#
# Usage:
#   ./install.sh              # sync shared files + npm install
#   ./install.sh --sync-only  # only copy ts/src/{via,config}.ts
#   ./install.sh --deps-only  # only npm install
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
shared=(via.ts config.ts)

sync_shared() {
    for file in "${shared[@]}"; do
        cp "$root/ts/src/$file" "$root/opencode_plugin/src/$file"
        echo "  synced ts/src/$file -> opencode_plugin/src/$file"
    done
}

install_deps() {
    if ! command -v npm >/dev/null 2>&1; then
        echo "npm not found; install Node.js/npm first" >&2
        exit 1
    fi

    echo "[1/2] ts dependencies"
    (cd "$root/ts" && npm install --no-audit --no-fund)

    echo "[2/2] opencode_plugin dependencies"
    (cd "$root/opencode_plugin" && npm install --legacy-peer-deps --no-audit --no-fund)
}

mode="all"
case "${1:-}" in
    --sync-only) mode="sync" ;;
    --deps-only) mode="deps" ;;
    "") ;;
    *)
        echo "unknown option: $1" >&2
        echo "usage: $0 [--sync-only|--deps-only]" >&2
        exit 2
        ;;
esac

echo "QMK-Agent-Indicator install ($root)"

if [[ "$mode" == "all" || "$mode" == "sync" ]]; then
    echo "[sync] shared TS modules"
    sync_shared
fi

if [[ "$mode" == "all" || "$mode" == "deps" ]]; then
    install_deps
fi

cat <<'EOF'

Done.

Next:
  1. Linux only: sudo ./install_udev.sh   (hidraw permission, then replug)
  2. opencode.jsonc:  "plugins": ["./opencode_plugin"]
  3. reload OpenCode: /reload or `opencode service restart`

Verify:
  node --experimental-strip-types ts/src/cli.ts list
  node --experimental-strip-types ts/src/cli.ts status
  tail -f /tmp/qmk-agent-indicator.log
EOF
