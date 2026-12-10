# 宝可梦对战 · Pokémon Battle（Dopame OS 迁移版）

一个在 Dopame OS 上运行的多窗口宝可梦对战应用：两个窗口以不同身份进入大厅、发起并接受挑战、双方选招由随包的 gen9（第九世代）引擎结算，还支持大厅聊天。

## 安装（预构建 acdev 应用包）

本目录是预构建的 acdev 应用包：`package.json` + `web/`（前端） + `backend/`（Bun 服务）。
评测机将其放入 Dopame OS 的 `~/.local/share/acde/packages/<id>/`，重启登录后在桌面/启动器即可看到应用图标，点击打开即用，无需手动建库、改配置或敲命令。前端、后端、依赖与静态资源已随包携带，不现场安装、不联网。

若要修改源码或自行构建，见下方「本地开发（git clone 后直接运行）」——那是源码仓库流程，与本包的安装方式不同。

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
- **总管可操作/可调用动作**：`acde.config.jsonc` 声明 10 个动作，`src/main.js` 用 `safeHandle()` + `actions.handle` 处理，覆盖核心功能 1–4 与清理（见第七、八章）。
- **大厅聊天**：所有窗口共享后端消息列表，发送后其他窗口可见。
- **四项新功能**：战斗记录导出、玩家名持久化、招式推荐助手、自动对战开关（见第六章）。
- **对战引擎随包**：原版 `pokemon-showdown` 引擎的 `dist/sim` 快照放在 `public/upstream/dist/sim/`，gen9 规则与招式表离线可用。
- **版本口径统一**：本地开发、CI 与随包 SDK 均使用官方稳定版 acdev 1.2.3（已用 `acdev sdk update` 对齐 `.acde-sdk`），无版本口径差异。
- **总管可操作**：大厅/对战页面使用原生控件与可读文案（见第七章）；另声明了一个打开第二窗口的总管动作，见第八章。

## 三、服务

无外部服务、无现场安装依赖。后端随应用一起启动，端口由 acdev 运行时管理。所有依赖在仓库内（含 `.acde-sdk` 与 `public/upstream/`），按 `acde.config.jsonc` 组装即可运行。

## 四、安装

### 4.1 评测机 / 正式安装

评测机用 Linux 版 acdev 按本仓库的 `acde.config.jsonc` 和文件结构现场组装（交付的是「配方」，不是本地打好的包）。安装完成并在 Dopame OS 桌面/启动器出现 **宝可梦对战 · Pokémon Battle** 图标后，点击打开即可使用，无需手动建库、改配置或敲命令。

### 4.2 本地开发（git clone 后直接运行）

适合把仓库 clone 到自己机器、改代码并用 `acdev dev` 本地预览；官方口径是 **Bun 1.4+、acdev CLI 1.2.3**。`bun install` 会从 npm 拉取一个依赖 `ts-chacha20`（`package.json` 中声明），其余依赖（含 `@acde/api`）已随仓库提供。

```bash
# 1) 环境：先装 Bun 1.4+（https://bun.sh），再装 acdev CLI 1.2.3
curl -fsSL https://dl.0x00.community/acdev/install.sh | sh -s -- --version 1.2.3

# 2) 拉仓库并安装依赖
git clone https://github.com/0x00-Migration/app-pokemon-showdown-KAPIDAWANG.git
cd app-pokemon-showdown-KAPIDAWANG
bun install

# 3) 自检并运行（改代码会自动刷新）
acdev doctor          # 检查 acdev/运行时/项目依赖是否就绪，按提示修复
acdev check           # 校验清单：应输出 ok: pokemon-showdown, app
acdev dev             # 启动本地 Dopame 会话，按终端提示打开两个应用窗口
```

前置：随包 `public/upstream/dist/sim/` 已包含 gen9 对战引擎快照，本地运行**不需要**联网或另装 Pokémon Showdown。两个窗口用「打开第二个窗口 🪟」按钮或 `acdev action pokemon-showdown open_second_window '{}'` 打开，按「五、核心功能怎么验」操作即可。

## 五、核心功能怎么验（评测 Agent 照着点）

> 前提：在干净 Dopame OS 上只安装本应用。第 1–4 条都需要**两个独立应用窗口**（见下方「打开第二个窗口」）。多开由 `multiple: true` 声明，并已在 Dopame guest 中实测两个窗口并存。

打开第二个窗口（两种方式）：
1. **UI 按钮**：在第一个窗口的选角界面点「打开第二个窗口 🪟」按钮（`src/main.js` 调用 `acde:open` 的 `open(..., { newWindow: true })`），第二个窗口随即出现。
2. 评测 Agent 可靠入口：`acdev action pokemon-showdown open_second_window '{}' --session vm`（`acde.config.jsonc` 已声明该动作，`src/main.js` 用 `actions.handle` 实现，与按钮共用同一逻辑）。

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

对局结束后（出现胜负结果），点「返回大厅 🏛」按钮 → **预期结果**：两个窗口都回到大厅界面，且各自的训练家名字/角色保持不变，可继续下一局或聊天。

### 4. 大厅聊天，对方能看到

1. 在任一窗口的大厅输入框（「输入消息，回车发送…」）输入 `你好 Bob`，点「发送」（或回车）。

**预期结果**：另一个窗口的大厅消息列表出现该消息（发送方与接收方都可见），无需刷新。

## 六、新功能（Dopame OS 版新增，4 项）

> 双窗口图形对战、gen9 引擎随包、大厅聊天属于核心功能（见第五章），不计入新功能加分。以下 4 项是本次新增 Bonus 功能。

### 1. 战斗记录导出

- **用途**：对战中一键把当前战斗记录导出为本地文本文件，便于复盘或分享。按钮「导出战斗记录」位于对战面板。
- **干净环境验证步骤**：按第五章第 1–3 条打完一个回合 → 在对战面板点「导出战斗记录」按钮 → **看到**浏览器下载 `battle-<玩家id>.txt`，文件内容与屏幕下方的「📜 战斗记录」逐行一致（含回合、双方出招与伤害）。

### 2. 玩家名持久化

- **用途**：把最近使用的 {名字, 角色} 同时保存到 localStorage（原有 sessionStorage 行为不变），关闭窗口再打开时可继续选用上次的名字。名字以「最近的名字」快捷按钮（chip）形式显示在输入框下方，点一下即填入，输入框内光标可自由移动修改。
- **干净环境验证步骤**：在「训练家名字」输入框填 `Alice` 并进入大厅 → 完全关闭该窗口 → 重新打开应用 → **看到**输入框自动预填 `Alice`，且输入框下方出现「最近的名字：Alice」快捷按钮；在输入框中间点击/按方向键 → **看到**光标可在任意位置移动修改；点快捷按钮 → **看到**名字被填入输入框。

### 3. 招式推荐助手

- **用途**：根据属性克制表、招式威力与类型，从当前可用招式中给出中文推荐提示（如「推荐：水电炮（克制火属性）」）。**只提示，不自动出招**。
- **干净环境验证步骤**：按第五章第 1–2 条让 Pikachu 对战 Charizard → 进入对战面板点「推荐招式」按钮 → **看到**提示行出现「推荐：十万伏特（克制火属性）」之类的中文建议；随后仍可手动点击任意招式按钮正常出招（功能 3 不受影响）。

### 4. 自动对战开关

- **用途**：勾选「自动出招」后，每当轮到本方出招且本回合尚未提交时，自动选择第一个非禁用招式出招；关闭后行为与原来完全一致。内置「本回合是否已提交」守卫（按回合号 + request 签名去重），不会同回合重复出招。
- **干净环境验证步骤**：两个窗口都进入对战并勾选「自动出招」→ 不再点击任何招式按钮 → **看到**双方回合持续自动推进约 30 秒直至分出胜负；取消勾选「自动出招」后 → **看到**自动出招停止，必须手动点击招式才会出招。

## 七、总管能操作（+10）

页面控件均使用原生元素并带可读名称，状态变化以文字呈现，便于在 guest 中按语义树读取和操作（名称须与下方语义树逐字一致）：

- 输入框（placeholder / aria-label）：「训练家名字」「输入消息，回车发送…」；新功能输入框带 aria-label「训练家名字（可用最近保存的名字）」。
- 按钮：「进入大厅 ⚔」「挑战」「接受」「拒绝」「退出大厅」「发送」「返回大厅 🏛」（对局结束后出现，点击回到大厅并保留身份），招式按钮为各招式名；新功能按钮「推荐招式」「导出战斗记录」，复选框「自动出招」。
- 大厅列表显示玩家名与状态，对战界面显示双方血量（HP/MP）、招式按钮与结算日志；新功能提示行「招式推荐提示」。

> **为什么用 Actions 验证 +10**：据 FAQ Q16–Q22，第三方应用运行在独立进程，总管屏幕工具未必能读取其控件，因此「总管能操作」这一加分项以 Actions 为准。`acde.config.jsonc` 的 `actions` 数组声明的动作就是总管的操作入口（在 `src/main.js` 中由 `safeHandle()` 注册 `actions.handle()` 实现），每条动作对应一项核心功能：
>
> | 核心功能 | 对应总管动作 |
> |---|---|
> | 功能 1：两窗口以不同名字进入大厅 | `open_second_window`、`join_as`、`get_lobby` |
> | 功能 2：挑战 → 接受/拒绝 | `send_challenge`、`accept_challenge`、`reject_challenge`、`get_lobby` |
> | 功能 3：选招 → 回合结算 | `get_battle_state`、`choose_move` |
> | 功能 4：大厅聊天 | `send_chat`、`get_lobby` |
> | 清理（可选） | `leave_lobby` |
>
> 每项动作均同时保留第五章的语义化 UI 操作路径；动作可在 `--session` 指定的窗口上直接操作，不依赖屏幕读取。完整的参数、测试数据和预期结果见第八章。

## 八、总管能调用（+15）

`acde.config.jsonc` 的 `actions` 数组声明了 **10 个动作**，`src/main.js` 的 `safeHandle()` 为每个动作注册 `actions.handle(name, …)`。动作作用于 `--session` 选中的窗口；两个窗口用两个不同 session 调用即可完成双人对战全流程。

> 说明：`open_second_window` 内部调用 `acde:open` 的 `open('pokemon-showdown', { kind: 'open-second-window' }, { newWindow: true, size: [1100, 760] })`；其余动作直接通过同源 HTTP API（`pid()` 会话 ID）操作，页面 handlers 可直接 fetch，无需 token 机制。

### 动作一览表（9 个核心动作 + 1 个可选清理动作）

| 动作名 | 对应核心功能 | 测试数据（JSON） | 预期结果（做什么 → 看到什么） | guest 自测命令 |
|---|---|---|---|---|
| `open_second_window` | 功能 1 前提 | `{}` | 调用 → 出现第二个「宝可梦对战」窗口 | `acdev action pokemon-showdown open_second_window '{}' --session vm` |
| `join_as` | 功能 1 | 窗口1 `{"name":"Alice","avatar":"pikachu"}`；窗口2 `{"name":"Bob","avatar":"charizard"}` | 每窗口调用 → 各自进入大厅，显示自己的名字，双方出现在大厅列表 | `acdev action pokemon-showdown join_as '{"name":"Alice","avatar":"pikachu"}' --session vm` |
| `get_lobby` | 功能 1/2/4 | `{}` | 调用 → 返回 `players` 含 Alice 与 Bob，`chat` 为消息数组 | `acdev action pokemon-showdown get_lobby '{}' --session vm` |
| `send_challenge` | 功能 2 | 窗口1 `{"to":"Bob"}` | Alice 窗口调用 → Bob 窗口出现「Alice 向你发起挑战」对话框 | `acdev action pokemon-showdown send_challenge '{"to":"Bob"}' --session vm` |
| `accept_challenge` | 功能 2 | 窗口2 `{}` | Bob 窗口调用 → 两窗口都进入对战面板，显示双方名字与角色 | `acdev action pokemon-showdown accept_challenge '{}' --session vm` |
| `reject_challenge`（可选） | 功能 2 | 窗口2 `{}` | 有待接受挑战时调用 → 挑战取消，双方仍在大厅 | `acdev action pokemon-showdown reject_challenge '{}' --session vm` |
| `get_battle_state` | 功能 3 | `{}` | 调用 → 返回 `matched:true`、`turn`、`moves` 数组、`logs`、`me`、`foe` | `acdev action pokemon-showdown get_battle_state '{}' --session vm` |
| `choose_move` | 功能 3 | `{"move":"Thunderbolt"}`（或 `{"move":"1"}`） | 调用 → 提交招式，双方 HP/MP 与结算日志按引擎变化 | `acdev action pokemon-showdown choose_move '{"move":"Thunderbolt"}' --session vm` |
| `send_chat` | 功能 4 | 窗口1 `{"text":"你好 Bob"}` | Alice 窗口调用 → 两窗口大厅消息列表都出现「Alice：你好 Bob」 | `acdev action pokemon-showdown send_chat '{"text":"你好 Bob"}' --session vm` |
| `leave_lobby`（可选） | 清理 | `{}` | 调用 → 该窗口回到选角界面，玩家从大厅移除 | `acdev action pokemon-showdown leave_lobby '{}' --session vm` |

### 端到端自测顺序（两个 session = 两个窗口）

1. `open_second_window`（窗口1）→ 出现第二窗口。
2. 窗口1 `join_as {"name":"Alice","avatar":"pikachu"}`；窗口2 `join_as {"name":"Bob","avatar":"charizard"}` → 两个大厅互见。
3. 窗口1 `get_lobby` → `players` 含两人。
4. 窗口1 `send_challenge {"to":"Bob"}` → Bob 见挑战框。
5. 窗口2 `accept_challenge {}` → 双方进入对战。
6. 任一窗口 `get_battle_state {}` → 返回 `moves` 数组。
7. 窗口1 `choose_move {"move":"Thunderbolt"}`、窗口2 `choose_move {"move":"Flamethrower"}` → HP/MP 变化，日志出现双方出招。
8. 回大厅后窗口1 `send_chat {"text":"你好 Bob"}` → 两窗口都显示聊天。
9. 结束用 `leave_lobby {}` 清理。（所有第 1–4 项核心功能均可纯靠动作完成，无需点击 UI。）

## 九、AI 工具

开发过程中使用 DeepSeek Harness（AI 编程助手）完成 Dopame OS 适配、UI 重画与本文档编写；应用运行时不调用任何外部 AI 接口。

## 十、已知问题与边界

- 对战引擎流与临时计时器保存在后端进程内存，关闭应用后正在进行的对局不保留；联机状态（玩家/挑战/聊天/命令/日志/回合请求）保存在两窗口共享的 SQLite（`ps.sqlite`），这是面向核心功能验证的轻量实现，不是原 Pokémon Showdown 的完整账号/排位系统。
- 多窗口与联机依赖 Dopame OS 允许同时打开两个应用实例（`multiple: true`）；已在 Dopame guest 中实测两个窗口并存并跑通挑战/对战/聊天，若评测机平台不允许新窗口，相关核心功能无法完成。
- 引擎快照固定为随包的 gen9 规则，不含原项目全部世代与自定义规则。
- 按 acdev 1.2.3（官方稳定版）要求使用随包 SDK（`.acde-sdk`）与 Bun 后端，不使用 V8 原生插件。

## 验收记录（Dopame guest 实测，2026-12-10）

> 以下来自真实 Dopame OS guest 的逐条 UI 实操（每项目独立全新 overlay，只装本应用）；证据为 `acdev inspect` 语义树 / 截图 / `acdev action` 返回 JSON。本地自测不等同主办方按 main 截止版重新打包的最终验收。

### 核心功能 4/4 通过

| # | 核心功能 | 结果 | guest 语义树证据 |
|---|---|---|---|
| 1 | 两窗口用不同名字进入 | 通过 | `pokemon-showdown#1`（Alice/皮卡丘）与 `#2`（Bob/喷火龙）；两边在线玩家列表互见对方 +「挑战」按钮 |
| 2 | 一方发起随机对战，另一方接受 | 通过 | Alice 点「挑战」→ Bob 出现「Alice 向你发起对战挑战！」+「接受」→ 双方进入 `回合 1`，血量 297/297 与 211/211 |
| 3 | 双方选招式，回合正确结算 | 通过 | Bob 喷射火焰 + Alice 十万伏特 → 双方进入 `回合 2`；Alice HP 211→10、Bob HP 297→37，MP 20→16，两边一致；日志「—— 第 1 回合 —— p2a: Charizard 使用了 喷射火焰… p1a: Pikachu 使用了 十万伏特…」 |
| 4 | 大厅聊天两边都收到 | 通过 | Alice 发 `Hello from Alice!`，Bob 窗口未刷新即出现 `Alice：` + 该消息 |

`console --level errors` 为 no console entries。
判定：完整打包（随包 backend，port 8000）、独立运行、功能完整（4/4）。未验证/边界：总管加分未在 guest 中由 Dopame 总管实际按清单调用/操作，只做了 `acdev action` 与 UI 语义验证。
