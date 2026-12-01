#!/usr/bin/env bash
# QMK-Agent-Indicator installer.
#
# ts/src is the single source of truth for the VIA control layer. The optional
# agent argument installs that coding agent's integration.
#
# Default OpenCode install is GLOBAL (available to every project):
#   ./install.sh opencode
#
# Project-local install (development):
#   ./install.sh opencode --local
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
shared=(via.ts config.ts)
plugin_name="qmk-agent-indicator"

usage() {
    cat <<'EOF'
Usage: ./install.sh [opencode] [--local|--global] [--sync-only|--deps-only]

  (no agent)   install control scripts (ts dependencies)
  opencode     install the OpenCode plugin (global by default)
  --local      install the OpenCode plugin for this project only
  --global     install the OpenCode plugin globally (default)
  --sync-only  only sync ts/src/{via,config}.ts
  --deps-only  only install npm dependencies
EOF
}

agent=""
mode="all"
scope="global"

for arg in "$@"; do
    case "$arg" in
        opencode) agent="opencode" ;;
        --local) scope="local" ;;
        --global) scope="global" ;;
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

global_plugin_dir() {
    echo "$HOME/.config/opencode/local-plugins/$plugin_name"
}

global_config_file() {
    echo "$HOME/.config/opencode/opencode.json"
}

sync_shared() {
    for file in "${shared[@]}"; do
        cp "$root/ts/src/$file" "$root/opencode_plugin/src/$file"
        echo "  synced ts/src/$file -> opencode_plugin/src/$file"
    done
}

sync_global_shared() {
    local target
    target="$(global_plugin_dir)"
    [[ -d "$target/src" ]] || return 0
    for file in "${shared[@]}"; do
        cp "$root/ts/src/$file" "$target/src/$file"
        echo "  synced ts/src/$file -> $target/src/$file"
    done
}

install_ts() {
    require_npm
    echo "[ts] dependencies"
    (cd "$root/ts" && npm install --no-audit --no-fund)
}

install_opencode_local() {
    require_npm
    echo "[opencode:local] plugin dependencies"
    (cd "$root/opencode_plugin" && npm install --legacy-peer-deps --no-audit --no-fund)

    if [[ ! -f "$root/opencode.jsonc" ]]; then
        cat >"$root/opencode.jsonc" <<'EOF'
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["./opencode_plugin"]
}
EOF
        echo "  created $root/opencode.jsonc"
    fi
}

update_global_config() {
    local config entry
    config="$(global_config_file)"
    entry="./local-plugins/$plugin_name"

    mkdir -p "$(dirname "$config")"
    if [[ -f "$config" ]]; then
        cp "$config" "$config.bak-$(date +%s)"
    fi

    CONFIG="$config" ENTRY="$entry" node <<'NODE'
const fs = require("fs")

const file = process.env.CONFIG
const entry = process.env.ENTRY

let config
try {
  config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {}
} catch (error) {
  console.error(`cannot parse ${file}: ${error.message}`)
  console.error(`add this manually: "plugins": ["${entry}"]`)
  process.exit(3)
}

config.plugins = Array.isArray(config.plugins) ? config.plugins : []
const present = config.plugins.some((item) =>
  (typeof item === "string" ? item : item && item.package) === entry,
)
if (!present) config.plugins.push(entry)
fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
console.log(`  global config: ${file} -> ${entry}`)
NODE
}

install_opencode_global() {
    require_npm
    local target
    target="$(global_plugin_dir)"

    echo "[opencode:global] copy -> $target"
    mkdir -p "$target"
    cp -a "$root/opencode_plugin/package.json" "$root/opencode_plugin/src" "$target/"
    cp -a "$root/opencode_plugin/README.md" "$target/" 2>/dev/null || true

    echo "[opencode:global] plugin dependencies"
    (cd "$target" && npm install --legacy-peer-deps --no-audit --no-fund)

    update_global_config

    if [[ -f "$root/opencode.jsonc" ]]; then
        echo "  warning: $root/opencode.jsonc also loads the local plugin; remove it to avoid double loading"
    fi
}

echo "QMK-Agent-Indicator install ($root)"
[[ -n "$agent" ]] && echo "agent: $agent ($scope)"

if [[ "$mode" == "all" || "$mode" == "sync" ]]; then
    if [[ "$agent" == "opencode" ]]; then
        echo "[sync] shared TS modules"
        sync_shared
        [[ "$scope" == "global" ]] && sync_global_shared
    else
        echo "[sync] skipped (pass 'opencode' to install the OpenCode plugin)"
    fi
fi

if [[ "$mode" == "all" || "$mode" == "deps" ]]; then
    install_ts
    if [[ "$agent" == "opencode" ]]; then
        if [[ "$scope" == "global" ]]; then
            install_opencode_global
        else
            install_opencode_local
        fi
    fi
fi

cat <<'EOF'

Done.

Next:
  1. Linux only: sudo ./install_udev.sh   (hidraw permission, then replug)
  2. reload OpenCode: /reload or `opencode service restart`

Verify:
  node --experimental-strip-types ts/src/cli.ts list
  node --experimental-strip-types ts/src/cli.ts status
  tail -f /tmp/qmk-agent-indicator.log
EOF
