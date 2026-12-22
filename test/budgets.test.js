import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LedgerStore } from '../ledger.js'
import { resolvePricing } from '../pricing.js'

async function withStore(options, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-budgets-'))
  const filePath = path.join(dir, 'ledger.json')
  try {
    const store = new LedgerStore({
      ctx: { logger: { warn() {} } },
      pricing: resolvePricing({}),
      historyDays: 35,
      dailyBudgetCNY: 5,
      monthlyBudgetCNY: 100,
      filePath,
      ...options,
    })
    return await fn(store, filePath)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function setDays(store, now, days) {
  store.data = {
    version: 2,
    liveSince: now - 10 * 86_400_000,
    historyDays: 35,
    updatedAt: now,
    days,
    cursors: {},
    lastCall: null,
  }
}

function bucket(inputTokens = 1_000_000, overrides = {}) {
  return {
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    purpose: 'assistant',
    peak: false,
    calls: 1,
    inputTokens,
    cacheHitTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    sessions: {},
    sessionUsage: {},
    ...overrides,
  }
}

test('budget balance fields cover zero, exact, over, and last-day states', async () => {
  const now = Date.parse('2026-02-28T12:00:00+08:00')
  const today = '2026-02-28'
  const state = days => withStore({ dailyBudgetCNY: 0, monthlyBudgetCNY: 0 }, async store => {
    setDays(store, now, days)
    return store.snapshot(now).budgets
  })

  const zero = await state({})
  assert.deepEqual(zero.daily, {
    limitCNY: 0, spentCNY: 0, ratio: 0, remainingCNY: 0, overCNY: 0,
  })
  assert.deepEqual(zero.monthly, {
    limitCNY: 0, spentCNY: 0, ratio: 0, remainingCNY: 0, overCNY: 0,
    remainingDays: 1, dailyAllowanceCNY: 0,
  })

  const exact = await withStore({ dailyBudgetCNY: 1, monthlyBudgetCNY: 31 }, async store => {
    setDays(store, now, { [today]: { buckets: { b: bucket() } } })
    return store.snapshot(now).budgets
  })
  assert.equal(exact.daily.limitCNY, 1)
  assert.equal(exact.daily.spentCNY, 1)
  assert.equal(exact.daily.ratio, 1)
  assert.equal(exact.daily.remainingCNY, 0)
  assert.equal(exact.daily.overCNY, 0)
  assert.equal(exact.monthly.remainingDays, 1)
  assert.equal(exact.monthly.remainingCNY, 30)
  assert.equal(exact.monthly.dailyAllowanceCNY, 30)

  const over = await withStore({ dailyBudgetCNY: 0.4, monthlyBudgetCNY: 0.5 }, async store => {
    setDays(store, now, { [today]: { buckets: { b: bucket() } } })
    return store.snapshot(now).budgets
  })
  assert.equal(over.daily.remainingCNY, 0)
  assert.equal(over.daily.overCNY, 0.6)
  assert.equal(over.daily.ratio, 2.5)
  assert.equal(over.monthly.remainingCNY, 0)
  assert.equal(over.monthly.overCNY, 0.5)
  assert.equal(over.monthly.dailyAllowanceCNY, 0)
  assert.equal(over.monthly.remainingDays, 1)
})

test('monthly allowance uses Beijing day boundaries, month ends, and leap years', async () => {
  const cases = [
    { now: '2026-02-01T00:30:00+08:00', expectedDays: 28 },
    { now: '2026-02-15T12:00:00+08:00', expectedDays: 14 },
    { now: '2026-02-28T23:59:59+08:00', expectedDays: 1 },
    { now: '2024-02-15T12:00:00+08:00', expectedDays: 15 },
    { now: '2024-02-29T12:00:00+08:00', expectedDays: 1 },
    { now: '2026-12-01T00:00:00+08:00', expectedDays: 31 },
    { now: '2026-12-31T12:00:00+08:00', expectedDays: 1 },
    { now: '2026-01-01T00:00:00+08:00', expectedDays: 31 },
    { now: '2026-03-01T00:00:00+08:00', expectedDays: 31 },
  ]
  for (const { now: iso, expectedDays } of cases) {
    const now = Date.parse(iso)
    const today = iso.slice(0, 10)
    const yesterday = new Date(now + 8 * 3_600_000 - 86_400_000).toISOString().slice(0, 10)
    const budgets = await withStore({ dailyBudgetCNY: 1, monthlyBudgetCNY: 200 }, async store => {
      const days = { [today]: { buckets: { b: bucket() } } }
      if (today !== yesterday) days[yesterday] = { buckets: { b: bucket() } }
      setDays(store, now, days)
      return store.snapshot(now).budgets
    })
    assert.equal(budgets.monthly.remainingDays, expectedDays, iso)
    const expectedRemaining = 200 - budgets.monthly.spentCNY
    assert.ok(Math.abs(budgets.monthly.remainingCNY - expectedRemaining) <= 1e-6, iso)
    assert.ok(Math.abs(budgets.monthly.dailyAllowanceCNY
      - Math.round(expectedRemaining / expectedDays * 1e6) / 1e6) <= 1e-6, iso)
    assert.ok(budgets.monthly.remainingDays >= 1 && budgets.monthly.remainingDays <= 31)
  }
})

test('daily remaining uses Beijing day and keeps ratio unbounded', async () => {
  const now = Date.parse('2026-12-15T00:30:00+08:00')
  const today = '2026-12-15'
  const budgets = await withStore({ dailyBudgetCNY: 5, monthlyBudgetCNY: 100 }, async store => {
    setDays(store, now, { [today]: { buckets: { b: bucket(6_000_000) } } })
    return store.snapshot(now).budgets
  })
  assert.equal(budgets.daily.spentCNY, 6)
  assert.equal(budgets.daily.ratio, 1.2)
  assert.equal(budgets.daily.remainingCNY, 0)
  assert.equal(budgets.daily.overCNY, 1)
  assert.equal(budgets.monthly.remainingDays, 17)
  assert.equal(budgets.monthly.remainingCNY, 94)
  assert.equal(budgets.monthly.dailyAllowanceCNY, Math.round(94 / 17 * 1e6) / 1e6)
})
