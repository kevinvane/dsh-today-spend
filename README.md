# 今日消耗（Today's spend）

在消息输入框下方显示今天（北京时间）在 DeepSeek Harness 中产生的模型调用估算费用。点击条带可展开面板，查看今日 / 7 天 / 本月 / 本会话 / 自定义范围的费用、每日柱状图、预算进度、会话排行、缓存与峰谷拆分及花费预测。

插件同时注册两个 Agent 工具：`today_spend`（今日，兼容旧版返回结构）和 `spend_report`（可按 `today` / `week` / `month` 查询）。

![今日消耗面板预览](docs/assets/preview.png)

## 功能亮点

- 今日、7 天、本月、本会话和自定义日期范围统计，带每日柱状图和上一周期环比
- 按用途、模型和会话拆分；会话显示标题与项目名，可查看明细或打开原会话
- 日 / 月预算进度、花费预测、近几个月预算趋势和超日预算天数
- 缓存命中率与节省金额、高峰 / 空闲时段费用拆分及峰谷提示
- CSV / JSON 导出、文字报告复制、5 份滚动账本备份与面板内恢复
- 日 / 月预算提醒与单日消耗异常升高提醒

## 安装与启用

1. 在 DSH profile 中安装并启用 `@local/today-spend`（本包通过根目录 `cordis.patch.yml` 声明插件行 `today-spend`）。
2. 重启或重新加载 profile 后，输入框下方会出现「今日消耗 ≈¥0.30」；首次启用会按 `historyDays` 从会话日志回填历史。
3. 点击条带展开面板；「刷新」可立即重算，条带每 30 秒自动更新，窗口重新获得焦点时也会更新。

## 最小配置

在 profile 的 `cordis.patch.yml` 中按行 id 覆盖即可，完整配置项见 [配置与计算口径](docs/CONFIGURATION.md)：

```yaml
- id: today-spend
  config:
    dailyBudgetCNY: 5       # 默认 5；0 隐藏今日预算
    monthlyBudgetCNY: 100   # 默认 100；0 隐藏本月预算
    historyDays: 35         # 默认 35，范围 31–365
    peakMultiplier: 2       # 高峰相对空闲的倍率，默认 2
```

## 文档

- [使用说明](docs/USAGE.md)：面板视图、会话明细、导出、备份恢复、提醒与峰谷提示
- [配置与计算口径](docs/CONFIGURATION.md)：完整配置、价格与节假日规则、计量范围、账本存储和数据隐私
- [变更记录](CHANGELOG.md)

## 兼容性与开发

- `engines.dsh` 声明为 `^0.3.0-rc.2`；`today_spend` 保留旧版顶层字段（`totalCNY`、`totalTokens`、`models` 等）。
- 所有读取和写入都在本机完成；浏览器端只访问同源、需要登录态的 `/api/today-spend` 接口，不包含对话内容。
- `npm test` 运行测试，`npm run check` 做语法检查，`TZ=UTC npm test` 验证时间函数不依赖运行环境时区。
