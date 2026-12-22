import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { LedgerStore } from '../ledger.js'
import { DAY_MS, beijingDate, resolvePricing, startOfBeijingDay } from '../pricing.js'

const HOUR_MS = 60 * 60 * 1000
const A = 'aaaaaaaaaaaa'
const B = 'bbbbbbbbbbbb'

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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-projects-'))
  try {
    return await fn(dir)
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

test('projects close over amount, tokens, calls, and sessions with residual unassigned usage', async () => {
  await withTempDir(async dir => {
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json')))
    const dayStart = startOfBeijingDay(Date.now())
    const now = dayStart + 12 * HOUR_MS
    const today = beijingDate(now)

    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-a'))
    store.addUsage(usage(dayStart + 11 * HOUR_MS, 'session-b', {
      model: 'deepseek-v4-pro',
      usage: { inputTokens: 600_000, outputTokens: 40_000 },
    }))
    store.addUsage(usage(dayStart + 11 * HOUR_MS, 'session-boom'))
    store.addUsage(usage(dayStart + 11 * HOUR_MS, 'session-bad'))
    store.addUsage(usage(dayStart + 11 * HOUR_MS, 'session-missing'))
    store.addUsage(usage(dayStart + 11 * HOUR_MS, undefined, {
      purpose: 'auto-review',
      usage: { inputTokens: 200_000, outputTokens: 0 },
    }))
    store.data.days[today].buckets.legacy = {
      provider: 'deepseek-official',
      model: 'deepseek-flash',
      purpose: 'assistant',
      peak: false,
      calls: 2,
      inputTokens: 50_000,
      cacheHitTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      sessions: { 'legacy-session': true },
    }

    const resolveProject = id => {
      if (id === 'session-a') return { key: A, name: 'demo' }
      if (id === 'session-b') return { key: B, name: 'other' }
      if (id === 'session-boom') throw new Error('metadata failure')
      if (id === 'session-bad') return { key: 'BAD', name: '' }
      return null
    }
    const snapshot = store.snapshot(now, { resolveProject })
    const todayRange = snapshot.ranges.today
    const projects = todayRange.projects
    assert.equal(projects.at(-1).unassigned, true)
    assert.equal(projects.at(-1).key, null)
    assert.equal(projects.at(-1).name, null)
    assert.deepEqual(projects.slice(0, 2).map(project => project.key).sort(), [A, B])
    assert.ok(projects[0].totalCNY >= projects[1].totalCNY)
    assert.ok(projects[0].share > 0 && projects[0].share <= 1)
    assert.ok(Math.abs(projects.reduce((sum, project) => sum + project.totalCNY, 0) - todayRange.totalCNY) <= 1e-6)
    assert.equal(projects.reduce((sum, project) => sum + project.tokens, 0), todayRange.totalTokens)
    assert.equal(projects.reduce((sum, project) => sum + project.calls, 0), todayRange.calls)
    assert.equal(projects.reduce((sum, project) => sum + project.sessions, 0), todayRange.sessions)
    const unassigned = projects.at(-1)
    assert.ok(unassigned.totalCNY > 0)
    assert.ok(unassigned.tokens > 0)
    assert.ok(unassigned.calls >= 5)
    assert.ok(unassigned.sessions >= 3)

    const noResolver = store.snapshot(now).ranges.today.projects
    assert.equal(noResolver.length, 1)
    assert.equal(noResolver[0].unassigned, true)
    assert.ok(Math.abs(noResolver[0].totalCNY - todayRange.totalCNY) <= 1e-6)
    assert.equal(noResolver[0].tokens, todayRange.totalTokens)
    assert.equal(noResolver[0].calls, todayRange.calls)
    assert.equal(noResolver[0].sessions, todayRange.sessions)
  })
})

test('project detail uses retained history, session shares, and zero shape for unknown keys', async () => {
  await withTempDir(async dir => {
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json')))
    const dayStart = startOfBeijingDay(Date.now())
    const now = dayStart + 12 * HOUR_MS
    const today = beijingDate(now)
    const yesterday = beijingDate(dayStart - DAY_MS)
    store.addUsage(usage(dayStart - DAY_MS + 10 * HOUR_MS, 'session-a1'))
    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-a2'))
    store.addUsage(usage(dayStart + 11 * HOUR_MS, 'session-b'))
    const resolveProject = id => id.startsWith('session-a')
      ? { key: A, name: 'demo' }
      : { key: B, name: 'other' }

    const snapshot = store.snapshot(now, {
      detailProject: A,
      from: today,
      to: today,
      allSessions: true,
      resolveProject,
    })
    const detail = snapshot.ranges.projectDetail
    assert.deepEqual(detail.project, { key: A, name: 'demo' })
    assert.equal(detail.from, yesterday)
    assert.equal(detail.to, today)
    assert.equal(detail.sessions, 2)
    assert.equal(detail.topSessions.length, 2)
    assert.equal(detail.allSessions.length, 2)
    assert.ok(detail.share > 0 && detail.share < 1)
    assert.ok(detail.topSessions.every(session => session.share > 0))
    assert.ok(detail.daily.some(day => day.day === yesterday))
    assert.ok(detail.daily.some(day => day.day === today))
    assert.equal(snapshot.ranges.detail, undefined)

    const unknown = store.snapshot(now, {
      detailProject: 'ffffffffffff',
      allSessions: true,
      resolveProject,
    }).ranges.projectDetail
    assert.deepEqual(unknown.project, { key: 'ffffffffffff', name: null })
    assert.equal(unknown.from, today)
    assert.equal(unknown.to, today)
    assert.equal(unknown.totalCNY, 0)
    assert.equal(unknown.calls, 0)
    assert.equal(unknown.sessions, 0)
    assert.equal(unknown.share, 0)
    assert.deepEqual(unknown.topSessions, [])
    assert.deepEqual(unknown.allSessions, [])
    assert.equal(store.snapshot(now, { detailProject: 'not-a-key' }).ranges.projectDetail, undefined)
  })
})

test('session ranges carry projects while current session and previous comparison stay compact', async () => {
  await withTempDir(async dir => {
    const store = new LedgerStore(storeOptions(path.join(dir, 'ledger.json')))
    const dayStart = startOfBeijingDay(Date.now())
    const now = dayStart + 12 * HOUR_MS
    const today = beijingDate(now)
    const yesterday = beijingDate(dayStart - DAY_MS)
    store.addUsage(usage(dayStart - DAY_MS + 10 * HOUR_MS, 'session-a'))
    store.addUsage(usage(dayStart + 10 * HOUR_MS, 'session-a'))
    const resolveProject = () => ({ key: A, name: 'demo' })
    const snapshot = store.snapshot(now, {
      sessionId: 'session-a',
      from: yesterday,
      to: today,
      resolveProject,
    })
    assert.equal(snapshot.ranges.session.projects[0].key, A)
    assert.equal(snapshot.currentSession.today.projects, undefined)
    assert.equal(snapshot.ranges.custom.previous.projects, undefined)
    assert.ok(Array.isArray(snapshot.ranges.custom.projects))
  })
})
