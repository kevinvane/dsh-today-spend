# 今日消耗（Today's spend）

[![npm](https://img.shields.io/npm/v/dsh-today-spend)](https://www.npmjs.com/package/dsh-today-spend)

在消息输入框下方显示今天（北京时间）在 DeepSeek Harness 中产生的模型调用估算费用。点击条带可展开面板，查看今日 / 7 天 / 本月 / 本会话 / 自定义范围的费用、每日柱状图、预算进度、会话排行、缓存与峰谷拆分及花费预测。

插件同时注册两个 Agent 工具：`today_spend`（今日，兼容旧版返回结构）和 `spend_report`（可按 `today` / `week` / `month` 查询）。

**今日消耗（浅色）**

<img src="docs/assets/preview-light-today-overview.png" alt="今日消耗面板（浅色）" width="720">

**近 7 天（深色）**

<img src="docs/assets/preview-dark-week-chart.png" alt="近 7 天消耗（深色）" width="720">

**本月与每日趋势（浅色）**

<img src="docs/assets/preview-light-month-trend.png" alt="本月消耗与每日趋势（浅色）" width="720">

**会话花费排行（深色）**

<img src="docs/assets/preview-dark-session-ranking.png" alt="会话花费排行（深色）" width="720">

## 功能亮点

- 今日、7 天、本月、本会话和自定义日期范围统计，带每日柱状图和上一周期环比
- 按用途、模型、会话和项目拆分；项目可下钻查看完整历史明细，会话显示标题与项目名，可查看明细或打开原会话
- 日 / 月预算进度与余量、日均可用额度、花费预测、近几个月预算趋势和超日预算天数
- 项目级今日 / 本月预算：在项目列表与项目明细查看预算进度，设置页按项目设置额度；达到警戒线、超预算或预测超支时单独提醒（复用全局警戒线、预测开关与免打扰时段）
- 缓存命中率与节省金额、高峰 / 空闲时段费用拆分及峰谷提示
- CSV / JSON 导出、文字报告复制、5 份滚动账本备份、时间戳故障副本上限清理与面板内恢复
- 可配置预算警戒线、单日消耗异常提醒与预测超支提醒（倍数、金额下限、回看有消费日数、预测开关可调），并支持按北京时间的免打扰时段（静默期间不丢失待发提醒，窗口结束后补发）
- 面板内「设置」可直接编辑全部 18 项配置（预算、项目预算、历史、提醒、免打扰、预测提醒、峰谷倍率、节假日、价格覆盖），支持逐项恢复继承与清除全部面板覆盖，保存后立即生效，无需手改 `cordis.patch.yml`
- 配置迁移：把面板覆盖导出为配置包 JSON（复制或下载），在其他 profile / 机器从本地文件或粘贴导入，先严格校验并逐字段预览差异，再以合并或替换模式一次性应用；配置包只含 18 项面板覆盖，不含账本、路径、profile 或 `cordis.patch.yml` 内容

## 安装与启用

要求 DeepSeek Harness `^0.3.0-rc.2 || ^0.4.0-rc.1`。本包通过根目录 `cordis.patch.yml` 自动注册插件行 `today-spend`，安装并启用后无需手动添加插件行。

已收录于 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 插件目录：[kevinvane/dsh-today-spend](https://awesome-dsh-plugin.com/p/kevinvane/dsh-today-spend/)。

### 从 npm 安装（推荐）

在 DSH Desktop 打开 **插件 → 添加插件**，输入包名 `dsh-today-spend` 即可安装；命令行等价于：

```bash
dsh plugin --profile web add dsh-today-spend
```

> npm 刚发布的版本 24 小时内可能被 pnpm 跳过，若装到的不是最新版，可写明确版本号：`dsh-today-spend@2.8.0`。

### 从 GitHub 源码安装

在 DSH Desktop 打开 **插件 → 添加插件**，输入以下地址，点击安装并启用：

```text
github:kevinvane/dsh-today-spend
```

也可以填写完整仓库地址 `https://github.com/kevinvane/dsh-today-spend`。命令行（`dsh web` 或自定义 profile）等价于：

```bash
dsh plugin --profile web add github:kevinvane/dsh-today-spend
```

> 桌面端 profile 由应用管理，请优先使用应用内「添加插件」；不要把 Desktop 插件装进 `web` profile。

### 从 GitHub Release 压缩包安装

下载或直接使用 Release 附件地址：

```text
https://github.com/kevinvane/dsh-today-spend/releases/download/v2.8.0/local-today-spend-2.8.0.tgz
```

在 **插件 → 添加插件** 中粘贴该地址，或执行：

```bash
dsh plugin --profile web add -w \
  "https://github.com/kevinvane/dsh-today-spend/releases/download/v2.8.0/local-today-spend-2.8.0.tgz"
```

也可以先下载 `local-today-spend-2.8.0.tgz`，再在「添加插件」中填写该文件的绝对路径。

### 启用后的效果

1. 重启或重新加载 profile 后，输入框下方会出现「今日消耗 ≈¥0.30」；首次启用会按 `historyDays` 从会话日志回填历史。
2. 点击条带展开面板；「刷新」可立即重算，条带每 30 秒自动更新，窗口重新获得焦点时也会更新。

### 本地开发

本机开发时，可在 profile 的 `package.json` 中以 `link:` 挂载工作区目录（本机桌面端当前即为此方式），或在「添加插件」中填写工作区的绝对路径。然后在 profile 的 `cordis.patch.yml` 中按需覆盖配置。

## 最小配置

以下配置也可直接在面板「⚙ 设置」中修改并保存（写入插件自己的配置文件，不会改写 `cordis.patch.yml`）；仍可在 profile 的 `cordis.patch.yml` 中按行 id 声明式覆盖。完整配置项见 [配置与计算口径](docs/CONFIGURATION.md)：

```yaml
- id: today-spend
  config:
    dailyBudgetCNY: 5       # 默认 5；0 隐藏今日预算
    monthlyBudgetCNY: 100   # 默认 100；0 隐藏本月预算
    historyDays: 35         # 默认 35，范围 31–365
    peakMultiplier: 2       # 高峰相对空闲的倍率，默认 2
    budgetWarnRatio: 0.8    # 预算警戒线，默认 0.8；1 始终为超预算阈值
    anomalyAlerts: true     # 设为 false 关闭异常提醒
    anomalyMultiplier: 3    # 异常倍数，默认 3
    anomalyMinCNY: 1        # 异常金额下限，默认 1；0 表示不设下限
    anomalyLookbackDays: 7  # 最近 N 个有消费日，默认 7（3–30）
    forecastAlerts: false   # 开启预测超支提醒（实际未达警戒线且预测将超预算时提醒）
    quietHoursEnabled: false # 开启北京时间免打扰时段
    quietHoursStart: '22:00' # 免打扰开始（含），默认 22:00
    quietHoursEnd: '08:00'   # 免打扰结束（不含），默认 08:00；起止相同表示全天
    projectBudgets: {}       # 按项目 key 设置的今日 / 本月预算，默认 {}；可在设置页按项目编辑
```

## 文档

- [使用说明](docs/USAGE.md)：面板视图、会话明细、导出、备份恢复、配置迁移、提醒与峰谷提示
- [配置与计算口径](docs/CONFIGURATION.md)：完整配置、价格与节假日规则、计量范围、账本存储和数据隐私
- [发布流程](docs/RELEASING.md)：维护者发布新版本的版本准备、校验、发布与失败处理
- [变更记录](CHANGELOG.md)

## 兼容性与开发

- `engines.dsh` 声明为 `^0.3.0-rc.2 || ^0.4.0-rc.1`；`today_spend` 保留旧版顶层字段（`totalCNY`、`totalTokens`、`models` 等）。
- 所有读取和写入都在本机完成；浏览器端只访问同源、需要登录态的 `/api/today-spend` 接口，不包含对话内容。
- `npm test` 运行测试，`npm run check` 做语法检查，`TZ=UTC npm test` 验证时间函数不依赖运行环境时区。
