import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LedgerStore } from '../ledger.js'
import { beijingDate, resolvePricing, startOfBeijingDay } from '../pricing.js'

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
