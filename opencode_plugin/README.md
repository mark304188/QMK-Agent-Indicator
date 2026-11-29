# opencode-qmk-agent-indicator

OpenCode 插件（server + TUI），把 QMK/VIA 键盘变成状态指示灯。
VIA 控制层复用 `qmk-agent-indicator-ts`（`file:../ts`，node-hid）。

| 状态 | 默认灯光 |
|---|---|
| 运行中 | 蓝色 Knight 1 |
| 等待提问 / 授权 | 橙色呼吸 |
| 完成 | 绿色呼吸 |
| 模型 / MCP API 错误 | 红色呼吸 |

## 安装

```bash
cd ../ts && npm install
cd ../opencode_plugin && npm install
```

`opencode.jsonc`：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["./opencode_plugin"]
}
```

## 使用

命令面板 `QMK-Agent-Indicator: configure`，或 `/indicator`：

- Working / Asking / Done / Error：配置 Effect / Color / Brightness / Speed
- Keyboard：列出兼容 VIA 键盘并选择
- Preview all：依次预览四种状态
- Reset defaults：恢复默认（保留设备）

配置写入 `<project>/.opencode/qmk-agent-indicator.json`；
预览结束会写 `.opencode/qmk-agent-indicator.refresh` 让服务端恢复真实状态。

## 结构

```text
src/index.ts   服务端：OpenCode 事件 → 状态 → qmk-agent-indicator-ts/via
src/tui.ts     TUI：/indicator 菜单
```

日志：`/tmp/qmk-agent-indicator.log`（`QMK_AGENT_INDICATOR_DEBUG_LOG` 可改）。
