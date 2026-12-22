# 配置与计算口径

## 配置

在 profile 的 `cordis.patch.yml` 中按行 id 覆盖：

```yaml
- id: today-spend
  config:
    dailyBudgetCNY: 5       # 0 隐藏今日预算
    monthlyBudgetCNY: 100   # 0 隐藏本月预算
    historyDays: 35         # 最小 31，最大 365
    budgetWarnRatio: 0.8    # 预算警戒线，0 < ratio < 1；1 始终为超预算阈值
    anomalyAlerts: true     # 显式 false 关闭异常提醒
    anomalyMultiplier: 3    # 今日金额 ≥ 倍数 × 近期有消费日中位数
    anomalyMinCNY: 1        # 异常提醒金额下限；0 表示不设下限
    anomalyLookbackDays: 7  # 最近 N 个有消费日，整数 3–30
    peakMultiplier: 2
    holidayCalendar: true   # 默认使用内置 2025–2027 节假日日历；false 时只用下面的列表
    holidays:               # 额外假日（高峰时段不生效）；可覆盖内置调休日
      - '2026-10-01'
      - '2026-10-02'
    makeupWorkdays:         # 额外调休上班日（按工作日计高峰）；可覆盖内置假日
      - '2026-10-10'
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

### 配置项

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `dailyBudgetCNY` | `5` | 今日预算（人民币）。设为 `0` 或 `null` 隐藏今日预算。 |
| `monthlyBudgetCNY` | `100` | 本月预算（人民币）。设为 `0` 或 `null` 隐藏本月预算。 |
| `historyDays` | `35` | 历史保留天数，不足 31 按 31 处理，超过 365 按 365 处理；非法值回退默认。 |
| `peakMultiplier` | `2` | 高峰时段相对空闲价的倍率，只接受有限正数；非法值回退 `2`。 |
| `holidayCalendar` | `true` | 是否以内置 2025–2027 年节假日与调休日历为基底；`false` 时只使用配置列表。 |
| `holidays` | `[]` | 额外的空闲日列表，格式 `YYYY-MM-DD`。 |
| `makeupWorkdays` | `[]` | 额外的调休上班日列表，格式 `YYYY-MM-DD`，按工作日判定高峰。 |
| `prices` | 内置价格表 | 按模型 id 或 `provider/model` 覆盖单价（人民币/百万 tokens）。 |
| `budgetWarnRatio` | `0.8` | 预算警戒线；仅接受有限数字且 `0 < ratio < 1`，达到该比例触发预算警戒通知与警告色；`1` 始终为超预算阈值。 |
| `anomalyAlerts` | `true` | 仅显式 `false` 关闭；关闭后不检测、不发送异常提醒，快照 `alerts.anomaly.enabled = false`。 |
| `anomalyMultiplier` | `3` | 有限数字且 `> 1`；今日金额 ≥ 倍数 × 最近 N 个有消费日中位数时触发。 |
| `anomalyMinCNY` | `1` | 有限数字且 `>= 0`；今日金额的绝对下限，`0` 表示不设金额下限。 |
| `anomalyLookbackDays` | `7` | 整数且 `3–30`；取今日之前**最近 N 个有消费日**（过滤零消费日后从最新往前取 N 天）的中位数，仍要求至少 3 个有消费日。不是「最近 N 个自然日」。 |

非法或缺失的提醒配置会静默回退默认值，不抛出、不中断插件加载。生效口径会写入快照与工具结果的 `alerts` 字段（`{ budgetWarnRatio, anomaly: { enabled, multiplier, minCNY, lookbackDays } }`）；工具页脚只在非默认配置时追加实际提醒口径，默认配置下页脚与既有输出逐字一致。

### 价格表与模型映射

默认价格表包含 `deepseek-flash` 和 `deepseek-v4-pro`。旧名称 `deepseek-chat`、`deepseek-v4-flash`、`deepseek-v4-flash-vision-exp`、`deepseek-v4.1-flash`、`deepseek-v4.1-flash-1017` 映射到 `deepseek-flash`，`deepseek-v4-pro-0813` 映射到 `deepseek-v4-pro`。

- 新增模型时可直接写模型 id 或 `provider/model`；`provider/model` 优先于裸模型 id，裸模型 id 优先于别名。
- 价格覆盖分两步解析：先应用所有裸模型 id / 别名的覆盖（只从内置默认价或别名默认价派生，不读取同批其他覆盖），再应用 `provider/model` 限定覆盖（基价取已定稿的裸模型价）；同一组配置不受键书写顺序影响。
- 覆盖某项价格时，缺失字段依次回退到基础价（裸模型 / 别名）或 `0`。缓存写入价格 `cacheWrite` 依次取显式 `cacheWrite` → 显式 `cacheMiss` → 基础价的 `cacheWrite`；只覆盖 `cacheMiss` 时 `cacheWrite` 会随 `cacheMiss` 变化，显式 `cacheWrite` 始终优先。
- 历史桶保存 tokens 与高峰/空闲标记而非固定金额，因此修改价格配置或 `peakMultiplier` 后会按新配置重新估算历史；修改节假日日历只影响之后写入的桶。

### 节假日与调休

- `holidays` / `makeupWorkdays` 只接受合法的 `YYYY-MM-DD`；格式不对或日期不存在（如 `2026-02-30`、`2026-04-31`）的项会被忽略。
- 内置日历覆盖 2025–2027 年，合并顺序是「内置为基底，配置增量覆盖」：`holidays` 中的日期会成为空闲日，并从内置调休集合移除；`makeupWorkdays` 中的日期会按工作日判定高峰，并从内置假日集合移除。
- 同一天同时出现在两个列表时，以 `makeupWorkdays` 为准。
- 需要完全自定义时设置 `holidayCalendar: false`，此时只使用配置列表，行为回到 v2.1.0。
- 峰谷判定发生在写入账本时，所以修改日历只影响之后的调用，不会重算已写入的历史桶（删除账本重新回填除外）。

## 计量范围

- **会话内调用**：读取所有会话日志里的 `assistant/message` 与 `compaction/summary` 事件 usage；fork 继承来的事件不会重复计算。
- **会话外调用**：通过 Host 的 `llm/stream` 监听记录自动审查（`auto-review`）、标题生成（`session-title`）、时间线报告（`timeline-report`）等不写入会话日志的模型调用。
- **历史回填**：首次启用时按 `historyDays`（默认 35 天）从会话日志回填；之后只处理新增事件，账本持久化，重启不丢。
- **覆盖说明**：会话外调用从 v2 首次启用时刻（面板中的「自 YYYY-MM-DD 起计入」）开始计入；升级前的会话外调用无法补回。未形成 `assistant/message` 的失败请求可能未计入。
- **会话归因**：用量会按会话累计 tokens 和金额，面板显示花费最高的 5 个会话，导出包含全部会话。点击会话行可查看该会话的明细。标题与项目名只从本机会话查询服务读取并缓存在内存中，不写入账本；无标题时回退到 ID，无 `cwd` 时不显示项目。升级前已有的账本可能只有会话计数、没有会话级 tokens，因此这部分历史不会出现在会话排行、本会话视图、会话明细和全量导出里；新产生的用量不受影响。
- **项目归因**：项目身份来自会话 `cwd`。Host 用纯字符串规范化路径后取 `canonicalCwd` 的 UTF-8 SHA-256 前 12 位十六进制作为稳定 key，仅缓存 `sessionId → { key, name }` 于内存，不写入账本。路径规范化统一 `\` 为 `/`、折叠重复分隔符、去掉末尾分隔符、仅将 Windows 盘符统一小写；不解析符号链接、不访问文件系统、不对相对路径调用 `path.resolve`，因此不依赖进程工作目录，也不会自动合并不同路径的同名目录。根路径显示为 `/`、Windows 盘符根显示为 `C:`、UNC 根保留 `//server/share`。

## 计算口径

- **日期边界**：北京时间（UTC+8）自然日。
- **单价**：DeepSeek 官方价格页（2026-12 核对）的人民币/百万 tokens 价格。空闲价为基准，高峰时段（北京时间周一至周五 09:00–12:00、14:00–18:00；已内置 2025–2027 年法定节假日与调休，可用 `holidays` / `makeupWorkdays` 覆盖）为 2 倍：

  | 模型 | 缓存命中输入（空闲/高峰） | 缓存未命中输入（空闲/高峰） | 输出（空闲/高峰） |
  | --- | --- | --- | --- |
  | `deepseek-flash` | ¥0.02 / ¥0.04 | ¥1 / ¥2 | ¥4 / ¥8 |
  | `deepseek-v4-pro` | ¥0.15 / ¥0.30 | ¥4.5 / ¥9 | ¥13.5 / ¥27 |

- **缓存节省**：按「同样的缓存命中 tokens 若按未命中价计费」与实付金额的差额估算，峰谷倍率同时计入。
- **缓存命中率**：缓存命中 tokens ÷（输入 tokens + 缓存命中 tokens + 缓存写入 tokens），与 DeepSeek `TokenUsage` 三个输入桶互不重叠的口径一致；工具文本中的总量与分项（输入、缓存命中、缓存写入、输出）以带千位分隔的精确整数展示，分项显示值之和等于显示的总 tokens（峰谷与未定价等汇总行仍用 K/M 紧凑展示）。
- **花费预测**：今日按已过时长（至少按 5% 计）线性外推，本月按已过天数外推；只用于预警，不是账单。
- **自定义范围**：只统计保留窗口（`historyDays`，默认 35 天）内的日期，超出部分自动收缩并提示；未来日期不能应用。环比使用紧邻的等长上一周期，上期不足时显示「—」。
- **预算余量**：`budgets.daily` / `budgets.monthly` 在 `limitCNY`、`spentCNY`、`ratio` 之外始终提供 `remainingCNY`（预算 > 0 时为 `round6(max(0, limit - spent))`，预算为 0 时为 0）与 `overCNY`（预算 > 0 时为 `round6(max(0, spent - limit))`，预算为 0 时为 0）。`budgets.monthly` 还始终提供 `remainingDays`（含今天，`daysInMonth - dayOfMonth + 1`，按北京时间自然日与闰年计算，范围 1–31）和 `dailyAllowanceCNY`（预算 > 0 且剩余额度 > 0 时为 `round6(remainingCNY / remainingDays)`，否则为 0）。恰好用完时 `remainingCNY` 与 `overCNY` 均为 0，`dailyAllowanceCNY` 为 0；`ratio` 保持 `spent / limit` 且不截断。
- **项目聚合**：每个范围的 `projects` 只按范围内每条会话级用量归集已知项目，累加金额、tokens、调用次数与去重会话数。未归属桶按残差闭合（范围总额减去已知项目之和，金额、tokens、调用次数、会话数四项分别闭合），包含缺失 `cwd` / 元数据尚未加载、旧账本缺少 `sessionUsage`、以及无 `sessionId` 的会话外调用；无会话 ID 的调用只计入金额 / tokens / 调用次数，不虚增会话数。未归属条目的 `key` / `name` 为 `null`，仅在任一数值非 0 时出现并固定排在最后；项目按金额、tokens 降序与 key 升序排列。只统计保留窗口内数据，元数据暂不可用时先归入未归属，下一次刷新自动补全。
- **峰谷判定时间基准**：DeepSeek 官方价格页（2026-12 核对，<https://api-docs.deepseek.com/zh-cn/quick_start/pricing/>）只规定高峰时段为北京时间周一至周五（不含法定节假日）09:00–12:00、14:00–18:00，未说明跨时段请求按请求开始、完成还是其他时刻判定，也未给出账单级判定说明。本插件按来源时间戳近似：会话内事件使用 `assistant/message` / `compaction/summary` 事件自身的 `time`；会话外 `llm/stream` 调用使用流开始时间（`Date.now()`），而非 usage 返回或流结束时间。跨时段请求可能被整体归入单一时段，面板与工具结果为估算，不是官方账单；在官方明确口径前不切换基准，也不重算历史桶。
- **月度趋势**：按北京时间自然月汇总保留窗口内最多近 6 个月；月初早于保留窗口时标记为部分月份。历史月份统一按当前 `dailyBudgetCNY` 统计超日预算天数，日预算为 0 时不统计；日均 = 月内金额 / 月内可用天数。
- **异常提醒**：取今日之前**最近 `anomalyLookbackDays`（默认 7）个有消费日**（`day < 今日` 且 `totalCNY > 0`，零消费日不占额度，按日期升序取最后 N 天）的中位数，至少需要 3 个有消费日；今日金额 ≥ `anomalyMultiplier`（默认 3）× 中位数且 ≥ `anomalyMinCNY`（默认 ¥1；`0` 表示不设下限）时提醒。日预算已达 `budgetWarnRatio`（默认 80%）时抑制，让位给预算提醒；`anomalyAlerts: false` 时完全关闭。每天最多一次，仅基于日级总额，不定位到具体调用。例如 `anomalyLookbackDays: 7` 下，若今日之前 10 天中有 5 天消费、中间夹着零消费日，只取其中最近 5 个有消费日（不足 7 个）；若最近 7 个有消费日为 `[1, 1, 1, 1, 1, 1, 10]`，中位数为 1。
- **已知限制**：内置节假日日历只覆盖 2025–2027 年，之后需要随版本更新；图片、搜索/抓取等非模型费用不计入；没有价格配置的模型只统计 tokens，金额显示「—」；升级前的历史账本缺少会话级 tokens 或 `sessionUsage` 时，本会话视图、会话明细、项目明细和全量导出只覆盖升级后记录的部分，旧桶用量在项目聚合里全部归入未归属，不猜测项目；不同路径写法（如大小写差异或符号链接）可能成为不同项目，同名目录不会自动合并。

## 账本存储

- 路径：`$DSH_HOME/storages/today-spend/ledger-<profile>.json`（`DSH_HOME` 缺省回退 `~/.dsh`，profile 取自当前 profile 上下文，回退 `DSH_PROFILE` 或 `default`；例如桌面端 profile 为 `desktop` 时是 `~/.dsh/storages/today-spend/ledger-desktop.json`）。
- 内容为按日期、模型、用途、高峰/空闲分桶的 token 用量，每个会话的读取游标和会话级 tokens；不含对话正文。
- 每次成功启动会把当前账本复制为 `.bak`，并把旧备份依次轮换到 `.bak.1` … `.bak.4`，最多保留 5 份。写入备份时先写临时文件再重命名，避免留下半份备份。备份列表与恢复只接受 `bak`、`bak.1` … `bak.4`；`bak.01`、`bak.5` 等非规范 generation 会被拒绝。
- 读到无法解析或版本不支持的文件时，会先原样保留为 `<ledger>.<原因>.<时间戳>.bak`，再依次尝试 `.bak`、`.bak.1` … `.bak.4` 恢复；恢复成功后立即写回主账本并继续增量扫描。所有备份都不可用时才以空账本启动，不会直接覆盖原文件。v1 账本会自动迁移到 v2；迁移时把旧桶缺失的 `purpose` 按 `assistant`、缺失的 `peak` 按 `false` 补齐元数据，不改变 tokens 或金额，因此之后增大 `historyDays` 重建会话历史时不会保留旧桶并重复计数。
- 账本存在但读取失败时（例如路径是目录或权限不足），会先改名保留为 `<ledger>.read-failed.<时间戳>.bak`；连改名都失败时进入只读模式，本次运行不再写入，避免用空账本覆盖原文件。
- 本插件生成的时间戳副本（原因限定为 `pre-restore`、`invalid-json`、`read-failed`、`unsupported-*`，格式为 `<ledger>.<原因>.<ISO 时间戳>.bak`）只保留最新 10 份，其余在创建备份或启动加载时清理；主账本、滚动 `.bak` 系列、其他账本的文件及不符合该格式的文件不会被清理。恢复失败时已生成的 `pre-restore` 副本仍留在目录中，可人工取用。
- 会话日志扫描每 10 分钟在后台增量执行一次；读取失败的会话不会推进游标，下一轮会自动重试，不需要重启插件。上一轮尚未结束时跳过本轮。已不在会话列表中且保留窗口内已无该会话用量的旧游标会被回收；仍有用量的游标保留到用量滚出保留窗口，避免会话重新出现时重复计数。
- 面板的「账本备份」列出 `.bak` … `.bak.4`；恢复前先把当前账本复制为 `<ledger>.pre-restore.<时间戳>.bak`，再原子替换主账本，恢复成功后后台重新扫描会话日志。
- 删除该文件会重建会话内历史，但会丢失已记录的会话外调用（自动审查、标题生成等）；下次启动会重新开始计入。
- 增加 `historyDays` 时会从会话日志重建历史部分，同时保留会话外调用记录。

## 数据与隐私

- 所有读取和写入都在本机完成；插件不发起任何网络请求，也不向外部发送数据。
- 浏览器端只访问同源、需要登录态的 `/api/today-spend`（以及 `/api/today-spend/backups`、`/api/today-spend/backups/restore`），返回聚合后的金额、tokens、预算信息、会话标题/项目名等显示元数据和备份元数据，不包含对话内容；恢复接口只接受 `bak` / `bak.1` … `bak.4` 白名单，不接收文件路径。
- 会话标题与工作目录名只从本机会话查询服务读取，缓存在 Host 内存并随同源快照返回浏览器用于显示，不写入账本；完整 `cwd` 不离开 Host，快照只包含项目 key 与末段显示名，日志、账本与导出都不包含完整路径。CSV 导出保持 v2.3.3 的列、行顺序与内容不变，不包含标题或项目名；JSON 导出会保留快照中的 `title` / `project` 字段并自动包含 `projects` 项目汇总；复制报告为纯文本，可能包含项目名。

## 兼容性

- `engines.dsh` 声明为 `^0.3.0-rc.2`（当前运行版本）。
- `today_spend` 保留旧版顶层字段（`totalCNY`、`totalTokens`、`models` 等），旧客户端或脚本可继续读取。
- 账本 `LEDGER_VERSION` 仍为 2，仅新增可选顶层 `lastCall`（最近一次调用，形状异常或缺失按 `null`，超出保留窗口时清空）；旧版本可忽略该字段并继续读取 `days` / `cursors`。
- 快照与工具输出新增可选 `readOnly` 布尔值（只读模式为 `true`）。自定义范围完全早于保留窗口时返回零值 `ranges.custom` 并带 `outOfRetention: true`，不带上一周期对比。
- JSON 导出的 `sessions` 始终是数字计数，全量会话列表只出现一次并放在 `sessionDetails`；旧客户端会忽略该新键。
- v2.4.0 在范围汇总中增量提供 `projects`，并可通过 `detailProject=<12 位 key>` 获取完整保留窗口内的 `ranges.projectDetail`；非法 key 被忽略，未知 key 返回零值明细而非错误。旧客户端忽略新字段；CSV 与历史账目格式不变。
- v2.4.0 快照顶层与 `today_spend` / `spend_report` 始终包含 `alerts` 生效提醒口径；旧客户端忽略该字段。修改 `budgetWarnRatio` 等配置后只影响之后的阈值判定与尚未触发的级别；已保存在浏览器 `localStorage` 的当天 / 当月已通知级别不会补发或迁移。
- `today_spend` / `spend_report` 增量返回 `nextPeriod`：形状为 `{ at, period }` 或 `null`，仅当 `at` 为有限数字、`period` 为 `'peak' | 'offpeak'` 且 `at > snapshot.generatedAt` 时有效；它表示快照生成时刻的下一时段边界，与 `week` / `month` 的统计范围无关。工具文字以 `generatedAt` 为基准按北京时间显示「今天 / 明天 / 日期」与切换时段，边界已过期或缺失时省略切换说明而不编造时间。
- 备份列表与恢复路由声明 `requestBody: 'buffered'`，与 DSH `^0.3.0-rc.2` 的 `ConnectionFetchRoute` 类型一致。
- 详细使用说明见 [使用说明](USAGE.md)。
