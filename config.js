/**
 * Plugin configuration: defaults, strict validation for panel settings, loose
 * validation for patch config, layered resolution, and the profile-scoped
 * JSON settings file.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { isCalendarDay } from './pricing.js'

export const CONFIG_KEYS = Object.freeze([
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
])

const CONFIG_KEY_SET = new Set(CONFIG_KEYS)
const PRICE_FIELDS = Object.freeze(['cacheHit', 'cacheMiss', 'cacheWrite', 'output'])
const PRICE_FIELD_SET = new Set(PRICE_FIELDS)
const PROJECT_BUDGET_FIELDS = Object.freeze(['dailyCNY', 'monthlyCNY'])
const PROJECT_BUDGET_FIELD_SET = new Set(PROJECT_BUDGET_FIELDS)
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const PROJECT_KEY_PATTERN = /^[0-9a-f]{12}$/
const MAX_DATE_ITEMS = 1000
const MAX_PRICE_KEYS = 100
const MAX_PRICE_KEY_LENGTH = 128
const MAX_PROJECT_BUDGET_KEYS = 100
const MAX_INVALID_BACKUPS = 5
const CONFIG_VERSION = 1

const DEFAULTS = Object.freeze({
  dailyBudgetCNY: 5,
  monthlyBudgetCNY: 100,
  historyDays: 35,
  peakMultiplier: 2,
  holidayCalendar: true,
  holidays: [],
  makeupWorkdays: [],
  prices: {},
  budgetWarnRatio: 0.8,
  anomalyAlerts: true,
  anomalyMultiplier: 3,
  anomalyMinCNY: 1,
  anomalyLookbackDays: 7,
  forecastAlerts: false,
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '08:00',
  projectBudgets: {},
})

const writeChains = new Map()
let temporaryCounter = 0

/**
 * Whether a value is a plain object (not null, array, or custom prototype).
 * @param {unknown} value - candidate.
 * @returns {boolean} true for plain objects.
 */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Clone plain configuration values without sharing arrays or objects.
 * @param {unknown} value - canonical value.
 * @returns {unknown} deep copy.
 */
function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue)
  if (isPlainObject(value)) {
    const out = {}
    for (const key of Object.keys(value)) out[key] = cloneValue(value[key])
    return out
  }
  return value
}

/** @returns {Record<string, unknown>} canonical built-in defaults. */
export function defaultConfig() {
  return cloneValue(DEFAULTS)
}

/** @param {number} value - number. @returns {number} normalized zero. */
function normalizedNumber(value) {
  return value === 0 ? 0 : value
}

/**
 * Validate and canonicalize one config field with strict rules (used by the
 * settings API and the settings file).
 * @param {string} key - one of CONFIG_KEYS.
 * @param {unknown} value - candidate value.
 * @returns {{ ok: true, value: unknown } | { ok: false, code: string }} result.
 */
export function validateField(key, value) {
  if (!CONFIG_KEY_SET.has(key)) return { ok: false, code: 'unknown-key' }
  switch (key) {
    case 'dailyBudgetCNY':
    case 'monthlyBudgetCNY':
    case 'anomalyMinCNY': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, code: 'type' }
      if (value < 0) return { ok: false, code: 'range' }
      return { ok: true, value: normalizedNumber(value) }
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
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return { ok: false, code: 'format' }
      return { ok: true, value }
    }
    case 'holidays':
    case 'makeupWorkdays': {
      if (!Array.isArray(value)) return { ok: false, code: 'type' }
      if (value.length > MAX_DATE_ITEMS) return { ok: false, code: 'too-many' }
      for (const item of value) {
        if (!isCalendarDay(item)) return { ok: false, code: 'format' }
      }
      return { ok: true, value: [...new Set(value)].sort() }
    }
    case 'prices': {
      if (!isPlainObject(value)) return { ok: false, code: 'type' }
      const keys = Object.keys(value)
      if (keys.length > MAX_PRICE_KEYS) return { ok: false, code: 'too-many' }
      const normalized = {}
      for (const modelKey of keys) {
        if (typeof modelKey !== 'string'
          || modelKey.length === 0
          || modelKey.length > MAX_PRICE_KEY_LENGTH
          || /[\u0000-\u001f\u007f]/.test(modelKey)
          || DANGEROUS_KEYS.has(modelKey)) {
          return { ok: false, code: 'format' }
        }
        const price = value[modelKey]
        if (!isPlainObject(price)) return { ok: false, code: 'type' }
        const entry = {}
        for (const field of Object.keys(price)) {
          if (!PRICE_FIELD_SET.has(field)) return { ok: false, code: 'unknown-field' }
          const amount = price[field]
          if (typeof amount !== 'number' || !Number.isFinite(amount)) return { ok: false, code: 'type' }
          if (amount < 0) return { ok: false, code: 'range' }
          entry[field] = normalizedNumber(amount)
        }
        normalized[modelKey] = entry
      }
      return { ok: true, value: normalized }
    }
    case 'projectBudgets': {
      if (!isPlainObject(value)) return { ok: false, code: 'type' }
      const keys = Object.keys(value)
      if (keys.length > MAX_PROJECT_BUDGET_KEYS) return { ok: false, code: 'too-many' }
      const normalized = {}
      for (const projectKey of keys) {
        if (typeof projectKey !== 'string'
          || !PROJECT_KEY_PATTERN.test(projectKey)
          || DANGEROUS_KEYS.has(projectKey)) {
          return { ok: false, code: 'format' }
        }
        const budget = value[projectKey]
        if (!isPlainObject(budget)) return { ok: false, code: 'type' }
        const entry = {}
        for (const field of Object.keys(budget)) {
          if (!PROJECT_BUDGET_FIELD_SET.has(field)) return { ok: false, code: 'unknown-field' }
          const amount = budget[field]
          if (typeof amount !== 'number' || !Number.isFinite(amount)) return { ok: false, code: 'type' }
          if (amount < 0) return { ok: false, code: 'range' }
          entry[field] = normalizedNumber(amount)
        }
        if (Object.keys(entry).length > 0) normalized[projectKey] = entry
      }
      return { ok: true, value: normalized }
    }
    default:
      return { ok: false, code: 'unknown-key' }
  }
}

/**
 * Loose validation for one layer of configuration. In patch mode it mirrors
 * the pre-v2.5.0 fallback behavior (invalid fields are dropped and happen to
 * resolve to defaults, budgets accept null as 0, historyDays is clamped).
 * In strict mode every field is validated with `validateField`.
 * @param {unknown} raw - raw layer.
 * @param {{ strict?: boolean }} [options] - validation mode.
 * @returns {{ values: Record<string, unknown>, warnings: Array<{ key: string, code: string }> }} cleaned layer.
 */
export function sanitizeLayer(raw, options = {}) {
  const strict = options.strict === true
  const values = {}
  const warnings = []
  const seenWarnings = new Set()
  const warn = (key, code) => {
    const id = `${key}\u0000${code}`
    if (seenWarnings.has(id)) return
    seenWarnings.add(id)
    warnings.push({ key, code })
  }
  if (raw === undefined || raw === null) return { values, warnings }
  if (!isPlainObject(raw)) {
    warn('config', 'type')
    return { values, warnings }
  }
  const keys = Object.keys(raw)
  for (const key of keys) {
    if (DANGEROUS_KEYS.has(key)) {
      warn('config', 'unknown-key')
      continue
    }
    if (!CONFIG_KEY_SET.has(key)) {
      warn(safeWarningKey(key), 'unknown-key')
      continue
    }
    const value = raw[key]
    if (strict) {
      const checked = validateField(key, value)
      if (checked.ok) values[key] = checked.value
      else warn(key, checked.code)
      continue
    }
    // Patch layer: preserve v2.4.0 parsing semantics.
    switch (key) {
      case 'dailyBudgetCNY':
      case 'monthlyBudgetCNY': {
        if (value === null || value === 0) {
          values[key] = 0
        } else if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          values[key] = normalizedNumber(value)
        } else {
          const checked = validateField(key, value)
          warn(key, checked.ok ? 'type' : checked.code)
        }
        break
      }
      case 'historyDays': {
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          values[key] = Math.min(365, Math.max(31, Math.floor(value)))
        } else {
          warn(key, 'type')
        }
        break
      }
      case 'peakMultiplier': {
        const checked = validateField(key, value)
        if (checked.ok) values[key] = checked.value
        else warn(key, checked.code)
        break
      }
      case 'holidayCalendar':
      case 'anomalyAlerts':
      case 'forecastAlerts':
      case 'quietHoursEnabled': {
        if (typeof value !== 'boolean') {
          warn(key, 'type')
        } else {
          values[key] = value
        }
        break
      }
      case 'budgetWarnRatio':
      case 'anomalyMultiplier':
      case 'anomalyMinCNY':
      case 'anomalyLookbackDays':
      case 'quietHoursStart':
      case 'quietHoursEnd': {
        const checked = validateField(key, value)
        if (checked.ok) values[key] = checked.value
        else warn(key, checked.code)
        break
      }
      case 'holidays':
      case 'makeupWorkdays': {
        if (!Array.isArray(value)) {
          warn(key, 'type')
          break
        }
        const valid = []
        let invalid = false
        for (const item of value) {
          if (isCalendarDay(item)) valid.push(item)
          else invalid = true
        }
        if (invalid) warn(key, 'format')
        if (valid.length > 0) values[key] = [...new Set(valid)]
        break
      }
      case 'prices': {
        if (!isPlainObject(value)) {
          warn(key, 'type')
          break
        }
        const sanitized = {}
        for (const modelKey of Object.keys(value)) {
          if (DANGEROUS_KEYS.has(modelKey)) {
            warn(key, 'format')
            continue
          }
          const price = value[modelKey]
          if (!isPlainObject(price)) {
            warn(key, 'type')
            continue
          }
          const entry = {}
          for (const field of Object.keys(price)) {
            if (!PRICE_FIELD_SET.has(field)) {
              warn(key, 'unknown-field')
              continue
            }
            const amount = price[field]
            if (typeof amount !== 'number' || !Number.isFinite(amount)) {
              warn(key, 'type')
              continue
            }
            if (amount < 0) {
              warn(key, 'range')
              continue
            }
            entry[field] = normalizedNumber(amount)
          }
          sanitized[modelKey] = entry
        }
        values[key] = sanitized
        break
      }
      case 'projectBudgets': {
        if (!isPlainObject(value)) {
          warn(key, 'type')
          break
        }
        const sanitized = {}
        for (const projectKey of Object.keys(value)) {
          if (typeof projectKey !== 'string'
            || !PROJECT_KEY_PATTERN.test(projectKey)
            || DANGEROUS_KEYS.has(projectKey)) {
            warn(key, 'format')
            continue
          }
          const budget = value[projectKey]
          if (!isPlainObject(budget)) {
            warn(key, 'type')
            continue
          }
          const entry = {}
          for (const field of Object.keys(budget)) {
            if (!PROJECT_BUDGET_FIELD_SET.has(field)) {
              warn(key, 'unknown-field')
              continue
            }
            const amount = budget[field]
            if (typeof amount !== 'number' || !Number.isFinite(amount)) {
              warn(key, 'type')
              continue
            }
            if (amount < 0) {
              warn(key, 'range')
              continue
            }
            entry[field] = normalizedNumber(amount)
          }
          if (Object.keys(entry).length > 0) sanitized[projectKey] = entry
        }
        values[key] = sanitized
        break
      }
      default:
        break
    }
  }
  return { values, warnings }
}

/** @param {string} key - raw warning key. @returns {string} safe key. */
function safeWarningKey(key) {
  if (typeof key !== 'string' || key.length === 0 || key.length > 64 || /[\u0000-\u001f\u007f]/.test(key)) {
    return 'config'
  }
  return key
}

/**
 * Merge built-in defaults, patch config, and panel overrides field by field.
 * Objects/arrays are replaced as whole top-level fields, never deep-merged.
 * @param {{ defaults?: Record<string, unknown>, patch?: unknown, overrides?: unknown }} [input] - layers.
 * @returns {{
 *   effective: Record<string, unknown>,
 *   inherited: Record<string, unknown>,
 *   sources: Record<string, string>,
 *   warnings: Array<{ key: string, code: string, source: 'patch' | 'file' }>,
 * }} resolved configuration.
 */
export function resolveConfig(input = {}) {
  const base = defaultConfig()
  const providedDefaults = isPlainObject(input.defaults) ? input.defaults : {}
  for (const key of CONFIG_KEYS) {
    if (Object.hasOwn(providedDefaults, key)) base[key] = cloneValue(providedDefaults[key])
  }
  const patch = sanitizeLayer(input.patch ?? {}, { strict: false })
  const overrides = sanitizeLayer(input.overrides ?? {}, { strict: true })
  const effective = {}
  const inherited = {}
  const sources = {}
  const warnings = []
  for (const item of patch.warnings) warnings.push({ ...item, source: 'patch' })
  for (const item of overrides.warnings) warnings.push({ ...item, source: 'file' })
  for (const key of CONFIG_KEYS) {
    if (Object.hasOwn(patch.values, key)) {
      inherited[key] = cloneValue(patch.values[key])
      sources[key] = Object.hasOwn(overrides.values, key) ? 'settings' : 'patch'
    } else {
      inherited[key] = cloneValue(base[key])
      sources[key] = Object.hasOwn(overrides.values, key) ? 'settings' : 'default'
    }
    effective[key] = Object.hasOwn(overrides.values, key)
      ? cloneValue(overrides.values[key])
      : cloneValue(inherited[key])
  }
  return { effective, inherited, sources, warnings }
}

/**
 * Hash the current contents of a settings file for external-change detection.
 * @param {string} filePath - config path.
 * @returns {Promise<string>} `missing` or a content digest.
 */
export async function readConfigDigest(filePath) {
  try {
    const text = await fs.readFile(filePath, 'utf8')
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
  } catch (error) {
    if (error?.code === 'ENOENT') return 'missing'
    return `error:${error?.code ?? 'unknown'}`
  }
}

/**
 * Remove older invalid-config copies, keeping only the newest five that match
 * this exact config file's `<file>.invalid.<timestamp>.bak` naming pattern.
 * @param {string} filePath - config path.
 * @returns {Promise<void>}
 */
async function pruneInvalidBackups(filePath) {
  const dir = path.dirname(filePath)
  const base = path.basename(filePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`^${base}\\.invalid\\.(\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z)\\.bak$`)
  let entries
  try {
    entries = await fs.readdir(dir)
  } catch {
    return
  }
  const candidates = []
  for (const name of entries) {
    const match = pattern.exec(name)
    if (match !== null) candidates.push({ name, stamp: match[1] })
  }
  if (candidates.length <= MAX_INVALID_BACKUPS) return
  candidates.sort((a, b) => b.stamp.localeCompare(a.stamp) || b.name.localeCompare(a.name))
  for (const item of candidates.slice(MAX_INVALID_BACKUPS)) {
    await fs.rm(path.join(dir, item.name), { force: true }).catch(() => {})
  }
}

/**
 * Copy a structurally invalid settings file aside before falling back.
 * @param {string} filePath - config path.
 * @returns {Promise<void>}
 */
async function preserveInvalidFile(filePath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const target = `${filePath}.invalid.${stamp}.bak`
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
    await fs.copyFile(filePath, target)
    await fs.chmod(target, 0o600).catch(() => {})
  } catch {
    // Preserving a copy is best effort; startup still must not fail.
  }
  await pruneInvalidBackups(filePath)
}

/**
 * Read the panel settings file. Missing files are empty overrides; corrupt or
 * unsupported files are copied aside and treated as empty; individual invalid
 * fields are dropped with warnings and never throw.
 * @param {string} filePath - config path.
 * @returns {Promise<{ revision: number, overrides: Record<string, unknown>, warnings: Array<{ key: string, code: string }>, digest: string }>} loaded state.
 */
export async function readConfigFile(filePath) {
  let text
  try {
    text = await fs.readFile(filePath, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { revision: 0, overrides: {}, warnings: [], digest: 'missing' }
    }
    return {
      revision: 0,
      overrides: {},
      warnings: [{ key: 'config', code: 'type' }],
      digest: `error:${error?.code ?? 'unknown'}`,
    }
  }
  const digest = crypto.createHash('sha256').update(text, 'utf8').digest('hex')
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    await preserveInvalidFile(filePath)
    return { revision: 0, overrides: {}, warnings: [{ key: 'config', code: 'format' }], digest }
  }
  if (!isPlainObject(parsed) || parsed.version !== CONFIG_VERSION || !isPlainObject(parsed.overrides)) {
    await preserveInvalidFile(filePath)
    return { revision: 0, overrides: {}, warnings: [{ key: 'config', code: 'format' }], digest }
  }
  const revision = Number.isSafeInteger(parsed.revision) && parsed.revision >= 0 ? parsed.revision : 0
  const overrides = {}
  const warnings = []
  for (const key of Object.keys(parsed.overrides)) {
    if (DANGEROUS_KEYS.has(key)) {
      warnings.push({ key: 'config', code: 'unknown-key' })
      continue
    }
    if (!CONFIG_KEY_SET.has(key)) {
      warnings.push({ key: safeWarningKey(key), code: 'unknown-key' })
      continue
    }
    const checked = validateField(key, parsed.overrides[key])
    if (checked.ok) overrides[key] = checked.value
    else warnings.push({ key, code: checked.code })
  }
  return { revision, overrides, warnings, digest }
}

/**
 * Atomically write the settings file (temporary file → fsync → rename).
 * Writes to the same path are serialized through an internal promise chain.
 * @param {string} filePath - config path.
 * @param {{ revision: number, overrides: Record<string, unknown>, updatedAt?: string }} state - canonical state.
 * @returns {Promise<{ version: number, revision: number, updatedAt: string, overrides: Record<string, unknown> }>} written state.
 */
export async function writeConfigFile(filePath, state) {
  const written = {
    version: CONFIG_VERSION,
    revision: Number.isSafeInteger(state?.revision) && state.revision >= 0 ? state.revision : 0,
    updatedAt: typeof state?.updatedAt === 'string' ? state.updatedAt : new Date().toISOString(),
    overrides: cloneValue(isPlainObject(state?.overrides) ? state.overrides : {}),
  }
  const text = JSON.stringify(written)
  const run = async () => {
    await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
    temporaryCounter += 1
    const temporary = `${filePath}.${process.pid}.${Date.now()}.${temporaryCounter}.tmp`
    let handle
    try {
      handle = await fs.open(temporary, 'w', 0o600)
      await handle.writeFile(text, { encoding: 'utf8' })
      await handle.sync()
      await handle.close()
      handle = undefined
      await fs.rename(temporary, filePath)
    } catch (error) {
      if (handle !== undefined) {
        try {
          await handle.close()
        } catch {
          // Ignore close failures while cleaning up.
        }
      }
      await fs.rm(temporary, { force: true }).catch(() => {})
      throw error
    }
    return written
  }
  const previous = writeChains.get(filePath) ?? Promise.resolve()
  const current = previous.then(run, run)
  const stored = current.catch(() => {})
  writeChains.set(filePath, stored)
  try {
    return await current
  } finally {
    if (writeChains.get(filePath) === stored) writeChains.delete(filePath)
  }
}
