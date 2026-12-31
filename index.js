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
import crypto from 'node:crypto'
import { LedgerStore } from './ledger.js'
import { SessionMetaCache } from './session-meta.js'
import { beijingDate, isCalendarDay, resolvePricing } from './pricing.js'
import {
  CONFIG_KEYS,
  defaultConfig,
  readConfigDigest,
  readConfigFile,
  resolveConfig,
  validateField,
  writeConfigFile,
} from './config.js'

export const name = 'today-spend'

export const inject = ['sessionQuery', 'connection', 'tools']

const ROUTE_PATH = '/api/today-spend'
const DEFAULT_BUDGET_WARN_RATIO = 0.8
const DEFAULT_ANOMALY_MULTIPLIER = 3
const DEFAULT_ANOMALY_MIN_CNY = 1
const DEFAULT_ANOMALY_LOOKBACK_DAYS = 7
const DEFAULT_QUIET_HOURS_START = '22:00'
const DEFAULT_QUIET_HOURS_END = '08:00'
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const CONFIG_KEY_SET = new Set(CONFIG_KEYS)
const MAX_CONFIG_BODY_BYTES = 64 * 1024
const DANGEROUS_CONFIG_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const PURPOSE_LABELS = {
  assistant: '对话',
  compaction: '压缩摘要',
  'auto-review': '自动审查',
  'session-title': '标题生成',
  'timeline-report': '时间线报告',
  other: '其他',
}

/**
 * Resolve alert thresholds and anomaly detection settings. Invalid values fall
 * back silently to the defaults so a typo never prevents plugin activation.
 * @param {Record<string, unknown>} [config] - patch-provided configuration.
 * @returns {{ budgetWarnRatio: number, anomaly: { enabled: boolean, multiplier: number, minCNY: number, lookbackDays: number }, forecast: { enabled: boolean }, quietHours: { enabled: boolean, start: string, end: string } }} effective alerts.
 */
function alertsConfig(config) {
  const ratio = config?.budgetWarnRatio
  const multiplier = config?.anomalyMultiplier
  const minCNY = config?.anomalyMinCNY
  const lookbackDays = config?.anomalyLookbackDays
  const quietStart = config?.quietHoursStart
  const quietEnd = config?.quietHoursEnd
  return {
    budgetWarnRatio: typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 && ratio < 1
      ? ratio
      : DEFAULT_BUDGET_WARN_RATIO,
    anomaly: {
      enabled: config?.anomalyAlerts !== false,
      multiplier: typeof multiplier === 'number' && Number.isFinite(multiplier) && multiplier > 1
        ? multiplier
        : DEFAULT_ANOMALY_MULTIPLIER,
      minCNY: typeof minCNY === 'number' && Number.isFinite(minCNY) && minCNY >= 0
        ? minCNY
        : DEFAULT_ANOMALY_MIN_CNY,
      lookbackDays: Number.isInteger(lookbackDays) && lookbackDays >= 3 && lookbackDays <= 30
        ? lookbackDays
        : DEFAULT_ANOMALY_LOOKBACK_DAYS,
    },
    forecast: {
      enabled: config?.forecastAlerts === true,
    },
    quietHours: {
      enabled: config?.quietHoursEnabled === true,
      start: typeof quietStart === 'string' && CLOCK_TIME.test(quietStart)
        ? quietStart
        : DEFAULT_QUIET_HOURS_START,
      end: typeof quietEnd === 'string' && CLOCK_TIME.test(quietEnd)
        ? quietEnd
        : DEFAULT_QUIET_HOURS_END,
    },
  }
}

/**
 * Format a ratio as an alert threshold percentage without trailing .0.
 * @param {number} ratio - threshold ratio.
 * @returns {string} percentage text.
 */
function thresholdPercent(ratio) {
  return `${Math.round(ratio * 1000) / 10}%`
}

/**
 * Describe non-default alert settings for tool footers. Default settings
 * return an empty string so the historical footer stays byte-identical.
 * @param {ReturnType<typeof alertsConfig>} alerts - effective alerts.
 * @returns {string} footer suffix, or empty string for defaults.
 */
function alertsFooter(alerts) {
  const defaults = alertsConfig({})
  const anomaly = alerts.anomaly
  const defaultAnomaly = defaults.anomaly
  const forecastEnabled = alerts.forecast?.enabled === true
  const quietHours = alerts.quietHours
  const quietEnabled = quietHours?.enabled === true
  const quietStart = typeof quietHours?.start === 'string' && CLOCK_TIME.test(quietHours.start)
    ? quietHours.start
    : DEFAULT_QUIET_HOURS_START
  const quietEnd = typeof quietHours?.end === 'string' && CLOCK_TIME.test(quietHours.end)
    ? quietHours.end
    : DEFAULT_QUIET_HOURS_END
  const custom = alerts.budgetWarnRatio !== defaults.budgetWarnRatio
    || anomaly.enabled !== defaultAnomaly.enabled
    || anomaly.multiplier !== defaultAnomaly.multiplier
    || anomaly.minCNY !== defaultAnomaly.minCNY
    || anomaly.lookbackDays !== defaultAnomaly.lookbackDays
    || forecastEnabled
    || quietEnabled
  if (!custom) return ''
  const parts = [`预算警戒线 ${thresholdPercent(alerts.budgetWarnRatio)}`]
  if (!anomaly.enabled) {
    parts.push('异常提醒已关闭')
  } else {
    parts.push(`异常提醒 ${multiplierLabel(anomaly.multiplier)} 倍 / 下限 ${money(anomaly.minCNY)}`
      + ` / 回看 ${anomaly.lookbackDays} 个有消费日`)
  }
  if (forecastEnabled) parts.push('预测超支提醒已开启')
  if (quietEnabled) parts.push(`免打扰 ${quietStart}–${quietEnd}（北京时间）`)
  return `提醒设置：${parts.join('；')}。`
}

/**
 * Derive the profile-scoped storage files under the DSH home. The
 * launcher-provided profile context is authoritative; environment variables
 * are a fallback for runs without one.
 * @param {object} ctx - Cordis Host context.
 * @returns {{ ledger: string, config: string }} absolute storage paths.
 */
function storagePaths(ctx) {
  const profileContext = ctx.get?.('profileContext')
  const home = profileContext?.home || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const name = profileContext?.name || process.env.DSH_PROFILE || 'default'
  const profile = String(name).replace(/[^A-Za-z0-9._-]/g, '_')
  const dir = path.join(home, 'storages', 'today-spend')
  return {
    ledger: path.join(dir, `ledger-${profile}.json`),
    config: path.join(dir, `config-${profile}.json`),
  }
}

/**
 * Resolve the ledger file path under the DSH home.
 * @param {object} ctx - Cordis Host context.
 * @returns {string} absolute ledger path.
 */
function ledgerPath(ctx) {
  return storagePaths(ctx).ledger
}

/**
 * Resolve the settings file path under the DSH home.
 * @param {object} ctx - Cordis Host context.
 * @returns {string} absolute config path.
 */
function configPath(ctx) {
  return storagePaths(ctx).config
}

/** @param {unknown} value - JSON-safe value. @returns {unknown} deep copy. */
function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

/**
 * Runtime configuration controller. Holds the patch layer, panel overrides,
 * revision and warnings; serializes writes; and applies effective settings to
 * the ledger store and tool registrations.
 */
class ConfigController {
  /**
   * @param {{ filePath: string, rawConfig: unknown, fileState: { revision: number, overrides: object, warnings: Array<{ key: string, code: string }>, digest: string }, logger?: object }} options - controller dependencies.
   */
  constructor(options) {
    this.filePath = options.filePath
    this.rawConfig = options.rawConfig ?? {}
    this.revision = Number.isSafeInteger(options.fileState?.revision) && options.fileState.revision >= 0
      ? options.fileState.revision
      : 0
    this.overrides = cloneJson(options.fileState?.overrides ?? {})
    this.diskRevision = this.revision
    this.diskDigest = typeof options.fileState?.digest === 'string' ? options.fileState.digest : 'missing'
    this.fileWarnings = (Array.isArray(options.fileState?.warnings) ? options.fileState.warnings : [])
      .map(item => ({ key: item.key, code: item.code, source: 'file' }))
    this.store = null
    this.sessionQuery = undefined
    this.onApplied = null
    this.updateChain = Promise.resolve()
    this.logger = options.logger
    this.resolved = resolveConfig({ patch: this.rawConfig, overrides: this.overrides })
  }

  /** @returns {Record<string, unknown>} current effective configuration. */
  get effective() {
    return this.resolved.effective
  }

  /** @returns {Array<{ key: string, code: string, source: 'patch' | 'file' }>} machine-readable warnings. */
  warnings() {
    const patchWarnings = this.resolved.warnings
      .filter(item => item.source === 'patch')
      .map(item => ({ key: item.key, code: item.code, source: 'patch' }))
    return [...patchWarnings, ...this.fileWarnings]
  }

  /** @returns {object} public GET/PUT payload without paths or raw invalid input. */
  payload() {
    const resolved = this.resolved
    const effective = resolved.effective
    return {
      revision: this.revision,
      effective: cloneJson(effective),
      inherited: cloneJson(resolved.inherited),
      defaults: defaultConfig(),
      sources: { ...resolved.sources },
      overrides: cloneJson(this.overrides),
      resolvedPrices: cloneJson(resolvePricing(effective).prices),
      warnings: this.warnings(),
    }
  }

  /**
   * Connect the controller to the live store and tool-registration callback.
   * @param {{ store: object, sessionQuery?: object, onApplied?: () => void }} runtime - live services.
   */
  attach(runtime) {
    this.store = runtime.store ?? null
    this.sessionQuery = runtime.sessionQuery
    this.onApplied = typeof runtime.onApplied === 'function' ? runtime.onApplied : null
  }

  /**
   * Validate and persist one panel settings patch. Updates are serialized so
   * concurrent PUTs cannot pass the revision or disk-state checks together.
   * @param {number} revision - client-known revision.
   * @param {Record<string, unknown>} overridesPatch - whitelisted keys mapped to new values or null.
   * @returns {Promise<object>} `{ ok: true, payload, historyDaysChanged }` or an error result.
   */
  update(revision, overridesPatch) {
    const run = () => this.performUpdate(revision, overridesPatch)
    const outcome = this.updateChain.then(run, run)
    this.updateChain = outcome.catch(() => {})
    return outcome
  }

  /**
   * Execute one queued settings update.
   * @param {number} revision - client-known revision.
   * @param {Record<string, unknown>} overridesPatch - whitelisted patch.
   * @returns {Promise<object>} update result.
   */
  async performUpdate(revision, overridesPatch) {
    const fields = []
    const next = cloneJson(this.overrides)
    let changed = false
    for (const key of Object.keys(overridesPatch ?? {})) {
      const raw = overridesPatch[key]
      if (raw === null) {
        if (Object.hasOwn(next, key)) {
          delete next[key]
          changed = true
        }
        continue
      }
      const checked = validateField(key, raw)
      if (!checked.ok) {
        fields.push({ key, code: checked.code })
        continue
      }
      if (!Object.hasOwn(next, key) || JSON.stringify(next[key]) !== JSON.stringify(checked.value)) {
        next[key] = checked.value
        changed = true
      }
    }
    if (fields.length > 0) return { ok: false, error: 'invalid-config', fields }
    if (revision !== this.revision) {
      return { ok: false, error: 'revision-conflict', revision: this.revision }
    }
    if (!changed) return { ok: true, payload: this.payload(), historyDaysChanged: false }

    const diskDigest = await readConfigDigest(this.filePath)
    if (diskDigest !== this.diskDigest) return { ok: false, error: 'external-change' }

    const resolved = resolveConfig({ patch: this.rawConfig, overrides: next })
    const effective = resolved.effective
    const pricing = resolvePricing(effective)
    const alerts = alertsConfig(effective)
    let written
    try {
      written = await writeConfigFile(this.filePath, {
        revision: this.revision + 1,
        overrides: next,
        updatedAt: new Date().toISOString(),
      })
    } catch {
      this.logger?.warn?.('today-spend: config write failed')
      return { ok: false, error: 'write-failed' }
    }

    this.revision = written.revision
    this.overrides = next
    this.diskRevision = written.revision
    this.diskDigest = crypto.createHash('sha256').update(JSON.stringify(written), 'utf8').digest('hex')
    this.fileWarnings = []
    this.resolved = resolved

    const previousHistoryDays = this.store !== null ? this.store.historyDays : effective.historyDays
    const historyDaysChanged = previousHistoryDays !== effective.historyDays
    let runtimeApplied = true
    if (this.store !== null) {
      try {
        this.store.reconfigure({
          pricing,
          historyDays: effective.historyDays,
          dailyBudgetCNY: effective.dailyBudgetCNY,
          monthlyBudgetCNY: effective.monthlyBudgetCNY,
          projectBudgets: effective.projectBudgets,
          alerts,
        })
        if (historyDaysChanged) this.store.requestScan(this.sessionQuery)
      } catch (error) {
        runtimeApplied = false
        this.logger?.warn?.('today-spend: config persisted but store refresh failed', error)
      }
    }
    if (runtimeApplied && this.onApplied !== null) {
      try {
        this.onApplied()
      } catch (error) {
        this.logger?.warn?.('today-spend: config persisted but tool refresh failed', error)
      }
    }
    return { ok: true, payload: this.payload(), historyDaysChanged }
  }
}

/**
 * Read and shape-check one PUT /config request body against the 64 KiB limit,
 * whitelist top-level keys and config keys, and reject prototype-pollution keys.
 * @param {Request} request - buffered request.
 * @returns {Promise<{ revision: number, overrides: Record<string, unknown> } | { error: 'invalid-request' }>} parsed body.
 */
async function readConfigRequest(request) {
  if (request === undefined) return { error: 'invalid-request' }
  let text
  try {
    const lengthHeader = request.headers?.get?.('content-length')
    if (lengthHeader !== null && lengthHeader !== undefined && Number(lengthHeader) > MAX_CONFIG_BODY_BYTES) {
      return { error: 'invalid-request' }
    }
    if (typeof request.text !== 'function') return { error: 'invalid-request' }
    text = await request.text()
  } catch {
    return { error: 'invalid-request' }
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_CONFIG_BODY_BYTES) return { error: 'invalid-request' }
  let body
  try {
    body = JSON.parse(text)
  } catch {
    return { error: 'invalid-request' }
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return { error: 'invalid-request' }
  const topKeys = Object.keys(body)
  if (topKeys.some(key => key !== 'revision' && key !== 'overrides')) return { error: 'invalid-request' }
  if (!Object.hasOwn(body, 'revision')
    || !Number.isSafeInteger(body.revision)
    || body.revision < 0) {
    return { error: 'invalid-request' }
  }
  if (!Object.hasOwn(body, 'overrides')) return { error: 'invalid-request' }
  const overrides = body.overrides
  if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)) {
    return { error: 'invalid-request' }
  }
  const proto = Object.getPrototypeOf(overrides)
  if (proto !== Object.prototype && proto !== null) return { error: 'invalid-request' }
  for (const key of Object.keys(overrides)) {
    if (DANGEROUS_CONFIG_KEYS.has(key) || !CONFIG_KEY_SET.has(key)) return { error: 'invalid-request' }
  }
  return { revision: body.revision, overrides }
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

/** @param {number} value - raw amount. @returns {number} rounded to six decimals. */
function round6(value) {
  return Math.round(value * 1_000_000) / 1_000_000
}

/**
 * Validate a snapshot's next period boundary as seen at snapshot generation.
 * @param {object} snapshot - snapshot or tool value.
 * @returns {{ at: number, period: 'peak' | 'offpeak' } | null} valid boundary.
 */
function validNextPeriod(snapshot) {
  try {
    const candidate = snapshot?.nextPeriod
    if (candidate === null || typeof candidate !== 'object') return null
    const { at, period } = candidate
    if (typeof at !== 'number' || !Number.isFinite(at)) return null
    if (period !== 'peak' && period !== 'offpeak') return null
    if (!Number.isFinite(snapshot.generatedAt) || !(at > snapshot.generatedAt)) return null
    return { at, period }
  } catch {
    return null
  }
}

/**
 * Format a Beijing wall-clock time as HH:MM.
 * @param {number} time - epoch milliseconds.
 * @returns {string} time text.
 */
function beijingTime(time) {
  return new Date(time + 8 * 60 * 60 * 1000).toISOString().slice(11, 16)
}

/**
 * Format a boundary relative to the snapshot generation day in Beijing time.
 * @param {number} at - boundary timestamp.
 * @param {number} generatedAt - snapshot generation timestamp.
 * @returns {string} relative date and time text.
 */
function boundaryLabel(at, generatedAt) {
  const time = beijingTime(at)
  const atDay = beijingDate(at)
  const baseDay = beijingDate(generatedAt)
  const diff = Math.round(
    (Date.parse(`${atDay}T00:00:00Z`) - Date.parse(`${baseDay}T00:00:00Z`)) / 86_400_000,
  )
  if (diff === 0) return `今天 ${time}`
  if (diff === 1) return `明天 ${time}`
  const [year, month, day] = atDay.split('-').map(Number)
  const date = year === Number(baseDay.slice(0, 4))
    ? `${month}月${day}日`
    : `${year}年${month}月${day}日`
  return `${date} ${time}`
}

/**
 * Current period and next boundary description for the tool text.
 * @param {object} value - today or report tool value.
 * @returns {string | undefined} line text, or undefined for unknown periods.
 */
function periodText(value) {
  const period = value?.period
  if (period !== 'peak' && period !== 'offpeak') return undefined
  let current = period === 'peak' ? '当前为高峰时段' : '当前为空闲时段'
  if (period === 'peak') {
    const multiplier = value.peakMultiplier
    if (typeof multiplier === 'number' && Number.isFinite(multiplier) && multiplier > 0) {
      current += multiplier === 1 ? '（与空闲同价）' : `（高峰 ${multiplierLabel(multiplier)} 倍）`
    }
  }
  const next = validNextPeriod(value)
  if (next === null) return `${current}。`
  const target = next.period === 'peak' ? '高峰' : '空闲'
  return `${current}；下一次切换：${boundaryLabel(next.at, value.generatedAt)} 至${target}时段（北京时间）。`
}

/**
 * Compute server-provided budget balance fields with a deterministic fallback.
 * @param {object | undefined} budget - budget snapshot.
 * @param {boolean} monthly - whether monthly-only fields are needed.
 * @param {string | undefined} day - current Beijing day for fallback day counts.
 * @returns {{ limit: number, spent: number, ratio: number, remaining: number, over: number, days: number, allowance: number } | undefined} values.
 */
function budgetNumbers(budget, monthly, day) {
  if (budget === undefined || budget === null || typeof budget !== 'object') return undefined
  const limit = Number.isFinite(budget.limitCNY) && budget.limitCNY > 0 ? budget.limitCNY : 0
  if (limit <= 0) return undefined
  const spent = Number.isFinite(budget.spentCNY) && budget.spentCNY >= 0 ? budget.spentCNY : 0
  const ratio = Number.isFinite(budget.ratio)
    ? budget.ratio
    : spent / limit
  const remaining = Number.isFinite(budget.remainingCNY) && budget.remainingCNY >= 0
    ? budget.remainingCNY
    : round6(Math.max(0, limit - spent))
  const over = Number.isFinite(budget.overCNY) && budget.overCNY >= 0
    ? budget.overCNY
    : round6(Math.max(0, spent - limit))
  let days = 1
  if (monthly) {
    if (Number.isFinite(budget.remainingDays) && budget.remainingDays >= 1) {
      days = budget.remainingDays
    } else if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
      const [year, month, dayOfMonth] = day.split('-').map(Number)
      const inMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
      days = Math.max(1, inMonth - dayOfMonth + 1)
    }
  }
  const allowance = monthly
    ? (Number.isFinite(budget.dailyAllowanceCNY) && budget.dailyAllowanceCNY >= 0
      ? budget.dailyAllowanceCNY
      : remaining > 0 ? round6(remaining / days) : 0)
    : 0
  return { limit, spent, ratio, remaining, over, days, allowance }
}

/**
 * Build one budget line for the tool text.
 * @param {string} heading - localized label.
 * @param {object | undefined} budget - budget info.
 * @param {boolean} monthly - include monthly allowance.
 * @param {string | undefined} day - current Beijing day for fallback day counts.
 * @returns {string | undefined} text, or undefined when the budget is disabled.
 */
function budgetText(heading, budget, monthly, day) {
  const numbers = budgetNumbers(budget, monthly, day)
  if (numbers === undefined) return undefined
  const percent = Math.round(numbers.ratio * 1000) / 10
  const over = numbers.over > 0 || numbers.ratio > 1
  let text = `${heading} ${money(numbers.limit)}：已用 ${money(numbers.spent)}（${percent}%）`
  if (over) {
    const amount = numbers.over > 0 ? numbers.over : round6(Math.max(0, numbers.spent - numbers.limit))
    text += `，超出 ${money(amount)}`
  } else {
    text += `，剩余 ${money(numbers.remaining)}`
    if (monthly && numbers.remaining > 0) {
      text += `，余下 ${numbers.days} 天，日均可用 ${money(numbers.allowance)}`
    }
  }
  return text
}

/**
 * Build short project-budget summary lines for tool text. Only projects with a
 * configured daily/monthly budget that reached the warning ratio are included.
 * @param {unknown} raw - snapshot projectBudgets.
 * @param {number} warnRatio - configured warning ratio.
 * @param {string | undefined} day - current Beijing day for month day counts.
 * @returns {string[]} at most five summary lines.
 */
function projectBudgetLines(raw, warnRatio, day) {
  const entries = Array.isArray(raw) ? raw : []
  const ratio = Number.isFinite(warnRatio) && warnRatio > 0 && warnRatio < 1 ? warnRatio : 0.8
  const shown = []
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object' || typeof entry.key !== 'string') continue
    const parts = []
    let severity = 0
    let highest = 0
    for (const [scope, title, monthly] of [['daily', '今日预算', false], ['monthly', '本月预算', true]]) {
      const info = budgetNumbers(entry[scope], monthly, day)
      if (info === undefined || !(info.ratio >= ratio)) continue
      parts.push(budgetText(title, entry[scope], monthly, day))
      const over = info.over > 0 || info.ratio >= 1
      severity = Math.max(severity, over ? 2 : 1)
      highest = Math.max(highest, info.ratio)
    }
    if (parts.length === 0) continue
    const label = typeof entry.name === 'string' && entry.name.length > 0
      ? `「${entry.name}」`
      : `#${entry.key.slice(0, 8)}`
    shown.push({ severity, highest, text: `项目预算 ${label}：${parts.join('；')}。` })
  }
  return shown
    .sort((a, b) => b.severity - a.severity || b.highest - a.highest)
    .slice(0, 5)
    .map(item => item.text)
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
    projectBudgets: Array.isArray(snapshot.projectBudgets) ? snapshot.projectBudgets : [],
    forecast: snapshot.forecast,
    lastCall: snapshot.lastCall,
    coverage: snapshot.coverage,
    failedSessions: snapshot.failedSessions,
    readOnly: snapshot.readOnly === true,
    nextPeriod: validNextPeriod(snapshot),
    alerts: snapshot.alerts,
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
    projectBudgets: Array.isArray(snapshot.projectBudgets) ? snapshot.projectBudgets : [],
    forecast: snapshot.forecast,
    lastCall: snapshot.lastCall,
    coverage: snapshot.coverage,
    failedSessions: snapshot.failedSessions,
    readOnly: snapshot.readOnly === true,
    nextPeriod: validNextPeriod(snapshot),
    alerts: snapshot.alerts,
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
    ? `读取今日（北京时间）的估算消耗，包含当前与下一时段、缓存与峰谷拆分、花费预测、最近一次调用、会话排行、按项目拆分、项目预算、预算余量和覆盖说明，${priceShort}${calendarShort}。`
    : '读取今日（北京时间）的估算消耗，包含当前与下一时段、缓存与峰谷拆分、花费预测、最近一次调用、会话排行、按项目拆分、项目预算、预算余量和覆盖说明，按 DeepSeek 官方价格计算。'
  const reportDescription = '读取今日、近 7 天或本月的估算消耗、每日趋势、按模型/用途/会话/项目的拆分、项目预算、当前与下一时段、缓存与峰谷拆分、花费预测、预算余量与覆盖说明。'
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
  const period = periodText(value)
  if (period !== undefined) lines.push(period)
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
  const budgetDay = typeof value.day === 'string' ? value.day : value.to
  const dailyBudget = budgetText('今日预算', value.budgets?.daily, false, budgetDay)
  const monthlyBudget = budgetText('本月预算', value.budgets?.monthly, true, budgetDay)
  if (dailyBudget !== undefined || monthlyBudget !== undefined) {
    lines.push([dailyBudget, monthlyBudget].filter(Boolean).join('；') + '。')
  }
  lines.push(...projectBudgetLines(value.projectBudgets, value.alerts?.budgetWarnRatio, budgetDay))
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
  const settingsPath = configPath(ctx)
  let fileState
  try {
    fileState = await readConfigFile(settingsPath)
  } catch {
    fileState = {
      revision: 0,
      overrides: {},
      warnings: [{ key: 'config', code: 'type' }],
      digest: await readConfigDigest(settingsPath).catch(() => 'error:unknown'),
    }
  }
  const controller = new ConfigController({
    filePath: settingsPath,
    rawConfig: config ?? {},
    fileState,
    logger: ctx.logger,
  })
  const startupWarnings = controller.warnings()
  if (startupWarnings.length > 0) {
    ctx.logger?.warn?.('today-spend: configuration warnings: '
      + startupWarnings.map(item => `${item.source}:${item.key}:${item.code}`).join(', '))
  }

  const effective = controller.effective
  const pricing = resolvePricing(effective)
  const alerts = alertsConfig(effective)
  const historyDays = effective.historyDays
  const store = new LedgerStore({
    ctx,
    pricing,
    historyDays,
    dailyBudgetCNY: effective.dailyBudgetCNY,
    monthlyBudgetCNY: effective.monthlyBudgetCNY,
    projectBudgets: effective.projectBudgets,
    alerts,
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

  let toolDisposers = []
  let toolDefinitions = []
  function disposeTools() {
    const current = toolDisposers
    toolDisposers = []
    for (const dispose of current) {
      if (typeof dispose !== 'function') continue
      try {
        dispose()
      } catch {
        // A stale tool disposer must not prevent re-registration.
      }
    }
  }

  /**
   * Build both tool definitions for the current effective configuration.
   * @returns {object[]} today_spend and spend_report definitions.
   */
  function buildToolDefinitions() {
    const currentEffective = controller.effective
    const currentPricing = resolvePricing(currentEffective)
    const currentAlerts = alertsConfig(currentEffective)
    const basis = pricingBasis(currentEffective, currentPricing)
    basis.footer += alertsFooter(currentAlerts)
    return [{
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
    }, {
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
    }]
  }

  /**
   * Register a pair of tools, rolling back a partial registration on failure.
   * @param {object[]} definitions - complete tool definitions to register.
   * @returns {Function[]} disposers for the registered definitions.
   */
  function registerToolDefinitions(definitions) {
    const disposers = []
    try {
      for (const definition of definitions) {
        const dispose = ctx.tools.register(definition)
        if (typeof dispose === 'function') disposers.push(dispose)
      }
      return disposers
    } catch (error) {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch {
          // Ignore rollback failures while recovering the previous tools.
        }
      }
      throw error
    }
  }

  function registerTools() {
    const previousDefinitions = toolDefinitions
    disposeTools()
    const nextDefinitions = buildToolDefinitions()
    try {
      toolDisposers = registerToolDefinitions(nextDefinitions)
      toolDefinitions = nextDefinitions
    } catch (error) {
      ctx.logger?.warn?.('today-spend: could not refresh tools; restoring previous definitions', error)
      toolDefinitions = []
      try {
        toolDisposers = registerToolDefinitions(previousDefinitions)
        toolDefinitions = previousDefinitions
      } catch (restoreError) {
        ctx.logger?.warn?.('today-spend: could not restore tools', restoreError)
      }
    }
  }

  controller.attach({
    store,
    sessionQuery: ctx.sessionQuery,
    onApplied: registerTools,
  })

  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTE_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const options = request === undefined ? {} : snapshotOptions(new URL(request.url))
        const snapshot = meta.decorateSnapshot(store.snapshot(Date.now(), { ...options, resolveProject }))
        snapshot.configRevision = controller.revision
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

  ctx.effect(() => ctx.connection.fetch.register({
    path: `${ROUTE_PATH}/config`,
    methods: ['GET', 'PUT'],
    requestBody: 'buffered',
    async fetch(request) {
      const method = typeof request?.method === 'string' ? request.method.toUpperCase() : 'GET'
      if (method === 'GET') {
        try {
          return jsonResponse(controller.payload())
        } catch {
          ctx.logger?.warn?.('today-spend: config read failed')
          return jsonResponse({ error: 'config-unavailable' }, 500)
        }
      }
      if (method !== 'PUT') return jsonResponse({ error: 'method-not-allowed' }, 405)
      const parsed = await readConfigRequest(request)
      if (parsed.error === 'invalid-request') {
        return jsonResponse({ error: 'invalid-request' }, 400)
      }
      let result
      try {
        result = await controller.update(parsed.revision, parsed.overrides)
      } catch {
        ctx.logger?.warn?.('today-spend: config update failed')
        return jsonResponse({ error: 'write-failed' }, 500)
      }
      if (result.ok === true) return jsonResponse(result.payload)
      if (result.error === 'invalid-config') {
        return jsonResponse({ error: 'invalid-config', fields: result.fields }, 400)
      }
      if (result.error === 'revision-conflict') {
        return jsonResponse({ error: 'revision-conflict', revision: result.revision }, 409)
      }
      if (result.error === 'external-change') {
        return jsonResponse({ error: 'external-change' }, 409)
      }
      if (result.error === 'write-failed') {
        return jsonResponse({ error: 'write-failed' }, 500)
      }
      ctx.logger?.warn?.('today-spend: config update failed')
      return jsonResponse({ error: 'write-failed' }, 500)
    },
  }), 'today-spend: config route')

  registerTools()
  ctx.effect(() => () => disposeTools(), 'today-spend: tools')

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
