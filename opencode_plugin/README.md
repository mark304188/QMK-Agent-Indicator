# opencode-qmk-agent-indicator

OpenCode 插件（server + TUI），把 QMK/VIA 键盘变成状态指示灯。
自带 VIA 控制层（`src/via.ts`，node-hid），不依赖 Python。

| 状态 | 默认灯光 |
|---|---|
| 运行中 | 蓝色 Knight 1 |
| 等待提问 / 授权 | 橙色呼吸 |
| 完成 | 绿色呼吸 |
| 模型 / MCP API 错误 | 红色呼吸 |

## 安装

在仓库根目录执行（默认全局安装，所有项目生效）：

```bash
./install.sh opencode
```

它会把插件复制到 `~/.config/opencode/local-plugins/qmk-agent-indicator`，
安装依赖，并把 `"./local-plugins/qmk-agent-indicator"` 写入全局
`~/.config/opencode/opencode.json`。

只给当前项目：

```bash
./install.sh opencode --local
```

会生成项目 `opencode.jsonc`（已 gitignore）。也可手动：

```bash
cp ../ts/src/{via,config}.ts src/
npm install
```

> 本地未发布的包不要写裸包名，OpenCode 会尝试从 npm registry 安装；
> 用本地路径引用。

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
src/index.ts   服务端：OpenCode 事件 → 状态 → src/via.ts
src/tui.ts     TUI：/indicator 菜单
src/via.ts     VIA raw HID 传输（node-hid）
src/config.ts  配置 + refresh
```

日志：`/tmp/qmk-agent-indicator.log`（`QMK_AGENT_INDICATOR_DEBUG_LOG` 可改）。
