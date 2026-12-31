/**
 * Client half of the today-spend bundle: a compact composer-dock strip that
 * shows today's estimated DeepSeek API spend. Clicking it opens a host-style
 * popover with today / 7-day / month views, budgets, a daily bar chart, and
 * per-purpose and per-model breakdowns served by `/api/today-spend`.
 */
window.__ModuleLoader__.load({
  id: 'dsh-today-spend',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'today-spend'
    const ROUTE = 'api/today-spend'
    const REFRESH_MS = 30_000
    const NOTIFY_KEY = 'today-spend:notified'
    const NOTIFY_MONTH_KEY = 'today-spend:notified-month'
    const NOTIFY_RETENTION_DAYS = 7
    const NOTIFY_MONTH_RETENTION_MONTHS = 13
    const EXPORT_REVOKE_MS = 30_000
    const BOUNDARY_TIMER_MAX_MS = 60_000
    const CSV_FORMULA_PREFIX = /^[=+\-@\t\r]/
    const DEFAULT_ALERTS = {
      budgetWarnRatio: 0.8,
      anomaly: { enabled: true, multiplier: 3, minCNY: 1, lookbackDays: 7 },
      forecast: { enabled: false },
      quietHours: { enabled: false, start: '22:00', end: '08:00' },
    }
    let readWorkspace = () => null

    const dictionaries = {
      en: {
        'label': "Today's spend",
        'hint': 'Estimated spend today; click for details and budgets',
        'loading': 'Loading spend…',
        'error': 'Spend unavailable',
        'retry': 'Retry',
        'refresh': 'Refresh',
        'refreshing': 'Refreshing…',
        'period.peak': 'Now: peak',
        'period.offpeak': 'Now: off-peak',
        'stale': 'Update failed; showing the last result',
        'pill.over': 'over budget',
        'section.budgets': 'Budgets',
        'heading.today': 'Today',
        'heading.week': 'Last 7 days',
        'heading.month': 'This month',
        'heading.session': 'Current session',
        'heading.custom': 'Custom range',
        'tab.today': 'Today',
        'tab.week': '7 days',
        'tab.month': 'Month',
        'tab.session': 'Session',
        'tab.custom': 'Range',
        'range.title': 'Dates',
        'range.from': 'From',
        'range.to': 'To',
        'range.apply': 'Apply',
        'range.yesterday': 'Yesterday',
        'range.lastWeek': 'Last week',
        'range.lastMonth': 'Last month',
        'range.invalid': 'Pick a valid range ending today or earlier.',
        'range.outside': 'Selected range is earlier than the retention window (earliest {from}).',
        'range.expired': 'The selected custom range is no longer available; switched back to today.',
        'range.empty': 'No usage to show in this range.',
        'range.clamped': 'Limited to the retention window: {from} – {to}.',
        'compare.up': 'vs previous: +{amount} (+{percent})',
        'compare.down': 'vs previous: -{amount} (-{percent})',
        'compare.same': 'vs previous: unchanged',
        'compare.unavailable': 'vs previous: —',
        'session.current': 'Current session',
        'session.share': '{percent} of total',
        'session.copy': 'Copy session ID',
        'session.copied': 'Session ID copied',
        'session.id': 'Session ID',
        'session.empty': 'No usage in this session yet.',
        'session.open': 'Open session',
        'session.openFailed': 'Could not open this session; copy its ID instead.',
        'session.project': 'Project',
        'detail.project': 'Project',
        'detail.back': 'Back',
        'detail.title': 'Session details',
        'detail.projectTitle': 'Project details',
        'detail.open': 'Open session details',
        'detail.copy': 'Copy',
        'detail.empty': 'No usage for this session in the current history window.',
        'detail.projectEmpty': 'No usage for this project in the current history window.',
        'detail.legacy': 'A ledger from before v2.1.0 may not contain per-session tokens.',
        'detail.share': '{percent} of all history',
        'detail.setBudget': 'Set budget',
        'detail.projectBudgetTitle': 'Project budget',
        'section.projects': 'By project',
        'project.unassigned': 'Unassigned / non-session calls',
        'project.unassignedHint': 'Missing project metadata or calls outside sessions',
        'project.meta': '{sessions} sessions · {calls} calls',
        'project.empty': 'No project metadata for this range.',
        'project.open': 'Open project details',
        'project.duplicate': '{name} #{suffix}',
        'project.budget': 'This month budget {spent} / {limit} ({percent})',
        'project.monthSpent': 'Spent this month {amount}',
        'export.partial': 'Export used the compact view; some sessions may be missing.',
        'trend.title': 'Budget trend',
        'trend.chart': 'Monthly budget trend',
        'trend.month': '{month}: {amount} · {count} days over budget',
        'trend.average': 'Avg {amount}/day',
        'trend.overDays': '{count} days over budget',
        'trend.partial': 'Showing history since {date}; earlier months are not shown.',
        'trend.budgetNote': 'Historical months use the current daily budget of {amount}.',
        'backup.open': 'Backups',
        'backup.title': 'Ledger backups',
        'backup.loading': 'Loading backups…',
        'backup.empty': 'No rolling backups yet.',
        'backup.invalid': 'Not usable',
        'backup.restore': 'Restore',
        'backup.confirm': 'Restore this backup? The current ledger is copied aside first.',
        'backup.confirmTitle': 'Restore this backup?',
        'backup.done': 'Backup restored.',
        'backup.failed': 'Restore failed',
        'backup.loadFailed': 'Could not load backups.',
        'backup.item': 'Backup {generation} · {time} · {size}',
        'backup.size': '{size}',
        'budget.daily': 'Today\'s budget',
        'budget.monthly': 'This month\'s budget',
        'budget.over': 'Over by {amount}',
        'budget.scope.daily': 'Today',
        'budget.scope.monthly': 'This month',
        'budget.remaining': '{scope} remaining {amount}',
        'budget.usedUp': '{scope} budget used up',
        'budget.monthAllowance': '{days} days left · {allowance}/day',
        'section.purposes': 'By purpose',
        'section.models': 'By model',
        'section.sessions': 'Top sessions',
        'session.meta': '{calls} calls · {tokens} tokens',
        'chart.title': 'Daily spend',
        'chart.peak': 'Peak {amount} · {date}',
        'purpose.assistant': 'Chat',
        'purpose.compaction': 'Compaction',
        'purpose.auto-review': 'Auto-review',
        'purpose.session-title': 'Title',
        'purpose.timeline-report': 'Timeline',
        'purpose.other': 'Other',
        'tokens': '{tokens} tokens',
        'sessions': '{count} sessions',
        'calls': '{count} calls',
        'input': 'Input',
        'cacheHit': 'Cache hit',
        'output': 'Output',
        'cache.rate': 'Cache {rate}',
        'stats.cache': 'Cache {rate} · saved {amount}',
        'stats.cacheBrief': 'Cache saves {amount} ({rate} hit)',
        'stats.peak': 'Peak {peak} · off-peak {offpeak}',
        'session.compact': 'This session {amount} ({share})',
        'peak.price': 'Peak is {multiplier}× off-peak',
        'peak.samePrice': 'Configured at 1× — same price as off-peak',
        'peak.countdown': 'back to off-peak in {duration} ({time} Beijing time)',
        'peak.countdownBrief': 'back to off-peak in {duration} ({time})',
        'offpeak.next': 'Next peak: {time} (Beijing time, in {duration})',
        'offpeak.nextBrief': 'Next peak: {time} · {duration}',
        'period.switching': 'Period changed — updating the hint…',
        'duration.lessThanMinute': '< 1 min',
        'duration.minutes': '{count} min',
        'duration.hours': '{count} h',
        'duration.hoursMinutes': '{hours} h {minutes} min',
        'duration.days': '{count} d',
        'duration.daysHours': '{days} d {hours} h',
        'time.today': 'today {time}',
        'time.tomorrow': 'tomorrow {time}',
        'time.monthDay': '{month}/{day}',
        'time.yearMonthDay': '{year}/{month}/{day}',
        'time.date': '{date} {time}',
        'forecast.day': 'Projected today {amount}',
        'forecast.month': 'Projected month {amount}',
        'forecast.over': 'over budget',
        'lastCall': 'Last call {amount}',
        'lastCall.model': 'Last call {model} {amount}',
        'justNow': 'just now',
        'minutesAgo': '{count} min ago',
        'hoursAgo': '{count} h ago',
        'daysAgo': '{count} d ago',
        'export.csv': 'CSV',
        'export.json': 'JSON',
        'export.copy': 'Copy report',
        'export.copied': 'Copied',
        'export.failed': 'Copy failed',
        'notify.enable': 'Enable budget alerts',
        'notify.enabled': 'Budget alerts on',
        'notify.warnTitle': 'Spend reached {threshold} of today\'s budget',
        'notify.warnBody': '{spent} of {limit} used today ({percent}).',
        'notify.overTitle': 'Today\'s budget exceeded',
        'notify.overBody': '{spent} of {limit} used today ({percent}).',
        'notify.monthly.warnTitle': 'Spend reached {threshold} of this month\'s budget',
        'notify.monthly.warnBody': '{spent} of {limit} used this month ({percent}).',
        'notify.monthly.overTitle': 'This month\'s budget exceeded',
        'notify.monthly.overBody': '{spent} of {limit} used this month ({percent}).',
        'notify.forecastTitle': 'Today is projected to exceed budget',
        'notify.forecastBody': '{spent} of {limit} used so far; current pace projects {projected}.',
        'notify.monthly.forecastTitle': 'This month is projected to exceed budget',
        'notify.monthly.forecastBody': '{spent} of {limit} used so far; current pace projects {projected}.',
        'notify.projectTitle': '{project} · {title}',
        'notify.projectBody': '{project}: {body}',
        'notify.anomalyTitle': 'Spending spike today',
        'notify.anomalyBody': 'Today {spent}, about {ratio}× the recent median of {baseline}.',
        'updated': 'Updated {time}',
        'time.beijingTimestamp': '{time} (Beijing time)',
        'confirm.cancel': 'Cancel',
        'confirm.restore': 'Restore backup',
        'confirm.discard': 'Discard changes',
        'confirm.resetAll': 'Clear all overrides',
        'confirm.replaceImport': 'Replace and apply',
        'note': 'Estimated from DeepSeek list prices. Holidays can be configured.',
        'noUsage': 'No model usage yet in this range.',
        'unpriced': '{tokens} tokens used an unpriced model and are excluded from the amount.',
        'failedLogs': '{count} session logs could not be read; the amount may be low.',
        'coverage.liveSince': 'Calls outside session logs (auto-review, titles, …) are counted from {date}.',
        'readError': 'Could not read spend.',
        'error.http': 'HTTP {status}',
        'error.network': 'Network unavailable',
        'error.invalidData': 'Invalid response data',
        'error.unknown': 'Unexpected error',
        'readOnly.warning': 'Read-only mode: the ledger cannot be saved, so usage collected now will be lost after restart.',
        'readOnly.restoreUnavailable': 'Backups cannot be restored while the ledger is read-only.',
        'settings.open': 'Settings',
        'settings.title': 'Settings',
        'settings.back': 'Back',
        'settings.loading': 'Loading configuration…',
        'settings.loadFailed': 'Could not load configuration',
        'settings.retry': 'Retry',
        'settings.section.basic': 'Budget, history, and alerts',
        'settings.section.budget': 'Budgets and history',
        'settings.section.alerts': 'Alerts',
        'settings.field.dailyBudgetCNY': 'Today\'s budget',
        'settings.field.monthlyBudgetCNY': 'This month\'s budget',
        'settings.field.historyDays': 'History retention days',
        'settings.field.budgetWarnRatio': 'Budget warning ratio',
        'settings.field.anomalyAlerts': 'Spending spike alerts',
        'settings.field.anomalyMultiplier': 'Spike multiplier',
        'settings.field.anomalyMinCNY': 'Spike minimum amount',
        'settings.field.anomalyLookbackDays': 'Spike lookback days',
        'settings.field.forecastAlerts': 'Forecast over-budget alerts',
        'settings.field.quietHoursEnabled': 'Quiet hours',
        'settings.field.quietHoursStart': 'Quiet hours start',
        'settings.field.quietHoursEnd': 'Quiet hours end',
        'settings.hint.budget': '¥; 0 hides the budget',
        'settings.hint.historyDays': 'Integer 31–365; increasing it rescans history in the background',
        'settings.hint.budgetWarnRatio': 'Percent, e.g. 80 or 87.5; 100% is always the over-budget threshold',
        'settings.hint.anomalyMultiplier': 'Notify when today\'s spend reaches this multiple of the recent median',
        'settings.hint.anomalyMinCNY': '¥; 0 means no minimum amount',
        'settings.hint.anomalyLookbackDays': 'Median of the most recent N spending days, not calendar days',
        'settings.hint.anomalyAlertsOff': 'Spike alerts are off; the settings below remain editable but will not trigger alerts',
        'settings.hint.forecastAlerts': 'Notify once a day/month when projected spend exceeds budget but actual spend is still below the warning ratio',
        'settings.hint.quietHours': 'Beijing time (UTC+8); overnight ranges are supported; notifications are paused during this window',
        'settings.hint.quietHoursOff': 'Quiet hours are off; the times below remain editable but will not suppress alerts',
        'settings.hint.quietHoursTime': 'Beijing time (UTC+8); the start is inclusive and the end exclusive; equal start and end mutes all day',
        'settings.unit.cny': '¥',
        'settings.unit.percent': '%',
        'settings.unit.days': 'd',
        'settings.unit.multiplier': '×',
        'settings.source.default': 'Default',
        'settings.source.patch': 'Config file (cordis.patch.yml)',
        'settings.source.settings': 'Panel settings',
        'settings.source.file': 'Settings file',
        'settings.restoreInherit': 'Restore inherited value',
        'settings.restoreNote': 'Restoring an inherited value does not modify cordis.patch.yml; if the field is still set there, its configured value will apply.',
        'settings.save': 'Save',
        'settings.saving': 'Saving…',
        'settings.saved': 'Saved and applied immediately',
        'settings.savedRebuild': 'Saved and applied immediately; rebuilding history in the background',
        'settings.invalidFields': 'Fix the highlighted fields first.',
        'settings.unsavedConfirm': 'Discard unsaved changes?',
        'settings.unsavedImportItem': 'Import draft (not applied yet)',
        'settings.unsavedTitle': 'Discard unsaved changes?',
        'settings.conflict': 'Configuration was updated in another window',
        'settings.reloadDiscard': 'Reload (discard changes)',
        'settings.reload': 'Reload',
        'settings.conflictHint': 'Reload the latest configuration before saving again.',
        'settings.writeFailed': 'Save failed; configuration is unchanged. Check storage permissions.',
        'settings.invalidRequest': 'Invalid request; configuration was not saved.',
        'settings.genericError': 'Save failed; please try again.',
        'settings.error.type': 'Incorrect type',
        'settings.error.range': 'Out of range',
        'settings.error.integer': 'Must be an integer',
        'settings.error.format': 'Invalid format',
        'settings.error.unknown-key': 'Unknown setting',
        'settings.error.too-many': 'Too many items',
        'settings.error.unknown-field': 'Unknown field',
        'settings.error.generic': 'Invalid value',
        'settings.section.advanced': 'Advanced',
        'settings.field.peakMultiplier': 'Peak multiplier',
        'settings.field.holidayCalendar': 'Holiday calendar',
        'settings.field.holidays': 'Holiday dates',
        'settings.field.makeupWorkdays': 'Makeup workdays',
        'settings.field.prices': 'Price overrides (JSON)',
        'settings.field.projectBudgets': 'Project budgets',
        'settings.hint.peakMultiplier': 'Peak price relative to off-peak; positive number',
        'settings.hint.holidayCalendar': 'When off, only the two date lists below determine peak and off-peak',
        'settings.hint.holidays': 'Real YYYY-MM-DD dates, up to 1000 items; makeup workdays win on the same day',
        'settings.hint.makeupWorkdays': 'Real YYYY-MM-DD dates, up to 1000 items; takes precedence over holiday dates on the same day',
        'settings.hint.calendarPrecedence': 'If a date appears in both lists, makeup workdays take precedence.',
        'settings.hint.prices': 'Only include fields you override; provider/model wins over a bare model; missing fields fall back to base prices; saved prices re-estimate history.',
        'settings.hint.projectBudgets': 'Set today and this month budgets per project; 0 or empty disables that dimension. Project keys derive from workspace paths, so moving a project creates a new key.',
        'settings.projectBudgets.empty': 'No projects have spending this month yet. Open a project and choose "Set budget" to add one.',
        'settings.projectBudgets.clear': 'Clear',
        'settings.prices.format': 'Format',
        'settings.prices.templateTitle': 'Example template',
        'settings.prices.template': 'Insert price template',
        'settings.prices.clear': 'Clear price overrides',
        'settings.prices.invalidJson': 'Invalid JSON syntax',
        'settings.prices.preview': 'Effective prices (CNY / 1M tokens)',
        'settings.prices.previewEmpty': 'No effective price data',
        'settings.prices.cacheHit': 'Hit',
        'settings.prices.cacheMiss': 'Miss',
        'settings.prices.cacheWrite': 'Write',
        'settings.prices.output': 'Output',
        'settings.holidays.add': 'Add',
        'settings.holidays.remove': 'Remove',
        'settings.holidays.placeholder': 'YYYY-MM-DD (comma-separated for several)',
        'settings.holidays.bulk': 'Bulk paste dates',
        'settings.holidays.bulkPlaceholder': 'Paste dates separated by commas, spaces, or new lines',
        'settings.holidays.bulkAdd': 'Add dates',
        'settings.holidays.clear': 'Clear list',
        'settings.holidays.empty': 'No dates yet',
        'settings.holidays.invalid': 'Enter a real date in YYYY-MM-DD format',
        'settings.holidays.duplicate': 'Date is already in the list',
        'settings.holidays.tooMany': 'At most 1000 dates',
        'settings.holidays.pending': 'Click Add to include the date you typed before saving.',
        'settings.holidays.count': '{count} dates',
        'settings.resetAll': 'Clear all panel overrides',
        'settings.resetAllHint': '{count} panel override(s) currently active',
        'settings.resetAllConfirm': 'Clear all panel overrides ({count} fields)? Fields still set in cordis.patch.yml fall back to their configured values; cordis.patch.yml will not be modified. Continue?',
        'settings.resetAllTitle': 'Clear all panel overrides?',
        'settings.resetAllDone': 'All panel overrides cleared and applied immediately',
        'settings.resetAllDoneRebuild': 'All panel overrides cleared and applied immediately; rebuilding history in the background',
        'settings.warnings.title': 'Ignored invalid configuration',
        'settings.warnings.item': '{field}: {reason} ({source})',
        'settings.warnings.note': 'Ignored values fall back to defaults or panel overrides.',
        'settings.warnings.config': 'configuration',
        'settings.section.migration': 'Config portability',
        'settings.migration.hint': 'Exports only panel overrides (no ledger, paths, profile, or cordis.patch.yml). Imports are validated and previewed before anything is written.',
        'settings.migration.blocked': 'Save or discard your main form changes before exporting or importing a config package.',
        'settings.export.title': 'Export panel overrides',
        'settings.export.copy': 'Copy config JSON',
        'settings.export.download': 'Download config JSON',
        'settings.export.empty': 'No panel overrides to export.',
        'settings.export.copied': 'Config JSON copied',
        'settings.export.copyFailed': 'Copy failed; use Download JSON instead.',
        'settings.import.title': 'Import config package',
        'settings.import.file': 'Choose JSON file',
        'settings.import.fileHint': 'Read locally; 64 KiB max',
        'settings.import.text': 'Config package JSON',
        'settings.import.textPlaceholder': 'Paste a config package JSON here',
        'settings.import.preview': 'Validate and preview',
        'settings.import.clear': 'Clear import input',
        'settings.import.mode': 'Import mode',
        'settings.import.mode.merge': 'Merge (change only fields in the package)',
        'settings.import.mode.replace': 'Replace (remove current overrides missing from the package)',
        'settings.import.apply': 'Apply import',
        'settings.import.confirmReplace': 'Replace import will remove {count} current panel override(s): {fields}. Continue?',
        'settings.import.confirmReplaceTitle': 'Confirm replace import',
        'settings.import.done': 'Imported and applied immediately',
        'settings.import.doneRebuild': 'Imported and applied immediately; rebuilding history in the background',
        'settings.import.noChanges': 'The package matches the current configuration; nothing to apply.',
        'settings.import.errorsTitle': 'Import validation failed',
        'settings.import.fieldError': '{field}: {reason}',
        'settings.import.previewTitle': 'Diff preview',
        'settings.import.counts': 'New {new} · Changed {changed} · Unchanged {unchanged} · Cleared {cleared} · Errors {invalid}',
        'settings.import.count.new': 'New {count}',
        'settings.import.count.changed': 'Changed {count}',
        'settings.import.count.unchanged': 'Unchanged {count}',
        'settings.import.count.cleared': 'Cleared {count}',
        'settings.import.count.invalid': 'Errors {count}',
        'settings.import.showUnchanged': 'Show unchanged ({count})',
        'settings.import.expandValue': 'Show full value',
        'settings.import.fileLoaded': 'Loaded {name} · {size}',
        'settings.import.current': 'Current: {value} ({source})',
        'settings.import.imported': 'Import: {value}',
        'settings.import.cleared': 'Overrides cleared (inherited value applies)',
        'settings.import.status.new': 'New',
        'settings.import.status.changed': 'Changed',
        'settings.import.status.unchanged': 'Unchanged',
        'settings.import.status.cleared': 'Will clear',
        'settings.import.status.invalid': 'Invalid',
        'settings.import.exportedAt': 'Exported at {time}',
        'settings.import.bool.true': 'On',
        'settings.import.bool.false': 'Off',
        'settings.import.error.empty': 'Paste or choose a config package JSON.',
        'settings.import.error.too-large': 'Config package exceeds the 64 KiB limit.',
        'settings.import.error.json': 'Invalid JSON syntax.',
        'settings.import.error.format': 'Not a today-spend config package (format missing or different).',
        'settings.import.error.version': 'Unsupported config package version.',
        'settings.import.error.type': 'Invalid config package structure or field type.',
        'settings.import.error.unknown-key': 'The package contains an unknown or dangerous key.',
        'settings.import.error.file-type': 'Choose a text JSON file.',
        'settings.import.error.file-read': 'Could not read the file.',
        'settings.import.error.invalid-config': 'The server rejected imported fields; fix the marked fields and preview again.',
        'settings.import.error.write-failed': 'Import failed; configuration is unchanged. Check storage permissions.',
        'settings.import.error.invalid-request': 'Import request was invalid; configuration was not saved.',
        'settings.import.error.network': 'Import failed; check the connection and try again.',
        'settings.import.error.generic': 'Import failed; please try again.',
        'settings.import.conflict': 'Configuration was updated in another window. Reload it, then validate and preview again before importing.',
      },
      zh: {
        'label': '今日消耗',
        'hint': '今日估算消耗，点击查看明细与预算',
        'loading': '正在读取…',
        'error': '暂时无法读取',
        'retry': '重试',
        'refresh': '刷新',
        'refreshing': '刷新中…',
        'period.peak': '当前：高峰时段',
        'period.offpeak': '当前：空闲时段',
        'stale': '更新失败，显示上次结果',
        'pill.over': '超预算',
        'section.budgets': '预算',
        'heading.today': '今日消耗',
        'heading.week': '近 7 天消耗',
        'heading.month': '本月消耗',
        'heading.session': '本会话消耗',
        'heading.custom': '自定义范围',
        'tab.today': '今日',
        'tab.week': '7 天',
        'tab.month': '本月',
        'tab.session': '本会话',
        'tab.custom': '范围',
        'range.title': '日期',
        'range.from': '开始',
        'range.to': '结束',
        'range.apply': '应用',
        'range.yesterday': '昨天',
        'range.lastWeek': '上周',
        'range.lastMonth': '上月',
        'range.invalid': '请选择不晚于今天的有效区间。',
        'range.outside': '所选范围早于保留窗口（最早 {from}）。',
        'range.expired': '所选自定义范围已不在保留窗口内，已切换回今日。',
        'range.empty': '所选范围内没有可显示的数据。',
        'range.clamped': '已收缩到保留窗口：{from} – {to}。',
        'compare.up': '较上期 +{amount}（+{percent}）',
        'compare.down': '较上期 -{amount}（-{percent}）',
        'compare.same': '较上期持平',
        'compare.unavailable': '较上期 —',
        'session.current': '本会话',
        'session.share': '占总消耗 {percent}',
        'session.copy': '复制会话 ID',
        'session.copied': '已复制会话 ID',
        'session.id': '会话 ID',
        'session.empty': '本会话还没有用量。',
        'session.open': '打开会话',
        'session.openFailed': '无法打开该会话，请改用复制 ID。',
        'session.project': '项目',
        'detail.project': '项目',
        'detail.back': '返回',
        'detail.title': '会话明细',
        'detail.projectTitle': '项目明细',
        'detail.open': '打开会话明细',
        'detail.copy': '复制',
        'detail.empty': '当前历史窗口内没有该会话的用量。',
        'detail.projectEmpty': '当前历史窗口内没有该项目的用量。',
        'detail.legacy': 'v2.1.0 之前的账本可能没有会话级 tokens。',
        'detail.share': '占历史总消耗 {percent}',
        'detail.setBudget': '设置预算',
        'detail.projectBudgetTitle': '项目预算',
        'section.projects': '按项目',
        'project.unassigned': '未归属项目 / 会话外调用',
        'project.unassignedHint': '缺少项目元数据或会话外调用',
        'project.meta': '{sessions} 个会话 · {calls} 次调用',
        'project.empty': '该范围内没有项目元数据。',
        'project.open': '打开项目明细',
        'project.duplicate': '{name} #{suffix}',
        'project.budget': '本月预算 {spent} / {limit}（{percent}）',
        'project.monthSpent': '本月已用 {amount}',
        'export.partial': '导出使用了精简数据，可能缺少部分会话。',
        'trend.title': '预算趋势',
        'trend.chart': '月度预算趋势',
        'trend.month': '{month}：{amount} · {count} 天超预算',
        'trend.average': '日均 {amount}',
        'trend.overDays': '{count} 天超日预算',
        'trend.partial': '仅显示 {date} 以来的记录，更早月份未显示。',
        'trend.budgetNote': '历史月份按当前日预算 {amount} 统计。',
        'backup.open': '账本备份',
        'backup.title': '账本备份',
        'backup.loading': '正在读取备份…',
        'backup.empty': '还没有滚动备份。',
        'backup.invalid': '不可用',
        'backup.restore': '恢复',
        'backup.confirm': '恢复这份备份？当前账本会先另存一份。',
        'backup.confirmTitle': '恢复这份备份？',
        'backup.done': '备份已恢复。',
        'backup.failed': '恢复失败',
        'backup.loadFailed': '备份列表读取失败。',
        'backup.item': '备份 {generation} · {time} · {size}',
        'backup.size': '{size}',
        'budget.daily': '今日预算',
        'budget.monthly': '本月预算',
        'budget.over': '超出 {amount}',
        'budget.scope.daily': '今日',
        'budget.scope.monthly': '本月',
        'budget.remaining': '{scope}剩余 {amount}',
        'budget.usedUp': '{scope}预算已用完',
        'budget.monthAllowance': '余下 {days} 天，日均可用 {allowance}',
        'section.purposes': '按用途',
        'section.models': '按模型',
        'section.sessions': '会话花费',
        'session.meta': '{calls} 次调用 · {tokens} tokens',
        'chart.title': '每日消耗',
        'chart.peak': '峰值 {amount} · {date}',
        'purpose.assistant': '对话',
        'purpose.compaction': '压缩摘要',
        'purpose.auto-review': '自动审查',
        'purpose.session-title': '标题生成',
        'purpose.timeline-report': '时间线报告',
        'purpose.other': '其他',
        'tokens': '{tokens} tokens',
        'sessions': '{count} 个会话',
        'calls': '{count} 次调用',
        'input': '输入',
        'cacheHit': '缓存命中',
        'output': '输出',
        'cache.rate': '缓存 {rate}',
        'stats.cache': '缓存命中 {rate} · 省 {amount}',
        'stats.cacheBrief': '缓存省 {amount}（命中 {rate}）',
        'stats.peak': '高峰 {peak} · 空闲 {offpeak}',
        'session.compact': '本会话 {amount}（{share}）',
        'peak.price': '高峰为空闲价的 {multiplier} 倍',
        'peak.samePrice': '已配置为 1 倍，与空闲同价',
        'peak.countdown': '{duration}后恢复空闲价（{time}，北京时间）',
        'peak.countdownBrief': '{duration}后恢复空闲价（{time}）',
        'offpeak.next': '下次高峰：{time}（北京时间，{duration}后）',
        'offpeak.nextBrief': '下次高峰：{time} · {duration}',
        'period.switching': '时段已切换，正在更新提示…',
        'duration.lessThanMinute': '不到 1 分钟',
        'duration.minutes': '{count} 分钟',
        'duration.hours': '{count} 小时',
        'duration.hoursMinutes': '{hours} 小时 {minutes} 分钟',
        'duration.days': '{count} 天',
        'duration.daysHours': '{days} 天 {hours} 小时',
        'time.today': '今天 {time}',
        'time.tomorrow': '明天 {time}',
        'time.monthDay': '{month}月{day}日',
        'time.yearMonthDay': '{year}年{month}月{day}日',
        'time.date': '{date} {time}',
        'forecast.day': '今日预计 {amount}',
        'forecast.month': '本月预计 {amount}',
        'forecast.over': '超预算',
        'lastCall': '最近一次 {amount}',
        'lastCall.model': '最近一次 {model} {amount}',
        'justNow': '刚刚',
        'minutesAgo': '{count} 分钟前',
        'hoursAgo': '{count} 小时前',
        'daysAgo': '{count} 天前',
        'export.csv': '导出 CSV',
        'export.json': '导出 JSON',
        'export.copy': '复制报告',
        'export.copied': '已复制',
        'export.failed': '复制失败',
        'notify.enable': '开启预算提醒',
        'notify.enabled': '预算提醒已开启',
        'notify.warnTitle': '今日消耗已达预算的 {threshold}',
        'notify.warnBody': '今日已用 {spent} / {limit}（{percent}）。',
        'notify.overTitle': '今日预算已用完',
        'notify.overBody': '今日已用 {spent} / {limit}（{percent}）。',
        'notify.monthly.warnTitle': '本月消耗已达预算的 {threshold}',
        'notify.monthly.warnBody': '本月已用 {spent} / {limit}（{percent}）。',
        'notify.monthly.overTitle': '本月预算已用完',
        'notify.monthly.overBody': '本月已用 {spent} / {limit}（{percent}）。',
        'notify.forecastTitle': '今日预计将超预算',
        'notify.forecastBody': '当前已用 {spent} / {limit}，按当前速度预计 {projected}。',
        'notify.monthly.forecastTitle': '本月预计将超预算',
        'notify.monthly.forecastBody': '当前已用 {spent} / {limit}，按当前速度预计 {projected}。',
        'notify.projectTitle': '{project} · {title}',
        'notify.projectBody': '{project}：{body}',
        'notify.anomalyTitle': '今日消耗异常升高',
        'notify.anomalyBody': '今日已用 {spent}，约为近期中位数 {baseline} 的 {ratio} 倍。',
        'updated': '更新于 {time}',
        'time.beijingTimestamp': '{time}（北京时间）',
        'confirm.cancel': '取消',
        'confirm.restore': '恢复备份',
        'confirm.discard': '放弃修改',
        'confirm.resetAll': '清除全部覆盖',
        'confirm.replaceImport': '替换并应用',
        'note': '按 DeepSeek 官方价格估算，可在配置里补充法定节假日。',
        'noUsage': '这个范围内还没有模型用量。',
        'unpriced': '另有 {tokens} tokens 属于未定价模型，未计入金额。',
        'failedLogs': '{count} 个会话日志读取失败，金额可能偏低。',
        'coverage.liveSince': '自动审查、标题生成等会话外调用自 {date} 起计入。',
        'readError': '用量读取失败。',
        'error.http': 'HTTP {status}',
        'error.network': '网络不可用',
        'error.invalidData': '响应数据无效',
        'error.unknown': '发生未知错误',
        'readOnly.warning': '只读模式：当前无法将用量写入账本，重启后本次新增数据会丢失。',
        'readOnly.restoreUnavailable': '只读模式下无法恢复备份。',
        'settings.open': '设置',
        'settings.title': '设置',
        'settings.back': '返回',
        'settings.loading': '正在读取配置…',
        'settings.loadFailed': '配置读取失败',
        'settings.retry': '重试',
        'settings.section.basic': '预算、历史与提醒',
        'settings.section.budget': '预算与历史',
        'settings.section.alerts': '提醒',
        'settings.field.dailyBudgetCNY': '今日预算',
        'settings.field.monthlyBudgetCNY': '本月预算',
        'settings.field.historyDays': '历史保留天数',
        'settings.field.budgetWarnRatio': '预算警戒线',
        'settings.field.anomalyAlerts': '异常提醒',
        'settings.field.anomalyMultiplier': '异常倍数',
        'settings.field.anomalyMinCNY': '异常金额下限',
        'settings.field.anomalyLookbackDays': '异常回看天数',
        'settings.field.forecastAlerts': '预测超支提醒',
        'settings.field.quietHoursEnabled': '免打扰时段',
        'settings.field.quietHoursStart': '免打扰开始时间',
        'settings.field.quietHoursEnd': '免打扰结束时间',
        'settings.hint.budget': '¥；0 表示隐藏预算',
        'settings.hint.historyDays': '整数 31–365；增大后会后台重扫历史',
        'settings.hint.budgetWarnRatio': '百分比，例如 80 或 87.5；100% 始终是超预算阈值',
        'settings.hint.anomalyMultiplier': '今日金额达到近期中位数的多少倍时提醒',
        'settings.hint.anomalyMinCNY': '¥；0 表示不设金额下限',
        'settings.hint.anomalyLookbackDays': '最近 N 个有消费日的中位数，不是最近 N 个自然日',
        'settings.hint.anomalyAlertsOff': '异常提醒已关闭；下方参数仍可编辑，但当前不会触发异常提醒',
        'settings.hint.forecastAlerts': '今日 / 本月预测超支且实际尚未达到预算警戒线时提醒，每天 / 每月最多一次',
        'settings.hint.quietHours': '北京时间（UTC+8）；支持跨午夜；时段内暂停发送提醒，结束后可补发',
        'settings.hint.quietHoursOff': '免打扰已关闭；下方时间仍可编辑，但当前不会静默提醒',
        'settings.hint.quietHoursTime': '北京时间（UTC+8）；包含开始时刻、不包含结束时刻；起止相同表示全天免打扰',
        'settings.unit.cny': '¥',
        'settings.unit.percent': '%',
        'settings.unit.days': '天',
        'settings.unit.multiplier': '倍',
        'settings.source.default': '默认值',
        'settings.source.patch': '配置文件（cordis.patch.yml）',
        'settings.source.settings': '面板设置',
        'settings.source.file': '设置文件',
        'settings.restoreInherit': '恢复继承值',
        'settings.restoreNote': '恢复继承值不会修改 cordis.patch.yml；若其中仍配置了该字段，将回到配置文件的值。',
        'settings.save': '保存',
        'settings.saving': '保存中…',
        'settings.saved': '已保存，立即生效',
        'settings.savedRebuild': '已保存，立即生效；正在后台重建历史',
        'settings.invalidFields': '请先修正标出的字段。',
        'settings.unsavedConfirm': '有未保存的修改，确定放弃吗？',
        'settings.unsavedImportItem': '导入草稿（尚未应用）',
        'settings.unsavedTitle': '放弃未保存的修改？',
        'settings.conflict': '配置已在其他窗口更新',
        'settings.reloadDiscard': '重新加载（放弃修改）',
        'settings.reload': '重新加载',
        'settings.conflictHint': '请重新加载最新配置后再保存。',
        'settings.writeFailed': '保存失败，配置未生效，请检查存储权限',
        'settings.invalidRequest': '请求无效，配置未保存',
        'settings.genericError': '保存失败，请稍后重试',
        'settings.error.type': '类型不正确',
        'settings.error.range': '超出允许范围',
        'settings.error.integer': '必须是整数',
        'settings.error.format': '格式不正确',
        'settings.error.unknown-key': '未知配置项',
        'settings.error.too-many': '超出数量上限',
        'settings.error.unknown-field': '包含未知字段',
        'settings.error.generic': '输入无效',
        'settings.section.advanced': '高级',
        'settings.field.peakMultiplier': '高峰倍率',
        'settings.field.holidayCalendar': '节假日日历',
        'settings.field.holidays': '假日列表',
        'settings.field.makeupWorkdays': '调休上班日',
        'settings.field.prices': '价格覆盖（JSON）',
        'settings.field.projectBudgets': '项目预算',
        'settings.hint.peakMultiplier': '高峰相对空闲价的倍率，只接受正数',
        'settings.hint.holidayCalendar': '关闭后只用下方两个日期列表判定峰谷',
        'settings.hint.holidays': 'YYYY-MM-DD 真实日历日，最多 1000 项；同一天同时在两个列表时以调休上班日为准',
        'settings.hint.makeupWorkdays': 'YYYY-MM-DD 真实日历日，最多 1000 项；同一天与假日列表冲突时以本列表为准',
        'settings.hint.calendarPrecedence': '同一天同时出现在两个列表时，以调休上班日为准。',
        'settings.hint.prices': '只写需要覆盖的字段；provider/model 优先于裸模型；缺失字段回退基础价；保存后历史金额会按新价格重新估算。',
        'settings.hint.projectBudgets': '按项目设置今日 / 本月预算；0 或留空表示该维度不设预算。项目 key 来自工作区路径，移动或重命名项目后需要重新设置。',
        'settings.projectBudgets.empty': '本月还没有可设置预算的项目；可打开项目明细并点击「设置预算」。',
        'settings.projectBudgets.clear': '清除',
        'settings.prices.format': '格式化',
        'settings.prices.templateTitle': '示例模板',
        'settings.prices.template': '填入示例模板',
        'settings.prices.clear': '清除价格覆盖',
        'settings.prices.invalidJson': 'JSON 语法不正确',
        'settings.prices.preview': '当前生效价格（¥ / 百万 tokens）',
        'settings.prices.previewEmpty': '暂无生效价格数据',
        'settings.prices.cacheHit': '命中',
        'settings.prices.cacheMiss': '未命中',
        'settings.prices.cacheWrite': '写入',
        'settings.prices.output': '输出',
        'settings.holidays.add': '添加',
        'settings.holidays.remove': '删除',
        'settings.holidays.placeholder': 'YYYY-MM-DD（多个可用逗号分隔）',
        'settings.holidays.bulk': '批量粘贴日期',
        'settings.holidays.bulkPlaceholder': '粘贴多个日期，用逗号、空格或换行分隔',
        'settings.holidays.bulkAdd': '批量添加',
        'settings.holidays.clear': '清空列表',
        'settings.holidays.empty': '暂无日期',
        'settings.holidays.invalid': '请输入真实日期，格式 YYYY-MM-DD',
        'settings.holidays.duplicate': '日期已存在',
        'settings.holidays.tooMany': '最多 1000 项',
        'settings.holidays.pending': '请先点击「添加」把已输入的日期加入列表，再保存。',
        'settings.holidays.count': '共 {count} 项',
        'settings.resetAll': '清除全部面板覆盖',
        'settings.resetAllHint': '当前有 {count} 项面板覆盖',
        'settings.resetAllConfirm': '将清除全部面板覆盖（共 {count} 项）。若 cordis.patch.yml 中仍配置了这些字段，将回到配置文件的值；不会修改 cordis.patch.yml。继续吗？',
        'settings.resetAllTitle': '清除全部面板覆盖？',
        'settings.resetAllDone': '已清除全部面板覆盖，立即生效',
        'settings.resetAllDoneRebuild': '已清除全部面板覆盖，立即生效；正在后台重建历史',
        'settings.warnings.title': '已忽略无效配置',
        'settings.warnings.item': '{field}：{reason}（来源：{source}）',
        'settings.warnings.note': '被忽略的项已回退默认值或面板覆盖。',
        'settings.warnings.config': '配置',
        'settings.section.migration': '配置迁移',
        'settings.migration.hint': '只导出面板设置中的覆盖项，不包含账本、路径、profile 或 cordis.patch.yml。导入会先校验并显示差异，确认后才写入。',
        'settings.migration.blocked': '请先保存或放弃当前表单修改，再导出或导入配置。',
        'settings.export.title': '导出面板覆盖',
        'settings.export.copy': '复制配置 JSON',
        'settings.export.download': '下载配置 JSON',
        'settings.export.empty': '当前没有面板覆盖可导出。',
        'settings.export.copied': '配置 JSON 已复制',
        'settings.export.copyFailed': '复制失败，请改用下载 JSON。',
        'settings.import.title': '导入配置包',
        'settings.import.file': '选择 JSON 文件',
        'settings.import.fileHint': '本地读取，最大 64 KiB',
        'settings.import.text': '配置包 JSON',
        'settings.import.textPlaceholder': '在此粘贴配置包 JSON',
        'settings.import.preview': '校验并预览',
        'settings.import.clear': '清空导入输入',
        'settings.import.mode': '导入模式',
        'settings.import.mode.merge': '合并导入（只改包内字段）',
        'settings.import.mode.replace': '替换导入（移除包内未出现的当前覆盖）',
        'settings.import.apply': '应用导入',
        'settings.import.confirmReplace': '替换导入将移除 {count} 项当前面板覆盖：{fields}。继续吗？',
        'settings.import.confirmReplaceTitle': '确认替换导入',
        'settings.import.done': '已导入并立即生效',
        'settings.import.doneRebuild': '已导入并立即生效；正在后台重建历史',
        'settings.import.noChanges': '导入内容与当前配置一致，无需应用。',
        'settings.import.errorsTitle': '导入校验失败',
        'settings.import.fieldError': '{field}：{reason}',
        'settings.import.previewTitle': '差异预览',
        'settings.import.counts': '新增 {new} · 修改 {changed} · 未变化 {unchanged} · 将清除 {cleared} · 错误 {invalid}',
        'settings.import.count.new': '新增 {count}',
        'settings.import.count.changed': '修改 {count}',
        'settings.import.count.unchanged': '未变化 {count}',
        'settings.import.count.cleared': '将清除 {count}',
        'settings.import.count.invalid': '错误 {count}',
        'settings.import.showUnchanged': '显示未变化（{count}）',
        'settings.import.expandValue': '展开完整值',
        'settings.import.fileLoaded': '已读取 {name} · {size}',
        'settings.import.current': '当前：{value}（{source}）',
        'settings.import.imported': '导入：{value}',
        'settings.import.cleared': '导入后清除面板覆盖（使用继承值）',
        'settings.import.status.new': '新增',
        'settings.import.status.changed': '修改',
        'settings.import.status.unchanged': '未变化',
        'settings.import.status.cleared': '将清除',
        'settings.import.status.invalid': '无效',
        'settings.import.exportedAt': '导出时间：{time}',
        'settings.import.bool.true': '开启',
        'settings.import.bool.false': '关闭',
        'settings.import.error.empty': '请粘贴或选择配置包 JSON。',
        'settings.import.error.too-large': '配置包超过 64 KiB 上限。',
        'settings.import.error.json': 'JSON 语法不正确。',
        'settings.import.error.format': '不是 today-spend 配置包（format 缺失或不匹配）。',
        'settings.import.error.version': '不支持的配置包版本。',
        'settings.import.error.type': '配置包结构或字段类型不正确。',
        'settings.import.error.unknown-key': '配置包包含未知或危险键。',
        'settings.import.error.file-type': '请选择文本 JSON 文件。',
        'settings.import.error.file-read': '文件读取失败。',
        'settings.import.error.invalid-config': '导入内容未通过服务端校验，请修正标出的字段并重新预览。',
        'settings.import.error.write-failed': '导入失败，配置未生效，请检查存储权限。',
        'settings.import.error.invalid-request': '导入请求无效，配置未保存。',
        'settings.import.error.network': '导入失败，请检查连接后重试。',
        'settings.import.error.generic': '导入失败，请稍后重试。',
        'settings.import.conflict': '配置已在其他窗口更新；请重新加载配置并重新校验预览后再导入。',
      },
    }

    const style = {
      anchor: {
        position: 'relative',
        display: 'inline-flex',
        minWidth: 0,
        fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
        lineHeight: 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',
      },
      trigger: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        boxSizing: 'border-box',
        maxWidth: '100%',
        padding: '1px 8px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-tertiary)',
        font: 'inherit',
        fontVariantNumeric: 'tabular-nums',
        lineHeight: 'inherit',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
      },
      label: {
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      amount: {
        flex: '0 0 auto',
        fontWeight: '600',
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
      },
      amountMuted: {
        flex: '0 0 auto',
        color: 'var(--dsw-alias-label-tertiary)',
        fontWeight: '400',
        whiteSpace: 'nowrap',
      },
      card: {
        position: 'absolute',
        bottom: 'calc(100% + 8px)',
        right: 0,
        zIndex: 1100,
        boxSizing: 'border-box',
        width: 'min(380px, calc(100vw - 24px))',
        maxHeight: 'min(540px, calc(100dvh - 160px))',
        overflowX: 'hidden',
        overflowY: 'auto',
        padding: '16px',
        border: 0,
        borderRadius: 'var(--dsw-radius-lg)',
        background: 'var(--dsw-specific-menu)',
        backdropFilter: 'var(--dsw-menu-backdrop-filter)',
        boxShadow: 'var(--dsw-elevation-prominent)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        lineHeight: '18px',
        textAlign: 'left',
        cursor: 'default',
        outline: 'none',
      },
      cardWide: {
        width: 'min(680px, calc(100vw - 24px))',
        maxHeight: 'min(720px, calc(100dvh - 120px))',
      },
      headRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
      },
      headActions: { display: 'flex', alignItems: 'center', gap: '6px', flex: 'none' },
      rangeForm: {
        marginTop: '8px',
        padding: '8px',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-bg-layer-2)',
      },
      rangeRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '6px' },
      rangeField: { display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '11px' },
      dateInput: {
        boxSizing: 'border-box',
        width: '132px',
        minHeight: '30px',
        padding: '3px 6px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontSize: '12px',
      },
      rangeQuick: { display: 'flex', flexWrap: 'wrap', gap: '2px 10px', marginTop: '4px' },
      title: { color: 'var(--dsw-alias-label-primary)', fontSize: '13px', fontWeight: '600' },
      badge: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        padding: '2px 10px 2px 9px',
        borderRadius: '999px',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: '11px',
        lineHeight: '18px',
        whiteSpace: 'nowrap',
      },
      statusDot: {
        width: '6px',
        height: '6px',
        flex: '0 0 auto',
        borderRadius: '999px',
        background: 'currentColor',
      },
      status: {
        flex: '0 0 auto',
        fontSize: '11px',
        fontWeight: '500',
        whiteSpace: 'nowrap',
      },
      chevron: {
        flex: 'none',
        opacity: 0.65,
        transition: 'transform 120ms ease',
      },
      tabs: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '2px',
        marginTop: '10px',
        padding: '2px',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-bg-layer-2)',
      },
      tab: {
        flex: '1 1 0',
        boxSizing: 'border-box',
        minHeight: '28px',
        padding: '4px 8px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-tertiary)',
        font: 'inherit',
        fontSize: '12px',
        lineHeight: '18px',
        cursor: 'pointer',
      },
      tabActive: {
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: '600',
      },
      amountBig: {
        marginTop: '10px',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '24px',
        fontWeight: '650',
        letterSpacing: '0.2px',
        fontVariantNumeric: 'tabular-nums',
      },
      muted: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '12px' },
      summaryDate: { fontSize: '11px', fontVariantNumeric: 'tabular-nums' },
      stats: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '2px 10px',
        marginTop: '4px',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: '11px',
        lineHeight: '16px',
        fontVariantNumeric: 'tabular-nums',
      },
      divider: {
        height: 0,
        margin: '10px 0',
        borderTop: '0.5px solid var(--dsw-alias-border-l2)',
      },
      budgetRow: { marginTop: '8px' },
      budgetHead: {
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: '12px',
        fontSize: '12px',
      },
      budgetLabel: { color: 'var(--dsw-alias-label-tertiary)' },
      budgetValue: { color: 'var(--dsw-alias-label-secondary)', fontVariantNumeric: 'tabular-nums' },
      budgetTrack: {
        height: '4px',
        marginTop: '4px',
        borderRadius: '999px',
        background: 'var(--dsw-alias-bg-layer-2)',
        overflow: 'hidden',
      },
      budgetFill: { height: '100%', borderRadius: '999px' },
      sectionTitle: {
        marginTop: '12px',
        marginBottom: '3px',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: '11px',
      },
      row: {
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: '12px',
        lineHeight: '20px',
      },
      rowLabel: {
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        color: 'var(--dsw-alias-label-secondary)',
      },
      rowValue: {
        flex: '0 0 auto',
        color: 'var(--dsw-alias-label-primary)',
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
      },
      sessionRow: { display: 'flex', alignItems: 'center', gap: '6px' },
      sessionMain: { flex: '1 1 auto', minWidth: 0, cursor: 'pointer' },
      copyButton: {
        flex: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: '28px',
        minHeight: '28px',
        padding: '0 6px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-tertiary)',
        font: 'inherit',
        fontSize: '11px',
        lineHeight: '18px',
        cursor: 'pointer',
      },
      detailId: {
        display: 'flex',
        alignItems: 'baseline',
        gap: '8px',
        marginTop: '2px',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: '11px',
        lineHeight: '16px',
        wordBreak: 'break-all',
      },
      chartLabels: {
        display: 'flex',
        gap: '3px',
        marginTop: '2px',
      },
      chartLabel: {
        flex: '1 1 0',
        textAlign: 'center',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: '10px',
        lineHeight: '14px',
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
      },
      visuallyHidden: {
        position: 'absolute',
        width: '1px',
        height: '1px',
        overflow: 'hidden',
        clip: 'rect(0 0 0 0)',
        whiteSpace: 'nowrap',
      },
      chartHeader: {
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: '12px',
        marginTop: '12px',
      },
      chart: {
        display: 'flex',
        alignItems: 'flex-end',
        gap: '3px',
        height: '44px',
        marginTop: '6px',
      },
      chartCol: {
        flex: '1 1 0',
        height: '100%',
        display: 'flex',
        alignItems: 'flex-end',
      },
      chartBar: {
        width: '100%',
        minHeight: '2px',
        borderRadius: '2px',
        background: 'var(--dsw-alias-brand-primary)',
      },
      trend: {
        display: 'flex',
        alignItems: 'flex-end',
        gap: '4px',
        height: '38px',
        marginTop: '4px',
      },
      trendCol: {
        flex: '1 1 0',
        height: '100%',
        display: 'flex',
        alignItems: 'flex-end',
        minWidth: 0,
      },
      trendBar: {
        width: '100%',
        minHeight: '2px',
        borderRadius: '2px',
        background: 'var(--dsw-alias-brand-primary)',
      },
      trendBarOver: { background: 'var(--dsw-alias-state-error-primary)' },
      trendLabels: { display: 'flex', gap: '4px', marginTop: '2px' },
      trendLabel: {
        flex: '1 1 0',
        minWidth: 0,
        overflow: 'hidden',
        textAlign: 'center',
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: '10px',
        lineHeight: '14px',
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
      },
      modelName: {
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12px',
        fontWeight: '600',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      actions: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '2px 12px',
        marginTop: '8px',
      },
      footerActions: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px',
        marginTop: '10px',
      },
      footerRow: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '6px 8px',
        marginTop: '6px',
      },
      footerButtons: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: '6px',
      },
      linkButton: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '28px',
        padding: '3px 6px',
        margin: '-3px -6px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'transparent',
        color: 'var(--dsw-alias-brand-primary)',
        font: 'inherit',
        fontSize: '12px',
        cursor: 'pointer',
      },
      secondaryButton: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '6px',
        boxSizing: 'border-box',
        minHeight: '30px',
        padding: '0 10px',
        margin: '0',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        font: 'inherit',
        fontSize: '12px',
        fontWeight: '500',
        lineHeight: '18px',
        whiteSpace: 'nowrap',
        cursor: 'pointer',
        transition: 'background-color 120ms ease, border-color 120ms ease, color 120ms ease',
      },
      secondaryButtonActive: {
        background: 'var(--dsw-alias-interactive-bg-hover)',
        borderColor: 'var(--dsw-alias-brand-primary)',
        color: 'var(--dsw-alias-brand-primary)',
        fontWeight: '600',
      },
      secondaryButtonBusy: {
        background: 'transparent',
        borderColor: 'var(--dsw-alias-border-l2)',
        color: 'var(--dsw-alias-label-tertiary)',
        opacity: 0.65,
        cursor: 'not-allowed',
      },
      linkButtonBusy: { opacity: 0.55, cursor: 'not-allowed' },
      error: { color: 'var(--dsw-alias-state-error-primary)' },
      warn: { color: 'var(--dsw-alias-state-warn-primary)' },
      readOnlyBanner: {
        marginTop: '8px',
        padding: '6px 8px',
        border: '0.5px solid var(--dsw-alias-state-warn-primary)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-state-warn-primary)',
        fontSize: '11px',
        lineHeight: '16px',
      },
      brand: { color: 'var(--dsw-alias-brand-primary)' },
      settings: { marginTop: '8px' },
      settingsHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
      settingsSection: {
        marginTop: '12px',
        paddingTop: '8px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2)',
      },
      settingsField: { marginTop: '10px' },
      settingsLabelRow: {
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: '8px',
        flexWrap: 'wrap',
      },
      settingsLabel: { color: 'var(--dsw-alias-label-primary)', fontSize: '12px', fontWeight: '500' },
      settingsSource: {
        color: 'var(--dsw-alias-label-tertiary)',
        fontSize: '10px',
        lineHeight: '14px',
        whiteSpace: 'nowrap',
      },
      settingsControlRow: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px' },
      settingsInput: {
        boxSizing: 'border-box',
        flex: '1 1 auto',
        minWidth: 0,
        minHeight: '32px',
        padding: '4px 8px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontSize: '12px',
      },
      settingsHint: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11px', lineHeight: '15px', marginTop: '2px' },
      settingsError: { color: 'var(--dsw-alias-state-error-primary)', fontSize: '11px', lineHeight: '15px', marginTop: '2px' },
      settingsBanner: {
        marginTop: '8px',
        padding: '6px 8px',
        border: '0.5px solid var(--dsw-alias-state-warn-primary)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-state-warn-primary)',
        fontSize: '11px',
        lineHeight: '16px',
      },
      settingsSuccess: { color: 'var(--dsw-alias-state-success-primary)', fontSize: '11px', lineHeight: '16px', marginTop: '4px' },
      settingsFooter: {
        position: 'sticky',
        bottom: '-16px',
        zIndex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        marginTop: '12px',
        padding: '8px 0 4px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-specific-menu)',
      },
      settingsSave: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        minHeight: '32px',
        padding: '0 14px',
        border: '0.5px solid transparent',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary))',
        color: 'var(--dsw-alias-label-primary-foreground, #fff)',
        font: 'inherit',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
      },
      settingsSaveDisabled: {
        borderColor: 'var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-tertiary)',
        opacity: 1,
        cursor: 'not-allowed',
      },
      settingsImportApply: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        minHeight: '32px',
        padding: '0 12px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        font: 'inherit',
        fontSize: '12px',
        fontWeight: '500',
        cursor: 'pointer',
      },
      settingsImportApplyDisabled: {
        borderColor: 'var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-tertiary)',
        cursor: 'not-allowed',
      },
      settingsNote: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11px', lineHeight: '15px', marginTop: '4px' },
      settingsCheckboxLabel: { display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--dsw-alias-label-primary)' },
      settingsList: { marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '2px' },
      settingsListItem: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' },
      settingsTextarea: {
        boxSizing: 'border-box',
        width: '100%',
        minHeight: '96px',
        resize: 'vertical',
        padding: '6px 8px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: '11px',
        lineHeight: '16px',
      },
      settingsPrices: { marginTop: '4px', fontSize: '11px', lineHeight: '16px', fontVariantNumeric: 'tabular-nums' },
      settingsSectionTitle: {
        marginTop: '14px',
        paddingTop: '8px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2)',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12px',
        fontWeight: '600',
      },
      settingsPriceName: { color: 'var(--dsw-alias-label-secondary)', fontWeight: '500' },
      settingsResetRow: {
        marginTop: '12px',
        paddingTop: '8px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2)',
      },
      settingsPreviewList: { marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '4px' },
      settingsPreviewRow: {
        padding: '5px 7px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-bg-layer-1)',
        fontSize: '11px',
        lineHeight: '16px',
      },
      settingsSectionBlock: {
        marginTop: '12px',
        paddingTop: '10px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2)',
      },
      settingsSectionHeading: {
        margin: '0 0 4px',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12px',
        fontWeight: '600',
      },
      settingsFieldset: { margin: 0, padding: 0, border: 'none', minWidth: 0 },
      settingsGrid: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
        columnGap: '12px',
      },
      settingsDetails: {
        marginTop: '12px',
        paddingTop: '8px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2)',
      },
      settingsDetailsSummary: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        minHeight: '28px',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
      },
      settingsDetailsBody: { marginTop: '6px' },
      settingsInlineToggle: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        marginTop: '6px',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        cursor: 'pointer',
      },
      settingsImportCounts: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '2px 6px',
        marginTop: '4px',
        fontSize: '11px',
        lineHeight: '18px',
      },
      settingsImportCount: { fontWeight: '600', fontVariantNumeric: 'tabular-nums' },
      settingsImportCountZero: {
        color: 'var(--dsw-alias-label-tertiary)',
        fontVariantNumeric: 'tabular-nums',
      },
      settingsImportCountSep: { color: 'var(--dsw-alias-label-tertiary)' },
      settingsPreviewStatus: { fontSize: '11px', fontWeight: '600' },
      settingsPreviewMore: { marginTop: '3px' },
      settingsPreviewFull: {
        margin: '3px 0 0',
        padding: '5px 6px',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: '11px',
        lineHeight: '16px',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
      },
      settingsDateChips: { display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '4px' },
      settingsDateChip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '2px',
        padding: '1px 3px 1px 7px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: '999px',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        lineHeight: '18px',
        fontVariantNumeric: 'tabular-nums',
      },
      settingsDateChipRemove: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: '26px',
        minHeight: '26px',
        padding: '0 3px',
        border: 'none',
        borderRadius: '999px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-tertiary)',
        font: 'inherit',
        fontSize: '11px',
        cursor: 'pointer',
      },
      settingsTemplatePre: {
        margin: '4px 0 0',
        padding: '6px 8px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-secondary)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: '11px',
        lineHeight: '16px',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
      },
      modalBackdrop: {
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '12px',
        background: 'rgba(0, 0, 0, 0.38)',
      },
      modal: {
        boxSizing: 'border-box',
        width: 'min(380px, calc(100vw - 24px))',
        padding: '14px',
        border: '0.5px solid var(--dsw-alias-border-l2)',
        borderRadius: 'var(--dsw-radius-lg)',
        background: 'var(--dsw-specific-menu)',
        boxShadow: 'var(--dsw-elevation-prominent)',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '12px',
        lineHeight: '18px',
        outline: 'none',
      },
      modalTitle: {
        margin: 0,
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '13px',
        fontWeight: '600',
      },
      modalMessage: { margin: '8px 0 0' },
      modalList: {
        margin: '8px 0 0',
        paddingLeft: '18px',
        maxHeight: '150px',
        overflowY: 'auto',
        color: 'var(--dsw-alias-label-secondary)',
      },
      modalActions: {
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'flex-end',
        gap: '6px',
        marginTop: '12px',
      },
      modalDangerButton: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        minHeight: '32px',
        padding: '0 12px',
        border: '0.5px solid var(--dsw-alias-state-error-primary)',
        borderRadius: 'var(--dsw-radius-sm)',
        background: 'var(--dsw-alias-state-error-primary)',
        color: 'var(--dsw-alias-label-primary-foreground, #fff)',
        font: 'inherit',
        fontSize: '12px',
        fontWeight: '600',
        cursor: 'pointer',
      },
      panelFooter: {
        position: 'sticky',
        bottom: '-16px',
        zIndex: 1,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '6px 8px',
        marginTop: '8px',
        padding: '8px 0 4px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-specific-menu)',
      },
      headerIconButton: {
        minWidth: '30px',
        padding: '0 6px',
      },
      collapsibleSection: {
        marginTop: '10px',
        paddingTop: '6px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2)',
      },
      collapsibleSummary: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        minHeight: '28px',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        fontWeight: '600',
        cursor: 'pointer',
      },
      collapsibleCount: {
        color: 'var(--dsw-alias-label-tertiary)',
        fontWeight: '400',
        fontVariantNumeric: 'tabular-nums',
      },
      collapsibleBody: { marginTop: '2px' },
      sessionMainButton: {
        flex: '1 1 auto',
        minWidth: 0,
        display: 'block',
        width: '100%',
        boxSizing: 'border-box',
        padding: 0,
        border: 'none',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
      },
    }

    /**
     * Format a CNY amount at a useful precision for very small spends.
     * @param {number} amount - CNY amount.
     * @returns {string} display text.
     */
    function money(amount) {
      if (!Number.isFinite(amount)) return '—'
      if (amount === 0) return '¥0'
      const digits = amount >= 1 ? 2 : amount >= 0.01 ? 3 : amount >= 0.0001 ? 4 : 6
      return `¥${amount.toFixed(digits)}`
    }

    /**
     * Format a token count compactly.
     * @param {number} count - token count.
     * @returns {string} display text.
     */
    function tokens(count) {
      if (!Number.isFinite(count)) return '0'
      if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`
      if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`
      return String(count)
    }

    /**
     * Format a ratio as a one-decimal percentage.
     * @param {number} value - ratio in 0–1.
     * @returns {string} display text.
     */
    function percent(value) {
      return Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—'
    }

    /**
     * Format an alert threshold ratio without a trailing `.0`.
     * @param {number} value - threshold ratio.
     * @returns {string} threshold percentage text.
     */
    function thresholdPercent(value) {
      return Number.isFinite(value) ? `${Math.round(value * 1000) / 10}%` : '—'
    }

    /**
     * Whether a value is a strict 24-hour wall-clock time in HH:MM form.
     * @param {unknown} value - candidate clock text.
     * @returns {boolean} true for 00:00–23:59.
     */
    function isClockText(value) {
      return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    }

    /**
     * Normalize alert settings field by field, falling back to defaults for
     * old snapshots or invalid server values.
     * @param {unknown} raw - snapshot `alerts` object.
     * @returns {{ budgetWarnRatio: number, anomaly: { enabled: boolean, multiplier: number, minCNY: number, lookbackDays: number }, forecast: { enabled: boolean }, quietHours: { enabled: boolean, start: string, end: string } }} normalized settings.
     */
    function normalizeAlerts(raw) {
      const source = raw !== null && typeof raw === 'object' ? raw : {}
      const anomaly = source.anomaly !== null && typeof source.anomaly === 'object' ? source.anomaly : {}
      const forecast = source.forecast !== null && typeof source.forecast === 'object' ? source.forecast : {}
      const quietHours = source.quietHours !== null && typeof source.quietHours === 'object' ? source.quietHours : {}
      return {
        budgetWarnRatio: typeof source.budgetWarnRatio === 'number'
          && Number.isFinite(source.budgetWarnRatio)
          && source.budgetWarnRatio > 0
          && source.budgetWarnRatio < 1
          ? source.budgetWarnRatio
          : DEFAULT_ALERTS.budgetWarnRatio,
        anomaly: {
          enabled: anomaly.enabled !== false,
          multiplier: typeof anomaly.multiplier === 'number'
            && Number.isFinite(anomaly.multiplier)
            && anomaly.multiplier > 1
            ? anomaly.multiplier
            : DEFAULT_ALERTS.anomaly.multiplier,
          minCNY: typeof anomaly.minCNY === 'number'
            && Number.isFinite(anomaly.minCNY)
            && anomaly.minCNY >= 0
            ? anomaly.minCNY
            : DEFAULT_ALERTS.anomaly.minCNY,
          lookbackDays: Number.isInteger(anomaly.lookbackDays)
            && anomaly.lookbackDays >= 3
            && anomaly.lookbackDays <= 30
            ? anomaly.lookbackDays
            : DEFAULT_ALERTS.anomaly.lookbackDays,
        },
        forecast: {
          enabled: forecast.enabled === true,
        },
        quietHours: {
          enabled: quietHours.enabled === true,
          start: isClockText(quietHours.start) ? quietHours.start : DEFAULT_ALERTS.quietHours.start,
          end: isClockText(quietHours.end) ? quietHours.end : DEFAULT_ALERTS.quietHours.end,
        },
      }
    }

    /**
     * Normalize one budget-like snapshot object, keeping zero-budget fields
     * available for project views while never producing NaN.
     * @param {unknown} raw - budget snapshot.
     * @param {boolean} monthly - include monthly days and allowance.
     * @param {string | undefined} day - current Beijing day.
     * @returns {{ limitCNY: number, spentCNY: number, ratio: number, remainingCNY: number, overCNY: number, remainingDays?: number, dailyAllowanceCNY?: number }} normalized budget.
     */
    function normalizeBudgetSnapshot(raw, monthly, day) {
      const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
      const limit = typeof source.limitCNY === 'number' && Number.isFinite(source.limitCNY) && source.limitCNY > 0
        ? source.limitCNY
        : 0
      const spent = typeof source.spentCNY === 'number' && Number.isFinite(source.spentCNY) && source.spentCNY >= 0
        ? source.spentCNY
        : 0
      const ratio = limit > 0
        ? (typeof source.ratio === 'number' && Number.isFinite(source.ratio) ? source.ratio : spent / limit)
        : 0
      const remaining = source.remainingCNY !== undefined
        && typeof source.remainingCNY === 'number'
        && Number.isFinite(source.remainingCNY)
        && source.remainingCNY >= 0
        ? source.remainingCNY
        : round6(Math.max(0, limit - spent))
      const over = source.overCNY !== undefined
        && typeof source.overCNY === 'number'
        && Number.isFinite(source.overCNY)
        && source.overCNY >= 0
        ? source.overCNY
        : round6(Math.max(0, spent - limit))
      if (!monthly) {
        return { limitCNY: limit, spentCNY: spent, ratio, remainingCNY: remaining, overCNY: over }
      }
      let days = 1
      if (typeof source.remainingDays === 'number' && Number.isFinite(source.remainingDays) && source.remainingDays >= 1) {
        days = source.remainingDays
      } else if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
        const [year, month, dayOfMonth] = day.split('-').map(Number)
        const inMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
        days = Math.max(1, inMonth - dayOfMonth + 1)
      }
      const allowance = typeof source.dailyAllowanceCNY === 'number'
        && Number.isFinite(source.dailyAllowanceCNY)
        && source.dailyAllowanceCNY >= 0
        ? source.dailyAllowanceCNY
        : limit > 0 && remaining > 0
          ? round6(remaining / days)
          : 0
      return {
        limitCNY: limit,
        spentCNY: spent,
        ratio,
        remainingCNY: remaining,
        overCNY: over,
        remainingDays: days,
        dailyAllowanceCNY: allowance,
      }
    }

    /**
     * Normalize the snapshot projectBudgets list for display and notifications.
     * Old snapshots without the field yield an empty list.
     * @param {unknown} raw - snapshot projectBudgets.
     * @param {string | undefined} day - current Beijing day.
     * @returns {Array<object>} normalized project budget entries in input order.
     */
    function normalizeProjectBudgets(raw, day) {
      if (!Array.isArray(raw)) return []
      const seen = new Set()
      const entries = []
      for (const item of raw) {
        if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
        if (typeof item.key !== 'string' || !PROJECT_KEY_PATTERN.test(item.key) || seen.has(item.key)) continue
        seen.add(item.key)
        const daily = normalizeBudgetSnapshot(item.daily, false, day)
        const monthly = normalizeBudgetSnapshot(item.monthly, true, day)
        const forecastSource = item.forecast !== null && typeof item.forecast === 'object' ? item.forecast : {}
        const normalizeForecast = part => {
          const source = part !== null && typeof part === 'object' ? part : {}
          const limit = typeof source.limitCNY === 'number' && Number.isFinite(source.limitCNY) && source.limitCNY >= 0
            ? source.limitCNY
            : 0
          const spent = typeof source.spentCNY === 'number' && Number.isFinite(source.spentCNY) && source.spentCNY >= 0
            ? source.spentCNY
            : 0
          const projected = typeof source.projectedCNY === 'number'
            && Number.isFinite(source.projectedCNY)
            && source.projectedCNY >= 0
            ? source.projectedCNY
            : spent
          return {
            spentCNY: spent,
            projectedCNY: projected,
            limitCNY: limit,
            overBudget: source.overBudget === true && limit > 0 && projected > limit,
          }
        }
        entries.push({
          key: item.key,
          name: typeof item.name === 'string' && item.name.length > 0 ? item.name : null,
          daily,
          monthly,
          forecast: { day: normalizeForecast(forecastSource.day), month: normalizeForecast(forecastSource.month) },
        })
      }
      return entries
    }

    /**
     * Format a wall-clock time in Beijing time (UTC+8).
     * @param {number} time - epoch milliseconds.
     * @returns {string} HH:MM, or empty string for invalid input.
     */
    function beijingClock(time) {
      if (!Number.isFinite(time)) return ''
      const date = new Date(time + 8 * 60 * 60 * 1000)
      if (!Number.isFinite(date.getTime())) return ''
      return date.toISOString().slice(11, 16)
    }

    /**
     * Parse an HH:MM clock text into minutes since midnight.
     * @param {unknown} value - candidate clock text.
     * @returns {number | null} minutes, or null for invalid input.
     */
    function parseClockMinutes(value) {
      if (!isClockText(value)) return null
      return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
    }

    /**
     * Whether one instant falls inside the configured Beijing-time quiet
     * window. Start is inclusive, end is exclusive; overnight ranges wrap
     * midnight and equal start/end mutes the whole day.
     * @param {number} time - epoch milliseconds.
     * @param {object} [quietHours] - raw or normalized quiet-hours settings.
     * @returns {boolean} true when notifications should be suppressed.
     */
    function inQuietHours(time, quietHours) {
      const settings = quietHours !== null && typeof quietHours === 'object' ? quietHours : {}
      if (settings.enabled !== true) return false
      const current = parseClockMinutes(beijingClock(time))
      if (current === null) return false
      const start = parseClockMinutes(settings.start)
      const end = parseClockMinutes(settings.end)
      const startMinute = start ?? parseClockMinutes(DEFAULT_ALERTS.quietHours.start)
      const endMinute = end ?? parseClockMinutes(DEFAULT_ALERTS.quietHours.end)
      if (startMinute === endMinute) return true
      if (startMinute < endMinute) return current >= startMinute && current < endMinute
      return current >= startMinute || current < endMinute
    }

    /**
     * Validate and normalise one snapshot's next-period boundary.
     * @param {unknown} next - raw `nextPeriod`.
     * @returns {{ at: number, period: 'peak' | 'offpeak' } | null} valid boundary.
     */
    function validNextPeriod(next) {
      if (next === null || typeof next !== 'object') return null
      if (!Number.isFinite(next.at)) return null
      if (next.period !== 'peak' && next.period !== 'offpeak') return null
      return { at: next.at, period: next.period }
    }

    /**
     * Format the next peak/off-peak boundary in Beijing time with a relative day
     * label when it falls today or tomorrow.
     * @param {number} at - epoch milliseconds of the boundary.
     * @param {number} now - epoch milliseconds of now.
     * @param {Function} t - translator.
     * @returns {string} display text, or empty string for invalid input.
     */
    function formatBeijingBoundary(at, now, t) {
      if (!Number.isFinite(at) || !Number.isFinite(now)) return ''
      const time = beijingClock(at)
      if (time === '') return ''
      const atDay = beijingDate(at)
      const nowDay = beijingDate(now)
      const atNumber = Date.parse(`${atDay}T00:00:00Z`) / 86_400_000
      const nowNumber = Date.parse(`${nowDay}T00:00:00Z`) / 86_400_000
      const diff = Math.round(atNumber - nowNumber)
      if (diff === 0) return t('time.today', { time })
      if (diff === 1) return t('time.tomorrow', { time })
      const [year, month, day] = atDay.split('-').map(Number)
      const sameYear = atDay.slice(0, 4) === nowDay.slice(0, 4)
      const date = sameYear
        ? t('time.monthDay', { month: String(month), day: String(day) })
        : t('time.yearMonthDay', { year: String(year), month: String(month), day: String(day) })
      return t('time.date', { date, time })
    }

    /**
     * Format a remaining duration, rounding up to the minute and omitting
     * minutes once the value reaches a whole day.
     * @param {number} ms - remaining milliseconds.
     * @param {Function} t - translator.
     * @returns {string} display text, or empty string for non-positive input.
     */
    function formatDuration(ms, t) {
      if (!Number.isFinite(ms) || ms <= 0) return ''
      if (ms < 60_000) return t('duration.lessThanMinute')
      const totalMinutes = Math.ceil(ms / 60_000)
      if (totalMinutes < 60) return t('duration.minutes', { count: String(totalMinutes) })
      if (totalMinutes < 24 * 60) {
        const hours = Math.floor(totalMinutes / 60)
        const minutes = totalMinutes % 60
        if (minutes === 0) return t('duration.hours', { count: String(hours) })
        return t('duration.hoursMinutes', { hours: String(hours), minutes: String(minutes) })
      }
      const days = Math.floor(totalMinutes / (24 * 60))
      const hours = Math.floor((totalMinutes % (24 * 60)) / 60)
      if (hours === 0) return t('duration.days', { count: String(days) })
      return t('duration.daysHours', { days: String(days), hours: String(hours) })
    }

    /**
     * Resolve the effective period at one instant from the latest snapshot,
     * flipping locally as soon as a known boundary is reached.
     * @param {object | undefined} value - snapshot.
     * @param {number} now - epoch milliseconds.
     * @returns {{ period: 'peak' | 'offpeak', switched: boolean, boundary: { at: number, period: 'peak' | 'offpeak' } | null }} effective period.
     */
    function effectivePeriod(value, now) {
      const base = value?.period === 'peak' ? 'peak' : 'offpeak'
      const next = validNextPeriod(value?.nextPeriod)
      if (next !== null && Number.isFinite(now) && now >= next.at) {
        return { period: next.period, switched: true, boundary: null }
      }
      return { period: base, switched: false, boundary: next }
    }

    /**
     * Key for a boundary that has just been crossed and still needs a refresh.
     * @param {object | undefined} value - snapshot.
     * @param {number} now - epoch milliseconds.
     * @returns {number | null} overdue boundary timestamp, or null.
     */
    function boundaryReloadKey(value, now) {
      const next = validNextPeriod(value?.nextPeriod)
      if (next === null || !Number.isFinite(now) || now < next.at) return null
      return next.at
    }

    /**
     * Build the period badge/hint model from a snapshot and current time.
     * Color is intentionally left to the renderer so it follows the effective
     * period only: peak orange, off-peak green.
     * @param {object | undefined} value - snapshot.
     * @param {number} now - epoch milliseconds.
     * @param {Function} t - translator.
     * @returns {{ period: 'peak' | 'offpeak', switched: boolean, text: string, brief: string }} notice model; `text` is the complete tooltip, `brief` the condensed visible hint.
     */
    function periodNotice(value, now, t) {
      const effective = effectivePeriod(value, now)
      if (value === undefined || value === null) {
        return { period: effective.period, switched: false, text: '', brief: '' }
      }
      if (effective.switched) {
        const switching = t('period.switching')
        return { period: effective.period, switched: true, text: switching, brief: switching }
      }
      const rawMultiplier = value.peakMultiplier
      let multiplier = null
      if (typeof rawMultiplier === 'number' && Number.isFinite(rawMultiplier) && rawMultiplier > 0) {
        const rounded = Number(rawMultiplier.toFixed(2))
        multiplier = rounded > 0 ? rounded : rawMultiplier
      }
      const boundary = effective.boundary
      if (effective.period === 'peak') {
        const parts = []
        const briefParts = []
        if (multiplier !== null) {
          const price = multiplier === 1
            ? t('peak.samePrice')
            : t('peak.price', { multiplier: String(multiplier) })
          parts.push(price)
          if (multiplier !== 2) briefParts.push(price)
        }
        if (boundary !== null && boundary.period === 'offpeak' && Number.isFinite(now) && boundary.at > now) {
          const duration = formatDuration(boundary.at - now, t)
          const time = formatBeijingBoundary(boundary.at, now, t)
          if (duration !== '' && time !== '') {
            parts.push(t('peak.countdown', { duration, time }))
            briefParts.push(t('peak.countdownBrief', { duration, time }))
          }
        }
        return { period: 'peak', switched: false, text: parts.join(' · '), brief: briefParts.join(' · ') }
      }
      if (boundary !== null && boundary.period === 'peak' && Number.isFinite(now) && boundary.at > now) {
        const duration = formatDuration(boundary.at - now, t)
        const time = formatBeijingBoundary(boundary.at, now, t)
        if (duration !== '' && time !== '') {
          const parts = [t('offpeak.next', { time, duration })]
          const briefParts = [t('offpeak.nextBrief', { time, duration })]
          if (multiplier !== null && multiplier !== 1) {
            const price = t('peak.price', { multiplier: String(multiplier) })
            parts.push(price)
            if (multiplier !== 2) briefParts.push(price)
          }
          return {
            period: 'offpeak',
            switched: false,
            text: parts.join(' · '),
            brief: briefParts.join(' · '),
          }
        }
      }
      return { period: 'offpeak', switched: false, text: '', brief: '' }
    }

    /**
     * Compact relative age for the last-call line.
     * @param {number} time - epoch milliseconds.
     * @param {Function} t - translator.
     * @returns {string} display text.
     */
    function relativeTime(time, t) {
      const delta = Math.max(0, Date.now() - time)
      if (delta < 60_000) return t('justNow')
      if (delta < 3_600_000) return t('minutesAgo', { count: String(Math.floor(delta / 60_000)) })
      if (delta < 86_400_000) return t('hoursAgo', { count: String(Math.floor(delta / 3_600_000)) })
      return t('daysAgo', { count: String(Math.floor(delta / 86_400_000)) })
    }

    /**
     * Read the once-per-day notification flags for one Beijing day.
     * @param {string} day - YYYY-MM-DD.
     * @returns {Record<string, boolean>} threshold flags already sent.
     */
    function readNotified(day) {
      try {
        const parsed = JSON.parse(window.localStorage.getItem(`${NOTIFY_KEY}:${day}`) ?? '{}')
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
      } catch {
        return {}
      }
    }

    /**
     * Remember which thresholds have already produced a notification today.
     * @param {string} day - YYYY-MM-DD.
     * @param {Record<string, boolean>} flags - threshold flags.
     */
    function writeNotified(day, flags) {
      try {
        window.localStorage.setItem(`${NOTIFY_KEY}:${day}`, JSON.stringify(flags))
      } catch {
        // A blocked localStorage only costs a repeated notification.
      }
    }

    /**
     * Read the once-per-month notification flags for one Beijing month.
     * @param {string} month - YYYY-MM.
     * @returns {Record<string, boolean>} threshold flags already sent.
     */
    function readMonthlyNotified(month) {
      try {
        const parsed = JSON.parse(window.localStorage.getItem(`${NOTIFY_MONTH_KEY}:${month}`) ?? '{}')
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
      } catch {
        return {}
      }
    }

    /**
     * Remember which thresholds have already produced a notification this month.
     * @param {string} month - YYYY-MM.
     * @param {Record<string, boolean>} flags - threshold flags.
     */
    function writeMonthlyNotified(month, flags) {
      try {
        window.localStorage.setItem(`${NOTIFY_MONTH_KEY}:${month}`, JSON.stringify(flags))
      } catch {
        // A blocked localStorage only costs a repeated notification.
      }
    }

    /**
     * First month still inside the retention window.
     * @param {number} now - epoch milliseconds.
     * @returns {string} YYYY-MM cutoff, inclusive.
     */
    function monthCutoff(now) {
      const day = beijingDate(now)
      const total = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1
        - (NOTIFY_MONTH_RETENTION_MONTHS - 1)
      const year = Math.floor(total / 12)
      const month = total % 12 + 1
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`
    }

    /**
     * Drop notification flags older than the retention window. Runs at most
     * once per Beijing day so the panel does not walk storage on every refresh.
     * Daily flags live for 7 days and monthly flags for 13 months.
     * @param {number} [now] - epoch milliseconds.
     * @returns {number} number of removed keys.
     */
    let prunedDay = null
    function pruneNotified(now = Date.now()) {
      const day = beijingDate(now)
      if (prunedDay === day) return 0
      prunedDay = day
      try {
        const storage = window.localStorage
        const dayPrefix = `${NOTIFY_KEY}:`
        const monthPrefix = `${NOTIFY_MONTH_KEY}:`
        const dayCutoff = beijingDate(now - NOTIFY_RETENTION_DAYS * 86_400_000)
        const monthFloor = monthCutoff(now)
        const stale = []
        for (let index = 0; index < storage.length; index += 1) {
          const key = storage.key(index)
          if (typeof key !== 'string') continue
          if (key.startsWith(monthPrefix)) {
            if (key.slice(monthPrefix.length) < monthFloor) stale.push(key)
          } else if (key.startsWith(dayPrefix)) {
            if (key.slice(dayPrefix.length) < dayCutoff) stale.push(key)
          }
        }
        for (const key of stale) storage.removeItem(key)
        return stale.length
      } catch {
        return 0
      }
    }

    /**
     * Pick the notification threshold reached by a budget.
     * @param {{ limitCNY?: number, ratio?: number } | undefined} budget - daily or monthly budget.
     * @param {number} [warnRatio] - warning threshold ratio; defaults to 0.8.
     * @returns {'warn' | 'over' | null} threshold, if any.
     */
    function notificationFor(budget, warnRatio = DEFAULT_ALERTS.budgetWarnRatio) {
      if (budget === undefined || budget === null || !(budget.limitCNY > 0)) return null
      const warn = typeof warnRatio === 'number' && Number.isFinite(warnRatio) && warnRatio > 0 && warnRatio < 1
        ? warnRatio
        : DEFAULT_ALERTS.budgetWarnRatio
      if (budget.ratio >= 1) return 'over'
      if (budget.ratio >= warn) return 'warn'
      return null
    }

    /**
     * Threshold notifications owed by one snapshot. Daily and monthly budgets
     * are evaluated independently, so both can fire in the same refresh.
     * @param {object} value - normalized snapshot.
     * @returns {Array<{ scope: 'daily'|'monthly', key: string, tag: string, threshold: 'warn'|'over', thresholdRatio: number, spentCNY: number, limitCNY: number, ratio: number }>} pending thresholds.
     */
    function notificationsFor(value) {
      if (value === null || typeof value !== 'object') return []
      const alerts = normalizeAlerts(value.alerts)
      const now = Date.now()
      const day = typeof value.day === 'string' ? value.day : beijingDate(now)
      const month = typeof day === 'string' && day.length >= 7 ? day.slice(0, 7) : beijingDate(now).slice(0, 7)
      const items = []
      for (const scope of ['daily', 'monthly']) {
        const budget = value.budgets?.[scope]
        const threshold = notificationFor(budget, alerts.budgetWarnRatio)
        if (threshold === null) continue
        items.push({
          scope,
          threshold,
          thresholdRatio: threshold === 'over' ? 1 : alerts.budgetWarnRatio,
          key: `${scope}:${threshold}`,
          tag: `today-spend-${scope}-${threshold}-${scope === 'daily' ? day : month}`,
          spentCNY: budget.spentCNY,
          limitCNY: budget.limitCNY,
          ratio: budget.ratio,
        })
      }
      return items
    }

    /**
     * Forecast over-budget notifications owed by one snapshot. Each scope is
     * independent and only fires while actual spend is still below the warning
     * ratio, so the regular budget alerts take over once the threshold is hit.
     * @param {object} value - normalized snapshot.
     * @param {object} [alerts] - raw or normalized alert settings.
     * @returns {Array<{ scope: 'daily'|'monthly', key: string, tag: string, spentCNY: number, limitCNY: number, projectedCNY: number, ratio: number }>} pending forecast alerts.
     */
    function forecastNotificationsFor(value, alerts = DEFAULT_ALERTS) {
      if (value === null || typeof value !== 'object') return []
      const settings = normalizeAlerts(alerts)
      if (!settings.forecast.enabled) return []
      const now = Date.now()
      const day = typeof value.day === 'string' ? value.day : beijingDate(now)
      const month = typeof day === 'string' && day.length >= 7 ? day.slice(0, 7) : beijingDate(now).slice(0, 7)
      const items = []
      for (const scope of ['daily', 'monthly']) {
        const budget = value.budgets?.[scope]
        const forecast = scope === 'daily' ? value.forecast?.day : value.forecast?.month
        if (budget === null || typeof budget !== 'object') continue
        if (forecast === null || typeof forecast !== 'object') continue
        if (!(budget.limitCNY > 0) || !Number.isFinite(budget.limitCNY)) continue
        if (!Number.isFinite(budget.ratio) || !Number.isFinite(budget.spentCNY)) continue
        if (budget.ratio >= settings.budgetWarnRatio) continue
        if (forecast.overBudget !== true || !Number.isFinite(forecast.projectedCNY)) continue
        items.push({
          scope,
          key: `${scope}:forecast`,
          tag: `today-spend-${scope}-forecast-${scope === 'daily' ? day : month}`,
          spentCNY: budget.spentCNY,
          limitCNY: budget.limitCNY,
          projectedCNY: forecast.projectedCNY,
          ratio: budget.ratio,
        })
      }
      return items
    }

    /**
     * Build warning, over-budget and forecast notifications for per-project
     * budgets. Each project and dimension is independent; project anomaly
     * alerts are intentionally not part of this version.
     * @param {object} value - normalized snapshot.
     * @param {object} [alerts] - raw or normalized alert settings.
     * @returns {Array<object>} pending project notifications.
     */
    function projectBudgetNotificationsFor(value, alerts = DEFAULT_ALERTS) {
      if (value === null || typeof value !== 'object') return []
      const settings = normalizeAlerts(alerts)
      const now = Date.now()
      const day = typeof value.day === 'string' ? value.day : beijingDate(now)
      const month = day.length >= 7 ? day.slice(0, 7) : beijingDate(now).slice(0, 7)
      const entries = normalizeProjectBudgets(value.projectBudgets, day)
      const items = []
      for (const entry of entries) {
        const label = entry.name ?? `#${entry.key.slice(0, 8)}`
        for (const scope of ['daily', 'monthly']) {
          const budget = entry[scope]
          const threshold = notificationFor(budget, settings.budgetWarnRatio)
          const period = scope === 'daily' ? day : month
          if (threshold !== null) {
            items.push({
              scope,
              projectKey: entry.key,
              projectName: label,
              threshold,
              thresholdRatio: threshold === 'over' ? 1 : settings.budgetWarnRatio,
              key: `project:${entry.key}:${scope}:${threshold}`,
              tag: `today-spend-project-${entry.key}-${scope}-${threshold}-${period}`,
              spentCNY: budget.spentCNY,
              limitCNY: budget.limitCNY,
              ratio: budget.ratio,
            })
          }
          if (!settings.forecast.enabled) continue
          const forecast = entry.forecast[scope === 'daily' ? 'day' : 'month']
          if (!(budget.limitCNY > 0) || !(budget.ratio < settings.budgetWarnRatio)) continue
          if (forecast.overBudget !== true || !Number.isFinite(forecast.projectedCNY)) continue
          items.push({
            scope,
            projectKey: entry.key,
            projectName: label,
            key: `project:${entry.key}:${scope}:forecast`,
            tag: `today-spend-project-${entry.key}-${scope}-forecast-${period}`,
            spentCNY: budget.spentCNY,
            limitCNY: budget.limitCNY,
            projectedCNY: forecast.projectedCNY,
            ratio: budget.ratio,
          })
        }
      }
      return items
    }

    /**
     * Median of a non-empty numeric list.
     * @param {number[]} values - numbers.
     * @returns {number} median.
     */
    function median(values) {
      const sorted = [...values].sort((a, b) => a - b)
      const middle = Math.floor(sorted.length / 2)
      return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
    }

    /**
     * Detect an unusual single-day spend against the recent median.
     * Requires at least three spending baseline days, the configured jump and
     * floor, and is suppressed once the daily budget reaches the warning ratio.
     * @param {object} value - normalized snapshot.
     * @param {object} [alerts] - normalized alert settings.
     * @returns {{ day: string, todayCNY: number, baselineCNY: number, ratio: number, tag: string } | null} anomaly.
     */
    function anomalyFor(value, alerts = DEFAULT_ALERTS) {
      if (value === null || typeof value !== 'object') return null
      const settings = normalizeAlerts(alerts)
      const anomaly = settings.anomaly
      if (!anomaly.enabled) return null
      const daily = Array.isArray(value.daily) ? value.daily : []
      const day = typeof value.day === 'string' ? value.day : null
      if (day === null) return null
      const todayRow = daily.find(row => row?.day === day)
      const todayCNY = Number(todayRow?.totalCNY) || Number(value.ranges?.today?.totalCNY) || 0
      if (!(todayCNY >= anomaly.minCNY)) return null
      const budget = value.budgets?.daily
      if (budget !== undefined && budget !== null && budget.limitCNY > 0
        && budget.ratio >= settings.budgetWarnRatio) return null
      const baseline = daily
        .filter(row => typeof row?.day === 'string' && row.day < day && Number(row.totalCNY) > 0)
        .sort((a, b) => a.day.localeCompare(b.day))
        .slice(-anomaly.lookbackDays)
        .map(row => Number(row.totalCNY))
        .filter(amount => amount > 0)
      if (baseline.length < 3) return null
      const baselineCNY = median(baseline)
      if (!(baselineCNY > 0) || todayCNY < baselineCNY * anomaly.multiplier) return null
      return {
        day,
        todayCNY,
        baselineCNY,
        ratio: todayCNY / baselineCNY,
        tag: `today-spend-anomaly-${day}`,
      }
    }

    /** @param {unknown} value - CSV cell. @returns {string} escaped cell text. */
    function csvField(value) {
      let text = value === undefined || value === null ? '' : String(value)
      if (typeof value === 'string' && CSV_FORMULA_PREFIX.test(text)) text = `'${text}`
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
    }

    /**
     * Validate a custom range before applying it. Ranges ending before the
     * retention window are rejected with a dedicated message; ranges that only
     * start before it are allowed and clamped by the Host.
     * @param {object | undefined} value - normalized snapshot.
     * @param {string} from - requested start day.
     * @param {string} to - requested end day.
     * @param {string} today - current Beijing day.
     * @returns {'range.invalid' | 'range.outside' | null} error key or null.
     */
    function rangeApplyError(value, from, to, today) {
      if (!isDay(from) || !isDay(to) || from > to || to > today) return 'range.invalid'
      const retentionFrom = typeof value?.retention?.from === 'string' ? value.retention.from : undefined
      if (retentionFrom !== undefined && to < retentionFrom) return 'range.outside'
      return null
    }

    /**
     * Whether one selected range can be exported or copied without faking data.
     * @param {object | undefined} value - normalized snapshot.
     * @param {string} period - selected view.
     * @returns {boolean} true when the range exists and is not out of retention.
     */
    function rangeExportable(value, period) {
      const selected = value?.ranges?.[period]
      return selected !== undefined && selected.outOfRetention !== true
    }

    /**
     * Format a custom-range comparison with the same wording as the panel.
     * @param {{ kind: string, diff?: number, percent?: number } | null} comparison - comparison.
     * @param {Function} t - translator.
     * @returns {string} comparison text.
     */
    function comparisonText(comparison, t) {
      if (comparison === null) return ''
      if (comparison.kind === 'unavailable') return t('compare.unavailable')
      if (comparison.kind === 'same') return t('compare.same')
      return t(`compare.${comparison.kind}`, {
        amount: money(Math.abs(comparison.diff)),
        percent: percent(Math.abs(comparison.percent)),
      })
    }

    /**
     * Plain-text report for the clipboard, mirroring the panel's selected view.
     * @param {object} value - normalized snapshot.
     * @param {string} period - today / week / month / session / custom.
     * @param {Function} t - translator.
     * @returns {string} report text.
     */
    function buildReport(value, period, t) {
      const selected = value?.ranges?.[period]
      if (selected === undefined || selected.outOfRetention === true) return ''
      const purposes = selected.purposes ?? []
      const models = selected.models ?? []
      const topSessions = selected.topSessions ?? []
      const lines = [
        `${t(`heading.${period}`)} ${money(selected.totalCNY)} (${selected.from} – ${selected.to})`,
        `${t('tokens', { tokens: tokens(selected.totalTokens) })}`
        + ` · ${t('sessions', { count: String(selected.sessions) })}`
        + ` · ${t('calls', { count: String(selected.calls) })}`,
      ]
      if (period === 'session' && typeof selected.id === 'string') {
        lines.push(`${t('session.id')}: ${selected.id}`
          + (typeof selected.title === 'string' && selected.title.length > 0 ? ` · ${selected.title}` : ''))
      }
      if (period === 'custom') {
        if (selected.clamped === true) {
          lines.push(t('range.clamped', { from: selected.from, to: selected.to }))
        }
        lines.push(comparisonText(
          compareRanges(selected, selected.previous, selected.previousPartial === true),
          t,
        ))
      }
      if (selected.cacheHitRate > 0) {
        lines.push(t('stats.cache', {
          rate: percent(selected.cacheHitRate),
          amount: money(selected.cacheSavedCNY),
        }))
      }
      if ((selected.peak?.calls ?? 0) > 0 || (selected.offpeak?.calls ?? 0) > 0) {
        lines.push(t('stats.peak', {
          peak: money(selected.peak?.costCNY ?? 0),
          offpeak: money(selected.offpeak?.costCNY ?? 0),
        }))
      }
      if (purposes.length > 0) {
        lines.push(`${t('section.purposes')}: ${purposes.map(purpose => `${purposeLabel(purpose.purpose, t)} ${money(purpose.costCNY)}`).join(' · ')}`)
      }
      if (models.length > 0) {
        lines.push(`${t('section.models')}: ${models.map(model => `${modelLabel(model.model)} ${money(model.costCNY)}`).join(' · ')}`)
      }
      if (topSessions.length > 0) {
        lines.push(`${t('section.sessions')}: ${topSessions.map(session => `${session.id.slice(0, 10)} ${money(session.costCNY)}`).join(' · ')}`)
      }
      const projects = visibleProjects(selected.projects)
      if (projects.length > 0) {
        const duplicates = duplicateProjectNames(selected.projects)
        lines.push(`${t('section.projects')}: ${projects.map(project => `${projectDisplayName(project, duplicates, t)} ${money(project.totalCNY)}`).join(' · ')}`)
      }
      if (value.forecast?.day !== undefined && value.forecast?.month !== undefined) {
        lines.push(`${t('forecast.day', { amount: money(value.forecast.day.projectedCNY) })}`
          + ` · ${t('forecast.month', { amount: money(value.forecast.month.projectedCNY) })}`)
      }
      if (value.lastCall !== null && value.lastCall !== undefined) {
        const lastCall = value.lastCall
        lines.push(t(lastCall.model !== undefined ? 'lastCall.model' : 'lastCall', {
          model: lastCall.model !== undefined ? modelLabel(lastCall.model) : '',
          amount: lastCall.priced ? money(lastCall.costCNY) : '—',
        }))
      }
      lines.push(t('note'))
      return lines.join('\n')
    }

    /**
     * Daily rows for one selection. Session views carry their own daily series.
     * @param {object} value - normalized snapshot.
     * @param {object} selected - selected range.
     * @returns {object[]} daily rows.
     */
    function dailyFor(value, selected) {
      if (Array.isArray(selected?.daily)) return selected.daily
      return (value.daily ?? []).filter(day => day.day >= selected.from && day.day <= selected.to)
    }

    /**
     * CSV export for the selected view: summary, daily rows, models, purposes,
     * and sessions. A session parameter overrides the ranking so exports can
     * carry every session instead of only the top five.
     * @param {object} value - normalized snapshot.
     * @param {string} period - today / week / month / session.
     * @param {object[]} [sessions] - optional full session list.
     * @returns {string} CSV text with a BOM for spreadsheet apps.
     */
    function buildCsv(value, period, sessions) {
      const selected = value?.ranges?.[period]
      if (selected === undefined || selected.outOfRetention === true) return ''
      const rows = [['section', 'date', 'provider', 'model', 'purpose', 'session', 'calls', 'tokens', 'costCNY']]
      rows.push(['summary', `${selected.from}..${selected.to}`, '', '', '', '', selected.calls, selected.totalTokens, selected.totalCNY])
      for (const day of dailyFor(value, selected)) {
        rows.push(['daily', day.day, '', '', '', '', day.calls, day.tokens, day.totalCNY])
      }
      for (const model of selected.models ?? []) {
        rows.push(['model', '', model.provider, model.model, '', '', model.calls, model.tokens, model.costCNY])
      }
      for (const purpose of selected.purposes ?? []) {
        rows.push(['purpose', '', '', '', purpose.purpose, '', purpose.calls, purpose.tokens, purpose.costCNY])
      }
      const sessionRows = sessions ?? selected.allSessions ?? selected.topSessions ?? []
      for (const session of sessionRows) {
        const sessionTokens = session.totalTokens ?? session.tokens ?? ''
        const sessionCost = session.totalCNY ?? session.costCNY ?? ''
        rows.push(['session', '', '', '', '', session.id, session.calls, sessionTokens, sessionCost])
      }
      return '\uFEFF' + rows.map(row => row.map(csvField).join(',')).join('\n')
    }

    /**
     * JSON export for the selected view.
     * @param {object} value - normalized snapshot.
     * @param {string} period - today / week / month / session.
     * @param {object[]} [sessions] - optional full session list.
     * @returns {string} pretty-printed JSON.
     */
    function buildJson(value, period, sessions) {
      const selected = value?.ranges?.[period]
      if (selected === undefined || selected.outOfRetention === true) return ''
      const sessionRows = sessions ?? selected.allSessions
      const { allSessions: ignoredSessions, ...selectedData } = selected
      return JSON.stringify({
        exportedAt: new Date().toISOString(),
        view: period,
        currency: value.currency,
        ...selectedData,
        daily: dailyFor(value, selected),
        ...(sessionRows === undefined ? {} : { sessionDetails: sessionRows }),
        budgets: value.budgets,
        forecast: value.forecast,
        lastCall: value.lastCall,
        coverage: value.coverage,
      }, null, 2)
    }

    /**
     * Suggested file name for one exported view. Today uses a single date;
     * wider views carry the real start and end dates.
     * @param {object} value - normalized snapshot.
     * @param {string} period - today / week / month.
     * @param {string} extension - file extension without the dot.
     * @returns {string} download file name.
     */
    function exportFileName(value, period, extension) {
      const selected = value?.ranges?.[period]
      const from = selected?.from ?? value?.day ?? 'unknown'
      const to = selected?.to ?? from
      const span = period === 'today' || from === to ? from : `${from}_${to}`
      const sessionKey = period === 'session' && selected?.id !== undefined
        ? String(selected.id).slice(0, 8).replace(/-+$/, '')
        : ''
      const session = sessionKey === '' ? '' : `${sessionKey}-`
      return `today-spend-${session}${span}-${period}.${extension}`
    }

    /**
     * Trigger a local download without a Host route.
     * @param {string} filename - suggested file name.
     * @param {string} text - file body.
     * @param {string} type - MIME type.
     */
    function downloadText(filename, text, type) {
      const blob = new Blob([text], { type })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), EXPORT_REVOKE_MS)
    }

    /**
     * Copy text with the async clipboard API, falling back to a textarea.
     * @param {string} text - text to copy.
     * @returns {Promise<void>}
     */
    async function copyText(text) {
      if (navigator.clipboard?.writeText !== undefined) {
        try {
          await navigator.clipboard.writeText(text)
          return
        } catch {
          // Permission or policy failures still fall back to the textarea path.
        }
      }
      const area = document.createElement('textarea')
      area.value = text
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      try {
        area.focus?.()
        area.select()
        const copied = document.execCommand('copy')
        if (!copied) throw new Error('copy failed')
      } finally {
        area.remove()
      }
    }

    /**
     * Open one session through the optional DSH workspace service.
     * @param {object | undefined} workspace - `ctx.get('uiWorkspace')` result.
     * @param {string} id - session id.
     * @returns {{ ok: boolean, reason?: 'unavailable' | 'invalid' | 'failed', error?: string }} outcome.
     */
    function openSessionSafely(workspace, id) {
      if (workspace === null || workspace === undefined || typeof workspace.openSession !== 'function') {
        return { ok: false, reason: 'unavailable' }
      }
      if (typeof id !== 'string' || id.length === 0) return { ok: false, reason: 'invalid' }
      try {
        workspace.openSession(id)
        return { ok: true }
      } catch (error) {
        return { ok: false, reason: 'failed', error: error instanceof Error ? error.message : String(error) }
      }
    }

    /**
     * Beijing calendar date of one instant, matching the Host's day buckets.
     * @param {number} time - epoch milliseconds.
     * @returns {string} YYYY-MM-DD.
     */
    function beijingDate(time) {
      return new Date(time + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)
    }

    /**
     * Format one instant as Beijing date and time text.
     * @param {number | string} value - epoch milliseconds or parseable date string.
     * @param {{ seconds?: boolean }} [options] - include seconds when requested.
     * @returns {string} YYYY-MM-DD HH:MM[:SS], or empty for invalid input.
     */
    function formatBeijingDateTime(value, options = {}) {
      const time = typeof value === 'number' ? value : Date.parse(String(value ?? ''))
      if (!Number.isFinite(time)) return ''
      const date = new Date(time + 8 * 60 * 60 * 1000)
      if (!Number.isFinite(date.getTime())) return ''
      const iso = date.toISOString()
      return `${iso.slice(0, 10)} ${iso.slice(11, options.seconds === true ? 19 : 16)}`
    }

    /**
     * Map raw error messages from fetch/snapshot calls to short localized text.
     * @param {unknown} error - raw error value.
     * @param {Function} t - translator.
     * @returns {string} localized description, or empty when unknown.
     */
    function errorDescription(error, t) {
      if (error === undefined || error === null) return ''
      const text = typeof error === 'string' ? error : (error?.message ?? String(error))
      const http = /^HTTP\s+(\d{3})$/i.exec(text.trim())
      if (http !== null) return t('error.http', { status: http[1] })
      if (/invalid (snapshot|config|response)|Unexpected token|JSON/i.test(text)) return t('error.invalidData')
      if (/network|offline|failed to fetch|load failed|timeout/i.test(text) || error instanceof TypeError) {
        return t('error.network')
      }
      return t('error.unknown')
    }

    /** @param {number} value - month or day number. @returns {string} two-digit text. */
    function pad2(value) {
      return String(value).padStart(2, '0')
    }

    /**
     * Shift one Beijing calendar day.
     * @param {string} day - YYYY-MM-DD.
     * @param {number} offset - days to add (may be negative).
     * @returns {string} shifted day.
     */
    function shiftDay(day, offset) {
      return beijingDate(Date.parse(`${day}T00:00:00+08:00`) + offset * 86_400_000)
    }

    /** @param {string} text - candidate day. @returns {boolean} whether it is a real YYYY-MM-DD day. */
    function isDay(text) {
      if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
      const time = Date.parse(`${text}T00:00:00+08:00`)
      return Number.isFinite(time) && beijingDate(time) === text
    }

    /**
     * Quick custom range. "Last week" is Monday–Sunday; "last month" is the
     * previous calendar month. The caller still applies the range normally.
     * @param {'yesterday' | 'lastWeek' | 'lastMonth'} kind - quick range.
     * @param {number} [now] - epoch milliseconds.
     * @returns {{ from: string, to: string }} Beijing day range.
     */
    function quickRange(kind, now = Date.now()) {
      const today = beijingDate(now)
      if (kind === 'yesterday') {
        const day = shiftDay(today, -1)
        return { from: day, to: day }
      }
      if (kind === 'lastWeek') {
        const weekday = new Date(Date.parse(`${today}T00:00:00+08:00`) + 8 * 60 * 60 * 1000).getUTCDay()
        const monday = shiftDay(today, -((weekday + 6) % 7))
        return { from: shiftDay(monday, -7), to: shiftDay(monday, -1) }
      }
      const [year, month] = today.split('-').map(Number)
      const previousYear = month === 1 ? year - 1 : year
      const previousMonth = month === 1 ? 12 : month - 1
      const days = new Date(Date.UTC(previousYear, previousMonth, 0)).getUTCDate()
      return {
        from: `${previousYear}-${pad2(previousMonth)}-01`,
        to: `${previousYear}-${pad2(previousMonth)}-${pad2(days)}`,
      }
    }

    /**
     * Compare one custom range with its equal-length preceding range.
     * @param {{ totalCNY?: number } | undefined} current - selected range.
     * @param {{ totalCNY?: number } | undefined} previous - preceding range.
     * @param {boolean} partial - whether the preceding range falls outside retention.
     * @returns {{ kind: 'up'|'down'|'same'|'unavailable', diff?: number, percent?: number }} comparison.
     */
    function compareRanges(current, previous, partial) {
      if (partial || current === undefined || previous === undefined) return { kind: 'unavailable' }
      const before = Number(previous.totalCNY) || 0
      const after = Number(current.totalCNY) || 0
      if (before === 0) return after === 0 ? { kind: 'same', diff: 0, percent: 0 } : { kind: 'unavailable' }
      const diff = after - before
      if (Math.abs(diff) < 1e-9) return { kind: 'same', diff: 0, percent: 0 }
      return { kind: diff > 0 ? 'up' : 'down', diff, percent: diff / before }
    }

    /**
     * Short model label derived from its id.
     * @param {string} model - provider model id.
     * @returns {string} display label.
     */
    function modelLabel(model) {
      if (model === 'deepseek-flash') return 'DeepSeek Flash'
      if (model === 'deepseek-v4-pro') return 'DeepSeek V4 Pro'
      return model
    }

    /** @param {string} purpose - stored purpose id. @param {Function} t - translator. @returns {string} display label. */
    function purposeLabel(purpose, t) {
      const known = ['assistant', 'compaction', 'auto-review', 'session-title', 'timeline-report']
      return t(`purpose.${known.includes(purpose) ? purpose : 'other'}`)
    }

    /**
     * Project rows shown in a range: the top five known projects plus the
     * unassigned bucket when it has any usage.
     * @param {unknown} projects - range project list.
     * @returns {object[]} visible project rows.
     */
    function visibleProjects(projects) {
      const list = Array.isArray(projects)
        ? projects.filter(project => project !== null && typeof project === 'object'
          && (project.totalCNY > 0 || project.tokens > 0 || project.calls > 0 || project.sessions > 0))
        : []
      const known = list
        .filter(project => project.unassigned !== true)
        .sort((a, b) => (b.totalCNY ?? 0) - (a.totalCNY ?? 0)
          || (b.tokens ?? 0) - (a.tokens ?? 0)
          || String(a.key ?? '').localeCompare(String(b.key ?? '')))
        .slice(0, 5)
      const unassigned = list.find(project => project.unassigned === true)
      return unassigned === undefined ? known : [...known, unassigned]
    }

    /**
     * Names shared by more than one project in one range.
     * @param {unknown} projects - range project list.
     * @returns {Set<string>} duplicate names.
     */
    function duplicateProjectNames(projects) {
      const counts = new Map()
      for (const project of Array.isArray(projects) ? projects : []) {
        if (project === null || typeof project !== 'object' || project.unassigned === true) continue
        if (typeof project.name !== 'string' || project.name.length === 0) continue
        counts.set(project.name, (counts.get(project.name) ?? 0) + 1)
      }
      return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([name]) => name))
    }

    /**
     * Display name for one project row, adding a short key suffix for
     * duplicate basenames.
     * @param {object} project - project row.
     * @param {Set<string>} duplicates - duplicate names in the same range.
     * @param {Function} t - translator.
     * @returns {string} display name.
     */
    function projectDisplayName(project, duplicates, t) {
      if (project.unassigned === true) return t('project.unassigned')
      const name = typeof project.name === 'string' && project.name.length > 0
        ? project.name
        : (typeof project.key === 'string' ? `#${project.key.slice(0, 8)}` : '—')
      if (duplicates.has(name) && typeof project.key === 'string' && project.key.length >= 4) {
        return t('project.duplicate', { name, suffix: project.key.slice(0, 4) })
      }
      return name
    }

    /**
     * Accept both the v2 snapshot and the v1 flat snapshot while a page reload
     * crosses a plugin update.
     * @param {unknown} raw - decoded response.
     * @returns {object} a v2-shaped snapshot.
     */
    function normalizeSnapshot(raw) {
      if (raw !== null && typeof raw === 'object' && raw.ranges !== undefined && raw.ranges?.today !== undefined) {
        return {
          ...raw,
          configRevision: Number.isSafeInteger(raw.configRevision) && raw.configRevision >= 0
            ? raw.configRevision
            : 0,
          currency: raw.currency ?? 'CNY',
          period: raw.period ?? 'offpeak',
          coverage: raw.coverage ?? {},
          daily: Array.isArray(raw.daily) ? raw.daily : [],
          budgets: raw.budgets ?? {
            daily: { limitCNY: 0, spentCNY: 0, ratio: 0 },
            monthly: { limitCNY: 0, spentCNY: 0, ratio: 0 },
          },
        }
      }
      if (raw !== null && typeof raw === 'object' && typeof raw.totalCNY === 'number') {
        const today = {
          from: raw.day,
          to: raw.day,
          totalCNY: raw.totalCNY,
          totalTokens: raw.totalTokens ?? 0,
          inputTokens: raw.inputTokens ?? 0,
          cacheHitTokens: raw.cacheHitTokens ?? 0,
          cacheWriteTokens: raw.cacheWriteTokens ?? 0,
          outputTokens: raw.outputTokens ?? 0,
          calls: raw.calls ?? 0,
          sessions: raw.sessions ?? 0,
          unpricedTokens: raw.unpricedTokens ?? 0,
          models: Array.isArray(raw.models) ? raw.models : [],
          purposes: Array.isArray(raw.purposes) ? raw.purposes : [],
        }
        return {
          ...raw,
          configRevision: Number.isSafeInteger(raw.configRevision) && raw.configRevision >= 0
            ? raw.configRevision
            : 0,
          currency: raw.currency ?? 'CNY',
          period: raw.period ?? 'offpeak',
          coverage: raw.coverage ?? {},
          ranges: { today, week: today, month: today },
          daily: [{ day: raw.day, totalCNY: today.totalCNY, tokens: today.totalTokens, calls: today.calls }],
          budgets: {
            daily: { limitCNY: 0, spentCNY: today.totalCNY, ratio: 0 },
            monthly: { limitCNY: 0, spentCNY: today.totalCNY, ratio: 0 },
          },
        }
      }
      throw new Error('invalid snapshot')
    }

    /**
     * Read the Host snapshot once.
     * @param {AbortSignal} signal - cancellation for this request.
     * @param {{ sessionId?: string, detailSession?: string, allSessions?: boolean, from?: string, to?: string }} [options] - snapshot scope.
     * @returns {Promise<object>} the snapshot.
     */
    async function readSnapshot(signal, options = {}) {
      const query = []
      if (typeof options.sessionId === 'string' && options.sessionId.length > 0) {
        query.push(`sessionId=${encodeURIComponent(options.sessionId)}`)
      }
      if (typeof options.detailSession === 'string' && options.detailSession.length > 0) {
        query.push(`detailSession=${encodeURIComponent(options.detailSession)}`)
      }
      if (typeof options.detailProject === 'string' && options.detailProject.length > 0) {
        query.push(`detailProject=${encodeURIComponent(options.detailProject)}`)
      }
      if (typeof options.from === 'string' && options.from.length > 0) {
        query.push(`from=${encodeURIComponent(options.from)}`)
      }
      if (typeof options.to === 'string' && options.to.length > 0) {
        query.push(`to=${encodeURIComponent(options.to)}`)
      }
      if (options.allSessions === true) query.push('sessions=all')
      const url = query.length > 0 ? `${ROUTE}?${query.join('&')}` : ROUTE
      const response = await fetch(url, { signal, headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return normalizeSnapshot(await response.json())
    }

    /**
     * Read the rolling backup list from the Host.
     * @param {AbortSignal} [signal] - cancellation.
     * @returns {Promise<object[]>} backups, newest first.
     */
    async function readBackupList(signal) {
      const response = await fetch(`${ROUTE}/backups`, {
        signal,
        headers: { accept: 'application/json' },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data = await response.json()
      return Array.isArray(data?.backups) ? data.backups : []
    }

    /**
     * Restore one whitelisted rolling backup.
     * @param {string} generation - `bak` or `bak.1` … `bak.4`.
     * @param {AbortSignal} [signal] - cancellation.
     * @returns {Promise<object>} Host result.
     */
    async function restoreLedgerBackup(generation, signal) {
      const response = await fetch(`${ROUTE}/backups/restore`, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ generation }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data?.error ?? `HTTP ${response.status}`)
      return data
    }

    const CONFIG_KEYS = [
      'dailyBudgetCNY',
      'monthlyBudgetCNY',
      'historyDays',
      'peakMultiplier',
      'holidayCalendar',
      'holidays',
      'makeupWorkdays',
      'prices',
      'budgetWarnRatio',
      'anomalyAlerts',
      'anomalyMultiplier',
      'anomalyMinCNY',
      'anomalyLookbackDays',
      'forecastAlerts',
      'quietHoursEnabled',
      'quietHoursStart',
      'quietHoursEnd',
      'projectBudgets',
    ]
    const KNOWN_FIELD_ERRORS = new Set([
      'type', 'range', 'integer', 'format', 'unknown-key', 'too-many', 'unknown-field',
    ])
    const MAX_DATE_ITEMS = 1000
    const CONFIG_PACKAGE_FORMAT = 'dsh-today-spend-config'
    const CONFIG_PACKAGE_VERSION = 1
    const CONFIG_PACKAGE_KEYS = Object.freeze(['format', 'formatVersion', 'exportedAt', 'overrides'])
    const MAX_CONFIG_PACKAGE_BYTES = 64 * 1024
    const PRICE_TEMPLATE = JSON.stringify({
      'deepseek-flash': { cacheHit: 0.02, output: 4 },
      'deepseek-official/deepseek-flash': { cacheMiss: 1, output: 3.5 },
    }, null, 2)
    const PRICE_FIELDS = Object.freeze(['cacheHit', 'cacheMiss', 'cacheWrite', 'output'])
    const PRICE_FIELD_SET = new Set(PRICE_FIELDS)
    const PROJECT_BUDGET_FIELDS = Object.freeze(['dailyCNY', 'monthlyCNY'])
    const PROJECT_BUDGET_FIELD_SET = new Set(PROJECT_BUDGET_FIELDS)
    const PROJECT_KEY_PATTERN = /^[0-9a-f]{12}$/
    const DANGEROUS_CONFIG_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
    const MAX_PRICE_KEYS = 100
    const MAX_PRICE_KEY_LENGTH = 128
    const MAX_PROJECT_BUDGET_KEYS = 100

    /**
     * Normalize a server field error code to one with a local message.
     * @param {unknown} code - server or client code.
     * @returns {string} known code or `generic`.
     */
    function normalizeFieldErrorCode(code) {
      return typeof code === 'string' && KNOWN_FIELD_ERRORS.has(code) ? code : 'generic'
    }

    /**
     * Whether a value is a non-array JSON object (the only valid prices shape).
     * @param {unknown} value - candidate value.
     * @returns {boolean} true for plain objects.
     */
    function isPlainObjectValue(value) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
      const proto = Object.getPrototypeOf(value)
      if (proto === null || proto === Object.prototype) return true
      // Objects parsed with host intrinsics keep a foreign Object.prototype.
      return Object.getPrototypeOf(proto) === null && Object.hasOwn(proto, 'constructor')
    }

    /**
     * Whether a string is a real calendar day in YYYY-MM-DD form.
     * @param {unknown} value - candidate date.
     * @returns {boolean} true for an existing calendar day.
     */
    function isCalendarDateText(value) {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
      const time = Date.parse(`${value}T00:00:00+08:00`)
      return Number.isFinite(time) && beijingDate(time) === value
    }

    /**
     * Parse a numeric input string strictly (no trailing text, hex, or blanks).
     * @param {unknown} raw - input value.
     * @returns {number | null} parsed number or null.
     */
    function parseSettingNumber(raw) {
      if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
      if (typeof raw !== 'string') return null
      const text = raw.trim()
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null
      const value = Number(text)
      return Number.isFinite(value) ? value : null
    }

    /**
     * Format a ratio as a percent text without trailing zeroes.
     * @param {number} ratio - e.g. 0.875.
     * @returns {string} e.g. `87.5`.
     */
    function formatPercentValue(ratio) {
      if (!Number.isFinite(ratio)) return ''
      return String(Number((ratio * 100).toPrecision(15)))
    }

    /**
     * Validate one projectBudgets object. Form drafts may carry numeric text,
     * while config packages must use numbers only.
     * @param {unknown} value - candidate map.
     * @param {boolean} allowStrings - accept string numbers (draft mode).
     * @returns {{ ok: true, value: Record<string, object> } | { ok: false, code: string }} result.
     */
    function validateProjectBudgetsValue(value, allowStrings) {
      if (!isPlainObjectValue(value)) return { ok: false, code: 'type' }
      const keys = Object.keys(value)
      if (keys.length > MAX_PROJECT_BUDGET_KEYS) return { ok: false, code: 'too-many' }
      const normalized = {}
      for (const projectKey of keys) {
        if (typeof projectKey !== 'string'
          || !PROJECT_KEY_PATTERN.test(projectKey)
          || DANGEROUS_CONFIG_KEYS.has(projectKey)) {
          return { ok: false, code: 'format' }
        }
        const budget = value[projectKey]
        if (!isPlainObjectValue(budget)) return { ok: false, code: 'type' }
        const entry = {}
        for (const field of Object.keys(budget)) {
          if (!PROJECT_BUDGET_FIELD_SET.has(field)) return { ok: false, code: 'unknown-field' }
          let amount = budget[field]
          if (allowStrings && typeof amount === 'string') {
            if (amount.trim() === '') continue
            amount = parseSettingNumber(amount)
            if (amount === null) return { ok: false, code: 'type' }
          }
          if (typeof amount !== 'number' || !Number.isFinite(amount)) return { ok: false, code: 'type' }
          if (amount < 0) return { ok: false, code: 'range' }
          entry[field] = amount === 0 ? 0 : amount
        }
        if (Object.keys(entry).length > 0) normalized[projectKey] = entry
      }
      return { ok: true, value: normalized }
    }

    /**
     * Validate one local form draft with the same rules as the Host.
     * @param {string} key - config key.
     * @param {unknown} draft - local input value.
     * @returns {{ ok: true, value: unknown } | { ok: false, code: string }} result.
     */
    function validateSettingDraft(key, draft) {
      if (!CONFIG_KEYS.includes(key)) return { ok: false, code: 'unknown-key' }
      switch (key) {
        case 'dailyBudgetCNY':
        case 'monthlyBudgetCNY':
        case 'anomalyMinCNY': {
          const value = parseSettingNumber(draft)
          if (value === null) return { ok: false, code: 'type' }
          if (value < 0) return { ok: false, code: 'range' }
          return { ok: true, value: value === 0 ? 0 : value }
        }
        case 'historyDays': {
          const value = parseSettingNumber(draft)
          if (value === null) return { ok: false, code: 'type' }
          if (!Number.isInteger(value)) return { ok: false, code: 'integer' }
          if (value < 31 || value > 365) return { ok: false, code: 'range' }
          return { ok: true, value }
        }
        case 'peakMultiplier': {
          const value = parseSettingNumber(draft)
          if (value === null) return { ok: false, code: 'type' }
          if (!(value > 0)) return { ok: false, code: 'range' }
          return { ok: true, value }
        }
        case 'budgetWarnRatio': {
          if (typeof draft === 'number') {
            return draft > 0 && draft < 1
              ? { ok: true, value: Math.round(draft * 10000) / 10000 }
              : { ok: false, code: 'range' }
          }
          if (typeof draft !== 'string') return { ok: false, code: 'type' }
          const value = parseSettingNumber(draft)
          if (value === null) return { ok: false, code: 'type' }
          const decimals = draft.trim().split('.')[1] ?? ''
          if (decimals.length > 2) return { ok: false, code: 'format' }
          const ratio = Math.round(value * 100) / 10000
          if (!(ratio > 0 && ratio < 1)) return { ok: false, code: 'range' }
          return { ok: true, value: ratio }
        }
        case 'anomalyMultiplier': {
          const value = parseSettingNumber(draft)
          if (value === null) return { ok: false, code: 'type' }
          if (!(value > 1)) return { ok: false, code: 'range' }
          return { ok: true, value }
        }
        case 'anomalyLookbackDays': {
          const value = parseSettingNumber(draft)
          if (value === null) return { ok: false, code: 'type' }
          if (!Number.isInteger(value)) return { ok: false, code: 'integer' }
          if (value < 3 || value > 30) return { ok: false, code: 'range' }
          return { ok: true, value }
        }
        case 'holidayCalendar':
        case 'anomalyAlerts':
        case 'forecastAlerts':
        case 'quietHoursEnabled': {
          if (typeof draft !== 'boolean') return { ok: false, code: 'type' }
          return { ok: true, value: draft }
        }
        case 'quietHoursStart':
        case 'quietHoursEnd': {
          if (typeof draft !== 'string') return { ok: false, code: 'type' }
          if (!isClockText(draft)) return { ok: false, code: 'format' }
          return { ok: true, value: draft }
        }
        case 'holidays':
        case 'makeupWorkdays': {
          if (!Array.isArray(draft)) return { ok: false, code: 'type' }
          if (draft.length > MAX_DATE_ITEMS) return { ok: false, code: 'too-many' }
          for (const item of draft) {
            if (!isCalendarDateText(item)) return { ok: false, code: 'format' }
          }
          return { ok: true, value: [...new Set(draft)].sort() }
        }
        case 'prices': {
          if (typeof draft === 'string') {
            let parsed
            try {
              parsed = JSON.parse(draft)
            } catch {
              return { ok: false, code: 'json' }
            }
            return isPlainObjectValue(parsed) ? { ok: true, value: parsed } : { ok: false, code: 'type' }
          }
          return isPlainObjectValue(draft) ? { ok: true, value: draft } : { ok: false, code: 'type' }
        }
        case 'projectBudgets':
          return validateProjectBudgetsValue(draft, true)
        default:
          return { ok: false, code: 'unknown-key' }
      }
    }

    /**
     * Deep-clone JSON-like config data without touching prototypes.
     * @param {unknown} value - candidate value.
     * @returns {unknown} cloned value.
     */
    function cloneConfigValue(value) {
      if (Array.isArray(value)) return value.map(cloneConfigValue)
      if (isPlainObjectValue(value)) {
        const out = {}
        for (const key of Object.keys(value)) {
          Object.defineProperty(out, key, {
            value: cloneConfigValue(value[key]),
            enumerable: true,
            configurable: true,
            writable: true,
          })
        }
        return out
      }
      return value
    }

    /**
     * UTF-8 byte length without relying on TextEncoder (unavailable in some webviews).
     * @param {string} text - candidate text.
     * @returns {number} byte length.
     */
    function utf8ByteLength(text) {
      let bytes = 0
      for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index)
        if (code <= 0x7f) {
          bytes += 1
        } else if (code <= 0x7ff) {
          bytes += 2
        } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
          const next = text.charCodeAt(index + 1)
          if (next >= 0xdc00 && next <= 0xdfff) {
            bytes += 4
            index += 1
          } else {
            bytes += 3
          }
        } else {
          bytes += 3
        }
      }
      return bytes
    }

    /**
     * Stable semantic JSON text for equality checks (sorts object keys).
     * @param {unknown} value - canonical value.
     * @returns {string} stable text.
     */
    function canonicalConfigStringify(value) {
      if (Array.isArray(value)) {
        return `[${value.map(canonicalConfigStringify).join(',')}]`
      }
      if (isPlainObjectValue(value)) {
        return `{${Object.keys(value).sort().map(key => (
          `${JSON.stringify(key)}:${canonicalConfigStringify(value[key])}`
        )).join(',')}}`
      }
      return JSON.stringify(value) ?? 'null'
    }

    /**
     * Validate one config package field with the Host's strict rules.
     * @param {string} key - one of CONFIG_KEYS.
     * @param {unknown} value - candidate JSON value.
     * @returns {{ ok: true, value: unknown } | { ok: false, code: string }} result.
     */
    function validateConfigValue(key, value) {
      if (!CONFIG_KEYS.includes(key)) return { ok: false, code: 'unknown-key' }
      if (value === null || value === undefined) return { ok: false, code: 'type' }
      switch (key) {
        case 'dailyBudgetCNY':
        case 'monthlyBudgetCNY':
        case 'anomalyMinCNY': {
          if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, code: 'type' }
          if (value < 0) return { ok: false, code: 'range' }
          return { ok: true, value: value === 0 ? 0 : value }
        }
        case 'historyDays': {
          if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, code: 'type' }
          if (!Number.isInteger(value)) return { ok: false, code: 'integer' }
          if (value < 31 || value > 365) return { ok: false, code: 'range' }
          return { ok: true, value }
        }
        case 'peakMultiplier': {
          if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, code: 'type' }
          if (!(value > 0)) return { ok: false, code: 'range' }
          return { ok: true, value }
        }
        case 'budgetWarnRatio': {
          if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, code: 'type' }
          if (!(value > 0 && value < 1)) return { ok: false, code: 'range' }
          return { ok: true, value }
        }
        case 'anomalyMultiplier': {
          if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, code: 'type' }
          if (!(value > 1)) return { ok: false, code: 'range' }
          return { ok: true, value }
        }
        case 'anomalyLookbackDays': {
          if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, code: 'type' }
          if (!Number.isInteger(value)) return { ok: false, code: 'integer' }
          if (value < 3 || value > 30) return { ok: false, code: 'range' }
          return { ok: true, value }
        }
        case 'holidayCalendar':
        case 'anomalyAlerts':
        case 'forecastAlerts':
        case 'quietHoursEnabled': {
          if (typeof value !== 'boolean') return { ok: false, code: 'type' }
          return { ok: true, value }
        }
        case 'quietHoursStart':
        case 'quietHoursEnd': {
          if (typeof value !== 'string') return { ok: false, code: 'type' }
          if (!isClockText(value)) return { ok: false, code: 'format' }
          return { ok: true, value }
        }
        case 'holidays':
        case 'makeupWorkdays': {
          if (!Array.isArray(value)) return { ok: false, code: 'type' }
          if (value.length > MAX_DATE_ITEMS) return { ok: false, code: 'too-many' }
          for (const item of value) {
            if (!isCalendarDateText(item)) return { ok: false, code: 'format' }
          }
          return { ok: true, value: [...new Set(value)].sort() }
        }
        case 'prices': {
          if (!isPlainObjectValue(value)) return { ok: false, code: 'type' }
          const keys = Object.keys(value)
          if (keys.length > MAX_PRICE_KEYS) return { ok: false, code: 'too-many' }
          const normalized = {}
          for (const modelKey of keys) {
            if (typeof modelKey !== 'string'
              || modelKey.length === 0
              || modelKey.length > MAX_PRICE_KEY_LENGTH
              || /[\u0000-\u001f\u007f]/.test(modelKey)
              || DANGEROUS_CONFIG_KEYS.has(modelKey)) {
              return { ok: false, code: 'format' }
            }
            const price = value[modelKey]
            if (!isPlainObjectValue(price)) return { ok: false, code: 'type' }
            const entry = {}
            for (const field of Object.keys(price)) {
              if (!PRICE_FIELD_SET.has(field)) return { ok: false, code: 'unknown-field' }
              const amount = price[field]
              if (typeof amount !== 'number' || !Number.isFinite(amount)) return { ok: false, code: 'type' }
              if (amount < 0) return { ok: false, code: 'range' }
              entry[field] = amount === 0 ? 0 : amount
            }
            normalized[modelKey] = entry
          }
          return { ok: true, value: normalized }
        }
        case 'projectBudgets':
          return validateProjectBudgetsValue(value, false)
        default:
          return { ok: false, code: 'unknown-key' }
      }
    }

    /**
     * Validate all overrides in a config package field by field.
     * @param {unknown} raw - package overrides object.
     * @returns {{ ok: boolean, values: Record<string, unknown>, errors: Array<{ key: string, code: string }> }} result.
     */
    function validateConfigOverrides(raw) {
      if (!isPlainObjectValue(raw)) {
        return { ok: false, values: {}, errors: [{ key: 'overrides', code: 'type' }] }
      }
      const values = {}
      const errors = []
      for (const key of Object.keys(raw)) {
        if (DANGEROUS_CONFIG_KEYS.has(key) || !CONFIG_KEYS.includes(key)) {
          errors.push({ key, code: 'unknown-key' })
          continue
        }
        const checked = validateConfigValue(key, raw[key])
        if (checked.ok) values[key] = checked.value
        else errors.push({ key, code: checked.code })
      }
      const ordered = {}
      for (const key of CONFIG_KEYS) {
        if (Object.hasOwn(values, key)) ordered[key] = values[key]
      }
      return { ok: errors.length === 0, values: ordered, errors }
    }

    /**
     * Build a portable config package object containing only panel overrides.
     * @param {unknown} overrides - config overrides.
     * @param {string} [exportedAt] - ISO timestamp; defaults to now.
     * @returns {{ format: string, formatVersion: number, exportedAt: string, overrides: Record<string, unknown> }} package object.
     */
    function buildConfigPackage(overrides, exportedAt) {
      const out = {}
      if (isPlainObjectValue(overrides)) {
        for (const key of CONFIG_KEYS) {
          if (!Object.hasOwn(overrides, key)) continue
          const value = overrides[key]
          if (value === null || value === undefined) continue
          out[key] = cloneConfigValue(value)
        }
      }
      return {
        format: CONFIG_PACKAGE_FORMAT,
        formatVersion: CONFIG_PACKAGE_VERSION,
        exportedAt: typeof exportedAt === 'string' && exportedAt.length > 0
          ? exportedAt
          : new Date().toISOString(),
        overrides: out,
      }
    }

    /**
     * Parse and shape-check a config package JSON text.
     * @param {unknown} text - pasted or file text.
     * @returns {({ ok: true, overrides: Record<string, unknown>, exportedAt?: string } | { ok: false, error: string, key?: string })} result.
     */
    function parseConfigPackage(text) {
      if (typeof text !== 'string') return { ok: false, error: 'type' }
      if (text.trim() === '') return { ok: false, error: 'empty' }
      if (utf8ByteLength(text) > MAX_CONFIG_PACKAGE_BYTES) return { ok: false, error: 'too-large' }
      let body
      try {
        body = JSON.parse(text)
      } catch {
        return { ok: false, error: 'json' }
      }
      if (!isPlainObjectValue(body)) return { ok: false, error: 'type' }
      for (const key of Object.keys(body)) {
        if (DANGEROUS_CONFIG_KEYS.has(key) || !CONFIG_PACKAGE_KEYS.includes(key)) {
          return { ok: false, error: 'unknown-key', key }
        }
      }
      if (typeof body.format !== 'string' || body.format !== CONFIG_PACKAGE_FORMAT) {
        return { ok: false, error: 'format' }
      }
      if (typeof body.formatVersion !== 'number' || !Number.isFinite(body.formatVersion)) {
        return { ok: false, error: 'type' }
      }
      if (body.formatVersion !== CONFIG_PACKAGE_VERSION) return { ok: false, error: 'version' }
      if (Object.hasOwn(body, 'exportedAt') && typeof body.exportedAt !== 'string') {
        return { ok: false, error: 'type' }
      }
      if (!Object.hasOwn(body, 'overrides') || !isPlainObjectValue(body.overrides)) {
        return { ok: false, error: 'type' }
      }
      return typeof body.exportedAt === 'string'
        ? { ok: true, overrides: body.overrides, exportedAt: body.exportedAt }
        : { ok: true, overrides: body.overrides }
    }

    /**
     * Suggested local file name for an exported config package (Beijing time).
     * @param {number} [time] - epoch milliseconds.
     * @returns {string} file name.
     */
    function configExportFileName(time) {
      const stamp = Number.isFinite(time) ? time : Date.now()
      const date = new Date(stamp + 8 * 60 * 60 * 1000).toISOString()
      return `today-spend-config-${date.slice(0, 10).replace(/-/g, '')}-${date.slice(11, 16).replace(':', '')}.json`
    }

    /**
     * Build a per-field diff preview for an imported config package.
     * @param {object | null} currentConfig - loaded config payload.
     * @param {unknown} importedOverrides - raw package overrides.
     * @param {string} [mode] - merge (default) or replace.
     * @returns {object} preview rows, counts, errors, canonical values, and apply flags.
     */
    function diffConfigImport(currentConfig, importedOverrides, mode) {
      const normalizedMode = mode === 'replace' ? 'replace' : 'merge'
      const raw = isPlainObjectValue(importedOverrides) ? importedOverrides : {}
      const validation = validateConfigOverrides(importedOverrides)
      const errorByKey = new Map()
      for (const error of validation.errors) {
        if (!errorByKey.has(error.key)) errorByKey.set(error.key, error.code)
      }
      const overrides = isPlainObjectValue(currentConfig?.overrides) ? currentConfig.overrides : {}
      const effective = isPlainObjectValue(currentConfig?.effective) ? currentConfig.effective : {}
      const defaults = isPlainObjectValue(currentConfig?.defaults) ? currentConfig.defaults : {}
      const sources = isPlainObjectValue(currentConfig?.sources) ? currentConfig.sources : {}
      const currentValueFor = key => {
        if (Object.hasOwn(effective, key)) return cloneConfigValue(effective[key])
        if (Object.hasOwn(defaults, key)) return cloneConfigValue(defaults[key])
        return undefined
      }
      const currentSourceFor = (key, hasOverride) => {
        const source = sources[key]
        if (source === 'default' || source === 'patch' || source === 'settings' || source === 'file') return source
        return hasOverride ? 'settings' : 'default'
      }
      const rows = []
      for (const key of CONFIG_KEYS) {
        const hasImport = Object.hasOwn(raw, key)
        const hasOverride = Object.hasOwn(overrides, key)
        const rawError = errorByKey.get(key)
        const clearForReplace = normalizedMode === 'replace' && !hasImport && hasOverride
        if (!hasImport && rawError === undefined && !clearForReplace) continue
        const currentValue = currentValueFor(key)
        const currentSource = currentSourceFor(key, hasOverride)
        if (rawError !== undefined) {
          rows.push({
            key,
            status: 'invalid',
            currentValue,
            currentSource,
            importedValue: null,
            cleared: false,
            error: rawError,
          })
          continue
        }
        if (hasImport) {
          const importedValue = cloneConfigValue(validation.values[key])
          let status = 'new'
          if (hasOverride) {
            const currentChecked = validateConfigValue(key, overrides[key])
            const currentOverride = currentChecked.ok ? currentChecked.value : overrides[key]
            status = canonicalConfigStringify(currentOverride) === canonicalConfigStringify(importedValue)
              ? 'unchanged'
              : 'changed'
          }
          rows.push({
            key,
            status,
            currentValue,
            currentSource,
            importedValue,
            cleared: false,
          })
          continue
        }
        rows.push({
          key,
          status: 'cleared',
          currentValue,
          currentSource,
          importedValue: null,
          cleared: true,
        })
      }
      const seenUnknown = new Set()
      for (const error of validation.errors) {
        if (CONFIG_KEYS.includes(error.key) || seenUnknown.has(error.key)) continue
        seenUnknown.add(error.key)
        rows.push({
          key: error.key,
          status: 'invalid',
          currentValue: undefined,
          currentSource: 'default',
          importedValue: null,
          cleared: false,
          error: error.code,
        })
      }
      const counts = { new: 0, changed: 0, unchanged: 0, cleared: 0, invalid: 0 }
      for (const row of rows) counts[row.status] += 1
      const changed = counts.new > 0 || counts.changed > 0 || counts.cleared > 0
      return {
        mode: normalizedMode,
        rows,
        counts,
        errors: validation.errors.map(error => ({ key: error.key, code: error.code })),
        values: validation.values,
        changed,
        canApply: counts.invalid === 0 && changed,
      }
    }

    /**
     * Build the PUT overrides payload for merge or replace import semantics.
     * @param {unknown} currentOverrides - current panel overrides.
     * @param {unknown} importedOverrides - validated imported overrides.
     * @param {string} [mode] - merge (default) or replace.
     * @returns {Record<string, unknown>} PUT overrides payload.
     */
    function configImportRequest(currentOverrides, importedOverrides, mode) {
      const current = isPlainObjectValue(currentOverrides) ? currentOverrides : {}
      const imported = isPlainObjectValue(importedOverrides) ? importedOverrides : {}
      const payload = {}
      for (const key of CONFIG_KEYS) {
        if (Object.hasOwn(imported, key)) {
          payload[key] = cloneConfigValue(imported[key])
        } else if (mode === 'replace' && Object.hasOwn(current, key)) {
          payload[key] = null
        }
      }
      return payload
    }

    /**
     * Format one import-preview value compactly for the settings panel.
     * @param {string} key - config key or unknown key.
     * @param {unknown} value - canonical value.
     * @param {Function} t - translator.
     * @returns {string} display summary.
     */
    function formatConfigImportValue(key, value, t) {
      const full = formatConfigImportValueFull(key, value, t)
      return full.length > 120 ? `${full.slice(0, 117)}…` : full
    }

    /**
     * Format one import-preview value without truncation.
     * @param {string} key - config key or unknown key.
     * @param {unknown} value - canonical value.
     * @param {Function} t - translator.
     * @returns {string} full display text.
     */
    function formatConfigImportValueFull(key, value, t) {
      if (value === undefined) return '—'
      if (typeof value === 'boolean') {
        return t(value ? 'settings.import.bool.true' : 'settings.import.bool.false')
      }
      let text
      if (key === 'budgetWarnRatio' && typeof value === 'number' && Number.isFinite(value)) {
        text = `${formatPercentValue(value)}%`
      } else if (key === 'holidays' || key === 'makeupWorkdays' || key === 'prices' || key === 'projectBudgets') {
        try {
          text = JSON.stringify(value)
        } catch {
          text = String(value)
        }
      } else if (CONFIG_KEYS.includes(key)) {
        const formatted = formatSettingValue(key, value)
        text = typeof formatted === 'string' ? formatted : JSON.stringify(formatted)
      } else {
        try {
          text = JSON.stringify(value)
        } catch {
          text = String(value)
        }
      }
      return String(text ?? '—')
    }

    /**
     * Convert one canonical server value to the local form input shape.
     * @param {string} key - config key.
     * @param {unknown} value - canonical value.
     * @returns {unknown} form value.
     */
    function formatSettingValue(key, value) {
      if (key === 'anomalyAlerts'
        || key === 'holidayCalendar'
        || key === 'forecastAlerts'
        || key === 'quietHoursEnabled') return value === true
      if (key === 'quietHoursStart' || key === 'quietHoursEnd') {
        return isClockText(value) ? value : ''
      }
      if (key === 'holidays' || key === 'makeupWorkdays') {
        return Array.isArray(value) ? [...new Set(value.filter(isCalendarDateText))].sort() : []
      }
      if (key === 'prices') {
        return JSON.stringify(value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}, null, 2)
      }
      if (key === 'projectBudgets') {
        const source = isPlainObjectValue(value) ? value : {}
        const out = {}
        for (const projectKey of Object.keys(source)) {
          if (!PROJECT_KEY_PATTERN.test(projectKey)) continue
          const entry = isPlainObjectValue(source[projectKey]) ? source[projectKey] : {}
          out[projectKey] = {
            dailyCNY: typeof entry.dailyCNY === 'number' && Number.isFinite(entry.dailyCNY)
              ? String(entry.dailyCNY)
              : '',
            monthlyCNY: typeof entry.monthlyCNY === 'number' && Number.isFinite(entry.monthlyCNY)
              ? String(entry.monthlyCNY)
              : '',
          }
        }
        return out
      }
      if (key === 'budgetWarnRatio') return formatPercentValue(typeof value === 'number' ? value : 0)
      return typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
    }

    /**
     * Build local form drafts from one server config payload.
     * @param {object} config - GET/PUT payload.
     * @returns {Record<string, unknown>} drafts.
     */
    function draftFromConfig(config) {
      const drafts = {}
      const effective = config?.effective ?? {}
      const defaults = config?.defaults ?? {}
      const overrides = config?.overrides ?? {}
      for (const key of CONFIG_KEYS) {
        if (key === 'prices') {
          drafts[key] = formatSettingValue(key, overrides.prices ?? {})
        } else if (Object.hasOwn(effective, key)) {
          drafts[key] = formatSettingValue(key, effective[key])
        } else if (Object.hasOwn(defaults, key)) {
          drafts[key] = formatSettingValue(key, defaults[key])
        } else {
          drafts[key] = formatSettingValue(key, undefined)
        }
      }
      return drafts
    }

    /**
     * Compute dirty keys relative to the loaded server configuration.
     * @param {object | null} config - loaded config payload.
     * @param {Record<string, unknown> | null} draft - local drafts.
     * @param {Record<string, boolean>} [clears] - pending restore-inherited markers.
     * @returns {string[]} dirty config keys.
     */
    function dirtyConfigKeys(config, draft, clears = {}) {
      if (config === null || config === undefined || draft === null || draft === undefined) return []
      const keys = []
      const overrides = config.overrides ?? {}
      const effective = config.effective ?? {}
      for (const key of CONFIG_KEYS) {
        const hasOverride = Object.hasOwn(overrides, key)
        if (clears?.[key] === true && hasOverride) {
          keys.push(key)
          continue
        }
        if (key === 'prices') {
          const baseline = Object.hasOwn(overrides, 'prices') ? overrides.prices : {}
          const baselineText = formatSettingValue('prices', baseline)
          const raw = draft.prices
          let parsed
          let valid = true
          try {
            parsed = JSON.parse(raw)
          } catch {
            valid = false
          }
          if (valid) {
            if (JSON.stringify(parsed) !== JSON.stringify(baseline)) keys.push(key)
          } else if (String(raw ?? '').trim() !== baselineText.trim()) {
            keys.push(key)
          }
          continue
        }
        if (key === 'holidays' || key === 'makeupWorkdays') {
          const current = Array.isArray(draft[key])
            ? [...new Set(draft[key].filter(isCalendarDateText))].sort()
            : draft[key]
          const base = Array.isArray(effective[key])
            ? [...new Set(effective[key].filter(isCalendarDateText))].sort()
            : effective[key]
          if (JSON.stringify(current) !== JSON.stringify(base)) keys.push(key)
          continue
        }
        if (key === 'projectBudgets') {
          const base = isPlainObjectValue(effective[key]) ? effective[key] : {}
          const checked = validateSettingDraft(key, draft[key])
          if (checked.ok) {
            if (canonicalConfigStringify(checked.value) !== canonicalConfigStringify(base)) keys.push(key)
          } else if (canonicalConfigStringify(draft[key]) !== canonicalConfigStringify(formatSettingValue(key, base))) {
            keys.push(key)
          }
          continue
        }
        const checked = validateSettingDraft(key, draft[key])
        if (checked.ok) {
          if (JSON.stringify(checked.value) !== JSON.stringify(effective[key])) keys.push(key)
        } else if (draft[key] !== formatSettingValue(key, effective[key])) {
          keys.push(key)
        }
      }
      return keys
    }

    /**
     * Normalize one config payload from the Host.
     * @param {unknown} raw - decoded response.
     * @returns {object} normalized payload.
     */
    function normalizeConfigPayload(raw) {
      const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
      if (!plain(raw)) throw new Error('invalid config payload')
      return {
        revision: Number.isSafeInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0,
        effective: plain(raw.effective) ? raw.effective : {},
        inherited: plain(raw.inherited) ? raw.inherited : {},
        defaults: plain(raw.defaults) ? raw.defaults : {},
        sources: plain(raw.sources) ? raw.sources : {},
        overrides: plain(raw.overrides) ? raw.overrides : {},
        resolvedPrices: plain(raw.resolvedPrices) ? raw.resolvedPrices : undefined,
        warnings: Array.isArray(raw.warnings)
          ? raw.warnings
            .filter(item => plain(item)
              && typeof item.key === 'string'
              && typeof item.code === 'string'
              && (item.source === 'patch' || item.source === 'file'))
            .map(item => ({ key: item.key, code: item.code, source: item.source }))
          : [],
      }
    }

    /**
     * Read settings from the Host without throwing.
     * @param {AbortSignal} [signal] - cancellation.
     * @returns {Promise<{ ok: boolean, value?: object, error?: string, aborted?: boolean, status?: number }>} result.
     */
    async function readConfig(signal) {
      try {
        const response = await fetch(`${ROUTE}/config`, {
          signal,
          headers: { accept: 'application/json' },
        })
        const data = await response.json().catch(() => null)
        if (response.ok) {
          try {
            return { ok: true, value: normalizeConfigPayload(data), status: response.status }
          } catch {
            return { ok: false, error: 'invalid-response', status: response.status }
          }
        }
        return {
          ok: false,
          error: typeof data?.error === 'string' ? data.error : 'read-failed',
          status: response.status,
        }
      } catch (error) {
        if (error?.name === 'AbortError') return { ok: false, error: 'aborted', aborted: true }
        return { ok: false, error: 'network' }
      }
    }

    /**
     * Save one validated settings patch without throwing.
     * @param {number} revision - client-known revision.
     * @param {Record<string, unknown>} overrides - changed fields (or null to restore).
     * @param {AbortSignal} [signal] - cancellation.
     * @returns {Promise<{ ok: boolean, value?: object, error?: string, fields?: object[], revision?: number, aborted?: boolean, status?: number }>} result.
     */
    async function saveConfig(revision, overrides, signal) {
      try {
        const response = await fetch(`${ROUTE}/config`, {
          method: 'PUT',
          signal,
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ revision, overrides }),
        })
        const data = await response.json().catch(() => null)
        if (response.ok) {
          try {
            return { ok: true, value: normalizeConfigPayload(data), status: response.status }
          } catch {
            return { ok: false, error: 'invalid-response', status: response.status }
          }
        }
        return {
          ok: false,
          error: typeof data?.error === 'string' ? data.error : 'save-failed',
          status: response.status,
          fields: Array.isArray(data?.fields)
            ? data.fields
              .filter(item => item !== null && typeof item === 'object' && typeof item.key === 'string')
              .map(item => ({ key: item.key, code: normalizeFieldErrorCode(item.code) }))
            : undefined,
          revision: Number.isSafeInteger(data?.revision) && data.revision >= 0 ? data.revision : undefined,
        }
      } catch (error) {
        if (error?.name === 'AbortError') return { ok: false, error: 'aborted', aborted: true }
        return { ok: false, error: 'network' }
      }
    }

    /**
     * Compact byte size for backup rows.
     * @param {number} bytes - file size.
     * @returns {string} display text.
     */
    function formatBytes(bytes) {
      if (!Number.isFinite(bytes) || bytes < 0) return '—'
      if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`
      if (bytes >= 1_024) return `${(bytes / 1_024).toFixed(1)} KB`
      return `${bytes} B`
    }

    /**
     * Round a computed CNY amount to six decimals, matching the Host.
     * @param {number} value - raw amount.
     * @returns {number} rounded amount.
     */
    function round6(value) {
      return Math.round(value * 1_000_000) / 1_000_000
    }

    /**
     * Normalize budget balance fields, falling back to deterministic local
     * calculation for old snapshots or invalid server values.
     * @param {object | undefined} budget - snapshot budget.
     * @param {{ monthly?: boolean, day?: string }} [options] - display context.
     * @returns {{ limit: number, spent: number, ratio: number, remaining: number, over: number, days: number, allowance: number } | undefined} normalized values.
     */
    function budgetState(budget, options = {}) {
      if (budget === null || budget === undefined || typeof budget !== 'object') return undefined
      const limit = Number.isFinite(budget.limitCNY) && budget.limitCNY > 0 ? budget.limitCNY : 0
      if (limit <= 0) return undefined
      const spent = Number.isFinite(budget.spentCNY) && budget.spentCNY >= 0 ? budget.spentCNY : 0
      const ratio = Number.isFinite(budget.ratio) ? budget.ratio : spent / limit
      const remaining = Number.isFinite(budget.remainingCNY) && budget.remainingCNY >= 0
        ? budget.remainingCNY
        : round6(Math.max(0, limit - spent))
      const over = Number.isFinite(budget.overCNY) && budget.overCNY >= 0
        ? budget.overCNY
        : round6(Math.max(0, spent - limit))
      let days = 1
      if (options.monthly === true) {
        if (Number.isFinite(budget.remainingDays) && budget.remainingDays >= 1) {
          days = budget.remainingDays
        } else if (typeof options.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(options.day)) {
          const [year, month, dayOfMonth] = options.day.split('-').map(Number)
          const inMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
          days = Math.max(1, inMonth - dayOfMonth + 1)
        }
      }
      const allowance = options.monthly === true
        ? (Number.isFinite(budget.dailyAllowanceCNY) && budget.dailyAllowanceCNY >= 0
          ? budget.dailyAllowanceCNY
          : remaining > 0 ? round6(remaining / days) : 0)
        : 0
      return { limit, spent, ratio, remaining, over, days, allowance }
    }

    /**
     * One budget progress row.
     * @param {{ label: string, budget: object, scope?: string, monthly?: boolean, day?: string, warnRatio?: number, t: Function }} props - row props.
     */
    function BudgetBar({ label, budget, scope = 'daily', monthly = false, day, warnRatio = 0.8, t }) {
      const numbers = budgetState(budget, { monthly, day })
      if (numbers === undefined) return null
      const over = numbers.over > 0 || numbers.ratio > 1
      const overColor = over || numbers.ratio >= 1
      const warn = !overColor && numbers.ratio >= warnRatio
      const exhausted = !over && numbers.remaining <= 0 && numbers.ratio >= 1
      const color = overColor
        ? 'var(--dsw-alias-state-error-primary)'
        : warn
          ? 'var(--dsw-alias-state-warn-primary)'
          : 'var(--dsw-alias-brand-primary)'
      const percent = Math.round(numbers.ratio * 1000) / 10
      const scopeLabel = t(`budget.scope.${scope}`)
      const overAmount = numbers.over > 0
        ? numbers.over
        : round6(Math.max(0, numbers.spent - numbers.limit))
      const detail = over
        ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary)', fontSize: '11px', marginTop: '2px' } },
          t('budget.over', { amount: money(overAmount) }))
        : exhausted
          ? h('div', { style: { ...style.muted, fontSize: '11px', marginTop: '2px' } },
            t('budget.usedUp', { scope: scopeLabel }))
          : h('div', { style: { ...style.muted, fontSize: '11px', marginTop: '2px' } },
            t('budget.remaining', { scope: scopeLabel, amount: money(numbers.remaining) })
            + (monthly
              ? ` · ${t('budget.monthAllowance', {
                days: String(numbers.days),
                allowance: money(numbers.allowance),
              })}`
              : ''))
      return h('div', { style: style.budgetRow },
        h('div', { style: style.budgetHead },
          h('span', { style: style.budgetLabel }, label),
          h('span', { style: { ...style.budgetValue, ...(over ? style.error : warn ? style.warn : null) } },
            `${money(numbers.spent)} / ${money(numbers.limit)} · ${percent}%`),
        ),
        h('div', {
          style: style.budgetTrack,
          role: 'progressbar',
          'aria-label': label,
          'aria-valuemin': 0,
          'aria-valuemax': numbers.limit,
          'aria-valuenow': Math.min(numbers.spent, numbers.limit),
          'aria-valuetext': `${money(numbers.spent)} / ${money(numbers.limit)}`,
        },
          h('div', { style: { ...style.budgetFill, width: `${Math.min(100, Math.max(0, numbers.ratio * 100))}%`, background: color } }),
        ),
        detail,
      )
    }

    /**
     * Daily bars for the selected week or month.
     * @param {{ daily: object[], from: string, to: string, t: Function }} props - chart props.
     */
    function DailyChart({ daily, from, to, t }) {
      const days = daily.filter(day => day.day >= from && day.day <= to)
      if (days.length === 0) return null
      const max = Math.max(...days.map(day => day.totalCNY), 0)
      if (!(max > 0)) return null
      let peak = days[0]
      for (const day of days) if (day.totalCNY > peak.totalCNY) peak = day
      const week = days.length <= 7
      return h('div', null,
        h('div', { style: style.chartHeader },
          h('span', { style: style.muted }, t('chart.title')),
          h('span', { style: style.muted }, t('chart.peak', { amount: money(peak.totalCNY), date: peak.day })),
        ),
        h('div', { style: style.chart, 'aria-hidden': true },
          days.map(day => h('div', {
            key: day.day,
            style: style.chartCol,
            title: `${day.day} ${money(day.totalCNY)}`,
          }, day.totalCNY > 0
            ? h('div', {
              style: {
                ...style.chartBar,
                height: `${Math.max(2, (day.totalCNY / max) * 100)}%`,
                opacity: day.day === peak.day ? 1 : 0.4,
              },
            })
            : null)),
        ),
        h('div', { style: week ? style.chartLabels : { ...style.chartLabels, justifyContent: 'space-between' }, 'aria-hidden': true },
          week
            ? days.map(day => h('span', { key: day.day, style: style.chartLabel }, day.day.slice(5)))
            : [days[0], days[days.length - 1]].map((day, index) => h('span', {
              key: `${day.day}-${index}`,
              style: { ...style.chartLabel, flex: '0 0 auto' },
            }, day.day.slice(5))),
        ),
        h('div', { style: style.visuallyHidden, role: 'list', 'aria-label': t('chart.title') },
          days.map(day => h('div', { key: day.day, role: 'listitem' },
            `${day.day} ${money(day.totalCNY)}`)),
        ),
      )
    }

    /**
     * Compact monthly budget trend for the month view.
     * @param {{ trend: object | undefined, t: Function }} props - trend props.
     */
    function BudgetTrend({ trend, t }) {
      const months = Array.isArray(trend?.months) ? trend.months : []
      if (months.length === 0) return null
      const partial = months[0]?.partial === true
      if (months.length < 2) {
        return h('div', null,
          h('div', { style: style.sectionTitle }, t('trend.title')),
          h('div', { style: style.muted },
            t('trend.partial', { date: trend.from ?? months[0].from ?? months[0].month })),
          trend.limitCNY > 0
            ? h('div', { style: style.muted }, t('trend.budgetNote', { amount: money(trend.limitCNY) }))
            : null,
        )
      }
      const max = Math.max(...months.map(month => Number(month.totalCNY) || 0), Number(trend.limitCNY) || 0, 0)
      return h('div', null,
        h('div', { style: style.sectionTitle }, t('trend.title')),
        h('div', { style: style.trend, 'aria-hidden': true },
          months.map(month => h('div', {
            key: month.month,
            style: style.trendCol,
            title: `${month.month} ${money(month.totalCNY)}`,
          }, h('div', {
            style: {
              ...style.trendBar,
              height: `${max > 0 ? Math.max(2, (month.totalCNY / max) * 100) : 2}%`,
              opacity: month.current === true ? 1 : 0.55,
              ...(trend.limitCNY > 0 && month.totalCNY > trend.limitCNY ? style.trendBarOver : null),
            },
          }))),
        ),
        h('div', { style: style.trendLabels, 'aria-hidden': true },
          months.map(month => h('span', {
            key: month.month,
            style: style.trendLabel,
            title: `${month.month} ${money(month.totalCNY)}`,
          }, month.month.slice(2))),
        ),
        h('div', { style: style.visuallyHidden, role: 'list', 'aria-label': t('trend.chart') },
          months.map(month => h('div', { key: month.month, role: 'listitem' },
            t('trend.month', {
              month: month.month,
              amount: money(month.totalCNY),
              count: String(month.overDays ?? 0),
            })))),
        h('div', { style: { ...style.muted, marginTop: '2px' } },
          `${t('trend.average', { amount: money(trend.averageCNY) })}`
          + ` · ${t('trend.overDays', { count: String(trend.overDays) })}`),
        partial
          ? h('div', { style: style.muted }, t('trend.partial', { date: trend.from }))
          : null,
        trend.limitCNY > 0
          ? h('div', { style: style.muted }, t('trend.budgetNote', { amount: money(trend.limitCNY) }))
          : null,
      )
    }

    /**
     * Read-only detail for one session inside the current history window.
     * @param {{ detail: object | undefined, loading: boolean, t: Function, copied: boolean, onBack: Function, onCopy: Function }} props - detail props.
     */
    function SessionDetail({ detail, loading, failed, t, copied, onBack, onCopy }) {
      const back = h('div', { style: style.actions },
        h('button', { type: 'button', style: style.linkButton, onClick: onBack }, `← ${t('detail.back')}`),
      )
      if (loading || detail === undefined) {
        return h('div', null, back, h('div', { style: { ...style.muted, marginTop: '8px' } },
          failed ? t('readError') : t('loading')))
      }
      const models = Array.isArray(detail.models) ? detail.models : []
      const purposes = Array.isArray(detail.purposes) ? detail.purposes : []
      const showCache = detail.cacheHitRate > 0
      const showPeak = (detail.peak?.calls ?? 0) > 0 || (detail.offpeak?.calls ?? 0) > 0
      const empty = !(detail.calls > 0)
      return h('div', null,
        back,
        failed
          ? h('div', { style: { ...style.muted, ...style.error, marginTop: '6px' } }, t('stale'))
          : null,
        h('div', { style: { ...style.modelName, marginTop: '6px', fontSize: '13px' } },
          detail.title !== undefined ? detail.title : detail.id.slice(0, 10)),
        h('div', { style: style.detailId },
          h('span', null, detail.id),
          detail.project !== undefined
            ? h('span', { style: style.muted }, `${t('detail.project')}: ${detail.project}`)
            : null,
          h('button', {
            type: 'button',
            style: style.linkButton,
            onClick: () => onCopy(detail.id),
          }, copied ? t('session.copied') : t('detail.copy')),
        ),
        h('div', { style: style.amountBig }, `≈${money(detail.totalCNY)}`),
        h('div', { style: style.muted },
          `${detail.from === detail.to ? detail.from : `${detail.from} – ${detail.to}`}`
          + ` · ${t('tokens', { tokens: tokens(detail.totalTokens) })}`
          + ` · ${t('calls', { count: String(detail.calls) })}`
          + (detail.share > 0 ? ` · ${t('detail.share', { percent: percent(detail.share) })}` : '')),
        showCache || showPeak
          ? h('div', { style: style.stats },
            showCache
              ? h('span', null, t('stats.cache', {
                rate: percent(detail.cacheHitRate),
                amount: money(detail.cacheSavedCNY),
              }))
              : null,
            showPeak
              ? h('span', null, t('stats.peak', {
                peak: money(detail.peak?.costCNY ?? 0),
                offpeak: money(detail.offpeak?.costCNY ?? 0),
              }))
              : null,
          )
          : null,
        empty
          ? h('div', { style: { ...style.muted, marginTop: '8px' } },
            `${t('detail.empty')} ${t('detail.legacy')}`)
          : h(React.Fragment, null,
            h(DailyChart, { daily: Array.isArray(detail.daily) ? detail.daily : [], from: detail.from, to: detail.to, t }),
            purposes.length > 0
              ? h('div', null,
                h('div', { style: style.sectionTitle }, t('section.purposes')),
                purposes.map(purpose => h('div', { key: purpose.purpose, style: style.row },
                  h('span', { style: style.rowLabel }, purposeLabel(purpose.purpose, t)),
                  h('span', { style: style.rowValue }, purpose.costCNY > 0 ? money(purpose.costCNY) : '—'),
                )),
              )
              : null,
            h('div', null,
              h('div', { style: style.sectionTitle }, t('section.models')),
              models.length === 0
                ? h('div', { style: style.muted }, t('noUsage'))
                : models.map(model => h('div', { key: `${model.provider}/${model.model}` },
                  h('div', { style: style.row },
                    h('span', { style: style.modelName }, modelLabel(model.model)),
                    h('span', { style: style.rowValue }, model.priced ? money(model.costCNY) : '—'),
                  ),
                  h('div', { style: { ...style.muted, fontSize: '11px', marginBottom: '4px' } },
                    `${t('input')} ${tokens(model.inputTokens)} · ${t('cacheHit')} ${tokens(model.cacheHitTokens)}`
                    + ` · ${t('output')} ${tokens(model.outputTokens)}`
                    + (model.cacheHitRate > 0 ? ` · ${t('cache.rate', { rate: percent(model.cacheHitRate) })}` : '')),
                )),
            ),
          ),
        detail.unpricedTokens > 0
          ? h('div', { style: { ...style.muted, marginTop: '4px' } },
            t('unpriced', { tokens: tokens(detail.unpricedTokens) }))
          : null,
      )
    }

    /**
     * Read-only detail for one project across the current history window.
     * @param {{ detail: object | undefined, loading: boolean, failed: boolean, t: Function, copied: string | null, onBack: Function, onCopy: Function, onOpen: Function, canOpenSession: boolean, sessionError: string | null }} props - detail props.
     */
    function ProjectDetail({ detail, displayName, loading, failed, t, copied, onBack, onCopy, onOpen, canOpenSession, sessionError, budget, onSetBudget, warnRatio = 0.8 }) {
      const back = h('div', { style: style.actions },
        h('button', { type: 'button', style: style.linkButton, onClick: onBack }, `← ${t('detail.back')}`),
      )
      if (loading || detail === undefined) {
        return h('div', null, back, h('div', { style: { ...style.muted, marginTop: '8px' } },
          failed ? t('readError') : t('loading')))
      }
      const project = detail.project ?? {}
      const name = typeof displayName === 'string' && displayName.length > 0
        ? displayName
        : typeof project.name === 'string' && project.name.length > 0
          ? project.name
          : (typeof project.key === 'string' ? `#${project.key.slice(0, 8)}` : '—')
      const models = Array.isArray(detail.models) ? detail.models : []
      const purposes = Array.isArray(detail.purposes) ? detail.purposes : []
      const sessions = Array.isArray(detail.topSessions) ? detail.topSessions : []
      const showCache = detail.cacheHitRate > 0
      const showPeak = (detail.peak?.calls ?? 0) > 0 || (detail.offpeak?.calls ?? 0) > 0
      const empty = !(detail.calls > 0)
      return h('div', null,
        back,
        failed
          ? h('div', { style: { ...style.muted, ...style.error, marginTop: '6px' } }, t('stale'))
          : null,
        h('div', { style: { ...style.modelName, marginTop: '6px', fontSize: '13px' } }, name),
        h('div', { style: style.detailId },
          h('span', { style: style.muted }, typeof project.key === 'string' ? project.key : ''),
        ),
        typeof onSetBudget === 'function'
          ? h('div', { style: { ...style.actions, marginTop: '4px' } },
            h('button', { type: 'button', style: style.linkButton, onClick: onSetBudget },
              t('detail.setBudget')))
          : null,
        budget !== undefined
          ? h('div', { style: { ...style.budgetRow, marginTop: '8px' } },
            h('div', { style: style.sectionTitle }, t('detail.projectBudgetTitle')),
            h(BudgetBar, {
              label: t('budget.scope.daily'),
              budget: budget.daily,
              scope: 'daily',
              day: detail.to,
              warnRatio,
              t,
            }),
            h(BudgetBar, {
              label: t('budget.scope.monthly'),
              budget: budget.monthly,
              scope: 'monthly',
              monthly: true,
              day: detail.to,
              warnRatio,
              t,
            }),
          )
          : null,
        h('div', { style: style.amountBig }, `≈${money(detail.totalCNY)}`),
        h('div', { style: style.muted },
          `${detail.from === detail.to ? detail.from : `${detail.from} – ${detail.to}`}`
          + ` · ${t('tokens', { tokens: tokens(detail.totalTokens) })}`
          + ` · ${t('calls', { count: String(detail.calls) })}`
          + (detail.share > 0 ? ` · ${t('detail.share', { percent: percent(detail.share) })}` : '')),
        showCache || showPeak
          ? h('div', { style: style.stats },
            showCache
              ? h('span', null, t('stats.cache', {
                rate: percent(detail.cacheHitRate),
                amount: money(detail.cacheSavedCNY),
              }))
              : null,
            showPeak
              ? h('span', null, t('stats.peak', {
                peak: money(detail.peak?.costCNY ?? 0),
                offpeak: money(detail.offpeak?.costCNY ?? 0),
              }))
              : null,
          )
          : null,
        sessionError !== null
          ? h('div', { style: { ...style.muted, ...style.error, marginTop: '4px' } }, t('session.openFailed'))
          : null,
        empty
          ? h('div', { style: { ...style.muted, marginTop: '8px' } }, t('detail.projectEmpty'))
          : h(React.Fragment, null,
            h(DailyChart, { daily: Array.isArray(detail.daily) ? detail.daily : [], from: detail.from, to: detail.to, t }),
            purposes.length > 0
              ? h('div', null,
                h('div', { style: style.sectionTitle }, t('section.purposes')),
                purposes.map(purpose => h('div', { key: purpose.purpose, style: style.row },
                  h('span', { style: style.rowLabel }, purposeLabel(purpose.purpose, t)),
                  h('span', { style: style.rowValue }, purpose.costCNY > 0 ? money(purpose.costCNY) : '—'),
                )),
              )
              : null,
            h('div', null,
              h('div', { style: style.sectionTitle }, t('section.models')),
              models.length === 0
                ? h('div', { style: style.muted }, t('noUsage'))
                : models.map(model => h('div', { key: `${model.provider}/${model.model}` },
                  h('div', { style: style.row },
                    h('span', { style: style.modelName }, modelLabel(model.model)),
                    h('span', { style: style.rowValue }, model.priced ? money(model.costCNY) : '—'),
                  ),
                  h('div', { style: { ...style.muted, fontSize: '11px', marginBottom: '4px' } },
                    `${t('input')} ${tokens(model.inputTokens)} · ${t('cacheHit')} ${tokens(model.cacheHitTokens)}`
                    + ` · ${t('output')} ${tokens(model.outputTokens)}`
                    + (model.cacheHitRate > 0 ? ` · ${t('cache.rate', { rate: percent(model.cacheHitRate) })}` : '')),
                )),
            ),
            sessions.length > 0
              ? h('div', null,
                h('div', { style: style.sectionTitle }, t('section.sessions')),
                sessions.map(session => {
                  const id = typeof session.id === 'string' ? session.id : String(session.id)
                  const sessionModels = Array.isArray(session.models) ? session.models : []
                  const label = typeof session.title === 'string' && session.title.length > 0
                    ? session.title
                    : id.slice(0, 10)
                  return h('div', { key: id, style: style.sessionRow },
                    h('div', { style: { ...style.sessionMain, cursor: 'default' } },
                      h('div', { style: style.row },
                        h('span', { style: style.modelName }, label),
                        h('span', { style: style.rowValue }, session.costCNY > 0 ? money(session.costCNY) : '—')),
                      h('div', { style: { ...style.muted, fontSize: '11px', marginBottom: '4px' } },
                        t('session.meta', { calls: String(session.calls), tokens: tokens(session.tokens) })
                        + (sessionModels.length > 0 ? ` · ${sessionModels.map(modelLabel).join(' / ')}` : '')
                        + (session.share > 0 ? ` · ${t('session.share', { percent: percent(session.share) })}` : '')
                        + ` · ${relativeTime(session.lastTime, t)}`),
                    ),
                    canOpenSession
                      ? h('button', {
                        type: 'button',
                        style: style.copyButton,
                        title: t('session.open'),
                        'aria-label': t('session.open'),
                        onClick: () => onOpen(id),
                      }, '↗')
                      : null,
                    h('button', {
                      type: 'button',
                      style: style.copyButton,
                      title: t('session.copy'),
                      'aria-label': t('session.copy'),
                      onClick: () => onCopy(id),
                    }, copied === id ? '✓' : t('detail.copy')),
                  )
                }),
              )
              : null,
          ),
        detail.unpricedTokens > 0
          ? h('div', { style: { ...style.muted, marginTop: '4px' } },
            t('unpriced', { tokens: tokens(detail.unpricedTokens) }))
          : null,
      )
    }

    /**
     * Settings view for the basic and advanced configuration fields.
     * @param {object} props - settings panel props.
     */
    function SettingsPanel({
      t,
      load,
      config,
      draft,
      errors,
      clears,
      dateInputs,
      dateErrors,
      saving,
      message,
      hasUnsaved,
      formDirty,
      exportCopy,
      importText,
      importFile,
      importMode,
      importPreview,
      importError,
      importMessage,
      staleRevision,
      projectBudgetRows,
      focusProjectKey,
      day,
      onBack,
      onRetry,
      onReload,
      onChange,
      onRestore,
      onDateInput,
      onAddDate,
      onRemoveDate,
      onClearDates,
      onFormatPrices,
      onPriceTemplate,
      onResetAll,
      onSave,
      onExportCopy,
      onExportDownload,
      onImportText,
      onImportFile,
      onImportPreview,
      onImportMode,
      onImportClear,
      onImportApply,
      registerField,
    }) {
      const head = h('div', { style: style.settingsHead },
        h('button', {
          type: 'button',
          style: saving ? { ...style.linkButton, ...style.linkButtonBusy } : style.linkButton,
          disabled: saving,
          onClick: onBack,
        }, `← ${t('settings.back')}`),
        h('span', { style: style.muted }, t('settings.section.basic')),
      )

      if (load?.status === 'error') {
        return h('div', { style: style.settings },
          head,
          h('div', { role: 'alert', style: { ...style.muted, ...style.error, marginTop: '8px' } },
            t('settings.loadFailed')),
          h('div', { style: style.actions },
            h('button', { type: 'button', style: style.linkButton, onClick: onRetry }, t('settings.retry')),
          ),
        )
      }
      if (load?.status !== 'ready' || config === null) {
        return h('div', { style: style.settings },
          head,
          h('div', { role: 'status', style: { ...style.muted, marginTop: '8px' } }, t('settings.loading')),
        )
      }

      const conflictVisible = message?.kind === 'conflict'
        || importMessage?.kind === 'conflict'
        || (staleRevision && hasUnsaved)
      const hasErrors = Object.keys(errors ?? {}).length > 0
      const hasPendingDates = ['holidays', 'makeupWorkdays'].some(key => (
        String(dateInputs?.[key] ?? '').trim() !== ''
      ))
      const disabled = saving
      const migrationBlocked = disabled || formDirty === true
      const smallLink = { ...style.linkButton, margin: 0, padding: '2px 4px' }
      const overrideKeys = Object.keys(config.overrides ?? {}).filter(key => (
        CONFIG_KEYS.includes(key)
        && config.overrides[key] !== null
        && config.overrides[key] !== undefined
      ))
      const overrideCount = overrideKeys.length
      const hasOverrides = overrideCount > 0
      const importModeValue = importMode === 'replace' ? 'replace' : 'merge'
      const importFieldLabel = key => CONFIG_KEYS.includes(key) ? t(`settings.field.${key}`) : key
      const importFieldReason = code => code === 'json'
        ? t('settings.prices.invalidJson')
        : t(`settings.error.${normalizeFieldErrorCode(code)}`)
      const importErrorText = code => {
        const known = [
          'empty', 'too-large', 'json', 'format', 'version', 'type',
          'unknown-key', 'file-type', 'file-read', 'invalid-config',
          'write-failed', 'invalid-request', 'network', 'generic',
        ]
        return t(`settings.import.error.${known.includes(code) ? code : 'generic'}`)
      }
      const importErrors = Array.isArray(importPreview?.errors) ? importPreview.errors : []
      const importConflict = importMessage?.kind === 'conflict'
      const importDisabled = migrationBlocked || importConflict
      const exportDisabled = migrationBlocked || importConflict || !hasOverrides
      const renderError = key => {
        if (errors?.[key] === undefined) return null
        const text = errors[key] === 'json'
          ? t('settings.prices.invalidJson')
          : t(`settings.error.${normalizeFieldErrorCode(errors[key])}`)
        return h('div', {
          id: `today-spend-setting-${key}-error`,
          role: 'alert',
          'aria-live': 'polite',
          style: style.settingsError,
        }, text)
      }
      const renderSourceRow = (key, labelNode) => {
        const source = config.sources?.[key] ?? 'default'
        const hasOverride = Object.hasOwn(config.overrides ?? {}, key)
        return h('div', { style: style.settingsLabelRow },
          labelNode,
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' } },
            h('span', { style: style.settingsSource }, t(`settings.source.${source}`)),
            hasOverride
              ? h('button', {
                type: 'button',
                style: { ...smallLink, fontSize: '11px', ...(disabled ? style.linkButtonBusy : null) },
                disabled,
                onClick: () => { onRestore(key) },
              }, t('settings.restoreInherit'))
              : null,
          ),
        )
      }
      const renderInput = (key, options = {}) => {
        const id = `today-spend-setting-${key}`
        const hint = options.hint === undefined ? null : t(options.hint)
        const hasError = errors?.[key] !== undefined
        const hintId = hint === null ? undefined : `${id}-hint`
        const errorId = hasError ? `${id}-error` : undefined
        const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
        if (options.checkbox === true) {
          return h('div', { key, style: style.settingsField },
            renderSourceRow(key, h('label', {
              htmlFor: id,
              style: { ...style.settingsCheckboxLabel, ...style.settingsLabel },
            },
              h('input', {
                id,
                ref: node => registerField(key, node),
                type: 'checkbox',
                checked: draft?.[key] === true,
                disabled,
                'aria-invalid': hasError ? 'true' : undefined,
                'aria-describedby': describedBy,
                onChange: event => { onChange(key, event.target.checked === true) },
              }),
              t(`settings.field.${key}`),
            )),
            hint === null ? null : h('div', { id: hintId, style: style.settingsHint }, hint),
            options.extraHint === undefined ? null : h('div', { style: style.settingsHint }, t(options.extraHint)),
            renderError(key),
          )
        }
        return h('div', { key, style: style.settingsField },
          renderSourceRow(key, h('label', { htmlFor: id, style: style.settingsLabel }, t(`settings.field.${key}`))),
          h('div', { style: style.settingsControlRow },
            h('input', {
              id,
              ref: node => registerField(key, node),
              type: options.time === true ? 'time' : 'number',
              inputMode: options.time === true
                ? undefined
                : (options.integer === true ? 'numeric' : 'decimal'),
              step: options.time === true ? 60 : (options.integer === true ? 1 : 'any'),
              min: options.min,
              max: options.max,
              value: draft?.[key] ?? '',
              disabled,
              'aria-invalid': hasError ? 'true' : undefined,
              'aria-describedby': describedBy,
              style: style.settingsInput,
              onChange: event => { onChange(key, event.target.value) },
            }),
            options.unit === undefined
              ? null
              : h('span', { style: style.muted }, t(options.unit)),
          ),
          hint === null ? null : h('div', { id: hintId, style: style.settingsHint }, hint),
          renderError(key),
        )
      }
      const renderDateList = key => {
        const id = `today-spend-setting-${key}`
        const inputId = `${id}-add`
        const list = Array.isArray(draft?.[key]) ? draft[key] : []
        const listError = dateErrors?.[key]
        const hasError = errors?.[key] !== undefined
        const hintId = `${id}-hint`
        const errorId = hasError ? `${id}-error` : undefined
        const listErrorId = listError !== undefined ? `${inputId}-error` : undefined
        const pending = String(dateInputs?.[key] ?? '').trim() !== ''
        const pendingId = pending ? `${inputId}-pending` : undefined
        const describedBy = [hintId, listErrorId, errorId, pendingId].filter(Boolean).join(' ')
        const listErrorText = listError === 'duplicate'
          ? t('settings.holidays.duplicate')
          : listError === 'too-many'
            ? t('settings.holidays.tooMany')
            : t('settings.holidays.invalid')
        return h('div', { key, style: style.settingsField },
          renderSourceRow(key, h('label', { htmlFor: inputId, style: style.settingsLabel }, t(`settings.field.${key}`))),
          h('div', { style: style.settingsControlRow },
            h('input', {
              id: inputId,
              type: 'text',
              inputMode: 'numeric',
              placeholder: t('settings.holidays.placeholder'),
              value: dateInputs?.[key] ?? '',
              disabled,
              'aria-invalid': listError !== undefined || hasError ? 'true' : undefined,
              'aria-describedby': describedBy,
              style: style.settingsInput,
              onChange: event => { onDateInput(key, event.target.value) },
              onKeyDown: event => {
                if (event.key !== 'Enter') return
                event.preventDefault?.()
                onAddDate(key)
              },
            }),
            h('button', {
              type: 'button',
              style: { ...smallLink, ...(disabled ? style.linkButtonBusy : null) },
              disabled,
              onClick: () => { onAddDate(key) },
            }, t('settings.holidays.add')),
            list.length > 0
              ? h('button', {
                type: 'button',
                style: { ...smallLink, ...(disabled ? style.linkButtonBusy : null) },
                disabled,
                onClick: () => { onClearDates(key) },
              }, t('settings.holidays.clear'))
              : null,
          ),
          listError !== undefined
            ? h('div', {
              id: listErrorId,
              role: 'alert',
              'aria-live': 'polite',
              style: style.settingsError,
            }, listErrorText)
            : null,
          pending
            ? h('div', { id: pendingId, style: style.settingsHint }, t('settings.holidays.pending'))
            : null,
          h('div', { id: hintId, style: style.settingsHint }, t(`settings.hint.${key}`)),
          h('div', { style: style.settingsHint }, t('settings.hint.calendarPrecedence')),
          list.length === 0
            ? h('div', { style: style.settingsHint }, t('settings.holidays.empty'))
            : h('details', { style: style.settingsDetails },
              h('summary', { style: style.settingsDetailsSummary },
                h('span', null, t('settings.holidays.count', { count: String(list.length) })),
              ),
              h('div', { style: { ...style.settingsDetailsBody, ...style.settingsDateChips }, role: 'list' },
                list.map(day => h('div', { key: day, role: 'listitem', style: style.settingsDateChip },
                  h('span', { style: style.muted }, day),
                  h('button', {
                    type: 'button',
                    style: { ...style.settingsDateChipRemove, ...(disabled ? style.linkButtonBusy : null) },
                    disabled,
                    title: t('settings.holidays.remove'),
                    'aria-label': `${t('settings.holidays.remove')} ${day}`,
                    onClick: () => { onRemoveDate(key, day) },
                  }, '×'),
                )),
              ),
            ),
          renderError(key),
        )
      }
      const renderPrices = () => {
        const id = 'today-spend-setting-prices'
        const hasError = errors?.prices !== undefined
        const hintId = `${id}-hint`
        const errorId = hasError ? `${id}-error` : undefined
        const describedBy = [hintId, errorId].filter(Boolean).join(' ')
        const resolved = config.resolvedPrices
        const priceModels = resolved !== null && typeof resolved === 'object' && !Array.isArray(resolved)
          ? Object.keys(resolved).sort()
          : []
        const hasOverride = Object.hasOwn(config.overrides ?? {}, 'prices')
        const priceValue = value => typeof value === 'number' && Number.isFinite(value) ? String(value) : '—'
        const draftPrices = String(draft?.prices ?? '{}').trim()
        const canInsertTemplate = draftPrices === '' || draftPrices === '{}' || draftPrices === '{\n}'
        return h('div', { key: 'prices', style: style.settingsField },
          renderSourceRow('prices', h('label', { htmlFor: id, style: style.settingsLabel }, t('settings.field.prices'))),
          h('textarea', {
            id,
            ref: node => registerField('prices', node),
            value: draft?.prices ?? '{}',
            rows: 6,
            spellCheck: false,
            disabled,
            'aria-invalid': hasError ? 'true' : undefined,
            'aria-describedby': describedBy,
            style: style.settingsTextarea,
            onChange: event => { onChange('prices', event.target.value) },
          }),
          h('div', { style: { ...style.settingsControlRow, flexWrap: 'wrap', marginTop: '4px' } },
            h('button', {
              type: 'button',
              style: { ...smallLink, ...(disabled ? style.linkButtonBusy : null) },
              disabled,
              onClick: onFormatPrices,
            }, t('settings.prices.format')),
            h('button', {
              type: 'button',
              style: { ...smallLink, ...(disabled || !canInsertTemplate ? style.linkButtonBusy : null) },
              disabled: disabled || !canInsertTemplate,
              onClick: onPriceTemplate,
            }, t('settings.prices.template')),
            h('button', {
              type: 'button',
              style: { ...smallLink, ...(disabled || !hasOverride ? style.linkButtonBusy : null) },
              disabled: disabled || !hasOverride,
              onClick: () => { onRestore('prices') },
            }, t('settings.prices.clear')),
          ),
          h('details', { style: style.settingsDetails },
            h('summary', { style: style.settingsDetailsSummary }, t('settings.prices.templateTitle')),
            h('pre', { style: style.settingsTemplatePre }, PRICE_TEMPLATE),
          ),
          h('div', { id: hintId, style: style.settingsHint }, t('settings.hint.prices')),
          renderError('prices'),
          h('details', { style: style.settingsDetails },
            h('summary', { style: style.settingsDetailsSummary }, t('settings.prices.preview')),
            h('div', { style: style.settingsDetailsBody },
              priceModels.length === 0
                ? h('div', { style: style.settingsHint }, t('settings.prices.previewEmpty'))
                : h('div', { style: style.settingsPrices },
                  priceModels.map(model => {
                    const entry = resolved[model] ?? {}
                    return h('div', { key: model, style: { marginTop: '4px' } },
                      h('div', { style: style.settingsPriceName }, model),
                      h('div', { style: style.muted },
                        `${t('settings.prices.cacheHit')} ${priceValue(entry.cacheHit)}`
                        + ` · ${t('settings.prices.cacheMiss')} ${priceValue(entry.cacheMiss)}`
                        + ` · ${t('settings.prices.cacheWrite')} ${priceValue(entry.cacheWrite)}`
                        + ` · ${t('settings.prices.output')} ${priceValue(entry.output)}`),
                    )
                  }),
                ),
            ),
          ),
        )
      }
      const renderProjectBudgets = () => {
        const id = 'today-spend-setting-projectBudgets'
        const hintId = `${id}-hint`
        const hasError = errors?.projectBudgets !== undefined
        const errorId = hasError ? `${id}-error` : undefined
        const describedBy = [hintId, errorId].filter(Boolean).join(' ')
        const current = isPlainObjectValue(draft?.projectBudgets) ? draft.projectBudgets : {}
        const rows = Array.isArray(projectBudgetRows) ? projectBudgetRows : []
        const updateEntry = (projectKey, field, value) => {
          const entry = isPlainObjectValue(current[projectKey]) ? current[projectKey] : {}
          onChange('projectBudgets', {
            ...current,
            [projectKey]: { ...entry, [field]: value },
          })
        }
        const removeEntry = projectKey => {
          const next = { ...current }
          delete next[projectKey]
          onChange('projectBudgets', next)
        }
        const labelFor = row => row.name ?? `#${row.key.slice(0, 8)}`
        return h('div', { style: style.settingsField },
          renderSourceRow('projectBudgets', h('span', {
            style: style.settingsLabel,
          }, t('settings.field.projectBudgets'))),
          rows.length === 0
            ? h('div', { style: style.settingsHint }, t('settings.projectBudgets.empty'))
            : h('div', { id, style: { marginTop: '4px' } },
              rows.map(row => {
                const entry = isPlainObjectValue(current[row.key]) ? current[row.key] : {}
                const inputId = `${id}-${row.key}`
                const isFocus = focusProjectKey === row.key
                return h('div', {
                  key: row.key,
                  style: {
                    ...style.settingsControlRow,
                    flexWrap: 'wrap',
                    padding: '6px 0',
                    borderTop: '1px solid var(--dsw-alias-border-l2)',
                  },
                },
                h('span', { style: { ...style.modelName, flex: '1 1 140px', minWidth: 0 } }, labelFor(row)),
                h('span', { style: { ...style.muted, flex: '0 0 auto', fontSize: '11px' } },
                  t('project.monthSpent', { amount: money(row.spentCNY) })),
                h('label', { style: { ...style.muted, display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px' } },
                  t('budget.scope.daily'),
                  h('input', {
                    id: `${inputId}-daily`,
                    ref: node => { if (isFocus) registerField(`projectBudgets:${row.key}`, node) },
                    type: 'number',
                    inputMode: 'decimal',
                    step: 'any',
                    min: 0,
                    value: entry.dailyCNY ?? '',
                    disabled,
                    'aria-label': `${labelFor(row)} ${t('budget.scope.daily')}`,
                    'aria-invalid': hasError ? 'true' : undefined,
                    'aria-describedby': describedBy,
                    style: { ...style.settingsInput, width: '84px' },
                    onChange: event => { updateEntry(row.key, 'dailyCNY', event.target.value) },
                  }),
                ),
                h('label', { style: { ...style.muted, display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px' } },
                  t('budget.scope.monthly'),
                  h('input', {
                    id: `${inputId}-monthly`,
                    type: 'number',
                    inputMode: 'decimal',
                    step: 'any',
                    min: 0,
                    value: entry.monthlyCNY ?? '',
                    disabled,
                    'aria-label': `${labelFor(row)} ${t('budget.scope.monthly')}`,
                    'aria-invalid': hasError ? 'true' : undefined,
                    'aria-describedby': describedBy,
                    style: { ...style.settingsInput, width: '84px' },
                    onChange: event => { updateEntry(row.key, 'monthlyCNY', event.target.value) },
                  }),
                ),
                h('button', {
                  type: 'button',
                  style: { ...smallLink, ...(disabled ? style.linkButtonBusy : null) },
                  disabled: disabled || !Object.hasOwn(current, row.key),
                  onClick: () => { removeEntry(row.key) },
                }, t('settings.projectBudgets.clear')),
                )
              }),
            ),
          h('div', { id: hintId, style: style.settingsHint }, t('settings.hint.projectBudgets')),
          renderError('projectBudgets'),
        )
      }
      const warningItems = Array.isArray(config.warnings) ? config.warnings : []
      const warningFieldLabel = key => CONFIG_KEYS.includes(key)
        ? t(`settings.field.${key}`)
        : key === 'config'
          ? t('settings.warnings.config')
          : key
      const importPreviewNode = importPreview === null ? null : (() => {
        const counts = importPreview.counts ?? {}
        const countEntries = [
          ['new', 'settings.import.count.new', counts.new ?? 0, 'var(--dsw-alias-state-success-primary)'],
          ['changed', 'settings.import.count.changed', counts.changed ?? 0, 'var(--dsw-alias-state-warn-primary)'],
          ['unchanged', 'settings.import.count.unchanged', counts.unchanged ?? 0, 'var(--dsw-alias-label-secondary)'],
          ['cleared', 'settings.import.count.cleared', counts.cleared ?? 0, 'var(--dsw-alias-state-error-primary)'],
          ['invalid', 'settings.import.count.invalid', counts.invalid ?? 0, 'var(--dsw-alias-state-error-primary)'],
        ]
        const countChildren = []
        for (const [kind, labelKey, count, color] of countEntries) {
          if (countChildren.length > 0) {
            countChildren.push(h('span', { key: `${kind}-sep`, style: style.settingsImportCountSep }, '·'))
          }
          countChildren.push(h('span', {
            key: kind,
            style: count > 0
              ? { ...style.settingsImportCount, color }
              : style.settingsImportCountZero,
          }, t(labelKey, { count: String(count) })))
        }
        const exportedAt = typeof importPreview.exportedAt === 'string' && importPreview.exportedAt !== ''
          ? importPreview.exportedAt
          : null
        const exportedBeijing = exportedAt === null ? '' : formatBeijingDateTime(exportedAt)
        const exportedText = exportedAt === null
          ? null
          : exportedBeijing === ''
            ? exportedAt
            : t('time.beijingTimestamp', { time: exportedBeijing })
        const renderExpandedValue = (key, value) => {
          const full = formatConfigImportValueFull(key, value, t)
          const compact = formatConfigImportValue(key, value, t)
          return full === compact
            ? null
            : h('details', { style: style.settingsPreviewMore },
              h('summary', { style: style.settingsPreviewStatus }, t('settings.import.expandValue')),
              h('div', { style: style.settingsPreviewFull }, full),
            )
        }
        const statusColor = status => status === 'new'
          ? 'var(--dsw-alias-state-success-primary)'
          : status === 'changed'
            ? 'var(--dsw-alias-state-warn-primary)'
            : status === 'cleared' || status === 'invalid'
              ? 'var(--dsw-alias-state-error-primary)'
              : 'var(--dsw-alias-label-tertiary)'
        const renderImportRow = row => {
          const known = CONFIG_KEYS.includes(row.key)
          return h('div', { key: row.key, role: 'listitem', style: style.settingsPreviewRow },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '6px' } },
              h('span', { style: style.settingsPriceName }, importFieldLabel(row.key)),
              h('span', { style: { ...style.settingsPreviewStatus, color: statusColor(row.status) } },
                t(`settings.import.status.${row.status}`)),
            ),
            known && row.currentValue !== undefined
              ? h('div', null,
                h('div', { style: style.muted }, t('settings.import.current', {
                  value: formatConfigImportValue(row.key, row.currentValue, t),
                  source: t(`settings.source.${row.currentSource}`),
                })),
                renderExpandedValue(row.key, row.currentValue),
              )
              : null,
            row.status === 'invalid'
              ? h('div', { style: style.settingsError }, importFieldReason(row.error))
              : row.status === 'cleared'
                ? h('div', { style: style.muted }, t('settings.import.cleared'))
                : h('div', null,
                  h('div', { style: style.muted }, t('settings.import.imported', {
                    value: formatConfigImportValue(row.key, row.importedValue, t),
                  })),
                  renderExpandedValue(row.key, row.importedValue),
                ),
          )
        }
        const rows = Array.isArray(importPreview.rows) ? importPreview.rows : []
        const changedRows = rows.filter(row => row.status !== 'unchanged')
        const unchangedRows = rows.filter(row => row.status === 'unchanged')
        return h('div', {
          style: { marginTop: '8px' },
          role: 'region',
          'aria-label': t('settings.import.previewTitle'),
        },
          h('div', { style: style.settingsLabel }, t('settings.import.previewTitle')),
          exportedText === null
            ? null
            : h('div', { style: style.settingsHint }, t('settings.import.exportedAt', { time: exportedText })),
          h('div', {
            style: style.settingsImportCounts,
            role: 'status',
            'aria-live': 'polite',
          }, countChildren),
          importErrors.length > 0
            ? h('div', { role: 'alert', 'aria-live': 'polite', style: { ...style.settingsError, marginTop: '4px' } },
              h('div', { style: { fontWeight: '600' } }, t('settings.import.errorsTitle')),
              importErrors.map(error => h('div', { key: `${error.key}-${error.code}` },
                t('settings.import.fieldError', {
                  field: importFieldLabel(error.key),
                  reason: importFieldReason(error.code),
                }))))
            : null,
          changedRows.length > 0
            ? h('div', { style: style.settingsPreviewList, role: 'list' }, changedRows.map(renderImportRow))
            : null,
          unchangedRows.length > 0
            ? h('details', { style: style.settingsDetails },
              h('summary', { style: style.settingsDetailsSummary },
                t('settings.import.showUnchanged', { count: String(unchangedRows.length) })),
              h('div', {
                style: { ...style.settingsDetailsBody, ...style.settingsPreviewList },
                role: 'list',
              }, unchangedRows.map(renderImportRow)),
            )
            : null,
          importErrors.length === 0 && importPreview.changed !== true
            ? h('div', { style: style.settingsHint }, t('settings.import.noChanges'))
            : null,
        )
      })()
      const importMessageNode = importMessage === null
        ? null
        : importMessage.kind === 'done'
          ? h('div', { role: 'status', 'aria-live': 'polite', style: style.settingsSuccess },
            importMessage.historyRebuild === true
              ? t('settings.import.doneRebuild')
              : t('settings.import.done'))
          : importMessage.kind === 'conflict'
            ? h('div', { role: 'status', style: style.settingsBanner }, t('settings.import.conflict'))
            : importMessage.kind === 'error'
              ? h('div', { role: 'alert', 'aria-live': 'polite', style: { ...style.muted, ...style.error, marginTop: '4px' } },
                importErrorText(importMessage.code))
              : null
      const importInputEmpty = (importText ?? '') === ''
        && importPreview === null
        && importError === null
        && importMessage === null
      const importFileInfoNode = importFile !== null && typeof importFile === 'object'
        ? h('div', {
          role: 'status',
          'aria-live': 'polite',
          style: { ...style.settingsHint, color: 'var(--dsw-alias-state-success-primary)' },
        }, t('settings.import.fileLoaded', {
          name: String(importFile.name ?? ''),
          size: formatBytes(Number(importFile.size) || 0),
        }))
        : null
      const migrationSection = h('details', {
        style: style.settingsDetails,
        role: 'group',
        'aria-label': t('settings.section.migration'),
      },
        h('summary', { style: style.settingsDetailsSummary },
          h('span', null, t('settings.section.migration')),
        ),
        h('div', { style: style.settingsDetailsBody },
          h('div', { style: style.settingsHint }, t('settings.migration.hint')),
          formDirty === true
            ? h('div', { style: { ...style.settingsHint, ...style.warn } }, t('settings.migration.blocked'))
            : null,
          h('div', { style: { ...style.settingsLabel, marginTop: '8px' } }, t('settings.export.title')),
          h('div', { style: { ...style.settingsControlRow, flexWrap: 'wrap' } },
            h('button', {
              type: 'button',
              style: { ...smallLink, ...(exportDisabled ? style.linkButtonBusy : null) },
              disabled: exportDisabled,
              onClick: onExportCopy,
            }, t('settings.export.copy')),
            h('button', {
              type: 'button',
              style: { ...smallLink, ...(exportDisabled ? style.linkButtonBusy : null) },
              disabled: exportDisabled,
              onClick: onExportDownload,
            }, t('settings.export.download')),
          ),
          !hasOverrides
            ? h('div', { style: style.settingsHint }, t('settings.export.empty'))
            : null,
          exportCopy === 'done' || exportCopy === 'error'
            ? h('div', {
              role: 'status',
              'aria-live': 'polite',
              style: { ...style.settingsHint, ...(exportCopy === 'error' ? style.error : null) },
            }, t(exportCopy === 'done' ? 'settings.export.copied' : 'settings.export.copyFailed'))
            : null,
          h('div', { style: { ...style.settingsLabel, marginTop: '12px' } }, t('settings.import.title')),
          h('label', {
            htmlFor: 'today-spend-setting-import-file',
            style: { ...style.settingsLabel, display: 'block', fontWeight: '400' },
          }, t('settings.import.file')),
          h('input', {
            id: 'today-spend-setting-import-file',
            type: 'file',
            accept: '.json,application/json,text/plain',
            disabled: importDisabled,
            style: { display: 'block', marginTop: '3px', maxWidth: '100%', fontSize: '11px' },
            onChange: event => { onImportFile(event) },
          }),
          h('div', { style: style.settingsHint }, t('settings.import.fileHint')),
          importFileInfoNode,
          h('label', {
            htmlFor: 'today-spend-setting-import-text',
            style: { ...style.settingsLabel, display: 'block', marginTop: '8px' },
          }, t('settings.import.text')),
          h('textarea', {
            id: 'today-spend-setting-import-text',
            value: importText ?? '',
            rows: 6,
            spellCheck: false,
            placeholder: t('settings.import.textPlaceholder'),
            disabled: importDisabled,
            style: style.settingsTextarea,
            onChange: event => { onImportText(event.target.value) },
          }),
          h('div', {
            role: 'radiogroup',
            'aria-label': t('settings.import.mode'),
            style: { marginTop: '8px' },
          },
            h('div', { style: style.settingsLabel }, t('settings.import.mode')),
            ['merge', 'replace'].map(mode => h('label', {
              key: mode,
              style: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px', fontSize: '12px' },
            },
              h('input', {
                type: 'radio',
                name: 'today-spend-import-mode',
                value: mode,
                checked: importModeValue === mode,
                disabled: importDisabled,
                onChange: () => { onImportMode(mode) },
              }),
              t(`settings.import.mode.${mode}`),
            )),
          ),
          h('div', { style: { ...style.settingsControlRow, flexWrap: 'wrap', marginTop: '8px' } },
            h('button', {
              type: 'button',
              style: { ...smallLink, ...(importDisabled ? style.linkButtonBusy : null) },
              disabled: importDisabled,
              onClick: onImportPreview,
            }, t('settings.import.preview')),
            h('button', {
              type: 'button',
              style: {
                ...smallLink,
                ...(importDisabled || importInputEmpty ? style.linkButtonBusy : null),
              },
              disabled: importDisabled || importInputEmpty,
              onClick: onImportClear,
            }, t('settings.import.clear')),
          ),
          importError !== null && importError !== undefined
            ? h('div', { role: 'alert', 'aria-live': 'polite', style: style.settingsError },
              importErrorText(importError))
            : null,
          importPreviewNode,
          h('div', { style: { ...style.settingsControlRow, marginTop: '8px' } },
            h('button', {
              type: 'button',
              style: {
                ...style.settingsImportApply,
                ...((importDisabled || importPreview === null || importPreview.canApply !== true)
                  ? style.settingsImportApplyDisabled
                  : null),
              },
              disabled: importDisabled || importPreview === null || importPreview.canApply !== true,
              'aria-busy': disabled && importPreview !== null ? true : undefined,
              onClick: onImportApply,
            }, t('settings.import.apply')),
          ),
          importMessageNode,
        ),
      )

      return h('div', { style: style.settings },
        head,
        conflictVisible
          ? h('div', { role: 'status', style: style.settingsBanner },
            h('div', null, t('settings.conflict')),
            h('div', null, t('settings.conflictHint')),
            h('div', null,
              h('button', {
                type: 'button',
                style: { ...style.linkButton, margin: '4px 0 0', padding: 0, ...(disabled ? style.linkButtonBusy : null) },
                disabled,
                onClick: onReload,
              }, hasUnsaved ? t('settings.reloadDiscard') : t('settings.reload')),
            ))
          : null,
        warningItems.length > 0
          ? h('div', { role: 'status', style: style.settingsBanner },
            h('div', null, t('settings.warnings.title')),
            warningItems.map((item, index) => h('div', { key: `${item.key}-${item.code}-${item.source}-${index}` },
              t('settings.warnings.item', {
                field: warningFieldLabel(item.key),
                reason: t(`settings.error.${normalizeFieldErrorCode(item.code)}`),
                source: t(`settings.source.${item.source === 'file' ? 'file' : 'patch'}`),
              }))),
            h('div', null, t('settings.warnings.note')),
          )
          : null,
        h('section', {
          style: style.settingsSectionBlock,
          'aria-labelledby': 'today-spend-settings-budget-heading',
        },
          h('h3', {
            id: 'today-spend-settings-budget-heading',
            style: style.settingsSectionHeading,
          }, t('settings.section.budget')),
          h('fieldset', { style: style.settingsFieldset },
            h('legend', { style: style.visuallyHidden }, t('settings.section.budget')),
            h('div', { style: style.settingsGrid },
              renderInput('dailyBudgetCNY', { unit: 'settings.unit.cny', hint: 'settings.hint.budget' }),
              renderInput('monthlyBudgetCNY', { unit: 'settings.unit.cny', hint: 'settings.hint.budget' }),
              renderInput('historyDays', { integer: true, min: 31, max: 365, unit: 'settings.unit.days', hint: 'settings.hint.historyDays' }),
              renderInput('budgetWarnRatio', { unit: 'settings.unit.percent', hint: 'settings.hint.budgetWarnRatio' }),
            ),
            renderProjectBudgets(),
          ),
        ),
        h('section', {
          style: style.settingsSectionBlock,
          'aria-labelledby': 'today-spend-settings-alerts-heading',
        },
          h('h3', {
            id: 'today-spend-settings-alerts-heading',
            style: style.settingsSectionHeading,
          }, t('settings.section.alerts')),
          h('fieldset', { style: style.settingsFieldset },
            h('legend', { style: style.visuallyHidden }, t('settings.section.alerts')),
            h('div', { style: style.settingsGrid },
              renderInput('anomalyAlerts', {
                checkbox: true,
                extraHint: draft?.anomalyAlerts === false ? 'settings.hint.anomalyAlertsOff' : undefined,
              }),
              renderInput('anomalyMultiplier', { unit: 'settings.unit.multiplier', hint: 'settings.hint.anomalyMultiplier' }),
              renderInput('anomalyMinCNY', { unit: 'settings.unit.cny', hint: 'settings.hint.anomalyMinCNY' }),
              renderInput('anomalyLookbackDays', { integer: true, min: 3, max: 30, unit: 'settings.unit.days', hint: 'settings.hint.anomalyLookbackDays' }),
              renderInput('forecastAlerts', { checkbox: true, hint: 'settings.hint.forecastAlerts' }),
              renderInput('quietHoursEnabled', {
                checkbox: true,
                hint: 'settings.hint.quietHours',
                extraHint: draft?.quietHoursEnabled === false ? 'settings.hint.quietHoursOff' : undefined,
              }),
              renderInput('quietHoursStart', { time: true, hint: 'settings.hint.quietHoursTime' }),
              renderInput('quietHoursEnd', { time: true, hint: 'settings.hint.quietHoursTime' }),
            ),
          ),
        ),
        h('details', { style: style.settingsDetails },
          h('summary', { style: style.settingsDetailsSummary },
            h('span', null, t('settings.section.advanced')),
          ),
          h('div', { style: style.settingsDetailsBody },
            h('fieldset', { style: style.settingsFieldset },
              h('legend', { style: style.visuallyHidden }, t('settings.section.advanced')),
              h('div', { style: style.settingsGrid },
                renderInput('peakMultiplier', { unit: 'settings.unit.multiplier', hint: 'settings.hint.peakMultiplier' }),
                renderInput('holidayCalendar', { checkbox: true, hint: 'settings.hint.holidayCalendar' }),
              ),
              renderDateList('holidays'),
              renderDateList('makeupWorkdays'),
              renderPrices(),
            ),
            h('div', { style: style.settingsResetRow },
              h('button', {
                type: 'button',
                style: { ...style.linkButton, margin: 0, padding: '2px 0', ...(disabled || overrideCount === 0 ? style.linkButtonBusy : null) },
                disabled: disabled || overrideCount === 0,
                onClick: onResetAll,
              }, t('settings.resetAll')),
              h('div', { style: style.settingsHint }, t('settings.resetAllHint', { count: String(overrideCount) })),
            ),
            h('div', { style: style.settingsNote }, t('settings.restoreNote')),
          ),
        ),
        migrationSection,
        message?.kind === 'saved' || message?.kind === 'reset'
          ? h('div', { role: 'status', 'aria-live': 'polite', style: style.settingsSuccess },
            message.kind === 'reset'
              ? (message.historyRebuild === true ? t('settings.resetAllDoneRebuild') : t('settings.resetAllDone'))
              : (message.historyRebuild === true ? t('settings.savedRebuild') : t('settings.saved')))
          : null,
        message?.kind === 'error'
          ? h('div', { role: 'alert', 'aria-live': 'polite', style: { ...style.muted, ...style.error, marginTop: '4px' } },
            message.code === 'invalid-config'
              ? t('settings.invalidFields')
              : message.code === 'write-failed'
                ? t('settings.writeFailed')
                : message.code === 'invalid-request'
                  ? t('settings.invalidRequest')
                  : t('settings.genericError'))
          : null,
        h('div', { style: style.settingsFooter },
          h('span', { style: style.muted }, saving ? t('settings.saving') : ''),
          h('button', {
            type: 'button',
            style: {
              ...style.settingsSave,
              ...(disabled || !formDirty || hasErrors || hasPendingDates ? style.settingsSaveDisabled : null),
            },
            disabled: disabled || !formDirty || hasErrors || hasPendingDates,
            'aria-busy': saving,
            onClick: onSave,
          }, saving ? t('settings.saving') : t('settings.save')),
        ),
      )
    }

    /**
     * One ambient composer-dock strip plus its expandable breakdown card.
     * @param {{ t: (key: string, params?: Record<string, string>) => string }} props - locale seat.
     */
    function TodaySpend({ t, sessionId }) {
      const [result, setResult] = React.useState({ status: 'loading' })
      const [open, setOpen] = React.useState(false)
      const [hovered, setHovered] = React.useState(false)
      const [refreshing, setRefreshing] = React.useState(false)
      const [period, setPeriod] = React.useState('today')
      const [attempt, setAttempt] = React.useState(0)
      const [copyState, setCopyState] = React.useState('idle')
      const [notifyPermission, setNotifyPermission] = React.useState(() => (
        typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
      ))
      const [copiedSession, setCopiedSession] = React.useState(null)
      const [detailSession, setDetailSession] = React.useState(null)
      const [customRange, setCustomRange] = React.useState(null)
      const [rangeOpen, setRangeOpen] = React.useState(false)
      const [rangeFrom, setRangeFrom] = React.useState('')
      const [rangeTo, setRangeTo] = React.useState('')
      const [rangeError, setRangeError] = React.useState(null)
      const [exportPartial, setExportPartial] = React.useState(false)
      const [sessionError, setSessionError] = React.useState(null)
      const [backupPanel, setBackupPanel] = React.useState(null)
      const [restoringBackup, setRestoringBackup] = React.useState(null)
      const [now, setNow] = React.useState(() => Date.now())
      const [rangeNotice, setRangeNotice] = React.useState(null)
      const [detailProject, setDetailProject] = React.useState(null)
      const [settingsOpen, setSettingsOpen] = React.useState(false)
      const [settingsLoad, setSettingsLoad] = React.useState({ status: 'idle' })
      const [configData, setConfigData] = React.useState(null)
      const [settingsDraft, setSettingsDraft] = React.useState(null)
      const [settingsErrors, setSettingsErrors] = React.useState({})
      const [settingsClears, setSettingsClears] = React.useState({})
      const [settingsSaving, setSettingsSaving] = React.useState(false)
      const [settingsMessage, setSettingsMessage] = React.useState(null)
      const [settingsDateInputs, setSettingsDateInputs] = React.useState({})
      const [settingsDateErrors, setSettingsDateErrors] = React.useState({})
      const [settingsImportText, setSettingsImportText] = React.useState('')
      const [settingsImportPreview, setSettingsImportPreview] = React.useState(null)
      const [settingsImportError, setSettingsImportError] = React.useState(null)
      const [settingsImportMode, setSettingsImportMode] = React.useState('merge')
      const [settingsImportMessage, setSettingsImportMessage] = React.useState(null)
      const [settingsExportAt, setSettingsExportAt] = React.useState(() => new Date().toISOString())
      const [settingsExportCopy, setSettingsExportCopy] = React.useState('idle')
      const [pendingConfirm, setPendingConfirm] = React.useState(null)
      const [settingsImportFile, setSettingsImportFile] = React.useState(null)
      const rootRef = React.useRef(null)
      const triggerRef = React.useRef(null)
      const cardRef = React.useRef(null)
      const boundaryReloadRef = React.useRef(null)
      const pendingCustomKeyRef = React.useRef(null)
      const backupSeqRef = React.useRef(0)
      const backupAbortRef = React.useRef(null)
      const backupMountedRef = React.useRef(true)
      const settingsSeqRef = React.useRef(0)
      const settingsAbortRef = React.useRef(null)
      const settingsMountedRef = React.useRef(true)
      const settingsAutoReloadRef = React.useRef(null)
      const settingsFocusRef = React.useRef({})
      const projectBudgetFocusRef = React.useRef(null)
      const settingsFileSeqRef = React.useRef(0)
      const modalRef = React.useRef(null)
      const confirmReturnRef = React.useRef(null)
      const confirmWasOpenRef = React.useRef(false)

      React.useEffect(() => {
        const controller = new AbortController()
        let alive = true
        let latest = 0
        const customKey = customRange === null ? null : `${customRange.from}\u0000${customRange.to}`
        const load = async () => {
          const seq = ++latest
          try {
            const value = await readSnapshot(controller.signal, {
              sessionId,
              detailSession,
              detailProject,
              from: customRange?.from,
              to: customRange?.to,
            })
            if (!alive || seq !== latest) return
            if (pendingCustomKeyRef.current === customKey) pendingCustomKeyRef.current = null
            setNow(Date.now())
            setResult({ status: 'ready', value, customKey })
          } catch (error) {
            if (!alive || seq !== latest || error?.name === 'AbortError') return
            setResult(previous => previous.status === 'ready'
              ? { ...previous, status: 'ready', error: error?.message ?? String(error) }
              : { status: 'error', error: error?.message ?? String(error) })
          } finally {
            if (alive && seq === latest) setRefreshing(false)
          }
        }
        void load()
        const timer = setInterval(() => { void load() }, REFRESH_MS)
        const onFocus = () => {
          setNow(Date.now())
          void load()
        }
        window.addEventListener('focus', onFocus)
        return () => {
          alive = false
          controller.abort()
          clearInterval(timer)
          window.removeEventListener('focus', onFocus)
        }
      }, [attempt, sessionId, detailSession, detailProject, customRange])

      React.useEffect(() => {
        if (!open) return undefined
        setNow(Date.now())
        boundaryReloadRef.current = null
        const timer = window.setInterval(() => { setNow(Date.now()) }, 15_000)
        return () => { clearInterval(timer) }
      }, [open])

      React.useEffect(() => {
        if (!open || result.status !== 'ready') return undefined
        const snapshot = result.value
        const check = Date.now()
        const overdue = boundaryReloadKey(snapshot, check)
        if (overdue !== null) {
          if (boundaryReloadRef.current === overdue) return undefined
          boundaryReloadRef.current = overdue
          setNow(check)
          setAttempt(current => current + 1)
          return undefined
        }
        const next = validNextPeriod(snapshot.nextPeriod)
        if (next === null) return undefined
        const delay = Math.min(Math.max(0, next.at - check) + 250, BOUNDARY_TIMER_MAX_MS)
        const timer = window.setTimeout(() => {
          const current = Date.now()
          if (current < next.at) {
            if (boundaryReloadRef.current !== next.at) setNow(current)
            return
          }
          if (boundaryReloadRef.current === next.at) return
          boundaryReloadRef.current = next.at
          setNow(current)
          setAttempt(value => value + 1)
        }, delay)
        return () => { window.clearTimeout(timer) }
      }, [open, result, now])

      React.useEffect(() => {
        if (!open || cardRef.current === null) return undefined
        const frame = window.requestAnimationFrame(() => { cardRef.current?.focus() })
        return () => { window.cancelAnimationFrame(frame) }
      }, [open])

      const value = result.status === 'ready' ? result.value : undefined
      const failed = result.status === 'error' || (result.status === 'ready' && result.error !== undefined)
      const detail = detailSession !== null && value?.ranges?.detail?.id === detailSession
        ? value.ranges.detail
        : undefined
      const projectDetail = detailProject !== null && value?.ranges?.projectDetail?.project?.key === detailProject
        ? value.ranges.projectDetail
        : undefined
      const today = value?.ranges?.today
      const tabs = ['today', 'week', 'month']
      if (value?.ranges?.session !== undefined) tabs.push('session')
      if (value?.ranges?.custom !== undefined) tabs.push('custom')
      const selected = value?.ranges?.[period]
      const outOfRetention = selected?.outOfRetention === true
      const selectedAvailable = selected !== undefined && !outOfRetention
      const models = Array.isArray(selected?.models) ? selected.models : []
      const purposes = Array.isArray(selected?.purposes) ? selected.purposes : []
      const topSessions = Array.isArray(selected?.topSessions) ? selected.topSessions : []
      const projects = visibleProjects(selected?.projects)
      const duplicateProjects = duplicateProjectNames(selected?.projects)
      const daily = Array.isArray(value?.daily) ? value.daily : []
      const currentSession = value?.currentSession
      const trend = value?.trend
      const workspace = readWorkspace()
      const canOpenSession = workspace !== null && typeof workspace.openSession === 'function'
      const sessionForPeriod = period === 'session' ? undefined : currentSession?.[period]
      const sessionShare = sessionForPeriod !== undefined && (selected?.totalCNY ?? 0) > 0
        ? sessionForPeriod.totalCNY / selected.totalCNY
        : 0
      const chartDaily = period === 'session' && Array.isArray(selected?.daily) ? selected.daily : daily
      const dailyBudget = value?.budgets?.daily
      const monthlyBudget = value?.budgets?.monthly
      const projectBudgetEntries = normalizeProjectBudgets(value?.projectBudgets, value?.day)
      const projectBudgetByKey = new Map(projectBudgetEntries.map(entry => [entry.key, entry]))
      const forecast = value?.forecast
      const lastCall = value?.lastCall ?? null
      const periodState = effectivePeriod(value, now)
      const notice = periodNotice(value, now, t)
      const periodColor = periodState.period === 'peak'
        ? 'var(--dsw-alias-state-warn-primary)'
        : 'var(--dsw-alias-state-success-primary)'
      const periodBadgeText = t(periodState.period === 'peak' ? 'period.peak' : 'period.offpeak')
      const periodBadgeTitle = notice.text === ''
        ? periodBadgeText
        : `${periodBadgeText} · ${notice.text}`
      const showCache = selectedAvailable && selected.cacheHitRate > 0
      const showPeak = selectedAvailable
        && (selected.peak?.costCNY ?? 0) > 0
        && (selected.offpeak?.costCNY ?? 0) > 0
      const showSessionSummary = selectedAvailable && period !== 'session' && sessionForPeriod?.calls > 0
      const sessionSummaryTitle = showSessionSummary
        ? [
            `${t('session.current')} ${money(sessionForPeriod.totalCNY)}`,
            t('session.meta', {
              calls: String(sessionForPeriod.calls),
              tokens: tokens(sessionForPeriod.totalTokens),
            }),
            sessionShare > 0 ? t('session.share', { percent: percent(sessionShare) }) : '',
          ].filter(Boolean).join(' · ')
        : ''
      const customComparison = period === 'custom' && selectedAvailable
        ? compareRanges(selected, selected.previous, selected.previousPartial === true)
        : null
      const todayString = value?.day ?? beijingDate(Date.now())
      const retentionFrom = value?.retention?.from ?? selected?.from ?? todayString
      const alertSettings = normalizeAlerts(value?.alerts)
      const warnRatio = alertSettings.budgetWarnRatio
      const dailyOver = dailyBudget !== undefined && dailyBudget.limitCNY > 0 && dailyBudget.ratio >= 1
      const dailyWarn = dailyBudget !== undefined && dailyBudget.limitCNY > 0
        && dailyBudget.ratio >= warnRatio && !dailyOver
      const amountColor = dailyOver
        ? 'var(--dsw-alias-state-error-primary)'
        : dailyWarn
          ? 'var(--dsw-alias-state-warn-primary)'
          : 'var(--dsw-alias-label-primary)'
      const summary = today === undefined
        ? (result.status === 'error' ? t('error') : t('loading'))
        : `≈${money(today.totalCNY)}`
      const active = open || hovered
      const heading = settingsOpen
        ? t('settings.title')
        : detailSession !== null
          ? t('detail.title')
          : detailProject !== null
            ? t('detail.projectTitle')
            : t(`heading.${period}`)
      const settingsDirtyKeys = settingsOpen
        ? dirtyConfigKeys(configData, settingsDraft, settingsClears)
        : []
      const settingsPendingDateKeys = settingsOpen
        ? ['holidays', 'makeupWorkdays'].filter(key => String(settingsDateInputs?.[key] ?? '').trim() !== '')
        : []
      const settingsFormDirty = settingsDirtyKeys.length > 0 || settingsPendingDateKeys.length > 0
      const settingsImportDraftActive = settingsOpen
        && (String(settingsImportText ?? '').trim() !== '' || settingsImportPreview !== null)
      const settingsHasUnsaved = settingsFormDirty || settingsImportDraftActive
      const settingsStaleRevision = settingsOpen
        && configData !== null
        && (value?.configRevision ?? 0) > configData.revision
      const projectBudgetSettingsRows = (() => {
        const rows = new Map()
        const add = (key, name, spentCNY) => {
          if (typeof key !== 'string' || !PROJECT_KEY_PATTERN.test(key)) return
          const existing = rows.get(key)
          if (existing === undefined) {
            rows.set(key, { key, name: name ?? null, spentCNY: Number.isFinite(spentCNY) ? spentCNY : 0 })
          } else {
            if (existing.name === null && typeof name === 'string' && name.length > 0) existing.name = name
            if (!(existing.spentCNY > 0) && Number.isFinite(spentCNY)) existing.spentCNY = spentCNY
          }
        }
        const monthProjects = value?.ranges?.month?.projects
        for (const project of Array.isArray(monthProjects) ? monthProjects : []) {
          if (project === null || typeof project !== 'object' || project.unassigned === true) continue
          add(project.key, project.name, Number(project.totalCNY))
        }
        for (const entry of projectBudgetEntries) add(entry.key, entry.name, entry.monthly.spentCNY)
        const focusProject = projectBudgetFocusRef.current
        if (focusProject !== null) add(focusProject.key, focusProject.name, 0)
        for (const key of Object.keys(isPlainObjectValue(settingsDraft?.projectBudgets) ? settingsDraft.projectBudgets : {})) {
          add(key, null, 0)
        }
        return [...rows.values()].sort((a, b) => b.spentCNY - a.spentCNY
          || (a.name ?? a.key).localeCompare(b.name ?? b.key)
          || a.key.localeCompare(b.key))
      })()
      const stale = failed && value !== undefined
      const readOnly = value?.readOnly === true
      const hasDailyBudget = dailyBudget !== undefined && dailyBudget.limitCNY > 0
      const hasMonthlyBudget = monthlyBudget !== undefined && monthlyBudget.limitCNY > 0
      const pillStatus = dailyOver
        ? t('pill.over')
        : dailyWarn
          ? `${Math.round(dailyBudget.ratio * 1000) / 10}%`
          : null
      const pillStatusColor = dailyOver
        ? 'var(--dsw-alias-state-error-primary)'
        : dailyWarn
          ? 'var(--dsw-alias-state-warn-primary)'
          : null

      React.useEffect(() => {
        if (period !== 'session') return
        if (value !== undefined && value.ranges?.session === undefined) setPeriod('today')
      }, [value, period])

      const currentCustomKey = customRange === null ? null : `${customRange.from}\u0000${customRange.to}`
      React.useEffect(() => {
        if (period !== 'custom' || value === undefined) return
        if (pendingCustomKeyRef.current !== null) return
        if (result.customKey !== undefined && result.customKey !== currentCustomKey) return
        if (value.ranges?.custom === undefined) {
          setPeriod('today')
          setCustomRange(null)
          setRangeNotice('range.expired')
        }
      }, [value, period, currentCustomKey, result])

      React.useEffect(() => {
        if (value === undefined) return
        pruneNotified()
        if (typeof Notification === 'undefined') return
        if (Notification.permission !== 'granted') return
        const alertSettings = normalizeAlerts(value.alerts)
        if (inQuietHours(Date.now(), alertSettings.quietHours)) return
        const items = notificationsFor(value)
        const forecasts = forecastNotificationsFor(value, alertSettings)
        const projectItems = projectBudgetNotificationsFor(value, alertSettings)
        const spike = anomalyFor(value, alertSettings)
        if (items.length === 0 && forecasts.length === 0 && projectItems.length === 0 && spike === null) return
        const day = typeof value.day === 'string' ? value.day : beijingDate(Date.now())
        const month = day.slice(0, 7)
        const dailyFlags = readNotified(day)
        const monthlyFlags = readMonthlyNotified(month)
        const prefixFor = item => (item.scope === 'monthly' ? 'notify.monthly' : 'notify')
        for (const item of items) {
          const flags = item.scope === 'monthly' ? monthlyFlags : dailyFlags
          if (flags[item.key] === true) continue
          const prefix = prefixFor(item)
          const body = t(`${prefix}.${item.threshold}Body`, {
            spent: money(item.spentCNY),
            limit: money(item.limitCNY),
            percent: percent(item.ratio),
          })
          try {
            const notification = new Notification(
              t(`${prefix}.${item.threshold}Title`, {
                threshold: thresholdPercent(item.thresholdRatio),
              }),
              { body, tag: item.tag },
            )
            notification.onclick = () => {
              window.focus()
              notification.close()
            }
            flags[item.key] = true
            if (item.scope === 'monthly') writeMonthlyNotified(month, flags)
            else writeNotified(day, flags)
          } catch {
            // Some webviews expose Notification but refuse to display it.
          }
        }
        for (const item of forecasts) {
          const flags = item.scope === 'monthly' ? monthlyFlags : dailyFlags
          if (flags[item.key] === true) continue
          const prefix = prefixFor(item)
          const body = t(`${prefix}.forecastBody`, {
            spent: money(item.spentCNY),
            limit: money(item.limitCNY),
            projected: money(item.projectedCNY),
          })
          try {
            const notification = new Notification(t(`${prefix}.forecastTitle`), {
              body,
              tag: item.tag,
            })
            notification.onclick = () => {
              window.focus()
              notification.close()
            }
            flags[item.key] = true
            if (item.scope === 'monthly') writeMonthlyNotified(month, flags)
            else writeNotified(day, flags)
          } catch {
            // Some webviews expose Notification but refuse to display it.
          }
        }
        for (const item of projectItems) {
          const flags = item.scope === 'monthly' ? monthlyFlags : dailyFlags
          if (flags[item.key] === true) continue
          const prefix = prefixFor(item)
          const isForecast = item.key.endsWith(':forecast')
          const title = isForecast
            ? t(`${prefix}.forecastTitle`)
            : t(`${prefix}.${item.threshold}Title`, {
              threshold: thresholdPercent(item.thresholdRatio),
            })
          const body = isForecast
            ? t(`${prefix}.forecastBody`, {
              spent: money(item.spentCNY),
              limit: money(item.limitCNY),
              projected: money(item.projectedCNY),
            })
            : t(`${prefix}.${item.threshold}Body`, {
              spent: money(item.spentCNY),
              limit: money(item.limitCNY),
              percent: percent(item.ratio),
            })
          try {
            const notification = new Notification(
              t('notify.projectTitle', { project: item.projectName, title }),
              {
                body: t('notify.projectBody', { project: item.projectName, body }),
                tag: item.tag,
              },
            )
            notification.onclick = () => {
              window.focus()
              notification.close()
            }
            flags[item.key] = true
            if (item.scope === 'monthly') writeMonthlyNotified(month, flags)
            else writeNotified(day, flags)
          } catch {
            // Some webviews expose Notification but refuse to display it.
          }
        }
        if (spike !== null && dailyFlags.spike !== true) {
          try {
            const notification = new Notification(t('notify.anomalyTitle'), {
              body: t('notify.anomalyBody', {
                spent: money(spike.todayCNY),
                baseline: money(spike.baselineCNY),
                ratio: spike.ratio.toFixed(1),
              }),
              tag: spike.tag,
            })
            notification.onclick = () => {
              window.focus()
              notification.close()
            }
            dailyFlags.spike = true
            writeNotified(day, dailyFlags)
          } catch {
            // Ignore a refused notification.
          }
        }
      }, [value, t, notifyPermission])

      React.useEffect(() => {
        backupMountedRef.current = true
        return () => {
          backupMountedRef.current = false
          backupSeqRef.current += 1
          try {
            backupAbortRef.current?.abort?.()
          } catch {
            // Ignore abort failures from stub controllers.
          }
          backupAbortRef.current = null
        }
      }, [])

      React.useEffect(() => {
        settingsMountedRef.current = true
        return () => {
          settingsMountedRef.current = false
          settingsSeqRef.current += 1
          settingsFileSeqRef.current += 1
          try {
            settingsAbortRef.current?.abort?.()
          } catch {
            // Ignore abort failures from stub controllers.
          }
          settingsAbortRef.current = null
        }
      }, [])

      const requestNotifications = () => {
        if (typeof Notification === 'undefined') return
        let settled = false
        const settle = permission => {
          if (settled) return
          settled = true
          setNotifyPermission(permission)
        }
        try {
          const request = Notification.requestPermission(settle)
          if (request?.then !== undefined) {
            request.then(settle).catch(() => { settle('denied') })
          } else if (typeof request === 'string') {
            settle(request)
          }
        } catch {
          settle('denied')
        }
      }

      const exportValue = async () => {
        if (value === undefined) return undefined
        if (!rangeExportable(value, period)) return undefined
        if (period === 'session') return value
        if (value.ranges?.[period]?.allSessions !== undefined) return value
        try {
          const full = await readSnapshot(undefined, {
            sessionId,
            allSessions: true,
            from: customRange?.from,
            to: customRange?.to,
          })
          setExportPartial(false)
          return full
        } catch {
          setExportPartial(true)
          return value
        }
      }

      const exportCsv = async () => {
        const exported = await exportValue()
        if (exported === undefined) return
        const selectedExport = exported.ranges?.[period]
        if (!rangeExportable(exported, period)) return
        const sessions = period === 'session'
          ? [selectedExport]
          : selectedExport?.allSessions
        downloadText(
          exportFileName(exported, period, 'csv'),
          buildCsv(exported, period, sessions),
          'text/csv;charset=utf-8',
        )
      }

      const exportJson = async () => {
        const exported = await exportValue()
        if (exported === undefined) return
        const selectedExport = exported.ranges?.[period]
        if (!rangeExportable(exported, period)) return
        const sessions = period === 'session'
          ? [selectedExport]
          : selectedExport?.allSessions
        downloadText(
          exportFileName(exported, period, 'json'),
          buildJson(exported, period, sessions),
          'application/json;charset=utf-8',
        )
      }

      const copyReport = async () => {
        if (value === undefined || !rangeExportable(value, period)) return
        try {
          await copyText(buildReport(value, period, t))
          setCopyState('done')
        } catch {
          setCopyState('error')
        }
        window.setTimeout(() => setCopyState('idle'), 2000)
      }

      const copySession = async id => {
        try {
          await copyText(id)
          setCopiedSession(id)
          window.setTimeout(() => {
            setCopiedSession(current => (current === id ? null : current))
          }, 2000)
        } catch {
          // Clipboard denial leaves the row unchanged.
        }
      }

      const openSession = id => {
        const opened = openSessionSafely(readWorkspace(), id)
        setSessionError(opened.ok ? null : id)
      }

      const cancelBackupRequest = () => {
        backupSeqRef.current += 1
        try {
          backupAbortRef.current?.abort?.()
        } catch {
          // Ignore abort failures from stub controllers.
        }
        backupAbortRef.current = null
      }

      const startBackupRequest = () => {
        cancelBackupRequest()
        const seq = backupSeqRef.current
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        backupAbortRef.current = controller
        return { seq, signal: controller?.signal }
      }

      const loadBackups = async () => {
        const { seq, signal } = startBackupRequest()
        setBackupPanel({ status: 'loading', items: [] })
        try {
          const items = await readBackupList(signal)
          if (backupSeqRef.current !== seq) return
          setBackupPanel({ status: 'ready', items })
        } catch (error) {
          if (backupSeqRef.current !== seq || error?.name === 'AbortError') return
          setBackupPanel({ status: 'error', items: [], error: error?.message ?? String(error) })
        }
      }

      const toggleBackups = () => {
        if (backupPanel !== null) {
          cancelBackupRequest()
          setBackupPanel(null)
          return
        }
        void loadBackups()
      }

      const backupLabel = item => {
        const rawTime = formatBeijingDateTime(item?.at)
        const time = rawTime === '' ? String(item?.at ?? '') : t('time.beijingTimestamp', { time: rawTime })
        return t('backup.item', {
          generation: String(item?.generation ?? ''),
          time,
          size: formatBytes(Number(item?.size) || 0),
        })
      }

      const requestConfirm = options => {
        try {
          const active = document.activeElement
          if (active !== null && active !== undefined && typeof active.focus === 'function') {
            confirmReturnRef.current = active
          }
        } catch {
          // Focus restoration is best-effort.
        }
        setPendingConfirm({
          cancelLabel: t('confirm.cancel'),
          danger: true,
          ...options,
        })
      }

      const closeConfirm = accepted => {
        const current = pendingConfirm
        setPendingConfirm(null)
        if (current === null) return
        if (accepted === true) {
          current.onConfirm?.()
        } else {
          current.onCancel?.()
        }
      }

      const restoreBackup = async generation => {
        if (value?.readOnly === true) return
        const { seq, signal } = startBackupRequest()
        setRestoringBackup(generation)
        try {
          await restoreLedgerBackup(generation, signal)
          if (backupSeqRef.current !== seq) return
          setAttempt(current => current + 1)
          const { seq: listSeq, signal: listSignal } = startBackupRequest()
          try {
            const items = await readBackupList(listSignal)
            if (backupSeqRef.current === listSeq) {
              setBackupPanel({ status: 'ready', items, message: t('backup.done') })
            }
          } catch (error) {
            if (backupSeqRef.current === listSeq && error?.name !== 'AbortError') {
              setBackupPanel({ status: 'ready', items: [], message: t('backup.done') })
            }
          }
        } catch (error) {
          if (backupSeqRef.current !== seq) return
          cancelBackupRequest()
          setBackupPanel(previous => previous === null ? null : {
            ...previous,
            message: `${t('backup.failed')} (${errorDescription(error, t)})`,
          })
        } finally {
          if (backupMountedRef.current) setRestoringBackup(null)
        }
      }

      const requestRestoreBackup = item => {
        if (value?.readOnly === true) return
        const generation = item?.generation
        if (generation === undefined || generation === null) return
        requestConfirm({
          title: t('backup.confirmTitle'),
          message: t('backup.confirm'),
          items: [backupLabel(item)],
          confirmLabel: t('confirm.restore'),
          onConfirm: () => { void restoreBackup(generation) },
        })
      }

      const requestRefresh = () => {
        if (refreshing) return
        setRefreshing(true)
        setAttempt(current => current + 1)
      }

      const cancelSettingsRequest = () => {
        settingsSeqRef.current += 1
        try {
          settingsAbortRef.current?.abort?.()
        } catch {
          // Ignore abort failures from stub controllers.
        }
        settingsAbortRef.current = null
      }

      const startSettingsRequest = () => {
        cancelSettingsRequest()
        const seq = settingsSeqRef.current
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        settingsAbortRef.current = controller
        return { seq, signal: controller?.signal }
      }

      const focusSettingField = key => {
        if (typeof key !== 'string' || key.length === 0) return
        try {
          settingsFocusRef.current?.[key]?.focus?.()
        } catch {
          // Stub renderers may not provide focusable nodes.
        }
      }

      const resetSettingsMigrationState = () => {
        settingsFileSeqRef.current += 1
        setSettingsImportText('')
        setSettingsImportFile(null)
        setSettingsImportPreview(null)
        setSettingsImportError(null)
        setSettingsImportMode('merge')
        setSettingsImportMessage(null)
        setSettingsExportCopy('idle')
        setSettingsExportAt(new Date().toISOString())
      }

      const applyLoadedConfig = payload => {
        setConfigData(payload)
        const nextDraft = draftFromConfig(payload)
        if (projectBudgetFocusRef.current !== null
          && isPlainObjectValue(nextDraft.projectBudgets)
          && !Object.hasOwn(nextDraft.projectBudgets, projectBudgetFocusRef.current.key)) {
          nextDraft.projectBudgets = {
            ...nextDraft.projectBudgets,
            [projectBudgetFocusRef.current.key]: { dailyCNY: '', monthlyCNY: '' },
          }
        }
        setSettingsDraft(nextDraft)
        setSettingsErrors({})
        setSettingsClears({})
        setSettingsDateInputs({})
        setSettingsDateErrors({})
        setSettingsLoad({ status: 'ready' })
        setSettingsExportAt(new Date().toISOString())
        setSettingsExportCopy('idle')
        setSettingsImportFile(null)
        setSettingsImportPreview(null)
        setSettingsImportError(null)
        setSettingsImportMessage(null)
      }

      const loadConfig = async () => {
        const { seq, signal } = startSettingsRequest()
        setSettingsLoad({ status: 'loading' })
        setSettingsMessage(null)
        try {
          const result = await readConfig(signal)
          if (!settingsMountedRef.current || settingsSeqRef.current !== seq) return
          if (!result.ok) {
            if (result.aborted === true) return
            setSettingsLoad({ status: 'error', error: result.error ?? 'read-failed' })
            return
          }
          applyLoadedConfig(result.value)
        } catch {
          if (!settingsMountedRef.current || settingsSeqRef.current !== seq) return
          setSettingsLoad({ status: 'error', error: 'read-failed' })
        }
      }

      const performCloseSettings = (alsoCloseCard = false) => {
        cancelSettingsRequest()
        setSettingsOpen(false)
        projectBudgetFocusRef.current = null
        setConfigData(null)
        setSettingsDraft(null)
        setSettingsMessage(null)
        setSettingsErrors({})
        setSettingsClears({})
        setSettingsDateInputs({})
        setSettingsDateErrors({})
        setSettingsLoad({ status: 'idle' })
        resetSettingsMigrationState()
        if (alsoCloseCard) setOpen(false)
      }

      const unsavedSettingsItems = () => {
        const items = settingsDirtyKeys.map(key => CONFIG_KEYS.includes(key)
          ? t(`settings.field.${key}`)
          : key)
        for (const key of settingsPendingDateKeys) {
          const label = t(`settings.field.${key}`)
          if (!items.includes(label)) items.push(label)
        }
        if (settingsImportDraftActive) items.push(t('settings.unsavedImportItem'))
        return items
      }

      const closeSettingsIfAllowed = (alsoCloseCard = false, afterClose) => {
        if (!settingsOpen) {
          if (alsoCloseCard) setOpen(false)
          if (typeof afterClose === 'function') afterClose()
          return true
        }
        if (settingsSaving) return false
        if (!settingsHasUnsaved) {
          performCloseSettings(alsoCloseCard)
          if (typeof afterClose === 'function') afterClose()
          return true
        }
        requestConfirm({
          title: t('settings.unsavedTitle'),
          message: t('settings.unsavedConfirm'),
          items: unsavedSettingsItems(),
          confirmLabel: t('confirm.discard'),
          onConfirm: () => {
            performCloseSettings(alsoCloseCard)
            if (typeof afterClose === 'function') afterClose()
          },
        })
        return false
      }

      React.useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          if (rootRef.current !== null && !rootRef.current.contains(event.target)) {
            if (settingsOpen) {
              closeSettingsIfAllowed(true)
            } else {
              setOpen(false)
            }
          }
        }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          if (pendingConfirm !== null) {
            event.preventDefault?.()
            closeConfirm(false)
            return
          }
          if (settingsOpen) {
            if (closeSettingsIfAllowed(true)) triggerRef.current?.focus()
            return
          }
          setOpen(false)
          triggerRef.current?.focus()
        }
        document.addEventListener('mousedown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('mousedown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open, settingsOpen, settingsSaving, settingsHasUnsaved, pendingConfirm])

      React.useEffect(() => {
        if (pendingConfirm === null) {
          if (confirmWasOpenRef.current) {
            confirmWasOpenRef.current = false
            const target = confirmReturnRef.current
            confirmReturnRef.current = null
            try {
              target?.focus?.()
            } catch {
              // Focus restoration is best-effort.
            }
          }
          return undefined
        }
        confirmWasOpenRef.current = true
        try {
          modalRef.current?.focus?.()
        } catch {
          // Stub renderers may not provide focusable nodes.
        }
        return undefined
      }, [pendingConfirm])

      const openSettings = focus => {
        if (settingsOpen) {
          closeSettingsIfAllowed(false)
          return
        }
        if (settingsSaving) return
        const nextFocus = focus !== null && typeof focus === 'object' && typeof focus.key === 'string'
          ? { key: focus.key, name: typeof focus.name === 'string' ? focus.name : null }
          : null
        projectBudgetFocusRef.current = nextFocus
        if (detailSession !== null) setDetailSession(null)
        if (detailProject !== null) setDetailProject(null)
        if (rangeOpen) setRangeOpen(false)
        settingsAutoReloadRef.current = null
        setConfigData(null)
        setSettingsDraft(null)
        setSettingsMessage(null)
        setSettingsErrors({})
        setSettingsClears({})
        setSettingsDateInputs({})
        setSettingsDateErrors({})
        setSettingsOpen(true)
        resetSettingsMigrationState()
        void loadConfig()
      }

      React.useEffect(() => {
        if (!settingsOpen || projectBudgetFocusRef.current === null || configData === null) return
        focusSettingField(`projectBudgets:${projectBudgetFocusRef.current.key}`)
      }, [settingsOpen, configData])

      const changeSettingField = (key, value, options = {}) => {
        setSettingsDraft(previous => ({ ...(previous ?? {}), [key]: value }))
        setSettingsMessage(null)
        if (options.preserveClear !== true) {
          setSettingsClears(previous => {
            if (previous?.[key] !== true) return previous ?? {}
            const next = { ...previous }
            delete next[key]
            return next
          })
        }
        const checked = validateSettingDraft(key, value)
        setSettingsErrors(previous => {
          const next = { ...(previous ?? {}) }
          if (checked.ok) delete next[key]
          else next[key] = checked.code === 'json' ? 'json' : normalizeFieldErrorCode(checked.code)
          return next
        })
      }

      const changeSettingDateInput = (key, text) => {
        if (key !== 'holidays' && key !== 'makeupWorkdays') return
        setSettingsMessage(null)
        setSettingsDateInputs(previous => ({ ...(previous ?? {}), [key]: text }))
        setSettingsDateErrors(previous => {
          if (previous?.[key] === undefined) return previous ?? {}
          const next = { ...previous }
          delete next[key]
          return next
        })
      }

      const clearSettingDateError = key => {
        setSettingsDateErrors(previous => {
          if (previous?.[key] === undefined) return previous ?? {}
          const next = { ...previous }
          delete next[key]
          return next
        })
      }

      const addSettingDate = key => {
        if (settingsSaving) return
        if (key !== 'holidays' && key !== 'makeupWorkdays') return
        const raw = String(settingsDateInputs?.[key] ?? '').trim()
        const tokens = raw.split(/[\s,，;；]+/).filter(Boolean)
        if (tokens.length === 0 || tokens.some(token => !isCalendarDateText(token))) {
          setSettingsDateErrors(previous => ({ ...(previous ?? {}), [key]: 'format' }))
          return
        }
        const list = Array.isArray(settingsDraft?.[key]) ? settingsDraft[key] : []
        const unique = []
        for (const token of tokens) {
          if (!list.includes(token) && !unique.includes(token)) unique.push(token)
        }
        if (unique.length === 0) {
          setSettingsDateErrors(previous => ({ ...(previous ?? {}), [key]: 'duplicate' }))
          return
        }
        if (list.length + unique.length > MAX_DATE_ITEMS) {
          setSettingsDateErrors(previous => ({ ...(previous ?? {}), [key]: 'too-many' }))
          return
        }
        changeSettingField(key, [...list, ...unique].sort())
        setSettingsDateInputs(previous => ({ ...(previous ?? {}), [key]: '' }))
        clearSettingDateError(key)
      }

      const removeSettingDate = (key, day) => {
        if (settingsSaving) return
        if (key !== 'holidays' && key !== 'makeupWorkdays') return
        const list = Array.isArray(settingsDraft?.[key]) ? settingsDraft[key] : []
        changeSettingField(key, list.filter(item => item !== day))
        clearSettingDateError(key)
      }

      const clearSettingDates = key => {
        if (settingsSaving) return
        if (key !== 'holidays' && key !== 'makeupWorkdays') return
        const list = Array.isArray(settingsDraft?.[key]) ? settingsDraft[key] : []
        if (list.length === 0) return
        changeSettingField(key, [])
        setSettingsDateInputs(previous => ({ ...(previous ?? {}), [key]: '' }))
        clearSettingDateError(key)
      }

      const insertPriceTemplate = () => {
        if (settingsSaving) return
        changeSettingField('prices', PRICE_TEMPLATE, { preserveClear: true })
      }

      const formatSettingPrices = () => {
        if (settingsSaving) return
        try {
          const parsed = JSON.parse(String(settingsDraft?.prices ?? ''))
          changeSettingField('prices', JSON.stringify(parsed, null, 2), { preserveClear: true })
        } catch {
          setSettingsErrors(previous => ({ ...(previous ?? {}), prices: 'json' }))
        }
      }

      const restoreSettingField = key => {
        if (configData === null) return
        const overrides = configData.overrides ?? {}
        const hasOverride = Object.hasOwn(overrides, key)
        const inherited = Object.hasOwn(configData.inherited ?? {}, key)
          ? configData.inherited[key]
          : Object.hasOwn(configData.defaults ?? {}, key)
            ? configData.defaults[key]
            : configData.effective?.[key]
        setSettingsDraft(previous => ({
          ...(previous ?? {}),
          [key]: formatSettingValue(key, inherited),
        }))
        if (hasOverride) {
          setSettingsClears(previous => ({ ...(previous ?? {}), [key]: true }))
        }
        setSettingsMessage(null)
        setSettingsErrors(previous => {
          if (previous?.[key] === undefined) return previous ?? {}
          const next = { ...previous }
          delete next[key]
          return next
        })
        clearSettingDateError(key)
      }

      const configOverridesForExport = () => {
        if (configData === null) return null
        const overrides = configData.overrides ?? {}
        const hasAny = Object.keys(overrides).some(key => (
          CONFIG_KEYS.includes(key) && overrides[key] !== null && overrides[key] !== undefined
        ))
        return hasAny ? overrides : null
      }

      const configPackageText = () => {
        const overrides = configOverridesForExport()
        if (overrides === null) return null
        return JSON.stringify(buildConfigPackage(overrides, settingsExportAt), null, 2)
      }

      const copyConfigPackage = async () => {
        if (settingsSaving || settingsFormDirty || settingsImportMessage?.kind === 'conflict' || configData === null) return
        const text = configPackageText()
        if (text === null) return
        try {
          await copyText(text)
          if (!settingsMountedRef.current) return
          setSettingsExportCopy('done')
        } catch {
          if (!settingsMountedRef.current) return
          setSettingsExportCopy('error')
        }
        window.setTimeout(() => {
          if (settingsMountedRef.current) setSettingsExportCopy('idle')
        }, 2000)
      }

      const downloadConfigPackage = () => {
        if (settingsSaving || settingsFormDirty || settingsImportMessage?.kind === 'conflict' || configData === null) return
        const text = configPackageText()
        if (text === null) return
        downloadText(
          configExportFileName(Date.parse(settingsExportAt)),
          text,
          'application/json;charset=utf-8',
        )
      }

      const changeImportText = value => {
        if (settingsSaving || settingsFormDirty || settingsImportMessage?.kind === 'conflict') return
        settingsFileSeqRef.current += 1
        setSettingsImportText(typeof value === 'string' ? value : '')
        setSettingsImportFile(null)
        setSettingsImportPreview(null)
        setSettingsImportError(null)
        setSettingsImportMessage(null)
      }

      const changeImportMode = mode => {
        if (settingsSaving || settingsFormDirty || settingsImportMessage?.kind === 'conflict') return
        const nextMode = mode === 'replace' ? 'replace' : 'merge'
        setSettingsImportMode(nextMode)
        setSettingsImportMessage(null)
        if (settingsImportPreview === null || configData === null) return
        setSettingsImportPreview(previous => {
          if (previous === null) return previous
          const diff = diffConfigImport(configData, previous.rawOverrides, nextMode)
          return {
            ...diff,
            rawOverrides: previous.rawOverrides,
            exportedAt: previous.exportedAt,
          }
        })
      }

      const previewConfigImport = () => {
        if (settingsSaving || settingsFormDirty || settingsImportMessage?.kind === 'conflict' || configData === null) return
        const parsed = parseConfigPackage(settingsImportText ?? '')
        setSettingsImportMessage(null)
        if (!parsed.ok) {
          setSettingsImportPreview(null)
          setSettingsImportError(parsed.error)
          return
        }
        setSettingsImportError(null)
        const diff = diffConfigImport(configData, parsed.overrides, settingsImportMode)
        setSettingsImportPreview({
          ...diff,
          rawOverrides: parsed.overrides,
          exportedAt: parsed.exportedAt,
        })
      }

      const clearConfigImport = () => {
        if (settingsSaving || settingsFormDirty || settingsImportMessage?.kind === 'conflict') return
        settingsFileSeqRef.current += 1
        setSettingsImportText('')
        setSettingsImportFile(null)
        setSettingsImportPreview(null)
        setSettingsImportError(null)
        setSettingsImportMessage(null)
      }

      const importConfigFile = async event => {
        if (settingsSaving || settingsFormDirty || settingsImportMessage?.kind === 'conflict' || configData === null) return
        const target = event?.target
        const file = target?.files?.[0]
        if (file === undefined || file === null) return
        try {
          if (target !== undefined && target !== null) target.value = ''
        } catch {
          // Some stubs expose a read-only value property.
        }
        if (typeof file.size === 'number' && file.size > MAX_CONFIG_PACKAGE_BYTES) {
          setSettingsImportText('')
          setSettingsImportFile(null)
          setSettingsImportPreview(null)
          setSettingsImportError('too-large')
          setSettingsImportMessage(null)
          return
        }
        const name = typeof file.name === 'string' ? file.name : ''
        const type = typeof file.type === 'string' ? file.type : ''
        const isText = type === ''
          || type === 'application/json'
          || type.startsWith('text/')
          || /\.json$/i.test(name)
        if (!isText) {
          setSettingsImportText('')
          setSettingsImportFile(null)
          setSettingsImportPreview(null)
          setSettingsImportError('file-type')
          setSettingsImportMessage(null)
          return
        }
        const seq = ++settingsFileSeqRef.current
        try {
          let text
          if (typeof file.text === 'function') {
            text = await file.text()
          } else if (typeof FileReader === 'function') {
            text = await new Promise((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : String(reader.result ?? ''))
              reader.onerror = () => reject(reader.error ?? new Error('read failed'))
              reader.readAsText(file)
            })
          } else {
            throw new Error('reader unavailable')
          }
          if (!settingsMountedRef.current || settingsFileSeqRef.current !== seq) return
          if (typeof text !== 'string') throw new Error('not text')
          if (text.trim() === '') {
            setSettingsImportText('')
            setSettingsImportFile(null)
            setSettingsImportPreview(null)
            setSettingsImportError('empty')
            setSettingsImportMessage(null)
            return
          }
          if (utf8ByteLength(text) > MAX_CONFIG_PACKAGE_BYTES) {
            setSettingsImportText('')
            setSettingsImportFile(null)
            setSettingsImportPreview(null)
            setSettingsImportError('too-large')
            setSettingsImportMessage(null)
            return
          }
          setSettingsImportText(text)
          setSettingsImportFile({
            name: name.length > 0 ? name : t('settings.import.file'),
            size: typeof file.size === 'number' && Number.isFinite(file.size)
              ? file.size
              : utf8ByteLength(text),
          })
          setSettingsImportPreview(null)
          setSettingsImportError(null)
          setSettingsImportMessage(null)
        } catch {
          if (!settingsMountedRef.current || settingsFileSeqRef.current !== seq) return
          setSettingsImportText('')
          setSettingsImportFile(null)
          setSettingsImportPreview(null)
          setSettingsImportError('file-read')
          setSettingsImportMessage(null)
        }
      }

      const applyConfigImport = () => {
        if (settingsSaving || settingsFormDirty || settingsImportMessage?.kind === 'conflict') return
        if (configData === null || settingsImportPreview === null) return
        if (settingsImportPreview.canApply !== true) return
        if (settingsImportPreview.mode === 'replace') {
          const cleared = settingsImportPreview.rows.filter(row => row.status === 'cleared')
          const labels = cleared.map(row => CONFIG_KEYS.includes(row.key)
            ? t(`settings.field.${row.key}`)
            : row.key)
          const fields = labels.length === 0 ? '—' : labels.join(', ')
          requestConfirm({
            title: t('settings.import.confirmReplaceTitle'),
            message: t('settings.import.confirmReplace', {
              count: String(cleared.length),
              fields,
            }),
            items: labels,
            confirmLabel: t('confirm.replaceImport'),
            onConfirm: () => { void performConfigImport() },
          })
          return
        }
        void performConfigImport()
      }

      const performConfigImport = async () => {
        if (settingsSaving || settingsFormDirty || settingsImportMessage?.kind === 'conflict') return
        if (configData === null || settingsImportPreview === null) return
        if (settingsImportPreview.canApply !== true) return
        const requestOverrides = configImportRequest(
          configData.overrides ?? {},
          settingsImportPreview.values ?? {},
          settingsImportPreview.mode,
        )
        if (Object.keys(requestOverrides).length === 0) return
        const previousHistoryDays = configData.effective?.historyDays
        const snapshotRevisionBeforeSave = value?.configRevision ?? 0
        const { seq, signal } = startSettingsRequest()
        setSettingsSaving(true)
        setSettingsMessage(null)
        setSettingsImportMessage(null)
        settingsAutoReloadRef.current = snapshotRevisionBeforeSave
        try {
          const result = await saveConfig(configData.revision, requestOverrides, signal)
          if (!settingsMountedRef.current || settingsSeqRef.current !== seq) return
          if (result.ok === true) {
            const nextHistoryDays = result.value.effective?.historyDays
            setConfigData(result.value)
            setSettingsDraft(draftFromConfig(result.value))
            setSettingsErrors({})
            setSettingsClears({})
            setSettingsDateInputs({})
            setSettingsDateErrors({})
            setSettingsLoad({ status: 'ready' })
            setSettingsDateErrors({})
            setSettingsExportAt(new Date().toISOString())
            setSettingsExportCopy('idle')
            setSettingsImportText('')
            setSettingsImportFile(null)
            setSettingsImportMode('merge')
            setSettingsImportPreview(null)
            setSettingsImportError(null)
            setSettingsMessage(null)
            setSettingsImportMessage({
              kind: 'done',
              historyRebuild: Number(nextHistoryDays) > Number(previousHistoryDays),
            })
            setAttempt(current => current + 1)
            return
          }
          if (result.aborted === true) return
          if (result.error === 'invalid-config') {
            const mapped = new Map()
            for (const field of result.fields ?? []) {
              if (!CONFIG_KEYS.includes(field.key)) continue
              if (!mapped.has(field.key)) mapped.set(field.key, normalizeFieldErrorCode(field.code))
            }
            setSettingsImportPreview(previous => {
              if (previous === null) return previous
              const rows = previous.rows.map(row => mapped.has(row.key)
                ? {
                  ...row,
                  status: 'invalid',
                  importedValue: null,
                  cleared: false,
                  error: mapped.get(row.key),
                }
                : row)
              const existing = new Set(rows.map(row => row.key))
              const effective = isPlainObjectValue(configData.effective) ? configData.effective : {}
              const defaults = isPlainObjectValue(configData.defaults) ? configData.defaults : {}
              const overrides = isPlainObjectValue(configData.overrides) ? configData.overrides : {}
              const sources = isPlainObjectValue(configData.sources) ? configData.sources : {}
              for (const [key, code] of mapped.entries()) {
                if (existing.has(key)) continue
                rows.push({
                  key,
                  status: 'invalid',
                  currentValue: Object.hasOwn(effective, key) ? effective[key] : defaults[key],
                  currentSource: typeof sources[key] === 'string'
                    ? sources[key]
                    : (Object.hasOwn(overrides, key) ? 'settings' : 'default'),
                  importedValue: null,
                  cleared: false,
                  error: code,
                })
              }
              const counts = { new: 0, changed: 0, unchanged: 0, cleared: 0, invalid: 0 }
              for (const row of rows) counts[row.status] += 1
              const errors = rows
                .filter(row => row.status === 'invalid')
                .map(row => ({ key: row.key, code: row.error ?? 'generic' }))
              const changed = counts.new > 0 || counts.changed > 0 || counts.cleared > 0
              return { ...previous, rows, counts, errors, changed, canApply: false }
            })
            setSettingsImportMessage({ kind: 'error', code: 'invalid-config' })
            return
          }
          if (result.error === 'revision-conflict' || result.error === 'external-change') {
            setSettingsImportPreview(previous => previous === null ? previous : { ...previous, canApply: false })
            setSettingsImportMessage({ kind: 'conflict', code: result.error, revision: result.revision })
            return
          }
          if (result.error === 'write-failed') {
            setSettingsImportMessage({ kind: 'error', code: 'write-failed' })
            return
          }
          if (result.error === 'invalid-request') {
            setSettingsImportMessage({ kind: 'error', code: 'invalid-request' })
            return
          }
          if (result.error === 'network') {
            setSettingsImportMessage({ kind: 'error', code: 'network' })
            return
          }
          setSettingsImportMessage({ kind: 'error', code: 'generic' })
        } catch {
          if (settingsMountedRef.current && settingsSeqRef.current === seq) {
            setSettingsImportMessage({ kind: 'error', code: 'generic' })
          }
        } finally {
          if (settingsMountedRef.current && settingsSeqRef.current === seq) {
            setSettingsSaving(false)
          }
        }
      }

      const sendSettingsPatch = async (patch, previousHistoryDays, options = {}) => {
        const snapshotRevisionBeforeSave = value?.configRevision ?? 0
        const { seq, signal } = startSettingsRequest()
        setSettingsSaving(true)
        setSettingsMessage(null)
        settingsAutoReloadRef.current = snapshotRevisionBeforeSave
        try {
          const result = await saveConfig(configData.revision, patch, signal)
          if (!settingsMountedRef.current || settingsSeqRef.current !== seq) return
          if (result.ok === true) {
            const nextHistoryDays = result.value.effective?.historyDays
            setConfigData(result.value)
            setSettingsDraft(draftFromConfig(result.value))
            setSettingsErrors({})
            setSettingsClears({})
            setSettingsDateInputs({})
            setSettingsDateErrors({})
            setSettingsLoad({ status: 'ready' })
            setSettingsExportAt(new Date().toISOString())
            setSettingsExportCopy('idle')
            setSettingsImportPreview(null)
            setSettingsImportError(null)
            setSettingsImportMessage(null)
            setSettingsMessage({
              kind: options.reset === true ? 'reset' : 'saved',
              historyRebuild: Number(nextHistoryDays) > Number(previousHistoryDays),
            })
            setAttempt(current => current + 1)
            return
          }
          if (result.aborted === true) return
          if (result.error === 'invalid-config') {
            const mapped = {}
            let firstKey = null
            for (const field of result.fields ?? []) {
              if (!CONFIG_KEYS.includes(field.key)) continue
              mapped[field.key] = normalizeFieldErrorCode(field.code)
              if (firstKey === null) firstKey = field.key
            }
            setSettingsErrors(previous => ({ ...(previous ?? {}), ...mapped }))
            setSettingsMessage({ kind: 'error', code: 'invalid-config' })
            focusSettingField(firstKey)
          } else if (result.error === 'revision-conflict' || result.error === 'external-change') {
            setSettingsMessage({ kind: 'conflict', code: result.error, revision: result.revision })
          } else if (result.error === 'write-failed') {
            setSettingsMessage({ kind: 'error', code: 'write-failed' })
          } else if (result.error === 'invalid-request') {
            setSettingsMessage({ kind: 'error', code: 'invalid-request' })
          } else {
            setSettingsMessage({ kind: 'error', code: 'generic' })
          }
        } catch {
          if (settingsMountedRef.current && settingsSeqRef.current === seq) {
            setSettingsMessage({ kind: 'error', code: 'generic' })
          }
        } finally {
          if (settingsMountedRef.current && settingsSeqRef.current === seq) {
            setSettingsSaving(false)
          }
        }
      }

      const submitSettings = async () => {
        if (settingsSaving || configData === null) return
        if (settingsPendingDateKeys.length > 0) return
        const dirtyKeys = dirtyConfigKeys(configData, settingsDraft, settingsClears)
        if (dirtyKeys.length === 0) return
        const overrides = configData.overrides ?? {}
        const fieldErrors = {}
        const patch = {}
        for (const key of dirtyKeys) {
          if (settingsClears?.[key] === true && Object.hasOwn(overrides, key)) {
            patch[key] = null
            continue
          }
          const checked = validateSettingDraft(key, settingsDraft?.[key])
          if (!checked.ok) {
            fieldErrors[key] = checked.code === 'json' ? 'json' : normalizeFieldErrorCode(checked.code)
          } else {
            patch[key] = checked.value
          }
        }
        const errorKeys = Object.keys(fieldErrors)
        if (errorKeys.length > 0) {
          setSettingsErrors(previous => ({ ...(previous ?? {}), ...fieldErrors }))
          setSettingsMessage({ kind: 'error', code: 'invalid-config' })
          focusSettingField(errorKeys[0])
          return
        }
        if (Object.keys(patch).length === 0) return
        const previousHistoryDays = configData.effective?.historyDays
        await sendSettingsPatch(patch, previousHistoryDays)
      }

      const performResetAllSettings = async keys => {
        const patch = {}
        for (const key of keys) patch[key] = null
        const previousHistoryDays = configData?.effective?.historyDays
        await sendSettingsPatch(patch, previousHistoryDays, { reset: true })
      }

      const resetAllSettings = () => {
        if (settingsSaving || configData === null) return
        const keys = Object.keys(configData.overrides ?? {}).filter(key => CONFIG_KEYS.includes(key))
        if (keys.length === 0) return
        requestConfirm({
          title: t('settings.resetAllTitle'),
          message: t('settings.resetAllConfirm', { count: String(keys.length) }),
          items: keys.map(key => CONFIG_KEYS.includes(key) ? t(`settings.field.${key}`) : key),
          confirmLabel: t('confirm.resetAll'),
          onConfirm: () => { void performResetAllSettings(keys) },
        })
      }

      React.useEffect(() => {
        if (!settingsOpen || configData === null) return
        const snapshotRevision = value?.configRevision ?? 0
        if (snapshotRevision <= configData.revision) {
          settingsAutoReloadRef.current = null
          return
        }
        if (settingsSaving || settingsLoad?.status === 'loading') return
        if (settingsHasUnsaved) return
        if (settingsAutoReloadRef.current === snapshotRevision) return
        settingsAutoReloadRef.current = snapshotRevision
        void loadConfig()
      }, [settingsOpen, value?.configRevision, configData, settingsHasUnsaved, settingsSaving, settingsLoad?.status])

      const openRange = () => {
        if (rangeOpen) {
          setRangeOpen(false)
          return
        }
        const current = value?.ranges?.custom
        setRangeFrom(current?.from ?? todayString)
        setRangeTo(current?.to ?? todayString)
        setRangeError(null)
        setRangeOpen(true)
      }

      const selectQuickRange = kind => {
        const range = quickRange(kind)
        setRangeFrom(range.from)
        setRangeTo(range.to)
        setRangeError(null)
      }

      const applyRangeNow = () => {
        setRangeError(null)
        setRangeOpen(false)
        setDetailSession(null)
        if (detailProject !== null) setDetailProject(null)
        setRangeNotice(null)
        pendingCustomKeyRef.current = `${rangeFrom}\u0000${rangeTo}`
        setCustomRange({ from: rangeFrom, to: rangeTo })
        setPeriod('custom')
        setAttempt(current => current + 1)
      }

      const applyRange = () => {
        const error = rangeApplyError(value, rangeFrom, rangeTo, todayString)
        if (error !== null) {
          setRangeError(error)
          return
        }
        if (settingsOpen) {
          closeSettingsIfAllowed(false, applyRangeNow)
          return
        }
        applyRangeNow()
      }

      const sessionHint = currentSession?.today !== undefined && currentSession.today.calls > 0
        ? `${t('session.current')} ≈${money(currentSession.today.totalCNY)}`
        : ''
      const setSecondaryButtonHover = (event, active, selected) => {
        const node = event?.currentTarget
        if (node?.style === undefined || node.style === null) return
        const highlighted = active || selected
        node.style.background = highlighted ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent'
        node.style.borderColor = highlighted ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2)'
        node.style.color = highlighted ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)'
      }
      const secondaryButtonProps = (selected = false, disabled = false) => ({
        style: {
          ...style.secondaryButton,
          ...(selected ? style.secondaryButtonActive : null),
          ...(disabled ? style.secondaryButtonBusy : null),
        },
        onMouseEnter: event => { setSecondaryButtonHover(event, true, selected) },
        onMouseLeave: event => { setSecondaryButtonHover(event, false, selected) },
        onFocus: event => { setSecondaryButtonHover(event, true, selected) },
        onBlur: event => { setSecondaryButtonHover(event, false, selected) },
      })
      const openSessionDetail = id => {
        const action = () => {
          if (detailProject !== null) setDetailProject(null)
          setDetailSession(id)
        }
        if (settingsOpen) {
          closeSettingsIfAllowed(false, action)
          return
        }
        action()
      }
      const openProjectDetail = project => {
        if (project?.unassigned === true) return
        const action = () => {
          if (detailSession !== null) setDetailSession(null)
          setDetailProject(project.key)
        }
        if (settingsOpen) {
          closeSettingsIfAllowed(false, action)
          return
        }
        action()
      }
      const setFocusRing = (event, visible) => {
        const target = event?.target
        if (target?.style === undefined || target.style === null) return
        target.style.outline = visible ? '2px solid var(--dsw-alias-brand-primary)' : ''
        target.style.outlineOffset = visible ? '2px' : ''
      }
      const refreshIcon = h('svg', {
        viewBox: '0 0 24 24',
        width: 12,
        height: 12,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: false,
        style: { flex: '0 0 auto' },
      },
      h('path', { d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }),
      h('path', { d: 'M21 3v5h-5' }),
      h('path', { d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }),
      h('path', { d: 'M8 16H3v5' }),
      )
      const confirmModal = pendingConfirm === null ? null : (() => {
        const items = Array.isArray(pendingConfirm.items) ? pendingConfirm.items : []
        const messageId = pendingConfirm.message ? 'today-spend-confirm-message' : undefined
        const listId = items.length > 0 ? 'today-spend-confirm-list' : undefined
        const describedBy = [messageId, listId].filter(Boolean).join(' ') || undefined
        return h('div', {
          style: style.modalBackdrop,
          onMouseDown: event => {
            if (event.target === event.currentTarget) closeConfirm(false)
          },
        },
          h('div', {
            ref: modalRef,
            role: 'alertdialog',
            'aria-modal': 'true',
            'aria-labelledby': 'today-spend-confirm-title',
            'aria-describedby': describedBy,
            tabIndex: -1,
            style: style.modal,
            onKeyDown: event => {
              if (event.key === 'Escape') {
                event.preventDefault?.()
                event.stopPropagation?.()
                closeConfirm(false)
                return
              }
              if (event.key === 'Tab' && typeof modalRef.current?.querySelectorAll === 'function') {
                const focusables = Array.from(modalRef.current.querySelectorAll(
                  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
                )).filter(node => node !== modalRef.current)
                if (focusables.length === 0) return
                const first = focusables[0]
                const last = focusables[focusables.length - 1]
                const active = document.activeElement
                if (event.shiftKey === true && (active === first || active === modalRef.current)) {
                  event.preventDefault?.()
                  last.focus?.()
                } else if (event.shiftKey !== true && active === last) {
                  event.preventDefault?.()
                  first.focus?.()
                }
              }
            },
          },
            h('h2', { id: 'today-spend-confirm-title', style: style.modalTitle }, pendingConfirm.title),
            messageId === undefined
              ? null
              : h('p', { id: messageId, style: style.modalMessage }, pendingConfirm.message),
            listId === undefined
              ? null
              : h('ul', { id: listId, style: style.modalList },
                items.map((item, index) => h('li', { key: `${index}-${String(item)}` }, item))),
            h('div', { style: style.modalActions },
              h('button', {
                type: 'button',
                autoFocus: true,
                ...secondaryButtonProps(false, false),
                onClick: () => { closeConfirm(false) },
              }, pendingConfirm.cancelLabel ?? t('confirm.cancel')),
              h('button', {
                type: 'button',
                style: style.modalDangerButton,
                onClick: () => { closeConfirm(true) },
              }, pendingConfirm.confirmLabel),
            ),
          ),
        )
      })()
      const rangeNoticeText = outOfRetention
        ? t('range.outside', { from: value?.retention?.from ?? todayString })
        : rangeNotice !== null
          ? t(rangeNotice)
          : null
      const trigger = h('button', {
        ref: triggerRef,
        type: 'button',
        style: {
          ...style.trigger,
          background: active ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
          color: active ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-label-tertiary)',
        },
        'aria-expanded': open,
        'aria-haspopup': 'dialog',
        title: sessionHint === '' ? t('hint') : `${t('hint')} · ${sessionHint}`,
        onMouseEnter: () => { setHovered(true) },
        onMouseLeave: () => { setHovered(false) },
        onClick: () => {
          if (!open) {
            setOpen(true)
            return
          }
          if (settingsOpen) {
            closeSettingsIfAllowed(true)
            return
          }
          setOpen(false)
        },
      },
        h('span', { style: style.label }, t('label')),
        h('span', {
          style: today === undefined
            ? style.amountMuted
            : { ...style.amount, color: amountColor },
        }, summary),
        pillStatus !== null
          ? h('span', { style: { ...style.status, color: pillStatusColor } }, pillStatus)
          : null,
        stale
          ? h('span', { style: { ...style.status, color: 'var(--dsw-alias-state-warn-primary)' }, title: t('stale') }, '!')
          : null,
        h('svg', {
          viewBox: '0 0 12 12',
          width: 10,
          height: 10,
          'aria-hidden': true,
          style: { ...style.chevron, transform: open ? 'rotate(180deg)' : 'none' },
        }, h('path', {
          d: 'M3 4.5 6 7.5 9 4.5',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        })),
      )

      const card = open
        ? h('div', {
          ref: cardRef,
          style: settingsOpen ? { ...style.card, ...style.cardWide } : style.card,
          role: 'dialog',
          tabIndex: -1,
          'aria-label': heading,
          'aria-busy': refreshing,
        },
          h('div', { style: style.headRow },
            h('span', { style: style.title }, heading),
            h('div', { style: style.headActions },
              value !== undefined
                ? h('span', {
                  style: { ...style.badge, color: periodColor },
                  title: periodBadgeTitle,
                },
                h('span', { 'aria-hidden': true, style: style.statusDot }),
                periodBadgeText)
                : null,
              value !== undefined && !settingsOpen
                ? h('button', {
                  type: 'button',
                  style: {
                    ...style.secondaryButton,
                    ...style.headerIconButton,
                    ...(refreshing ? style.secondaryButtonBusy : null),
                  },
                  'aria-label': refreshing ? t('refreshing') : t('refresh'),
                  title: refreshing ? t('refreshing') : t('refresh'),
                  disabled: refreshing,
                  'aria-busy': refreshing,
                  onMouseEnter: event => { setSecondaryButtonHover(event, true, false) },
                  onMouseLeave: event => { setSecondaryButtonHover(event, false, false) },
                  onFocus: event => { setSecondaryButtonHover(event, true, false) },
                  onBlur: event => { setSecondaryButtonHover(event, false, false) },
                  onClick: requestRefresh,
                }, refreshIcon)
                : null,
              value !== undefined && !settingsOpen && detailSession === null && detailProject === null
                ? h('button', {
                  type: 'button',
                  style: {
                    ...style.secondaryButton,
                    ...(rangeOpen ? style.secondaryButtonActive : null),
                  },
                  'aria-expanded': rangeOpen,
                  onMouseEnter: event => { setSecondaryButtonHover(event, true, rangeOpen) },
                  onMouseLeave: event => { setSecondaryButtonHover(event, false, rangeOpen) },
                  onFocus: event => { setSecondaryButtonHover(event, true, rangeOpen) },
                  onBlur: event => { setSecondaryButtonHover(event, false, rangeOpen) },
                  onClick: openRange,
                }, t('range.title'))
                : null,
              h('button', {
                type: 'button',
                style: {
                  ...style.secondaryButton,
                  ...(settingsOpen ? style.secondaryButtonActive : null),
                  ...(settingsOpen && settingsSaving ? style.secondaryButtonBusy : null),
                },
                'aria-label': t('settings.open'),
                'aria-expanded': settingsOpen,
                title: t('settings.open'),
                disabled: settingsOpen && settingsSaving,
                onMouseEnter: event => { setSecondaryButtonHover(event, true, settingsOpen) },
                onMouseLeave: event => { setSecondaryButtonHover(event, false, settingsOpen) },
                onFocus: event => { setSecondaryButtonHover(event, true, settingsOpen) },
                onBlur: event => { setSecondaryButtonHover(event, false, settingsOpen) },
                onClick: () => { openSettings() },
              },
              h('svg', {
                viewBox: '0 0 24 24',
                width: 14,
                height: 14,
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.8,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
                'aria-hidden': true,
                focusable: false,
                style: { flex: '0 0 auto' },
              },
              h('path', {
                d: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
              }),
              h('circle', { cx: 12, cy: 12, r: 3 }),
              ),
              h('span', null, t('settings.open')),
              ),
            ),
          ),
          readOnly
            ? h('div', { role: 'status', style: style.readOnlyBanner }, t('readOnly.warning'))
            : null,
          !settingsOpen && detailSession === null && detailProject === null && rangeOpen
            ? h('div', { style: style.rangeForm },
              h('div', { style: style.rangeRow },
                h('label', { style: style.rangeField },
                  h('span', { style: style.muted }, t('range.from')),
                  h('input', {
                    type: 'date',
                    value: rangeFrom,
                    min: retentionFrom,
                    max: todayString,
                    style: style.dateInput,
                    onChange: event => { setRangeFrom(event.target.value) },
                  }),
                ),
                h('label', { style: style.rangeField },
                  h('span', { style: style.muted }, t('range.to')),
                  h('input', {
                    type: 'date',
                    value: rangeTo,
                    min: retentionFrom,
                    max: todayString,
                    style: style.dateInput,
                    onChange: event => { setRangeTo(event.target.value) },
                  }),
                ),
                h('button', { type: 'button', style: style.linkButton, onClick: applyRange }, t('range.apply')),
              ),
              h('div', { style: style.rangeQuick },
                ['yesterday', 'lastWeek', 'lastMonth'].map(kind => h('button', {
                  key: kind,
                  type: 'button',
                  style: style.linkButton,
                  onClick: () => { selectQuickRange(kind) },
                }, t(`range.${kind}`))),
              ),
              rangeError !== null
                ? h('div', { style: { ...style.muted, ...style.error, marginTop: '2px' } },
                  t(rangeError, { from: retentionFrom }))
                : null,
            )
            : null,
          settingsOpen
            ? h(React.Fragment, null,
              h(SettingsPanel, {
                t,
                load: settingsLoad,
                config: configData,
                draft: settingsDraft,
                errors: settingsErrors,
                clears: settingsClears,
                dateInputs: settingsDateInputs,
                dateErrors: settingsDateErrors,
                saving: settingsSaving,
                message: settingsMessage,
                hasUnsaved: settingsHasUnsaved,
                formDirty: settingsFormDirty,
                exportCopy: settingsExportCopy,
                importText: settingsImportText,
                importFile: settingsImportFile,
                importMode: settingsImportMode,
                importPreview: settingsImportPreview,
                importError: settingsImportError,
                importMessage: settingsImportMessage,
                staleRevision: settingsStaleRevision,
                projectBudgetRows: projectBudgetSettingsRows,
                focusProjectKey: projectBudgetFocusRef.current?.key ?? null,
                day: value?.day,
                onBack: () => { closeSettingsIfAllowed(false) },
                onRetry: () => { void loadConfig() },
                onReload: () => { void loadConfig() },
                onChange: changeSettingField,
                onRestore: restoreSettingField,
                onDateInput: changeSettingDateInput,
                onAddDate: addSettingDate,
                onRemoveDate: removeSettingDate,
                onClearDates: clearSettingDates,
                onFormatPrices: formatSettingPrices,
                onPriceTemplate: insertPriceTemplate,
                onResetAll: () => { void resetAllSettings() },
                onSave: () => { void submitSettings() },
                onExportCopy: () => { void copyConfigPackage() },
                onExportDownload: downloadConfigPackage,
                onImportText: changeImportText,
                onImportFile: event => { void importConfigFile(event) },
                onImportPreview: previewConfigImport,
                onImportMode: changeImportMode,
                onImportClear: clearConfigImport,
                onImportApply: () => { void applyConfigImport() },
                registerField: (key, node) => {
                  settingsFocusRef.current[key] = node
                },
              }),
            )
            : detailSession !== null
            ? h(SessionDetail, {
              detail,
              loading: detail === undefined && !failed,
              failed,
              t,
              copied: copiedSession === detailSession,
              onBack: () => { setDetailSession(null) },
              onCopy: id => { void copySession(id) },
            })
            : detailProject !== null
              ? h(ProjectDetail, {
                detail: projectDetail,
                displayName: projectDetail === undefined
                  ? undefined
                  : projectDisplayName(
                    { ...(projectDetail.project ?? {}), unassigned: false },
                    duplicateProjects,
                    t,
                  ),
                loading: projectDetail === undefined && !failed,
                failed,
                t,
                copied: copiedSession,
                onBack: () => { setDetailProject(null) },
                onCopy: id => { void copySession(id) },
                onOpen: id => { openSession(id) },
                canOpenSession,
                sessionError,
                budget: projectBudgetByKey.get(detailProject),
                warnRatio,
                onSetBudget: () => {
                  openSettings({
                    key: detailProject,
                    name: projectDetail?.project?.name ?? null,
                  })
                },
              })
              : h(React.Fragment, null,
          h('div', { style: style.tabs, role: 'group', 'aria-label': heading },
            tabs.map(id => h('button', {
              key: id,
              type: 'button',
              'aria-pressed': period === id,
              style: period === id ? { ...style.tab, ...style.tabActive } : style.tab,
              onClick: () => {
                if (settingsOpen && !closeSettingsIfAllowed(false)) return
                setRangeNotice(null)
                if (detailProject !== null) setDetailProject(null)
                setPeriod(id)
              },
            }, t(`tab.${id}`))),
          ),
          h('div', { style: style.amountBig },
            selectedAvailable
              ? `≈${money(selected.totalCNY)}`
              : value === undefined ? summary : '—'),
          outOfRetention
            ? h('div', { style: { ...style.muted, marginTop: '2px' } }, t('range.empty'))
            : null,
          rangeNoticeText !== null
            ? h('div', { role: 'status', style: { ...style.muted, ...style.warn, marginTop: '2px' } }, rangeNoticeText)
            : null,
          selectedAvailable
            ? h('div', { style: style.muted },
              h('span', { style: style.summaryDate },
                selected.from === selected.to ? selected.from : `${selected.from} – ${selected.to}`),
              ` · ${t('sessions', { count: String(selected.sessions) })}`
              + ` · ${t('calls', { count: String(selected.calls) })}`)
            : null,
          selectedAvailable && selected.clamped === true
            ? h('div', { style: { ...style.muted, ...style.warn, marginTop: '2px' } },
              t('range.clamped', { from: selected.from, to: selected.to }))
            : null,
          customComparison !== null
            ? h('div', { style: { ...style.muted, marginTop: '2px' } }, comparisonText(customComparison, t))
            : null,
          selectedAvailable && period === 'session'
            ? h('button', {
              type: 'button',
              style: style.linkButton,
              onClick: () => { void copySession(selected.id) },
            }, copiedSession === selected.id ? t('session.copied') : t('session.copy'))
            : null,
          selectedAvailable && (showSessionSummary || showCache || showPeak)
            ? h('div', { style: style.stats },
              showSessionSummary
                ? h('span', { title: sessionSummaryTitle, 'aria-label': sessionSummaryTitle },
                  sessionShare > 0
                    ? t('session.compact', {
                      amount: money(sessionForPeriod.totalCNY),
                      share: percent(sessionShare),
                    })
                    : `${t('session.current')} ${money(sessionForPeriod.totalCNY)}`)
                : null,
              showCache
                ? h('span', {
                  title: t('stats.cache', {
                    rate: percent(selected.cacheHitRate),
                    amount: money(selected.cacheSavedCNY),
                  }),
                }, t('stats.cacheBrief', {
                  rate: percent(selected.cacheHitRate),
                  amount: money(selected.cacheSavedCNY),
                }))
                : null,
              showPeak
                ? h('span', null, t('stats.peak', {
                  peak: money(selected.peak?.costCNY ?? 0),
                  offpeak: money(selected.offpeak?.costCNY ?? 0),
                }))
                : null,
            )
            : null,
          notice.brief !== ''
            ? h('div', { style: { ...style.muted, color: periodColor, marginTop: '2px' } },
              notice.brief)
            : null,
          failed
            ? h('div', { style: { ...style.muted, ...style.error, marginTop: '6px' } },
              `${stale ? t('stale') : t('readError')}${result.error !== undefined ? ` (${errorDescription(result.error, t)})` : ''}`)
            : null,
          sessionError !== null
            ? h('div', { style: { ...style.muted, ...style.error, marginTop: '4px' } }, t('session.openFailed'))
            : null,
          hasDailyBudget || hasMonthlyBudget
            ? h('div', null,
              h('div', { style: style.sectionTitle }, t('section.budgets')),
              hasDailyBudget
                ? h(BudgetBar, {
                  label: t('budget.daily'),
                  budget: dailyBudget,
                  scope: 'daily',
                  day: value?.day,
                  warnRatio,
                  t,
                })
                : null,
              hasMonthlyBudget
                ? h(BudgetBar, {
                  label: t('budget.monthly'),
                  budget: monthlyBudget,
                  scope: 'monthly',
                  monthly: true,
                  day: value?.day,
                  warnRatio,
                  t,
                })
                : null,
            )
            : null,
          forecast?.day !== undefined && forecast?.month !== undefined && selectedAvailable
            ? h('div', { style: { ...style.stats, marginTop: '6px' } },
              h('span', null, t('forecast.day', { amount: money(forecast.day.projectedCNY) })
                + (forecast.day.overBudget ? ` · ${t('forecast.over')}` : '')),
              h('span', null, t('forecast.month', { amount: money(forecast.month.projectedCNY) })
                + (forecast.month.overBudget ? ` · ${t('forecast.over')}` : '')),
            )
            : null,
          selectedAvailable && period !== 'today'
            ? h(DailyChart, { daily: chartDaily, from: selected.from, to: selected.to, t })
            : null,
          period === 'month'
            ? h(BudgetTrend, { trend, t })
            : null,
          selectedAvailable && purposes.length > 0
            ? h('details', { style: style.collapsibleSection },
              h('summary', { style: style.collapsibleSummary },
                h('span', null, t('section.purposes')),
                h('span', { style: style.collapsibleCount }, String(purposes.length)),
              ),
              h('div', { style: style.collapsibleBody },
                purposes.map(purpose => h('div', { key: purpose.purpose, style: style.row },
                  h('span', { style: style.rowLabel }, purposeLabel(purpose.purpose, t)),
                  h('span', { style: style.rowValue }, purpose.costCNY > 0 ? money(purpose.costCNY) : '—'),
                )),
              ),
            )
            : null,
          selectedAvailable
            ? h('details', { style: style.collapsibleSection },
              h('summary', { style: style.collapsibleSummary },
                h('span', null, t('section.models')),
                h('span', { style: style.collapsibleCount }, String(models.length)),
              ),
              h('div', { style: style.collapsibleBody },
                models.length === 0
                  ? h('div', { style: style.muted }, t(period === 'session' ? 'session.empty' : 'noUsage'))
                  : models.map(model => h('div', { key: `${model.provider}/${model.model}` },
                    h('div', { style: style.row },
                      h('span', { style: style.modelName }, modelLabel(model.model)),
                      h('span', { style: style.rowValue }, model.priced ? money(model.costCNY) : '—'),
                    ),
                    h('div', { style: { ...style.muted, fontSize: '11px', marginBottom: '4px' } },
                      `${t('input')} ${tokens(model.inputTokens)} · ${t('cacheHit')} ${tokens(model.cacheHitTokens)}`
                      + ` · ${t('output')} ${tokens(model.outputTokens)}`
                      + (model.cacheHitRate > 0 ? ` · ${t('cache.rate', { rate: percent(model.cacheHitRate) })}` : '')),
                  )),
              ),
            )
            : null,
          selectedAvailable && topSessions.length > 0
            ? h('details', { style: style.collapsibleSection },
              h('summary', { style: style.collapsibleSummary },
                h('span', null, t('section.sessions')),
                h('span', { style: style.collapsibleCount }, String(topSessions.length)),
              ),
              h('div', { style: style.collapsibleBody },
                topSessions.map(session => {
                  const id = typeof session.id === 'string' ? session.id : String(session.id)
                  const sessionModels = Array.isArray(session.models) ? session.models : []
                  const current = currentSession?.id === id
                  const label = typeof session.title === 'string' && session.title.length > 0
                    ? session.title
                    : id.slice(0, 10)
                  const project = typeof session.project === 'string' && session.project.length > 0
                    ? `${session.project} · `
                    : ''
                  return h('div', { key: id, style: style.sessionRow },
                    h('button', {
                      type: 'button',
                      title: `${id} · ${t('detail.open')}`,
                      style: style.sessionMainButton,
                      onClick: () => { openSessionDetail(id) },
                    },
                      h('div', { style: style.row },
                        h('span', { style: current ? { ...style.modelName, color: 'var(--dsw-alias-brand-primary)' } : style.modelName },
                          label + (current ? ` · ${t('session.current')}` : '')),
                        h('span', { style: style.rowValue }, session.costCNY > 0 ? money(session.costCNY) : '—')),
                      h('div', { style: { ...style.muted, fontSize: '11px', marginBottom: '4px' } },
                        project
                        + t('session.meta', { calls: String(session.calls), tokens: tokens(session.tokens) })
                        + (sessionModels.length > 0 ? ` · ${sessionModels.map(modelLabel).join(' / ')}` : '')
                        + (session.share > 0 ? ` · ${t('session.share', { percent: percent(session.share) })}` : '')
                        + ` · ${relativeTime(session.lastTime, t)}`),
                    ),
                    canOpenSession
                      ? h('button', {
                        type: 'button',
                        style: style.copyButton,
                        title: t('session.open'),
                        'aria-label': t('session.open'),
                        onClick: event => {
                          event.stopPropagation()
                          openSession(id)
                        },
                      }, '↗')
                      : null,
                    h('button', {
                      type: 'button',
                      style: style.copyButton,
                      title: t('session.copy'),
                      'aria-label': t('session.copy'),
                      onClick: event => {
                        event.stopPropagation()
                        void copySession(id)
                      },
                    }, copiedSession === id ? '✓' : t('detail.copy')),
                  )
                }),
              ),
            )
            : null,
          selectedAvailable && Array.isArray(selected.projects)
            ? h('details', { style: style.collapsibleSection },
              h('summary', { style: style.collapsibleSummary },
                h('span', null, t('section.projects')),
                h('span', { style: style.collapsibleCount }, String(projects.length)),
              ),
              h('div', { style: style.collapsibleBody },
                projects.length === 0
                  ? h('div', { style: style.muted }, t('project.empty'))
                  : projects.map(project => {
                    const unassigned = project.unassigned === true
                    const key = unassigned ? 'unassigned' : String(project.key)
                    const label = projectDisplayName(project, duplicateProjects, t)
                    const projectBudget = unassigned ? undefined : projectBudgetByKey.get(key)
                    const projectMonthly = projectBudget === undefined
                      ? undefined
                      : budgetState(projectBudget.monthly, { monthly: true, day: value?.day })
                    const projectBudgetColor = projectMonthly === undefined
                      ? undefined
                      : projectMonthly.over > 0 || projectMonthly.ratio >= 1
                        ? 'var(--dsw-alias-state-error-primary)'
                        : projectMonthly.ratio >= warnRatio
                          ? 'var(--dsw-alias-state-warn-primary)'
                          : 'var(--dsw-alias-label-secondary)'
                    const content = h(React.Fragment, null,
                      h('div', { style: style.row },
                        h('span', { style: style.modelName }, label),
                        h('span', { style: style.rowValue }, project.totalCNY > 0 ? money(project.totalCNY) : '—')),
                      h('div', { style: { ...style.muted, fontSize: '11px', marginBottom: '4px' } },
                        t('project.meta', {
                          sessions: String(project.sessions ?? 0),
                          calls: String(project.calls ?? 0),
                        })
                        + (project.share > 0 ? ` · ${t('session.share', { percent: percent(project.share) })}` : '')
                        + (unassigned ? ` · ${t('project.unassignedHint')}` : '')),
                      projectMonthly === undefined
                        ? null
                        : h('div', { style: { ...style.muted, fontSize: '11px', marginBottom: '4px', color: projectBudgetColor } },
                          t('project.budget', {
                            spent: money(projectMonthly.spent),
                            limit: money(projectMonthly.limit),
                            percent: percent(projectMonthly.ratio),
                          })),
                    )
                    return h('div', { key, style: style.sessionRow },
                      unassigned
                        ? h('div', { style: { ...style.sessionMainButton, cursor: 'default' } }, content)
                        : h('button', {
                          type: 'button',
                          title: t('project.open'),
                          style: style.sessionMainButton,
                          onClick: () => { openProjectDetail(project) },
                        }, content),
                    )
                  }),
              ),
            )
            : null,
          selectedAvailable && selected.unpricedTokens > 0
            ? h('div', { style: { ...style.muted, marginTop: '4px' } },
              t('unpriced', { tokens: tokens(selected.unpricedTokens) }))
            : null,
          value !== undefined && value.failedSessions > 0
            ? h('div', { style: { ...style.muted, marginTop: '4px' } },
              t('failedLogs', { count: String(value.failedSessions) }))
            : null,
          value !== undefined
            ? h('div', { style: style.divider })
            : null,
          lastCall !== null
            ? h('div', { style: { ...style.muted, lineHeight: '16px' } },
              t(lastCall.model !== undefined ? 'lastCall.model' : 'lastCall', {
                model: lastCall.model !== undefined ? modelLabel(lastCall.model) : '',
                amount: lastCall.priced ? money(lastCall.costCNY) : '—',
              }) + ` · ${relativeTime(lastCall.time, t)}`)
            : null,
          value?.coverage?.liveSince !== undefined
            ? h('div', { style: { ...style.muted, lineHeight: '16px' } },
              t('coverage.liveSince', { date: beijingDate(value.coverage.liveSince) }))
            : null,
          h('div', { style: { ...style.muted, lineHeight: '16px', marginTop: '4px' } }, t('note')),
          value !== undefined
            ? h('div', { style: style.footerActions },
              h('button', {
                type: 'button',
                ...secondaryButtonProps(false, !selectedAvailable || detailProject !== null),
                disabled: !selectedAvailable || detailProject !== null,
                onClick: exportCsv,
              }, t('export.csv')),
              h('button', {
                type: 'button',
                ...secondaryButtonProps(false, !selectedAvailable || detailProject !== null),
                disabled: !selectedAvailable || detailProject !== null,
                onClick: exportJson,
              }, t('export.json')),
              h('button', {
                type: 'button',
                ...secondaryButtonProps(false, !selectedAvailable || detailProject !== null),
                disabled: !selectedAvailable || detailProject !== null,
                onClick: copyReport,
              },
                copyState === 'done' ? t('export.copied') : copyState === 'error' ? t('export.failed') : t('export.copy')),
              notifyPermission === 'granted'
                ? h('span', {
                  role: 'status',
                  style: { ...style.badge, color: 'var(--dsw-alias-state-success-primary)' },
                },
                h('span', { 'aria-hidden': true, style: style.statusDot }),
                t('notify.enabled'))
                : notifyPermission === 'default'
                  ? h('button', { type: 'button', ...secondaryButtonProps(), onClick: requestNotifications },
                    t('notify.enable'))
                  : null,
            )
            : null,
          exportPartial
            ? h('div', { style: { ...style.muted, marginTop: '2px' } }, t('export.partial'))
            : null,
          backupPanel !== null
            ? h('div', { style: { marginTop: '6px' } },
              h('div', { style: style.sectionTitle }, t('backup.title')),
              readOnly
                ? h('div', { role: 'status', style: style.readOnlyBanner }, t('readOnly.restoreUnavailable'))
                : null,
              backupPanel.status === 'loading'
                ? h('div', { role: 'status', style: style.muted }, t('backup.loading'))
                : backupPanel.status === 'error'
                  ? h('div', { role: 'alert', style: { ...style.muted, ...style.error } },
                    `${t('backup.loadFailed')} (${errorDescription(backupPanel.error, t)})`)
                  : (backupPanel.items?.length ?? 0) === 0
                    ? h('div', { style: style.muted }, t('backup.empty'))
                    : backupPanel.items.map(item => h('div', { key: item.generation, style: style.row },
                      h('span', { style: style.rowLabel }, backupLabel(item)),
                      item.valid === true
                        ? h('button', {
                          type: 'button',
                          style: restoringBackup === null && !readOnly
                            ? style.copyButton
                            : { ...style.copyButton, ...style.linkButtonBusy },
                          disabled: restoringBackup !== null || readOnly,
                          onClick: () => { requestRestoreBackup(item) },
                        }, restoringBackup === item.generation ? '…' : t('backup.restore'))
                        : h('span', { style: { ...style.muted, ...style.error } }, t('backup.invalid')),
                    )),
              backupPanel.message !== undefined
                ? h('div', { style: { ...style.muted, marginTop: '2px' } }, backupPanel.message)
                : null,
            )
            : null,
          ),
          h('div', { style: { ...style.footerRow, ...style.panelFooter } },
            h('span', { style: style.muted }, value !== undefined
              ? t('updated', {
                time: (formatBeijingDateTime(value.generatedAt) || String(value.generatedAt)).slice(11),
              })
              : ''),
            h('div', { style: style.footerButtons },
              h('button', {
                type: 'button',
                ...secondaryButtonProps(backupPanel !== null),
                'aria-expanded': backupPanel !== null,
                onClick: toggleBackups,
              }, t('backup.open')),
              h('button', {
                type: 'button',
                ...secondaryButtonProps(false, refreshing),
                disabled: refreshing,
                'aria-busy': refreshing,
                onClick: requestRefresh,
              },
              h('svg', {
                viewBox: '0 0 24 24',
                width: 12,
                height: 12,
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.8,
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
                'aria-hidden': true,
                focusable: false,
                style: { flex: '0 0 auto' },
              },
              h('path', { d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' }),
              h('path', { d: 'M21 3v5h-5' }),
              h('path', { d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' }),
              h('path', { d: 'M8 16H3v5' }),
              ),
              refreshing ? t('refreshing') : failed ? t('retry') : t('refresh')),
            ),
          ),
        )
        : null

      return h('div', {
        ref: rootRef,
        style: style.anchor,
        onFocus: event => {
          const target = event?.target
          const visible = typeof target?.matches === 'function'
            ? target.matches(':focus-visible')
            : true
          if (visible) setFocusRing(event, true)
        },
        onBlur: event => { setFocusRing(event, false) },
      }, trigger, card, confirmModal)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        // Read the optional workspace service at render/click time: it may be
        // provided after this plugin activates, be replaced, or disappear.
        readWorkspace = () => {
          try {
            return typeof ctx?.get === 'function' ? ctx.get('uiWorkspace') ?? null : null
          } catch {
            return null
          }
        }
        ctx.effect(
          () => ctx.locale.register(NS, dictionaries),
          'today-spend: dictionaries',
        )
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'today-spend',
          order: 5,
          locale: NS,
        }, TodaySpend))
      },
    }
  },
})
