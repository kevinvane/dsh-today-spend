import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import { projectInfo } from '../session-meta.js'
import { DAY_MS, beijingDate, startOfBeijingDay } from '../pricing.js'

function context(home, routes, tools, disposers, query) {
  return {
    get(name) {
      return name === 'profileContext' ? { home, name: 'test' } : undefined
    },
    logger: { warn() {} },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    on() {
      return () => {}
    },
    connection: {
      fetch: {
        register(route) {
          routes.push(route)
          return () => {}
        },
      },
    },
    tools: {
      register(definition) {
        tools[definition.name] = definition
      },
    },
    sessionQuery: query ?? {
      async listSessions() {
        return [{ header: { id: 'session-route' } }]
      },
      async readSession() {
        return {
          inheritedEventCount: 0,
          events: [
            {
              seq: 1,
              time: startOfBeijingDay(Date.now()) + 10 * 60 * 60 * 1000,
              type: 'assistant/message',
              data: {
                message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
                usage: { inputTokens: 1_000_000, outputTokens: 100_000 },
              },
            },
          ],
        }
      },
    },
  }
}

async function withRoute(fn, config = {}, query = undefined) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-route-'))
  const routes = []
  const tools = {}
  const disposers = []
  try {
    await apply(context(home, routes, tools, disposers, query), config)
    // The initial scan runs in the background; let the fixture's immediate
    // session reads settle before asserting route output.
    await new Promise(resolve => setTimeout(resolve, 0))
    return await fn(routes[0])
  } finally {
    for (const dispose of disposers.reverse()) await dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
}

test('snapshot route accepts a session id and an opt-in full session list', async () => {
  await withRoute(async route => {
    const scoped = await route.fetch(new Request(
      'http://localhost/api/today-spend?sessionId=session-route',
    )).then(response => response.json())
    assert.equal(scoped.currentSession.id, 'session-route')
    assert.equal(scoped.ranges.session.calls, 1)
    assert.equal(scoped.ranges.session.sessions, 1)
    assert.equal(scoped.ranges.today.allSessions, undefined)

    const full = await route.fetch(new Request(
      'http://localhost/api/today-spend?sessionId=session-route&sessions=all',
    )).then(response => response.json())
    assert.equal(full.ranges.today.allSessions.length, 1)
    assert.equal(full.ranges.today.topSessions.length, 1)

    const ignored = await route.fetch(new Request(
      'http://localhost/api/today-spend?sessions=ALL',
    )).then(response => response.json())
    assert.equal(ignored.ranges.today.allSessions, undefined)
    assert.equal(ignored.currentSession, undefined)
  })
})

test('snapshot route accepts a session detail and ignores malformed ids', async () => {
  await withRoute(async route => {
    const detail = await route.fetch(new Request(
      'http://localhost/api/today-spend?detailSession=session-route',
    )).then(response => response.json())
    assert.equal(detail.ranges.detail.id, 'session-route')
    assert.equal(detail.ranges.detail.calls, 1)
    assert.equal(detail.ranges.session, undefined)
    assert.equal(detail.currentSession, undefined)

    const trimmed = await route.fetch(new Request(
      'http://localhost/api/today-spend?detailSession=%20session-route%20',
    )).then(response => response.json())
    assert.equal(trimmed.ranges.detail.id, 'session-route')

    const control = await route.fetch(new Request(
      'http://localhost/api/today-spend?detailSession=bad%0Aid',
    )).then(response => response.json())
    assert.equal(control.ranges.detail, undefined)

    const tooLong = await route.fetch(new Request(
      `http://localhost/api/today-spend?detailSession=${'a'.repeat(129)}`,
    )).then(response => response.json())
    assert.equal(tooLong.ranges.detail, undefined)
  })
})

test('snapshot route builds custom ranges and rejects invalid dates', async () => {
  await withRoute(async route => {
    const now = Date.now()
    const today = beijingDate(now)
    const yesterday = beijingDate(startOfBeijingDay(now) - DAY_MS)
    const retention = beijingDate(startOfBeijingDay(now) - 34 * DAY_MS)

    const custom = await route.fetch(new Request(
      `http://localhost/api/today-spend?from=${yesterday}&to=${today}`,
    )).then(response => response.json())
    assert.equal(custom.ranges.custom.from, yesterday)
    assert.equal(custom.ranges.custom.to, today)
    assert.equal(custom.ranges.custom.calls, 1)
    assert.equal(custom.ranges.custom.clamped, false)
    assert.equal(custom.retention.from, retention)

    const full = await route.fetch(new Request(
      `http://localhost/api/today-spend?from=${yesterday}&to=${today}&sessions=all`,
    )).then(response => response.json())
    assert.equal(full.ranges.custom.allSessions.length, 1)

    const clamped = await route.fetch(new Request(
      'http://localhost/api/today-spend?from=2020-01-01&to=' + today,
    )).then(response => response.json())
    assert.equal(clamped.ranges.custom.from, retention)
    assert.equal(clamped.ranges.custom.clamped, true)
    assert.equal(clamped.ranges.custom.previousPartial, true)

    const reversed = await route.fetch(new Request(
      `http://localhost/api/today-spend?from=${today}&to=${yesterday}`,
    )).then(response => response.json())
    assert.equal(reversed.ranges.custom, undefined)

    const missing = await route.fetch(new Request(
      `http://localhost/api/today-spend?from=${yesterday}`,
    )).then(response => response.json())
    assert.equal(missing.ranges.custom, undefined)

    const invalid = await route.fetch(new Request(
      'http://localhost/api/today-spend?from=2026-02-30&to=' + today,
    )).then(response => response.json())
    assert.equal(invalid.ranges.custom, undefined)

    const future = beijingDate(startOfBeijingDay(now) + DAY_MS)
    const ahead = await route.fetch(new Request(
      `http://localhost/api/today-spend?from=${future}&to=${future}`,
    )).then(response => response.json())
    assert.equal(ahead.ranges.custom, undefined)
  })
})

test('snapshot route returns a typed empty range when the whole custom range precedes retention', async () => {
  await withRoute(async route => {
    const dayStart = startOfBeijingDay(Date.now())
    const oldFrom = beijingDate(dayStart - 60 * DAY_MS)
    const oldTo = beijingDate(dayStart - 40 * DAY_MS)

    const empty = await route.fetch(new Request(
      `http://localhost/api/today-spend?from=${oldFrom}&to=${oldTo}`,
    )).then(response => response.json())
    const custom = empty.ranges.custom
    assert.equal(custom.from, oldFrom)
    assert.equal(custom.to, oldTo)
    assert.equal(custom.requestedFrom, oldFrom)
    assert.equal(custom.requestedTo, oldTo)
    assert.equal(custom.outOfRetention, true)
    assert.equal(custom.calls, 0)
    assert.equal(custom.sessions, 0)
    assert.equal(custom.totalCNY, 0)
    assert.equal(custom.totalTokens, 0)
    assert.deepEqual(custom.models, [])
    assert.deepEqual(custom.purposes, [])
    assert.deepEqual(custom.topSessions, [])
    assert.equal(custom.previous, undefined)
    assert.equal(empty.ranges.today.calls, 1)

    const full = await route.fetch(new Request(
      `http://localhost/api/today-spend?from=${oldFrom}&to=${oldTo}&sessions=all`,
    )).then(response => response.json())
    assert.deepEqual(full.ranges.custom.allSessions, [])
  }, { historyDays: 31 })
})

test('snapshot route ignores malformed session ids', async () => {
  await withRoute(async route => {
    const control = await route.fetch(new Request(
      'http://localhost/api/today-spend?sessionId=bad%0Aid',
    )).then(response => response.json())
    assert.equal(control.currentSession, undefined)
    assert.equal(control.ranges.session, undefined)

    const tooLong = await route.fetch(new Request(
      `http://localhost/api/today-spend?sessionId=${'a'.repeat(129)}`,
    )).then(response => response.json())
    assert.equal(tooLong.currentSession, undefined)
    assert.equal(tooLong.ranges.session, undefined)

    const trimmed = await route.fetch(new Request(
      'http://localhost/api/today-spend?sessionId=%20session-route%20',
    )).then(response => response.json())
    assert.equal(trimmed.currentSession.id, 'session-route')
  })
})

async function withRoutes(fn) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-route-'))
  const routes = []
  const tools = {}
  const disposers = []
  try {
    await apply(context(home, routes, tools, disposers), {})
    return await fn({ home, routes, tools })
  } finally {
    for (const dispose of disposers.reverse()) await dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
}

function ledgerFile(days) {
  return JSON.stringify({
    version: 2,
    liveSince: Date.now() - 86_400_000,
    historyDays: 35,
    updatedAt: Date.now(),
    days,
    cursors: {},
  })
}

test('backup routes list rolling backups and restore only whitelisted generations', async () => {
  await withRoutes(async ({ home, routes }) => {
    const dir = path.join(home, 'storages', 'today-spend')
    await fs.mkdir(dir, { recursive: true })
    const ledgerPath = path.join(dir, 'ledger-test.json')
    const today = beijingDate(Date.now())
    const validBackup = ledgerFile({
      [today]: {
        buckets: {
          a: {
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
          },
        },
      },
    })
    await fs.writeFile(`${ledgerPath}.bak`, validBackup, 'utf8')
    await fs.writeFile(`${ledgerPath}.bak.1`, '{broken', 'utf8')

    const listRoute = routes.find(route => route.path === '/api/today-spend/backups')
    const restoreRoute = routes.find(route => route.path === '/api/today-spend/backups/restore')
    assert.ok(listRoute !== undefined)
    assert.ok(restoreRoute !== undefined)
    assert.deepEqual(listRoute.methods, ['GET'])
    assert.equal(listRoute.requestBody, 'buffered')
    assert.deepEqual(restoreRoute.methods, ['POST'])
    assert.equal(restoreRoute.requestBody, 'buffered')

    const listed = await listRoute.fetch(new Request('http://localhost/api/today-spend/backups')).then(response => response.json())
    assert.deepEqual(listed.backups.map(item => item.generation).sort(), ['bak', 'bak.1'])
    assert.equal(listed.backups.find(item => item.generation === 'bak').valid, true)
    assert.equal(listed.backups.find(item => item.generation === 'bak.1').valid, false)

    const bad = await restoreRoute.fetch(new Request('http://localhost/api/today-spend/backups/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ generation: '../ledger-test.json' }),
    }))
    assert.equal(bad.status, 400)
    const missing = await restoreRoute.fetch(new Request('http://localhost/api/today-spend/backups/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }))
    assert.equal(missing.status, 400)
    const corrupt = await restoreRoute.fetch(new Request('http://localhost/api/today-spend/backups/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ generation: 'bak.1' }),
    }))
    assert.equal(corrupt.status, 400)

    const restored = await restoreRoute.fetch(new Request('http://localhost/api/today-spend/backups/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ generation: 'bak' }),
    }))
    assert.equal(restored.status, 200)
    const body = await restored.json()
    assert.equal(body.ok, true)
    assert.equal(body.generation, 'bak')
    const files = await fs.readdir(dir)
    assert.ok(files.some(name => name.includes('.pre-restore.')))
  })
})

test('apply registers routes and tools before the initial scan completes', { timeout: 2000 }, async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-route-bg-'))
  const routes = []
  const tools = {}
  const disposers = []
  let releaseRead
  const readGate = new Promise(resolve => { releaseRead = resolve })
  let readStartedResolve
  const readStarted = new Promise(resolve => { readStartedResolve = resolve })
  const query = {
    async listSessions() {
      return [{ header: { id: 'session-background' } }]
    },
    readSession() {
      readStartedResolve()
      return readGate.then(() => ({
        inheritedEventCount: 0,
        events: [{
          seq: 1,
          time: startOfBeijingDay(Date.now()) + 10 * 60 * 60 * 1000,
          type: 'assistant/message',
          data: {
            message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
            usage: { inputTokens: 1_000_000, outputTokens: 100_000 },
          },
        }],
      }))
    },
  }
  const contextValue = context(home, routes, tools, disposers, query)
  try {
    await apply(contextValue, {})
    await readStarted
    assert.equal(routes.length, 4, 'all fetch routes are registered')
    assert.ok(tools.today_spend, 'today tool is registered')
    assert.ok(tools.spend_report, 'report tool is registered')

    const before = await routes[0].fetch(new Request('http://localhost/api/today-spend'))
      .then(response => response.json())
    assert.equal(before.ranges.today.calls, 0, 'route responds with the loaded ledger while scanning')
    const beforeTool = await tools.today_spend.execute()
    assert.equal(beforeTool.calls, 0)

    releaseRead()
    let after
    for (let attempt = 0; attempt < 50; attempt += 1) {
      after = await routes[0].fetch(new Request('http://localhost/api/today-spend'))
        .then(response => response.json())
      if (after.ranges.today.calls === 1) break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.equal(after.ranges.today.calls, 1, 'background scan result reaches the snapshot')
    const afterTool = await tools.today_spend.execute()
    assert.equal(afterTool.calls, 1)
  } finally {
    releaseRead()
    for (const dispose of disposers.reverse()) await dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

test('snapshot route aggregates projects, resolves detailProject, and never exposes cwd', async () => {
  const query = {
    async listSessions() {
      return [{ header: { id: 'session-route', cwd: '/work/demo/' } }]
    },
    async readSession() {
      return {
        inheritedEventCount: 0,
        events: [
          {
            seq: 1,
            time: startOfBeijingDay(Date.now()) + 10 * 60 * 60 * 1000,
            type: 'assistant/message',
            data: {
              message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
              usage: { inputTokens: 1_000_000, outputTokens: 100_000 },
            },
          },
        ],
      }
    },
  }
  await withRoute(async route => {
    const info = projectInfo('/work/demo/')
    const detail = await route.fetch(new Request(
      `http://localhost/api/today-spend?detailProject=${info.key}&sessions=all`,
    )).then(response => response.json())
    const project = detail.ranges.today.projects.find(entry => entry.key === info.key)
    assert.equal(project.name, 'demo')
    assert.equal(project.unassigned, false)
    assert.equal(detail.ranges.projectDetail.project.key, info.key)
    assert.equal(detail.ranges.projectDetail.project.name, 'demo')
    assert.equal(detail.ranges.projectDetail.topSessions[0].project, 'demo')
    assert.equal(detail.ranges.projectDetail.allSessions[0].id, 'session-route')
    assert.ok(!JSON.stringify(detail).includes('/work/demo'))

    const malformed = await route.fetch(new Request(
      'http://localhost/api/today-spend?detailProject=../../etc/passwd',
    )).then(response => response.json())
    assert.equal(malformed.ranges.projectDetail, undefined)

    const unknown = await route.fetch(new Request(
      'http://localhost/api/today-spend?detailProject=ffffffffffff',
    )).then(response => response.json())
    assert.equal(unknown.ranges.projectDetail.project.key, 'ffffffffffff')
    assert.equal(unknown.ranges.projectDetail.project.name, null)
    assert.equal(unknown.ranges.projectDetail.totalCNY, 0)
    assert.equal(unknown.ranges.projectDetail.calls, 0)
  }, {}, query)
})
