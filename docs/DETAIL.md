# 费用计量（dsh-cost-meter）

## 适用版本

- **最后更新并验证的 DSH 版本：`0.3.0-rc.2`**（桌面应用 44.11.5，2026-12-14，Windows 桌面端，profile `desktop`）。
- 插件只使用会话投影与两个客户端插槽（`conversation.composer.dock`、`conversation.chat.turnTail`）以及 `plugins.item` 设置卡；`package.json` 用 `engines.dsh: ^0.3.0-rc.2` 声明支持的 DSH 版本。DSH 插槽或投影契约变化时可能需要适配。

## 它显示什么

- **每条回答**：每个已完成的回合，在操作行之前显示 `本轮费用 ¥x.xxxx`；该轮发生搜索时追加 `· 含搜索 N 次 ¥x`；
- **整个会话**：输入框下方统计栏显示会话累计费用，点开可看按模型、按工具 API 的明细。

## 配置项（插件页 → 本插件 → 配置）

| 字段 | 默认值 | 含义 |
|---|---|---|
| `autoRefreshPrices` | `true` | 插件加载时从官方定价页拉取最新价目表 |
| `pricingUrl` | 官方中文定价页的 Markdown 地址 | 价目表来源；默认 `https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md` |
| `prices` | `{}` | 按模型覆盖单价（元/百万 token），如 `{ "deepseek-flash": { "miss": 2, "hit": 0.04, "output": 8 } }` |
| `searchPricePerRequest` | `-1` | 搜索按次价格；`-1` 表示跟随官方页面（当前 5 元/1000 次 = ¥0.005），非负数则手动覆盖 |
| `fetchPricePerRequest` | `0` | 抓取按次价格；默认本地抓取免费；改用 DeepSeek Fetch API 时填 `0.005`，填 `-1` 则跟随官方页面 |
| `holidays` | `{}` | 按年份补充法定节假日，`[[月, 起, 止], …]` |

### 搜索提供方（插件页一键切换）

插件页的「费用计量」条目里有一个 **DSH 搜索提供方** 开关，三个按钮：

- **Search API（按次计费）**：写入 DSH `web` 配置的 `searchProvider: deepseek-search-api`；
- **旧版搜索（按 token 计费）**：写入 `deepseek-official`；
- **自动**：清除该覆盖，回到 DSH 的默认选择。

保存后立即对下一次搜索生效。它写的就是 DSH「网页搜索与获取」页同一字段（设置服务校验 revision）。

插件**不再提供**单独的"计价口径"配置：每次搜索是否按次收费由调用现场判断——同一次搜索期间出现旧版搜索请求（`web/deepseek-search-llm-request`）就按旧版处理（不按次收费），否则按 Search API 计费。因此卡片切到哪个提供方，计价都会自动跟随，不会重复或漏算。

### 价目表自动获取

启用 `autoRefreshPrices` 时，插件在每次加载时请求 `pricingUrl` 并解析官方 Markdown 表格，取**高峰时段**的人民币单价（空闲价按官方规则为高峰的一半），同时读取 Search/Fetch API 的按次价格；`searchPricePerRequest: -1` 时使用抓取到的按次价格。拉取失败时回退到内置价目表并在日志中告警。

修改配置或想手动刷新时：在插件页把本插件**禁用再启用**即可重新拉取；或直接改 `prices` 覆盖。

当前这台机器的 DSH 已切换为 `deepseek-search-api`（profile 的 `web` 行；抓取保持本地 `http`）。

## 已知限制：历史旧版搜索无法显示工具调用费用

旧版 Messages 搜索的计费方式不是按次，而是**一次独立的模型调用**，按 token 计费。DSH 的会话日志只记录这次调用的请求（`web/deepseek-search-llm-request`），**没有记录这次调用的 usage**。

因此：

- 切换搜索提供方之前发生的搜索，**无法在"本轮费用"里显示其费用**，插件只能把它们计入"旧版搜索（无用量）"的计数；
- 平台账单里这部分 token 是真实扣费的（例如 2026-12-09 15:00–18:00 约 ¥4.25），但本地日志没有任何字段能反推其 token 数；
- 该限制只影响历史数据；切换后的 Search API 搜索按次计费，金额可精确到分。

标题生成（`session/title-llm-request`）同理：属于独立模型调用，计入"未计量"计数，不计金额。

## 计价规则

- 模型 token：按北京时间判断高峰（周一至周五 09:00–12:00、14:00–18:00，不含中国法定节假日），其余时段单价减半；内置 2026、2027 年节假日表，后续年份可用 `holidays` 配置补充；
- 工具 API：Search API 每次成功请求 ¥0.005；失败请求不计；抓取默认本地 HTTP 免费；
- 币种：人民币（官方中文定价页口径）。

## 语言

客户端文案已接入 DSH 的 locale 服务：插件注册 `dsh-cost-meter` 命名空间（中/英字典），跟随 DSH 界面语言切换即时更新；locale 服务缺席时按 `<html lang>` 回退。

## 安装/分享

打包目录内文件即可（无依赖、无构建）：

1. 解压到固定目录；
2. DSH → 插件 → 添加插件 → 选择该目录；
3. 刷新页面；
4. 如需精确搜索计费，把 DSH 的搜索提供方设为 DeepSeek Search API。
