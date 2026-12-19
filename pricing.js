/**
 * Price table and Beijing-day helpers shared by the Host ledger and handlers.
 *
 * Prices are CNY per million tokens, off-peak, matching the official DeepSeek
 * list price at https://api-docs.deepseek.com/zh-cn/quick_start/pricing/.
 */

import { BUILTIN_HOLIDAYS, BUILTIN_MAKEUP_WORKDAYS } from './holidays.js'

/** Beijing has no daylight saving time, so a fixed offset is exact. */
export const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000
export const DAY_MS = 24 * 60 * 60 * 1000

/** Official off-peak list price (CNY per million tokens); peak is the configured multiplier. */
export const DEFAULT_PRICES = {
  'deepseek-flash': { cacheHit: 0.02, cacheMiss: 1, output: 4 },
  'deepseek-v4-pro': { cacheHit: 0.15, cacheMiss: 4.5, output: 13.5 },
}

/** Retired or alternate model ids that bill as one of the current models. */
export const MODEL_ALIASES = {
  'deepseek-chat': 'deepseek-flash',
  'deepseek-v4-flash': 'deepseek-flash',
  'deepseek-v4-flash-vision-exp': 'deepseek-flash',
  'deepseek-v4.1-flash': 'deepseek-flash',
  'deepseek-v4.1-flash-1017': 'deepseek-flash',
  'deepseek-v4-pro-0813': 'deepseek-v4-pro',
}

const PEAK_MINUTES = [[9 * 60, 12 * 60], [14 * 60, 18 * 60]]
const CALENDAR_LOOKAHEAD_DAYS = 370

/**
 * Beijing wall-clock midnight for one instant.
 * @param {number} time - epoch milliseconds.
 * @returns {number} epoch milliseconds of the containing Beijing day start.
 */
export function startOfBeijingDay(time) {
  return Math.floor((time + BEIJING_OFFSET_MS) / DAY_MS) * DAY_MS - BEIJING_OFFSET_MS
}

/**
 * Beijing calendar date (`YYYY-MM-DD`) of one instant.
 * @param {number} time - epoch milliseconds.
 * @returns {string} the Beijing date.
 */
export function beijingDate(time) {
  return new Date(time + BEIJING_OFFSET_MS).toISOString().slice(0, 10)
}

/**
 * Whether one instant falls in a DeepSeek peak window: Beijing weekdays
 * 09:00–12:00 and 14:00–18:00. Configured holidays are off-peak; configured
 * make-up workdays count as weekdays even on a weekend.
 * @param {number} time - epoch milliseconds.
 * @param {{ holidays?: Set<string>, makeupWorkdays?: Set<string> }} [calendar] - optional day overrides.
 * @returns {boolean} true during a peak window.
 */
export function isPeak(time, calendar = {}) {
  const day = beijingDate(time)
  if (calendar?.holidays?.has?.(day) === true) return false
  const local = new Date(time + BEIJING_OFFSET_MS)
  const weekday = local.getUTCDay()
  const makeup = calendar?.makeupWorkdays?.has?.(day) === true
  if (!makeup && (weekday === 0 || weekday === 6)) return false
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes()
  return PEAK_MINUTES.some(([from, to]) => minutes >= from && minutes < to)
}

/**
 * The next instant at which the peak/off-peak period changes.
 *
 * Used by the panel to say "peak ends in 40 minutes" instead of only showing
 * the current period. Weekends have no peak windows, so the next change may be
 * several days away.
 * @param {number} time - epoch milliseconds.
 * @param {{ holidays?: Set<string>, makeupWorkdays?: Set<string> }} [calendar] - optional day overrides.
 * @returns {{ at: number, period: 'peak' | 'offpeak' }} boundary and the period that starts there.
 */
export function nextPeriodChange(time, calendar = {}) {
  for (let offset = 0; offset < CALENDAR_LOOKAHEAD_DAYS; offset += 1) {
    const dayStart = startOfBeijingDay(time) + offset * DAY_MS
    const day = beijingDate(dayStart)
    const weekday = new Date(dayStart + BEIJING_OFFSET_MS).getUTCDay()
    const holiday = calendar?.holidays?.has?.(day) === true
    const makeup = calendar?.makeupWorkdays?.has?.(day) === true
    if (holiday || (!makeup && (weekday === 0 || weekday === 6))) continue
    for (const [from, to] of PEAK_MINUTES) {
      const start = dayStart + from * 60_000
      const end = dayStart + to * 60_000
      if (time >= start && time < end) return { at: end, period: 'offpeak' }
      if (start > time) return { at: start, period: 'peak' }
    }
  }
  return { at: time + DAY_MS, period: 'offpeak' }
}

/**
 * Whether a value is a real Beijing calendar day written as `YYYY-MM-DD`.
 * @param {unknown} value - candidate day.
 * @returns {boolean} true for an existing day.
 */
export function isCalendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(`${value}T00:00:00+08:00`)
  return Number.isFinite(time) && beijingDate(time) === value
}

/**
 * Turn a configured list of `YYYY-MM-DD` days into a Set, ignoring malformed
 * entries so a typo cannot make the whole calendar wrong.
 * @param {unknown} value - configured day list.
 * @returns {Set<string>} valid days.
 */
function daySet(value) {
  if (!Array.isArray(value)) return new Set()
  return new Set(value.filter(isCalendarDay))
}

/**
 * Resolve the configured price table over the official defaults. A config key
 * may be a bare model id or `provider/model`; missing fields fall back to the
 * bare model (or its alias) and then to zero.
 *
 * Holidays merge as "built-in base, configured overlay": configured holidays
 * become off-peak and remove a built-in make-up workday, configured make-up
 * workdays become peak and remove a built-in holiday. Set
 * `holidayCalendar: false` to use only the configured lists.
 * @param {Record<string, unknown> | undefined} config - raw plugin config.
 * @returns {{
 *   prices: Record<string, { cacheHit: number, cacheMiss: number, cacheWrite: number, output: number }>,
 *   peakMultiplier: number,
 *   holidays: Set<string>,
 *   makeupWorkdays: Set<string>,
 * }}
 */
export function resolvePricing(config) {
  const read = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined)
  const defaults = {}
  for (const [model, price] of Object.entries(DEFAULT_PRICES)) {
    defaults[model] = { ...price, cacheWrite: price.cacheMiss }
  }
  const resolveOverride = (price, base) => ({
    cacheHit: read(price.cacheHit) ?? read(base.cacheHit) ?? 0,
    cacheMiss: read(price.cacheMiss) ?? read(base.cacheMiss) ?? 0,
    cacheWrite: read(price.cacheWrite) ?? read(price.cacheMiss) ?? read(base.cacheWrite) ?? read(base.cacheMiss) ?? 0,
    output: read(price.output) ?? read(base.output) ?? 0,
  })
  const prices = {}
  for (const [model, price] of Object.entries(defaults)) prices[model] = { ...price }
  const overrides = config?.prices
  if (overrides !== null && typeof overrides === 'object' && !Array.isArray(overrides)) {
    const entries = Object.entries(overrides)
      .filter(([, price]) => price !== null && typeof price === 'object' && !Array.isArray(price))
    // Phase 1: bare model ids and aliases derive only from the built-in table,
    // never from another override in the same batch, so key order is irrelevant.
    for (const [key, price] of entries) {
      if (key.includes('/')) continue
      const direct = defaults[key]
      const alias = MODEL_ALIASES[key]
      const base = direct ?? (alias !== undefined ? defaults[alias] : undefined) ?? {}
      prices[key] = resolveOverride(price, base)
    }
    // Phase 2: provider-qualified keys inherit the finalized bare model price.
    for (const [key, price] of entries) {
      const slash = key.indexOf('/')
      if (slash < 0) continue
      const modelPart = key.slice(slash + 1)
      const alias = MODEL_ALIASES[modelPart]
      const base = prices[modelPart] ?? (alias !== undefined ? prices[alias] : undefined) ?? {}
      prices[key] = resolveOverride(price, base)
    }
  }
  const builtin = config?.holidayCalendar !== false
  const holidays = daySet(builtin ? BUILTIN_HOLIDAYS : [])
  const makeupWorkdays = daySet(builtin ? BUILTIN_MAKEUP_WORKDAYS : [])
  for (const day of daySet(config?.holidays)) {
    holidays.add(day)
    makeupWorkdays.delete(day)
  }
  for (const day of daySet(config?.makeupWorkdays)) {
    makeupWorkdays.add(day)
    holidays.delete(day)
  }
  const multiplier = config?.peakMultiplier
  return {
    prices,
    peakMultiplier: typeof multiplier === 'number' && Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 2,
    holidays,
    makeupWorkdays,
  }
}

/**
 * Resolve one model route's price. `provider/model` wins over a bare model id;
 * a bare model id wins over an alias.
 * @param {Record<string, object>} prices - resolved price table.
 * @param {string} provider - provider id.
 * @param {string} model - provider model id.
 * @returns {object | undefined} the price, or undefined when unpriced.
 */
export function priceFor(prices, provider, model) {
  if (typeof provider === 'string' && provider.length > 0) {
    const qualified = prices[`${provider}/${model}`]
    if (qualified !== undefined) return qualified
  }
  if (prices[model] !== undefined) return prices[model]
  const alias = MODEL_ALIASES[model]
  if (alias === undefined) return undefined
  if (typeof provider === 'string' && provider.length > 0) {
    const qualifiedAlias = prices[`${provider}/${alias}`]
    if (qualifiedAlias !== undefined) return qualifiedAlias
  }
  return prices[alias]
}
