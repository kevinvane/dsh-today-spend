/**
 * Persistent usage ledger for the today-spend bundle.
 *
 * Two sources feed the same day buckets:
 * - session logs (`assistant/message` and `compaction/summary` events), which
 *   are durable and are backfilled plus followed through `session/event`;
 * - live model calls made outside session logs (auto-review, session title,
 *   timeline reports, ...), captured from the `llm/stream` waterfall.
 *
 * The ledger stores tokens split by Beijing day, provider/model, purpose, and
 * peak/off-peak period, so prices can be re-applied without rescanning logs.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  DAY_MS,
  beijingDate,
  isPeak,
  nextPeriodChange,
  priceFor,
  startOfBeijingDay,
} from './pricing.js'

const LEDGER_VERSION = 2
export const LOGGED_PURPOSES = new Set(['assistant', 'compaction'])
const PERSIST_DEBOUNCE_MS = 400
const SCAN_CONCURRENCY = 4
const SCAN_CALL_TIMEOUT_MS = 15_000
const SCAN_INTERVAL_MS = 10 * 60 * 1000
const BACKUP_GENERATIONS = 5
const BACKUP_TIMESTAMP_KEEP = 10
const TOP_SESSIONS = 5
const PROJECT_KEY = /^[0-9a-f]{12}$/

/**
 * Run one async mapper over items with bounded concurrency.
 * @template T, R
 * @param {readonly T[]} items - input items.
 * @param {number} limit - maximum concurrent calls.
 * @param {(item: T) => Promise<R>} mapper - per-item work.
 * @returns {Promise<R[]>} results in input order.
 */
async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      results[index] = await mapper(items[index])
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * Wait for one session-query call with a timeout and an optional scan abort
 * signal. The Host's `readSession()` has no cancellation parameter, so the
 * guard must settle the wait even when the underlying promise never settles.
 * @template T
 * @param {() => T | Promise<T>} start - starts the host call.
 * @param {AbortSignal | undefined} signal - scan cancellation signal.
 * @param {number} timeoutMs - per-call timeout; 0 disables the timeout.
 * @returns {Promise<T>} the host result, or rejects on timeout/abort/failure.
 */
function callWithScanGuard(start, signal, timeoutMs) {
  if (signal?.aborted) return Promise.reject(new Error('session scan aborted'))
  let timer
  let onAbort
  const guard = new Promise((_, reject) => {
    if (signal !== undefined) {
      onAbort = () => reject(new Error('session scan aborted'))
      signal.addEventListener('abort', onAbort, { once: true })
    }
    if (timeoutMs > 0) {
      timer = setTimeout(() => reject(new Error('session query timed out')), timeoutMs)
    }
  })
  const call = Promise.resolve().then(start)
  return Promise.race([call, guard]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
    if (signal !== undefined && onAbort !== undefined) signal.removeEventListener('abort', onAbort)
  })
}

/** @param {unknown} value - candidate count. @returns {number} non-negative finite count. */
function count(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** @param {unknown} value - candidate text. @returns {string} non-empty text or `unknown`. */
function label(value) {
  return typeof value === 'string' && value.length > 0 ? value : 'unknown'
}

/** @param {number} value - raw amount. @returns {number} amount rounded to six decimals. */
function round6(value) {
  return Math.round(value * 1_000_000) / 1_000_000
}

/**
 * Validate one `YYYY-MM-DD` Beijing calendar day.
 * @param {unknown} value - candidate day.
 * @returns {string | undefined} the day, or undefined when malformed.
 */
function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const time = Date.parse(`${value}T00:00:00+08:00`)
  return Number.isFinite(time) && beijingDate(time) === value ? value : undefined
}

/**
 * Validate the optional persisted last-call record. Malformed records degrade
 * to null so an older or hand-edited ledger still loads.
 * @param {unknown} value - candidate last call.
 * @returns {object | null} normalized record, or null when absent/invalid.
 */
function parseLastCall(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  if (!Number.isFinite(value.time)) return null
  if (typeof value.provider !== 'string' || value.provider.length === 0) return null
  if (typeof value.model !== 'string' || value.model.length === 0) return null
  if (typeof value.purpose !== 'string' || value.purpose.length === 0) return null
  if (typeof value.peak !== 'boolean') return null
  const fields = ['tokens', 'inputTokens', 'cacheHitTokens', 'cacheWriteTokens', 'outputTokens']
  for (const field of fields) {
    if (typeof value[field] !== 'number' || !Number.isFinite(value[field]) || value[field] < 0) return null
  }
  const record = {
    time: value.time,
    provider: value.provider,
    model: value.model,
    purpose: value.purpose,
    peak: value.peak,
    tokens: value.tokens,
    inputTokens: value.inputTokens,
    cacheHitTokens: value.cacheHitTokens,
    cacheWriteTokens: value.cacheWriteTokens,
    outputTokens: value.outputTokens,
  }
  if (typeof value.sessionId === 'string' && value.sessionId.length > 0) record.sessionId = value.sessionId
  return record
}

/**
 * Fill the metadata fields v1 buckets did not persist. The token totals stay
 * untouched; the purpose marks them as session-derived so a later rebuild can
 * replace them instead of double counting.
 * @param {object} days - v1 day map.
 * @returns {boolean} whether any bucket changed.
 */
function normalizeLegacyBuckets(days) {
  let changed = false
  for (const entry of Object.values(days)) {
    if (entry === null || typeof entry !== 'object') continue
    const buckets = entry.buckets
    if (buckets === null || typeof buckets !== 'object') continue
    for (const bucket of Object.values(buckets)) {
      if (bucket === null || typeof bucket !== 'object') continue
      if (typeof bucket.purpose !== 'string' || bucket.purpose.length === 0) {
        bucket.purpose = 'assistant'
        changed = true
      }
      if (typeof bucket.peak !== 'boolean') {
        bucket.peak = false
        changed = true
      }
    }
  }
  return changed
}

/** @param {number} historyDays - configured history length. @param {number} now - current time. */
function emptyData(historyDays, now) {
  return {
    version: LEDGER_VERSION,
    liveSince: now,
    historyDays,
    updatedAt: now,
    days: {},
    cursors: {},
    lastCall: null,
  }
}

const DEFAULT_ALERTS = {
  budgetWarnRatio: 0.8,
  anomaly: { enabled: true, multiplier: 3, minCNY: 1, lookbackDays: 7 },
  forecast: { enabled: false },
  quietHours: { enabled: false, start: '22:00', end: '08:00' },
}

export class LedgerStore {
  /**
   * @param {{ ctx: object, pricing: { prices: Record<string, object>, peakMultiplier: number }, historyDays: number, dailyBudgetCNY: number, monthlyBudgetCNY: number, projectBudgets?: Record<string, object>, alerts?: object, filePath: string, scanTimeoutMs?: number }} options - ledger dependencies.
   */
  constructor(options) {
    this.ctx = options.ctx
    this.pricing = options.pricing
    this.historyDays = options.historyDays
    this.dailyBudgetCNY = options.dailyBudgetCNY
    this.monthlyBudgetCNY = options.monthlyBudgetCNY
    this.projectBudgets = options.projectBudgets !== null
      && typeof options.projectBudgets === 'object'
      && !Array.isArray(options.projectBudgets)
      ? options.projectBudgets
      : {}
    this.alerts = options.alerts ?? DEFAULT_ALERTS
    this.filePath = options.filePath
    this.logger = options.ctx?.logger
    this.data = emptyData(this.historyDays, Date.now())
    this.lastScanFailed = 0
    this.lastScanAt = 0
    this.scanInFlight = false
    this.scanPromise = null
    this.scanAbort = null
    this.scanPending = false
    this.scanTimer = null
    this.scanTimeoutMs = Number.isFinite(options.scanTimeoutMs) && options.scanTimeoutMs > 0
      ? options.scanTimeoutMs
      : SCAN_CALL_TIMEOUT_MS
    this.restoredFrom = null
    this.scanning = false
    this.scanBuffer = []
    this.restoring = false
    this.restoreBuffer = []
    this.restorePending = 0
    this.restoreChain = Promise.resolve()
    this.dataEpoch = 0
    this.dirty = false
    this.dirtyRevision = 0
    this.persistedRevision = 0
    this.persistTimer = null
    this.persistPromise = null
    this.writeChain = Promise.resolve()
    this.disposed = false
    this.stopping = false
    this.readOnly = false
  }

  /**
   * Load the ledger, preserving live-only calls. A missing, invalid, or older
   * ledger starts empty; an unreadable one is moved aside, or runs read-only
   * when it cannot be moved. Increasing `historyDays` rebuilds the
   * session-derived part while keeping live-only calls.
   * @returns {Promise<void>}
   */
  async load() {
    this.readOnly = false
    this.restoredFrom = null
    await this.pruneTimestampedBackups()
    let text
    try {
      text = await fs.readFile(this.filePath, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') {
        this.data = emptyData(this.historyDays, Date.now())
        return
      }
      this.logger?.warn?.('today-spend: ledger read failed', error)
      const preserved = await this.preserveFile('read-failed')
      if (preserved === null) {
        this.readOnly = true
        this.logger?.warn?.('today-spend: ledger is unreadable; running read-only to avoid overwriting it')
      }
      this.data = emptyData(this.historyDays, Date.now())
      return
    }

    const loaded = this.parseLedger(text)
    if (loaded.data !== undefined) {
      this.adopt(loaded.data)
      // Keep the last readable ledger next to the live one. A later corrupt write
      // then has something to fall back to without rescanning every session.
      await this.rotateBackup()
      return
    }

    await this.preserve(text, loaded.reason)
    this.logger?.warn?.(`today-spend: ledger is not usable (${loaded.reason}); trying backups`)
    const restored = await this.restoreFromBackup()
    if (restored !== null) {
      this.adopt(restored.data)
      this.restoredFrom = restored.path
      this.logger?.warn?.(`today-spend: restored ledger from ${restored.path}`)
      this.markDirty()
      await this.persist()
      return
    }
    this.logger?.warn?.('today-spend: no usable ledger backup; starting empty')
    this.data = emptyData(this.historyDays, Date.now())
  }

  /**
   * Decode one ledger file. The caller keeps the original text so an unusable
   * file can be preserved before any fallback is attempted.
   * @param {string} text - raw ledger contents.
   * @returns {{ data: object } | { reason: string }} a usable ledger or a reason.
   */
  parseLedger(text) {
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch {
      return { reason: 'invalid-json' }
    }
    const migrated = this.migrate(parsed)
    if (migrated === null
      || migrated.days === null || typeof migrated.days !== 'object'
      || migrated.cursors === null || typeof migrated.cursors !== 'object') {
      return { reason: `unsupported-${parsed?.version ?? 'unknown'}` }
    }
    return {
      data: {
        version: LEDGER_VERSION,
        liveSince: Number.isFinite(migrated.liveSince) ? migrated.liveSince : Date.now(),
        historyDays: Number.isFinite(migrated.historyDays) ? migrated.historyDays : this.historyDays,
        updatedAt: Number.isFinite(migrated.updatedAt) ? migrated.updatedAt : Date.now(),
        days: migrated.days,
        cursors: migrated.cursors,
        lastCall: parseLastCall(migrated.lastCall),
      },
    }
  }

  /**
   * Install one decoded ledger and apply the configured history window.
   * @param {object} data - normalized version-2 ledger.
   */
  adopt(data) {
    this.dataEpoch += 1
    if (data.lastCall === undefined) data.lastCall = null
    this.data = data
    if (this.historyDays > this.data.historyDays) this.clearLogged()
    this.data.historyDays = this.historyDays
    if (this.trim(Date.now())) this.markDirty()
  }

  /**
   * Apply already-validated configuration while the store is running.
   * Pricing, budgets and alerts take effect on the next snapshot without a
   * rescan. Growing the history window invalidates in-flight scans, rebuilds
   * session-derived buckets while preserving live-only calls, and persists;
   * shrinking trims immediately. Calendar overrides only affect future writes.
   * @param {{ pricing: object, historyDays: number, dailyBudgetCNY: number, monthlyBudgetCNY: number, projectBudgets: Record<string, object>, alerts: object }} options - effective settings.
   */
  reconfigure(options) {
    if (options.pricing !== undefined) this.pricing = options.pricing
    if (options.alerts !== undefined) this.alerts = options.alerts
    if (options.dailyBudgetCNY !== undefined) this.dailyBudgetCNY = options.dailyBudgetCNY
    if (options.monthlyBudgetCNY !== undefined) this.monthlyBudgetCNY = options.monthlyBudgetCNY
    if (options.projectBudgets !== undefined) this.projectBudgets = options.projectBudgets
    const nextHistoryDays = options.historyDays ?? this.historyDays
    if (nextHistoryDays === this.historyDays) return
    const previousHistoryDays = this.historyDays
    const now = Date.now()
    if (nextHistoryDays > previousHistoryDays) {
      this.dataEpoch += 1
      this.clearLogged()
      this.historyDays = nextHistoryDays
      this.data.historyDays = nextHistoryDays
      this.trim(now)
      this.markDirty()
      void this.persist()
      return
    }
    this.historyDays = nextHistoryDays
    this.data.historyDays = nextHistoryDays
    if (this.trim(now)) this.markDirty()
    this.markDirty()
  }

  /** @returns {string[]} session ids seen in cursors or per-session usage. */
  knownSessionIds() {
    const ids = new Set(Object.keys(this.data.cursors ?? {}))
    for (const entry of Object.values(this.data.days ?? {})) {
      for (const bucket of Object.values(entry?.buckets ?? {})) {
        for (const id of Object.keys(bucket?.sessionUsage ?? {})) ids.add(id)
      }
    }
    return [...ids]
  }

  /**
   * Session ids that still have usage in the retained ledger. A cursor for
   * such a session cannot be dropped safely: a later scan would replay its
   * events from the start and count the retained usage twice.
   * @returns {Set<string>} session ids referenced by any retained bucket.
   */
  retainedSessionIds() {
    const ids = new Set()
    for (const entry of Object.values(this.data.days ?? {})) {
      for (const bucket of Object.values(entry?.buckets ?? {})) {
        if (bucket === null || typeof bucket !== 'object') continue
        if (bucket.sessionUsage !== null && typeof bucket.sessionUsage === 'object') {
          for (const id of Object.keys(bucket.sessionUsage)) ids.add(id)
        }
        const sessions = bucket.sessions
        if (Array.isArray(sessions)) {
          for (const id of sessions) if (typeof id === 'string' && id.length > 0) ids.add(id)
        } else if (sessions !== null && typeof sessions === 'object') {
          for (const id of Object.keys(sessions)) ids.add(id)
        }
      }
    }
    return ids
  }

  /**
   * Resolve a rolling backup generation to its file path. Only `bak` and
   * `bak.1` … `bak.4` are accepted; callers never supply a path.
   * @param {string} generation - backup generation id.
   * @returns {string | null} absolute path, or null when not allowed.
   */
  backupPath(generation) {
    if (typeof generation !== 'string') return null
    if (generation === 'bak') return `${this.filePath}.bak`
    const match = /^bak\.([1-9]\d*)$/.exec(generation)
    if (match === null) return null
    const index = Number(match[1])
    return index >= 1 && index < BACKUP_GENERATIONS ? `${this.filePath}.bak.${index}` : null
  }

  /**
   * Describe the rolling backups that currently exist.
   * @returns {Promise<Array<{ generation: string, at: number, size: number, valid: boolean, days: number }>>} newest first.
   */
  async listBackups() {
    const items = []
    for (let index = 0; index < BACKUP_GENERATIONS; index += 1) {
      const generation = index === 0 ? 'bak' : `bak.${index}`
      const file = this.backupPath(generation)
      let stat
      try {
        stat = await fs.stat(file)
      } catch {
        continue
      }
      let valid = false
      let days = 0
      try {
        const loaded = this.parseLedger(await fs.readFile(file, 'utf8'))
        if (loaded.data !== undefined) {
          valid = true
          days = Object.keys(loaded.data.days).length
        }
      } catch {
        // An unreadable backup is listed but cannot be restored.
      }
      items.push({ generation, at: stat.mtimeMs, size: stat.size, valid, days })
    }
    return items.sort((a, b) => b.at - a.at)
  }

  /**
   * Restore one rolling backup. The current ledger is flushed and copied aside
   * first; the replacement goes through the normal write chain so a queued
   * write cannot overwrite it. A failed restore leaves memory untouched.
   * @param {string} generation - `bak` or `bak.1` … `bak.4`.
   * @returns {Promise<{ generation: string, preserved: string, days: number }>} restore result.
   */
  async restoreBackup(generation) {
    const file = this.backupPath(generation)
    if (file === null) return Promise.reject(new Error('invalid backup generation'))
    if (this.readOnly) return Promise.reject(new Error('ledger is read-only'))
    this.restorePending += 1
    if (!this.restoring) {
      this.restoring = true
      this.restoreBuffer = []
    }
    const settle = async () => {
      this.restorePending -= 1
      if (this.restorePending > 0 || !this.restoring) return
      this.restoring = false
      const buffered = this.restoreBuffer
      this.restoreBuffer = []
      this.replayLive(buffered)
      if (buffered.length > 0) {
        this.markDirty()
        if (!(await this.flush())) {
          this.markDirty()
          throw new Error('could not persist live usage after restore')
        }
      }
    }
    const run = this.restoreChain.then(() => this.performRestore(generation, file))
    const outcome = run.then(async result => {
      await settle()
      return result
    }, async error => {
      try {
        await settle()
      } catch {
        // Preserve the original restore failure.
      }
      throw error
    })
    this.restoreChain = outcome.catch(() => {})
    return outcome
  }

  /**
   * Execute one queued restore. Live session events and live-only calls are
   * buffered while the old in-flight scan drains and the file is replaced, then
   * replayed on top of the adopted ledger.
   * @param {string} generation - `bak` or `bak.1` … `bak.4`.
   * @param {string} file - resolved backup path.
   * @returns {Promise<{ generation: string, preserved: string, days: number }>} restore result.
   */
  async performRestore(generation, file) {
    try {
      let text
      try {
        text = await fs.readFile(file, 'utf8')
      } catch {
        throw new Error('backup is not readable')
      }
      const loaded = this.parseLedger(text)
      if (loaded.data === undefined) throw new Error('backup is not usable')
      if (this.scanPromise !== null) {
        this.abortScan()
        try {
          await this.scanPromise
        } catch {
          // A failed old scan is discarded by the adopted ledger and rescan.
        }
      }
      if (!(await this.flush())) {
        this.markDirty()
        throw new Error('could not flush ledger before restore')
      }
      const preserved = this.backupTarget('pre-restore')
      const restoreWrite = this.writeChain.then(async () => {
        try {
          await fs.copyFile(this.filePath, preserved)
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error
        }
        const temporary = `${this.filePath}.${process.pid}.restore.tmp`
        await fs.writeFile(temporary, text, { encoding: 'utf8', mode: 0o600 })
        await fs.rename(temporary, this.filePath)
      })
      this.writeChain = restoreWrite.catch(() => {})
      await restoreWrite

      this.adopt(loaded.data)
      this.restoredFrom = file
      this.markDirty()
      if (!(await this.flush())) {
        this.markDirty()
        throw new Error('could not persist restored ledger')
      }
      return { generation, preserved, days: Object.keys(this.data.days).length }
    } finally {
      await this.pruneTimestampedBackups()
    }
  }

  /** @param {Array<{ kind: 'event', sessionId: string, event: object } | { kind: 'usage', input: object }>} buffered - buffered live entries. */
  replayLive(buffered) {
    for (const entry of buffered) {
      if (this.disposed) return
      if (entry.kind === 'event') this.handleSessionEvent(entry.sessionId, entry.event)
      else if (entry.kind === 'usage') this.addUsage(entry.input)
    }
  }

  /**
   * Try the rolling backups, newest first, after the live ledger is unusable.
   * @returns {Promise<{ data: object, path: string } | null>} first usable backup.
   */
  async restoreFromBackup() {
    const candidates = [`${this.filePath}.bak`]
    for (let index = 1; index < BACKUP_GENERATIONS; index += 1) {
      candidates.push(`${this.filePath}.bak.${index}`)
    }
    for (const candidate of candidates) {
      let text
      try {
        text = await fs.readFile(candidate, 'utf8')
      } catch {
        continue
      }
      const loaded = this.parseLedger(text)
      if (loaded.data !== undefined) return { data: loaded.data, path: candidate }
    }
    return null
  }

  /**
   * Shift `.bak` through `.bak.4` and copy the current ledger into `.bak`.
   * Failures only warn: a missing backup must not block startup.
   * @returns {Promise<void>}
   */
  async rotateBackup() {
    const backup = `${this.filePath}.bak`
    const oldest = `${backup}.${BACKUP_GENERATIONS - 1}`
    try {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 })
      await fs.rm(oldest, { force: true })
      for (let index = BACKUP_GENERATIONS - 2; index >= 1; index -= 1) {
        await fs.rename(`${backup}.${index}`, `${backup}.${index + 1}`).catch(error => {
          if (error?.code !== 'ENOENT') throw error
        })
      }
      await fs.rename(backup, `${backup}.1`).catch(error => {
        if (error?.code !== 'ENOENT') throw error
      })
      const temporary = `${backup}.tmp`
      await fs.copyFile(this.filePath, temporary)
      await fs.rename(temporary, backup)
    } catch (error) {
      await fs.rm(`${backup}.tmp`, { force: true }).catch(() => {})
      this.logger?.warn?.('today-spend: ledger backup failed', error)
    }
  }

  /**
   * Accept the current ledger and the previous version-1 shape. Anything else
   * is left for `preserve()` so no user data is silently discarded.
   * @param {unknown} parsed - decoded ledger.
   * @returns {object | null} a version-2 ledger, or null when unsupported.
   */
  migrate(parsed) {
    if (parsed === null || typeof parsed !== 'object') return null
    if (parsed.version === LEDGER_VERSION) return parsed
    if (parsed.version === 1
      && parsed.days !== null && typeof parsed.days === 'object'
      && parsed.cursors !== null && typeof parsed.cursors === 'object') {
      normalizeLegacyBuckets(parsed.days)
      return {
        ...parsed,
        version: LEDGER_VERSION,
        liveSince: Number.isFinite(parsed.liveSince) ? parsed.liveSince : Date.now(),
        historyDays: Number.isFinite(parsed.historyDays) ? parsed.historyDays : this.historyDays,
        updatedAt: Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : Date.now(),
      }
    }
    return null
  }

  /**
   * Build a timestamped backup path beside the live ledger.
   * @param {string} reason - short label for the file name.
   * @returns {string} absolute backup path.
   */
  backupTarget(reason) {
    const label = String(reason).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    return `${this.filePath}.${label}.${stamp}.bak`
  }

  /**
   * Keep the newest timestamped backups produced by this plugin and remove
   * older ones. Only this ledger's exact basename and known reason labels with
   * an ISO timestamp are candidates; the live ledger and rolling `.bak` files
   * can never match.
   * @returns {Promise<void>}
   */
  async pruneTimestampedBackups() {
    const dir = path.dirname(this.filePath)
    const base = path.basename(this.filePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const stamp = '\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z'
    const reason = '(?:pre-restore|invalid-json|read-failed|unsupported-[A-Za-z0-9._-]{1,28})'
    const pattern = new RegExp(`^${base}\\.${reason}\\.(${stamp})\\.bak$`)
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
    if (candidates.length <= BACKUP_TIMESTAMP_KEEP) return
    candidates.sort((a, b) => b.stamp.localeCompare(a.stamp) || b.name.localeCompare(a.name))
    for (const item of candidates.slice(BACKUP_TIMESTAMP_KEEP)) {
      try {
        await fs.rm(path.join(dir, item.name), { force: true })
      } catch (error) {
        this.logger?.warn?.(`today-spend: could not prune old backup ${item.name}`, error)
      }
    }
  }

  /**
   * Rename the live ledger to a backup path. Used when the file cannot be read
   * but may still be intact, so it is never overwritten by an empty ledger.
   * @param {string} target - backup path.
   * @returns {Promise<string | null>} the backup path, or null when the move failed.
   */
  async moveAside(target) {
    try {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 })
      await fs.rename(this.filePath, target)
      this.logger?.warn?.(`today-spend: preserved ledger as ${target}`)
      return target
    } catch (error) {
      this.logger?.warn?.('today-spend: could not move ledger aside', error)
      return null
    }
  }

  /**
   * Move the current ledger aside when its contents are unavailable.
   * @param {string} reason - short label for the backup file name.
   * @returns {Promise<string | null>} the backup path, or null when the move failed.
   */
  async preserveFile(reason) {
    const moved = await this.moveAside(this.backupTarget(reason))
    if (moved !== null) await this.pruneTimestampedBackups()
    return moved
  }

  /**
   * Move an unreadable ledger beside the live one instead of overwriting it.
   * Falls back to writing a copy when the move is not possible.
   * @param {string} text - original file contents.
   * @param {string} reason - short label for the file name.
   * @returns {Promise<void>}
   */
  async preserve(text, reason) {
    const target = this.backupTarget(reason)
    if (await this.moveAside(target) === null) {
      try {
        await fs.writeFile(target, text, { encoding: 'utf8', mode: 0o600 })
        this.logger?.warn?.(`today-spend: preserved ledger as ${target}`)
      } catch (error) {
        this.logger?.warn?.('today-spend: could not preserve ledger', error)
      }
    }
    await this.pruneTimestampedBackups()
  }

  /** Remove the session-derived buckets and cursors without touching live-only calls. */
  clearLogged() {
    for (const [day, entry] of Object.entries(this.data.days)) {
      if (entry === null || typeof entry !== 'object' || entry.buckets === null || typeof entry.buckets !== 'object') {
        delete this.data.days[day]
        continue
      }
      for (const [key, bucket] of Object.entries(entry.buckets)) {
        if (bucket !== null && typeof bucket === 'object' && LOGGED_PURPOSES.has(bucket.purpose)) {
          delete entry.buckets[key]
        }
      }
      if (Object.keys(entry.buckets).length === 0) delete this.data.days[day]
    }
    this.data.cursors = {}
  }

  /** @param {number} now - current time. @returns {boolean} whether any day was dropped. */
  trim(now) {
    const windowStart = startOfBeijingDay(now) - (this.historyDays - 1) * DAY_MS
    const cutoff = beijingDate(windowStart)
    let changed = false
    for (const day of Object.keys(this.data.days)) {
      if (day < cutoff) {
        delete this.data.days[day]
        changed = true
      }
    }
    const lastCall = this.data.lastCall
    if (lastCall !== null && lastCall !== undefined && lastCall.time < windowStart) {
      this.data.lastCall = null
      changed = true
    }
    return changed
  }

  /** Include usage from one model call in the ledger. */
  addUsage(input) {
    const usage = input?.usage
    if (usage === null || typeof usage !== 'object') return false
    const inputTokens = count(usage.inputTokens)
    const cacheHitTokens = count(usage.cacheReadTokens)
    const cacheWriteTokens = count(usage.cacheWriteTokens)
    const outputTokens = count(usage.outputTokens)
    const totalTokens = inputTokens + cacheHitTokens + cacheWriteTokens + outputTokens
    if (totalTokens <= 0) return false
    const time = typeof input.time === 'number' && Number.isFinite(input.time) ? input.time : Date.now()
    const now = Date.now()
    const cutoff = beijingDate(startOfBeijingDay(now) - (this.historyDays - 1) * DAY_MS)
    const day = beijingDate(time)
    if (day < cutoff) return false
    const provider = label(input.provider)
    const model = label(input.model)
    const purpose = label(input.purpose)
    const peak = isPeak(time, this.pricing)
    let entry = this.data.days[day]
    if (entry === undefined) {
      entry = { buckets: {} }
      this.data.days[day] = entry
    }
    if (entry.buckets === undefined) entry.buckets = {}
    const key = JSON.stringify([provider, model, purpose, peak])
    let bucket = entry.buckets[key]
    if (bucket === undefined) {
      bucket = {
        provider,
        model,
        purpose,
        peak,
        calls: 0,
        inputTokens: 0,
        cacheHitTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        sessions: {},
      }
      entry.buckets[key] = bucket
    }
    bucket.calls += 1
    bucket.inputTokens += inputTokens
    bucket.cacheHitTokens += cacheHitTokens
    bucket.cacheWriteTokens += cacheWriteTokens
    bucket.outputTokens += outputTokens
    if (typeof input.sessionId === 'string' && input.sessionId.length > 0) {
      if (bucket.sessions === undefined) bucket.sessions = {}
      bucket.sessions[input.sessionId] = true
      if (bucket.sessionUsage === undefined) bucket.sessionUsage = {}
      let sessionUsage = bucket.sessionUsage[input.sessionId]
      if (sessionUsage === undefined) {
        sessionUsage = {
          calls: 0,
          tokens: 0,
          inputTokens: 0,
          cacheHitTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          lastTime: 0,
        }
        bucket.sessionUsage[input.sessionId] = sessionUsage
      }
      sessionUsage.calls += 1
      sessionUsage.tokens += totalTokens
      sessionUsage.inputTokens += inputTokens
      sessionUsage.cacheHitTokens += cacheHitTokens
      sessionUsage.cacheWriteTokens += cacheWriteTokens
      sessionUsage.outputTokens += outputTokens
      sessionUsage.lastTime = Math.max(sessionUsage.lastTime, time)
    }
    const previousLastCall = this.data.lastCall ?? null
    if (previousLastCall === null || time >= previousLastCall.time) {
      const lastCall = {
        time,
        provider,
        model,
        purpose,
        peak,
        tokens: totalTokens,
        inputTokens,
        cacheHitTokens,
        cacheWriteTokens,
        outputTokens,
      }
      if (typeof input.sessionId === 'string' && input.sessionId.length > 0) {
        lastCall.sessionId = input.sessionId
      }
      this.data.lastCall = lastCall
    }
    if (this.trim(now)) this.markDirty()
    this.markDirty()
    return true
  }

  /**
   * Fold one committed session event into the ledger.
   * @param {string} sessionId - owning session.
   * @param {object} event - committed session event.
   * @param {number} inheritedEventCount - events inherited from a fork.
   * @returns {boolean} whether usage was recorded.
   */
  foldEvent(sessionId, event, inheritedEventCount = 0) {
    if (event === null || typeof event !== 'object') return false
    if (typeof event.seq === 'number' && event.seq < inheritedEventCount) return false
    if (event.type === 'assistant/message') {
      const source = event.data?.message?.source
      return this.addUsage({
        time: event.time,
        sessionId,
        provider: source?.provider,
        model: source?.model,
        purpose: 'assistant',
        usage: event.data?.usage,
      })
    }
    if (event.type === 'compaction/summary') {
      return this.addUsage({
        time: event.time,
        sessionId,
        provider: event.data?.provider,
        model: event.data?.model,
        purpose: 'compaction',
        usage: event.data?.usage,
      })
    }
    return false
  }

  /** Buffer live session events while a scan is walking the logs. */
  beginScan() {
    this.scanning = true
    this.scanBuffer = []
  }

  /**
   * Apply one committed session event from the live feed.
   * @param {string} sessionId - owning session.
   * @param {object} event - committed session event.
   */
  handleSessionEvent(sessionId, event) {
    if (this.disposed) return
    if (this.restoring) {
      this.restoreBuffer.push({ kind: 'event', sessionId, event })
      return
    }
    if (this.scanning) {
      this.scanBuffer.push([sessionId, event])
      return
    }
    this.applySessionEvent(sessionId, event)
  }

  /**
   * Record one live-only model call, buffering it while a restore is running.
   * @param {object} input - usage input for `addUsage()`.
   * @returns {boolean} whether usage was recorded immediately.
   */
  recordLiveUsage(input) {
    if (this.disposed) return false
    if (this.restoring) {
      this.restoreBuffer.push({ kind: 'usage', input })
      return false
    }
    return this.addUsage(input)
  }

  /** @param {string} sessionId - owning session. @param {object} event - committed event. */
  applySessionEvent(sessionId, event) {
    if (this.disposed || event === null || typeof event !== 'object') return
    const seq = typeof event.seq === 'number' ? event.seq : undefined
    const cursor = typeof this.data.cursors[sessionId] === 'number' ? this.data.cursors[sessionId] : -1
    if (seq !== undefined && seq <= cursor) return
    this.foldEvent(sessionId, event, 0)
    if (seq !== undefined) {
      this.data.cursors[sessionId] = seq
      this.markDirty()
    }
  }

  /** Stop buffering and apply buffered live events in order. */
  endScan() {
    if (!this.scanning) return
    this.scanning = false
    const buffered = this.scanBuffer
    this.scanBuffer = []
    for (const [sessionId, event] of buffered) this.handleSessionEvent(sessionId, event)
  }

  /** Abort the in-flight scan's waits; late host results are discarded. */
  abortScan() {
    const controller = this.scanAbort
    if (controller === undefined || controller.signal.aborted) return
    try {
      controller.abort()
    } catch {
      // An environment without abort support falls back to the timeout guard.
    }
  }

  /**
   * Fold new events from every session log after each session's cursor.
   * @param {object} sessionQuery - Host session-query service.
   * @returns {Promise<{ scanned: number, failed: number, skipped?: boolean }>} scan outcome.
   */
  async scan(sessionQuery) {
    if (this.scanInFlight || this.disposed || this.stopping) {
      return { scanned: 0, failed: this.lastScanFailed, skipped: true }
    }
    this.scanInFlight = true
    this.scanPending = false
    this.beginScan()
    const epoch = this.dataEpoch
    const now = Date.now()
    this.lastScanAt = now
    const cutoff = startOfBeijingDay(now) - (this.historyDays - 1) * DAY_MS
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined
    this.scanAbort = controller ?? null
    const run = this.performScan(sessionQuery, epoch, now, cutoff, controller?.signal)
    this.scanPromise = run
    let result
    try {
      result = await run
    } finally {
      this.endScan()
      this.scanInFlight = false
      if (this.scanAbort === (controller ?? null)) this.scanAbort = null
      if (this.scanPromise === run) this.scanPromise = null
    }
    if (this.scanPending && !this.disposed && !this.stopping && !this.restoring) {
      this.scanPending = false
      void this.runScan(sessionQuery).catch(error => {
        this.logger?.warn?.('today-spend: queued scan failed', error)
      })
    }
    return result
  }

  /**
   * Walk every session log and fold events newer than each cursor. Results from
   * a scan started before a ledger adopt (restore) or aborted by a restore are
   * discarded. Every host call is bounded by a timeout guard.
   * @param {object} sessionQuery - Host session-query service.
   * @param {number} epoch - data epoch at scan start.
   * @param {number} now - scan start time.
   * @param {number} cutoff - oldest instant inside the configured window.
   * @param {AbortSignal | undefined} signal - scan cancellation signal.
   * @returns {Promise<{ scanned: number, failed: number, skipped?: boolean }>} scan outcome.
   */
  async performScan(sessionQuery, epoch, now, cutoff, signal) {
    const stale = () => this.disposed || this.dataEpoch !== epoch || signal?.aborted === true
    let records
    try {
      records = await callWithScanGuard(() => sessionQuery.listSessions(signal), signal, this.scanTimeoutMs)
    } catch (error) {
      if (!stale()) this.logger?.warn?.('today-spend: session list failed', error)
      if (stale()) return { scanned: 0, failed: this.lastScanFailed, skipped: true }
      return { scanned: 0, failed: this.lastScanFailed }
    }
    if (stale()) {
      return { scanned: 0, failed: this.lastScanFailed, skipped: true }
    }
    let failed = 0
    const list = Array.isArray(records) ? records : []
    const listedIds = new Set()
    for (const record of list) {
      const id = record?.header?.id
      if (typeof id === 'string' && id.length > 0) listedIds.add(id)
    }
    const retainedIds = this.retainedSessionIds()
    let cursorsPruned = false
    for (const id of Object.keys(this.data.cursors ?? {})) {
      if (!listedIds.has(id) && !retainedIds.has(id)) {
        delete this.data.cursors[id]
        cursorsPruned = true
      }
    }
    if (cursorsPruned) this.markDirty()
    await mapLimit(list, SCAN_CONCURRENCY, async record => {
      if (stale()) return
      const sessionId = record?.header?.id
      if (typeof sessionId !== 'string' || sessionId.length === 0) return
      try {
        const snapshot = await callWithScanGuard(
          () => sessionQuery.readSession(sessionId),
          signal,
          this.scanTimeoutMs,
        )
        if (stale()) return
        const inherited = typeof snapshot?.inheritedEventCount === 'number' ? snapshot.inheritedEventCount : 0
        const events = Array.isArray(snapshot?.events) ? snapshot.events : []
        const cursor = typeof this.data.cursors[sessionId] === 'number' ? this.data.cursors[sessionId] : -1
        let maxSeq = cursor
        for (const event of events) {
          const seq = typeof event.seq === 'number' ? event.seq : undefined
          if (seq !== undefined && seq > maxSeq) maxSeq = seq
          if (seq !== undefined && seq <= cursor) continue
          if (seq !== undefined && seq < inherited) continue
          if (typeof event.time === 'number' && event.time < cutoff) continue
          this.foldEvent(sessionId, event, inherited)
        }
        if (maxSeq !== cursor) {
          this.data.cursors[sessionId] = maxSeq
          this.markDirty()
        }
      } catch (error) {
        if (stale()) return
        failed += 1
        this.logger?.warn?.('today-spend: session scan failed', error)
      }
    })
    if (stale()) {
      return { scanned: 0, failed: this.lastScanFailed, skipped: true }
    }
    this.lastScanFailed = failed
    this.lastScanAt = Date.now()
    if (this.trim(now)) this.markDirty()
    this.markDirty()
    return { scanned: list.length, failed }
  }

  /**
   * Run one scan while buffering live events, so a periodic scan cannot double
   * count an event that also arrives through the live feed.
   * @param {object} sessionQuery - Host session-query service.
   * @returns {Promise<{ scanned: number, failed: number, skipped?: boolean }>} scan outcome.
   */
  async runScan(sessionQuery) {
    return this.scan(sessionQuery)
  }

  /**
   * Ask for a scan that is guaranteed to run: if one is already in flight the
   * request is queued and runs once when the current scan finishes.
   * @param {object} sessionQuery - Host session-query service.
   */
  requestScan(sessionQuery) {
    if (this.disposed || this.stopping || sessionQuery === undefined) return
    if (this.scanInFlight) {
      this.scanPending = true
      return
    }
    void this.runScan(sessionQuery).catch(error => {
      this.logger?.warn?.('today-spend: requested scan failed', error)
    })
  }

  /**
   * Start the background incremental scan. One timer per store; failures are
   * retried by the next tick because failed sessions do not advance cursors.
   * @param {object} sessionQuery - Host session-query service.
   */
  startScanLoop(sessionQuery) {
    if (this.stopping || this.scanTimer !== null || sessionQuery === undefined) return
    this.scanTimer = setInterval(() => {
      void this.runScan(sessionQuery).catch(error => {
        this.logger?.warn?.('today-spend: periodic scan failed', error)
      })
    }, SCAN_INTERVAL_MS)
    this.scanTimer.unref?.()
  }

  /** Stop the background scan timer. */
  stopScanLoop() {
    if (this.scanTimer === null) return
    clearInterval(this.scanTimer)
    this.scanTimer = null
  }

  /**
   * Wrap one `llm/stream` call and record its final usage when the purpose is
   * not already represented by a session log event.
   * @param {object} options - GenerateOptions.
   * @param {() => AsyncIterable<object>} next - downstream stream.
   * @returns {AsyncIterable<object>} the original stream.
   */
  wrapLlmStream(options, next) {
    const purpose = typeof options?.purpose === 'string' ? options.purpose : undefined
    if (purpose === undefined || LOGGED_PURPOSES.has(purpose)) return next()
    const self = this
    const startedAt = Date.now()
    const provider = options?.provider
    const model = options?.model
    const sessionId = typeof options?.sessionId === 'string' ? options.sessionId : undefined
    return (async function* observe() {
      let lastUsage
      try {
        for await (const chunk of next()) {
          if (chunk?.type === 'usage' && chunk.usage !== undefined) lastUsage = chunk.usage
          yield chunk
        }
      } finally {
        if (lastUsage !== undefined) {
          try {
            self.recordLiveUsage({ time: startedAt, sessionId, provider, model, purpose, usage: lastUsage })
          } catch (error) {
            self.logger?.warn?.('today-spend: live usage fold failed', error)
          }
        }
      }
    })()
  }

  /** @returns {boolean} whether a new write was scheduled. */
  markDirty() {
    if (this.readOnly || this.disposed) return false
    this.dirtyRevision += 1
    this.dirty = true
    if (this.persistTimer !== null) return false
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      void this.persist()
    }, PERSIST_DEBOUNCE_MS)
    this.persistTimer.unref?.()
    return true
  }

  /**
   * Write the newest revision atomically, serializing concurrent writes. A
   * successful write only clears the revision it captured; a later markDirty
   * keeps the ledger dirty. A failed write keeps dirty set and returns false.
   * @returns {Promise<boolean>} whether all captured changes are on disk.
   */
  async persist() {
    if (this.readOnly || this.disposed) return true
    if (this.persistPromise !== null) {
      const ok = await this.persistPromise
      if (!ok) return false
      if (this.dirtyRevision <= this.persistedRevision) return true
      return this.persist()
    }
    if (this.dirtyRevision <= this.persistedRevision) return true
    const revision = this.dirtyRevision
    this.data.updatedAt = Date.now()
    const text = JSON.stringify(this.data)
    const task = this.writeChain.then(async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 })
      const temporary = `${this.filePath}.${process.pid}.tmp`
      await fs.writeFile(temporary, text, { encoding: 'utf8', mode: 0o600 })
      await fs.rename(temporary, this.filePath)
    })
    this.writeChain = task.catch(() => {})
    const run = (async () => {
      try {
        await task
        this.persistedRevision = Math.max(this.persistedRevision, revision)
        this.dirty = this.dirtyRevision > this.persistedRevision
        return true
      } catch (error) {
        this.dirty = true
        this.logger?.warn?.('today-spend: ledger write failed', error)
        return false
      } finally {
        this.persistPromise = null
      }
    })()
    this.persistPromise = run
    return run
  }

  /**
   * Flush the debounced write and wait for every in-flight write. Loops while
   * new changes arrive, but returns false when a write fails instead of
   * retrying forever.
   * @returns {Promise<boolean>} whether no unpersisted changes remain.
   */
  async flush() {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    for (let attempt = 0; attempt < 64; attempt += 1) {
      if (this.persistPromise !== null) {
        const ok = await this.persistPromise
        if (!ok) return false
        continue
      }
      if (this.dirtyRevision > this.persistedRevision) {
        const ok = await this.persist()
        if (!ok) return false
        continue
      }
      await this.writeChain
      if (this.persistPromise === null && this.persistTimer === null
        && this.dirtyRevision <= this.persistedRevision) {
        return true
      }
    }
    return this.dirtyRevision <= this.persistedRevision
  }

  /**
   * Wait for an in-flight scan, flush pending changes, and stop accepting
   * further live events or write scheduling from this instance.
   * @returns {Promise<void>}
   */
  async dispose() {
    if (this.disposed) return
    this.stopping = true
    this.scanPending = false
    this.stopScanLoop()
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    while (this.scanPromise !== null) {
      try {
        await this.scanPromise
      } catch {
        // A scan failure must not prevent the final flush.
      }
    }
    await this.flush()
    this.disposed = true
  }

  /**
   * Build the Client/tool snapshot for the configured history window.
   * @param {number} now - current time.
   * @param {{ sessionId?: string, detailSession?: string, detailProject?: string, allSessions?: boolean, from?: string, to?: string, resolveProject?: (sessionId: string) => ({ key: string, name: string } | null) }} [options] - optional ranges.
   * @returns {object} the snapshot.
   */
  snapshot(now = Date.now(), options = {}) {
    const sessionId = typeof options.sessionId === 'string' && options.sessionId.length > 0
      ? options.sessionId
      : undefined
    const detailSession = typeof options.detailSession === 'string' && options.detailSession.length > 0
      ? options.detailSession
      : undefined
    const detailProject = typeof options.detailProject === 'string' && PROJECT_KEY.test(options.detailProject)
      ? options.detailProject
      : undefined
    const allSessions = options.allSessions === true
    const resolveProject = typeof options.resolveProject === 'function' ? options.resolveProject : null
    const projectCache = new Map()
    const projectNames = new Map()
    const projectFor = id => {
      if (typeof id !== 'string' || id.length === 0) return null
      if (projectCache.has(id)) return projectCache.get(id)
      let resolved = null
      if (resolveProject !== null) {
        try {
          const candidate = resolveProject(id)
          if (candidate !== null && typeof candidate === 'object'
            && typeof candidate.key === 'string' && PROJECT_KEY.test(candidate.key)
            && typeof candidate.name === 'string' && candidate.name.length > 0) {
            resolved = { key: candidate.key, name: candidate.name }
            projectNames.set(resolved.key, resolved.name)
          }
        } catch {
          resolved = null
        }
      }
      projectCache.set(id, resolved)
      return resolved
    }
    const today = beijingDate(now)
    const dayStart = startOfBeijingDay(now)
    const dayStrings = []
    for (let i = this.historyDays - 1; i >= 0; i -= 1) {
      dayStrings.push(beijingDate(dayStart - i * DAY_MS))
    }
    const retentionFrom = dayStrings[0]
    const records = []
    const daily = []
    for (const day of dayStrings) {
      const entry = this.data.days[day]
      let totalCNY = 0
      let tokens = 0
      let calls = 0
      if (entry !== null && typeof entry === 'object' && entry.buckets !== null && typeof entry.buckets === 'object') {
        for (const bucket of Object.values(entry.buckets)) {
          if (bucket === null || typeof bucket !== 'object') continue
          const inputTokens = count(bucket.inputTokens)
          const cacheHitTokens = count(bucket.cacheHitTokens)
          const cacheWriteTokens = count(bucket.cacheWriteTokens)
          const outputTokens = count(bucket.outputTokens)
          const totalTokens = inputTokens + cacheHitTokens + cacheWriteTokens + outputTokens
          const price = priceFor(this.pricing.prices, bucket.provider, bucket.model)
          const peak = bucket.peak === true
          const multiplier = peak ? this.pricing.peakMultiplier : 1
          let cost = 0
          let cacheSavedCNY = 0
          if (price !== undefined) {
            cost = (inputTokens * price.cacheMiss
              + cacheHitTokens * price.cacheHit
              + cacheWriteTokens * price.cacheWrite
              + outputTokens * price.output) / 1_000_000
            cost *= multiplier
            cacheSavedCNY = (cacheHitTokens * Math.max(0, price.cacheMiss - price.cacheHit)) / 1_000_000 * multiplier
          }
          const sessionRecords = []
          if (bucket.sessionUsage !== null && typeof bucket.sessionUsage === 'object') {
            for (const [sessionId, usage] of Object.entries(bucket.sessionUsage)) {
              if (usage === null || typeof usage !== 'object') continue
              const sessionInput = count(usage.inputTokens)
              const sessionCacheHit = count(usage.cacheHitTokens)
              const sessionCacheWrite = count(usage.cacheWriteTokens)
              const sessionOutput = count(usage.outputTokens)
              const sessionTokens = count(usage.tokens)
              let sessionCost = 0
              let sessionCacheSavedCNY = 0
              if (price !== undefined) {
                sessionCost = (sessionInput * price.cacheMiss
                  + sessionCacheHit * price.cacheHit
                  + sessionCacheWrite * price.cacheWrite
                  + sessionOutput * price.output) / 1_000_000 * multiplier
                sessionCacheSavedCNY = (sessionCacheHit * Math.max(0, price.cacheMiss - price.cacheHit)) / 1_000_000 * multiplier
              }
              sessionRecords.push({
                sessionId,
                tokens: sessionTokens,
                inputTokens: sessionInput,
                cacheHitTokens: sessionCacheHit,
                cacheWriteTokens: sessionCacheWrite,
                outputTokens: sessionOutput,
                calls: count(usage.calls),
                cost: sessionCost,
                cacheSavedCNY: sessionCacheSavedCNY,
                lastTime: count(usage.lastTime),
              })
            }
          }
          records.push({
            day,
            provider: bucket.provider,
            model: bucket.model,
            purpose: bucket.purpose,
            peak,
            tokens: totalTokens,
            inputTokens,
            cacheHitTokens,
            cacheWriteTokens,
            outputTokens,
            calls: count(bucket.calls),
            cost,
            cacheSavedCNY,
            priced: price !== undefined,
            sessions: bucket.sessions !== null && typeof bucket.sessions === 'object' ? Object.keys(bucket.sessions) : [],
            sessionUsage: sessionRecords,
          })
          totalCNY += cost
          tokens += totalTokens
          calls += count(bucket.calls)
        }
      }
      daily.push({ day, totalCNY: round6(totalCNY), tokens, calls })
    }

    const dailyByDay = new Map(daily.map(row => [row.day, row]))
    const trendMonths = new Map()
    for (const day of dayStrings) {
      const month = day.slice(0, 7)
      let bucket = trendMonths.get(month)
      if (bucket === undefined) {
        bucket = { month, from: day, to: day, days: 0, totalCNY: 0, tokens: 0, calls: 0, overDays: 0 }
        trendMonths.set(month, bucket)
      }
      bucket.to = day
      bucket.days += 1
      const row = dailyByDay.get(day)
      if (row !== undefined) {
        bucket.totalCNY += row.totalCNY
        bucket.tokens += row.tokens
        bucket.calls += row.calls
        if (this.dailyBudgetCNY > 0 && row.totalCNY > this.dailyBudgetCNY) bucket.overDays += 1
      }
    }
    const trendList = [...trendMonths.values()].map(bucket => ({
      month: bucket.month,
      from: bucket.from,
      to: bucket.to,
      days: bucket.days,
      totalCNY: round6(bucket.totalCNY),
      tokens: bucket.tokens,
      calls: bucket.calls,
      overDays: bucket.overDays,
      averageCNY: bucket.days > 0 ? round6(bucket.totalCNY / bucket.days) : 0,
      partial: bucket.from.slice(8) !== '01',
      current: bucket.month === today.slice(0, 7),
    }))
    const trendMonthsShown = trendList.slice(-6)
    const trendTotal = trendMonthsShown.reduce((sum, month) => sum + month.totalCNY, 0)
    const trendDays = trendMonthsShown.reduce((sum, month) => sum + month.days, 0)
    const trend = {
      from: retentionFrom,
      to: today,
      limitCNY: round6(this.dailyBudgetCNY),
      averageCNY: trendDays > 0 ? round6(trendTotal / trendDays) : 0,
      overDays: trendMonthsShown.reduce((sum, month) => sum + month.overDays, 0),
      months: trendMonthsShown,
    }

    const summarize = (days, includeAll = false) => {
      let totalCNY = 0
      let totalTokens = 0
      let inputTokens = 0
      let cacheHitTokens = 0
      let cacheWriteTokens = 0
      let outputTokens = 0
      let calls = 0
      let unpricedTokens = 0
      let cacheSavedCNY = 0
      const peak = { costCNY: 0, tokens: 0, calls: 0 }
      const offpeak = { costCNY: 0, tokens: 0, calls: 0 }
      const models = new Map()
      const purposes = new Map()
      const sessions = new Set()
      const topSessions = new Map()
      const projectAgg = new Map()
      const assignedSessions = new Set()
      for (const record of records) {
        if (!days.has(record.day)) continue
        totalCNY += record.cost
        totalTokens += record.tokens
        inputTokens += record.inputTokens
        cacheHitTokens += record.cacheHitTokens
        cacheWriteTokens += record.cacheWriteTokens
        outputTokens += record.outputTokens
        calls += record.calls
        cacheSavedCNY += record.cacheSavedCNY
        if (!record.priced) unpricedTokens += record.tokens
        const period = record.peak ? peak : offpeak
        period.costCNY += record.cost
        period.tokens += record.tokens
        period.calls += record.calls
        const modelKey = `${record.provider}\u0000${record.model}`
        let model = models.get(modelKey)
        if (model === undefined) {
          model = {
            provider: record.provider,
            model: record.model,
            priced: false,
            calls: 0,
            tokens: 0,
            inputTokens: 0,
            cacheHitTokens: 0,
            cacheWriteTokens: 0,
            outputTokens: 0,
            costCNY: 0,
            cacheSavedCNY: 0,
          }
          models.set(modelKey, model)
        }
        model.calls += record.calls
        model.tokens += record.tokens
        model.inputTokens += record.inputTokens
        model.cacheHitTokens += record.cacheHitTokens
        model.cacheWriteTokens += record.cacheWriteTokens
        model.outputTokens += record.outputTokens
        model.costCNY += record.cost
        model.cacheSavedCNY += record.cacheSavedCNY
        if (record.priced) model.priced = true
        const purposeKey = record.purpose
        let purpose = purposes.get(purposeKey)
        if (purpose === undefined) {
          purpose = { purpose: purposeKey, calls: 0, tokens: 0, costCNY: 0 }
          purposes.set(purposeKey, purpose)
        }
        purpose.calls += record.calls
        purpose.tokens += record.tokens
        purpose.costCNY += record.cost
        for (const sessionId of record.sessions) sessions.add(sessionId)
        const recordSessionIds = new Set(record.sessions)
        for (const usage of record.sessionUsage ?? []) {
          let summary = topSessions.get(usage.sessionId)
          if (summary === undefined) {
            summary = {
              id: usage.sessionId,
              calls: 0,
              tokens: 0,
              costCNY: 0,
              lastTime: 0,
              models: new Set(),
              purposes: new Set(),
            }
            topSessions.set(usage.sessionId, summary)
          }
          summary.calls += usage.calls
          summary.tokens += usage.tokens
          summary.costCNY += usage.cost
          summary.lastTime = Math.max(summary.lastTime, usage.lastTime)
          summary.models.add(record.model)
          summary.purposes.add(record.purpose)
          const project = projectFor(usage.sessionId)
          if (project !== null) {
            let aggregate = projectAgg.get(project.key)
            if (aggregate === undefined) {
              aggregate = {
                key: project.key,
                name: project.name,
                totalCNY: 0,
                tokens: 0,
                calls: 0,
                sessions: new Set(),
              }
              projectAgg.set(project.key, aggregate)
            }
            const usageTokens = count(usage.tokens)
              || count(usage.inputTokens) + count(usage.cacheHitTokens)
                + count(usage.cacheWriteTokens) + count(usage.outputTokens)
            aggregate.totalCNY += count(usage.cost)
            aggregate.tokens += usageTokens
            aggregate.calls += count(usage.calls)
            if (recordSessionIds.has(usage.sessionId)) {
              aggregate.sessions.add(usage.sessionId)
              assignedSessions.add(usage.sessionId)
            }
          }
        }
      }
      const cacheReadTokens = inputTokens + cacheHitTokens + cacheWriteTokens
      const roundedPeriod = period => ({
        costCNY: round6(period.costCNY),
        tokens: period.tokens,
        calls: period.calls,
      })
      const sessionList = [...topSessions.values()]
        .map(session => ({
          ...session,
          costCNY: round6(session.costCNY),
          share: totalCNY > 0 ? session.costCNY / totalCNY : 0,
          models: [...session.models],
          purposes: [...session.purposes],
        }))
        .sort((a, b) => b.costCNY - a.costCNY || b.tokens - a.tokens)
      const rangeTotalCNY = round6(totalCNY)
      const knownProjects = [...projectAgg.values()]
        .filter(project => project.totalCNY > 0 || project.tokens > 0 || project.calls > 0 || project.sessions.size > 0)
        .map(project => ({
          key: project.key,
          name: project.name,
          unassigned: false,
          totalCNY: round6(project.totalCNY),
          tokens: project.tokens,
          calls: project.calls,
          sessions: project.sessions.size,
          share: rangeTotalCNY > 0 ? round6(project.totalCNY) / rangeTotalCNY : 0,
        }))
        .sort((a, b) => b.totalCNY - a.totalCNY || b.tokens - a.tokens || a.key.localeCompare(b.key))
      const knownCNY = knownProjects.reduce((sum, project) => sum + project.totalCNY, 0)
      const knownTokens = knownProjects.reduce((sum, project) => sum + project.tokens, 0)
      const knownCalls = knownProjects.reduce((sum, project) => sum + project.calls, 0)
      const unassignedCNY = round6(Math.max(0, rangeTotalCNY - knownCNY))
      const unassignedTokens = Math.max(0, totalTokens - knownTokens)
      const unassignedCalls = Math.max(0, calls - knownCalls)
      const unassignedSessions = Math.max(0, sessions.size - assignedSessions.size)
      const projects = [...knownProjects]
      if (unassignedCNY > 0 || unassignedTokens > 0 || unassignedCalls > 0 || unassignedSessions > 0) {
        projects.push({
          key: null,
          name: null,
          unassigned: true,
          totalCNY: unassignedCNY,
          tokens: unassignedTokens,
          calls: unassignedCalls,
          sessions: unassignedSessions,
          share: rangeTotalCNY > 0 ? unassignedCNY / rangeTotalCNY : 0,
        })
      }
      return {
        totalCNY: rangeTotalCNY,
        totalTokens,
        inputTokens,
        cacheHitTokens,
        cacheWriteTokens,
        outputTokens,
        calls,
        sessions: sessions.size,
        unpricedTokens,
        cacheHitRate: cacheReadTokens > 0 ? cacheHitTokens / cacheReadTokens : 0,
        cacheSavedCNY: round6(cacheSavedCNY),
        peak: roundedPeriod(peak),
        offpeak: roundedPeriod(offpeak),
        topSessions: sessionList.slice(0, TOP_SESSIONS),
        ...(includeAll ? { allSessions: sessionList } : {}),
        models: [...models.values()]
          .map(model => ({
            ...model,
            costCNY: round6(model.costCNY),
            cacheSavedCNY: round6(model.cacheSavedCNY),
            cacheHitRate: model.inputTokens + model.cacheHitTokens + model.cacheWriteTokens > 0
              ? model.cacheHitTokens / (model.inputTokens + model.cacheHitTokens + model.cacheWriteTokens)
              : 0,
          }))
          .sort((a, b) => b.costCNY - a.costCNY || b.tokens - a.tokens),
        purposes: [...purposes.values()]
          .map(purpose => ({ ...purpose, costCNY: round6(purpose.costCNY) }))
          .sort((a, b) => b.costCNY - a.costCNY || b.tokens - a.tokens),
        projects,
      }
    }

    const summarizeSession = (sessionId, days = null, includeProjects = false) => {
      let totalCNY = 0
      let totalTokens = 0
      let inputTokens = 0
      let cacheHitTokens = 0
      let cacheWriteTokens = 0
      let outputTokens = 0
      let calls = 0
      let unpricedTokens = 0
      let cacheSavedCNY = 0
      const peak = { costCNY: 0, tokens: 0, calls: 0 }
      const offpeak = { costCNY: 0, tokens: 0, calls: 0 }
      const models = new Map()
      const purposes = new Map()
      const daily = new Map()
      let firstDay = null
      let lastDay = null
      for (const record of records) {
        if (days !== null && !days.has(record.day)) continue
        for (const usage of Array.isArray(record.sessionUsage) ? record.sessionUsage : []) {
          if (usage.sessionId !== sessionId) continue
          const sessionInput = count(usage.inputTokens)
          const sessionCacheHit = count(usage.cacheHitTokens)
          const sessionCacheWrite = count(usage.cacheWriteTokens)
          const sessionOutput = count(usage.outputTokens)
          const sessionTokens = count(usage.tokens)
            || sessionInput + sessionCacheHit + sessionCacheWrite + sessionOutput
          const sessionCalls = count(usage.calls)
          const sessionCost = count(usage.cost)
          totalCNY += sessionCost
          totalTokens += sessionTokens
          inputTokens += sessionInput
          cacheHitTokens += sessionCacheHit
          cacheWriteTokens += sessionCacheWrite
          outputTokens += sessionOutput
          calls += sessionCalls
          cacheSavedCNY += count(usage.cacheSavedCNY)
          if (!record.priced) unpricedTokens += sessionTokens
          const period = record.peak ? peak : offpeak
          period.costCNY += sessionCost
          period.tokens += sessionTokens
          period.calls += sessionCalls
          const modelKey = `${record.provider}\u0000${record.model}`
          let model = models.get(modelKey)
          if (model === undefined) {
            model = {
              provider: record.provider,
              model: record.model,
              priced: false,
              calls: 0,
              tokens: 0,
              inputTokens: 0,
              cacheHitTokens: 0,
              cacheWriteTokens: 0,
              outputTokens: 0,
              costCNY: 0,
              cacheSavedCNY: 0,
            }
            models.set(modelKey, model)
          }
          model.calls += sessionCalls
          model.tokens += sessionTokens
          model.inputTokens += sessionInput
          model.cacheHitTokens += sessionCacheHit
          model.cacheWriteTokens += sessionCacheWrite
          model.outputTokens += sessionOutput
          model.costCNY += sessionCost
          model.cacheSavedCNY += count(usage.cacheSavedCNY)
          if (record.priced) model.priced = true
          const purposeKey = record.purpose
          let purpose = purposes.get(purposeKey)
          if (purpose === undefined) {
            purpose = { purpose: purposeKey, calls: 0, tokens: 0, costCNY: 0 }
            purposes.set(purposeKey, purpose)
          }
          purpose.calls += sessionCalls
          purpose.tokens += sessionTokens
          purpose.costCNY += sessionCost
          let day = daily.get(record.day)
          if (day === undefined) {
            day = { day: record.day, totalCNY: 0, tokens: 0, calls: 0 }
            daily.set(record.day, day)
          }
          day.totalCNY += sessionCost
          day.tokens += sessionTokens
          day.calls += sessionCalls
          if (firstDay === null || record.day < firstDay) firstDay = record.day
          if (lastDay === null || record.day > lastDay) lastDay = record.day
        }
      }
      const cacheReadTokens = inputTokens + cacheHitTokens + cacheWriteTokens
      const roundedPeriod = period => ({
        costCNY: round6(period.costCNY),
        tokens: period.tokens,
        calls: period.calls,
      })
      let projects
      if (includeProjects) {
        const sessionTotal = round6(totalCNY)
        const sessionCount = calls > 0 ? 1 : 0
        const project = projectFor(sessionId)
        projects = []
        if (project !== null) {
          projects.push({
            key: project.key,
            name: project.name,
            unassigned: false,
            totalCNY: sessionTotal,
            tokens: totalTokens,
            calls,
            sessions: sessionCount,
            share: sessionTotal > 0 ? 1 : 0,
          })
        } else if (sessionTotal > 0 || totalTokens > 0 || calls > 0 || sessionCount > 0) {
          projects.push({
            key: null,
            name: null,
            unassigned: true,
            totalCNY: sessionTotal,
            tokens: totalTokens,
            calls,
            sessions: sessionCount,
            share: sessionTotal > 0 ? 1 : 0,
          })
        }
      }
      return {
        id: sessionId,
        from: firstDay ?? today,
        to: lastDay ?? today,
        totalCNY: round6(totalCNY),
        totalTokens,
        inputTokens,
        cacheHitTokens,
        cacheWriteTokens,
        outputTokens,
        calls,
        sessions: calls > 0 ? 1 : 0,
        unpricedTokens,
        cacheHitRate: cacheReadTokens > 0 ? cacheHitTokens / cacheReadTokens : 0,
        cacheSavedCNY: round6(cacheSavedCNY),
        peak: roundedPeriod(peak),
        offpeak: roundedPeriod(offpeak),
        topSessions: [],
        ...(includeProjects ? { projects } : {}),
        models: [...models.values()]
          .map(model => ({
            ...model,
            costCNY: round6(model.costCNY),
            cacheSavedCNY: round6(model.cacheSavedCNY),
            cacheHitRate: model.inputTokens + model.cacheHitTokens + model.cacheWriteTokens > 0
              ? model.cacheHitTokens / (model.inputTokens + model.cacheHitTokens + model.cacheWriteTokens)
              : 0,
          }))
          .sort((a, b) => b.costCNY - a.costCNY || b.tokens - a.tokens),
        purposes: [...purposes.values()]
          .map(purpose => ({ ...purpose, costCNY: round6(purpose.costCNY) }))
          .sort((a, b) => b.costCNY - a.costCNY || b.tokens - a.tokens),
        daily: [...daily.values()]
          .map(day => ({ ...day, totalCNY: round6(day.totalCNY) }))
          .sort((a, b) => a.day.localeCompare(b.day)),
      }
    }

    const summarizeProject = key => {
      let totalCNY = 0
      let totalTokens = 0
      let inputTokens = 0
      let cacheHitTokens = 0
      let cacheWriteTokens = 0
      let outputTokens = 0
      let calls = 0
      let unpricedTokens = 0
      let cacheSavedCNY = 0
      let projectLabel = projectNames.get(key) ?? null
      const peak = { costCNY: 0, tokens: 0, calls: 0 }
      const offpeak = { costCNY: 0, tokens: 0, calls: 0 }
      const models = new Map()
      const purposes = new Map()
      const daily = new Map()
      const sessionStats = new Map()
      let firstDay = null
      let lastDay = null
      for (const record of records) {
        for (const usage of Array.isArray(record.sessionUsage) ? record.sessionUsage : []) {
          const project = projectFor(usage.sessionId)
          if (project === null || project.key !== key) continue
          projectLabel = project.name
          const usageInput = count(usage.inputTokens)
          const usageCacheHit = count(usage.cacheHitTokens)
          const usageCacheWrite = count(usage.cacheWriteTokens)
          const usageOutput = count(usage.outputTokens)
          const usageTokens = count(usage.tokens)
            || usageInput + usageCacheHit + usageCacheWrite + usageOutput
          const usageCalls = count(usage.calls)
          const usageCost = count(usage.cost)
          totalCNY += usageCost
          totalTokens += usageTokens
          inputTokens += usageInput
          cacheHitTokens += usageCacheHit
          cacheWriteTokens += usageCacheWrite
          outputTokens += usageOutput
          calls += usageCalls
          cacheSavedCNY += count(usage.cacheSavedCNY)
          if (!record.priced) unpricedTokens += usageTokens
          const period = record.peak ? peak : offpeak
          period.costCNY += usageCost
          period.tokens += usageTokens
          period.calls += usageCalls
          const modelKey = `${record.provider}\u0000${record.model}`
          let model = models.get(modelKey)
          if (model === undefined) {
            model = {
              provider: record.provider,
              model: record.model,
              priced: false,
              calls: 0,
              tokens: 0,
              inputTokens: 0,
              cacheHitTokens: 0,
              cacheWriteTokens: 0,
              outputTokens: 0,
              costCNY: 0,
              cacheSavedCNY: 0,
            }
            models.set(modelKey, model)
          }
          model.calls += usageCalls
          model.tokens += usageTokens
          model.inputTokens += usageInput
          model.cacheHitTokens += usageCacheHit
          model.cacheWriteTokens += usageCacheWrite
          model.outputTokens += usageOutput
          model.costCNY += usageCost
          model.cacheSavedCNY += count(usage.cacheSavedCNY)
          if (record.priced) model.priced = true
          const purposeKey = record.purpose
          let purpose = purposes.get(purposeKey)
          if (purpose === undefined) {
            purpose = { purpose: purposeKey, calls: 0, tokens: 0, costCNY: 0 }
            purposes.set(purposeKey, purpose)
          }
          purpose.calls += usageCalls
          purpose.tokens += usageTokens
          purpose.costCNY += usageCost
          let day = daily.get(record.day)
          if (day === undefined) {
            day = { day: record.day, totalCNY: 0, tokens: 0, calls: 0 }
            daily.set(record.day, day)
          }
          day.totalCNY += usageCost
          day.tokens += usageTokens
          day.calls += usageCalls
          let session = sessionStats.get(usage.sessionId)
          if (session === undefined) {
            session = {
              id: usage.sessionId,
              calls: 0,
              tokens: 0,
              costCNY: 0,
              lastTime: 0,
              models: new Set(),
              purposes: new Set(),
            }
            sessionStats.set(usage.sessionId, session)
          }
          session.calls += usageCalls
          session.tokens += usageTokens
          session.costCNY += usageCost
          session.lastTime = Math.max(session.lastTime, count(usage.lastTime))
          session.models.add(record.model)
          session.purposes.add(record.purpose)
          if (firstDay === null || record.day < firstDay) firstDay = record.day
          if (lastDay === null || record.day > lastDay) lastDay = record.day
        }
      }
      const cacheReadTokens = inputTokens + cacheHitTokens + cacheWriteTokens
      const roundedPeriod = period => ({
        costCNY: round6(period.costCNY),
        tokens: period.tokens,
        calls: period.calls,
      })
      const projectTotal = round6(totalCNY)
      const sessionList = [...sessionStats.values()]
        .map(session => ({
          ...session,
          costCNY: round6(session.costCNY),
          share: projectTotal > 0 ? round6(session.costCNY) / projectTotal : 0,
          models: [...session.models],
          purposes: [...session.purposes],
        }))
        .sort((a, b) => b.costCNY - a.costCNY || b.tokens - a.tokens)
      return {
        project: { key, name: projectLabel },
        from: firstDay ?? today,
        to: lastDay ?? today,
        totalCNY: projectTotal,
        totalTokens,
        inputTokens,
        cacheHitTokens,
        cacheWriteTokens,
        outputTokens,
        calls,
        sessions: sessionStats.size,
        unpricedTokens,
        cacheHitRate: cacheReadTokens > 0 ? cacheHitTokens / cacheReadTokens : 0,
        cacheSavedCNY: round6(cacheSavedCNY),
        peak: roundedPeriod(peak),
        offpeak: roundedPeriod(offpeak),
        topSessions: sessionList.slice(0, TOP_SESSIONS),
        ...(allSessions ? { allSessions: sessionList } : {}),
        models: [...models.values()]
          .map(model => ({
            ...model,
            costCNY: round6(model.costCNY),
            cacheSavedCNY: round6(model.cacheSavedCNY),
            cacheHitRate: model.inputTokens + model.cacheHitTokens + model.cacheWriteTokens > 0
              ? model.cacheHitTokens / (model.inputTokens + model.cacheHitTokens + model.cacheWriteTokens)
              : 0,
          }))
          .sort((a, b) => b.costCNY - a.costCNY || b.tokens - a.tokens),
        purposes: [...purposes.values()]
          .map(purpose => ({ ...purpose, costCNY: round6(purpose.costCNY) }))
          .sort((a, b) => b.costCNY - a.costCNY || b.tokens - a.tokens),
        daily: [...daily.values()]
          .map(day => ({ ...day, totalCNY: round6(day.totalCNY) }))
          .sort((a, b) => a.day.localeCompare(b.day)),
      }
    }

    const weekDays = dayStrings.slice(-7)
    const monthStart = `${today.slice(0, 8)}01`
    const monthDays = dayStrings.filter(day => day >= monthStart && day <= today)
    const ranges = {
      today: { from: today, to: today, ...summarize(new Set([today]), allSessions) },
      week: { from: weekDays[0], to: today, ...summarize(new Set(weekDays), allSessions) },
      month: { from: monthStart, to: today, ...summarize(new Set(monthDays), allSessions) },
    }
    const historyTotal = records.reduce((sum, record) => sum + record.cost, 0)
    let currentSession
    if (sessionId !== undefined) {
      ranges.session = summarizeSession(sessionId, null, true)
      currentSession = {
        id: sessionId,
        today: summarizeSession(sessionId, new Set([today])),
        week: summarizeSession(sessionId, new Set(weekDays)),
        month: summarizeSession(sessionId, new Set(monthDays)),
      }
    }
    if (detailSession !== undefined) {
      const detail = summarizeSession(detailSession)
      ranges.detail = {
        ...detail,
        share: historyTotal > 0 ? detail.totalCNY / historyTotal : 0,
      }
    }
    if (detailProject !== undefined) {
      const detail = summarizeProject(detailProject)
      ranges.projectDetail = {
        ...detail,
        share: historyTotal > 0 ? detail.totalCNY / historyTotal : 0,
      }
    }

    const customFrom = parseDay(options.from)
    const customTo = parseDay(options.to)
    if (customFrom !== undefined && customTo !== undefined && customFrom <= customTo) {
      if (customTo < retentionFrom) {
        ranges.custom = {
          from: customFrom,
          to: customTo,
          requestedFrom: customFrom,
          requestedTo: customTo,
          outOfRetention: true,
          ...summarize(new Set(), allSessions),
        }
      }
      const start = customFrom > retentionFrom ? customFrom : retentionFrom
      const end = customTo < today ? customTo : today
      if (start <= end) {
        const startMs = Date.parse(`${start}T00:00:00+08:00`)
        const endMs = Date.parse(`${end}T00:00:00+08:00`)
        const customDays = []
        for (let time = startMs; time <= endMs; time += DAY_MS) customDays.push(beijingDate(time))
        const previousFrom = beijingDate(startMs - customDays.length * DAY_MS)
        const previousTo = beijingDate(startMs - DAY_MS)
        const previousPartial = previousFrom < retentionFrom
        const previousDays = []
        const previousStart = Math.max(
          Date.parse(`${previousFrom}T00:00:00+08:00`),
          Date.parse(`${retentionFrom}T00:00:00+08:00`),
        )
        const previousEnd = Date.parse(`${previousTo}T00:00:00+08:00`)
        for (let time = previousStart; time <= previousEnd; time += DAY_MS) {
          previousDays.push(beijingDate(time))
        }
        const { projects: previousProjects, ...previousSummary } = summarize(new Set(previousDays))
        ranges.custom = {
          from: start,
          to: end,
          requestedFrom: customFrom,
          requestedTo: customTo,
          clamped: start !== customFrom || end !== customTo,
          previousFrom,
          previousTo,
          previousPartial,
          previous: previousSummary,
          ...summarize(new Set(customDays), allSessions),
        }
      }
    }

    const [year, month] = today.split('-').map(Number)
    const dayOfMonth = Number(today.slice(8, 10))
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const remainingDays = daysInMonth - dayOfMonth + 1
    const budget = (limit, spent) => {
      if (!(limit > 0)) {
        return {
          limitCNY: 0,
          spentCNY: round6(spent),
          ratio: 0,
          remainingCNY: 0,
          overCNY: 0,
        }
      }
      const remainingCNY = round6(Math.max(0, limit - spent))
      const overCNY = round6(Math.max(0, spent - limit))
      return {
        limitCNY: round6(limit),
        spentCNY: round6(spent),
        ratio: spent / limit,
        remainingCNY,
        overCNY,
      }
    }
    const dailyBudget = budget(this.dailyBudgetCNY, ranges.today.totalCNY)
    const monthlyBase = budget(this.monthlyBudgetCNY, ranges.month.totalCNY)
    const monthlyRemaining = monthlyBase.remainingCNY
    const monthlyAllowance = this.monthlyBudgetCNY > 0 && monthlyRemaining > 0
      ? round6(monthlyRemaining / remainingDays)
      : 0
    const monthlyBudget = {
      ...monthlyBase,
      remainingDays,
      dailyAllowanceCNY: monthlyAllowance,
    }
    const budgets = { daily: dailyBudget, monthly: monthlyBudget }

    const dayElapsed = Math.max(0, Math.min(1, (now - dayStart) / DAY_MS))
    const monthStartMs = Date.parse(`${monthStart}T00:00:00+08:00`)
    const monthElapsedDays = Math.min(daysInMonth, Math.max(1, (now - monthStartMs) / DAY_MS))
    const projectedDay = ranges.today.totalCNY / Math.max(dayElapsed, 0.05)
    const projectedMonth = ranges.month.totalCNY / monthElapsedDays * daysInMonth
    const forecast = {
      day: {
        spentCNY: ranges.today.totalCNY,
        projectedCNY: round6(projectedDay),
        limitCNY: round6(this.dailyBudgetCNY),
        overBudget: this.dailyBudgetCNY > 0 && projectedDay > this.dailyBudgetCNY,
      },
      month: {
        spentCNY: ranges.month.totalCNY,
        projectedCNY: round6(projectedMonth),
        limitCNY: round6(this.monthlyBudgetCNY),
        overBudget: this.monthlyBudgetCNY > 0 && projectedMonth > this.monthlyBudgetCNY,
      },
      dailyAverage7dCNY: round6(ranges.week.totalCNY / 7),
    }
    const projectSpend = (projects, key) => {
      let total = 0
      for (const project of Array.isArray(projects) ? projects : []) {
        if (project === null || typeof project !== 'object') continue
        if (project.unassigned === true || project.key !== key) continue
        const amount = Number(project.totalCNY)
        if (Number.isFinite(amount) && amount > 0) total += amount
      }
      return total
    }
    const projectBudget = (limit, spent) => {
      const normalizedLimit = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : 0
      const base = budget(normalizedLimit, spent)
      return base
    }
    const projectBudgetEntries = []
    const configuredProjectBudgets = this.projectBudgets !== null
      && typeof this.projectBudgets === 'object'
      && !Array.isArray(this.projectBudgets)
      ? this.projectBudgets
      : {}
    for (const key of Object.keys(configuredProjectBudgets).sort()) {
      if (!PROJECT_KEY.test(key)) continue
      const configured = configuredProjectBudgets[key]
      if (configured === null || typeof configured !== 'object' || Array.isArray(configured)) continue
      const todaySpent = projectSpend(ranges.today.projects, key)
      const monthSpent = projectSpend(ranges.month.projects, key)
      const dayLimit = typeof configured.dailyCNY === 'number'
        && Number.isFinite(configured.dailyCNY)
        && configured.dailyCNY > 0
        ? configured.dailyCNY
        : 0
      const monthLimit = typeof configured.monthlyCNY === 'number'
        && Number.isFinite(configured.monthlyCNY)
        && configured.monthlyCNY > 0
        ? configured.monthlyCNY
        : 0
      const dailyInfo = projectBudget(dayLimit, todaySpent)
      const monthlyBase = projectBudget(monthLimit, monthSpent)
      const monthlyInfo = {
        ...monthlyBase,
        remainingDays,
        dailyAllowanceCNY: monthLimit > 0 && monthlyBase.remainingCNY > 0
          ? round6(monthlyBase.remainingCNY / remainingDays)
          : 0,
      }
      const projectedDay = todaySpent / Math.max(dayElapsed, 0.05)
      const projectedMonth = monthSpent / monthElapsedDays * daysInMonth
      projectBudgetEntries.push({
        key,
        name: projectNames.get(key) ?? null,
        daily: dailyInfo,
        monthly: monthlyInfo,
        forecast: {
          day: {
            spentCNY: round6(todaySpent),
            projectedCNY: round6(projectedDay),
            limitCNY: round6(dayLimit),
            overBudget: dayLimit > 0 && projectedDay > dayLimit,
          },
          month: {
            spentCNY: round6(monthSpent),
            projectedCNY: round6(projectedMonth),
            limitCNY: round6(monthLimit),
            overBudget: monthLimit > 0 && projectedMonth > monthLimit,
          },
        },
      })
    }

    let lastCall = null
    const storedLastCall = this.data.lastCall ?? null
    if (storedLastCall !== null) {
      const price = priceFor(this.pricing.prices, storedLastCall.provider, storedLastCall.model)
      let costCNY = 0
      if (price !== undefined) {
        costCNY = (storedLastCall.inputTokens * price.cacheMiss
          + storedLastCall.cacheHitTokens * price.cacheHit
          + storedLastCall.cacheWriteTokens * price.cacheWrite
          + storedLastCall.outputTokens * price.output) / 1_000_000
        if (storedLastCall.peak) costCNY *= this.pricing.peakMultiplier
      }
      lastCall = {
        ...storedLastCall,
        costCNY: round6(costCNY),
        priced: price !== undefined,
      }
    }

    return {
      currency: 'CNY',
      day: today,
      generatedAt: now,
      period: isPeak(now, this.pricing) ? 'peak' : 'offpeak',
      nextPeriod: nextPeriodChange(now, this.pricing),
      peakMultiplier: this.pricing.peakMultiplier,
      historyDays: this.historyDays,
      retention: { from: retentionFrom, days: this.historyDays },
      failedSessions: this.lastScanFailed,
      coverage: { liveSince: this.data.liveSince },
      readOnly: this.readOnly === true,
      alerts: {
        ...DEFAULT_ALERTS,
        ...this.alerts,
        anomaly: { ...DEFAULT_ALERTS.anomaly, ...this.alerts.anomaly },
        forecast: { ...DEFAULT_ALERTS.forecast, ...this.alerts.forecast },
        quietHours: { ...DEFAULT_ALERTS.quietHours, ...this.alerts.quietHours },
      },
      ranges,
      daily,
      trend,
      budgets,
      forecast,
      projectBudgets: projectBudgetEntries,
      lastCall,
      ...(currentSession === undefined ? {} : { currentSession }),
      // v1-compatible top-level view of today's summary.
      ...ranges.today,
    }
  }
}
