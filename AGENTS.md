# AGENTS.md

本文件说明 **QMK-Agent-Indicator** 这个项目的组件职责、TUI 菜单逻辑和部署方式，
面向要修改、移植或复用到其他 coding agent 的开发者/agent。

---

## 1. 组件职责

| 文件 | 角色 |
|---|---|
| `qmk_agent_indicator.py` | 与 agent 无关的本机程序：通过 VIA raw HID 控制键盘 |
| `.opencode/plugins/qmk-agent-indicator/index.ts` | OpenCode 服务端插件：监听事件 → 调 `qmk_agent_indicator.py state` |
| `.opencode/plugins/qmk-agent-indicator/tui.ts` | OpenCode TUI 插件：`/indicator` 菜单、选择键盘、写配置 |
| `.opencode/qmk-agent-indicator.json` | 三种/四种状态 + 选中键盘的配置 |
| `.opencode/qmk-agent-indicator.refresh` | TUI 通知服务端“立即恢复真实状态”的信号文件 |
| `99-qmk-agent-indicator.rules` / `install_udev.sh` | Linux hidraw 权限（可选，不是 USB 规则） |

**唯一对外接口**：

```bash
python3 qmk_agent_indicator.py state busy|waiting|done|error
```

任何 agent 只要能执行命令 / hook，都能复用它。

---

## 2. TUI 菜单逻辑（`tui.ts`）

### 命令

- 命令 id：`qmk-agent-indicator.configure`
- 命令面板标题：`QMK-Agent-Indicator: configure`
- 斜杠命令：**`/indicator`**（`/kb` 已废弃，不要再加回去）

### 主菜单

`/indicator` 打开一个 select，选项与含义：

| 选项 | value | 行为 |
|---|---|---|
| Working | `busy` | 配置运行中状态 |
| Asking | `waiting` | 配置等待提问/授权状态 |
| Done | `done` | 配置完成状态 |
| Error | `error` | 配置模型/MCP 错误状态 |
| Keyboard: `<device\|auto-detect>` | `keyboard` | 列出兼容键盘并选择 |
| Preview all | `preview` | 依次预览四种状态 |
| Reset defaults | `reset` | 恢复默认灯光（保留 `device`） |

### 配置单个状态

依次弹 select：

1. **Effect**：`Knight 1(20)` / `Knight 2(21)` / `Breathing(2)` / `Solid(1)` / `Rainbow(5)` /
   `Snake(14)` / `Christmas(22)` / `Gradient(23)` / `Test(34)` / `Alternating(35)` /
   `Twinkle(36)` / `Off(0)`
2. **Color**：Blue(170) / Orange(21) / Green(85) / Red(0) / Yellow(43) / Cyan(128) /
   Purple(213) / Magenta(234) / White(sat 0) / **Custom hue…**（再 prompt 输入 0-255）
3. **Brightness**：0 / 32 / 64 / 96 / 128 / 160 / 192 / 224 / 255
4. **Speed**：0 / 32 / 64 / 96 / 128 / 160 / 192 / 224 / 255

保存后：

```text
applyState(state)          # 立刻预览
sleep(1200)
requestRefresh(directory)  # 通知服务端恢复真实状态
```

### 选择键盘

点击 `Keyboard` 后：

1. 运行 `python3 qmk_agent_indicator.py list --json` 拿到设备列表
2. select 选项 = `Auto-detect` + 每个 `product (id)`
3. 选中后写 `config.device`；选 Auto-detect 则删除该字段

### Preview / Reset

- **Preview all**：按 `busy → waiting → done → error` 各预览 1.2 秒，最后 `requestRefresh`
- **Reset defaults**：写回默认 states，**保留** 当前 `device`

### 恢复机制（重要）

Preview 只是“临时改灯”。恢复真实状态靠两步：

1. TUI 写 `.opencode/qmk-agent-indicator.refresh`（`requestRefresh`）
2. 服务端插件 `fs.watch` `.opencode/`，看到 `qmk-agent-indicator.json` 或 `qmk-agent-indicator.refresh`
   变化就 `request(desiredState(), true)`，重新按当前会话状态切灯

因此改菜单后**不要让键盘停在预览状态**；预览结束必须触发 refresh。

---

## 3. 服务端事件 → 状态映射（`index.ts`）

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

其他机制：

- 子会话（subagent）也计数，子任务结束不会在父任务还在跑时提前变绿
- `ERROR_TTL_MS = 30000`，每 5s 检查一次过期 error
- `refresh()` 带 force：外部（TUI/手动）改过灯后，下个事件或 refresh 信号会自纠
- 每次状态变化执行：`python3 <SCRIPT> state <name>`（走配置文件里的 device）

日志：`/tmp/qmk_agent_indicator_plugin.log`（`QMK_AGENT_INDICATOR_DEBUG_LOG` 可改）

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

- `device`：可选，`VID:PID` 或 `BUS:ADDR`；不填 = 自动检测第一个 VIA 键盘
- `states`：每条含 `effect/hue/sat/brightness/speed`，范围 0-255
- `qmk-agent-indicator.refresh`：内容随意（时间戳），存在或变更即触发刷新

若要在别的 agent 复用，保持这个文件格式不变，适配层只负责产生它。

---

## 5. 部署

### 依赖按平台二选一（两个包模块名都叫 `hid`，不能共存）

```bash
# Linux：apmorton hid（hidraw），需要 hidraw 权限
sudo apt install libhidapi-hidraw0
python3 -m pip install hid

# Windows / macOS：trezor hidapi（自带库，免驱）
python3 -m pip install hidapi
```

### Linux（本机）

```bash
python3 -m pip install -r requirements.txt   # 按平台标记自动选 hid / hidapi
# 仅当 hidraw 权限不足时才需要（这不是 USB 规则）：
sudo ./install_udev.sh
# 拔插键盘
python3 qmk_agent_indicator.py list
```

其他厂商键盘：`python3 qmk_agent_indicator.py list --udev` 生成 hidraw 规则再加。

后端说明：

- Linux 用 `hid`（apmorton）走 hidraw，只需 **hidraw 规则**
- Windows/macOS 用 `hidapi`（trezor）自带库，**不需要任何规则**
- 两个包模块名都是 `hid`，装错会互相覆盖；先 `pip uninstall -y hid hidapi` 再按平台装一个
- `--backend pyusb` 才用 libusb / USB 规则

### 在 OpenCode 里启用

- 项目级：插件放 `.opencode/plugins/qmk-agent-indicator/`，自动加载
- 全局：

  ```bash
  cp -r .opencode/plugins/qmk-agent-indicator ~/.config/opencode/local-plugins/
  ```

  `~/.config/opencode/opencode.jsonc`：

  ```jsonc
  { "plugins": ["~/.config/opencode/local-plugins/qmk-agent-indicator"] }
  ```

  并设 `QMK_AGENT_INDICATOR_SCRIPT=/path/to/qmk_agent_indicator.py`
- 改完插件用 `/reload` 或 `opencode service restart`

### 环境变量

| 变量 | 作用 |
|---|---|
| `QMK_AGENT_INDICATOR_PYTHON` | Python 可执行文件（默认 `python3`） |
| `QMK_AGENT_INDICATOR_SCRIPT` | `qmk_agent_indicator.py` 路径（默认插件相对路径） |
| `QMK_AGENT_INDICATOR_DEVICE` | 默认设备 `VID:PID` / `BUS:ADDR` / `/dev/hidrawN` |
| `QMK_AGENT_INDICATOR_BACKEND` | 传输后端 `auto`（默认，hidapi 优先）/ `hidapi` / `pyusb` |
| `QMK_AGENT_INDICATOR_OPENCODE` | `opencode` 可执行文件（初始同步用） |
| `QMK_AGENT_INDICATOR_DEBUG_LOG` | 插件日志路径 |

### 键盘兼容性

- 识别方式：`hid.enumerate()` 里 `usage_page == 0xFF60 && usage == 0x61`；
  Linux 上再用 sysfs 补充 bus/address/report_size
- 回退：若枚举没有 usage 信息（部分 Windows hidapi），逐个打开 HID 设备、
  读 report descriptor 检测 VIA 签名（`list` 默认开启；`list --all` 打印全部 HID）
- 自动适配：报告长度 32/64（从 report descriptor 解析）；channel `2`（rgblight）→ `3`（rgb_matrix）回退
- 效果编号沿用 QMK rgblight 顺序；不同固件可能要改 `EFFECTS` / 用 `apply --effect` 试
- 后端：`auto`（默认用已安装的 `hid`，缺失时 pyusb）/ `hidapi` / `pyusb`
- hid 绑定兼容两种：`hid`（apmorton，`Device(path=)`，Linux/hidraw）和
  `hidapi`（trezor，`device().open_path()`，Windows/macOS 免驱）
- 两个包模块名都叫 `hid`，不能共存；装错会互相覆盖，
  按平台二选一（Linux `hid` / Windows+macOS `hidapi`）

---

## 6. 复用到其他 coding agent

核心思想：**键盘端不动，只写一个薄适配层**。

```text
agent 事件/状态  ──映射──▶  python3 qmk_agent_indicator.py state <busy|waiting|done|error>
```

移植清单：

1. 确认该 agent 能跑命令或有 hook / 事件
2. 运行/开始 → `state busy`
3. 等待用户输入/授权 → `state waiting`
4. API 错误 / retry → `state error`；恢复 → `state busy`
5. 任务结束 → `state done`
6. 若该 agent 有 TUI/配置界面，照抄 `tui.ts` 的菜单逻辑，只改“设备列表 + 写配置 + refresh”
7. 没有 TUI 就跳过，直接编辑 `.opencode/qmk-agent-indicator.json` 或传 `--device`

`qmk_agent_indicator.py watch`（轮询 OpenCode `/api/session/active`、`/api/form`、
`/api/permission/request`、`/api/mcp`）只适用于 OpenCode；其他 agent 建议用事件/hook。

---

## 7. 常用命令

```bash
python3 qmk_agent_indicator.py list                 # 兼容键盘
python3 qmk_agent_indicator.py list --json          # TUI 用
python3 qmk_agent_indicator.py list --udev          # 生成 udev 规则
python3 qmk_agent_indicator.py status               # 当前灯光
python3 qmk_agent_indicator.py state busy|waiting|done|error
python3 qmk_agent_indicator.py apply --effect knight1 --color blue --speed 128
python3 qmk_agent_indicator.py status --backend hidapi|pyusb  # 指定后端（默认 auto→hidapi）
python3 qmk_agent_indicator.py busy|waiting|error|done|off   # 手动默认值
python3 qmk_agent_indicator.py <cmd> --dry-run      # 只打印 VIA 数据包
tail -f /tmp/qmk_agent_indicator_plugin.log         # 插件日志
```

排错顺序：

1. `python3 qmk_agent_indicator.py list` 有没有识别到设备
2. `python3 qmk_agent_indicator.py status` 是否权限/通信正常
3. 看 `/tmp/qmk_agent_indicator_plugin.log` 有没有 `event ...` → `run ...`
4. 确认 TUI 菜单里 **Keyboard** 选的是正确设备
