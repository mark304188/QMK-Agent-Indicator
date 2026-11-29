#!/usr/bin/env bash
# QMK-Agent-Indicator installer.
#
# ts/src is the single source of truth for the VIA control layer. The optional
# agent argument installs the integration for that coding agent:
#
#   ./install.sh              # control scripts only (ts dependencies)
#   ./install.sh opencode     # + OpenCode plugin (sync shared files, npm install)
#   ./install.sh opencode --sync-only
#   ./install.sh opencode --deps-only
#
# Future agents can be added as new cases without touching the control layer.
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
shared=(via.ts config.ts)

usage() {
    cat <<'EOF'
Usage: ./install.sh [opencode] [--sync-only|--deps-only]

  (no agent)   install control scripts (ts dependencies)
  opencode     also install the OpenCode plugin integration
  --sync-only  only sync ts/src/{via,config}.ts into the agent plugin
  --deps-only  only install npm dependencies
EOF
}

agent=""
mode="all"
for arg in "$@"; do
    case "$arg" in
        opencode) agent="opencode" ;;
        --sync-only) mode="sync" ;;
        --deps-only) mode="deps" ;;
        -h|--help) usage; exit 0 ;;
        *)
            echo "unknown argument: $arg" >&2
            usage >&2
            exit 2
            ;;
    esac
done

require_npm() {
    if ! command -v npm >/dev/null 2>&1; then
        echo "npm not found; install Node.js/npm first" >&2
        exit 1
    fi
}

sync_shared() {
    for file in "${shared[@]}"; do
        cp "$root/ts/src/$file" "$root/opencode_plugin/src/$file"
        echo "  synced ts/src/$file -> opencode_plugin/src/$file"
    done
}

install_ts() {
    require_npm
    echo "[ts] dependencies"
    (cd "$root/ts" && npm install --no-audit --no-fund)
}

install_opencode() {
    require_npm
    echo "[opencode] plugin dependencies"
    (cd "$root/opencode_plugin" && npm install --legacy-peer-deps --no-audit --no-fund)
}

echo "QMK-Agent-Indicator install ($root)"
[[ -n "$agent" ]] && echo "agent: $agent"

if [[ "$mode" == "all" || "$mode" == "sync" ]]; then
    if [[ "$agent" == "opencode" ]]; then
        echo "[sync] shared TS modules -> opencode_plugin"
        sync_shared
    else
        echo "[sync] skipped (pass 'opencode' to install the OpenCode plugin)"
    fi
fi

if [[ "$mode" == "all" || "$mode" == "deps" ]]; then
    install_ts
    if [[ "$agent" == "opencode" ]]; then
        install_opencode
    fi
fi

cat <<'EOF'

Done.

Next:
  1. Linux only: sudo ./install_udev.sh   (hidraw permission, then replug)
  2. OpenCode:   "plugins": ["./opencode_plugin"] in opencode.jsonc
  3. reload OpenCode: /reload or `opencode service restart`

Verify:
  node --experimental-strip-types ts/src/cli.ts list
  node --experimental-strip-types ts/src/cli.ts status
  tail -f /tmp/qmk-agent-indicator.log
EOF
