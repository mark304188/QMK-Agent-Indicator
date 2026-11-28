# kb_indicator — OpenCode 键盘状态灯

用 **VIA raw HID 协议**把 CH552 QMK 键盘当作 OpenCode 状态指示灯：

| OpenCode 状态 | 键盘灯光 |
|---|---|
| 任务运行中 | **Knight 1**，蓝色（effect 20，hue 170，speed 64） |
| 等待提问/授权 | **橙色呼吸**（effect 2，hue 21） |
| 任务完成 | **全绿呼吸**（effect 2，hue 85，所有 LED） |
| 模型/MCP API 错误 | **红色呼吸**（effect 2，hue 0） |
| 手动关闭 | 灯全灭 |

固件：[mark304188/ch552-qmk](https://github.com/mark304188/ch552-qmk)  
支持设备：**任意符合 VIA raw HID 的 QMK 键盘**（usage page `0xFF60` / usage `0x61`），
会通过 `python3 kb_indicator.py list` 自动发现，并在 TUI 的 **Keyboard** 菜单里可选。
CH552 系列（`1209:5523/5524/5525`）是默认验证过的。

---

## 1. 安装

### 依赖（两个 HID 包模块名都叫 `hid`，按平台二选一）

```bash
# Linux：apmorton 的 hid，走 hidraw
sudo apt install libhidapi-hidraw0
python3 -m pip install hid

# Windows / macOS：trezor 的 hidapi，自带 hidapi 库、免驱
python3 -m pip install hidapi
```

也可以 `python3 -m pip install -r requirements.txt`，里面用平台标记自动选：

```text
hid    -> Linux
hidapi -> Windows / macOS
```

**两个包不能共存**（都叫 `hid`，装了一个会盖住另一个）：

- Linux 用 `hid`（hidraw 后端），只需 **hidraw 规则**
- Windows/macOS 用 `hidapi`（自带库），**不需要任何规则**
- 如果装错或都装了：

  ```bash
  python3 -m pip uninstall -y hid hidapi
  # 然后按上面的平台重新装一个
  ```

`pyusb` 只作为可选回退（`--backend pyusb`）。

### hidraw 权限（Linux，可选）

Linux 上 `hid`（apmorton）走 `/dev/hidraw*`，需要权限；很多桌面系统已放开，
否则装一个 **hidraw-only** 规则（不是 USB 规则）：

```bash
cd /path/to/kb_indicator        # 换成你的项目目录
sudo ./install_udev.sh
```

或者手动：

```bash
python3 kb_indicator.py list --udev | sudo tee /etc/udev/rules.d/99-kb-indicator.rules
sudo udevadm control --reload-rules
sudo udevadm trigger
```

然后**拔插一次键盘**。当前用户需要在 `plugdev` 组里（Ubuntu 默认已加入）：

```bash
groups | grep plugdev
```

规则默认覆盖 pid.codes 的整个 vendor `0x1209`（`5523`/`5524`/`5525`…）。
其他厂商的键盘，用 `python3 kb_indicator.py list --udev` 生成对应 VID 的 hidraw 规则。

> Windows / macOS 用 `hidapi`（trezor），不需要任何 udev 规则，直接免驱工作。

### 验证

```bash
python3 kb_indicator.py status
```

正常会看到类似：

```text
[kb] device: 1209:5524 (4key)
[kb] VIA protocol: 0x000d
[kb] brightness=64 effect=1 (solid) speed=128 color=red hue=0 sat=255
```

---

## 2. 手动使用

```bash
# 任务运行中：蓝色 Knight 1
python3 kb_indicator.py busy

# 等待提问/授权：橙色呼吸
python3 kb_indicator.py waiting

# 模型/MCP API 错误：红色呼吸
python3 kb_indicator.py error

# 任务完成：全绿呼吸
python3 kb_indicator.py done

# 关灯
python3 kb_indicator.py off

# 读取当前灯光
python3 kb_indicator.py status

# 演示 busy -> 3 秒 -> done
python3 kb_indicator.py demo
```

### 自定义

```bash
# 任意效果/颜色
python3 kb_indicator.py apply --effect knight1 --color blue
python3 kb_indicator.py apply --effect breath --color green --speed 64

# 只打印 VIA 数据包，不访问 USB（没有权限时也能看协议）
python3 kb_indicator.py busy --dry-run

# 指定后端（默认 auto：hidapi 优先，其次 pyusb）
python3 kb_indicator.py status --backend hidapi
python3 kb_indicator.py status --backend pyusb

# 持久化到键盘 Data Flash（拔插后仍保持）
python3 kb_indicator.py done --save
```

默认**不保存**到 Data Flash，所以程序退出/键盘重新上电后会回到键盘之前保存的灯光。
如果需要断电保持，加 `--save`。

---

## 3. 接入 OpenCode（自动切换）

仓库自带一个 OpenCode V2 项目插件：

```text
.opencode/plugins/kb-indicator/index.ts   # 服务端：监听事件、切灯
.opencode/plugins/kb-indicator/tui.ts     # TUI：配置状态和选择键盘
```

它监听 OpenCode 的会话执行和提问事件，并调用
`kb_indicator.py state <busy|waiting|done>`：

- `session.execution.started` → `state busy`（默认蓝色 Knight 1）
- `session.retry.scheduled` / `session.step.failed` / `session.compaction.failed` → `state error`（红色呼吸）
- `session.execution.failed` → `state error`（红色呼吸，TTL 30 秒后自动恢复）
- `mcp.status.changed` → 如果有 MCP `failed` / `needs_auth`，`state error`
- `permission.asked` / `form.created` → `state waiting`（默认橙色呼吸）
- `permission.replied` / `form.replied` / `form.cancelled` → 回到 `state busy`
- `session.step.started` / `session.text.started` / `session.step.ended` → 清除红色错误
- `session.execution.succeeded` / `interrupted` / `deleted` → 等所有会话都结束后 `state done`

每种状态的具体颜色/亮度/光效/速度来自 `.opencode/kb-indicator.json`，
由下面的 TUI 配置。

状态优先级：**错误 > 等待提问 > 运行中 > 完成**。

> 错误状态是临时状态：`session.retry.scheduled` 会点亮红色，
> `session.text.started` / `session.step.started` / `session.step.ended`
> 会立即清除红色；另外有 30 秒 TTL 兜底，避免一直红着。

子会话（subagent）也会被计数，所以子任务结束不会在父任务还在跑时提前变绿。

### 通过 TUI 配置颜色/亮度/光效/速度

在 OpenCode 里打开命令面板，运行：

```text
Keyboard indicator: configure
```

或者直接输入斜杠命令：

```text
/indicator
```

然后选择要配置的状态：

- **Working**：任务运行中
- **Asking**：等待提问/授权
- **Done**：任务完成
- **Error**：模型/MCP API 错误或 retrying

每个状态依次选择：

1. **Effect**：Knight 1 / Knight 2 / Breathing / Solid / Rainbow / Snake / Gradient / Twinkle / Off …
2. **Color**：Blue / Orange / Green / Red / Yellow / Cyan / Purple / Magenta / White，或自定义 hue（0-255）
3. **Brightness**：0 / 32 / 64 / 96 / 128 / 160 / 192 / 224 / 255
4. **Speed**：0 / 32 / 64 / 96 / 128 / 160 / 192 / 224 / 255

菜单里还有：

- **Keyboard: …**：列出当前系统上所有兼容的 VIA raw HID 键盘，选一个控制
  （或选 **Auto-detect** 用第一个）
- **Preview all**：依次预览 Working → Asking → Done → Error
- **Reset defaults**：恢复默认（蓝色 Knight / 橙色呼吸 / 绿色呼吸 / 红色呼吸）

> Preview 和单个状态配置都会在预览约 1.2 秒后**立即恢复真实状态**：
> TUI 会触发一次刷新，服务端插件监听 `.opencode/kb-indicator.json` 和
> `.opencode/kb-indicator.refresh`，重新按当前会话状态切灯。

配置写入：

```text
.opencode/kb-indicator.json
```

内容形如（`device` 可选，`VID:PID` 或 `BUS:ADDR`；不填就是自动检测）：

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

服务端插件每次切状态时会调用 `kb_indicator.py state <busy|waiting|done|error>`，
读取这份配置，所以 TUI 改完不需要重启 OpenCode。选完某个状态后会立即预览一次。

也可以手动应用配置：

```bash
python3 kb_indicator.py state busy
python3 kb_indicator.py state waiting
python3 kb_indicator.py state done
python3 kb_indicator.py state error
```

### 查看兼容键盘

```bash
python3 kb_indicator.py list          # 人类可读列表
python3 kb_indicator.py list --json   # JSON（TUI/脚本用）
python3 kb_indicator.py list --udev   # 生成对应 VID 的 udev 规则
```

它扫描 `/sys/class/hidraw/*/report_descriptor`，识别 usage page
`0xFF60` / usage `0x61` 的 raw HID 接口，不需要预先知道 VID:PID。

程序会自动适配：

- 报告长度 **32 / 64 字节**
- channel `2`（rgblight）→ 自动回退到 `3`（rgb_matrix）
- 效果编号沿用 QMK rgblight 顺序（不同固件可能要手动改编号）

### 启用

插件放在项目的 `.opencode/plugins/` 下，OpenCode 会自动加载。保存文件后如果没生效：

```bash
opencode service restart
```

或者在 TUI 里执行 `/reload`。

可以用下面的命令确认插件已加载：

```bash
tail -n 5 /tmp/kb_indicator_plugin.log
```

看到 `setup start script=...` 和 `subscribing` 即可。也可以用：

```bash
opencode api get "/api/plugin?location%5Bdirectory%5D=$PWD"
```

在返回的插件列表里找 `"id":"kb-indicator"`。

> 插件通过 `python3` 调用同目录下的 `kb_indicator.py`。
> 如果 Python 或脚本路径不同，可以设置环境变量：
> `KB_INDICATOR_PYTHON`、`KB_INDICATOR_SCRIPT`。

### 备用方案：纯 Python 监听

不想用插件，也可以让 Python 自己轮询 OpenCode：

```bash
python3 kb_indicator.py watch
```

它每秒查询一次 OpenCode 的活跃会话、待回答表单、待授权请求和 MCP 状态：
MCP 出错就 `error`（红色），有提问/授权就 `waiting`（橙色），
有活跃会话就 `busy`（蓝色），全部空闲就 `done`（绿色）。
适合放在单独的终端或 systemd user service 里运行。

> 纯 Python `watch` 只能看到 MCP 错误；模型 token 重试（`session.retry.scheduled`）
> 这类事件由 OpenCode 插件实时捕获，所以推荐用插件。

如果不在项目目录里启动，用 `--directory` 指定项目路径：

```bash
python3 kb_indicator.py watch --directory "$PWD"
```

---

## 4. 协议细节

本程序只使用 VIA 自定义 RGB 命令（`channel = 2`，`qmk_rgblight`）：

```text
设置效果: [07 02 02 effect ...]
设置颜色: [07 02 04 hue sat ...]
设置亮度: [07 02 01 brightness ...]
设置速度: [07 02 03 speed ...]
保存    : [09 02 00 ...]
读取    : [08 02 value_id ...] -> 结果在 response[3]（颜色在 [3],[4]）
```

raw HID 参数：

| 项目 | 值 |
|---|---|
| 接口 | 1（usage page `0xFF60`, usage `0x61`） |
| OUT 端点 | `0x03` |
| IN 端点 | `0x82` |
| 报告长度 | 32 字节 |

固件里的效果编号：

- `20` = Knight 1（`knight1`）
- `21` = Knight 2（`knight2`）
- `2` = Breathing（`breath`）

QMK 的 HSV hue：`0` 红、`85` 绿、`170` 蓝。

> 4 键板的固件速度映射是 `1 + (speed >> 5)`，所以 `speed=0..31` 都是每 20 ms 走一步。
> `busy` 默认用 `speed=64`（每 20 ms 走 3 步），`waiting`/`done` 默认 `speed=64`。
> 想更快可以 `busy --speed 128`（每 20 ms 走 5 步），想更慢用 `busy --speed 0`。

---

## 5. 常见问题

### `USB 权限不足（Access denied）`

udev 规则没装或没重新插拔。执行：

```bash
sudo ./install_udev.sh
```

然后拔插键盘。安装后可以先用 `python3 kb_indicator.py status` 验证，
不需要 OpenCode。

### 插件在跑，但灯没反应

先手动执行一次，确认是 USB 权限还是插件问题：

```bash
python3 kb_indicator.py busy
python3 kb_indicator.py done
```

插件和 Python 的调用日志在：

```bash
tail -f /tmp/kb_indicator_plugin.log
```

正常应该能看到 `setup start`、`event session.execution.started`、
`run busy`，以及提问时的 `event form.created` / `run waiting`、
回答后的 `event form.replied` / `run busy` 等记录。
每次都会以 `python3 kb_indicator.py state <name>` 的形式调用 Python。
如果只有 `run busy exited 1`，通常是上面的 USB 权限问题。

### `未找到键盘`

- 先运行 `python3 kb_indicator.py list` 看有没有识别到；
- 没有的话运行 `python3 kb_indicator.py list --all`，列出系统所有 HID 设备及
  usage page/usage，确认键盘的 raw HID 接口是不是 `usage_page=0xff60 usage=0x61`；
- 确认刷的是带 VIA 的固件，不是 `OPENRGB_QMK=1` 的旧版；
- 如果同时接了多块板，用 `--device 1209:5525` 或 TUI 里的 **Keyboard** 菜单指定。

> Windows/macOS 上如果 hidapi 不返回 usage page，会自动逐个打开 HID 设备、
  读 report descriptor 来识别（`list` 默认开启探测，`--no-probe` 可关闭）。

### VIA / OpenRGB 同时打开时控制不灵

它们和本程序共用同一个 raw HID 接口，多个程序同时读会抢包。
使用指示灯时尽量关掉 VIA / OpenRGB 的实时刷新。

### 想恢复键盘原来的灯效

程序默认不保存。执行一次 `off` 或直接拔插键盘即可回到上次保存的状态。
如果之前用了 `--save`，可以在 VIA 灯光页重新设置并保存。

---

## 6. 搬到别的机器 / 别的键盘

整个项目是自包含的，路径都用相对路径，直接把
`kb_indicator/` 目录复制（或 git clone）过去即可，位置随意。

### 另一台 Linux 机器

```bash
# 1. 依赖（hidapi 为主，pyusb 可选）
python3 -m pip install -r requirements.txt

# 2. 如果 hidraw 权限不足，装 hidraw-only 规则（不是 USB 规则）
sudo ./install_udev.sh
# 拔插键盘

# 3. 验证
python3 kb_indicator.py status
```

插件在 `.opencode/plugins/kb-indicator/` 下，OpenCode 会自动加载；
配置 `.opencode/kb-indicator.json` 也会一起带过去。

### 别的键盘（不同 VID:PID）

不用预先知道 VID:PID，先列出来：

```bash
python3 kb_indicator.py list
python3 kb_indicator.py list --udev   # 生成对应 VID 的 udev 规则
```

指定设备有几种方式：

```bash
# 单次指定
python3 kb_indicator.py busy --device 1234:5678

# 或设置环境变量，让插件和 TUI 预览都用它
export KB_INDICATOR_DEVICE=1234:5678
```

或者直接在 TUI 的 **Keyboard** 菜单里选，会写进 `.opencode/kb-indicator.json`
的 `"device"` 字段。

前提是键盘的 raw HID 接口是 usage page `0xFF60` / usage `0x61`，
实现了 VIA 的 `0x07`/`0x08` RGB 命令。脚本已自动兼容：

- 32 / 64 字节报告
- channel `2` → `3` 回退

不同固件如果效果编号不同，可以改 `kb_indicator.py` 里的
`EFFECTS` / `DEFAULT_STATES`，或用 `apply --effect` 试出正确编号。

### Windows / macOS

用 `hidapi`（trezor/cython-hidapi，模块名 `hid`），在 Windows / macOS 上**免驱**：

- **Windows**：装好 HID 绑定后直接用系统 HID 驱动，不需要 Zadig，
  也不需要把接口换成 WinUSB。
- **macOS**：同样免驱；`python3 kb_indicator.py status` 直接可用。
- 两个平台都不需要 udev 规则；`python3 kb_indicator.py list` 也能自动发现键盘。
- 注意 Linux 相反：用 `hid`（apmorton），见上面「依赖」一节。

Windows 上如果 `import hid` 报 `Unable to load any of the following libraries: ... hidapi.dll`，
说明 apmorton 的 `hid` 包找不到原生 hidapi 库。推荐换用自带库的 `hidapi`：

```bash
python -m pip uninstall -y hid
python -m pip install hidapi      # 模块名同样是 hid，本程序两种绑定都兼容
```

> 两个包的模块名都叫 `hid`，**不能共存**：只要 `hid` 包目录在，
> `import hid` 就会优先加载它（即使 `hidapi` 也装了）。
> 所以必须先 `pip uninstall hid`，只留 `hidapi`。

本程序同时兼容：

- `hid`（apmorton/pyhidapi）：`hid.Device(path=...)`
- `hidapi`（trezor/cython-hidapi）：`hid.device().open_path(...)`，Windows 免额外 DLL

只有在 `--backend pyusb` 回退时才需要 libusb（Windows 上要 Zadig）。

### 让所有项目都能用（全局插件）

默认插件只对当前项目生效。想全局使用，把整个插件目录复制到：

```text
~/.config/opencode/local-plugins/kb-indicator/
```

然后在全局 `~/.config/opencode/opencode.jsonc` 里加：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["~/.config/opencode/local-plugins/kb-indicator"]
}
```

再设置脚本路径（因为脚本不一定和插件同目录）：

```bash
export KB_INDICATOR_SCRIPT=/path/to/kb_indicator.py
```

或者在插件目录里放一份 `kb_indicator.py`，让相对路径生效。
