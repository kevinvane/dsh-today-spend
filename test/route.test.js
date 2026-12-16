import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import { DAY_MS, beijingDate, startOfBeijingDay } from '../pricing.js'

function context(home, routes, tools, disposers) {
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
    sessionQuery: {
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

async function withRoute(fn) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-route-'))
  const routes = []
  const tools = {}
  const disposers = []
  try {
    await apply(context(home, routes, tools, disposers), {})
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
