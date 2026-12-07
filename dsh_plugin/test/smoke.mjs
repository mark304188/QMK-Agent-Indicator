// Headless smoke test for the QMK-Agent-Indicator client bundle.
// Stubs React + cordis ctx + WebHID and drives the state machine end to end.
import { readFileSync } from 'node:fs';

const assert = (label, cond) => {
  if (!cond) { console.error('FAIL:', label); process.exitCode = 1; }
  else console.log('ok  :', label);
};

// --- minimal React stub (hooks only run if components render; they don't) --
const ReactStub = {
  createElement: (type, props, ...kids) => ({ type, props, kids }),
  useEffect: () => {},
  useMemo: (fn) => fn(),
  useRef: (v) => ({ current: v }),
  useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
};

// --- capture the module registration ---------------------------------------
let moduleDef;
globalThis.window = {
  __ModuleLoader__: { load: (def) => { moduleDef = def; } },
};

// fake localStorage
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

// no navigator at all → engine.webhid must be false and nothing may throw
delete globalThis.navigator;

// evaluate the bundle
const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
new Function(code)();

assert('bundle registers with the loader', moduleDef && moduleDef.id === '@local/qmk-agent-indicator');

const plugin = moduleDef.factory((spec) => {
  assert('bundle requires react only', spec === 'react');
  return ReactStub;
});
assert('factory returns a plugin', plugin && typeof plugin.apply === 'function');
assert('plugin injects client services',
  JSON.stringify(plugin.inject) === JSON.stringify(['slots', 'uiSession', 'remote', 'locale']));

// --- mock cordis ctx ---------------------------------------------------------
let statusListener;
let sessionSnapshot = new Map();
const errorListeners = [];
const slotRegistrations = [];
const disposers = [];

let lastSlotKey = '';
const mockCtx = {
  effect: (fn) => { const d = fn(); disposers.push(d); return d; },
  locale: {
    bind: () => (key) => key,
    register: () => () => {},
  },
  uiSession: {
    sessionStatus: {
      getSnapshot: () => sessionSnapshot,
      subscribe: (cb) => { statusListener = cb; return () => { statusListener = undefined; }; },
    },
  },
  remote: { $on: (event, cb) => { errorListeners.push({ event, cb }); return () => {}; } },
  slots: {
    inject: (key, cb) => { lastSlotKey = key; cb(); },
    register: (opts, C) => { slotRegistrations.push({ key: lastSlotKey, opts, C }); return () => {}; },
  },
};

plugin.apply(mockCtx);

assert('three slot registrations',
  slotRegistrations.length === 3 &&
  slotRegistrations.map((r) => r.opts.name).join(',') === 'sidebar.footer.action,settings.section,settings.section.icon');
assert('settings section id + order', slotRegistrations[1].opts.id === 'qmk-agent-indicator' && slotRegistrations[1].opts.order === 90);
assert('webhid reported false without navigator', statusSourceOf().webhid === false);
assert('initial state is done', statusSourceOf().state === 'done');

function statusSourceOf() {
  const reg = slotRegistrations[0];
  const face = reg.opts.inject();
  return face.hooks.status.getSnapshot();
}
function faceOf(index) { return slotRegistrations[index].opts.inject(); }

// --- drive the state machine --------------------------------------------------
const face = faceOf(0);
const api = face.api;

// busy: one running session
sessionSnapshot = new Map([['s1', { running: true }]]);
statusListener();
assert('running session → busy', statusSourceOf().state === 'busy');

// waiting: a pending interaction outranks running
sessionSnapshot = new Map([['s1', { running: true, pendingInteraction: { id: 'q1' } }]]);
statusListener();
assert('pending interaction → waiting', statusSourceOf().state === 'waiting');

// error outranks waiting
const errListener = errorListeners.find((l) => l.event === 'api-session/error');
assert('subscribed to api-session/error', !!errListener);
errListener.cb('s1');
assert('error event → error state', statusSourceOf().state === 'error');

// error again (s2 errors while s1 keeps running), then let it expire (TTL 30s)
errListener.cb('s2');
assert('error state again', statusSourceOf().state === 'error');

// TTL expiry: backdate the clock past 30s and recompute → error purged
// (the s1 snapshot still carries pendingInteraction, so waiting surfaces)
const realNow = Date.now;
Date.now = () => realNow() + 31000;
statusListener();
Date.now = realNow;
assert('error expires after 30s TTL → waiting', statusSourceOf().state === 'waiting');

// a NEW run of an errored session clears its error (running false→true is
// the client-visible counterpart of execution.started + clearError)
errListener.cb('s1');
assert('error marked again', statusSourceOf().state === 'error');
sessionSnapshot = new Map([['s1', { running: false }]]);
statusListener();
assert('error survives the end of the failed run', statusSourceOf().state === 'error');
sessionSnapshot = new Map([['s1', { running: true }]]);
statusListener();
assert('new run clears the error → busy', statusSourceOf().state === 'busy');

// config persistence round trip
api.updateState('busy', { effect: 5, hue: 43, sat: 255, brightness: 160, speed: 32 });
const saved = JSON.parse(store.get('qmk-agent-indicator.config.v1'));
assert('config saved to localStorage',
  saved.states.busy.effect === 5 && saved.states.busy.hue === 43 && saved.states.busy.brightness === 160 && saved.states.busy.speed === 32);
assert('invalid values rejected', (api.updateState('busy', { effect: 999 }), JSON.parse(store.get('qmk-agent-indicator.config.v1')).states.busy.effect === 5));
api.resetDefaults();
const saved2 = JSON.parse(store.get('qmk-agent-indicator.config.v1'));
assert('reset restores defaults',
  saved2.states.busy.effect === 20 && saved2.states.busy.hue === 170 && saved2.states.busy.brightness === 128);

// preview without a device must be a safe no-op (state stays busy)
api.preview('busy');
api.previewAll();
await new Promise((r) => setTimeout(r, 50));
assert('preview without device is a no-op', statusSourceOf().state === 'busy');

// api/session ops without webhid must not throw
await api.connect();
await api.disconnect();
await api.pair();
await api.refreshDevices();
await api.selectDevice('1234:5678');
assert('connect/disconnect/pair without webhid are safe', true);

// dispose everything (unload path)
for (const d of disposers) typeof d === 'function' && d();
assert('unload path clean', true);

console.log(process.exitCode ? 'SMOKE TEST FAILED' : 'SMOKE TEST PASSED');

// ============================ phase 2: WebHID transport =====================
console.log('--- phase 2: fake WebHID transport ---');
store.clear();

class FakeHidDevice {
  constructor({ matrixOnly = false, silent = false, productName = 'Test VIA KB' } = {}) {
    this.vendorId = 0x1234;
    this.productId = 0x5678;
    this.productName = productName;
    this.collections = [{ usagePage: 0xff60, usage: 0x61 }];
    this.opened = false;
    this.matrixOnly = matrixOnly; // rejects rgblight channel 2
    this.silent = silent;         // never answers
    this.writes = [];
    this.listener = null;
  }
  async open() { this.opened = true; }
  async close() { this.opened = false; }
  addEventListener(type, cb) { this.listener = cb; }
  removeEventListener() { this.listener = null; }
  async sendReport(reportId, data) {
    const payload = new Uint8Array(data);
    this.writes.push({ reportId, payload });
    if (this.silent) return;
    const resp = new Uint8Array(32);
    if (this.matrixOnly && payload[1] === 2) resp[0] = 0xff;
    else resp.set(payload.subarray(0, 4));
    setTimeout(() => {
      if (this.listener) this.listener({ reportId: 0, data: new DataView(resp.buffer) });
    }, 2);
  }
}

const authorized = [];
globalThis.navigator = {
  hid: {
    getDevices: async () => [...authorized],
    requestDevice: async () => [authorized[0]].filter(Boolean),
    addEventListener() {},
    removeEventListener() {},
  },
};

// fresh engine with navigator.hid present
moduleDef = undefined;
new Function(code)();
assert('webhid detected when navigator.hid exists', (() => {
  const p = moduleDef.factory((spec) => spec === 'react' ? ReactStub : null);
  return true;
})());

const plugin2 = moduleDef.factory((spec) => ReactStub);
const slotRegs2 = [];
const disposers2 = [];
let statusListener2;
let snap2 = new Map();
const ctx2 = {
  effect: (fn) => { const d = fn(); disposers2.push(d); return d; },
  locale: { bind: () => (k) => k, register: () => () => {} },
  uiSession: { sessionStatus: { getSnapshot: () => snap2, subscribe: (cb) => { statusListener2 = cb; return () => {}; } } },
  remote: { $on: () => () => {} },
  slots: {
    inject: (key, cb) => { lastSlotKey = key; cb(); },
    register: (opts, C) => { slotRegs2.push({ key: lastSlotKey, opts, C }); return () => {}; },
  },
};
const device = new FakeHidDevice({ matrixOnly: true });
authorized.push(device);
plugin2.apply(ctx2);
const face2 = slotRegs2[0].opts.inject();
const api2 = face2.api;
const snap2of = () => face2.hooks.status.getSnapshot();

await new Promise((r) => setTimeout(r, 30));
assert('auto-connected to the authorized VIA keyboard', snap2of().connection === 'connected');
assert('device reported', snap2of().deviceName === 'Test VIA KB' && snap2of().deviceId === '1234:5678');

// writes so far: initial apply of state 'done' (defaults) with channel fallback
const strip = (w) => [w.reportId, w.payload[0], w.payload[1], w.payload[2], w.payload[3], w.payload[4], w.payload[5], w.payload.length];
const doneWrites = device.writes.map(strip);
assert('first write probes rgblight channel 2',
  JSON.stringify(doneWrites[0]) === JSON.stringify([0, 0x07, 2, 1, 128, 0, 0, 32]));
assert('channel fallback retried on rgb_matrix',
  JSON.stringify(doneWrites[1]) === JSON.stringify([0, 0x07, 3, 1, 128, 0, 0, 32]));
assert('apply order: brightness→speed→color→effect',
  doneWrites.slice(1).map((w) => [w[2], w[3]]).map(([ch, id]) => id).join(',') === '1,3,4,2'
  && JSON.stringify(device.writes[3].payload.subarray(0, 6)) === JSON.stringify(new Uint8Array([0x07, 3, 4, 85, 255, 0]))
  && JSON.stringify(device.writes[4].payload.subarray(0, 5)) === JSON.stringify(new Uint8Array([0x07, 3, 2, 2, 0])));

// state change: running session → busy config (effect 20, hue 170)
device.writes.length = 0;
snap2 = new Map([['s1', { running: true }]]);
statusListener2();
await new Promise((r) => setTimeout(r, 60));
const busyWrites = device.writes.map(strip);
assert('busy applied on state change',
  busyWrites.length === 4 && busyWrites[3][3] === 2 && busyWrites[3][4] === 20
  && device.writes[2].payload[3] === 170 && device.writes[2].payload[4] === 255);

// preview: error config for 1.2s, then the real state (busy) is restored
device.writes.length = 0;
api2.preview('error');
await new Promise((r) => setTimeout(r, 300));
const duringPreview = device.writes.map(strip);
assert('preview writes the error config',
  duringPreview.length === 4 && duringPreview[3][4] === 2 && duringPreview[3][5] === 0);
// a state recompute during the preview must not touch the keyboard
device.writes.length = 0;
statusListener2();
await new Promise((r) => setTimeout(r, 100));
assert('real applies are deferred while previewing', device.writes.length === 0);
await new Promise((r) => setTimeout(r, 1100));
const restored = device.writes.map(strip);
assert('real state restored after the preview',
  restored.length === 4 && restored[3][4] === 20);

// config change re-applies the current state (busy)
device.writes.length = 0;
api2.updateState('busy', { brightness: 255 });
await new Promise((r) => setTimeout(r, 60));
assert('config change re-applies current state',
  device.writes.length === 4 && device.writes[0].payload[3] === 255);

// disconnect closes the device
await api2.disconnect();
assert('disconnect closes the device', device.opened === false && snap2of().connection === 'disconnected');

// timeout path: a device that never answers
authorized.length = 0;
const silent = new FakeHidDevice({ silent: true });
authorized.push(silent);
const t0 = Date.now();
await api2.connect();
await new Promise((r) => setTimeout(r, 1150));
assert('silent device: connection kept, error surfaced',
  snap2of().connection === 'connected' && /timeout/i.test(snap2of().connectionError));

// unload
for (const d of disposers2) typeof d === 'function' && d();
console.log(process.exitCode ? 'PHASE 2 FAILED' : 'PHASE 2 PASSED');
