import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LedgerStore } from '../ledger.js'
import { DAY_MS, beijingDate, resolvePricing, startOfBeijingDay } from '../pricing.js'

const HOUR_MS = 60 * 60 * 1000

function storeOptions(filePath, overrides = {}) {
  return {
    ctx: { logger: { warn() {} } },
    pricing: resolvePricing({}),
    historyDays: 35,
    dailyBudgetCNY: 5,
    monthlyBudgetCNY: 100,
    filePath,
    ...overrides,
  }
}

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-test-'))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function usage(time, sessionId, overrides = {}) {
  return {
    time,
    sessionId,
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    purpose: 'assistant',
    usage: { inputTokens: 1_000_000, outputTokens: 100_000 },
    ...overrides,
  }
}

function bucket(overrides = {}) {
  return {
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    purpose: 'assistant',
    peak: false,
    calls: 1,
    inputTokens: 1_000_000,
    cacheHitTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    sessions: {},
    sessionUsage: {},
    ...overrides,
  }
}

async function writeLedger(filePath, data) {
  await fs.writeFile(filePath, JSON.stringify({
    version: 2,
    liveSince: Date.now() - 86_400_000,
    historyDays: 35,
    updatedAt: Date.now(),
    days: {},
    cursors: {},
    ...data,
  }), 'utf8')
}

test('adds usage, prices it, and attributes it to sessions', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const store = new LedgerStore(storeOptions(filePath))
    const dayStart = startOfBeijingDay(Date.now())

    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-a'))
    store.addUsage(usage(dayStart + 20 * HOUR_MS, 'session-b', {
      usage: { inputTokens: 500_000, cacheReadTokens: 500, outputTokens: 50_000 },
    }))

    const snapshot = store.snapshot(dayStart + 23 * HOUR_MS)
    const today = snapshot.ranges.today
    assert.equal(today.calls, 2)
    assert.equal(today.sessions, 2)
    assert.ok(today.totalCNY > 0)
    assert.ok(today.cacheHitRate > 0)
    assert.equal(today.topSessions.length, 2)
    assert.equal(today.topSessions[0].id, 'session-a')
    assert.equal(today.topSessions[0].calls, 1)
    assert.ok(Math.abs(
      today.topSessions.reduce((sum, session) => sum + session.costCNY, 0) - today.totalCNY,
    ) < 1e-5)

    await store.flush()
    const reloaded = new LedgerStore(storeOptions(filePath))
    await reloaded.load()
    const again = reloaded.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(again.calls, 2)
    assert.equal(again.topSessions[0].id, 'session-a')
  })
})

test('lastCall keeps the chronologically newest call during a backfill', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const store = new LedgerStore(storeOptions(filePath))
    const dayStart = startOfBeijingDay(Date.now())
    const older = dayStart + 9 * HOUR_MS
    const newer = dayStart + 15 * HOUR_MS

    store.addUsage(usage(newer, 'session-new'))
    store.addUsage(usage(older, 'session-old'))

    const lastCall = store.snapshot(dayStart + 23 * HOUR_MS).lastCall
    assert.equal(lastCall.time, newer)
    assert.equal(lastCall.sessionId, 'session-new')
  })
})

test('migrates a version-1 ledger and keeps a backup', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const today = beijingDate(Date.now())
    await fs.writeFile(filePath, JSON.stringify({
      version: 1,
      liveSince: Date.now() - 86_400_000,
      historyDays: 35,
      updatedAt: Date.now(),
      days: { [today]: { buckets: {} } },
      cursors: { 'session-a': 3 },
    }), 'utf8')

    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    assert.equal(store.data.version, 2)
    assert.equal(store.data.cursors['session-a'], 3)
    assert.equal(store.data.days[today] !== undefined, true)

    const entries = await fs.readdir(dir)
    assert.ok(entries.includes('ledger.json.bak'))
  })
})

test('restores a corrupt live ledger from the newest usable backup', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const today = beijingDate(Date.now())
    await writeLedger(filePath, {
      liveSince: 1234,
      days: {
        [today]: {
          buckets: {
            live: bucket({ purpose: 'auto-review', inputTokens: 50_000 }),
          },
        },
      },
    })

    const first = new LedgerStore(storeOptions(filePath))
    await first.load()
    assert.ok((await fs.readdir(dir)).includes('ledger.json.bak'))

    await fs.writeFile(filePath, '{broken', 'utf8')
    const restored = new LedgerStore(storeOptions(filePath))
    await restored.load()
    assert.equal(restored.restoredFrom, `${filePath}.bak`)
    assert.equal(restored.data.liveSince, 1234)
    assert.ok(restored.data.days[today].buckets.live !== undefined)

    const repaired = JSON.parse(await fs.readFile(filePath, 'utf8'))
    assert.equal(repaired.liveSince, 1234)
    const entries = await fs.readdir(dir)
    assert.ok(entries.some(name => name.startsWith('ledger.json.invalid-json.') && name.endsWith('.bak')))
  })
})

test('rotates five rolling backups and drops the oldest generation', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    for (let generation = 1; generation <= 6; generation += 1) {
      await writeLedger(filePath, { liveSince: generation })
      const store = new LedgerStore(storeOptions(filePath))
      await store.load()
      await store.dispose()
    }

    const entries = await fs.readdir(dir)
    for (let index = 1; index <= 4; index += 1) {
      assert.ok(entries.includes(`ledger.json.bak.${index}`), `backup ${index} exists`)
    }
    assert.equal(entries.includes('ledger.json.bak.5'), false)

    const newest = JSON.parse(await fs.readFile(`${filePath}.bak`, 'utf8'))
    const oldest = JSON.parse(await fs.readFile(`${filePath}.bak.4`, 'utf8'))
    assert.equal(newest.liveSince, 6)
    assert.equal(oldest.liveSince, 2)
  })
})

test('falls back to an empty ledger when every backup is unusable', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    await fs.writeFile(filePath, '{broken', 'utf8')
    await fs.writeFile(`${filePath}.bak`, '{also broken', 'utf8')

    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    assert.equal(store.restoredFrom, null)
    assert.deepEqual(store.data.days, {})
    assert.equal((await fs.stat(`${filePath}.bak`)).isFile(), true)
  })
})

test('retries failed sessions on the next scan and folds them once', async () => {
  await withTempDir(async dir => {
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json')))
    let fail = true
    let reads = 0
    const event = {
      seq: 1,
      time: startOfBeijingDay(Date.now()) + 10 * HOUR_MS,
      type: 'assistant/message',
      data: {
        message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
        usage: { inputTokens: 1_000_000, outputTokens: 0 },
      },
    }
    const sessionQuery = {
      async listSessions() {
        return [{ header: { id: 'flaky' } }]
      },
      async readSession() {
        reads += 1
        if (fail) throw new Error('temporarily unavailable')
        return { inheritedEventCount: 0, events: [event] }
      },
    }

    const first = await store.scan(sessionQuery)
    assert.equal(first.failed, 1)
    assert.equal(store.lastScanFailed, 1)

    fail = false
    const second = await store.scan(sessionQuery)
    assert.equal(second.failed, 0)
    assert.equal(store.lastScanFailed, 0)
    assert.equal(reads, 2)
    assert.equal(store.snapshot(Date.now()).ranges.today.calls, 1)

    const third = await store.scan(sessionQuery)
    assert.equal(third.failed, 0)
    assert.equal(store.snapshot(Date.now()).ranges.today.calls, 1)
  })
})

test('preserves invalid JSON instead of overwriting it', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    await fs.writeFile(filePath, '{not json', 'utf8')

    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    assert.deepEqual(store.data.days, {})

    const entries = await fs.readdir(dir)
    assert.ok(entries.some(name => name.startsWith('ledger.json.invalid-json.') && name.endsWith('.bak')))
    assert.equal(entries.includes('ledger.json'), false)
  })
})

test('preserves an unreadable path and starts a new ledger', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    await fs.mkdir(filePath)

    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    assert.equal(store.readOnly, false)
    assert.deepEqual(store.data.days, {})

    const entries = await fs.readdir(dir)
    const preserved = entries.find(name => name.startsWith('ledger.json.read-failed.'))
    assert.ok(preserved !== undefined)
    assert.equal((await fs.stat(path.join(dir, preserved))).isDirectory(), true)

    store.addUsage(usage(startOfBeijingDay(Date.now()) + 10 * HOUR_MS, 'session-a'))
    await store.flush()
    assert.equal((await fs.stat(filePath)).isFile(), true)
  })
})

test('runs read-only when an unreadable ledger cannot be moved aside', async t => {
  if (process.platform === 'win32' || process.getuid?.() === 0) {
    t.skip('needs a non-root POSIX user')
    return
  }
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    await fs.mkdir(filePath)
    await fs.chmod(dir, 0o500)
    try {
      const store = new LedgerStore(storeOptions(filePath))
      await store.load()
      assert.equal(store.readOnly, true)
      await fs.chmod(dir, 0o700)
      store.addUsage(usage(startOfBeijingDay(Date.now()) + 10 * HOUR_MS, 'session-a'))
      await store.flush()
      assert.equal((await fs.stat(filePath)).isDirectory(), true)
    } finally {
      await fs.chmod(dir, 0o700).catch(() => {})
    }
  })
})

test('keeps only the five most expensive sessions in the ranking', async () => {
  await withTempDir(async dir => {
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json')))
    const dayStart = startOfBeijingDay(Date.now())
    for (let index = 1; index <= 6; index += 1) {
      store.addUsage(usage(dayStart + index * HOUR_MS, `session-${index}`, {
        usage: { inputTokens: index * 100_000, outputTokens: 0 },
      }))
    }

    const today = store.snapshot(dayStart + 12 * HOUR_MS).ranges.today
    assert.equal(today.sessions, 6)
    assert.deepEqual(today.topSessions.map(session => session.id), [
      'session-6', 'session-5', 'session-4', 'session-3', 'session-2',
    ])
    assert.ok(today.topSessions.every(session => session.calls === 1))
  })
})

test('builds current-session summaries and an opt-in full session list', async () => {
  await withTempDir(async dir => {
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json')))
    const dayStart = startOfBeijingDay(Date.now())

    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-a', {
      usage: { inputTokens: 1_000_000, cacheReadTokens: 500_000, outputTokens: 100_000 },
    }))
    store.addUsage(usage(dayStart + 11 * HOUR_MS, 'session-b', {
      model: 'deepseek-v4-pro',
      purpose: 'auto-review',
      usage: { inputTokens: 200_000, outputTokens: 10_000 },
    }))

    const snapshot = store.snapshot(dayStart + 12 * HOUR_MS, { sessionId: 'session-a' })
    assert.equal(snapshot.currentSession.id, 'session-a')
    assert.equal(snapshot.currentSession.today.calls, 1)
    assert.equal(snapshot.currentSession.week.calls, 1)
    assert.equal(snapshot.currentSession.month.calls, 1)
    assert.equal(snapshot.ranges.session.id, 'session-a')
    assert.equal(snapshot.ranges.session.calls, 1)
    assert.equal(snapshot.ranges.session.sessions, 1)
    assert.equal(snapshot.ranges.session.models[0].model, 'deepseek-flash')
    assert.equal(snapshot.ranges.session.purposes[0].purpose, 'assistant')
    assert.ok(snapshot.ranges.session.daily.length > 0)

    const ranked = snapshot.ranges.today.topSessions.find(session => session.id === 'session-a')
    assert.ok(Math.abs(snapshot.ranges.session.totalCNY - ranked.costCNY) < 1e-9)
    assert.equal(snapshot.ranges.today.allSessions, undefined)

    const plain = store.snapshot(dayStart + 12 * HOUR_MS)
    assert.equal(plain.ranges.session, undefined)
    assert.equal(plain.currentSession, undefined)
    assert.equal(plain.ranges.today.calls, 2)

    const full = store.snapshot(dayStart + 12 * HOUR_MS, { allSessions: true })
    assert.equal(full.ranges.today.allSessions.length, 2)
    assert.ok(full.ranges.today.topSessions[0].share > 0)
    assert.ok(Math.abs(
      full.ranges.today.allSessions.reduce((sum, session) => sum + session.share, 0) - 1,
    ) < 1e-9)

    const empty = store.snapshot(dayStart + 12 * HOUR_MS, { sessionId: 'missing' })
    assert.equal(empty.ranges.session.calls, 0)
    assert.equal(empty.ranges.session.sessions, 0)
    assert.equal(empty.currentSession.today.totalCNY, 0)
  })
})

test('builds a session detail range only when requested', async () => {
  await withTempDir(async dir => {
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json')))
    const dayStart = startOfBeijingDay(Date.now())

    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-a', {
      usage: { inputTokens: 1_000_000, cacheReadTokens: 500_000, outputTokens: 100_000 },
    }))
    store.addUsage(usage(dayStart + 11 * HOUR_MS, 'session-b', {
      model: 'deepseek-v4-pro',
      usage: { inputTokens: 200_000, outputTokens: 10_000 },
    }))

    const plain = store.snapshot(dayStart + 12 * HOUR_MS)
    assert.equal(plain.ranges.detail, undefined)

    const snapshot = store.snapshot(dayStart + 12 * HOUR_MS, {
      sessionId: 'session-b',
      detailSession: 'session-a',
    })
    const detail = snapshot.ranges.detail
    assert.equal(detail.id, 'session-a')
    assert.equal(detail.calls, 1)
    assert.equal(detail.sessions, 1)
    assert.equal(detail.totalTokens, 1_600_000)
    assert.equal(detail.models[0].model, 'deepseek-flash')
    assert.equal(detail.purposes[0].purpose, 'assistant')
    assert.equal(detail.daily.length, 1)
    assert.ok(detail.share > 0 && detail.share <= 1)
    assert.equal(snapshot.ranges.session.id, 'session-b')

    const ranked = snapshot.ranges.today.topSessions.find(session => session.id === 'session-a')
    assert.ok(Math.abs(detail.totalCNY - ranked.costCNY) < 1e-9)

    const missing = store.snapshot(dayStart + 12 * HOUR_MS, { detailSession: 'missing' }).ranges.detail
    assert.equal(missing.id, 'missing')
    assert.equal(missing.calls, 0)
    assert.equal(missing.sessions, 0)
    assert.equal(missing.totalCNY, 0)
    assert.deepEqual(missing.daily, [])
    assert.equal(missing.from, beijingDate(dayStart + 12 * HOUR_MS))
    assert.equal(missing.to, beijingDate(dayStart + 12 * HOUR_MS))
  })
})

test('builds custom ranges with an equal-length previous comparison', async () => {
  await withTempDir(async dir => {
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json')))
    const dayStart = startOfBeijingDay(Date.now())
    const now = dayStart + 12 * HOUR_MS
    const today = beijingDate(now)
    const yesterday = beijingDate(dayStart - DAY_MS)
    const twoDaysAgo = beijingDate(dayStart - 2 * DAY_MS)
    const threeDaysAgo = beijingDate(dayStart - 3 * DAY_MS)

    store.addUsage(usage(dayStart - 3 * DAY_MS + 10 * HOUR_MS, 'session-prev'))
    store.addUsage(usage(dayStart - DAY_MS + 10 * HOUR_MS, 'session-yesterday'))
    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-today'))

    const snapshot = store.snapshot(now, { from: yesterday, to: today })
    const custom = snapshot.ranges.custom
    assert.equal(custom.from, yesterday)
    assert.equal(custom.to, today)
    assert.equal(custom.requestedFrom, yesterday)
    assert.equal(custom.requestedTo, today)
    assert.equal(custom.clamped, false)
    assert.equal(custom.calls, 2)
    assert.equal(custom.sessions, 2)
    assert.equal(custom.previousFrom, threeDaysAgo)
    assert.equal(custom.previousTo, twoDaysAgo)
    assert.equal(custom.previousPartial, false)
    assert.equal(custom.previous.calls, 1)
    assert.equal(snapshot.retention.from, beijingDate(dayStart - 34 * DAY_MS))
    assert.equal(snapshot.retention.days, 35)

    const sum = snapshot.daily
      .filter(day => day.day >= custom.from && day.day <= custom.to)
      .reduce((total, day) => total + day.totalCNY, 0)
    assert.ok(Math.abs(custom.totalCNY - sum) < 1e-6)
    const previousSum = snapshot.daily
      .filter(day => day.day >= custom.previousFrom && day.day <= custom.previousTo)
      .reduce((total, day) => total + day.totalCNY, 0)
    assert.ok(Math.abs(custom.previous.totalCNY - previousSum) < 1e-6)

    const all = store.snapshot(now, { from: yesterday, to: today, allSessions: true }).ranges.custom
    assert.equal(all.allSessions.length, 2)

    const clamped = store.snapshot(now, { from: '2020-01-01', to: today }).ranges.custom
    assert.equal(clamped.from, snapshot.retention.from)
    assert.equal(clamped.clamped, true)
    assert.equal(clamped.previousPartial, true)
    assert.equal(clamped.previous.calls, 0)

    const oldFrom = beijingDate(dayStart - 60 * DAY_MS)
    const oldTo = beijingDate(dayStart - 40 * DAY_MS)
    const oldRange = store.snapshot(now, { from: oldFrom, to: oldTo, allSessions: true }).ranges.custom
    assert.equal(oldRange.from, oldFrom)
    assert.equal(oldRange.to, oldTo)
    assert.equal(oldRange.requestedFrom, oldFrom)
    assert.equal(oldRange.requestedTo, oldTo)
    assert.equal(oldRange.outOfRetention, true)
    assert.equal(oldRange.calls, 0)
    assert.equal(oldRange.sessions, 0)
    assert.equal(oldRange.totalCNY, 0)
    assert.equal(oldRange.totalTokens, 0)
    assert.deepEqual(oldRange.models, [])
    assert.deepEqual(oldRange.purposes, [])
    assert.deepEqual(oldRange.topSessions, [])
    assert.deepEqual(oldRange.allSessions, [])
    assert.equal(oldRange.previous, undefined)
    assert.equal(oldRange.clamped, undefined)

    const reversed = store.snapshot(now, { from: today, to: yesterday }).ranges.custom
    assert.equal(reversed, undefined)
    const invalid = store.snapshot(now, { from: '2026-02-30', to: today }).ranges.custom
    assert.equal(invalid, undefined)
    const missing = store.snapshot(now, { from: yesterday }).ranges.custom
    assert.equal(missing, undefined)
    const futureDay = beijingDate(dayStart + DAY_MS)
    const future = store.snapshot(now, { from: futureDay, to: futureDay }).ranges.custom
    assert.equal(future, undefined)
  })
})

test('increasing historyDays rebuilds logged buckets and keeps live-only calls', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const today = beijingDate(Date.now())
    await writeLedger(filePath, {
      days: {
        [today]: {
          buckets: {
            logged: bucket({
              sessions: { 'session-old': true },
              sessionUsage: {
                'session-old': {
                  calls: 1,
                  tokens: 1_000_000,
                  inputTokens: 1_000_000,
                  cacheHitTokens: 0,
                  cacheWriteTokens: 0,
                  outputTokens: 0,
                  lastTime: Date.now(),
                },
              },
            }),
            live: bucket({ purpose: 'auto-review', inputTokens: 50_000 }),
          },
        },
      },
      cursors: { 'session-old': 5 },
    })

    const store = new LedgerStore(storeOptions(filePath, { historyDays: 60 }))
    await store.load()
    assert.equal(store.data.historyDays, 60)
    assert.deepEqual(store.data.cursors, {})
    assert.deepEqual(Object.keys(store.data.days[today].buckets), ['live'])

    const todayRange = store.snapshot(Date.now()).ranges.today
    assert.equal(todayRange.calls, 1)
    assert.equal(todayRange.sessions, 0)
    assert.ok(Math.abs(todayRange.totalCNY - 0.05) < 1e-6)
  })
})

test('trim drops days outside the history window', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const recent = beijingDate(dayStart - DAY_MS)
    const old = beijingDate(dayStart - 40 * DAY_MS)
    await writeLedger(filePath, {
      days: {
        [old]: { buckets: { old: bucket() } },
        [recent]: { buckets: { recent: bucket() } },
      },
    })

    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    assert.equal(store.data.days[old], undefined)
    assert.ok(store.data.days[recent] !== undefined)
  })
})

test('old buckets without sessionUsage price totals but skip the ranking', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const today = beijingDate(Date.now())
    const legacy = bucket({ sessions: { legacy: true } })
    delete legacy.sessionUsage
    await writeLedger(filePath, {
      days: { [today]: { buckets: { legacy } } },
    })

    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    const todayRange = store.snapshot(startOfBeijingDay(Date.now()) + 12 * HOUR_MS).ranges.today
    assert.equal(todayRange.sessions, 1)
    assert.deepEqual(todayRange.topSessions, [])
    assert.ok(Math.abs(todayRange.totalCNY - 1) < 1e-6)
  })
})

test('splits cache hits by period and projects the day spend', async () => {
  await withTempDir(async dir => {
    const today = beijingDate(Date.now())
    const dayStart = startOfBeijingDay(Date.now())
    const pricing = resolvePricing({ makeupWorkdays: [today] })
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json'), {
      pricing,
      dailyBudgetCNY: 1,
    }))
    const cached = { inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 0 }

    store.addUsage(usage(dayStart + 3 * HOUR_MS, 'session-offpeak', { usage: cached }))
    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-peak', { usage: cached }))

    const snapshot = store.snapshot(dayStart + 12 * HOUR_MS)
    const todayRange = snapshot.ranges.today
    assert.equal(todayRange.peak.calls, 1)
    assert.equal(todayRange.offpeak.calls, 1)
    assert.ok(Math.abs(todayRange.offpeak.costCNY - 1.02) < 1e-6)
    assert.ok(Math.abs(todayRange.peak.costCNY - 2.04) < 1e-6)
    assert.equal(todayRange.cacheHitRate, 0.5)
    assert.ok(Math.abs(todayRange.cacheSavedCNY - 2.94) < 1e-6)
    assert.equal(snapshot.forecast.day.spentCNY, todayRange.totalCNY)
    assert.ok(Math.abs(snapshot.forecast.day.projectedCNY - todayRange.totalCNY * 2) < 1e-6)
    assert.equal(snapshot.forecast.day.limitCNY, 1)
    assert.equal(snapshot.forecast.day.overBudget, true)
  })
})

test('trend summarizes recent months inside retention and counts over-budget days', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const now = Date.parse('2026-12-16T12:00:00+08:00')
    const realNow = Date.now
    Date.now = () => now
    try {
      await writeLedger(filePath, {
        historyDays: 120,
        days: {
          '2026-08-25': { buckets: { a: bucket() } },
          '2026-10-15': { buckets: { a: bucket() } },
          '2026-11-01': { buckets: { a: bucket() } },
          '2026-11-30': { buckets: { a: bucket() } },
          '2026-12-01': { buckets: { a: bucket() } },
          '2026-12-16': { buckets: { a: bucket() } },
        },
      })
      const store = new LedgerStore(storeOptions(filePath, {
        historyDays: 120,
        dailyBudgetCNY: 0.000001,
      }))
      await store.load()
      const snapshot = store.snapshot(now)
      const months = snapshot.trend.months
      assert.deepEqual(months.map(month => month.month), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'])
      assert.equal(months[0].partial, true)
      assert.equal(months[3].partial, false)
      const december = months.find(month => month.month === '2026-12')
      const november = months.find(month => month.month === '2026-11')
      assert.equal(december.current, true)
      assert.equal(december.from, '2026-12-01')
      assert.equal(december.to, '2026-12-16')
      assert.equal(december.days, 16)

      const novemberRows = snapshot.daily.filter(row => row.day.startsWith('2026-11'))
      const novemberTotal = novemberRows.reduce((sum, row) => sum + row.totalCNY, 0)
      assert.ok(Math.abs(november.totalCNY - novemberTotal) < 1e-6)
      assert.equal(november.days, 30)
      assert.ok(Math.abs(november.averageCNY - novemberTotal / 30) < 1e-6)
      assert.equal(november.overDays, 2)
      assert.equal(snapshot.trend.overDays, 6)
      assert.equal(months.at(-1).from.slice(0, 7), '2026-12')
    } finally {
      Date.now = realNow
    }
  })
})

test('trend crosses years, keeps at most six months, and ignores disabled budgets', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    await writeLedger(filePath, {
      historyDays: 365,
      days: {
        '2026-12-15': { buckets: { a: bucket() } },
        '2027-01-04': { buckets: { a: bucket() } },
      },
    })
    const now = Date.parse('2027-01-05T12:00:00+08:00')
    const store = new LedgerStore(storeOptions(filePath, {
      historyDays: 365,
      dailyBudgetCNY: 0,
    }))
    await store.load()
    const snapshot = store.snapshot(now)
    assert.equal(snapshot.trend.months.length, 6)
    const names = snapshot.trend.months.map(month => month.month)
    assert.equal(names.at(-2), '2026-12')
    assert.equal(names.at(-1), '2027-01')
    assert.equal(snapshot.trend.months.at(-1).current, true)
    assert.equal(snapshot.trend.months.at(-1).overDays, 0)
    assert.equal(snapshot.trend.overDays, 0)
  })
})

async function writeLedgerFile(filePath, data) {
  await fs.writeFile(filePath, JSON.stringify({
    version: 2,
    liveSince: Date.now() - 86_400_000,
    historyDays: 35,
    updatedAt: Date.now(),
    days: {},
    cursors: {},
    ...data,
  }), 'utf8')
}

test('backup list is newest first, marks corrupt files, and restores whitelisted generations', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const store = new LedgerStore(storeOptions(filePath))
    const dayStart = startOfBeijingDay(Date.now())
    const day = beijingDate(dayStart)
    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-current'))
    await store.flush()

    await writeLedgerFile(`${filePath}.bak`, {
      days: {
        [day]: {
          buckets: {
            a: bucket({
              sessions: { 'session-backup': true },
              sessionUsage: {
                'session-backup': {
                  calls: 1,
                  tokens: 1_100_000,
                  inputTokens: 1_000_000,
                  outputTokens: 100_000,
                  lastTime: dayStart,
                },
              },
            }),
          },
        },
      },
    })
    await writeLedgerFile(`${filePath}.bak.1`, { days: { [day]: { buckets: { a: bucket() } } } })
    await fs.writeFile(`${filePath}.bak.2`, '{broken', 'utf8')
    const newest = new Date(Date.now() - 60_000)
    const middle = new Date(Date.now() - 5 * 60_000)
    const oldest = new Date(Date.now() - 10 * 60_000)
    await fs.utimes(`${filePath}.bak`, newest, newest)
    await fs.utimes(`${filePath}.bak.2`, middle, middle)
    await fs.utimes(`${filePath}.bak.1`, oldest, oldest)

    const listed = await store.listBackups()
    assert.deepEqual(listed.map(item => item.generation), ['bak', 'bak.2', 'bak.1'])
    assert.equal(listed[0].valid, true)
    assert.equal(listed[0].days, 1)
    assert.equal(listed[1].valid, false)
    assert.equal(listed[2].valid, true)

    const before = await fs.readFile(filePath, 'utf8')
    await assert.rejects(() => store.restoreBackup('bak.2'), /not usable/)
    await assert.rejects(() => store.restoreBackup('../ledger.json'), /invalid/)
    await assert.rejects(() => store.restoreBackup('bak.9'), /invalid/)
    await assert.rejects(() => store.restoreBackup('nope'), /invalid/)
    assert.equal(await fs.readFile(filePath, 'utf8'), before)
    assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.topSessions[0].id, 'session-current')
    assert.equal((await fs.readdir(dir)).some(name => name.includes('.pre-restore.')), false)

    const result = await store.restoreBackup('bak')
    assert.equal(result.generation, 'bak')
    assert.equal(result.days, 1)
    assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.topSessions[0].id, 'session-backup')
    const backups = await fs.readdir(dir)
    const preservedName = backups.find(name => name.includes('.pre-restore.'))
    assert.ok(preservedName !== undefined)
    const preserved = await fs.readFile(path.join(dir, preservedName), 'utf8')
    assert.ok(preserved.includes('session-current'))
  })
})

test('restore flushes pending writes and is not overwritten by queued writes', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const store = new LedgerStore(storeOptions(filePath))
    const dayStart = startOfBeijingDay(Date.now())
    const day = beijingDate(dayStart)
    store.addUsage(usage(dayStart + 9 * HOUR_MS, 'session-current'))
    await store.flush()
    await writeLedgerFile(`${filePath}.bak`, {
      days: { [day]: { buckets: { a: bucket() } } },
    })
    store.addUsage(usage(dayStart + 11 * HOUR_MS, 'session-pending'))

    const result = await store.restoreBackup('bak')
    const preserved = await fs.readFile(result.preserved, 'utf8')
    assert.ok(preserved.includes('session-pending'), 'pending event flushed before the safety copy')

    store.addUsage(usage(dayStart + 12 * HOUR_MS, 'session-after'))
    await store.flush()
    const reloaded = new LedgerStore(storeOptions(filePath))
    await reloaded.load()
    const snapshot = reloaded.snapshot(dayStart + 23 * HOUR_MS)
    assert.equal(snapshot.ranges.today.topSessions.some(session => session.id === 'session-pending'), false)
    assert.equal(snapshot.ranges.today.totalCNY > 0, true)
  })
})

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function waitFor(check, message = 'condition', attempts = 200) {
  for (let index = 0; index < attempts; index += 1) {
    if (check()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${message}`)
}

test('flush waits for an in-flight write and captures changes made during it', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const store = new LedgerStore(storeOptions(filePath))
    const dayStart = startOfBeijingDay(Date.now())
    const gate = deferred()
    store.writeChain = gate.promise

    store.addUsage(usage(dayStart + 9 * HOUR_MS, 'session-first'))
    const writing = store.persist()
    store.addUsage(usage(dayStart + 11 * HOUR_MS, 'session-second'))
    const flushed = store.flush()
    await new Promise(resolve => setTimeout(resolve, 5))
    let settled = false
    void flushed.then(() => { settled = true })
    await new Promise(resolve => setTimeout(resolve, 5))
    assert.equal(settled, false)

    gate.resolve()
    assert.equal(await writing, true)
    assert.equal(await flushed, true)
    const onDisk = JSON.parse(await fs.readFile(filePath, 'utf8'))
    assert.equal(store.dirtyRevision <= store.persistedRevision, true)
    const persisted = new LedgerStore(storeOptions(filePath))
    await persisted.load()
    assert.equal(persisted.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 2)
    assert.ok(Object.keys(onDisk.days).length >= 1)
  })
})

test('flush returns false without hanging when a write fails and keeps the ledger dirty', { timeout: 2000 }, async () => {
  await withTempDir(async dir => {
    const blocker = path.join(dir, 'not-a-directory')
    await fs.writeFile(blocker, 'x', 'utf8')
    const store = new LedgerStore(storeOptions(path.join(blocker, 'ledger.json')))
    store.addUsage(usage(startOfBeijingDay(Date.now()) + 10 * HOUR_MS, 'session-fail'))
    const ok = await store.flush()
    assert.equal(ok, false)
    assert.equal(store.dirtyRevision > store.persistedRevision, true)
    assert.equal(store.dirty, true)
  })
})

test('dispose waits for an in-flight scan, flushes its events, and ignores later live input', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const store = new LedgerStore(storeOptions(filePath))
    const dayStart = startOfBeijingDay(Date.now())
    const readStarted = deferred()
    const releaseRead = deferred()
    const sessionQuery = {
      async listSessions() {
        return [{ header: { id: 'session-scan' } }]
      },
      async readSession() {
        readStarted.resolve()
        return releaseRead.promise
      },
    }

    const scanning = store.scan(sessionQuery)
    await readStarted.promise
    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-live'))
    let disposed = false
    const disposing = store.dispose().then(() => { disposed = true })
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(disposed, false, 'dispose waits for the active scan')

    releaseRead.resolve({
      inheritedEventCount: 0,
      events: [
        {
          seq: 1,
          time: dayStart + 11 * HOUR_MS,
          type: 'assistant/message',
          data: {
            message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
            usage: { inputTokens: 500_000, outputTokens: 0 },
          },
        },
      ],
    })
    const scanResult = await scanning
    await disposing
    assert.equal(scanResult.failed, 0)
    assert.equal(disposed, true)
    assert.equal(store.persistTimer, null)

    const reloaded = new LedgerStore(storeOptions(filePath))
    await reloaded.load()
    assert.equal(reloaded.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 2)

    const before = store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls
    store.handleSessionEvent('session-scan', {
      seq: 2,
      time: dayStart + 12 * HOUR_MS,
      type: 'assistant/message',
      data: {
        message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
        usage: { inputTokens: 1_000_000, outputTokens: 0 },
      },
    })
    store.recordLiveUsage(usage(dayStart + 13 * HOUR_MS, 'session-after-dispose'))
    await store.flush()
    assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, before)
    assert.equal(store.markDirty(), false)
  })
})

test('dispose cancels a queued rescan instead of waiting only for the active scan', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const store = new LedgerStore(storeOptions(filePath))
    const readStarted = deferred()
    const releaseRead = deferred()
    let listCalls = 0
    let readCalls = 0
    const sessionQuery = {
      async listSessions() {
        listCalls += 1
        return [{ header: { id: 'session-scan' } }]
      },
      async readSession() {
        readCalls += 1
        readStarted.resolve()
        return releaseRead.promise
      },
    }

    const scanning = store.scan(sessionQuery)
    await readStarted.promise
    store.requestScan(sessionQuery)
    assert.equal(store.scanPending, true, 'rescan is queued behind the active scan')
    let disposed = false
    const disposing = store.dispose().then(() => { disposed = true })
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(disposed, false, 'dispose still waits for the active scan')

    releaseRead.resolve({ inheritedEventCount: 0, events: [] })
    await scanning
    await disposing
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(disposed, true)
    assert.equal(store.stopping, true)
    assert.equal(store.scanPending, false)
    assert.equal(store.scanInFlight, false)
    assert.equal(store.scanPromise, null)
    assert.equal(listCalls, 1, 'queued rescan never starts after dispose')
    assert.equal(readCalls, 1)
  })
})

test('restore buffers live-only usage and session events, then replays them once', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const day = beijingDate(dayStart)
    await writeLedger(filePath, {
      days: { [day]: { buckets: { existing: bucket({ purpose: 'auto-review' }) } } },
      cursors: { 'session-restore': 1 },
    })
    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 1)
    await writeLedger(`${filePath}.bak`, {
      days: { [day]: { buckets: { backup: bucket({ purpose: 'auto-review' }) } } },
      cursors: { 'session-restore': 1 },
    })

    const gate = deferred()
    store.writeChain = gate.promise
    const restoring = store.restoreBackup('bak')
    await waitFor(() => store.restoring, 'restore to begin buffering')
    store.recordLiveUsage(usage(dayStart + 12 * HOUR_MS, undefined, {
      purpose: 'auto-review',
      usage: { inputTokens: 100_000, outputTokens: 0 },
    }))
    store.handleSessionEvent('session-restore', {
      seq: 2,
      time: dayStart + 13 * HOUR_MS,
      type: 'assistant/message',
      data: {
        message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
        usage: { inputTokens: 200_000, outputTokens: 0 },
      },
    })
    store.handleSessionEvent('session-restore', {
      seq: 1,
      time: dayStart + 11 * HOUR_MS,
      type: 'assistant/message',
      data: {
        message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
        usage: { inputTokens: 900_000, outputTokens: 0 },
      },
    })
    gate.resolve()
    await restoring

    const snapshot = store.snapshot(dayStart + 23 * HOUR_MS)
    assert.equal(snapshot.ranges.today.calls, 3)
    assert.equal(snapshot.ranges.today.totalTokens, 1_000_000 + 100_000 + 200_000)
    assert.ok(snapshot.ranges.today.models.some(model => model.model === 'deepseek-flash'))
    assert.equal(snapshot.lastCall.sessionId, 'session-restore')
    assert.equal(snapshot.lastCall.time, dayStart + 13 * HOUR_MS)

    const reloaded = new LedgerStore(storeOptions(filePath))
    await reloaded.load()
    assert.equal(reloaded.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 3)
  })
})

test('concurrent restores run serially and the last one wins', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const day = beijingDate(dayStart)
    await writeLedger(filePath, { days: {} })
    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    await writeLedger(`${filePath}.bak`, {
      days: { [day]: { buckets: { first: bucket({ purpose: 'auto-review' }) } } },
    })
    await writeLedger(`${filePath}.bak.1`, {
      days: { [day]: { buckets: {
        a: bucket({ purpose: 'auto-review' }),
        b: bucket({ purpose: 'auto-review' }),
      } } },
    })
    const first = store.restoreBackup('bak')
    const second = store.restoreBackup('bak.1')
    const [firstResult, secondResult] = await Promise.all([first, second])
    assert.equal(firstResult.generation, 'bak')
    assert.equal(secondResult.generation, 'bak.1')
    assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 2)
    assert.equal(store.dataEpoch >= 2, true)
  })
})

test('scan results that arrive after a restore adopt are discarded', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const day = beijingDate(dayStart)
    const store = new LedgerStore(storeOptions(filePath))
    const readStarted = deferred()
    const releaseRead = deferred()
    const sessionQuery = {
      async listSessions() {
        return [{ header: { id: 'session-late' } }]
      },
      async readSession() {
        readStarted.resolve()
        return releaseRead.promise
      },
    }

    const scanning = store.scan(sessionQuery)
    await readStarted.promise
    const restored = { ...emptyLedgerForTest(day), lastCall: null }
    store.adopt(restored)
    releaseRead.resolve({
      inheritedEventCount: 0,
      events: [{
        seq: 1,
        time: dayStart + 10 * HOUR_MS,
        type: 'assistant/message',
        data: {
          message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
          usage: { inputTokens: 1_000_000, outputTokens: 0 },
        },
      }],
    })
    const result = await scanning
    assert.equal(result.skipped, true)
    assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 0)
    assert.equal(store.data.cursors['session-late'], undefined)
  })
})

test('requestScan during an active scan triggers exactly one follow-up scan', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const store = new LedgerStore(storeOptions(filePath))
    let reads = 0
    let listCalls = 0
    const firstRead = deferred()
    const releaseFirst = deferred()
    const secondDone = deferred()
    const query = {
      async listSessions() {
        listCalls += 1
        return [{ header: { id: 'session-scan' } }]
      },
      async readSession() {
        reads += 1
        if (reads === 1) {
          firstRead.resolve()
          return releaseFirst.promise
        }
        return {
          inheritedEventCount: 0,
          events: [{
            seq: 2,
            time: dayStart + 11 * HOUR_MS,
            type: 'assistant/message',
            data: {
              message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
              usage: { inputTokens: 1_000_000, outputTokens: 0 },
            },
          }],
        }
      },
    }

    const scanning = store.scan(query)
    await firstRead.promise
    store.requestScan(query)
    store.requestScan(query)
    releaseFirst.resolve({ inheritedEventCount: 0, events: [] })
    await scanning
    await waitFor(() => reads === 2 && !store.scanInFlight, 'queued scan')
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(reads, 2)
    assert.equal(listCalls, 2)
    assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 1)
    secondDone.resolve()
  })
})

function emptyLedgerForTest(day) {
  return {
    version: 2,
    liveSince: Date.now() - 86_400_000,
    historyDays: 35,
    updatedAt: Date.now(),
    days: { [day]: { buckets: {} } },
    cursors: {},
  }
}

test('lastCall survives reload, is replaced by restore, and is cleared outside the window', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const store = new LedgerStore(storeOptions(filePath))
    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-last', {
      usage: { inputTokens: 1_000_000, cacheReadTokens: 200_000, outputTokens: 100_000 },
    }))
    await store.flush()

    const reloaded = new LedgerStore(storeOptions(filePath))
    await reloaded.load()
    const lastCall = reloaded.snapshot(dayStart + 23 * HOUR_MS).lastCall
    assert.equal(lastCall.sessionId, 'session-last')
    assert.equal(lastCall.model, 'deepseek-flash')
    assert.equal(lastCall.time, dayStart + 10 * HOUR_MS)
    assert.equal(lastCall.tokens, 1_300_000)
    assert.equal(lastCall.priced, true)

    const day = beijingDate(dayStart)
    await writeLedger(`${filePath}.bak`, { days: { [day]: { buckets: {} } }, lastCall: null })
    await reloaded.restoreBackup('bak')
    assert.equal(reloaded.snapshot(dayStart + 23 * HOUR_MS).lastCall, null)

    await writeLedger(filePath, {
      days: {},
      lastCall: {
        time: dayStart - 40 * DAY_MS,
        provider: 'deepseek-official',
        model: 'deepseek-flash',
        purpose: 'assistant',
        peak: false,
        tokens: 1,
        inputTokens: 1,
        cacheHitTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
      },
    })
    const trimmed = new LedgerStore(storeOptions(filePath))
    await trimmed.load()
    assert.equal(trimmed.data.lastCall, null)
    assert.equal(trimmed.snapshot(dayStart + 23 * HOUR_MS).lastCall, null)

    await writeLedger(filePath, {
      days: {},
      lastCall: { time: 'yesterday', provider: 'deepseek-official' },
    })
    const invalid = new LedgerStore(storeOptions(filePath))
    await invalid.load()
    assert.equal(invalid.data.lastCall, null)
    assert.equal(invalid.snapshot(dayStart + 23 * HOUR_MS).lastCall, null)

    await writeLedger(filePath, { days: {} })
    const legacy = new LedgerStore(storeOptions(filePath))
    await legacy.load()
    assert.equal(legacy.data.lastCall, null)
    assert.equal(legacy.snapshot(dayStart + 23 * HOUR_MS).lastCall, null)
  })
})

test('cache hit rate includes cache-write tokens in top-level and model summaries', async () => {
  await withTempDir(async dir => {
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json')))
    const dayStart = startOfBeijingDay(Date.now())
    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-cache-write', {
      usage: {
        inputTokens: 200_000,
        cacheReadTokens: 500_000,
        cacheWriteTokens: 300_000,
        outputTokens: 100_000,
      },
    }))

    const today = store.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(today.totalTokens, 1_100_000)
    assert.equal(today.cacheWriteTokens, 300_000)
    assert.equal(today.cacheHitRate, 0.5)
    assert.equal(today.models[0].cacheHitRate, 0.5)
    const session = store.snapshot(dayStart + 23 * HOUR_MS, { sessionId: 'session-cache-write' }).ranges.session
    assert.equal(session.cacheWriteTokens, 300_000)
    assert.equal(session.cacheHitRate, 0.5)
    assert.equal(session.models[0].cacheHitRate, 0.5)
    assert.equal(session.totalTokens, 1_100_000)

    const afterZero = new LedgerStore(storeOptions(path.join(dir, 'zero.json')))
    afterZero.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-zero', {
      usage: { inputTokens: 500_000, cacheReadTokens: 500_000, outputTokens: 0 },
    }))
    const zero = afterZero.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(zero.cacheWriteTokens, 0)
    assert.equal(zero.cacheHitRate, 0.5)
  })
})

test('scan calls time out, release scanInFlight, and ignore late results', { timeout: 2000 }, async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const late = deferred()
    let mode = 'hang'
    const query = {
      async listSessions() {
        return [{ header: { id: 'session-timeout' } }]
      },
      async readSession() {
        if (mode === 'hang') return late.promise
        return {
          inheritedEventCount: 0,
          events: [{
            seq: 1,
            time: dayStart + 10 * HOUR_MS,
            type: 'assistant/message',
            data: {
              message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
              usage: { inputTokens: 1_000_000, outputTokens: 0 },
            },
          }],
        }
      },
    }
    const store = new LedgerStore({ ...storeOptions(filePath), scanTimeoutMs: 20 })

    const timedOut = await store.scan(query)
    assert.equal(timedOut.scanned, 1)
    assert.equal(timedOut.failed, 1)
    assert.equal(store.scanInFlight, false)
    assert.equal(store.scanPromise, null)
    assert.equal(store.scanAbort, null)
    assert.equal(store.scanning, false)
    assert.equal(store.data.cursors['session-timeout'], undefined)

    mode = 'ok'
    const retried = await store.scan(query)
    assert.equal(retried.failed, 0)
    assert.equal(store.data.cursors['session-timeout'], 1)
    let snapshot = store.snapshot(dayStart + 23 * HOUR_MS)
    assert.equal(snapshot.ranges.today.calls, 1)
    assert.equal(snapshot.ranges.today.totalTokens, 1_000_000)

    late.resolve({
      inheritedEventCount: 0,
      events: [{
        seq: 2,
        time: dayStart + 11 * HOUR_MS,
        type: 'assistant/message',
        data: {
          message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
          usage: { inputTokens: 9_000_000, outputTokens: 0 },
        },
      }],
    })
    await new Promise(resolve => setTimeout(resolve, 30))
    snapshot = store.snapshot(dayStart + 23 * HOUR_MS)
    assert.equal(snapshot.ranges.today.calls, 1)
    assert.equal(snapshot.ranges.today.totalTokens, 1_000_000)
    assert.equal(store.data.cursors['session-timeout'], 1)

    const listStore = new LedgerStore({ ...storeOptions(filePath), scanTimeoutMs: 20 })
    const listTimedOut = await listStore.scan({
      listSessions() {
        return new Promise(() => {})
      },
      async readSession() {
        throw new Error('must not be called')
      },
    })
    assert.equal(listTimedOut.scanned, 0)
    assert.equal(listStore.scanInFlight, false)
    assert.equal(listStore.scanPromise, null)
  })
})

test('restore aborts an in-flight scan and a requested rescan runs once', { timeout: 2000 }, async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const day = beijingDate(dayStart)
    await writeLedger(filePath, { days: {} })
    const store = new LedgerStore({ ...storeOptions(filePath), scanTimeoutMs: 10_000 })
    await store.load()
    await writeLedger(`${filePath}.bak`, {
      days: { [day]: { buckets: { backup: bucket({ purpose: 'auto-review' }) } } },
      cursors: {},
    })

    const readStarted = deferred()
    const scanning = store.scan({
      async listSessions() {
        return [{ header: { id: 'session-hung' } }]
      },
      readSession() {
        readStarted.resolve()
        return new Promise(() => {})
      },
    })
    await readStarted.promise
    const result = await store.restoreBackup('bak')
    assert.equal(result.generation, 'bak')
    const scanResult = await scanning
    assert.equal(scanResult.skipped, true)
    assert.equal(store.scanInFlight, false)
    assert.equal(store.scanPromise, null)
    assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 1)

    const query = {
      async listSessions() {
        return [{ header: { id: 'session-after' } }]
      },
      async readSession() {
        return {
          inheritedEventCount: 0,
          events: [{
            seq: 1,
            time: dayStart + 10 * HOUR_MS,
            type: 'assistant/message',
            data: {
              message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
              usage: { inputTokens: 1_000_000, outputTokens: 0 },
            },
          }],
        }
      },
    }
    store.requestScan(query)
    await waitFor(() => !store.scanInFlight && store.data.cursors['session-after'] === 1, 'post-restore scan')
    const snapshot = store.snapshot(dayStart + 23 * HOUR_MS)
    assert.equal(snapshot.ranges.today.calls, 2)
    assert.equal(store.data.cursors['session-hung'], undefined)
    store.stopScanLoop()
  })
})

test('unlisted sessions keep their cursor and do not double count when they return', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    const event = {
      seq: 1,
      time: dayStart + 10 * HOUR_MS,
      type: 'assistant/message',
      data: {
        message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
        usage: { inputTokens: 1_000_000, outputTokens: 0 },
      },
    }
    const query = listed => ({
      async listSessions() {
        return listed ? [{ header: { id: 'session-return' } }] : []
      },
      async readSession() {
        return { inheritedEventCount: 0, events: [event] }
      },
    })

    await store.scan(query(true))
    let today = store.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(today.calls, 1)
    assert.equal(today.totalTokens, 1_000_000)

    await store.scan(query(false))
    assert.equal(store.data.cursors['session-return'], 1, 'temporarily unlisted cursor is retained')

    await store.scan(query(true))
    today = store.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(today.calls, 1, 'returned session does not replay its old event')
    assert.equal(today.totalTokens, 1_000_000)
  })
})

test('prunes missing cursors only after their retained usage has aged out', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    const emptyQuery = {
      async listSessions() {
        return []
      },
      async readSession() {
        throw new Error('must not read an unlisted session')
      },
    }

    store.data.cursors['session-never-used'] = 2
    await store.scan(emptyQuery)
    assert.equal(store.data.cursors['session-never-used'], undefined,
      'a missing cursor with no retained usage is safe to drop')

    await store.scan({
      async listSessions() {
        return [{ header: { id: 'session-retained' } }]
      },
      async readSession() {
        return {
          inheritedEventCount: 0,
          events: [{
            seq: 1,
            time: dayStart + 10 * HOUR_MS,
            type: 'assistant/message',
            data: {
              message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
              usage: { inputTokens: 1_000_000, outputTokens: 0 },
            },
          }],
        }
      },
    })
    assert.equal(store.data.cursors['session-retained'], 1)

    await store.scan(emptyQuery)
    assert.equal(store.data.cursors['session-retained'], 1,
      'a missing cursor with retained usage stays to prevent double counting')

    store.trim(Date.now() + 40 * DAY_MS)
    assert.equal(store.data.days[beijingDate(dayStart)], undefined)
    await store.scan(emptyQuery)
    assert.equal(store.data.cursors['session-retained'], undefined,
      'once the usage is outside retention the cursor can be collected')
  })
})

test('restore rejects when the pre-restore flush fails and leaves memory untouched', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const day = beijingDate(dayStart)
    await writeLedger(filePath, { days: { [day]: { buckets: { current: bucket({ purpose: 'auto-review' }) } } } })
    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    await writeLedger(`${filePath}.bak`, {
      days: { [day]: { buckets: { backup: bucket({ purpose: 'auto-review' }) } } },
    })
    store.addUsage(usage(dayStart + 11 * HOUR_MS, 'session-pending', {
      usage: { inputTokens: 5_000_000, outputTokens: 0 },
    }))

    const realFlush = store.flush.bind(store)
    let flushes = 0
    store.flush = async () => {
      flushes += 1
      if (flushes === 1) return false
      return realFlush()
    }
    try {
      await assert.rejects(() => store.restoreBackup('bak'), /flush ledger before restore/)
      assert.equal(store.restoring, false)
      assert.equal(store.restorePending, 0)
      assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.totalTokens, 1_000_000 + 5_000_000)
      const names = await fs.readdir(dir)
      assert.equal(names.some(name => name.includes('.pre-restore.')), false)
    } finally {
      store.flush = realFlush
    }
  })
})

test('restore rejects when persisting the adopted ledger fails and schedules a retry', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const day = beijingDate(dayStart)
    await writeLedger(filePath, { days: { [day]: { buckets: { current: bucket({ purpose: 'auto-review' }) } } } })
    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    await writeLedger(`${filePath}.bak`, {
      days: { [day]: { buckets: {
        backupA: bucket({ purpose: 'auto-review' }),
        backupB: bucket({ purpose: 'auto-review' }),
      } } },
    })

    const realFlush = store.flush.bind(store)
    let flushes = 0
    store.flush = async () => {
      flushes += 1
      if (flushes === 2) return false
      return realFlush()
    }
    try {
      await assert.rejects(() => store.restoreBackup('bak'), /persist restored ledger/)
      assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 2)
      assert.equal(store.restoring, false)
      assert.equal(store.persistTimer !== null, true, 'failed post-restore flush schedules a retry')
    } finally {
      store.flush = realFlush
    }
    await store.flush()
    const reloaded = new LedgerStore(storeOptions(filePath))
    await reloaded.load()
    assert.equal(reloaded.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 2)
  })
})

test('queued restores keep buffering live-only usage until the last restore finishes', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const day = beijingDate(dayStart)
    await writeLedger(filePath, { days: {} })
    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    await writeLedger(`${filePath}.bak`, {
      days: { [day]: { buckets: { first: bucket({ purpose: 'auto-review' }) } } },
    })
    await writeLedger(`${filePath}.bak.1`, {
      days: { [day]: { buckets: {
        a: bucket({ purpose: 'auto-review' }),
        b: bucket({ purpose: 'auto-review' }),
      } } },
    })

    const gate = deferred()
    store.writeChain = gate.promise
    const first = store.restoreBackup('bak')
    await waitFor(() => store.restoring, 'first restore to buffer')
    store.recordLiveUsage(usage(dayStart + 12 * HOUR_MS, undefined, {
      purpose: 'auto-review',
      usage: { inputTokens: 777_000, outputTokens: 0 },
    }))
    const second = store.restoreBackup('bak.1')
    gate.resolve()
    const [firstResult, secondResult] = await Promise.all([first, second])
    assert.equal(firstResult.generation, 'bak')
    assert.equal(secondResult.generation, 'bak.1')
    assert.equal(store.restoring, false)

    const today = store.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(today.totalTokens, 2_000_000 + 777_000)
    const reloaded = new LedgerStore(storeOptions(filePath))
    await reloaded.load()
    assert.equal(reloaded.snapshot(dayStart + 23 * HOUR_MS).ranges.today.totalTokens, 2_000_000 + 777_000)
  })
})

test('snapshot exposes the read-only state without touching ledger data', async t => {
  if (process.platform === 'win32' || process.getuid?.() === 0) {
    t.skip('needs a non-root POSIX user')
    return
  }
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const normal = new LedgerStore(storeOptions(filePath))
    assert.equal(normal.snapshot().readOnly, false)
    await fs.mkdir(filePath)
    await fs.chmod(dir, 0o500)
    try {
      const store = new LedgerStore(storeOptions(filePath))
      await store.load()
      assert.equal(store.readOnly, true)
      assert.equal(store.snapshot().readOnly, true)
    } finally {
      await fs.chmod(dir, 0o700).catch(() => {})
    }
  })
})


test('accepts only canonical rolling backup generations', async () => {
  const store = new LedgerStore(storeOptions('/tmp/today-spend-ledger.json'))
  assert.equal(store.backupPath('bak'), '/tmp/today-spend-ledger.json.bak')
  for (let index = 1; index < 5; index += 1) {
    assert.equal(store.backupPath(`bak.${index}`), `/tmp/today-spend-ledger.json.bak.${index}`)
  }
  for (const bad of ['bak.0', 'bak.01', 'bak.5', 'bak.10', 'bak.1.0', 'bak.-1', 'bak. 1', '../ledger.json', 'ledger.json', '']) {
    assert.equal(store.backupPath(bad), null, `${bad || '<empty>'} is rejected`)
  }
  await assert.rejects(() => store.restoreBackup('bak.01'), /invalid backup generation/)
})

test('prunes only old plugin timestamp backups and keeps the newest ten', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger-a.json')
    await writeLedger(filePath, {})
    const reasons = ['pre-restore', 'invalid-json', 'read-failed', 'unsupported-3']
    const stamps = []
    for (let index = 0; index < 12; index += 1) {
      const stamp = `2026-12-19T00-00-${String(index).padStart(2, '0')}-000Z`
      stamps.push(stamp)
      const reason = reasons[index % reasons.length]
      await fs.writeFile(path.join(dir, `ledger-a.json.${reason}.${stamp}.bak`), `copy-${index}`, 'utf8')
    }
    const untouched = [
      `ledger-b.json.pre-restore.${stamps[0]}.bak`,
      `ledger-a.json.manual.${stamps[0]}.bak`,
      `ledger-a.json.pre-restore.not-a-timestamp.bak`,
      `ledger-a.json.pre-restore.${stamps[0]}.bak.extra`,
    ]
    for (const name of untouched) {
      await fs.writeFile(path.join(dir, name), 'keep', 'utf8')
    }
    await fs.writeFile(path.join(dir, 'ledger-a.json.bak'), 'rolling', 'utf8')
    await fs.writeFile(path.join(dir, 'ledger-a.json.bak.1'), 'rolling-1', 'utf8')

    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    const entries = new Set(await fs.readdir(dir))
    assert.ok(entries.has('ledger-a.json'))
    assert.ok(entries.has('ledger-a.json.bak'))
    assert.ok(entries.has('ledger-a.json.bak.1'), 'rotated rolling backup survived')
    assert.ok(entries.has('ledger-a.json.bak.2'), 'older rolling backup survived')
    for (const name of untouched) assert.ok(entries.has(name), `${name} was not pruned`)
    for (let index = 0; index < 2; index += 1) {
      const reason = reasons[index % reasons.length]
      assert.equal(entries.has(`ledger-a.json.${reason}.${stamps[index]}.bak`), false, `old copy ${index} removed`)
    }
    for (let index = 2; index < 12; index += 1) {
      const reason = reasons[index % reasons.length]
      assert.ok(entries.has(`ledger-a.json.${reason}.${stamps[index]}.bak`), `recent copy ${index} kept`)
    }
  })
})

test('a failed restore leaves a readable pre-restore copy beside the ledger', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const day = beijingDate(dayStart)
    await writeLedger(filePath, {
      days: { [day]: { buckets: { current: bucket({ purpose: 'auto-review' }) } } },
    })
    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    await writeLedger(`${filePath}.bak`, {
      days: { [day]: { buckets: { backup: bucket({ purpose: 'auto-review' }) } } },
    })
    const blocker = `${filePath}.${process.pid}.restore.tmp`
    await fs.mkdir(blocker)
    try {
      await assert.rejects(() => store.restoreBackup('bak'))
      const entries = await fs.readdir(dir)
      const name = entries.find(entry => entry.startsWith('ledger.json.pre-restore.') && entry.endsWith('.bak'))
      assert.ok(name !== undefined, 'pre-restore copy exists')
      const preserved = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8'))
      assert.ok(preserved.days[day].buckets.current !== undefined)
      assert.equal(store.snapshot(dayStart + 23 * HOUR_MS).ranges.today.calls, 1)
    } finally {
      await fs.rm(blocker, { recursive: true, force: true })
    }
  })
})

test('migrates the constructed v1 fixture and historyDays rebuild rescans without double counting', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const today = beijingDate(dayStart)
    const pricing = resolvePricing({ holidays: [today] })
    const fixture = await fs.readFile(new URL('./fixtures/ledger-v1.json', import.meta.url), 'utf8')
    await fs.writeFile(filePath, fixture.replaceAll('2026-12-19', today), 'utf8')

    const migrated = new LedgerStore(storeOptions(filePath, { pricing, historyDays: 35 }))
    await migrated.load()
    assert.equal(migrated.data.version, 2)
    assert.equal(migrated.data.cursors['session-v1'], 3)
    const buckets = Object.values(migrated.data.days[today].buckets)
    assert.equal(buckets.length, 1)
    assert.equal(buckets[0].purpose, 'assistant')
    assert.equal(buckets[0].peak, false)
    const before = migrated.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(before.calls, 1)
    assert.ok(Math.abs(before.totalCNY - 1.4) < 1e-6)

    const rebuilt = new LedgerStore(storeOptions(filePath, { pricing, historyDays: 60 }))
    await rebuilt.load()
    assert.equal(rebuilt.data.historyDays, 60)
    assert.deepEqual(rebuilt.data.cursors, {})
    assert.deepEqual(rebuilt.data.days, {})

    const event = {
      seq: 3,
      time: dayStart + 10 * HOUR_MS,
      type: 'assistant/message',
      data: {
        message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
        usage: { inputTokens: 1_000_000, outputTokens: 100_000 },
      },
    }
    const query = {
      async listSessions() {
        return [{ header: { id: 'session-v1' } }]
      },
      async readSession() {
        return { inheritedEventCount: 0, events: [event] }
      },
    }
    const firstScan = await rebuilt.scan(query)
    assert.equal(firstScan.scanned, 1)
    assert.equal(firstScan.failed, 0)
    assert.equal(rebuilt.data.cursors['session-v1'], 3)
    const after = rebuilt.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(after.calls, 1)
    assert.equal(after.totalTokens, 1_100_000)
    assert.ok(Math.abs(after.totalCNY - 1.4) < 1e-6)

    await rebuilt.scan(query)
    const repeated = rebuilt.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(repeated.calls, 1, 'rescan uses the advanced cursor')
    assert.equal(repeated.totalTokens, 1_100_000)
    assert.ok(Math.abs(repeated.totalCNY - 1.4) < 1e-6)
    await rebuilt.flush()

    const reloaded = new LedgerStore(storeOptions(filePath, { pricing, historyDays: 60 }))
    await reloaded.load()
    assert.equal(reloaded.data.version, 2)
    const persisted = reloaded.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(persisted.calls, 1)
    assert.equal(persisted.totalTokens, 1_100_000)
    assert.ok(Math.abs(persisted.totalCNY - 1.4) < 1e-6)
  })
})

test('preserves an unsupported ledger version without overwriting its data', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const text = JSON.stringify({ version: 3, days: { '2026-12-19': { buckets: {} } }, cursors: {} })
    await fs.writeFile(filePath, text, 'utf8')
    const store = new LedgerStore(storeOptions(filePath))
    await store.load()
    assert.deepEqual(store.data.days, {})
    const entries = await fs.readdir(dir)
    const preserved = entries.find(name => name.startsWith('ledger.json.unsupported-3.') && name.endsWith('.bak'))
    assert.ok(preserved !== undefined)
    assert.equal(await fs.readFile(path.join(dir, preserved), 'utf8'), text)
    assert.equal(entries.includes('ledger.json'), false)
  })
})

test('session events classify peak periods by event time', async () => {
  await withTempDir(async dir => {
    const dayStart = startOfBeijingDay(Date.now())
    const today = beijingDate(dayStart)
    const pricing = resolvePricing({ makeupWorkdays: [today] })
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json'), { pricing }))
    const event = (seq, time) => ({
      seq,
      time,
      type: 'assistant/message',
      data: {
        message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
        usage: { inputTokens: 1_000_000, outputTokens: 0 },
      },
    })
    store.handleSessionEvent('session-peak', event(1, dayStart + 11 * HOUR_MS + 59_000))
    store.handleSessionEvent('session-offpeak', event(1, dayStart + 12 * HOUR_MS))
    const range = store.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(range.peak.calls, 1)
    assert.equal(range.offpeak.calls, 1)
    assert.ok(Math.abs(range.peak.costCNY - 2) < 1e-6)
    assert.ok(Math.abs(range.offpeak.costCNY - 1) < 1e-6)
  })
})

test('live streams classify peak periods by stream start time', async () => {
  await withTempDir(async dir => {
    const dayStart = startOfBeijingDay(Date.now())
    const today = beijingDate(dayStart)
    const pricing = resolvePricing({ makeupWorkdays: [today] })
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json'), { pricing }))
    const realNow = Date.now
    let fakeNow = dayStart + 11 * HOUR_MS + 59_000 + 900
    Date.now = () => fakeNow
    try {
      const stream = store.wrapLlmStream({
        purpose: 'auto-review',
        provider: 'deepseek-official',
        model: 'deepseek-flash',
      }, async function* generate() {
        fakeNow = dayStart + 12 * HOUR_MS + 1_000
        yield {
          type: 'usage',
          usage: { inputTokens: 1_000_000, outputTokens: 0 },
        }
      })
      const chunks = []
      for await (const chunk of stream) chunks.push(chunk)
      assert.equal(chunks.length, 1)
    } finally {
      Date.now = realNow
    }
    const range = store.snapshot(dayStart + 23 * HOUR_MS).ranges.today
    assert.equal(range.peak.calls, 1)
    assert.equal(range.offpeak.calls, 0)
    assert.ok(Math.abs(range.totalCNY - 2) < 1e-6)
  })
})
