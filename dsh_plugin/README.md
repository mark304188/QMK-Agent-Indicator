# dsh-qmk-agent-indicator

DeepSeek Harness（DSH）网页插件：纯前端，通过浏览器 WebHID 直连 QMK/VIA
键盘，把 DSH 的会话状态显示为键盘灯。

这是**独立网页版**。通用 npm 包里的 `qmk-agent-indicator install dsh`
安装的是 Host 版（node-hid + 共享状态机）；两套实现不要同时驱动同一把
键盘，按场景选一个即可。

**GitHub：<https://github.com/mark304188/QMK-Agent-Indicator>**

> **WebHID 限制**：浏览器只在安全上下文暴露 `navigator.hid`，
> 页面必须是 `https://` 或 `http://localhost` / `http://127.0.0.1`。
> 通过局域网 IP 的普通 `http://`（或非安全页面）打开 DSH 时，
> 插件无法连接键盘。

| 状态 | 默认灯光 |
|---|---|
| 运行中 | 蓝色 Knight 1 |
| 等待提问 / 授权 | 橙色呼吸 |
| 完成 | 绿色呼吸 |
| 会话错误 | 红色呼吸 |

## 安装

DSH 插件管理器 → 安装本地路径 `dsh_plugin/`。

它是 npm 包 `dsh-qmk-agent-indicator`，以 symlink 方式安装；
修改 `client.js` 后刷新页面即可，无需构建。

## 使用

在 DSH 设置页找到 **QMK Agent Indicator**：

- 选择 VIA 键盘（或自动检测）
- 配置四种状态的颜色、亮度、光效、速度
- Preview / Preview all / Reset defaults

配置保存在浏览器 localStorage：
`qmk-agent-indicator.config.v1`，字段与
`.opencode/qmk-agent-indicator.json` 一致。

## 测试

```bash
cd dsh_plugin
npm install
npm test
```

文档：`docs/DETAIL.md`。

License: MIT
