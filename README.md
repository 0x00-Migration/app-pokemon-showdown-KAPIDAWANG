# 宝可梦对战 · Pokémon Battle（Dopame OS 迁移版）

一个在 Dopame OS 上运行的多窗口宝可梦对战应用：两个窗口以不同身份进入大厅、发起并接受挑战、双方选招由随包的 gen9（第九世代）引擎结算，还支持大厅聊天。

## 一、原项目信息

| 项目 | 值 |
|---|---|
| 比赛清单 id | `pokemon-showdown`（B 档，基础分 20，难度星级 6） |
| 原项目 | Pokémon Showdown |
| 上游地址 | https://github.com/smogon/pokemon-showdown |
| 本仓库 | https://github.com/0x00-Migration/app-pokemon-showdown-KAPIDAWANG |
| 原项目许可证 | MIT，Copyright (c) 2011-2026 Guangcong Luo and other contributors（见 [LICENSE](./LICENSE)，保留原署名与许可声明） |
| 固定版本口径 | 随包 `public/upstream/dist/sim/` 中的 `pokemon-showdown` 引擎快照，以 `gen9customgame` 规则开局——本仓库的引擎依赖以该固定快照为准，不随运行时升级 |

本交付是为 Dopame OS 重新实现的轻量版本：前端是原生 HTML + JavaScript（`index.html` / `src/main.js` / `src/style.css`），后端是 Bun 服务（`server.ts`），复用 Pokémon Showdown 原版对战引擎（`public/upstream/dist/sim/`）。联机状态（玩家、挑战、聊天、命令、日志、回合请求）保存在两个窗口后端共享的 SQLite 数据库（应用私有目录下的 `ps.sqlite`，经 acdev 的共享存储绑定跨窗口可见），对战引擎流只在接收挑战的 host 进程中运行。不依赖外部数据库、账号服务或第三方存储。

## 二、改了什么（相对原项目）

- **单页应用 + 内置后端**：`index.html` + `src/main.js` + `server.ts`。所有代码、静态资源都在仓库里，用相对路径，无 `C:\...` 绝对路径。
- **从终端 UI 改成图形对战界面**：选角色 → 大厅 → 对战三个界面；每个角色一套 gen9 可用配置，等级统一 100，体力由种族值决定。
- **双窗口联机**：`multiple: true` 允许同时打开两个应用窗口；后端按 `player` 会话 ID 区分双方，联机状态写入共享 SQLite， challenges/出招命令跨窗口可见，支持一方挑战、另一方接受、双方各自出招。
- **总管可操作动作**：`acde.config.jsonc` 声明 `open_second_window` 动作，`src/main.js` 用 `actions.handle` 处理，可由 `acdev action pokemon-showdown open_second_window '{}'` 可靠打开第二窗口（见第八、九章）。
- **大厅聊天**：所有窗口共享后端消息列表，发送后其他窗口可见。
- **对战引擎随包**：原版 `pokemon-showdown` 引擎的 `dist/sim` 快照放在 `public/upstream/dist/sim/`，gen9 规则与招式表离线可用。
- **版本口径统一**：本地开发、CI 与随包 SDK 均使用官方稳定版 acdev 1.2.3（已用 `acdev sdk update` 对齐 `.acde-sdk`），无版本口径差异。
- **总管可操作**：大厅/对战页面使用原生控件与可读文案（见第七章）；另声明了一个打开第二窗口的总管动作，见第八章。

## 三、服务

无外部服务、无现场安装依赖。后端随应用一起启动，端口由 acdev 运行时管理。所有依赖在仓库内（含 `.acde-sdk` 与 `public/upstream/`），按 `acde.config.jsonc` 组装即可运行。

## 四、安装

评测机用 Linux 版 acdev 按本仓库的 `acde.config.jsonc` 和文件结构现场组装（交付的是「配方」，不是本地打好的包）。安装完成并在 Dopame OS 桌面/启动器出现 **宝可梦对战 · Pokémon Battle** 图标后，点击打开即可使用，无需手动建库、改配置或敲命令。

## 五、核心功能怎么验（评测 Agent 照着点）

> 前提：在干净 Dopame OS 上只安装本应用。第 1–4 条都需要**两个独立应用窗口**（见下方「打开第二个窗口」）。多开由 `multiple: true` 声明，并已在 Dopame guest 中实测两个窗口并存。

打开第二个窗口（二选一）：
1. 评测 Agent 可靠入口：`acdev action pokemon-showdown open_second_window '{}' --session vm`（`acde.config.jsonc` 已声明该动作，`src/main.js` 用 `actions.handle` 实现）。
2. 手工入口：在 Dopame OS 中从启动器再次点击「宝可梦对战」打开第二个实例。

两个窗口进入大厅后会分配不同的玩家会话 ID，联机状态写在共享 SQLite 中，因此能互相看到并发起挑战；若平台不允许多开，本应用的核心功能 1–4 无法完成。

### 1. 两个窗口用不同名字进入大厅

1. 打开第一个窗口，在「训练家名字」输入框填 `Alice`，点「进入大厅 ⚔」。
2. 打开第二个窗口（见上），在「训练家名字」输入框填 `Bob`，点「进入大厅 ⚔」。

**预期结果**：两个窗口都进入大厅，各自显示自己的名字（如「大厅 · Alice」「大厅 · Bob」），大厅列表里能看到两个玩家。

### 2. 一方挑战另一方，另一方接受

1. 在 Alice 窗口的大厅列表里找到 `Bob`，点其「挑战」按钮。
2. 在 Bob 窗口看到「Alice 向你发起挑战」，点「接受」。

**预期结果**：两窗口都进入对战界面，显示双方玩家名与角色；挑战关系在任一方窗口都能看到。

### 3. 双方选招，回合结算正确显示

1. 在对战界面，Alice 在招式按钮中点选一个招式（如「十万伏特」）提交。
2. Bob 同样在招式按钮中点选一个招式提交。

**预期结果**：双方都看到本回合的结算日志（每回合日志只出现一次），双方宝可梦血量（HP）与蓝条（MP）按引擎结算变化；一方先出招时另一方能看到「对手已出招」提示。

### 4. 大厅聊天，对方能看到

1. 在任一窗口的大厅输入框（「输入消息，回车发送…」）输入 `你好 Bob`，点「发送」（或回车）。

**预期结果**：另一个窗口的大厅消息列表出现该消息（发送方与接收方都可见），无需刷新。

## 六、新功能（Dopame OS 版新增/适配）

| 功能 | 用途 | 怎么验 |
|---|---|---|
| 双窗口图形对战 | 原项目是终端/网页客户端，本版在 Dopame OS 上以两个独立应用窗口实现本地联机 | 见第 1–2 条 |
| gen9 引擎随包 | 原版 `dist/sim` 快照离线可用，不联网 | 见第 3 条，断网仍可结算 |
| 大厅聊天 | 原版多人聊天需服务器，本版内置轻量聊天 | 见第 4 条 |

## 七、总管能操作

页面控件均使用原生元素并带可读名称，状态变化以文字呈现，便于在 guest 中按语义树读取和操作：

- 输入框（placeholder）：「训练家名字」「输入消息，回车发送…」。
- 按钮：「进入大厅 ⚔」「挑战」「接受」「拒绝」「退出大厅」「发送」，招式按钮为各招式名。
- 大厅列表显示玩家名与状态，对战界面显示双方血量（HP/MP）、招式按钮与结算日志。

> 说明：第三方应用运行在独立进程，总管屏幕工具未必能读取其控件，因此「总管能操作」这一加分项需要 Actions 支撑。本版本声明了 `open_second_window` 动作（见第八章），其余核心功能仍可按第五章的语义化 UI 操作。

## 八、总管能调用

本应用声明了一个总管动作：

| 动作 | 用途 | 调用方式 | 参数 |
|---|---|---|---|
| `open_second_window` | 打开第二个应用窗口，用于本地双人对战 | `acdev action pokemon-showdown open_second_window '{}'` | 无 |

`acde.config.jsonc` 的 `actions` 中声明该动作，`src/main.js` 用 `actions.handle('open_second_window', …)` 处理，内部调用 `acde:open` 的 `open('pokemon-showdown', { kind: 'open-second-window' }, { newWindow: true, size: [1100, 760] })`。该动作已在 Dopame guest 中实测可打开第二窗口。其余第 1–4 条核心功能通过页面语义化控件操作，不依赖动作调用。

## 九、AI 工具

开发过程中使用 DeepSeek Harness（AI 编程助手）完成 Dopame OS 适配、UI 重画与本文档编写；应用运行时不调用任何外部 AI 接口。

## 十、已知问题与边界

- 对战引擎流与临时计时器保存在后端进程内存，关闭应用后正在进行的对局不保留；联机状态（玩家/挑战/聊天/命令/日志/回合请求）保存在两窗口共享的 SQLite（`ps.sqlite`），这是面向核心功能验证的轻量实现，不是原 Pokémon Showdown 的完整账号/排位系统。
- 多窗口与联机依赖 Dopame OS 允许同时打开两个应用实例（`multiple: true`）；已在 Dopame guest 中实测两个窗口并存并跑通挑战/对战/聊天，若评测机平台不允许新窗口，相关核心功能无法完成。
- 引擎快照固定为随包的 gen9 规则，不含原项目全部世代与自定义规则。
- 按 acdev 1.2.3（官方稳定版）要求使用随包 SDK（`.acde-sdk`）与 Bun 后端，不使用 V8 原生插件。
