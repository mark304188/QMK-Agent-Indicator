# opencode-qmk-agent-indicator

把 QMK/VIA 键盘变成 OpenCode 状态指示灯的 **纯 TypeScript npm 包**：
OpenCode 插件（server + TUI）与 VIA raw HID 上位机控制都在这个包里，
通过 `node-hid`（hidapi）直接访问键盘，**不需要 Python**。

| 状态 | 默认灯光 |
|---|---|
| 运行中 | 蓝色 Knight 1 |
| 等待提问 / 授权 | 橙色呼吸 |
| 完成 | 绿色呼吸 |
| 模型 / MCP API 错误 | 红色呼吸 |

## 结构

```text
src/
├── via.ts     VIA raw HID 传输（node-hid）
├── config.ts  配置读写 + 刷新信号
├── index.ts   服务端插件：OpenCode 事件 → 键盘状态
├── tui.ts     TUI 插件：/indicator 菜单
└── cli.ts     命令行上位机
package.json   exports: "." / "./tui" / "./via" / "./cli"
```

## 安装

```bash
npm install
```

`node-hid` 是 N-API 原生模块，Linux 下走 hidraw（需要权限，见下）；
Windows/macOS 使用系统 HID 驱动。

### Linux hidraw 权限

```bash
# /etc/udev/rules.d/99-qmk-agent-indicator.rules
KERNEL=="hidraw*", ATTRS{idVendor}=="1209", MODE="0660", GROUP="plugdev", TAG+="uaccess"
```

规则覆盖 pid.codes vendor `0x1209`；其他厂商按实际 VID 添加。装好后拔插键盘。

## 作为 OpenCode 插件

在 `opencode.jsonc` 里引用本地包：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["./opencode_plugin"]
}
```

或在项目 `.opencode/plugins/` 下放一个指向它的入口。

TUI 里执行命令面板 `QMK-Agent-Indicator: configure`，或斜杠命令 `/indicator`：

- 选择 **Working / Asking / Done / Error** 配置 Effect / Color / Brightness / Speed
- **Keyboard**：列出兼容的 VIA 键盘并选择（或 Auto-detect）
- **Preview all**：依次预览四种状态
- **Reset defaults**：恢复默认（保留所选设备）

配置写入 `<project>/.opencode/qmk-agent-indicator.json`。

## 命令行

```bash
npm run list                                  # 列出兼容键盘
npm run status                                # 读取当前灯光
node --experimental-strip-types src/cli.ts state busy
node --experimental-strip-types src/cli.ts apply --effect knight1 --color blue --speed 128
node --experimental-strip-types src/cli.ts busy|waiting|done|error|off
```

## 编程调用

```ts
import { listViaDevices, ViaKeyboard } from "opencode-qmk-agent-indicator/via"

for (const device of listViaDevices()) console.log(device.path)

const kb = await ViaKeyboard.open("1209:5525")   // 省略参数则自动选择
try {
  await kb.apply({ effect: 20, hue: 170, sat: 255, brightness: 128, speed: 64 })
  console.log(await kb.readState())
} finally {
  await kb.close()
}
```

## 说明

- 只使用 VIA 标准 RGB 命令（channel 2/3，value id 1–4），自动做
  channel `2 → 3` 回退。
- 识别 `usage page 0xFF60 / usage 0x61` 的 raw HID 接口。
- `node-hid` 需为目标运行时（OpenCode 的 Bun / Node）提供 N-API 支持。
- 配置与刷新协议与 Python 版一致，便于两者共存或迁移。

> 这是实验性打包：与仓库内 `.opencode/plugins/qmk-agent-indicator/`
> 的 Python 版功能等价，但完全由 TypeScript 实现。
