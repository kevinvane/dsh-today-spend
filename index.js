/**
 * Host half of the today-spend bundle.
 *
 * Builds a persistent usage ledger from session logs and live `llm/stream`
 * calls, prices it with the configured DeepSeek list prices, serves the
 * snapshot to the Client over one authenticated exact Fetch route, and exposes
 * the `today_spend` / `spend_report` tools.
 */

import os from 'node:os'
import path from 'node:path'
import { LedgerStore } from './ledger.js'
import { SessionMetaCache } from './session-meta.js'
import { beijingDate, isCalendarDay, resolvePricing } from './pricing.js'

export const name = 'today-spend'

export const inject = ['sessionQuery', 'connection', 'tools']

const ROUTE_PATH = '/api/today-spend'
const DEFAULT_HISTORY_DAYS = 35
const MIN_HISTORY_DAYS = 31
const MAX_HISTORY_DAYS = 365
const DEFAULT_DAILY_BUDGET_CNY = 5
const DEFAULT_MONTHLY_BUDGET_CNY = 100

const PURPOSE_LABELS = {
  assistant: '对话',
  compaction: '压缩摘要',
  'auto-review': '自动审查',
  'session-title': '标题生成',
  'timeline-report': '时间线报告',
  other: '其他',
}

/**
 * Read a finite non-negative number from config, falling back when absent.
 * @param {unknown} value - configured value.
 * @param {number} fallback - default used when the value is absent or invalid.
 * @returns {number} resolved value.
 */
function numberConfig(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

/**
 * A budget of 0 or null disables it; other invalid values fall back.
 * @param {unknown} value - configured budget.
 * @param {number} fallback - default budget.
 * @returns {number} resolved limit.
 */
function budgetConfig(value, fallback) {
  if (value === null || value === 0) return 0
  return numberConfig(value, fallback)
}

/**
 * Resolve the ledger file path under the DSH home. The launcher-provided
 * profile context is authoritative; environment variables are a fallback for
 * runs without one.
 * @param {object} ctx - Cordis Host context.
 * @returns {string} absolute ledger path.
 */
function ledgerPath(ctx) {
  const profileContext = ctx.get?.('profileContext')
  const home = profileContext?.home || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const name = profileContext?.name || process.env.DSH_PROFILE || 'default'
  const profile = String(name).replace(/[^A-Za-z0-9._-]/g, '_')
  return path.join(home, 'storages', 'today-spend', `ledger-${profile}.json`)
}

/**
 * Accept a session id that is safe to echo back in a response. Invalid values
 * are dropped so a stale client cannot break the route.
 * @param {unknown} value - raw query value.
 * @returns {string | undefined} cleaned id.
 */
function sessionIdParam(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > 128 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return undefined
  }
  return trimmed
}

/**
 * Accept one real Beijing calendar day from a query string.
 * @param {unknown} value - raw query value.
 * @returns {string | undefined} `YYYY-MM-DD`, or undefined when malformed.
 */
function dayParam(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const time = Date.parse(`${value}T00:00:00+08:00`)
  return Number.isFinite(time) && beijingDate(time) === value ? value : undefined
}

/**
 * Accept one stable 12-character project key from a query string.
 * @param {unknown} value - raw query value.
 * @returns {string | undefined} key, or undefined when malformed.
 */
function projectKeyParam(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return /^[0-9a-f]{12}$/.test(trimmed) ? trimmed : undefined
}

/**
 * Read the optional snapshot query parameters. Unknown or malformed values are
 * ignored so a stale client cannot break the route.
 * @param {URL} url - request URL.
 * @returns {{ sessionId?: string, detailSession?: string, detailProject?: string, allSessions?: boolean, from?: string, to?: string }} snapshot options.
 */
function snapshotOptions(url) {
  const options = {}
  const sessionId = sessionIdParam(url.searchParams.get('sessionId'))
  if (sessionId !== undefined) options.sessionId = sessionId
  const detailSession = sessionIdParam(url.searchParams.get('detailSession'))
  if (detailSession !== undefined) options.detailSession = detailSession
  const detailProject = projectKeyParam(url.searchParams.get('detailProject'))
  if (detailProject !== undefined) options.detailProject = detailProject
  if (url.searchParams.get('sessions') === 'all') options.allSessions = true
  const from = dayParam(url.searchParams.get('from'))
  const to = dayParam(url.searchParams.get('to'))
  if (from !== undefined && to !== undefined && from <= to && to <= beijingDate(Date.now())) {
    options.from = from
    options.to = to
  }
  return options
}

/**
 * JSON response for one Host route.
 * @param {unknown} body - response body.
 * @param {number} [status] - HTTP status.
 * @returns {Response} response with no-store caching.
 */
function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

/** @param {number} amount - CNY amount. @returns {string} compact display text. */
function money(amount) {
  if (!Number.isFinite(amount)) return '—'
  const digits = amount >= 1 ? 2 : amount >= 0.01 ? 3 : 4
  return `¥${amount.toFixed(digits)}`
}

/** @param {number} count - token count. @returns {string} compact display text. */
function tokens(count) {
  if (!Number.isFinite(count)) return '0'
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`
  return String(count)
}

/**
 * Format an exact token count with thousands separators so displayed
 * breakdown parts add up to the displayed total.
 * @param {number} count - token count.
 * @returns {string} grouped count text.
 */
function exactTokens(count) {
  if (!Number.isFinite(count)) return '0'
  const value = Math.max(0, Math.round(count))
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** @param {string} purpose - stored purpose id. @returns {string} display label. */
function purposeLabel(purpose) {
  return PURPOSE_LABELS[purpose] ?? purpose
}

/**
 * Build one budget line for the tool text.
 * @param {string} heading - localized label.
 * @param {{ limitCNY: number, spentCNY: number, ratio: number } | undefined} budget - budget info.
 * @returns {string | undefined} text, or undefined when the budget is disabled.
 */
function budgetText(heading, budget) {
  if (budget === undefined || !(budget.limitCNY > 0)) return undefined
  const percent = Math.round(budget.ratio * 1000) / 10
  const over = budget.ratio >= 1
  return `${heading} ${money(budget.limitCNY)}：已用 ${money(budget.spentCNY)}（${percent}%）`
    + (over ? `，超出 ${money(budget.spentCNY - budget.limitCNY)}` : '')
}

/**
 * The v1-compatible tool value for today's usage.
 * @param {object} snapshot - day snapshot.
 * @returns {object} tool value.
 */
function todayValue(snapshot) {
  return {
    day: snapshot.day,
    range: 'today',
    generatedAt: snapshot.generatedAt,
    currency: snapshot.currency,
    period: snapshot.period,
    peakMultiplier: snapshot.peakMultiplier,
    ...snapshot.ranges.today,
    budgets: snapshot.budgets,
    forecast: snapshot.forecast,
    lastCall: snapshot.lastCall,
    coverage: snapshot.coverage,
    failedSessions: snapshot.failedSessions,
    readOnly: snapshot.readOnly === true,
  }
}

/**
 * Tool value for one selectable range.
 * @param {object} snapshot - day snapshot.
 * @param {'today' | 'week' | 'month'} range - selected range.
 * @returns {object} tool value.
 */
function reportValue(snapshot, range) {
  const selected = snapshot.ranges[range] ?? snapshot.ranges.today
  return {
    range,
    from: selected.from,
    to: selected.to,
    generatedAt: snapshot.generatedAt,
    currency: snapshot.currency,
    period: snapshot.period,
    peakMultiplier: snapshot.peakMultiplier,
    ...selected,
    daily: snapshot.daily.filter(day => day.day >= selected.from && day.day <= selected.to),
    budgets: snapshot.budgets,
    forecast: snapshot.forecast,
    lastCall: snapshot.lastCall,
    coverage: snapshot.coverage,
    failedSessions: snapshot.failedSessions,
    readOnly: snapshot.readOnly === true,
  }
}

/**
 * Whether resolved prices differ from the built-in defaults.
 * @param {{ prices: Record<string, object> }} pricing - resolved pricing.
 * @returns {boolean} true when at least one valid price field overrides defaults.
 */
function hasPriceOverrides(pricing) {
  const defaults = resolvePricing({}).prices
  const keys = Object.keys(pricing.prices)
  if (keys.length !== Object.keys(defaults).length) return true
  const fields = ['cacheHit', 'cacheMiss', 'cacheWrite', 'output']
  return keys.some(key => {
    const resolved = pricing.prices[key]
    const base = defaults[key]
    if (resolved === undefined || base === undefined) return true
    return fields.some(field => resolved[field] !== base[field])
  })
}

/** @param {unknown} list - configured day list. @returns {boolean} whether any real Beijing day exists. */
function hasCalendarDays(list) {
  return Array.isArray(list) && list.some(isCalendarDay)
}

/**
 * Format a resolved peak multiplier without trailing zeroes.
 * @param {number} multiplier - finite positive multiplier.
 * @returns {string} display text.
 */
function multiplierLabel(multiplier) {
  const rounded = Number(multiplier.toFixed(2))
  return String(rounded > 0 ? rounded : multiplier)
}

/**
 * Describe the actual pricing and holiday configuration for tool descriptions
 * and rendered footers. The default configuration keeps the original wording.
 * @param {object} [config] - patch-provided configuration.
 * @param {ReturnType<typeof resolvePricing>} [pricing] - resolved pricing override.
 * @returns {{ footer: string, todayDescription: string, reportDescription: string }} basis text.
 */
function pricingBasis(config, pricing = resolvePricing(config)) {
  const customPrices = hasPriceOverrides(pricing)
  const customPeak = pricing.peakMultiplier !== 2
  const configuredPrices = customPrices || customPeak
  const peakSuffix = customPeak ? `（高峰 ${multiplierLabel(pricing.peakMultiplier)} 倍）` : ''
  const builtin = config?.holidayCalendar !== false
  const customCalendar = hasCalendarDays(config?.holidays) || hasCalendarDays(config?.makeupWorkdays)
  const pricePart = configuredPrices
    ? `金额按当前配置价格${peakSuffix}估算`
    : '金额按 DeepSeek 官方价格估算'
  let calendarPart
  if (!builtin) {
    calendarPart = customCalendar
      ? '未启用内置节假日日历，按配置的 holidays / makeupWorkdays 判断峰谷'
      : '未启用内置节假日日历'
  } else if (customCalendar) {
    calendarPart = '已内置 2025–2027 年法定节假日与调休日历，并应用配置的 holidays / makeupWorkdays 覆盖'
  } else {
    calendarPart = '已内置 2025–2027 年法定节假日与调休日历，可用 holidays / makeupWorkdays 覆盖'
  }
  const footer = `${pricePart}；${calendarPart}。`
  const priceShort = configuredPrices
    ? `按当前配置价格${peakSuffix}计算`
    : '按 DeepSeek 官方价格计算'
  let calendarShort = ''
  if (!builtin) {
    calendarShort = customCalendar
      ? '；未启用内置节假日日历，按配置的 holidays / makeupWorkdays 判断峰谷'
      : '；未启用内置节假日日历'
  } else if (customCalendar) {
    calendarShort = '；应用配置的 holidays / makeupWorkdays 覆盖内置日历'
  }
  const todayDescription = configuredPrices || !builtin || customCalendar
    ? `读取今日（北京时间）的估算消耗，包含缓存与峰谷拆分、花费预测、最近一次调用、会话排行、按项目拆分、预算和覆盖说明，${priceShort}${calendarShort}。`
    : '读取今日（北京时间）的估算消耗，包含缓存与峰谷拆分、花费预测、最近一次调用、会话排行、按项目拆分、预算和覆盖说明，按 DeepSeek 官方价格计算。'
  const reportDescription = '读取今日、近 7 天或本月的估算消耗、每日趋势、按模型/用途/会话/项目的拆分、缓存与峰谷拆分、花费预测、预算与覆盖说明。'
    + (configuredPrices || !builtin || customCalendar ? `估算口径：${pricePart}；${calendarPart}。` : '金额按 DeepSeek 官方价格估算，使用内置 2025–2027 年法定节假日与调休日历。')
  return { footer, todayDescription, reportDescription }
}

/**
 * Render one usage value as plain text for a model tool result.
 * @param {object} value - today or report tool value.
 * @param {string} [basisFooter] - configured pricing/calendar footer.
 * @returns {string} summary text.
 */
function renderUsage(value, basisFooter = '金额按 DeepSeek 官方价格估算；已内置 2025–2027 年法定节假日与调休日历，可用 holidays / makeupWorkdays 覆盖。') {
  const range = value.range ?? 'today'
  const heading = range === 'today'
    ? `今日（${value.to}，北京时间）`
    : range === 'week'
      ? `近 7 天（${value.from} 至 ${value.to}，北京时间）`
      : `本月（${value.from} 至 ${value.to}，北京时间）`
  const lines = [
    `${heading}估算消耗：≈${money(value.totalCNY)}`,
    `模型调用 ${value.calls} 次，共 ${exactTokens(value.totalTokens)} tokens`
      + `（输入 ${exactTokens(value.inputTokens)}、缓存命中 ${exactTokens(value.cacheHitTokens)}`
      + `${value.cacheWriteTokens > 0 ? `、缓存写入 ${exactTokens(value.cacheWriteTokens)}` : ''}`
      + `、输出 ${exactTokens(value.outputTokens)}）。`,
  ]
  const purposes = (value.purposes ?? []).filter(purpose => purpose.calls > 0)
  if (purposes.length > 0) {
    lines.push(`用途：${purposes.map(purpose => `${purposeLabel(purpose.purpose)} ${money(purpose.costCNY)}`).join('、')}。`)
  }
  const models = value.models ?? []
  if (models.length > 0) {
    lines.push(`模型：${models.map(model => `${model.model} ${money(model.costCNY)}`).join('、')}。`)
  }
  const topSessions = Array.isArray(value.topSessions) ? value.topSessions : []
  if (topSessions.length > 0) {
    lines.push(`花费最高的会话：${topSessions.map(session => `${session.id.slice(0, 8)} ${money(session.costCNY)}`).join('、')}。`)
  }
  const projectList = Array.isArray(value.projects) ? value.projects : []
  if (projectList.length > 0) {
    const known = projectList.filter(project => project.unassigned !== true).slice(0, 5)
    const unassigned = projectList.find(project => project.unassigned === true)
    const shown = unassigned === undefined ? known : [...known, unassigned]
    lines.push(`花费最高的项目：${shown.map(project => `${project.unassigned === true ? '未归属项目 / 会话外调用' : project.name} ${money(project.totalCNY)}`).join('、')}。`)
  }
  if (value.cacheHitRate > 0) {
    lines.push(`缓存命中率 ${(value.cacheHitRate * 100).toFixed(1)}%，按未命中价折算约省 ${money(value.cacheSavedCNY ?? 0)}。`)
  }
  const peak = value.peak ?? { calls: 0, costCNY: 0, tokens: 0 }
  const offpeak = value.offpeak ?? { calls: 0, costCNY: 0, tokens: 0 }
  if (peak.calls > 0 || offpeak.calls > 0) {
    lines.push(`峰谷：高峰 ${money(peak.costCNY)}（${tokens(peak.tokens)} tokens）、`
      + `空闲 ${money(offpeak.costCNY)}（${tokens(offpeak.tokens)} tokens）。`)
  }
  if (value.forecast?.day !== undefined && value.forecast?.month !== undefined) {
    const over = part => (part?.overBudget ? '（超预算）' : '')
    lines.push(`按当前速度预测：今日 ≈${money(value.forecast.day.projectedCNY)}${over(value.forecast.day)}，`
      + `本月 ≈${money(value.forecast.month.projectedCNY)}${over(value.forecast.month)}；`
      + `近 7 天日均 ${money(value.forecast.dailyAverage7dCNY)}。`)
  }
  if (value.lastCall !== null && value.lastCall !== undefined && value.lastCall.priced) {
    lines.push(`最近一次调用：${value.lastCall.model}（${purposeLabel(value.lastCall.purpose)}）`
      + `≈${money(value.lastCall.costCNY)}。`)
  }
  const daily = Array.isArray(value.daily) ? value.daily.filter(day => day.totalCNY > 0 || day.calls > 0) : []
  if (range !== 'today' && daily.length > 0) {
    lines.push(`每日：${daily.map(day => `${day.day.slice(5)} ${money(day.totalCNY)}`).join('、')}。`)
  }
  if (value.unpricedTokens > 0) {
    lines.push(`另有 ${tokens(value.unpricedTokens)} tokens 属于未配置价格模型，未计入金额。`)
  }
  if (value.failedSessions > 0) {
    lines.push(`有 ${value.failedSessions} 个会话日志读取失败，结果可能偏低。`)
  }
  const dailyBudget = budgetText('今日预算', value.budgets?.daily)
  const monthlyBudget = budgetText('本月预算', value.budgets?.monthly)
  if (dailyBudget !== undefined || monthlyBudget !== undefined) {
    lines.push([dailyBudget, monthlyBudget].filter(Boolean).join('；') + '。')
  }
  if (value.coverage?.liveSince !== undefined) {
    lines.push(`自动审查、标题生成等不入会话日志的调用自 ${beijingDate(value.coverage.liveSince)} 起计入。`)
  }
  if (value.readOnly === true) {
    lines.push('只读模式：当前无法将账本写入磁盘，重启后本次新增数据会丢失。')
  }
  lines.push(basisFooter)
  return lines.join('\n')
}

/**
 * Host plugin entry.
 * @param {object} ctx - Cordis Host context.
 * @param {object} [config] - patch-provided configuration.
 */
export async function apply(ctx, config) {
  const pricing = resolvePricing(config)
  const basis = pricingBasis(config, pricing)
  const historyDays = Math.min(MAX_HISTORY_DAYS, Math.max(MIN_HISTORY_DAYS,
    Math.floor(numberConfig(config?.historyDays, DEFAULT_HISTORY_DAYS))))
  const store = new LedgerStore({
    ctx,
    pricing,
    historyDays,
    dailyBudgetCNY: budgetConfig(config?.dailyBudgetCNY, DEFAULT_DAILY_BUDGET_CNY),
    monthlyBudgetCNY: budgetConfig(config?.monthlyBudgetCNY, DEFAULT_MONTHLY_BUDGET_CNY),
    filePath: ledgerPath(ctx),
  })

  await store.load()
  ctx.effect(() => ctx.on('session/event', (session, event) => {
    store.handleSessionEvent(session.id, event)
  }), 'today-spend: session usage')
  ctx.effect(() => ctx.on('llm/stream', (options, next) => store.wrapLlmStream(options, next)),
    'today-spend: live usage')
  store.startScanLoop(ctx.sessionQuery)
  const meta = new SessionMetaCache({ sessionQuery: ctx.sessionQuery, logger: ctx.logger })
  const resolveProject = sessionId => meta.resolveProject(sessionId)
  const refreshMeta = () => {
    void meta.refresh(store.knownSessionIds()).catch(error => {
      ctx.logger?.warn?.('today-spend: session metadata refresh failed', error)
    })
  }
  refreshMeta()
  const metaTimer = setInterval(refreshMeta, 60_000)
  metaTimer.unref?.()
  ctx.effect(() => () => clearInterval(metaTimer), 'today-spend: session metadata')
  ctx.effect(() => () => store.dispose(), 'today-spend: ledger flush')

  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTE_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const options = request === undefined ? {} : snapshotOptions(new URL(request.url))
        const snapshot = meta.decorateSnapshot(store.snapshot(Date.now(), { ...options, resolveProject }))
        return jsonResponse(snapshot)
      } catch (error) {
        ctx.logger?.warn?.('today-spend: snapshot failed', error)
        return jsonResponse({ error: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), 'today-spend: snapshot route')

  ctx.effect(() => ctx.connection.fetch.register({
    path: `${ROUTE_PATH}/backups`,
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch() {
      try {
        return jsonResponse({ backups: await store.listBackups() })
      } catch (error) {
        ctx.logger?.warn?.('today-spend: backup list failed', error)
        return jsonResponse({ error: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), 'today-spend: backup list route')

  ctx.effect(() => ctx.connection.fetch.register({
    path: `${ROUTE_PATH}/backups/restore`,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      let generation
      try {
        const body = await request.json()
        generation = typeof body?.generation === 'string' ? body.generation : undefined
      } catch {
        generation = undefined
      }
      if (generation === undefined) return jsonResponse({ error: 'missing backup generation' }, 400)
      try {
        const restored = await store.restoreBackup(generation)
        store.requestScan(ctx.sessionQuery)
        refreshMeta()
        return jsonResponse({ ok: true, ...restored })
      } catch (error) {
        return jsonResponse({ error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), 'today-spend: backup restore route')

  ctx.effect(() => ctx.tools.register({
    name: 'today_spend',
    description: basis.todayDescription,
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: renderUsage(value, basis.footer) }],
    },
    async execute() {
      return todayValue(store.snapshot(Date.now(), { resolveProject }))
    },
  }), 'today-spend: today tool')

  ctx.effect(() => ctx.tools.register({
    name: 'spend_report',
    description: basis.reportDescription,
    parameters: {
      type: 'object',
      properties: {
        period: {
          type: 'string',
          enum: ['today', 'week', 'month'],
          description: '统计范围：today=今日，week=近 7 天，month=本月。',
        },
      },
      required: ['period'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: renderUsage(value, basis.footer) }],
    },
    async execute(args) {
      const range = args?.period === 'week' || args?.period === 'month' ? args.period : 'today'
      return reportValue(store.snapshot(Date.now(), { resolveProject }), range)
    },
  }), 'today-spend: report tool')

  // Backfill in the background after routes and tools are available, so a
  // large or slow session log never blocks plugin activation.
  void Promise.resolve()
    .then(() => store.runScan(ctx.sessionQuery))
    .catch(error => {
      ctx.logger?.warn?.('today-spend: initial scan failed', error)
    })
    .then(() => {
      if (ctx.sessionQuery !== undefined) refreshMeta()
    })
}
