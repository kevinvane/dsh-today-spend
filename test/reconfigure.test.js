import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LedgerStore } from '../ledger.js'
import { DAY_MS, beijingDate, resolvePricing, startOfBeijingDay } from '../pricing.js'

const HOUR_MS = 60 * 60 * 1000

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-reconfigure-'))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function storeOptions(filePath, overrides = {}) {
  return {
    ctx: { logger: { warn() {} } },
    pricing: resolvePricing({}),
    historyDays: 35,
    dailyBudgetCNY: 5,
    monthlyBudgetCNY: 100,
    alerts: {
      budgetWarnRatio: 0.8,
      anomaly: { enabled: true, multiplier: 3, minCNY: 1, lookbackDays: 7 },
      forecast: { enabled: false },
      quietHours: { enabled: false, start: '22:00', end: '08:00' },
    },
    filePath,
    ...overrides,
  }
}

function usage(time, sessionId, overrides = {}) {
  return {
    time,
    sessionId,
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    purpose: 'assistant',
    usage: { inputTokens: 1_000_000, outputTokens: 0 },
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
    lastCall: null,
    ...data,
  }), 'utf8')
}

async function waitFor(check, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.fail('condition was not met before timeout')
}

test('reconfigure applies budgets, alerts, prices and multiplier to match a restart', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const today = beijingDate(dayStart)
    const snapshotNow = dayStart + 23 * HOUR_MS
    const initialOptions = storeOptions(filePath, {
      pricing: resolvePricing({ makeupWorkdays: [today] }),
    })
    const store = new LedgerStore(initialOptions)
    let restarted
    try {
      store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-a'))
      store.addUsage(usage(dayStart + 3 * HOUR_MS, 'session-live', {
        purpose: 'auto-review',
        provider: 'deepseek-official',
        model: 'deepseek-flash',
        usage: { inputTokens: 500_000, outputTokens: 0 },
      }))
      const before = store.snapshot(snapshotNow)
      assert.equal(before.budgets.daily.limitCNY, 5)
      assert.equal(before.budgets.monthly.limitCNY, 100)
      assert.equal(before.alerts.budgetWarnRatio, 0.8)

      const pricing = resolvePricing({
        prices: {
          'deepseek-flash': { cacheHit: 0.5, cacheMiss: 2, cacheWrite: 3, output: 8 },
        },
        peakMultiplier: 3,
        holidays: [today],
      })
      const alerts = {
        budgetWarnRatio: 0.5,
        anomaly: { enabled: false, multiplier: 4, minCNY: 0, lookbackDays: 9 },
        forecast: { enabled: true },
        quietHours: { enabled: true, start: '23:30', end: '07:00' },
      }
      store.reconfigure({
        pricing,
        historyDays: 35,
        dailyBudgetCNY: 2,
        monthlyBudgetCNY: 50,
        alerts,
      })
      const hot = store.snapshot(snapshotNow)
      assert.equal(hot.budgets.daily.limitCNY, 2)
      assert.equal(hot.budgets.monthly.limitCNY, 50)
      assert.equal(hot.alerts.budgetWarnRatio, 0.5)
      assert.equal(hot.alerts.anomaly.enabled, false)
      assert.equal(hot.alerts.anomaly.multiplier, 4)
      assert.equal(hot.alerts.anomaly.minCNY, 0)
      assert.equal(hot.alerts.anomaly.lookbackDays, 9)
      assert.deepEqual(hot.alerts.forecast, { enabled: true })
      assert.deepEqual(hot.alerts.quietHours, {
        enabled: true,
        start: '23:30',
        end: '07:00',
      })
      assert.equal(hot.peakMultiplier, 3)
      assert.notEqual(hot.ranges.today.totalCNY, before.ranges.today.totalCNY)
      assert.equal(hot.ranges.today.peak.calls, 1)
      assert.ok(hot.ranges.today.peak.costCNY > 0)

      assert.equal(await store.flush(), true)
      restarted = new LedgerStore(storeOptions(filePath, {
        pricing,
        historyDays: 35,
        dailyBudgetCNY: 2,
        monthlyBudgetCNY: 50,
        alerts,
      }))
      await restarted.load()
      const cold = restarted.snapshot(snapshotNow)
      assert.deepEqual(hot, cold)
    } finally {
      await store.dispose()
      if (restarted !== undefined) await restarted.dispose()
    }
  })
})

test('reconfigure growing historyDays rebuilds logged buckets, keeps live calls and persists', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const today = beijingDate(dayStart)
    const oldDay = beijingDate(dayStart - 50 * DAY_MS)
    const oldTime = dayStart - 50 * DAY_MS + 10 * HOUR_MS
    await writeLedger(filePath, {
      historyDays: 35,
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
        [oldDay]: { buckets: { old: bucket() } },
      },
      cursors: { 'session-old': 5 },
    })
    const store = new LedgerStore(storeOptions(filePath, { historyDays: 35 }))
    const query = {
      async listSessions() {
        return [{ header: { id: 'session-old' } }]
      },
      async readSession() {
        return {
          inheritedEventCount: 0,
          events: [{
            seq: 1,
            time: oldTime,
            type: 'assistant/message',
            data: {
              message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
              usage: { inputTokens: 1_000_000, outputTokens: 0 },
            },
          }],
        }
      },
    }
    try {
      await store.load()
      assert.equal(store.data.days[oldDay], undefined)
      assert.ok(store.data.days[today].buckets.logged !== undefined)
      assert.ok(store.data.days[today].buckets.live !== undefined)
      const epochBefore = store.dataEpoch

      store.reconfigure({
        pricing: resolvePricing({}),
        historyDays: 60,
        dailyBudgetCNY: 5,
        monthlyBudgetCNY: 100,
        alerts: store.alerts,
      })
      assert.equal(store.dataEpoch, epochBefore + 1)
      assert.equal(store.historyDays, 60)
      assert.equal(store.data.historyDays, 60)
      assert.deepEqual(store.data.cursors, {})
      assert.deepEqual(Object.keys(store.data.days[today].buckets), ['live'])
      assert.equal(store.data.days[oldDay], undefined)

      assert.equal(await store.flush(), true)
      const persisted = JSON.parse(await fs.readFile(filePath, 'utf8'))
      assert.equal(persisted.historyDays, 60)
      assert.deepEqual(Object.keys(persisted.days[today].buckets), ['live'])

      store.requestScan(query)
      await waitFor(() => store.data.days[oldDay] !== undefined && !store.scanInFlight)
      const oldBucket = Object.values(store.data.days[oldDay].buckets)[0]
      assert.equal(oldBucket.calls, 1)
      assert.equal(oldBucket.inputTokens, 1_000_000)
      assert.equal(store.data.days[today].buckets.live.calls, 1)
      assert.equal(store.data.days[today].buckets.live.purpose, 'auto-review')
    } finally {
      await store.dispose()
    }
  })
})

test('reconfigure growing historyDays discards an in-flight scan and queues a fresh scan', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const oldDay = beijingDate(dayStart - 50 * DAY_MS)
    const oldTime = dayStart - 50 * DAY_MS + 10 * HOUR_MS
    const staleEvent = {
      seq: 1,
      time: oldTime,
      type: 'assistant/message',
      data: {
        message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
        usage: { inputTokens: 9_000_000, outputTokens: 0 },
      },
    }
    const freshEvent = {
      seq: 1,
      time: oldTime,
      type: 'assistant/message',
      data: {
        message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
        usage: { inputTokens: 1_000_000, outputTokens: 0 },
      },
    }
    let readCalls = 0
    let releaseFirst
    const firstGate = new Promise(resolve => { releaseFirst = resolve })
    let firstStartedResolve
    const firstStarted = new Promise(resolve => { firstStartedResolve = resolve })
    const query = {
      async listSessions() {
        return [{ header: { id: 'session-rebuild' } }]
      },
      readSession() {
        readCalls += 1
        if (readCalls === 1) {
          firstStartedResolve()
          return firstGate.then(() => ({ inheritedEventCount: 0, events: [staleEvent] }))
        }
        return Promise.resolve({ inheritedEventCount: 0, events: [freshEvent] })
      },
    }
    const store = new LedgerStore(storeOptions(filePath, { historyDays: 35 }))
    try {
      const running = store.runScan(query)
      await firstStarted
      const epochBefore = store.dataEpoch
      store.reconfigure({
        pricing: resolvePricing({}),
        historyDays: 60,
        dailyBudgetCNY: 5,
        monthlyBudgetCNY: 100,
        alerts: store.alerts,
      })
      assert.equal(store.dataEpoch, epochBefore + 1)
      store.requestScan(query)
      assert.equal(store.scanPending, true)
      releaseFirst()
      await running
      await waitFor(() => readCalls >= 2 && !store.scanInFlight && store.data.days[oldDay] !== undefined)
      assert.equal(readCalls, 2)
      const buckets = Object.values(store.data.days[oldDay].buckets)
      assert.equal(buckets.length, 1)
      assert.equal(buckets[0].calls, 1)
      assert.equal(buckets[0].inputTokens, 1_000_000)
    } finally {
      releaseFirst()
      await store.dispose()
    }
  })
})

test('reconfigure shrinking historyDays trims immediately, persists, and blocks old data on scan', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const oldDay = beijingDate(dayStart - 40 * DAY_MS)
    const recentDay = beijingDate(dayStart - 10 * DAY_MS)
    const oldTime = startOfBeijingDay(dayStart - 40 * DAY_MS) + 10 * HOUR_MS
    await writeLedger(filePath, {
      historyDays: 60,
      days: {
        [oldDay]: { buckets: { old: bucket() } },
        [recentDay]: { buckets: { recent: bucket() } },
      },
      cursors: { 'session-old': 3 },
      lastCall: {
        time: oldTime,
        provider: 'deepseek-official',
        model: 'deepseek-flash',
        purpose: 'assistant',
        peak: false,
        tokens: 1_000_000,
        inputTokens: 1_000_000,
        cacheHitTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
      },
    })
    const store = new LedgerStore(storeOptions(filePath, { historyDays: 60 }))
    const query = {
      async listSessions() {
        return [{ header: { id: 'session-new' } }]
      },
      async readSession() {
        return {
          inheritedEventCount: 0,
          events: [{
            seq: 1,
            time: oldTime,
            type: 'assistant/message',
            data: {
              message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
              usage: { inputTokens: 1_000_000, outputTokens: 0 },
            },
          }],
        }
      },
    }
    try {
      await store.load()
      assert.ok(store.data.days[oldDay] !== undefined)
      assert.ok(store.data.lastCall !== null)
      const epochBefore = store.dataEpoch

      store.reconfigure({
        pricing: resolvePricing({}),
        historyDays: 31,
        dailyBudgetCNY: 5,
        monthlyBudgetCNY: 100,
        alerts: store.alerts,
      })
      assert.equal(store.historyDays, 31)
      assert.equal(store.data.historyDays, 31)
      assert.equal(store.data.days[oldDay], undefined)
      assert.ok(store.data.days[recentDay] !== undefined)
      assert.equal(store.data.lastCall, null)
      assert.equal(store.dataEpoch, epochBefore)

      assert.equal(store.addUsage(usage(oldTime, 'session-new')), false)
      await store.runScan(query)
      assert.equal(store.data.days[oldDay], undefined)
      assert.ok(store.data.days[recentDay] !== undefined)
      assert.equal(await store.flush(), true)
      const persisted = JSON.parse(await fs.readFile(filePath, 'utf8'))
      assert.equal(persisted.historyDays, 31)
      assert.equal(persisted.days[oldDay], undefined)
      assert.equal(persisted.lastCall, null)
    } finally {
      await store.dispose()
    }
  })
})

test('reconfigure calendar changes only affect future writes and match a restart', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'ledger.json')
    const dayStart = startOfBeijingDay(Date.now())
    const today = beijingDate(dayStart)
    const snapshotNow = dayStart + 23 * HOUR_MS
    const initialPricing = resolvePricing({ holidayCalendar: false, holidays: [today] })
    const store = new LedgerStore(storeOptions(filePath, { pricing: initialPricing }))
    let restarted
    try {
      store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-first'))
      let snapshot = store.snapshot(snapshotNow)
      assert.equal(snapshot.ranges.today.offpeak.calls, 1)
      assert.equal(snapshot.ranges.today.peak.calls, 0)
      assert.ok(Math.abs(snapshot.ranges.today.offpeak.costCNY - 1) < 1e-6)

      const nextPricing = resolvePricing({
        holidayCalendar: false,
        holidays: [],
        makeupWorkdays: [today],
        peakMultiplier: 3,
      })
      store.reconfigure({
        pricing: nextPricing,
        historyDays: 35,
        dailyBudgetCNY: 5,
        monthlyBudgetCNY: 100,
        alerts: store.alerts,
      })
      snapshot = store.snapshot(snapshotNow)
      assert.equal(snapshot.ranges.today.offpeak.calls, 1, 'existing bucket keeps its peak flag')
      assert.equal(snapshot.ranges.today.peak.calls, 0)
      assert.ok(Math.abs(snapshot.ranges.today.offpeak.costCNY - 1) < 1e-6)

      store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-second'))
      snapshot = store.snapshot(snapshotNow)
      assert.equal(snapshot.ranges.today.offpeak.calls, 1)
      assert.equal(snapshot.ranges.today.peak.calls, 1)
      assert.ok(Math.abs(snapshot.ranges.today.offpeak.costCNY - 1) < 1e-6)
      assert.ok(Math.abs(snapshot.ranges.today.peak.costCNY - 3) < 1e-6)

      assert.equal(await store.flush(), true)
      restarted = new LedgerStore(storeOptions(filePath, { pricing: nextPricing }))
      await restarted.load()
      assert.deepEqual(snapshot, restarted.snapshot(snapshotNow))
    } finally {
      await store.dispose()
      if (restarted !== undefined) await restarted.dispose()
    }
  })
})
