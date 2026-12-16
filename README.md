# 今日消耗（Today's spend）

在消息输入框下方显示今天（北京时间）在 DeepSeek Harness 中产生的模型调用估算费用。点击条带可展开面板：切换 **今日 / 7 天 / 本月**，查看每日柱状图、按用途/模型/会话的拆分、日/月预算进度、缓存命中与峰谷拆分、花费预测，以及估算说明。

插件同时注册两个 Agent 工具：`today_spend`（今日，兼容旧版返回结构）和 `spend_report`（可按 `today` / `week` / `month` 查询）。

## 使用

1. 安装并启用后，输入框下方会出现「今日消耗 ≈¥0.30」；金额会随用量变化，预算到达 80% / 100% 时数字变色。
2. 点击条带展开面板：
   - **今日 / 7 天 / 本月** 切换范围；
   - 查看今日预算、本月预算进度条，以及按当前速度推算的今日/本月预计花费；
   - 7 天/本月视图显示每日柱状图；
   - 按用途（对话、压缩摘要、自动审查、标题生成等）、模型和会话拆分；
   - 缓存命中率、缓存节省金额，以及高峰/空闲时段的费用拆分；
   - 高峰时段会提示距离恢复空闲价的时间；面板底部显示最近一次模型调用的估算金额。
3. 点面板里的「刷新」立即重新计算；条带每 30 秒自动更新，窗口重新获得焦点时也会更新。

## 计量范围

- **会话内调用**：读取所有会话日志里的 `assistant/message` 与 `compaction/summary` 事件 usage；fork 继承来的事件不会重复计算。
- **会话外调用**：通过 Host 的 `llm/stream` 监听记录自动审查（`auto-review`）、标题生成（`session-title`）、时间线报告（`timeline-report`）等不写入会话日志的模型调用。
- **历史回填**：首次启用时按 `historyDays`（默认 35 天）从会话日志回填；之后只处理新增事件，账本持久化，重启不丢。
- **覆盖说明**：会话外调用从 v2 首次启用时刻（面板中的「自 YYYY/M/D 起计入」）开始计入；升级前的会话外调用无法补回。未形成 `assistant/message` 的失败请求可能未计入。
- **会话归因**：用量会按会话累计 tokens 和金额，面板显示花费最高的 5 个会话。升级前已有的账本只有会话计数、没有会话级 tokens，因此这部分历史不会出现在会话排行里。

## 计算口径

- **日期边界**：北京时间（UTC+8）自然日。
- **单价**：DeepSeek 官方价格页（2026-10 核对）的人民币/百万 tokens 价格。空闲价为基准，高峰时段（北京时间周一至周五 09:00–12:00、14:00–18:00，不含中国法定节假日）为 2 倍：

  | 模型 | 缓存命中输入（空闲/高峰） | 缓存未命中输入（空闲/高峰） | 输出（空闲/高峰） |
  | --- | --- | --- | --- |
  | `deepseek-flash` | ¥0.02 / ¥0.04 | ¥1 / ¥2 | ¥4 / ¥8 |
  | `deepseek-v4-pro` | ¥0.15 / ¥0.30 | ¥4.5 / ¥9 | ¥13.5 / ¥27 |

- 历史桶保存 tokens 而非固定金额，因此修改价格配置后会按新价格重新估算历史。
- **缓存节省**：按「同样的缓存命中 tokens 若按未命中价计费」与实付金额的差额估算，峰谷倍率同时计入。
- **花费预测**：今日按已过时长（至少按 5% 计）线性外推，本月按已过天数外推；只用于预警，不是账单。
- **已知限制**：中国法定节假日没有自动识别；图片、搜索/抓取等非模型费用不计入；没有价格配置的模型只统计 tokens，金额显示「—」。

## 配置

在 profile 的 `cordis.patch.yml` 中按行 id 覆盖：

```yaml
- id: today-spend
  config:
    dailyBudgetCNY: 5       # 0 隐藏今日预算
    monthlyBudgetCNY: 100   # 0 隐藏本月预算
    historyDays: 35         # 最小 31，最大 365
    peakMultiplier: 2
    prices:
      deepseek-flash:
        cacheHit: 0.02
        cacheMiss: 1
        output: 4
      # 也可按 provider/model 覆盖
      deepseek-official/deepseek-flash:
        output: 4
      my-custom-model:
        cacheHit: 0.1
        cacheMiss: 2
        cacheWrite: 2
        output: 6
```

价格表默认包含 `deepseek-flash` 和 `deepseek-v4-pro`，并把 `deepseek-chat`、`deepseek-v4-flash` 等旧名称映射到 `deepseek-flash`。新增模型时可直接写模型 id 或 `provider/model`。

## 账本存储

- 路径：`$DSH_HOME/storages/today-spend/ledger-<profile>.json`（默认 `~/.dsh/storages/today-spend/ledger-desktop.json`）。
- 内容为按日期、模型、用途、高峰/空闲分桶的 token 用量，以及每个会话的读取游标；不含对话正文。
- 删除该文件会重建会话内历史，但会丢失已记录的会话外调用（自动审查、标题生成等）；下次启动会重新开始计入。
- 增加 `historyDays` 时会从会话日志重建历史部分，同时保留会话外调用记录。

## 数据与隐私

- 所有读取和写入都在本机完成；插件不发起任何网络请求，也不向外部发送数据。
- 浏览器端只访问同源、需要登录态的 `/api/today-spend`，返回聚合后的金额、tokens 和预算信息，不包含对话内容。

## 兼容性

- `engines.dsh` 声明为 `^0.3.0-rc.2`（当前运行版本）。
- `today_spend` 保留旧版顶层字段（`totalCNY`、`totalTokens`、`models` 等），旧客户端或脚本可继续读取。
