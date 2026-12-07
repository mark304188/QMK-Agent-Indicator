/**
 * Host half of the QMK-Agent-Indicator bundle.
 *
 * Everything the plugin does happens in the browser (see ./client.js): the
 * keyboard hangs off the user's machine, so WebHID in the page — not a Host
 * process — is the right transport, and the agent states it needs are
 * already visible to the web frontend. This module only exists so the
 * plugin has a Host row, a Plugin Manager entry, and a place for future
 * Host-side extensions.
 */
export function apply() {}
