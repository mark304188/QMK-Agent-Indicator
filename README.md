# QMK-Agent-Indicator

用 **VIA raw HID** 把 QMK 键盘变成 AI coding agent 状态指示灯，
支持 **Claude Code / Codex / Pi / omp / DSH / OpenCode**。

默认实现是纯 TypeScript（`node-hid`，不需要 Python）；Python 版保留为备用。
通用 npm 包 `qmk-agent-indicator`（`agent_plugin/`）为 Claude Code、Codex、
Pi、omp、DSH 提供 hooks / extension / Host 适配层，并复用 OpenCode 的现有
插件；DSH 另外保留一个独立的纯前端 WebHID 插件 `dsh_plugin/`。
四状态、优先级与配置语义在所有版本间一致。

| 状态 | 默认灯光 |
|---|---|
| 运行中 | 蓝色 Knight 1 |
| 等待提问 / 授权 | 橙色呼吸 |
| 完成 | 绿色呼吸 |
| 模型 / MCP API 错误 | 红色呼吸 |

兼容实现 VIA raw HID 的 QMK 键盘（usage page `0xFF60` / usage `0x61`）。
验证过的固件：[mark304188/ch552-qmk](https://github.com/mark304188/ch552-qmk)。

<p align="center">
  <img src="Demo.gif" alt="QMK-Agent-Indicator demo" width="484">
</p>

---

## 安装

通用 npm 包（所有 agent）：

```bash
npm install -g qmk-agent-indicator
qmk-agent-indicator install claude-code   # 或 codex / pi / omp / opencode / dsh
```

也可以从仓库安装 OpenCode 插件（legacy；独立包已弃用，推荐用上面的通用包）：

```bash
./install.sh                    # 只装控制脚本（ts 依赖）
./install.sh opencode           # 安装 OpenCode 插件（默认全局）
./install.sh opencode --local   # 只给当前项目安装
./install.sh claude-code        # 或 codex / pi / omp / dsh（转发给通用 npm 包）
```

`opencode` 默认会：

- 把 `ts/src/{via,config}.ts` 同步到 `opencode_plugin/src/`（生成文件，已 gitignore）
- 把插件复制到 `~/.config/opencode/local-plugins/qmk-agent-indicator`
- 安装插件依赖，并把 `"./local-plugins/qmk-agent-indicator"` 写入全局
  `~/.config/opencode/opencode.json`

这样**所有 OpenCode 项目**都会加载这个插件。`--local` 则写入项目
`opencode.jsonc`，只对当前项目生效。
只同步文件或只装依赖：`./install.sh opencode --sync-only` / `--deps-only`。
未来接入其他 coding agent 时新增 agent 参数即可，控制层不变。
DSH 有两套实现：`qmk-agent-indicator install dsh` 安装 Host 插件（node-hid）；
仓库里的 `dsh_plugin/` 是独立的纯前端 WebHID 插件，在 DSH 插件管理器里
安装本地路径即可（见第 4 节）。

Linux 再执行 `sudo ./install_udev.sh` 并拔插键盘。

## 目录

```text
ts/                   纯 TypeScript 控制脚本（via / config / cli，单一来源）
python/               Python 控制脚本（备用）
opencode_plugin/      OpenCode 插件源码（已弃用为独立包；由 agent_plugin vendoring）
dsh_plugin/           DSH 独立网页插件（纯前端，WebHID，无构建）
agent_plugin/         通用 npm 包（Claude Code / Codex / Pi / omp / DSH Host / OpenCode）
install.sh            同步共享 TS 文件 + 安装依赖（agent 参数）
.opencode/            运行时配置/刷新信号（gitignore，不随仓库分发）
99-qmk-agent-indicator.rules, install_udev.sh   Linux hidraw 权限
```

`opencode_plugin/src/via.ts`、`config.ts` 由 `install.sh` 从 `ts/src/` 生成，
仓库里不保存重复副本。默认安装会把插件放到全局
`~/.config/opencode/local-plugins/qmk-agent-indicator`，无需项目内配置。

---

## 1. TS 控制脚本

```bash
cd ts
npm install
```

在**项目根目录**运行（配置按当前目录查找）：

```bash
node --experimental-strip-types ts/src/cli.ts list
node --experimental-strip-types ts/src/cli.ts status
node --experimental-strip-types ts/src/cli.ts state busy|waiting|done|error
node --experimental-strip-types ts/src/cli.ts apply --effect knight1 --color blue --speed 128
node --experimental-strip-types ts/src/cli.ts busy|waiting|done|error|off
```

作为库使用：

```ts
import { listViaDevices, ViaKeyboard } from "qmk-agent-indicator-ts/via"

const kb = await ViaKeyboard.open("1209:5525")   // 省略参数 = 自动选择
try {
  await kb.apply({ effect: 20, hue: 170, sat: 255, brightness: 128, speed: 64 })
  console.log(await kb.readState())
} finally {
  await kb.close()
}
```

---

## 2. OpenCode 插件

> **已弃用为独立包**：新安装请用 `qmk-agent-indicator install opencode`（通用
> npm 包，默认全局）。本目录保留为 OpenCode server + TUI 的源码，由
> `agent_plugin/scripts/sync-vendor.mjs` vendoring 使用。
> 详见 `opencode_plugin/DEPRECATED.md`。

`./install.sh opencode` 仍可用，但属于仓库内的 legacy 安装方式。

默认**全局安装**（所有项目生效）：

```bash
./install.sh opencode
```

脚本会：

- 把插件复制到 `~/.config/opencode/local-plugins/qmk-agent-indicator`
- 在 `~/.config/opencode/opencode.json` 的 `plugins` 中加入
  `"./local-plugins/qmk-agent-indicator"`

只给当前项目安装：

```bash
./install.sh opencode --local
```

它会同步共享文件、安装依赖并生成项目 `opencode.jsonc`（已 gitignore）。

> 手动安装时注意：本地未发布的包不要写裸包名，OpenCode 会去 npm registry 安装；
> 用本地路径引用。

命令面板执行 `QMK-Agent-Indicator: configure`，或斜杠命令 `/indicator`：

- **Working / Asking / Done / Error**：配置 Effect、Color、Brightness、Speed
- **Keyboard**：列出兼容键盘并选择（或 Auto-detect）
- **Preview all**：依次预览四种状态
- **Reset defaults**：恢复默认（保留所选设备）

配置写入 `.opencode/qmk-agent-indicator.json`，预览结束会写
`.opencode/qmk-agent-indicator.refresh` 让服务端立即恢复真实状态。

### 事件映射

| 事件 | 状态 |
|---|---|
| `session.execution.started` | `busy`（并清除 error） |
| `session.retry.scheduled` / `session.step.failed` / `session.compaction.failed` | `error` |
| `session.execution.failed` | `error`（30s TTL） |
| `mcp.status.changed`（`failed` / `needs_auth`） | `error` |
| `permission.asked` / `form.created` | `waiting` |
| `permission.replied` / `form.replied` / `form.cancelled` | `busy` |
| `session.step.started` / `session.text.started` / `session.step.ended` | 清除 `error` |
| `session.execution.succeeded` / `interrupted` / `deleted` | 全部结束后 `done` |

优先级：**error > waiting > busy > done**。子会话（subagent）也计入活动集合。

只在状态变化、配置/刷新文件变化或错误超时时才重新 apply，避免动画被反复重置。

---

## 3. 通用 npm 包（多 agent）

`agent_plugin/` 是 npm 包 `qmk-agent-indicator`，用一套适配层接入
Claude Code、Codex、Pi、omp、DSH 和 OpenCode：

```bash
npm install -g qmk-agent-indicator
qmk-agent-indicator install claude-code
qmk-agent-indicator install codex
qmk-agent-indicator install pi
qmk-agent-indicator install omp
qmk-agent-indicator install opencode
qmk-agent-indicator install dsh
```

| Agent | 安装位置 | 机制 |
|---|---|---|
| Claude Code | `~/.claude/settings.json` | 生命周期 hooks |
| Codex | `~/.codex/hooks.json` + `~/.codex/config.toml` | 生命周期 hooks（安装器写入信任哈希，重启 Codex 生效） |
| Pi | `~/.pi/agent/extensions/qmk-agent-indicator.ts` | extension 转发事件 |
| omp | `~/.omp/agent/extensions/qmk-agent-indicator.ts` | extension 转发事件（`session_stop` 收尾，授权/重试单独映射） |
| OpenCode | `~/.config/opencode/local-plugins/qmk-agent-indicator` | 通用包安装（推荐）；独立 `opencode_plugin/` 已弃用 |
| DSH（集成包） | `~/.qmk-agent-indicator/dsh-plugin` | DSH Host 插件，node-hid，共享状态机 |
| DSH（独立网页版） | `dsh_plugin/` | 纯前端 WebHID，浏览器直连 |

Claude Code / Codex / Pi / omp / DSH Host 共享
`~/.qmk-agent-indicator/state.json`，优先级和 30s error TTL 与
OpenCode/独立网页版一致。`--project` 写项目级配置，`--dry-run` 只打印目标路径。

常用命令：

```bash
qmk-agent-indicator list
qmk-agent-indicator status
qmk-agent-indicator state busy
qmk-agent-indicator preview
qmk-agent-indicator doctor
```

> 代码复用：`agent_plugin/scripts/sync-vendor.mjs` 从 `ts/src/`、
> `opencode_plugin/` 复制实现，生成文件已 gitignore。DSH 独立网页插件
> `dsh_plugin/` 不参与 vendoring；集成包的 DSH Host 插件由安装器生成。
> 发布前 `npm run build` 把 `src/` 编译到 `dist/`（Node 不能在
> `node_modules` 里 strip `.ts`）。

---

## 4. DSH（DeepSeek Harness）

DSH 有两套互不影响的实现：集成包里的 **Host 插件**，和仓库里的
**独立网页插件**。集成包不携带 WebHID bundle，独立网页插件也不使用
node-hid 或共享状态文件。

### 4.1 DSH Host（集成包，node-hid）

```bash
qmk-agent-indicator install dsh
# 然后在 DSH 插件管理器里添加 ~/.qmk-agent-indicator/dsh-plugin
# 或：qmk-agent-indicator install dsh --link <dsh-plugin-dir>
```

安装器生成一个 DSH Host 插件，监听 Harness Host 的会话事件，并把它们
转成共享状态机的 `hook dsh` 事件：

```text
DSH Host events ──▶ generated index.js ──▶ qmk-agent-indicator hook dsh
                                             │ ~/.qmk-agent-indicator/state.json
                                             ▼
                                        node-hid (VIA) ──▶ 键盘
```

| DSH Host 事件 | 状态 |
|---|---|
| `api-session/status` running | `busy` |
| `api-session/status` idle | `done` |
| `api-session/error` / `turn/end`（error） | `error`（30s TTL） |
| `approval/asked` | `waiting` |
| `ask_user_question` 的 `tool/call` | `waiting` |
| `approval/decided` / 对应 `tool/result` | 解除 `waiting` |

它与 Claude Code / Codex / Pi / omp 共享同一个状态文件和优先级
（error > waiting > busy > done）。每个会话的 `cwd` 会传给 CLI，因此
项目里的 `.opencode/qmk-agent-indicator.json` 仍然生效。

限制：Host 模式要求键盘接在 **DSH Host 所在机器**上，并且 DSH Host
进程有 hidraw 访问权限。浏览器/远程主机场景请用下面的独立网页插件。

### 4.2 DSH 独立网页插件（WebHID）

`dsh_plugin/` 是单独的 npm 包 `dsh-qmk-agent-indicator`，**纯前端**：
四种 agent 状态在 DSH 网页上本来就可见，插件在浏览器里观察这些状态，
并通过 **WebHID** 直接驱动键盘——与 usevia.app 同一套 VIA raw HID
协议，不经 Host、不用 node-hid、也不需要 udev 规则。

```text
DSH 网页状态 ──▶ dsh_plugin/client.js ──▶ WebHID (VIA) ──▶ 键盘
```

安装：DSH 插件管理器 → 安装本地路径 `dsh_plugin/`。它以 symlink 方式
安装，改 `client.js` 后刷新网页即生效，无需重装。

使用：

- 侧栏底部状态点显示当前状态，点击连接 / 断开键盘
- 设置 → **QMK 状态指示灯**：配对键盘（Chrome 授权一次，刷新页面自动
  重连）、配置四状态 Effect / Color / Brightness / Speed、预览
- 配置存浏览器 localStorage（`qmk-agent-indicator.config.v1`），
  字段与 `.opencode/qmk-agent-indicator.json` 一致

| 状态 | DSH 来源 |
|---|---|
| `busy` | 任一会话 `running` |
| `waiting` | 任一会话 `pendingInteraction`（提问 / 授权） |
| `error` | 会话报错（30s TTL，优先级最高） |
| `done` | 其余（空闲） |

限制：Chrome 仅在 `localhost` 或有效 HTTPS 下暴露 `navigator.hid`。

无头测试：`node dsh_plugin/test/smoke.mjs`（stub WebHID，36 项断言）。
详细文档：`dsh_plugin/docs/DETAIL.md`。

---

## 5. Python 备用脚本

```bash
# Linux
sudo apt install libhidapi-hidraw0
cd python && python3 -m pip install -r requirements.txt
# Windows / macOS
cd python && python3 -m pip install hidapi
```

在项目根目录运行：

```bash
python3 python/qmk_agent_indicator.py list
python3 python/qmk_agent_indicator.py status
python3 python/qmk_agent_indicator.py state busy
python3 python/qmk_agent_indicator.py busy|waiting|done|error|off
```

Python 与 TS 版读取同一个 `.opencode/qmk-agent-indicator.json`，状态名和效果编号一致。

> 两个 HID 包的模块名都叫 `hid`，不能共存：Linux 用 `hid`（hidraw），
> Windows/macOS 用 `hidapi`（自带库、免驱）。

---

## 6. Linux hidraw 权限

TS（node-hid）和 Python（`hid`）都通过 `/dev/hidraw*` 访问键盘。
多数桌面系统已放开；否则安装 **hidraw-only** 规则（非 USB 规则）：

```bash
sudo ./install_udev.sh
# 或手动写入（覆盖 pid.codes vendor 0x1209）
cat <<'EOF' | sudo tee /etc/udev/rules.d/99-qmk-agent-indicator.rules
KERNEL=="hidraw*", ATTRS{idVendor}=="1209", MODE="0660", GROUP="plugdev", TAG+="uaccess"
EOF
sudo udevadm control --reload-rules
sudo udevadm trigger
# 拔插键盘
```

规则覆盖 pid.codes vendor `0x1209`；其他厂商按实际 VID 添加。

---

## 7. 设备兼容性

```bash
node --experimental-strip-types ts/src/cli.ts list
```

- 识别 `usage page 0xFF60 / usage 0x61` 的 raw HID 接口
- 自动适配 channel `2`（rgblight）→ `3`（rgb_matrix）回退
- TS 版按 32 字节报告工作；Python 版额外支持 64 字节并从 report descriptor 解析
- 效果编号沿用 QMK rgblight 顺序；不同固件可用 `apply --effect` 试出正确编号

指定设备：TS `ViaKeyboard.open("VID:PID")`；Python `--device` /
`QMK_AGENT_INDICATOR_DEVICE`；或 TUI 的 **Keyboard** 菜单。

---

## 8. 协议

VIA 自定义 RGB 命令（channel 2/3）：

```text
设置效果 [07 02 02 effect]   设置颜色 [07 02 04 hue sat]
设置亮度 [07 02 01 value]    设置速度 [07 02 03 value]
保存     [09 02 00]          读取     [08 02 value_id]
```

效果：`20` Knight 1、`21` Knight 2、`2` Breathing。
HSV hue：`0` 红、`85` 绿、`170` 蓝。

---

## 9. 排障

| 现象 | 处理 |
|---|---|
| `hidraw 权限不足` | 安装 hidraw 规则并拔插：`sudo ./install_udev.sh` |
| `no VIA raw HID device found` | `list` 确认设备；检查固件是否为 VIA 版本 |
| `qmk-agent-indicator: command not found` | `npm install -g qmk-agent-indicator`，或 `./install.sh claude-code` |
| Claude / Codex hook 不生效 | 重新运行 `qmk-agent-indicator install codex` 写入信任并重启 Codex；仍不行时在 `/hooks` 手动信任；用 `qmk-agent-indicator status` 和 `QMK_AGENT_INDICATOR_DEBUG=1` 排查 |
| 灯一直红色 | error 状态 30s 后自动恢复；持续报错会续期，查 `/tmp/qmk-agent-indicator.log` |
| `Cannot find module 'node-hid'` | 在对应目录执行 `npm install` |
| `Cannot find package 'solid-js'` | 由 OpenCode 运行时提供；本地测试可 `npm i -D solid-js` |
| 插件不生效 | `/reload` 或 `opencode service restart`；看 `/tmp/qmk-agent-indicator.log` |
| DSH Host 灯不亮 | `qmk-agent-indicator install dsh` 后在 DSH 插件管理器启用 `~/.qmk-agent-indicator/dsh-plugin`；确认键盘接在 Host 机器；看 `qmk-agent-indicator status` 和 `/tmp/qmk-agent-indicator.log` |
| DSH 网页版侧栏没有状态点 | 刷新网页；插件管理器确认已启用 `dsh_plugin/`；看浏览器控制台报错 |
| DSH 网页版配对按钮无反应 | 非 `localhost` / HTTPS 页面没有 `navigator.hid`（Chrome 安全要求），或改用 Host 版 |
| Python 报 `Unable to load ... hidapi.dll` | 两个 `hid` 包冲突；`pip uninstall -y hid hidapi` 后按平台重装 |
