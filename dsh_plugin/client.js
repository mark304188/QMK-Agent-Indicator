/**
 * QMK-Agent-Indicator — DeepSeek Harness web (client) half.
 *
 * Port of https://github.com/mark304188/QMK-Agent-Indicator (OpenCode plugin)
 * to the DSH web GUI, as a pure frontend plugin:
 *
 *   - The four agent states are already visible to the web frontend:
 *       busy    — any session running            (uiSession sessionStatus .running)
 *       waiting — a permission/question pending  (sessionStatus .pendingInteraction)
 *       error   — a session errored, 30s TTL     (forwarded `api-session/error`)
 *       done    — nothing running
 *   - Priority: error > waiting > busy > done (same as the OpenCode plugin).
 *   - The keyboard is driven straight from the page with WebHID using the
 *     VIA raw HID protocol (usage page 0xFF60 / usage 0x61), the same wire
 *     format as usevia.app and the shared `ts/src/via.ts` transport:
 *     32-byte reports, channel 2 (rgblight) with channel 3 (rgb_matrix)
 *     fallback, effect applied last so animations restart from phase 0.
 *   - Configuration mirrors the OpenCode TUI (`/indicator`): per-state
 *     effect / color / brightness / speed, keyboard selection with
 *     auto-detect, preview (1.2s then restore), preview-all, reset defaults.
 */

window.__ModuleLoader__.load({
  id: '@local/qmk-agent-indicator',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useState } = React;

    const NS = '@local/qmk-agent-indicator';
    const STORAGE_KEY = 'qmk-agent-indicator.config.v1';

    // --- VIA raw HID protocol (shared with ts/src/via.ts) -------------------
    const RAW_SIZE = 32;
    const VIA_USAGE_PAGE = 0xff60;
    const VIA_USAGE = 0x61;
    const CHANNEL_RGBLIGHT = 2;
    const CHANNEL_RGB_MATRIX = 3;
    const VALUE_BRIGHTNESS = 1;
    const VALUE_EFFECT = 2;
    const VALUE_SPEED = 3;
    const VALUE_COLOR = 4;
    const XFER_TIMEOUT_MS = 1000;

    // --- State machine constants (same semantics as the OpenCode plugin) ---
    const STATE_NAMES = ['busy', 'waiting', 'done', 'error'];
    const ERROR_TTL_MS = 30000;
    const ERROR_PURGE_INTERVAL_MS = 5000;
    const PREVIEW_MS = 1200;

    const DEFAULT_CONFIG = {
      version: 1,
      states: {
        busy: { effect: 20, hue: 170, sat: 255, brightness: 128, speed: 64 },
        waiting: { effect: 2, hue: 21, sat: 255, brightness: 128, speed: 64 },
        done: { effect: 2, hue: 85, sat: 255, brightness: 128, speed: 64 },
        error: { effect: 2, hue: 0, sat: 255, brightness: 128, speed: 64 },
      },
    };

    const EFFECTS = [
      { key: 'effect.knight1', value: 20 },
      { key: 'effect.knight2', value: 21 },
      { key: 'effect.breathing', value: 2 },
      { key: 'effect.solid', value: 1 },
      { key: 'effect.rainbow', value: 5 },
      { key: 'effect.snake', value: 14 },
      { key: 'effect.christmas', value: 22 },
      { key: 'effect.gradient', value: 23 },
      { key: 'effect.test', value: 34 },
      { key: 'effect.alternating', value: 35 },
      { key: 'effect.twinkle', value: 36 },
      { key: 'effect.off', value: 0 },
    ];

    const COLORS = [
      { key: 'color.blue', hue: 170, sat: 255 },
      { key: 'color.orange', hue: 21, sat: 255 },
      { key: 'color.green', hue: 85, sat: 255 },
      { key: 'color.red', hue: 0, sat: 255 },
      { key: 'color.yellow', hue: 43, sat: 255 },
      { key: 'color.cyan', hue: 128, sat: 255 },
      { key: 'color.purple', hue: 213, sat: 255 },
      { key: 'color.magenta', hue: 234, sat: 255 },
      { key: 'color.white', hue: 0, sat: 0 },
      { key: 'color.custom', custom: true },
    ];

    const LEVELS = [0, 32, 64, 96, 128, 160, 192, 224, 255];

    const STATE_COLORS = {
      busy: 'hsl(240 85% 62%)',
      waiting: 'hsl(30 95% 55%)',
      done: 'hsl(120 65% 45%)',
      error: 'hsl(0 85% 60%)',
    };

    // --- Locale dictionaries (client `t` seat) ------------------------------
    const DICTS = {
      en: {
        'nav.label': 'QMK indicator',
        'section.title': 'QMK indicator',
        'state.busy': 'Working',
        'state.waiting': 'Asking',
        'state.done': 'Done',
        'state.error': 'Error',
        'stateHint.busy': 'While any session is running',
        'stateHint.waiting': 'While a permission or question waits for you',
        'stateHint.done': 'When no session is running',
        'stateHint.error': 'After a session error, held for 30 seconds',
        'status.state': 'Agent state',
        'status.connection': 'Keyboard',
        'connection.disconnected': 'Not connected',
        'connection.connecting': 'Connecting…',
        'connection.connected': 'Connected',
        'connection.unsupported': 'WebHID unavailable',
        'keyboard.title': 'Keyboard',
        'keyboard.device': 'Device',
        'keyboard.autoDetect': 'Auto-detect (first paired VIA keyboard)',
        'keyboard.pair': 'Pair keyboard…',
        'keyboard.connect': 'Connect',
        'keyboard.disconnect': 'Disconnect',
        'keyboard.refresh': 'Refresh list',
        'keyboard.none': 'No VIA keyboard is paired with this page yet.',
        'keyboard.unsupported':
          'This browser cannot talk to HID devices. Use Chrome or Edge over localhost or HTTPS.',
        'keyboard.failed': 'Connection failed: {message}',
        'config.effect': 'Effect',
        'config.color': 'Color',
        'config.customHue': 'Hue',
        'config.brightness': 'Brightness',
        'config.speed': 'Speed',
        'config.hueRange': 'Hue must be an integer from 0 to 255',
        'action.preview': 'Preview',
        'action.previewAll': 'Preview all',
        'action.reset': 'Reset defaults',
        'action.previewing': 'Previewing…',
        'color.custom': 'Custom…',
        'color.white': 'White',
        'color.blue': 'Blue',
        'color.orange': 'Orange',
        'color.green': 'Green',
        'color.red': 'Red',
        'color.yellow': 'Yellow',
        'color.cyan': 'Cyan',
        'color.purple': 'Purple',
        'color.magenta': 'Magenta',
        'effect.knight1': 'Knight 1',
        'effect.knight2': 'Knight 2',
        'effect.breathing': 'Breathing',
        'effect.solid': 'Solid',
        'effect.rainbow': 'Rainbow',
        'effect.snake': 'Snake',
        'effect.christmas': 'Christmas',
        'effect.gradient': 'Gradient',
        'effect.test': 'Test',
        'effect.alternating': 'Alternating',
        'effect.twinkle': 'Twinkle',
        'effect.off': 'Off',
        'footer.tooltip': 'QMK indicator — {state} · {connection}',
        'footer.connect': 'Pair a VIA keyboard',
        'footer.disconnect': 'Disconnect the keyboard',
        'reset.done': 'Defaults restored',
      },
      zh: {
        'nav.label': 'QMK 状态指示灯',
        'section.title': 'QMK 状态指示灯',
        'state.busy': '运行中',
        'state.waiting': '等待提问',
        'state.done': '已完成',
        'state.error': '错误',
        'stateHint.busy': '任一会话运行中',
        'stateHint.waiting': '有授权请求或提问等待你回答',
        'stateHint.done': '没有会话在运行',
        'stateHint.error': '会话出错后保持 30 秒',
        'status.state': 'Agent 状态',
        'status.connection': '键盘',
        'connection.disconnected': '未连接',
        'connection.connecting': '连接中…',
        'connection.connected': '已连接',
        'connection.unsupported': 'WebHID 不可用',
        'keyboard.title': '键盘',
        'keyboard.device': '设备',
        'keyboard.autoDetect': '自动检测（第一个已配对的 VIA 键盘）',
        'keyboard.pair': '配对键盘…',
        'keyboard.connect': '连接',
        'keyboard.disconnect': '断开连接',
        'keyboard.refresh': '刷新列表',
        'keyboard.none': '尚未有 VIA 键盘配对到此页面。',
        'keyboard.unsupported':
          '当前浏览器无法访问 HID 设备，请使用 Chrome / Edge 并通过 localhost 或 HTTPS 打开。',
        'keyboard.failed': '连接失败：{message}',
        'config.effect': '灯效',
        'config.color': '颜色',
        'config.customHue': '自定义色相',
        'config.brightness': '亮度',
        'config.speed': '速度',
        'config.hueRange': '色相必须是 0–255 的整数',
        'action.preview': '预览',
        'action.previewAll': '全部预览',
        'action.reset': '恢复默认',
        'action.previewing': '预览中…',
        'color.custom': '自定义…',
        'color.white': '白色',
        'color.blue': '蓝色',
        'color.orange': '橙色',
        'color.green': '绿色',
        'color.red': '红色',
        'color.yellow': '黄色',
        'color.cyan': '青色',
        'color.purple': '紫色',
        'color.magenta': '品红',
        'effect.knight1': '骑士 1',
        'effect.knight2': '骑士 2',
        'effect.breathing': '呼吸',
        'effect.solid': '常亮',
        'effect.rainbow': '彩虹',
        'effect.snake': '蛇形',
        'effect.christmas': '圣诞',
        'effect.gradient': '渐变',
        'effect.test': '测试',
        'effect.alternating': '交替',
        'effect.twinkle': '闪烁',
        'effect.off': '关闭',
        'footer.tooltip': 'QMK 状态指示灯 — {state} · {connection}',
        'footer.connect': '配对 VIA 键盘',
        'footer.disconnect': '断开键盘连接',
        'reset.done': '已恢复默认设置',
      },
    };

    // --- Styles (theme tokens; state dot colors mirror the keyboard) -------
    const CSS = `
.qmkai-foot {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 36px;
  height: 36px;
  margin: 0;
  padding: 0;
  box-sizing: border-box;
  border: none;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}
.qmkai-foot-wide {
  width: 100%;
  height: 42px;
  justify-content: flex-start;
  padding: 0 12px;
  gap: 10px;
  font-size: 14px;
  font-family: inherit;
}
.qmkai-foot:hover { background: var(--dsw-alias-interactive-bg-hover); }
.qmkai-foot-label { overflow: hidden; white-space: nowrap; }
.qmkai-dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  box-sizing: border-box;
}
.qmkai-dot-offline {
  background: transparent !important;
  border: 2px solid currentColor;
  opacity: 0.55;
}
.qmkai-section {
  display: flex;
  flex-direction: column;
  gap: 16px;
  font-family: inherit;
  color: var(--dsw-alias-label-primary);
}
.qmkai-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2);
}
.qmkai-card-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
}
.qmkai-card-sub {
  margin: 0;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.qmkai-state-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.qmkai-state-name {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
}
.qmkai-state-name .qmkai-dot { width: 12px; height: 12px; }
.qmkai-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 10px 12px;
}
.qmkai-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.qmkai-field-label {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.qmkai-select, .qmkai-input {
  width: 100%;
  height: 30px;
  box-sizing: border-box;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-bg-base, transparent);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
}
.qmkai-select:focus-visible, .qmkai-input:focus-visible, .qmkai-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
.qmkai-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
}
.qmkai-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.qmkai-btn:disabled { opacity: 0.45; cursor: default; }
.qmkai-btn-primary { border-color: var(--dsw-alias-state-business-primary); }
.qmkai-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.qmkai-row-space { justify-content: space-between; }
.qmkai-status-value { font-size: 13px; }
.qmkai-status-value-secondary { color: var(--dsw-alias-label-secondary); }
.qmkai-swatch {
  flex: none;
  width: 18px;
  height: 18px;
  border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2);
}
.qmkai-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.qmkai-error {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-state-error-primary);
  overflow-wrap: anywhere;
}
`;

    // Styles injected during materialization are claimed by the module system
    // (data-plugin tagging) and removed again when the plugin unloads; always
    // inject so an HMR remount never ends up with the styles still owned by
    // the retired revision.
    if (typeof document !== 'undefined') {
      const style = document.createElement('style');
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    // --- Small helpers -------------------------------------------------------
    const clone = (value) => JSON.parse(JSON.stringify(value));
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const hex4 = (value) => value.toString(16).padStart(4, '0');
    const deviceKey = (device) => `${hex4(device.vendorId)}:${hex4(device.productId)}`;
    const hsvToCss = (hue, sat) =>
      `hsl(${Math.round((hue / 255) * 360)} ${Math.round((sat / 255) * 100)}% 55%)`;

    // --- Config (browser-local, same shape as the OpenCode JSON config) -----
    const CONFIG_KEYS = ['effect', 'hue', 'sat', 'brightness', 'speed'];

    function loadConfig() {
      const config = clone(DEFAULT_CONFIG);
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return config;
        const payload = JSON.parse(raw);
        if (typeof payload?.device === 'string' && payload.device.trim()) {
          config.device = payload.device.trim();
        }
        for (const name of STATE_NAMES) {
          const state = payload?.states?.[name];
          if (!state || typeof state !== 'object') continue;
          for (const key of CONFIG_KEYS) {
            const value = state[key];
            if (Number.isInteger(value) && value >= 0 && value <= 255) {
              config.states[name][key] = value;
            }
          }
        }
      } catch {
        // corrupted storage behaves like a fresh install
      }
      return config;
    }

    function saveConfig() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(engine.config));
      } catch {
        // storage may be unavailable (private mode); keep running in memory
      }
    }

    // --- Engine: WebHID VIA transport + agent-state machine ------------------
    const engine = {
      ctx: undefined,
      config: loadConfig(),
      webhid: typeof navigator !== 'undefined' && !!navigator.hid,
      device: undefined,
      channel: CHANNEL_RGBLIGHT,
      devices: [],
      pendingRead: undefined,
      inputHandler: undefined,
      connection: 'disconnected',
      connectionError: '',
      state: 'done',
      applied: undefined,
      previewing: false,
      previewTimer: undefined,
      flags: { busy: false, waiting: false },
      errorSessions: new Map(),
      runningSeen: new Map(),
      chain: Promise.resolve(),
      snapshot: undefined,
      listeners: new Set(),
    };

    function publish() {
      engine.snapshot = {
        webhid: engine.webhid,
        connection: engine.connection,
        connectionError: engine.connectionError,
        state: engine.state,
        applied: engine.applied,
        deviceName: engine.device?.productName ?? '',
        deviceId: engine.device ? deviceKey(engine.device) : '',
        deviceCount: engine.devices.length,
        devices: engine.devices.map((device) => ({
          id: deviceKey(device),
          label: `${device.productName || 'HID device'} (${deviceKey(device)})`,
        })),
        previewing: engine.previewing,
        config: engine.config,
      };
      for (const listener of engine.listeners) listener();
    }

    const statusSource = {
      getSnapshot: () => engine.snapshot ?? (publish(), engine.snapshot),
      subscribe: (listener) => {
        engine.listeners.add(listener);
        return () => { engine.listeners.delete(listener); }
      },
    };

    // Serialize every device write; each task swallows its own errors.
    function enqueue(task) {
      engine.chain = engine.chain.then(task, task);
      return engine.chain;
    }

    const isViaDevice = (device) =>
      (device.collections ?? []).some(
        (collection) => collection.usage === VIA_USAGE && collection.usagePage === VIA_USAGE_PAGE,
      );

    async function refreshDevices() {
      if (!engine.webhid) return [];
      try {
        engine.devices = (await navigator.hid.getDevices()).filter(isViaDevice);
      } catch {
        engine.devices = [];
      }
      return engine.devices;
    }

    function pickDevice() {
      const devices = engine.devices;
      if (devices.length === 0) return undefined;
      const wanted = engine.config.device;
      if (!wanted) return devices[0];
      return devices.find((device) => deviceKey(device) === wanted) ?? devices[0];
    }

    function onInputReport(event) {
      const data = new Uint8Array(
        event.data.buffer,
        event.data.byteOffset,
        event.data.byteLength,
      );
      const pending = engine.pendingRead;
      engine.pendingRead = undefined;
      if (pending) pending(data);
    }

    async function xfer(payload) {
      const device = engine.device;
      if (!device || !device.opened) throw new Error('device not open');
      const report = new Uint8Array(RAW_SIZE);
      report.set(payload.slice(0, RAW_SIZE));
      const response = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          engine.pendingRead = undefined;
          reject(new Error('VIA read timeout'));
        }, XFER_TIMEOUT_MS);
        engine.pendingRead = (data) => {
          clearTimeout(timer);
          resolve(data);
        };
        device.sendReport(0, report).catch((error) => {
          clearTimeout(timer);
          engine.pendingRead = undefined;
          reject(error);
        });
      });
      const out = new Uint8Array(RAW_SIZE);
      out.set(response.subarray(0, RAW_SIZE));
      return out;
    }

    async function xferChannel(command, valueId, values) {
      let response = await xfer([command, engine.channel, valueId, ...values]);
      if (response[0] === 0xff && engine.channel === CHANNEL_RGBLIGHT) {
        engine.channel = CHANNEL_RGB_MATRIX;
        response = await xfer([command, engine.channel, valueId, ...values]);
      }
      return response;
    }

    async function setValue(valueId, ...values) {
      const response = await xferChannel(0x07, valueId, values);
      if (response[0] === 0xff) throw new Error(`VIA rejected RGB value ${valueId}`);
    }

    // Same order as ViaKeyboard.apply in ts/src/via.ts: brightness, speed,
    // color, then the effect last so the animation restarts from phase 0.
    async function applyStateConfig(config) {
      if (config.effect === 0) {
        await setValue(VALUE_EFFECT, 0);
        return;
      }
      await setValue(VALUE_BRIGHTNESS, config.brightness);
      await setValue(VALUE_SPEED, config.speed);
      await setValue(VALUE_COLOR, config.hue, config.sat);
      await setValue(VALUE_EFFECT, config.effect);
    }

    function hasError() {
      const cutoff = Date.now() - ERROR_TTL_MS;
      for (const [id, at] of engine.errorSessions) {
        if (at < cutoff) engine.errorSessions.delete(id);
      }
      return engine.errorSessions.size > 0;
    }

    // Priority: error > waiting > busy > done (identical to the OpenCode
    // plugin's desiredState()).
    function desiredState() {
      if (hasError()) return 'error';
      if (engine.flags.waiting) return 'waiting';
      if (engine.flags.busy) return 'busy';
      return 'done';
    }

    function applyCurrent() {
      const state = engine.state;
      enqueue(async () => {
        if (engine.previewing) return;
        if (engine.connection !== 'connected' || !engine.device) return;
        try {
          await applyStateConfig(engine.config.states[state]);
          engine.applied = state;
          if (engine.connectionError) engine.connectionError = '';
        } catch (error) {
          engine.connectionError = String(error?.message ?? error);
          const device = engine.device;
          if (!device || !device.opened) await disconnect(true);
        }
        publish();
      });
    }

    // Re-evaluate the state and apply it only when it changed, or when forced
    // (initial sync, config change, preview end, error expiry) — avoiding
    // redundant applies keeps animations from restarting on every event.
    function refresh(force) {
      engine.state = desiredState();
      if (force || engine.state !== engine.applied) applyCurrent();
      publish();
    }

    function recomputeFromSessions() {
      const snapshot = engine.ctx.uiSession.sessionStatus.getSnapshot();
      let busy = false;
      let waiting = false;
      for (const [id, status] of snapshot) {
        const running = status.running === true;
        // A new run clears that session's error (OpenCode maps
        // session.execution.started to busy + clearError).
        if (running && engine.runningSeen.get(id) !== true) {
          engine.errorSessions.delete(id);
        }
        engine.runningSeen.set(id, running);
        if (status.pendingInteraction !== undefined) waiting = true;
        else if (running) busy = true;
      }
      engine.flags.busy = busy;
      engine.flags.waiting = waiting;
      refresh(false);
    }

    async function connect() {
      if (engine.connection !== 'disconnected') return;
      await refreshDevices();
      const target = pickDevice();
      if (!target) {
        publish();
        return;
      }
      engine.connection = 'connecting';
      engine.connectionError = '';
      publish();
      try {
        if (!target.opened) await target.open();
        engine.device = target;
        engine.channel = CHANNEL_RGBLIGHT;
        engine.inputHandler = onInputReport;
        target.addEventListener('inputreport', engine.inputHandler);
        engine.connection = 'connected';
        publish();
        // Initial sync: apply the current state right away.
        refresh(true);
      } catch (error) {
        engine.connectionError = String(error?.message ?? error);
        engine.connection = 'disconnected';
        engine.device = undefined;
        try { if (target.opened) await target.close(); } catch { /* already gone */ }
        publish();
      }
    }

    async function disconnect(silent) {
      const device = engine.device;
      if (engine.previewTimer !== undefined) {
        clearTimeout(engine.previewTimer);
        engine.previewTimer = undefined;
        engine.previewing = false;
      }
      engine.device = undefined;
      engine.applied = undefined;
      engine.connection = 'disconnected';
      if (!silent) engine.connectionError = '';
      publish();
      if (device) {
        if (engine.inputHandler) {
          device.removeEventListener('inputreport', engine.inputHandler);
          engine.inputHandler = undefined;
        }
        try { if (device.opened) await device.close(); } catch { /* already gone */ }
      }
    }

    async function pair() {
      if (!engine.webhid) return;
      // requestDevice needs a user gesture; the caller is a click handler.
      const granted = await navigator.hid.requestDevice({
        filters: [{ usagePage: VIA_USAGE_PAGE, usage: VIA_USAGE }],
      });
      const device = (granted ?? []).find(isViaDevice);
      if (!device) return;
      await refreshDevices();
      // Pairing is an explicit choice, so pin the device (same effect as
      // picking it in the OpenCode TUI's Keyboard menu).
      engine.config.device = deviceKey(device);
      saveConfig();
      await disconnect(true);
      await connect();
    }

    function preview(stateName) {
      if (engine.connection !== 'connected') return;
      if (engine.previewTimer !== undefined) clearTimeout(engine.previewTimer);
      engine.previewing = true;
      publish();
      enqueue(async () => {
        if (engine.connection !== 'connected' || !engine.device) return;
        try {
          await applyStateConfig(engine.config.states[stateName]);
        } catch (error) {
          engine.connectionError = String(error?.message ?? error);
        }
      });
      engine.previewTimer = setTimeout(() => {
        engine.previewTimer = undefined;
        engine.previewing = false;
        // Preview ended: restore the real state (the OpenCode plugin does
        // this by touching its refresh file).
        refresh(true);
      }, PREVIEW_MS);
    }

    async function previewAll() {
      if (engine.connection !== 'connected' || engine.previewing) return;
      if (engine.previewTimer !== undefined) {
        clearTimeout(engine.previewTimer);
        engine.previewTimer = undefined;
      }
      engine.previewing = true;
      publish();
      for (const name of STATE_NAMES) {
        await enqueue(async () => {
          if (engine.connection !== 'connected' || !engine.device) return;
          try {
            await applyStateConfig(engine.config.states[name]);
          } catch { /* keep cycling, like the OpenCode TUI */ }
        });
        if (engine.connection !== 'connected') break;
        await sleep(PREVIEW_MS);
      }
      engine.previewing = false;
      refresh(true);
    }

    const api = {
      pair,
      connect,
      disconnect: () => disconnect(false),
      refreshDevices: async () => {
        await refreshDevices();
        publish();
      },
      selectDevice: async (id) => {
        if (id) engine.config.device = id;
        else delete engine.config.device;
        saveConfig();
        await disconnect(true);
        await connect();
      },
      updateState: (name, patch) => {
        const state = engine.config.states[name];
        if (!state) return;
        for (const key of CONFIG_KEYS) {
          const value = patch[key];
          if (Number.isInteger(value) && value >= 0 && value <= 255) state[key] = value;
        }
        saveConfig();
        // Config change re-applies the current state (the OpenCode plugin
        // watches its config file and forces a refresh).
        refresh(true);
      },
      preview,
      previewAll,
      resetDefaults: () => {
        const device = engine.config.device;
        engine.config = clone(DEFAULT_CONFIG);
        if (device) engine.config.device = device;
        saveConfig();
        refresh(true);
      },
    };

    // --- React components ----------------------------------------------------

    function StateDot({ state, offline }) {
      return h('span', {
        className: offline ? 'qmkai-dot qmkai-dot-offline' : 'qmkai-dot',
        style: { background: STATE_COLORS[state] },
        'aria-hidden': true,
      });
    }

    function FooterIndicator({ wide, t, useStatus, api }) {
      const status = useStatus((snapshot) => snapshot);
      const connected = status.connection === 'connected';
      const stateLabel = t(`state.${status.state}`);
      const connectionLabel = status.webhid
        ? t(`connection.${status.connection}`)
        : t('connection.unsupported');
      const onClick = () => {
        if (connected) api.disconnect();
        else if (status.deviceCount > 0) api.connect();
        else api.pair();
      };
      const title = connected
        ? t('footer.tooltip', { state: stateLabel, connection: connectionLabel })
          + ' · ' + t('footer.disconnect')
        : t('footer.tooltip', { state: stateLabel, connection: connectionLabel })
          + ' · ' + t('footer.connect');
      return h('button', {
        type: 'button',
        className: wide ? 'qmkai-foot qmkai-foot-wide' : 'qmkai-foot',
        onClick,
        title,
        'aria-label': title,
      },
        h(StateDot, { state: status.state, offline: !connected }),
        wide ? h('span', { className: 'qmkai-foot-label' },
          connected ? stateLabel : t('nav.label')) : null);
    }

    function SectionIcon({ size }) {
      const pixels = size || 16;
      return h('svg', {
        width: pixels,
        height: pixels,
        viewBox: '0 0 24 24',
        fill: 'none',
        'aria-hidden': true,
      },
        h('path', {
          d: 'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 14.5v-8Z',
          stroke: 'currentColor',
          strokeWidth: 1.6,
        }),
        h('path', {
          d: 'M7 8h.01M10 8h.01M13 8h.01M16 8h.01M7 11h.01M10 11h.01M13 11h.01M16 11h.01M8.5 14h7',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
        }),
        h('circle', { cx: 20.4, cy: 19.4, r: 2.6, fill: 'currentColor' }));
    }

    function Select({ label, value, onChange, children, disabled }) {
      return h('label', { className: 'qmkai-field' },
        h('span', { className: 'qmkai-field-label' }, label),
        h('select', {
          className: 'qmkai-select',
          value,
          disabled,
          onChange: (event) => onChange(event.target.value),
        }, children));
    }

    function StateCard({ t, status, api, name }) {
      const config = status.config.states[name];
      const connected = status.connection === 'connected';
      const matchedColor = COLORS.find(
        (color) => !color.custom && color.hue === config.hue && color.sat === config.sat,
      );
      // Local edit mode: "Custom…" stays selected (and the hue input stays
      // visible) even while the current hue still matches a named color.
      const [customMode, setCustomMode] = useState(false);
      const colorValue = customMode || !matchedColor ? 'color.custom' : matchedColor.key;
      const [hueDraft, setHueDraft] = useState(String(config.hue));
      useEffect(() => { setHueDraft(String(config.hue)); }, [config.hue]);

      const update = (patch) => api.updateState(name, patch);

      const onCustomHue = (raw) => {
        setHueDraft(raw);
        const parsed = Number.parseInt(raw, 10);
        if (raw.trim() !== '' && Number.isInteger(parsed) && parsed >= 0 && parsed <= 255) {
          update({ hue: parsed, sat: 255 });
        }
      };

      return h('div', { className: 'qmkai-card' },
        h('div', { className: 'qmkai-state-head' },
          h('span', { className: 'qmkai-state-name' },
            h('span', {
              className: 'qmkai-dot',
              style: { background: hsvToCss(config.hue, config.sat) },
              'aria-hidden': true,
            }),
            t(`state.${name}`)),
          h('button', {
            type: 'button',
            className: 'qmkai-btn',
            disabled: !connected || status.previewing,
            onClick: () => api.preview(name),
          }, status.previewing ? t('action.previewing') : t('action.preview'))),
        h('p', { className: 'qmkai-card-sub' }, t(`stateHint.${name}`)),
        h('div', { className: 'qmkai-grid' },
          h(Select, {
            label: t('config.effect'),
            value: String(config.effect),
            disabled: status.previewing,
            onChange: (value) => update({ effect: Number(value) }),
          }, EFFECTS.map((effect) =>
            h('option', { key: effect.value, value: String(effect.value) },
              t(effect.key)))),
          h(Select, {
            label: t('config.color'),
            value: colorValue,
            disabled: status.previewing,
            onChange: (value) => {
              const color = COLORS.find((candidate) => candidate.key === value);
              if (!color) return;
              if (color.custom) {
                // Keep the current hue, just open the hue field for editing.
                setCustomMode(true);
                update({ sat: 255 });
              } else {
                setCustomMode(false);
                update({ hue: color.hue, sat: color.sat });
              }
            },
          }, COLORS.map((color) =>
            h('option', { key: color.key, value: color.key },
              color.custom ? t('color.custom') : t(color.key)))),
          colorValue === 'color.custom'
            ? h('label', { className: 'qmkai-field' },
                h('span', { className: 'qmkai-field-label' },
                  `${t('config.customHue')} (0–255)`),
                h('input', {
                  className: 'qmkai-input',
                  type: 'number',
                  min: 0,
                  max: 255,
                  value: hueDraft,
                  disabled: status.previewing,
                  'aria-label': t('config.customHue'),
                  onChange: (event) => onCustomHue(event.target.value),
                  onBlur: () => onCustomHue(hueDraft),
                }))
            : null,
          h(Select, {
            label: t('config.brightness'),
            value: String(config.brightness),
            disabled: status.previewing,
            onChange: (value) => update({ brightness: Number(value) }),
          }, LEVELS.map((level) =>
            h('option', { key: level, value: String(level) }, String(level)))),
          h(Select, {
            label: t('config.speed'),
            value: String(config.speed),
            disabled: status.previewing,
            onChange: (value) => update({ speed: Number(value) }),
          }, LEVELS.map((level) =>
            h('option', { key: level, value: String(level) }, String(level))))));
    }

    function SettingsSection({ t, useStatus, api }) {
      const status = useStatus((snapshot) => snapshot);
      const connected = status.connection === 'connected';
      const connectionLabel = status.webhid
        ? t(`connection.${status.connection}`)
        : t('connection.unsupported');
      const stateLabel = t(`state.${status.state}`);
      const selectedDevice = status.config.device ?? '';

      useEffect(() => { void api.refreshDevices(); }, []);

      return h('div', { className: 'qmkai-section' },
        h('div', { className: 'qmkai-card' },
          h('div', { className: 'qmkai-row qmkai-row-space' },
            h('span', { className: 'qmkai-state-name' },
              h(StateDot, { state: status.state, offline: !connected }),
              h('span', null, `${t('status.state')}: ${stateLabel}`)),
            h('span', {
              className: 'qmkai-status-value qmkai-status-value-secondary',
            }, connectionLabel)),
          status.deviceName
            ? h('p', { className: 'qmkai-card-sub' },
                `${status.deviceName} (${status.deviceId})`)
            : null,
          status.connectionError
            ? h('p', { className: 'qmkai-error' },
                t('keyboard.failed', { message: status.connectionError }))
            : null,
          h('div', { className: 'qmkai-row' },
            h('button', {
              type: 'button',
              className: 'qmkai-btn qmkai-btn-primary',
              disabled: !status.webhid || status.connection === 'connecting',
              onClick: () => (connected ? api.disconnect() : api.pair()),
            }, connected ? t('keyboard.disconnect') : t('keyboard.pair')),
            !connected && status.deviceCount > 0
              ? h('button', {
                  type: 'button',
                  className: 'qmkai-btn',
                  disabled: !status.webhid,
                  onClick: () => api.connect(),
                }, t('keyboard.connect'))
              : null),
          !status.webhid
            ? h('p', { className: 'qmkai-note' }, t('keyboard.unsupported'))
            : null),

        h('div', { className: 'qmkai-card' },
          h('span', { className: 'qmkai-card-title' }, t('keyboard.title')),
          status.deviceCount === 0 && status.webhid
            ? h('p', { className: 'qmkai-note' }, t('keyboard.none'))
            : null,
          h(Select, {
            label: t('keyboard.device'),
            value: selectedDevice,
            disabled: !status.webhid,
            onChange: (value) => { void api.selectDevice(value); },
          },
            h('option', { value: '' }, t('keyboard.autoDetect')),
            status.devices.map((device) =>
              h('option', { key: device.id, value: device.id }, device.label))),
          h('div', { className: 'qmkai-row' },
            h('button', {
              type: 'button',
              className: 'qmkai-btn',
              disabled: !status.webhid,
              onClick: () => { void api.pair(); },
            }, t('keyboard.pair')),
            h('button', {
              type: 'button',
              className: 'qmkai-btn',
              disabled: !status.webhid,
              onClick: () => { void api.refreshDevices(); },
            }, t('keyboard.refresh')))),

        ...STATE_NAMES.map((name) =>
          h(StateCard, { key: name, t, status, api, name })),

        h('div', { className: 'qmkai-row' },
          h('button', {
            type: 'button',
            className: 'qmkai-btn',
            disabled: !connected || status.previewing,
            onClick: () => { void api.previewAll(); },
          }, t('action.previewAll')),
          h('button', {
            type: 'button',
            className: 'qmkai-btn',
            disabled: status.previewing,
            onClick: () => api.resetDefaults(),
          }, t('action.reset'))));
    }

    // --- Plugin ---------------------------------------------------------------

    return {
      inject: ['slots', 'uiSession', 'remote', 'locale'],
      apply(ctx) {
        engine.ctx = ctx;
        const t = ctx.locale.bind(NS);

        ctx.effect(() => ctx.locale.register(NS, DICTS), `${NS}: dictionaries`);

        ctx.effect(() => {
          // Agent state sources the web frontend already carries:
          //  - uiSession.sessionStatus: per-session running + pending
          //    approval/question interactions (the `waiting` state).
          //  - forwarded api-session/error: every agent failure (the `error`
          //    state, 30s TTL like the OpenCode plugin).
          const disposeStatus = ctx.uiSession.sessionStatus.subscribe(() => {
            recomputeFromSessions();
          });
          const disposeErrors = ctx.remote.$on('api-session/error', (sessionId) => {
            engine.errorSessions.set(sessionId, Date.now());
            refresh(false);
          });
          // Drop expired errors (desiredState() purges on read) and re-apply
          // when the error state decays — the OpenCode plugin purges every 5s
          // the same way.
          const purge = setInterval(() => {
            refresh(false);
          }, ERROR_PURGE_INTERVAL_MS);

          const onHidConnect = () => {
            void (async () => {
              await refreshDevices();
              if (engine.connection === 'disconnected' && pickDevice()) await connect();
              else publish();
            })();
          };
          const onHidDisconnect = ({ device }) => {
            void (async () => {
              await refreshDevices();
              if (engine.device === device) await disconnect(true);
              else publish();
            })();
          };
          if (engine.webhid) {
            navigator.hid.addEventListener('connect', onHidConnect);
            navigator.hid.addEventListener('disconnect', onHidDisconnect);
          }

          recomputeFromSessions();
          // Authorized devices reconnect without a gesture (WebHID grants
          // persist per origin), so try the configured keyboard right away.
          void connect();

          return () => {
            disposeStatus();
            disposeErrors();
            clearInterval(purge);
            if (engine.previewTimer !== undefined) clearTimeout(engine.previewTimer);
            if (engine.webhid) {
              navigator.hid.removeEventListener('connect', onHidConnect);
              navigator.hid.removeEventListener('disconnect', onHidDisconnect);
            }
            void disconnect(true);
          };
        }, `${NS}: engine`);

        // Persistent status light beside Settings at the sidebar foot.
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'qmk-agent-indicator',
          order: 50,
          label: () => t('nav.label'),
          locale: NS,
          inject: () => ({ hooks: { status: statusSource }, api }),
        }, FooterIndicator));

        // Configuration page inside Settings (the web counterpart of the
        // OpenCode TUI's `/indicator` menu).
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'qmk-agent-indicator',
          order: 90,
          label: () => t('section.title'),
          locale: NS,
          inject: () => ({ hooks: { status: statusSource }, api }),
        }, SettingsSection));

        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'qmk-agent-indicator',
          locale: NS,
        }, SectionIcon));
      },
    };
  },
});
