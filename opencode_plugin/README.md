# opencode-qmk-agent-indicator

OpenCode 插件：把 QMK/VIA 键盘变成 OpenCode 状态指示灯（server + TUI）。

**GitHub：<https://github.com/mark304188/QMK-Agent-Indicator>**

| 状态 | 默认灯光 |
|---|---|
| 运行中 | 蓝色 Knight 1 |
| 等待提问 / 授权 | 橙色呼吸 |
| 完成 | 绿色呼吸 |
| 模型 / MCP API 错误 | 红色呼吸 |

## 安装

```bash
# 在仓库根目录
./install.sh opencode           # 全局安装（所有项目）
./install.sh opencode --local   # 只装当前项目
```

全局安装会把插件放到
`~/.config/opencode/local-plugins/qmk-agent-indicator`，并写入
`~/.config/opencode/opencode.json`。

## 使用

命令面板 `QMK-Agent-Indicator: configure`，或斜杠命令 `/indicator`：

- 配置四种状态的 Effect / Color / Brightness / Speed
- Keyboard：选择 VIA 键盘（或自动检测）
- Preview all / Reset defaults

配置写入项目 `.opencode/qmk-agent-indicator.json`。

## 说明

- 纯 TypeScript，通过 `node-hid` 访问 `/dev/hidraw*`，不依赖 Python。
- Linux 需要 hidraw 权限，见仓库根目录 `install_udev.sh`。
- 完整文档：[仓库 README](https://github.com/mark304188/QMK-Agent-Indicator#readme)

License: MIT
