# AGENTS.md

本文件说明 **QMK-Agent-Indicator** 的架构、TUI 菜单逻辑和部署方式，
面向要修改、移植或复用到其他 coding agent 的开发者/agent。

---

## 1. 项目结构

```text
ts/                   纯 TypeScript 控制层（主实现，node-hid）
  src/via.ts          VIA raw HID 传输
  src/config.ts       状态配置读写 + 刷新信号
  src/cli.ts          命令行上位机
python/               Python 控制脚本（备用）
  qmk_agent_indicator.py
  requirements.txt
opencode_plugin/      OpenCode 插件源码（已弃用为独立包；由 agent_plugin vendoring）
  src/index.ts        服务端：事件 → 键盘状态
  src/tui.ts          TUI：/indicator 菜单、选择键盘
  src/via.ts          由 install.sh 从 ts/src 生成（gitignore）
  src/config.ts       由 install.sh 从 ts/src 生成（gitignore）
dsh_plugin/           DSH 独立网页插件（纯前端，WebHID，无构建）
  client.js           浏览器 bundle：状态机 + VIA over WebHID + UI
  index.js            host 侧空壳（仅插件清单需要）
  test/smoke.mjs      无头冒烟测试（stub WebHID，36 项断言）
agent_plugin/         通用 npm 包 qmk-agent-indicator（多 agent）
  src/core/           共享状态机 + VIA/config（由 sync-vendor 生成）
  src/adapters/       事件 → 状态的纯映射（Claude/Codex/Pi/omp/DSH Host）
  src/install/        各 agent 的安装器（settings/hooks/extension/DSH Host）
  src/vendor/         同步来的 OpenCode 插件（gitignore）
  dist/               编译产物，npm 包实际运行的文件（gitignore）
  scripts/sync-vendor.mjs  从 ts/、opencode_plugin/ 复制实现
install.sh            同步共享 TS 文件 + 安装依赖（agent 参数）
.opencode/            运行时配置/刷新信号（gitignore，不随仓库分发）
99-qmk-agent-indicator.rules, install_udev.sh   Linux hidraw 权限
```

数据流：

```text
OpenCode events ──▶ opencode_plugin/src/index.ts
                        │ 读 .opencode/qmk-agent-indicator.json
                        ▼
                opencode_plugin/src/via.ts (node-hid)
                        ▼
                    /dev/hidraw* / HID
```

`opencode_plugin/` 已弃用为独立包，但仍保留为源码；通用 npm 包通过
`sync-vendor.mjs` 复制它并使用同一份实现。

Python 版是独立备用路径，读取同一份配置、同样的状态名。

DSH 有两套实现。**独立网页版**（`dsh_plugin/`）是纯前端：状态直接取自
DSH 网页已有的会话状态，键盘由浏览器 WebHID 按 VIA raw HID 直连，不经
host、无共享文件拷贝（`ts/src/via.ts` 依赖 node-hid，浏览器里用不了，
VIA 传输按 WebHID 重写在 `client.js` 中）：

```text
DSH web 状态 ──▶ dsh_plugin/client.js ──▶ WebHID (VIA) ──▶ 键盘
```

**集成包 DSH Host 版**（`qmk-agent-indicator install dsh`）生成
`~/.qmk-agent-indicator/dsh-plugin/`：Host 插件监听
`api-session/status`、`api-session/error`、`session/event`，再调用
`qmk-agent-indicator hook dsh`，复用共享状态机和 node-hid：

```text
DSH Host events ──▶ ~/.qmk-agent-indicator/dsh-plugin/index.js
                        │ spawn hook dsh
                        ▼
                  agent_plugin/src/cli.ts (shared state + node-hid)
```

两套互不依赖：集成包不携带 WebHID bundle，网页版也不使用 node-hid 或
共享状态文件。网页版配置存浏览器 localStorage
（`qmk-agent-indicator.config.v1`），字段与
`.opencode/qmk-agent-indicator.json` 一致。详细文档见
`dsh_plugin/docs/DETAIL.md`。

通用包（`agent_plugin/`）把 hook 型 agent 和 DSH Host 接到同一套状态机：

```text
Claude/Codex/Pi/omp hooks + DSH Host events ──▶ agent_plugin/src/cli.ts
                                                  │ ~/.qmk-agent-indicator/state.json
                                                  ▼
                                           agent_plugin/src/core/via.ts (node-hid)
```

WebHID 只在安全上下文可用（仅 DSH 独立网页版）：页面必须是 `https://` 或
`http://localhost` / `http://127.0.0.1`；局域网 IP 的普通 `http://`
不会暴露 `navigator.hid`。集成包 DSH Host 版用 node-hid，不受此限制。

---

## 2. TUI 菜单逻辑（`opencode_plugin/src/tui.ts`）

### 命令

- 命令 id：`qmk-agent-indicator.configure`
- 命令面板标题：`QMK-Agent-Indicator: configure`
- 斜杠命令：**`/indicator`**

### 主菜单

| 选项 | value | 行为 |
|---|---|---|
| Working | `busy` | 配置运行中状态 |
| Asking | `waiting` | 配置等待提问/授权状态 |
| Done | `done` | 配置完成状态 |
| Error | `error` | 配置模型/MCP 错误状态 |
| Keyboard: `<device\|auto-detect>` | `keyboard` | 列出兼容键盘并选择 |
| Preview all | `preview` | 依次预览四种状态 |
| Reset defaults | `reset` | 恢复默认（保留 `device`） |

### 配置单个状态

依次弹 select：

1. **Effect**：Knight 1(20) / Knight 2(21) / Breathing(2) / Solid(1) / Rainbow(5) /
   Snake(14) / Christmas(22) / Gradient(23) / Test(34) / Alternating(35) /
   Twinkle(36) / Off(0)
2. **Color**：Blue(170) / Orange(21) / Green(85) / Red(0) / Yellow(43) / Cyan(128) /
   Purple(213) / Magenta(234) / White(sat 0) / Custom hue…（prompt 0-255）
3. **Brightness**：0 / 32 / 64 / 96 / 128 / 160 / 192 / 224 / 255
4. **Speed**：0 / 32 / 64 / 96 / 128 / 160 / 192 / 224 / 255

保存后：`preview(state)` → 1.2s → `requestRefresh(directory)`。

### 选择键盘

`listViaDevices()` 直接调用 node-hid 枚举，不经过 Python。选项为
`Auto-detect` + 每个 `product (VID:PID)`；选中后写 `config.device`。

### 预览与恢复

Preview 只临时改灯。恢复真实状态靠：

1. TUI 写 `.opencode/qmk-agent-indicator.refresh`
2. 服务端 `fs.watch(.opencode/)` 看到 `qmk-agent-indicator.json` 或
   `qmk-agent-indicator.refresh` 变化 → `refresh(directory, true)`

所以预览结束必须触发 refresh，不能让键盘停在预览状态。

---

## 3. 服务端事件映射（`opencode_plugin/src/index.ts`）

状态优先级：**`error` > `waiting` > `busy` > `done`**

| 事件 | 结果 |
|---|---|
| `session.execution.started` | `busy`，并清除该 session 的 error |
| `session.execution.succeeded` / `interrupted` / `deleted` | 移除 session（含 pending、error） |
| `session.execution.failed` | `error`（保留，走 30s TTL） |
| `session.retry.scheduled` / `session.step.failed` / `session.compaction.failed` | `error` |
| `session.step.started` / `session.text.started` / `session.step.ended` | 清除该 session 的 error |
| `mcp.status.changed` | 查 `/api/mcp`，有 `failed`/`needs_auth` → `error` |
| `permission.asked` / `form.created` | `waiting` |
| `permission.replied` / `form.replied` / `form.cancelled` | 移除对应 pending |

机制：

- 子会话（subagent）也计数
- `ERROR_TTL_MS = 30000`，每 5s 清理过期 error
- 仅在状态变化 / 配置刷新 / 错误超时时重新 apply，避免动画反复重置
- 初始同步：活动会话、表单、授权、MCP 状态（`opencode api` 辅助）

日志：`/tmp/qmk-agent-indicator.log`（`QMK_AGENT_INDICATOR_DEBUG_LOG` 可改）

---

## 4. 配置与刷新协议

`.opencode/qmk-agent-indicator.json`：

```json
{
  "version": 1,
  "device": "1209:5525",
  "states": {
    "busy":    { "effect": 20, "hue": 170, "sat": 255, "brightness": 128, "speed": 64 },
    "waiting": { "effect": 2,  "hue": 21,  "sat": 255, "brightness": 128, "speed": 64 },
    "done":    { "effect": 2,  "hue": 85,  "sat": 255, "brightness": 128, "speed": 64 },
    "error":   { "effect": 2,  "hue": 0,   "sat": 255, "brightness": 128, "speed": 64 }
  }
}
```

- `device`：可选，`VID:PID`；不填 = 自动选择第一个 VIA 键盘
- `states`：`effect/hue/sat/brightness/speed`，范围 0-255
- `.opencode/qmk-agent-indicator.refresh`：内容随意，变更即触发刷新

TS 与 Python 共用该格式；移植到其他 agent 时保持格式不变即可。

---

## 5. TS 控制层（`ts/src`，插件内同源副本）

`ts/` 是唯一来源；`opencode_plugin/src/via.ts` 和 `config.ts` 由
`install.sh` 复制生成，`agent_plugin/src/core/` 下的同名文件由
`agent_plugin/scripts/sync-vendor.mjs` 复制生成（都已 gitignore）。
修改控制层时只改 `ts/src/`，然后重新运行 `./install.sh --sync-only`
（OpenCode）或 `cd agent_plugin && npm run sync`（通用包）。

```ts
import { ViaKeyboard, listViaDevices } from "./via.ts"

const kb = await ViaKeyboard.open("1209:5525") // 省略 = 自动
await kb.apply({ effect: 20, hue: 170, sat: 255, brightness: 128, speed: 64 })
await kb.close()
```

- `via.ts`：`HIDAsync`，写 `[report 0] + 32B`，读 32B；channel `2 → 3` 回退
- `config.ts`：默认配置、读写、refresh、`loadState`
- `cli.ts`（仅 `ts/`）：`list/status/state/apply/busy|waiting|done|error|off`

限制：TS 版按 32 字节报告工作，且只按 usage page 识别设备；
Python 版额外支持 64 字节和 report descriptor 探测。

---

## 6. 部署

### 一键安装

> **`opencode_plugin/` 已弃用为独立包**：新安装用
> `qmk-agent-indicator install opencode`；下面的 `./install.sh opencode`
> 作为 legacy 方式保留。

```bash
./install.sh                    # 只装控制脚本（ts 依赖）
./install.sh opencode           # legacy，默认全局（所有项目）
./install.sh opencode --local   # legacy，只装到当前项目
./install.sh opencode --sync-only
./install.sh opencode --deps-only
./install.sh claude-code        # 或 codex / pi / omp / dsh（转发给通用包）
./install.sh claude-code --dry-run
```

全局安装会复制到 `~/.config/opencode/local-plugins/qmk-agent-indicator`，
并把 `"./local-plugins/qmk-agent-indicator"` 写入全局
`~/.config/opencode/opencode.json`。未来接入其他 agent 时新增一个
agent 参数/分支，控制层保持不变。

### 通用 npm 包（多 agent）

```bash
npm install -g qmk-agent-indicator

qmk-agent-indicator install claude-code   # ~/.claude/settings.json
qmk-agent-indicator install codex         # ~/.codex/hooks.json + 信任
qmk-agent-indicator install pi            # ~/.pi/agent/extensions/
qmk-agent-indicator install omp           # ~/.omp/agent/extensions/
qmk-agent-indicator install opencode      # 复用现有插件
qmk-agent-indicator install dsh           # DSH Host 插件（node-hid）
```

- `--project` 写项目级配置；`--dry-run` 只打印目标。
- Claude Code / Codex / Pi / omp / DSH Host 共享
  `~/.qmk-agent-indicator/state.json`。
- Codex 安装器同时写 `~/.codex/config.toml` 的 `[hooks.state]` 信任哈希
  （`sha256` over Codex 规范化后的 hook identity），安装后重启 Codex 即可
  运行；升级 Codex 后若信任格式变化，重新执行 `install codex`。
- 修改 `ts/src`、`opencode_plugin` 后，在 `agent_plugin/`
  执行 `npm run sync`；改 `agent_plugin/src/` 后执行 `npm run build`
  （npm 包发布的是 `dist/`，Node 不能 strip `node_modules` 里的 `.ts`）。
  `dsh_plugin/` 是独立网页插件，不参与 vendoring；集成包的 DSH Host
  插件由安装器生成。

### TS 控制脚本

```bash
cd ts && npm install
node --experimental-strip-types ts/src/cli.ts list
```

### OpenCode 插件

```bash
./install.sh opencode           # 默认全局（所有项目）
./install.sh opencode --local   # 只装当前项目
```

全局安装：

- 插件目录：`~/.config/opencode/local-plugins/qmk-agent-indicator`
- 全局配置：`~/.config/opencode/opencode.json` 的 `plugins`
  加入 `"./local-plugins/qmk-agent-indicator"`

`--local` 会生成项目 `opencode.jsonc`（gitignore），只对当前项目生效。
`node-hid` 需要目标运行时（OpenCode 的 Bun）支持 N-API；已在本机验证。

### Python 备用

```bash
# Linux
sudo apt install libhidapi-hidraw0
cd python && python3 -m pip install -r requirements.txt
# Windows / macOS
cd python && python3 -m pip install hidapi
python3 python/qmk_agent_indicator.py state busy
```

两个 HID 包模块名都叫 `hid`，不能共存：Linux `hid`，Windows/macOS `hidapi`。

### Linux hidraw 权限

```bash
sudo ./install_udev.sh
# 或：python3 python/qmk_agent_indicator.py list --udev | sudo tee /etc/udev/rules.d/99-qmk-agent-indicator.rules
```

### 环境变量

| 变量 | 作用 |
|---|---|
| `QMK_AGENT_INDICATOR_DEBUG_LOG` | 插件日志路径 |
| `QMK_AGENT_INDICATOR_OPENCODE` | `opencode` 可执行文件（初始同步用） |
| `QMK_AGENT_INDICATOR_STATE` | 通用包状态文件路径（默认 `~/.qmk-agent-indicator/state.json`） |
| `QMK_AGENT_INDICATOR_ERROR_TTL_MS` | 通用包 error 状态 TTL（默认 30000） |
| `QMK_AGENT_INDICATOR_DEVICE` | Python 版默认设备 |
| `QMK_AGENT_INDICATOR_BACKEND` | Python 版 `auto` / `hidapi` / `pyusb` |

---

## 7. 复用到其他 coding agent

键盘端不动，只写薄适配层：

```text
agent 事件/状态 ──▶ qmk-agent-indicator-ts/via（或 python CLI state）
```

`agent_plugin/` 就是这个模式的通用实现：Claude Code / Codex / Pi / omp 的
hooks/extension 和 DSH Host 事件只负责把事件转成
`begin/end/wait/resolve/fail`，由 `src/core/store.ts` 统一计算状态，再由
`src/core/via.ts` 下发。OpenCode 通过 `sync-vendor.mjs` 复用
`opencode_plugin/` 的源码；该目录已弃用为独立分发包，但仍保留为源码。
DSH 集成包生成 Host 插件，独立网页版则保留自己的 WebHID 实现。

`store.ts` 把 error 记成时间戳；CLI 应用 error 后会启动一个 detached
timer，30s 后自动恢复真实状态（`QMK_AGENT_INDICATOR_ERROR_TTL_MS` 可改），
不需要等下一个 hook 事件。

DSH 独立网页版（`dsh_plugin/`）是另一个完整实例：纯前端、无 host
逻辑、状态源换成 DSH 网页会话状态、传输换成浏览器 WebHID。

映射：

1. 运行/开始 → `busy`
2. 等待用户输入/授权 → `waiting`
3. API 错误 / retry → `error`；恢复 → `busy`
4. 任务结束 → `done`
5. 有 TUI 就照抄 `opencode_plugin/src/tui.ts` 的菜单逻辑
6. 没有 TUI 就直接编辑 `.opencode/qmk-agent-indicator.json` 或传设备参数

---

## 8. 常用命令

```bash
# 通用包（Claude Code / Codex / Pi / omp / OpenCode / DSH）
qmk-agent-indicator list
qmk-agent-indicator status
qmk-agent-indicator state busy|waiting|done|error
qmk-agent-indicator preview
qmk-agent-indicator doctor
cd agent_plugin && npm test

# TS
node --experimental-strip-types ts/src/cli.ts list
node --experimental-strip-types ts/src/cli.ts status
node --experimental-strip-types ts/src/cli.ts state busy|waiting|done|error
node --experimental-strip-types ts/src/cli.ts apply --effect knight1 --color blue

# Python
python3 python/qmk_agent_indicator.py list
python3 python/qmk_agent_indicator.py state busy

# 日志
tail -f /tmp/qmk-agent-indicator.log
```

排错顺序：

1. `list` 是否识别到设备
2. `status` 是否权限/通信正常
3. 看 `/tmp/qmk-agent-indicator.log` 是否有 `applied ...`
4. 确认 TUI 菜单里 **Keyboard** 选的是正确设备
