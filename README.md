# dsh-cost-meter

DeepSeek Harness（DSH）插件：按 DeepSeek 官方人民币定价与 token 用量计算每条回答和整个会话的费用，并把搜索 API 的按次费用也计入。

## 功能

- **每条回答**：每个已完成的回合在操作行之前显示 `本轮费用 ¥x.xxxx`；该轮发生搜索时追加 `· 含搜索 N 次 ¥x`；
- **整个会话**：输入框下方统计栏显示会话累计费用，点开可看按模型、按工具 API 的明细；
- **搜索提供方切换**：插件页「费用计量」里可一键把 DSH 的 `web` 搜索提供方切到 **DeepSeek Search API（按次计费）** / **旧版搜索（按 token 计费）** / **自动**；
- **价目表自动刷新**：插件加载时从官方中文定价页的 Markdown 自动抓取最新单价（含 Search/Fetch API 按次价格），失败时回退内置价目表。

## 兼容性

- 最后验证的 DSH 版本：**`0.3.0-rc.2`**（桌面应用 44.11.5，2026-12-14，Windows 桌面端，profile `desktop`）。
- `package.json` 声明 `engines.dsh: ^0.3.0-rc.2`；DSH 0.2.x 会被拒绝加载。
- 无第三方运行时依赖、无构建步骤；只依赖 DSH 自带的 `@deepseek-ai/schemastery`（peer）。

## 安装

### 从 Git 安装（不需要 npm 账号）

仓库根目录就是插件包。在目标电脑上，三选一：

1. **界面**：DSH → 插件 → 添加插件 → 输入
   `github:<你的用户名>/dsh-cost-meter`（或 `https://github.com/<你的用户名>/dsh-cost-meter`，可加 `#v0.3.0` 固定版本）；
2. **让 agent 执行**：
   ```text
   plugin_manager action=install_bundle target="github:<你的用户名>/dsh-cost-meter#v0.3.0"
   ```
3. **Web profile 命令行**：
   ```sh
   dsh plugin --profile web add github:<你的用户名>/dsh-cost-meter
   ```
   桌面端 `desktop` profile 由 App 独占，不接受命令行，请用界面或 agent。

安装后**刷新页面**（`Ctrl+R`）。首次使用建议在 插件 → 费用计量 → 「DSH 搜索提供方」里点 **Search API（按次计费）**。

### 从本地目录安装

1. 解压/克隆到固定目录（不要移动，本地安装是指向该目录的链接）；
2. DSH → 插件 → 添加插件 → 选择该目录，或让 agent 执行 `plugin_manager action=install_bundle target=<绝对路径>`。

### 更新

推送新提交/新 tag 后，用同一 spec 重新安装（建议带 `#vX.Y.Z` tag 固定版本）；必要时先在插件页移除再安装。

## 配置

插件页 → 费用计量 → 配置：

| 字段 | 默认 | 含义 |
|---|---|---|
| `autoRefreshPrices` | `true` | 加载时从官方定价页抓取最新价目表 |
| `pricingUrl` | 官方中文定价页 Markdown 地址 | 价目表来源 |
| `prices` | `{}` | 按模型手动覆盖单价（元/百万 token：`miss` / `hit` / `output`） |
| `searchPricePerRequest` | `-1` | 搜索按次价格；`-1` 跟随官方页面（当前 ¥0.005/次 = 5 元/1000 次），非负数手动覆盖 |
| `fetchPricePerRequest` | `0` | 抓取按次价格；本地抓取免费为 `0`；改用 DeepSeek Fetch API 时填 `0.005`，或 `-1` 跟随官方页面 |
| `holidays` | `{}` | 按年份补充法定节假日 `[[月, 起, 止], …]` |

`autoRefreshPrices` 打开时，模型单价与 Search/Fetch 按次价格随官方页面刷新；拉取失败回退内置价目表并告警。改完配置保存后插件自动重载；也可在插件页禁用再启用手动刷新。

## 计价规则

- **模型 token**：按北京时间判断高峰（周一至周五 09:00–12:00、14:00–18:00，不含中国法定节假日），其余时段单价减半；内置 2026、2027 年国务院放假安排；
- **工具 API**：Search API 每次成功请求 ¥0.005（失败不计）；`web_fetch` 默认本地 HTTP 抓取免费；
- **币种**：人民币（官方中文定价页口径）；
- **当前官方价（2026-12）**：`deepseek-flash` 高峰未命中输入 2 / 命中输入 0.04 / 输出 8 元每百万 token；`deepseek-v4-pro` 9 / 0.30 / 27 元。

## 已知限制

- **历史旧版 Messages 搜索无法显示工具调用费用**：旧版搜索是独立模型调用，按 token 计费，但 DSH 日志只记录请求（`web/deepseek-search-llm-request`）不记录 usage，插件只能把它计入「旧版搜索（无用量）」的计数，金额无法补算。切换为 Search API 之后的新搜索按次精确计入。
- 标题生成（`session/title-llm-request`）同理：独立模型调用，无 usage，计入「未计量」计数。
- 只定价价目表里列出的模型；其他模型累计为「未定价 token」。
- 金额为估算，对账以 DeepSeek 平台账单为准。
- 插件配置和搜索提供方设置按机器各自保存，不随仓库分发。

## 文档

详细说明见 [docs/DETAIL.md](docs/DETAIL.md)。
