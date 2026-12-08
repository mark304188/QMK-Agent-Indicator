# QMK 状态指示灯 / QMK Agent Indicator

把一块支持 VIA 的 QMK 键盘变成 AI agent 的物理状态灯。本插件是**独立网页版**，
也是纯前端插件：四种 agent 状态在 DSH 网页前端已经可见，插件在浏览器里观察
这些状态，并通过 **WebHID（VIA raw HID 协议）** 直接驱动键盘灯效——与
usevia.app 同一套线上协议，不需要 Host 侧做任何事。

> 通用 npm 包 `qmk-agent-indicator` 的 `install dsh` 安装的是 Host 版：
> DSH Host 事件 → 共享状态机 → node-hid。它与本网页版互不依赖，
> 不要同时驱动同一把键盘。

Port of <https://github.com/mark304188/QMK-Agent-Indicator> (OpenCode plugin) to the
DeepSeek Harness web GUI, with the same state machine, defaults and priority rules.

## 状态映射 / States

| 状态 | 灯效（默认） | 触发条件（网页端可见） |
| --- | --- | --- |
| 运行中 busy | Knight 1 · 蓝色 | 任一会话正在运行（`running`） |
| 等待提问 waiting | 呼吸 · 橙色 | 有授权请求或提问等待你回答 |
| 已完成 done | 呼吸 · 绿色 | 没有会话在运行 |
| 错误 error | 呼吸 · 红色 | 会话报错（保持 30 秒后自动衰减） |

优先级 `error > waiting > busy > done`，与 OpenCode 版完全一致；
错误在会话重新开跑时清除，状态不变时不重复下发（避免动画重启）。

## 拓扑 / Topology

```
user (Chrome) ──HTTP──▶ host ── dsh web UI（状态已可见）
   │
   └─WebHID (VIA 0xFF60/0x61)──▶ QMK 键盘（接在 user 端）
```

## 使用 / Setup

1. 浏览器要求：Chrome / Edge，且页面为 `localhost` 或有效 HTTPS（WebHID 安全要求，
   本插件不处理也不需要处理）。
2. 键盘要求：QMK 固件已开启 VIA 与 RGB 灯效（rgblight 或 rgb_matrix）。
3. 打开设置 → 「QMK 状态指示灯」→ **配对键盘**，在浏览器弹窗里选中键盘并授权。
   授权按浏览器/域名记忆，之后刷新页面会自动重连，无需再次授权。
4. 侧栏底部（设置按钮旁）会出现状态圆点：圆点颜色即当前状态；点击可连接/断开。

## 配置 / Configuration

- 每个状态可配置：灯效（12 种）、颜色（9 种 + 自定义色相）、亮度、速度（9 档）。
- **预览**：临时下发该状态灯效 1.2 秒后恢复真实状态；**全部预览**依次演示四种状态。
- **恢复默认**：还原四种状态的出厂配置（不影响已选键盘）。
- 配置保存在浏览器 `localStorage`；键盘选择与 OpenCode 版一致使用 `VID:PID`，
  「自动检测」取第一个已授权的 VIA 键盘。

## 协议细节 / Protocol

32 字节报告（usage page `0xFF60` / usage `0x61`），写命令 `0x07`、读 `0x08`、
保存 `0x09`；通道 2（rgblight）失败自动回退通道 3（rgb_matrix）。下发顺序为
亮度 → 速度 → 颜色 → 灯效（灯效最后写，动画从第 0 相位重新开始），与
`ts/src/via.ts` 的实现一致。

## 已知限制 / Limitations

- WebHID 授权按「浏览器 + 域名」记忆；换浏览器、换域名（如从 localhost 换到
  局域网 IP）需要重新配对。
- 键盘被其他页面/应用独占时连接会失败，断开对方后重试即可。
- VIA 需要键盘固件启用 raw HID；无法连接时请先在 usevia.app 里确认键盘可用。
