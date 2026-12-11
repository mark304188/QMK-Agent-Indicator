# Deprecated: standalone OpenCode plugin

`opencode_plugin/` is no longer the supported installation path for new
OpenCode users.

Use the universal npm package instead:

```bash
npm install -g qmk-agent-indicator
qmk-agent-indicator install opencode
```

That command vendors this directory into
`~/.config/opencode/local-plugins/qmk-agent-indicator`, installs its
dependencies and updates the global `opencode.json`.

## What is deprecated

- Publishing or installing `opencode_plugin/` as the standalone
  `opencode-qmk-agent-indicator` package.
- Using `opencode_plugin/` directly as the OpenCode plugin source for new
  setups.

Existing installations keep working. `./install.sh opencode` also keeps
working as a legacy repository convenience and prints a deprecation notice.

## What is not deprecated

This directory remains the canonical source for the OpenCode server + TUI
plugin. `agent_plugin/scripts/sync-vendor.mjs` copies it into the universal
package, so keep editing the implementation here.

There is currently no plan to delete the source while the universal package
depends on it.

## Registry deprecation

If the standalone package was published to npm, mark it on the registry:

```bash
npm deprecate opencode-qmk-agent-indicator \
  "Use qmk-agent-indicator install opencode instead"
```
