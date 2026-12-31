import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { validateField, sanitizeLayer } from '../config.js'
import { LedgerStore } from '../ledger.js'
import { resolvePricing, startOfBeijingDay } from '../pricing.js'

const A = 'aaaaaaaaaaaa'
const B = 'bbbbbbbbbbbb'
const C = 'cccccccccccc'

async function withStore(options, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-project-budgets-'))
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
    return await fn(store)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function usage(time, sessionId, overrides = {}) {
  const input = {
    time,
    provider: 'deepseek-official',
    model: 'deepseek-flash',
    purpose: 'assistant',
    usage: { inputTokens: 1_000_000, outputTokens: 100_000 },
    ...overrides,
  }
  if (sessionId !== undefined) input.sessionId = sessionId
  return input
}

test('projectBudgets config validation accepts bounds and rejects malformed maps', () => {
  const valid = { [A]: { dailyCNY: 2, monthlyCNY: 30 }, [B]: {} }
  assert.deepEqual(validateField('projectBudgets', valid), {
    ok: true,
    value: { [A]: { dailyCNY: 2, monthlyCNY: 30 } },
  })
  assert.deepEqual(validateField('projectBudgets', { [A]: { dailyCNY: 0 } }), {
    ok: true,
    value: { [A]: { dailyCNY: 0 } },
  })

  assert.equal(validateField('projectBudgets', []).code, 'type')
  assert.equal(validateField('projectBudgets', null).code, 'type')
  assert.equal(validateField('projectBudgets', { short: { dailyCNY: 1 } }).code, 'format')
  assert.equal(validateField('projectBudgets', { [A.toUpperCase()]: { dailyCNY: 1 } }).code, 'format')
  assert.equal(validateField('projectBudgets', { [A]: { dailyCNY: 1, hourlyCNY: 1 } }).code, 'unknown-field')
  assert.equal(validateField('projectBudgets', { [A]: { dailyCNY: -1 } }).code, 'range')
  assert.equal(validateField('projectBudgets', { [A]: { dailyCNY: '1' } }).code, 'type')
  assert.equal(validateField('projectBudgets', { [A]: { dailyCNY: Number.NaN } }).code, 'type')
  assert.equal(validateField('projectBudgets', { [A]: null }).code, 'type')

  const tooMany = {}
  for (let index = 0; index < 101; index += 1) {
    tooMany[index.toString(16).padStart(12, '0')] = { dailyCNY: 1 }
  }
  assert.equal(validateField('projectBudgets', tooMany).code, 'too-many')

  const loose = sanitizeLayer({
    projectBudgets: {
      [A]: { dailyCNY: 2, unknown: 1 },
      [B]: { dailyCNY: -1, monthlyCNY: 4 },
      bad: { dailyCNY: 1 },
    },
  }, { strict: false })
  assert.deepEqual(loose.values.projectBudgets, { [A]: { dailyCNY: 2 }, [B]: { monthlyCNY: 4 } })
  assert.deepEqual(
    loose.warnings.map(item => `${item.key}:${item.code}`).sort(),
    ['projectBudgets:format', 'projectBudgets:range', 'projectBudgets:unknown-field'],
  )

  const strict = sanitizeLayer({ projectBudgets: { [A]: { dailyCNY: -1 } } }, { strict: true })
  assert.deepEqual(strict.values, {})
  assert.deepEqual(strict.warnings, [{ key: 'projectBudgets', code: 'range' }])
})

test('projectBudgets snapshot closes over project spend and keeps unknown configured keys', async () => {
  const now = Date.parse('2026-12-15T12:00:00+08:00')
  const dayStart = startOfBeijingDay(now)
  const state = await withStore({
    projectBudgets: {
      [A]: { dailyCNY: 1, monthlyCNY: 3 },
      [B]: { monthlyCNY: 10 },
      [C]: { dailyCNY: 2 },
    },
  }, async store => {
    store.addUsage(usage(dayStart + 19 * 60 * 60 * 1000, 'session-a'))
    store.addUsage(usage(dayStart + 20 * 60 * 60 * 1000, 'session-b'))
    store.addUsage(usage(dayStart + 20 * 60 * 60 * 1000, undefined, {
      purpose: 'auto-review',
      usage: { inputTokens: 200_000, outputTokens: 0 },
    }))
    const resolveProject = id => {
      if (id === 'session-a') return { key: A, name: 'demo' }
      if (id === 'session-b') return { key: B, name: 'other' }
      return null
    }
    const snapshot = store.snapshot(now, { resolveProject })
    return {
      snapshot,
      entryA: snapshot.projectBudgets.find(entry => entry.key === A),
      entryB: snapshot.projectBudgets.find(entry => entry.key === B),
      entryC: snapshot.projectBudgets.find(entry => entry.key === C),
    }
  })

  const { snapshot, entryA, entryB, entryC } = state
  assert.deepEqual(snapshot.projectBudgets.map(entry => entry.key), [A, B, C])
  assert.equal(entryA.name, 'demo')
  assert.equal(entryB.name, 'other')
  assert.equal(entryC.name, null)
  assert.equal(entryA.daily.spentCNY, 1.4)
  assert.equal(entryA.daily.limitCNY, 1)
  assert.equal(entryA.daily.ratio, 1.4)
  assert.equal(entryA.daily.remainingCNY, 0)
  assert.equal(entryA.daily.overCNY, 0.4)
  assert.equal(entryA.monthly.spentCNY, 1.4)
  assert.equal(entryA.monthly.limitCNY, 3)
  assert.equal(entryA.monthly.remainingCNY, 1.6)
  assert.equal(entryA.monthly.remainingDays, 17)
  assert.equal(entryA.monthly.dailyAllowanceCNY, Math.round(1.6 / 17 * 1e6) / 1e6)
  assert.equal(entryA.forecast.day.projectedCNY, 2.8)
  assert.equal(entryA.forecast.day.overBudget, true)
  assert.ok(entryA.forecast.month.projectedCNY > entryA.monthly.spentCNY)
  assert.equal(entryB.daily.limitCNY, 0)
  assert.equal(entryB.daily.spentCNY, 1.4)
  assert.equal(entryB.daily.ratio, 0)
  assert.equal(entryB.monthly.remainingCNY, 8.6)
  assert.equal(entryB.forecast.day.overBudget, false)
  assert.equal(entryC.daily.limitCNY, 2)
  assert.equal(entryC.daily.spentCNY, 0)
  assert.equal(entryC.monthly.limitCNY, 0)
  assert.equal(entryC.forecast.day.overBudget, false)

  const attributed = snapshot.ranges.month.projects
    .filter(project => project.unassigned !== true)
    .reduce((sum, project) => sum + project.totalCNY, 0)
  assert.ok(attributed < snapshot.ranges.month.totalCNY, 'unassigned usage exists in the fixture')
  assert.equal(entryA.monthly.spentCNY + entryB.monthly.spentCNY, 2.8)
  assert.ok(entryA.monthly.spentCNY + entryB.monthly.spentCNY < snapshot.ranges.month.totalCNY)
})

test('projectBudgets snapshot is empty without config and hot-updates through reconfigure', async () => {
  const now = startOfBeijingDay(Date.now()) + 12 * 60 * 60 * 1000
  await withStore({}, async store => {
    assert.deepEqual(store.snapshot(now).projectBudgets, [])
    store.reconfigure({ projectBudgets: { [A]: { dailyCNY: 2 } } })
    const updated = store.snapshot(now)
    assert.equal(updated.projectBudgets.length, 1)
    assert.equal(updated.projectBudgets[0].daily.limitCNY, 2)
    store.reconfigure({ projectBudgets: {} })
    assert.deepEqual(store.snapshot(now).projectBudgets, [])
  })
})
