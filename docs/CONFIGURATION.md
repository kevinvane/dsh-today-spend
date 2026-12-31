# 配置与计算口径

## 配置

可以在 profile 的 `cordis.patch.yml` 中按行 id 覆盖，也可以在面板设置页修改并保存；面板设置写入插件自己的配置文件，无需手改 YAML，也不会改写 `cordis.patch.yml`。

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
    forecastAlerts: false   # 开启预测超支提醒；默认 false，实际达警戒线后让位预算提醒
    quietHoursEnabled: false # 开启免打扰；默认 false
    quietHoursStart: '22:00' # 免打扰开始（北京时间，含），默认 22:00
    quietHoursEnd: '08:00'   # 免打扰结束（北京时间，不含），默认 08:00；起止相同表示全天
    projectBudgets:          # 按项目 key 设置的今日 / 本月预算，默认 {}
      'a1b2c3d4e5f6': { dailyCNY: 2, monthlyCNY: 30 }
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
| `dailyBudgetCNY` | `5` | 今日预算（人民币）。设为 `0` 隐藏今日预算（面板保存隐藏预算统一写 `0`；`null` 仅用于清除面板覆盖）。 |
| `monthlyBudgetCNY` | `100` | 本月预算（人民币）。设为 `0` 隐藏本月预算。 |
| `historyDays` | `35` | 历史保留天数。`cordis.patch.yml` 中不足 31 按 31、超过 365 按 365 处理，非法值回退默认；面板设置严格要求整数 31–365。 |
| `peakMultiplier` | `2` | 高峰时段相对空闲价的倍率，只接受有限正数；非法值回退 `2`。 |
| `holidayCalendar` | `true` | 是否以内置 2025–2027 年节假日与调休日历为基底；`false` 时只使用配置列表。 |
| `holidays` | `[]` | 额外的空闲日列表，格式 `YYYY-MM-DD`。面板保存会去重并升序规范化，最多 1000 项。 |
| `makeupWorkdays` | `[]` | 额外的调休上班日列表，格式 `YYYY-MM-DD`，按工作日判定高峰。面板保存会去重并升序规范化，最多 1000 项。 |
| `prices` | 内置价格表 | 按模型 id 或 `provider/model` 覆盖单价（人民币/百万 tokens）。面板保存接受纯对象，最多 100 个模型键，每个模型仅允许显式写出的 `cacheHit` / `cacheMiss` / `cacheWrite` / `output` 非负有限数字，未知字段报错。 |
| `budgetWarnRatio` | `0.8` | 预算警戒线；仅接受有限数字且 `0 < ratio < 1`，达到该比例触发预算警戒通知与警告色；`1` 始终为超预算阈值。 |
| `anomalyAlerts` | `true` | 仅显式 `false` 关闭；关闭后不检测、不发送异常提醒，快照 `alerts.anomaly.enabled = false`。 |
| `anomalyMultiplier` | `3` | 有限数字且 `> 1`；今日金额 ≥ 倍数 × 最近 N 个有消费日中位数时触发。 |
| `anomalyMinCNY` | `1` | 有限数字且 `>= 0`；今日金额的绝对下限，`0` 表示不设金额下限。 |
| `anomalyLookbackDays` | `7` | 整数且 `3–30`；取今日之前**最近 N 个有消费日**（过滤零消费日后从最新往前取 N 天）的中位数，仍要求至少 3 个有消费日。不是「最近 N 个自然日」。 |
| `forecastAlerts` | `false` | 仅显式 `true` 开启预测超支提醒；开启后日 / 月预测超过预算且实际比例仍低于 `budgetWarnRatio` 时各发送一次，实际达到警戒线后让位给预算提醒。 |
| `quietHoursEnabled` | `false` | 仅显式 `true` 开启免打扰；时段内不发送任何浏览器通知，也不写入已通知标记。 |
| `quietHoursStart` | `'22:00'` | 免打扰开始时刻，北京时间 24 小时制 `HH:MM`（`00:00`–`23:59`），包含该时刻。 |
| `quietHoursEnd` | `'08:00'` | 免打扰结束时刻，北京时间 24 小时制 `HH:MM`（`00:00`–`23:59`），不包含该时刻；早于开始时刻时跨午夜，与开始相同表示全天免打扰。 |
| `projectBudgets` | `{}` | 按项目 key（规范化 `cwd` 的 SHA-256 前 12 位十六进制）设置今日 / 本月预算，值为 `{ dailyCNY?, monthlyCNY? }` 且均为非负有限数字；`0` 或缺失表示该维度不设预算。最多 100 个项目键；不接受 `null`、未知字段、非法 key 或危险键。项目 key 只来自路径哈希，配置不保存项目名或完整路径。 |

在 `cordis.patch.yml` 中非法或缺失的配置会保持 v2.4.0 的宽松回退语义，静默回退默认值，不抛出、不中断插件加载；被忽略的字段会通过配置接口的 `warnings` 提示。面板保存使用严格校验，任何非法字段都会返回字段级错误，文件与内存保持不变。生效口径会写入快照与工具结果的 `alerts` 字段（`{ budgetWarnRatio, anomaly: { enabled, multiplier, minCNY, lookbackDays }, forecast: { enabled }, quietHours: { enabled, start, end } }`）；当新增开关关闭时，即使时间不是默认值也不追加对应说明。工具页脚只在非默认配置时追加实际提醒口径，默认配置下页脚与既有输出逐字一致。

### 面板设置页与字段对应

面板设置页把配置项分成基础与高级区域，保存时只向配置接口 PUT 发生变化的字段：

| 面板区域 | 配置项 | 输入形式 | 保存语义 |
| --- | --- | --- | --- |
| 基础 | `dailyBudgetCNY` / `monthlyBudgetCNY` | 非负数字（¥） | 填 `0` 保存为 `0`（隐藏预算）；清除面板覆盖用「恢复继承值」发送 `null` |
| 基础 | `historyDays` | 整数 31–365 | 增大时后台重建历史，减小时立即裁剪 |
| 基础 | `budgetWarnRatio` | 百分比（如 `80`、`87.5`，最多两位小数） | 换算为比例并保留四位小数保存（`0.8`、`0.875`） |
| 基础 | `anomalyAlerts` | 开关 | 布尔值；关闭后其他异常参数仍可保存但不触发提醒 |
| 基础 | `anomalyMultiplier` / `anomalyMinCNY` / `anomalyLookbackDays` | 数字 / 整数 | 严格校验与接口一致；`anomalyMinCNY: 0` 表示不设金额下限 |
| 基础 | `forecastAlerts` | 开关 | 开启后日 / 月预测超支提醒；默认关闭 |
| 基础 | `quietHoursEnabled` | 开关 | 开启后按北京时间静默所有浏览器通知；关闭时下方时间仍可编辑但不生效 |
| 基础 | `quietHoursStart` / `quietHoursEnd` | 时间输入（`HH:MM`） | 严格 24 小时制 `00:00`–`23:59`；开始包含、结束不包含；支持跨午夜，起止相同表示全天 |
| 基础 | `projectBudgets` | 当前月项目 / 已配置项目的今日 / 本月预算输入 | 按项目 key 合并保存为一个对象；`0` 或留空表示该维度不设预算；清除某项目即移除其 key；恢复继承值发送 `null` |
| 高级 | `peakMultiplier` | 正数 | 高峰相对空闲倍率 |
| 高级 | `holidayCalendar` | 开关 | 关闭后只用下方两个日期列表判定峰谷 |
| 高级 | `holidays` / `makeupWorkdays` | 日期列表（`YYYY-MM-DD`） | 去重并升序保存；同一天同时在两个列表时以调休上班日为准 |
| 高级 | `prices` | JSON 对象文本 | 只写需要覆盖的字段，保存时由服务端做字段级严格校验 |

每个字段显示当前来源（`default` / `patch` / `settings`），来源值来自配置接口的 `sources`。字段有面板覆盖时可「恢复继承值」：保存时该项发送 `null`，只删除 `overrides` 中对应键。若 `cordis.patch.yml` 仍显式配置该项，恢复后显示并使用 patch 值（来源变为 `patch`），否则使用默认值（来源变为 `default`）。面板保存的 `overrides` 始终覆盖 `cordis.patch.yml` 的同名字段；`prices`、`holidays`、`makeupWorkdays` 按整字段替换，不做层内合并。面板不会修改 `cordis.patch.yml`。

### 高级字段校验与诊断

- 面板高级字段与 patch 字段按顶层键整字段替换：面板的 `holidays` 会完全替换 patch 的 `holidays`，不会合并两个列表；`prices`、`makeupWorkdays` 同理。清除面板覆盖后才重新看到 patch 的整份值。
- `prices` 覆盖对象的校验规则：纯对象、最多 100 个模型键；键为非空字符串、长度 ≤ 128、不含控制字符；值必须为纯对象，且只允许 `cacheHit` / `cacheMiss` / `cacheWrite` / `output` 四个字段（未知字段返回 `unknown-field`）；每个价格字段为有限数字且 `>= 0`。只保存显式写出的字段，缺失字段在解析生效价格时按 `provider/model` → 裸模型 / 别名 → 默认基础价回退，不回填进覆盖对象。保存成功后历史金额按新价格重新估算。
- `projectBudgets` 的校验规则：纯对象、最多 100 个项目键；每个键必须匹配 12 位小写十六进制项目 key（`/^[0-9a-f]{12}$/`），拒绝 `__proto__` / `constructor` / `prototype`；值必须为纯对象，仅允许 `dailyCNY` / `monthlyCNY` 两个字段，值为有限数字且 `>= 0`。未知字段返回 `unknown-field`，非法 key 返回 `format`。项目键即使当前没有会话也保留；项目改名、移动或路径写法变化会产生新 key，需要重新设置预算。
- 节假日 / 调休列表变更只影响之后写入事件的峰谷归属，不会重写历史桶中已有的 `peak` 标记；同一天同时出现在假日与调休列表时以调休上班日为准。`holidayCalendar: false` 时只使用配置列表。
- 设置页顶部 `warnings` 仅包含 `{ key, code, source }`（`source` 为 `patch` 或 `file`），表示该字段因非法被忽略并回退；不包含文件系统路径或原始非法值。配置文件的损坏副本与账本备份、滚动账本备份相互独立，互不恢复。

### 配置文件与优先级

- 面板设置文件位于 `$DSH_HOME/storages/today-spend/config-<profile>.json`，与账本同目录、同 profile 隔离规则，文件权限 `0600`，目录按需创建。路径由 Host 推导，不接受客户端传入。
- 文件格式：
  ```json
  {
    "version": 1,
    "revision": 3,
    "updatedAt": "2026-12-22T08:00:00.000Z",
    "overrides": { "dailyBudgetCNY": 8 }
  }
  ```
  `overrides` 只保存面板显式设置的顶层字段，值必须是规范值；合法 JSON 中个别非法字段会在加载时被丢弃并记录 warning，其余覆盖保留；`revision` 非安全非负整数按 `0` 处理。
- 优先级固定为「内置默认 ← `cordis.patch.yml` 显式值 ← 面板 `overrides`」。合并以顶层字段为单位：`prices`、`holidays`、`makeupWorkdays`、`projectBudgets` 由高优先级层整字段替换，不与低层逐字段合并。`prices` 中未写出的价格字段仍按模型/别名/`provider/model` 规则回退基础价，不回填进覆盖对象。
- 在面板清除某项覆盖（接口中该键传 `null`）会恢复继承值：有 patch 值则回到 patch 值，否则回到内置默认；不会修改 `cordis.patch.yml`。预算隐藏使用 `0`，不能用 `null` 代替（patch 中的 `null` 预算仍按现有语义解析为 `0`，但不会写入面板设置文件）。
- 面板保存后立即热生效：预算、提醒、价格、峰谷倍率、节假日日历与历史窗口的生效结果与重启后一致；`historyDays` 增大时后台重扫历史并保留会话外调用，减小时立即裁剪。价格与峰谷倍率会按新配置重新估算历史展示；节假日 / 调休变更只影响之后写入事件的峰谷归属，不重写历史桶的 `peak` 标记。
- 保存前会做 revision 乐观锁与磁盘内容摘要校验。运行期间被外部手工编辑的配置不会实时加载，也不允许面板保存覆盖：保存返回冲突，外部修改需重载插件 / 重启后生效。写入使用同目录临时文件 → `fsync` → `rename` 原子替换，并串行化并发保存；失败会清理临时文件并保留原文件，内存保持旧配置。
- 配置文件缺失视为空覆盖。非 JSON、非对象、`version` 不支持或 `overrides` 非对象时会先把原文件复制为同目录 `<file>.invalid.<时间戳>.bak`（只保留最新 5 份匹配该命名模式的副本，不影响其他文件），再以空覆盖启动并记录 warning；下次保存成功后覆盖主文件，副本保留。读取配置失败不会阻塞插件启动。
- 配置文件与账本数据、滚动账本备份相互独立；恢复账本备份不会恢复配置，配置损坏副本也不会进入账本备份。

### 配置包与迁移

设置页的「配置迁移」区域可以把当前面板 `overrides` 导出为可携带的配置包 JSON，并在另一 profile 或机器上通过本地文件或粘贴文本导入。配置包只用于客户端交换，不写入磁盘配置文件，也不改变配置接口协议。

配置包格式 v1：

```json
{
  "format": "dsh-today-spend-config",
  "formatVersion": 1,
  "exportedAt": "2026-12-25T08:00:00.000Z",
  "overrides": {
    "dailyBudgetCNY": 8,
    "historyDays": 35,
    "holidays": ["2026-10-01"],
    "prices": { "deepseek-flash": { "output": 4 } },
    "projectBudgets": { "a1b2c3d4e5f6": { "dailyCNY": 2, "monthlyCNY": 30 } }
  }
}
```

- `format` 固定为 `dsh-today-spend-config`，`formatVersion` 必须为数字 `1`；`exportedAt` 为客户端生成的 ISO 时间字符串，仅作信息提示，导入时可省略。
- 只允许上述 4 个顶层键；顶层与 `overrides` 都必须是纯对象。`overrides` 只允许 18 项配置键，缺失键表示该键不在包内；`null`、未知键、`__proto__` / `constructor` / `prototype` 与非法值都会在校验中报错并被阻止应用。v2.7.2 导出的 17 项配置包仍可直接导入；包含 `projectBudgets` 的包在 v2.7.2 中会因未知配置键被拒绝，不会部分应用。
- 输入文本按 UTF-8 字节数限制为 64 KiB；UTF-8 多字节字符按实际字节计算，超限直接拒绝，不解析也不发送请求。
- 字段校验与 Host 严格校验同口径：数值 / 整数范围、百分比 `0 < ratio < 1`、布尔、`HH:MM` 时间、`holidays` / `makeupWorkdays` 合法日期去重升序且各最多 1000 项、`prices` 纯对象最多 100 个模型键且仅含 4 个价格字段非负有限数字（模型键 ≤ 128 字符、不含控制字符）、`projectBudgets` 最多 100 个 12 位十六进制项目键且每个项目仅含 `dailyCNY` / `monthlyCNY` 非负有限数字。最终仍以 Host `PUT` 严格校验兜底。
- 导出只读取配置接口返回的 `overrides`，不包含 `revision`、`effective`、`inherited`、`sources`、`warnings`、`resolvedPrices`、默认值、`cordis.patch.yml` 内容、账本数据、会话信息、项目路径或 profile 信息；`projectBudgets` 只含项目 key 与额度，不含项目名。没有面板覆盖时禁用导出并显示说明；主表单存在未保存修改或保存进行中时禁用导出与导入。
- 复制 JSON 与下载 JSON 使用同一份快照内容；下载文件名为 `today-spend-config-<YYYYMMDD-HHmm>.json`（北京时间）。复制失败沿用剪贴板降级提示，不会发起网络请求。
- 导入前必须先「校验并预览」：逐项展示字段、当前生效值与来源、导入值与状态（新增 / 修改 / 未变化 / 将清除 / 无效），并显示包级 / 字段级错误与计数。非法包、未知键、超限、文件读取失败或字段错误都不会发送 `PUT`。
- **合并导入**（默认）：`PUT` 只包含配置包中出现的键；当前其他面板覆盖保持不变。
- **替换导入**：`PUT` 包含包内键，并对当前 `overrides` 中存在但包内缺失的键发送 `null` 以清除覆盖；执行前会二次确认并列出将被清除的字段。替换导入空 `overrides` 会在确认后清空全部当前面板覆盖。
- 无任何差异（空包合并、或导入值与当前覆盖完全一致）时禁用「应用导入」，不发送请求。应用只在存在实际差异且没有校验错误时通过一次现有 `PUT /api/today-spend/config` 提交当前 `revision`，成功后更新设置表单与 `configRevision`、刷新面板快照；`historyDays` 增大时沿用后台重建历史提示。
- 应用失败不改变配置与快照：`400` 字段错误映射回预览错误行并保留输入；`409`（`revision-conflict` / `external-change`）保留输入与预览，需重新加载配置并重新校验预览后才能再次应用；`500` 与网络失败保留输入与预览并显示对应错误。应用进行中禁用迁移控件，组件卸载时中止请求并忽略迟到响应。
- 导入输入 / 预览是独立草稿：主表单有未保存修改时禁用迁移区域；导入草稿不会进入普通保存载荷，但关闭设置、切换 tab、应用范围或返回时会参与未保存放弃确认。

### 配置接口

配置接口沿用现有同源、已鉴权的 Fetch 路由：`GET /api/today-spend/config`、`PUT /api/today-spend/config`，均声明 `requestBody: 'buffered'`。不返回文件路径、原始非法值或任何文件系统信息。

`GET` 响应包含：

```json
{
  "revision": 3,
  "effective": { "dailyBudgetCNY": 8, "historyDays": 35, "...": "共 18 项规范值" },
  "inherited": { "dailyBudgetCNY": 5, "...": "去除面板覆盖后的生效值" },
  "defaults": { "dailyBudgetCNY": 5, "...": "18 项内置默认值" },
  "sources": { "dailyBudgetCNY": "settings", "historyDays": "default" },
  "overrides": { "dailyBudgetCNY": 8 },
  "resolvedPrices": { "deepseek-flash": { "cacheHit": 0.02, "cacheMiss": 1, "cacheWrite": 1, "output": 4 } },
  "warnings": [{ "key": "anomalyMultiplier", "code": "range", "source": "patch" }]
}
```

`sources` 的值为 `default` / `patch` / `settings`；`resolvedPrices` 由生效配置解析得到，供面板预览价格回退结果；`warnings` 只包含机器可读的 `key` / `code` / `source`（`file` 或 `patch`），不包含路径或原始值。

`PUT` 请求体为 `{ "revision": 3, "overrides": { "dailyBudgetCNY": 8, "anomalyMinCNY": null } }`：

- 只允许 `revision` 与 `overrides` 两个顶层键；`overrides` 只允许 18 项配置键；值为 `null` 表示清除该项面板覆盖，空对象表示无改动；请求体上限 64 KiB。非对象、缺失或非安全非负整数 `revision`、未知顶层键 / 配置键、原型污染键或超限请求体返回 `400 { "error": "invalid-request" }`。
- 字段严格校验失败会收集全部错误并返回 `400 { "error": "invalid-config", "fields": [{ "key": "historyDays", "code": "range" }] }`；错误码为 `type` / `range` / `integer` / `format` / `unknown-key` / `too-many` / `unknown-field`。
- `revision` 与当前值不一致返回 `409 { "error": "revision-conflict", "revision": <当前值> }`；磁盘内容被外部修改返回 `409 { "error": "external-change" }`；写入失败返回 `500 { "error": "write-failed" }`。所有校验先于写文件和修改内存，失败时文件与内存均保持旧值。
- 成功返回 `200` 与 `GET` 同形状的最新载荷，`revision` 递增。保存后工具描述与页脚会按最新配置重新注册，快照顶层 `configRevision` 同步递增；默认配置下的既有输出不变。

严格校验与 patch 宽松回退的区别：patch 层继续对非法值静默回退（兼容旧版），并通过 `warnings` 暴露被忽略字段；面板 PUT 与设置文件严格拒绝非法值并返回字段级错误。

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
- **项目预算**：快照与工具结果顶层始终提供 `projectBudgets` 数组（未配置时为 `[]`）。每个已配置项目返回 `{ key, name, daily, monthly, forecast }`：`daily` / `monthly` 与全局预算字段同形（`limitCNY` / `spentCNY` / `ratio` / `remainingCNY` / `overCNY`；月预算另含 `remainingDays` / `dailyAllowanceCNY`），`forecast.day` / `forecast.month` 含 `spentCNY` / `projectedCNY` / `limitCNY` / `overBudget`。项目花费只取对应范围 `projects` 中该 key 的 `totalCNY`，未归属桶不计入任何项目预算；额度为 0 的维度仍返回项目花费，但 `limitCNY` / `ratio` / `remainingCNY` / `overCNY` / `overBudget` 为 0 或 `false`。预测与全局同公式：日按当天已过比例、月按本月已过天数外推。已配置但当前无消费的项目仍列出（花费 0），元数据不可用时 `name` 为 `null`。
- **峰谷判定时间基准**：DeepSeek 官方价格页（2026-12 核对，<https://api-docs.deepseek.com/zh-cn/quick_start/pricing/>）只规定高峰时段为北京时间周一至周五（不含法定节假日）09:00–12:00、14:00–18:00，未说明跨时段请求按请求开始、完成还是其他时刻判定，也未给出账单级判定说明。本插件按来源时间戳近似：会话内事件使用 `assistant/message` / `compaction/summary` 事件自身的 `time`；会话外 `llm/stream` 调用使用流开始时间（`Date.now()`），而非 usage 返回或流结束时间。跨时段请求可能被整体归入单一时段，面板与工具结果为估算，不是官方账单；在官方明确口径前不切换基准，也不重算历史桶。
- **月度趋势**：按北京时间自然月汇总保留窗口内最多近 6 个月；月初早于保留窗口时标记为部分月份。历史月份统一按当前 `dailyBudgetCNY` 统计超日预算天数，日预算为 0 时不统计；日均 = 月内金额 / 月内可用天数。
- **异常提醒**：取今日之前**最近 `anomalyLookbackDays`（默认 7）个有消费日**（`day < 今日` 且 `totalCNY > 0`，零消费日不占额度，按日期升序取最后 N 天）的中位数，至少需要 3 个有消费日；今日金额 ≥ `anomalyMultiplier`（默认 3）× 中位数且 ≥ `anomalyMinCNY`（默认 ¥1；`0` 表示不设下限）时提醒。日预算已达 `budgetWarnRatio`（默认 80%）时抑制，让位给预算提醒；`anomalyAlerts: false` 时完全关闭。每天最多一次，仅基于日级总额，不定位到具体调用。例如 `anomalyLookbackDays: 7` 下，若今日之前 10 天中有 5 天消费、中间夹着零消费日，只取其中最近 5 个有消费日（不足 7 个）；若最近 7 个有消费日为 `[1, 1, 1, 1, 1, 1, 10]`，中位数为 1。
- **预测超支提醒**：`forecastAlerts: true` 时，日 / 月两个维度独立判定：对应预算 `limitCNY > 0`、预测 `overBudget === true`、预测金额有限、当前实际进度 `ratio < budgetWarnRatio`（默认 80%）；实际达到警戒线或已超预算时不再发送预测提醒，由日 / 月预算提醒接管。日 / 月分别每天 / 每月最多一次，使用现有 `notified` 对象中的 `daily:forecast` / `monthly:forecast` 标记，通知 tag 为 `today-spend-daily-forecast-<day>` / `today-spend-monthly-forecast-<month>`；与预算通知、异常提醒可同时触发。旧快照缺少 `forecast` 或预算 / 预测字段非法时不触发。
- **项目预算提醒**：`projectBudgets` 中每个项目按日 / 月两个维度独立判定，警戒线与超预算阈值复用全局 `budgetWarnRatio`（100% 始终为超预算）；预测提醒仅在 `forecastAlerts: true`、对应项目维度 `limitCNY > 0`、实际进度 `ratio < budgetWarnRatio` 且预测 `overBudget === true` 时发送，实际到警戒线后由预算提醒接管。每个项目每个维度每天 / 每月每个阈值最多一次，标记键为 `project:<key>:<daily|monthly>:<warn|over|forecast>`，复用 `today-spend:notified:<day>` / `today-spend:notified-month:<month>` 记录；不新增存储键。通知标题 / 正文带项目显示名（无名称时用 `#<key 前 8 位>`），tag 带项目 key 与周期。全局预算与项目预算相互独立，可同时提醒；项目异常突增提醒不在此版本范围，异常检测仍只看全局日级总额。
- **免打扰时段**：`quietHoursEnabled: true` 时按北京时间判断当前是否处于 `quietHoursStart`（含）至 `quietHoursEnd`（不含）之间；`start < end` 为当天区间，`start > end` 跨午夜，`start === end` 表示全天免打扰。命中时段时所有浏览器通知（预算、预测超支、异常）都暂停发送，且不写入当天 / 当月已通知标记；关闭免打扰或时段结束后，下一次快照刷新会补发仍待触发的提醒且每项只发一次。`quietHoursEnabled: false` 时不静默，即使时间字段被修改也不影响通知。
- **已知限制**：内置节假日日历只覆盖 2025–2027 年，之后需要随版本更新；图片、搜索/抓取等非模型费用不计入；没有价格配置的模型只统计 tokens，金额显示「—」；升级前的历史账本缺少会话级 tokens 或 `sessionUsage` 时，本会话视图、会话明细、项目明细和全量导出只覆盖升级后记录的部分，旧桶用量在项目聚合里全部归入未归属，不猜测项目；不同路径写法（如大小写差异或符号链接）可能成为不同项目，同名目录不会自动合并。项目预算绑定路径哈希 key，改名 / 移动 / 路径写法变化不会自动迁移预算；项目花费为 0 时无法判断是「没有消费」还是「元数据尚未加载」。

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
- 浏览器端只访问同源、需要登录态的 `/api/today-spend`（以及 `/api/today-spend/backups`、`/api/today-spend/backups/restore`、`/api/today-spend/config`），返回聚合后的金额、tokens、预算信息、会话标题/项目名等显示元数据、备份元数据和白名单配置载荷，不包含对话内容；恢复接口只接受 `bak` / `bak.1` … `bak.4` 白名单，不接收文件路径；配置接口不接收路径 / 文件名 / profile 参数，不返回文件系统路径或原始非法请求值，错误日志也不记录配置路径或原始请求体。
- 会话标题与工作目录名只从本机会话查询服务读取，缓存在 Host 内存并随同源快照返回浏览器用于显示，不写入账本；完整 `cwd` 不离开 Host，快照只包含项目 key 与末段显示名，日志、账本与导出都不包含完整路径。CSV 导出保持 v2.3.3 的列、行顺序与内容不变，不包含标题或项目名；JSON 导出会保留快照中的 `title` / `project` 字段并自动包含 `projects` 项目汇总；复制报告为纯文本，可能包含项目名。
- 配置包导出 / 导入只在浏览器本机完成，不发起外部网络请求，也不写入新的 `localStorage` / `sessionStorage` 键；配置包只包含 18 项面板 `overrides`，不包含账本、会话、路径、profile、默认值或 `cordis.patch.yml` 内容。`projectBudgets` 只包含项目 key 与额度，不包含项目名、完整 `cwd` 或会话 ID。导入的文件读取、校验、预览与冲突状态仅保存在组件内存中，应用仍只调用现有同源配置 `PUT`。

## 兼容性

- `engines.dsh` 声明为 `^0.3.0-rc.2 || ^0.4.0-rc.1`（兼容 DSH 0.3.0 系列并支持 0.4.0-rc.1）。
- `today_spend` 保留旧版顶层字段（`totalCNY`、`totalTokens`、`models` 等），旧客户端或脚本可继续读取。
- 账本 `LEDGER_VERSION` 仍为 2，仅新增可选顶层 `lastCall`（最近一次调用，形状异常或缺失按 `null`，超出保留窗口时清空）；旧版本可忽略该字段并继续读取 `days` / `cursors`。
- 快照与工具输出新增可选 `readOnly` 布尔值（只读模式为 `true`）。自定义范围完全早于保留窗口时返回零值 `ranges.custom` 并带 `outOfRetention: true`，不带上一周期对比。
- JSON 导出的 `sessions` 始终是数字计数，全量会话列表只出现一次并放在 `sessionDetails`；旧客户端会忽略该新键。
- v2.4.0 在范围汇总中增量提供 `projects`，并可通过 `detailProject=<12 位 key>` 获取完整保留窗口内的 `ranges.projectDetail`；非法 key 被忽略，未知 key 返回零值明细而非错误。旧客户端忽略新字段；CSV 与历史账目格式不变。
- v2.4.0 快照顶层与 `today_spend` / `spend_report` 始终包含 `alerts` 生效提醒口径；旧客户端忽略该字段。修改 `budgetWarnRatio` 等配置后只影响之后的阈值判定与尚未触发的级别；已保存在浏览器 `localStorage` 的当天 / 当月已通知级别不会补发或迁移。
- `today_spend` / `spend_report` 增量返回 `nextPeriod`：形状为 `{ at, period }` 或 `null`，仅当 `at` 为有限数字、`period` 为 `'peak' | 'offpeak'` 且 `at > snapshot.generatedAt` 时有效；它表示快照生成时刻的下一时段边界，与 `week` / `month` 的统计范围无关。工具文字以 `generatedAt` 为基准按北京时间显示「今天 / 明天 / 日期」与切换时段，边界已过期或缺失时省略切换说明而不编造时间。
- v2.5.0 快照顶层增量提供非负整数 `configRevision`（无设置文件时为 `0`，持久化后重启保留），旧客户端忽略该字段。配置文件独立于账本，`LEDGER_VERSION` 仍为 2；回滚到 v2.4.0 后配置文件被忽略但保留在磁盘，`cordis.patch.yml` 从未被插件修改。
- v2.6.0 将配置扩展为 17 项（新增 `forecastAlerts` / `quietHoursEnabled` / `quietHoursStart` / `quietHoursEnd`），快照与工具结果 `alerts` 增量提供 `forecast: { enabled }` 与 `quietHours: { enabled, start, end }`；旧客户端忽略新字段。两项新开关默认 `false`，未开启时通知行为、去重标记与工具页脚与 v2.5.1 一致；回滚到 v2.5.1 后这四个配置键被忽略但保留在磁盘，账本 `LEDGER_VERSION` 仍为 2。已发送通知的 `localStorage` 标记继续沿用，不补发也不重复。
- v2.7.0 新增客户端配置包导出 / 导入与合并 / 替换应用；配置项仍为 17 项，配置文件仍为 `version: 1`，不新增 Host 路由、配置键、账本字段、本地存储键或运行时依赖，账本 `LEDGER_VERSION` 仍为 2。回滚到 v2.6.0 仅失去配置迁移界面；已导入的值仍是普通面板覆盖，旧版可正常读取。
- v2.8.0 将配置扩展为 18 项（新增 `projectBudgets`），快照顶层与 `today_spend` / `spend_report` 结果增量提供 `projectBudgets` 数组；项目预算提醒复用现有通知存储中的新 flag 键，不新增 `localStorage` 键、Host 路由或账本字段，账本 `LEDGER_VERSION` 仍为 2。`projectBudgets: {}` 时快照多一个空数组、默认工具文字与页脚不变。回滚到 v2.7.2 后 `projectBudgets` 被旧版忽略并可能产生 warning，旧版保存配置时可能移除该键；需要保留时先导出配置包。v2.8.0 可导入 v2.7.2 的 17 项配置包；包含 `projectBudgets` 的包在 v2.7.2 会被未知配置键校验阻止。
- 配置读写路由与既有路由均声明 `requestBody: 'buffered'`，与 DSH `^0.3.0-rc.2 || ^0.4.0-rc.1` 的 `ConnectionFetchRoute` 类型一致。
- 详细使用说明见 [使用说明](USAGE.md)。
