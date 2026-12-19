/**
 * Optional in-memory session metadata for the today-spend panel.
 *
 * Titles and working directories come from DSH's session query service. They
 * are never written to the ledger: a missing title only costs a temporary
 * fallback to the session id, and a failed read is retried later.
 */

const LIST_TTL_MS = 60_000
const TITLE_TTL_MS = 10 * 60 * 1000
const FAILURE_TTL_MS = 60_000
const TITLE_TIMEOUT_MS = 1_500
const TITLE_CONCURRENCY = 4
const MAX_METADATA_ENTRIES = 500

/**
 * Run one async mapper over items with bounded concurrency.
 * @template T
 * @param {readonly T[]} items - input items.
 * @param {number} limit - maximum concurrent calls.
 * @param {(item: T) => Promise<void>} mapper - per-item work.
 * @returns {Promise<void>}
 */
async function mapLimit(items, limit, mapper) {
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      await mapper(items[index])
    }
  })
  await Promise.all(workers)
}

/**
 * Last path segment of a working directory.
 * @param {unknown} cwd - session working directory.
 * @returns {string | undefined} project name, or undefined when unknown.
 */
function projectName(cwd) {
  if (typeof cwd !== 'string' || cwd.length === 0) return undefined
  const parts = cwd.split(/[\\/]+/).filter(part => part.length > 0)
  return parts.length === 0 ? undefined : parts[parts.length - 1]
}

export class SessionMetaCache {
  /**
   * @param {{ sessionQuery?: object, logger?: object, now?: () => number, titleTimeoutMs?: number }} [options] - dependencies.
   */
  constructor(options = {}) {
    this.sessionQuery = options.sessionQuery
    this.logger = options.logger
    this.now = typeof options.now === 'function' ? options.now : Date.now
    this.titleTimeoutMs = Number.isFinite(options.titleTimeoutMs) ? options.titleTimeoutMs : TITLE_TIMEOUT_MS
    this.maxEntries = Number.isFinite(options.maxEntries) && options.maxEntries > 0
      ? Math.floor(options.maxEntries)
      : MAX_METADATA_ENTRIES
    this.listAt = Number.NEGATIVE_INFINITY
    this.listPromise = null
    this.refreshPromise = null
    /** @type {Set<string>} */
    this.refreshIds = new Set()
    /** @type {Set<string>} */
    this.listIds = new Set()
    /** @type {Map<string, string | undefined>} */
    this.projects = new Map()
    /** @type {Map<string, { title?: string, at?: number, failedAt?: number }>} */
    this.titles = new Map()
  }

  /**
   * Refresh the session list when stale, then read stale titles for the given
   * ids. Ids supplied while a refresh is in flight join the running pass and
   * are covered before the shared promise settles. Never throws: every
   * failure only delays the next attempt.
   * @param {Iterable<string>} [ids] - session ids currently visible in the ledger.
   * @returns {Promise<boolean>} whether the session list refresh succeeded.
   */
  refresh(ids = []) {
    for (const id of ids) {
      if (typeof id === 'string' && id.length > 0) this.refreshIds.add(id)
    }
    if (this.refreshPromise === null) this.refreshPromise = this.drainRefresh()
    return this.refreshPromise
  }

  /**
   * Run pending refresh passes until every id queued during the active pass
   * has been covered. Keeps one shared promise for all concurrent callers.
   * @returns {Promise<boolean>} whether the last session list refresh succeeded.
   */
  async drainRefresh() {
    const allIds = new Set()
    let listed = false
    let first = true
    try {
      while (first || this.refreshIds.size > 0) {
        first = false
        const batch = [...this.refreshIds]
        this.refreshIds.clear()
        for (const id of batch) allIds.add(id)
        listed = await this.performRefresh([...allIds])
      }
      return listed
    } finally {
      this.refreshPromise = null
    }
  }

  /**
   * Perform one metadata refresh and prune entries that no longer belong to
   * the ledger or the Host's session list.
   * @param {Iterable<string>} ids - session ids currently visible in the ledger.
   * @returns {Promise<boolean>} whether the session list refresh succeeded.
   */
  async performRefresh(ids) {
    const listed = await this.refreshList()
    const wanted = [...new Set(Array.from(ids).filter(id => typeof id === 'string' && id.length > 0))]
    const now = this.now()
    const stale = wanted.filter(id => {
      const entry = this.titles.get(id)
      if (entry === undefined) return true
      if (Number.isFinite(entry.failedAt)) return now - entry.failedAt >= FAILURE_TTL_MS
      return !(now - (entry.at ?? 0) < TITLE_TTL_MS)
    })
    await mapLimit(stale, TITLE_CONCURRENCY, async id => {
      await this.readTitle(id)
    })
    this.prune(wanted)
    return listed
  }

  /**
   * Drop metadata for sessions that appear in neither the ledger nor the last
   * known Host session list. Entries whose last failure is still inside the
   * retry window are kept briefly so a flickering list does not cause an
   * immediate reread; every map is capped to `maxEntries`.
   * @param {readonly string[]} wanted - ledger session ids.
   */
  prune(wanted) {
    const now = this.now()
    const keep = new Set(wanted)
    for (const id of this.listIds) keep.add(id)
    for (const [id, entry] of this.titles) {
      if (keep.has(id)) continue
      const retrying = Number.isFinite(entry.failedAt) && now - entry.failedAt < FAILURE_TTL_MS
      if (!retrying) this.titles.delete(id)
    }
    for (const id of this.projects.keys()) {
      if (!keep.has(id)) this.projects.delete(id)
    }
    this.trimTitles()
    this.trimProjects()
  }

  /** @param {Map<string, object>} map - titles map to cap. */
  trimTitles() {
    if (this.titles.size <= this.maxEntries) return
    const oldest = [...this.titles.entries()].sort((a, b) => {
      const left = Math.max(a[1].at ?? 0, a[1].failedAt ?? 0)
      const right = Math.max(b[1].at ?? 0, b[1].failedAt ?? 0)
      return left - right
    })
    const removeCount = this.titles.size - this.maxEntries
    for (let index = 0; index < removeCount; index += 1) {
      this.titles.delete(oldest[index][0])
    }
  }

  /** Cap the project map, keeping the most recently listed entries. */
  trimProjects() {
    if (this.projects.size <= this.maxEntries) return
    const removeCount = this.projects.size - this.maxEntries
    let removed = 0
    for (const id of this.projects.keys()) {
      if (removed >= removeCount) break
      this.projects.delete(id)
      removed += 1
    }
  }

  /**
   * Refresh the id → project map from `listSessions()` at most once per minute.
   * @returns {Promise<boolean>} whether the list is usable.
   */
  async refreshList() {
    if (typeof this.sessionQuery?.listSessions !== 'function') return false
    const now = this.now()
    if (now - this.listAt < LIST_TTL_MS) return true
    if (this.listPromise !== null) return this.listPromise
    this.listPromise = (async () => {
      try {
        const records = await this.sessionQuery.listSessions()
        const projects = new Map()
        const listIds = new Set()
        for (const record of Array.isArray(records) ? records : []) {
          const id = record?.header?.id
          if (typeof id !== 'string' || id.length === 0) continue
          listIds.add(id)
          if (!projects.has(id)) projects.set(id, projectName(record.header.cwd))
        }
        this.projects = projects
        this.listIds = listIds
        return true
      } catch (error) {
        this.logger?.warn?.('today-spend: session list metadata failed', error)
        return false
      } finally {
        this.listAt = this.now()
        this.listPromise = null
      }
    })()
    return this.listPromise
  }

  /**
   * Read one session title with a short timeout. Missing titles are cached for
   * the normal TTL; failures are retried after a minute.
   * @param {string} id - session id.
   * @returns {Promise<void>}
   */
  async readTitle(id) {
    if (typeof this.sessionQuery?.readTitle !== 'function') {
      this.titles.set(id, { at: this.now() })
      return
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined
    let timer
    const timeout = controller !== undefined && this.titleTimeoutMs > 0
      ? new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error('session title read timed out'))
        }, this.titleTimeoutMs)
      })
      : null
    try {
      const read = Promise.resolve().then(() => this.sessionQuery.readTitle(id, controller?.signal))
      const snapshot = timeout === null ? await read : await Promise.race([read, timeout])
      const title = typeof snapshot?.title === 'string' && snapshot.title.trim().length > 0
        ? snapshot.title.trim()
        : undefined
      this.titles.set(id, { title, at: this.now() })
    } catch (error) {
      const previous = this.titles.get(id)
      const entry = { failedAt: this.now() }
      if (typeof previous?.title === 'string' && previous.title.length > 0) entry.title = previous.title
      if (Number.isFinite(previous?.at)) entry.at = previous.at
      this.titles.set(id, entry)
      this.logger?.warn?.('today-spend: session title read failed', error)
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  /**
   * Cached title and project for one session.
   * @param {string} id - session id.
   * @returns {{ title?: string, project?: string }} metadata, possibly empty.
   */
  metaFor(id) {
    const entry = this.titles.get(id)
    const project = this.projects.get(id)
    const meta = {}
    if (typeof entry?.title === 'string' && entry.title.length > 0) meta.title = entry.title
    if (typeof project === 'string' && project.length > 0) meta.project = project
    return meta
  }

  /**
   * Attach metadata to one session summary.
   * @param {object} session - session summary.
   * @returns {object} decorated summary, or the original when nothing is cached.
   */
  decorateSession(session) {
    if (session === null || typeof session !== 'object') return session
    const id = session.id ?? session.sessionId
    if (typeof id !== 'string' || id.length === 0) return session
    const meta = this.metaFor(id)
    return Object.keys(meta).length === 0 ? session : { ...session, ...meta }
  }

  /**
   * Decorate every session list in one range.
   * @param {object} range - today / week / month / custom / detail range.
   * @returns {object} decorated range.
   */
  decorateRange(range) {
    if (range === null || typeof range !== 'object') return range
    const decorated = { ...range }
    if (Array.isArray(range.topSessions)) {
      decorated.topSessions = range.topSessions.map(session => this.decorateSession(session))
    }
    if (Array.isArray(range.allSessions)) {
      decorated.allSessions = range.allSessions.map(session => this.decorateSession(session))
    }
    return this.decorateSession(decorated)
  }

  /**
   * Decorate a whole snapshot without mutating the Host copy.
   * @param {object} snapshot - ledger snapshot.
   * @returns {object} snapshot with optional `title` / `project` fields.
   */
  decorateSnapshot(snapshot) {
    if (snapshot === null || typeof snapshot !== 'object') return snapshot
    const ranges = {}
    for (const [key, range] of Object.entries(snapshot.ranges ?? {})) {
      ranges[key] = this.decorateRange(range)
    }
    const decorated = { ...snapshot, ranges }
    if (snapshot.currentSession !== undefined) {
      decorated.currentSession = this.decorateSession(snapshot.currentSession)
    }
    if (Array.isArray(snapshot.topSessions)) {
      decorated.topSessions = snapshot.topSessions.map(session => this.decorateSession(session))
    }
    return decorated
  }
}
