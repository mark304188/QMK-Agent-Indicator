# QMK-Agent-Indicator

用 **VIA raw HID 协议**把 QMK 键盘变成 OpenCode 状态指示灯。

| OpenCode 状态 | 灯光（默认） |
|---|---|
| 运行中 | Knight 1，蓝色（effect 20，hue 170，speed 64） |
| 等待提问 / 授权 | 橙色呼吸（effect 2，hue 21） |
| 完成 | 绿色呼吸（effect 2，hue 85） |
| 模型 / MCP API 错误 | 红色呼吸（effect 2，hue 0） |

兼容任意实现 VIA raw HID 的 QMK 键盘（usage page `0xFF60` / usage `0x61`），
自动发现，也可在 TUI 中选择。验证过的固件：[mark304188/ch552-qmk](https://github.com/mark304188/ch552-qmk)。

---

## 1. 安装

两个 HID 包的模块名都叫 `hid`，**不能共存**，按平台二选一：

```bash
# Linux：apmorton/hid（hidraw 后端）
sudo apt install libhidapi-hidraw0
python3 -m pip install hid

# Windows / macOS：trezor/hidapi（自带库，免驱）
python3 -m pip install hidapi
```

或使用 `requirements.txt`（平台标记自动选择）：

```bash
python3 -m pip install -r requirements.txt
```

若装错或两个都装了：

```bash
python3 -m pip uninstall -y hid hidapi
```

> `pyusb` 仅作为可选回退（`--backend pyusb`），需要 libusb / USB 规则。

### Linux hidraw 权限

`hid` 通过 `/dev/hidraw*` 访问，需要权限。多数桌面系统已放开，否则安装
**hidraw-only** 规则（非 USB 规则）：

```bash
cd /path/to/qmk_agent_indicator
sudo ./install_udev.sh          # 或：python3 qmk_agent_indicator.py list --udev | sudo tee /etc/udev/rules.d/99-qmk-agent-indicator.rules
# 拔插键盘
```

规则覆盖 pid.codes vendor `0x1209`；其他厂商用 `list --udev` 生成。
当前用户需在 `plugdev` 组（Ubuntu 默认已加入）。

### 验证

```bash
python3 qmk_agent_indicator.py status
```

```text
[kb] device: 1209:5525
[kb] VIA protocol: 0x000d
[kb] brightness=128 effect=20 (knight1) speed=64 color=blue hue=170 sat=255
```

---

## 2. 命令行

```bash
python3 qmk_agent_indicator.py busy|waiting|done|error|off   # 四种状态 / 关灯
python3 qmk_agent_indicator.py status                        # 读取当前灯光
python3 qmk_agent_indicator.py demo                          # busy -> done 演示
python3 qmk_agent_indicator.py apply --effect knight1 --color blue --speed 128
python3 qmk_agent_indicator.py state busy                    # 按配置文件应用
```

- 默认**不写 Data Flash**，拔插后回到键盘自身保存的灯光；需要保持时加 `--save`。
- `--dry-run` 只打印 VIA 数据包，不访问设备。
- `--backend hidapi|pyusb` 指定后端；`--device VID:PID|BUS:ADDR` 指定设备。

---

## 3. OpenCode 插件

```text
.opencode/plugins/qmk-agent-indicator/index.ts   服务端：监听事件、切灯
.opencode/plugins/qmk-agent-indicator/tui.ts     TUI：/indicator 菜单、选择键盘
.opencode/qmk-agent-indicator.json               状态与设备配置
```

服务端按事件调用 `python3 qmk_agent_indicator.py state <name>`：

| 事件 | 状态 |
|---|---|
| `session.execution.started` | `busy`（并清除 error） |
| `session.retry.scheduled` / `session.step.failed` / `session.compaction.failed` | `error` |
| `session.execution.failed` | `error`（30s TTL 后自动恢复） |
| `mcp.status.changed`（`failed` / `needs_auth`） | `error` |
| `permission.asked` / `form.created` | `waiting` |
| `permission.replied` / `form.replied` / `form.cancelled` | 回到 `busy` |
| `session.step.started` / `session.text.started` / `session.step.ended` | 清除 `error` |
| `session.execution.succeeded` / `interrupted` / `deleted` | 全部结束后 `done` |

优先级：**error > waiting > busy > done**。子会话（subagent）计入活动集合，
子任务结束不会在父任务运行时提前变绿。

### TUI 配置

命令面板执行 `QMK-Agent-Indicator: configure`，或斜杠命令 `/indicator`：

1. 选择状态：**Working / Asking / Done / Error**
2. 依次设置 **Effect → Color → Brightness → Speed**
3. 其他菜单项：
   - **Keyboard: …**：列出兼容键盘，选择要控制的设备（或 Auto-detect）
   - **Preview all**：依次预览四种状态
   - **Reset defaults**：恢复默认灯光（保留所选设备）

配置写入 `.opencode/qmk-agent-indicator.json`：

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

`device` 可选，缺省为自动检测。预览/单状态配置约 1.2 秒后自动恢复真实状态：
TUI 写 `.opencode/qmk-agent-indicator.refresh`，服务端插件监听该目录并重新按会话状态切灯。

### 启用

插件放在项目 `.opencode/plugins/` 下自动加载；改动后用 `/reload` 或
`opencode service restart`。日志：

```bash
tail -f /tmp/qmk_agent_indicator_plugin.log
```

### 纯 Python 备用方案

不使用插件时，可让 Python 自行轮询：

```bash
python3 qmk_agent_indicator.py watch [--directory "$PWD"]
```

每秒查询活跃会话、表单、授权与 MCP 状态并切换灯光。
模型重试等瞬时事件仅由插件捕获，故推荐使用插件。

---

## 4. 设备发现与兼容性

```bash
python3 qmk_agent_indicator.py list          # 兼容键盘
python3 qmk_agent_indicator.py list --json   # JSON
python3 qmk_agent_indicator.py list --udev   # 生成 hidraw 规则
python3 qmk_agent_indicator.py list --all    # 系统全部 HID 设备（排查）
```

- 识别 `usage page 0xFF60 / usage 0x61` 的 raw HID 接口；Linux 上辅以 sysfs。
- 枚举不提供 usage 信息时（部分 Windows hidapi），自动打开每个 HID 设备读取
  report descriptor 探测（`list` 默认开启，`--no-probe` 关闭）。
- 自动适配报告长度 **32 / 64 字节**，channel **2（rgblight）→ 3（rgb_matrix）** 回退。
- 效果编号沿用 QMK rgblight 顺序；不同固件可用 `apply --effect` 试出正确编号，
  或修改 `qmk_agent_indicator.py` 的 `EFFECTS` / `DEFAULT_STATES`。

指定设备：`--device 1209:5525`、环境变量 `QMK_AGENT_INDICATOR_DEVICE`，或 TUI 的 **Keyboard** 菜单。

### 移植

项目全部使用相对路径，复制整个目录即可，位置随意。全局使用：

```bash
cp -r .opencode/plugins/qmk-agent-indicator ~/.config/opencode/local-plugins/
```

```jsonc
// ~/.config/opencode/opencode.jsonc
{ "$schema": "https://opencode.ai/config.json",
  "plugins": ["~/.config/opencode/local-plugins/qmk-agent-indicator"] }
```

脚本不在插件同目录时设置 `QMK_AGENT_INDICATOR_SCRIPT`。

### 环境变量

| 变量 | 作用 |
|---|---|
| `QMK_AGENT_INDICATOR_PYTHON` | Python 解释器（默认 `python3`） |
| `QMK_AGENT_INDICATOR_SCRIPT` | `qmk_agent_indicator.py` 路径 |
| `QMK_AGENT_INDICATOR_DEVICE` | 默认设备 `VID:PID` / `BUS:ADDR` / `/dev/hidrawN` |
| `QMK_AGENT_INDICATOR_BACKEND` | `auto`（默认）/ `hidapi` / `pyusb` |
| `QMK_AGENT_INDICATOR_OPENCODE` | `opencode` 可执行文件（初始同步用） |
| `QMK_AGENT_INDICATOR_DEBUG_LOG` | 插件日志路径 |

---

## 5. 协议

使用 VIA 自定义 RGB 命令（channel 2）：

```text
设置效果 [07 02 02 effect]   设置颜色 [07 02 04 hue sat]
设置亮度 [07 02 01 value]    设置速度 [07 02 03 value]
保存     [09 02 00]          读取     [08 02 value_id]
```

| 项目 | 值 |
|---|---|
| raw HID 接口 | usage page `0xFF60` / usage `0x61` |
| 报告长度 | 32（或 64）字节 |
| 效果 | `20` Knight 1、`21` Knight 2、`2` Breathing |
| HSV hue | `0` 红、`85` 绿、`170` 蓝 |

4 键板速度映射为 `1 + (speed >> 5)`，每 20 ms 更新一次。

---

## 6. 排障

| 现象 | 处理 |
|---|---|
| `hidraw 权限不足` | Linux 安装 hidraw 规则并拔插：`sudo ./install_udev.sh` |
| `无法导入 hid` / `Unable to load ... hidapi.dll` | 两个包冲突或缺少原生库；`pip uninstall -y hid hidapi` 后按平台重装 |
| `未找到键盘` | `list --all` 确认设备与 usage；检查固件是否为 VIA 版本（非 `OPENRGB_QMK=1`） |
| 插件在跑但灯不动 | 先手动 `python3 qmk_agent_indicator.py busy`；查看 `/tmp/qmk_agent_indicator_plugin.log` |
| 与 VIA / OpenRGB 冲突 | 共用同一 raw HID 接口，使用指示灯时关闭其实时刷新 |
| 恢复键盘原灯效 | 默认不保存；`off` 或拔插即可，`--save` 过的需在 VIA 中重设 |

---

## 7. 目录

```text
qmk_agent_indicator.py                       本机程序（VIA raw HID）
.opencode/plugins/qmk-agent-indicator/       OpenCode 插件（服务端 + TUI）
.opencode/qmk-agent-indicator.json           状态/设备配置
99-qmk-agent-indicator.rules                 Linux hidraw 权限
install_udev.sh                              安装规则
requirements.txt                             平台相关依赖
AGENTS.md                                    架构、菜单逻辑与移植说明
```
