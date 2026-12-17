import test from 'node:test'
import assert from 'node:assert/strict'
import { SessionMetaCache } from '../session-meta.js'

function fakeQuery({ records = [], titles = {}, failTitles = [] } = {}) {
  const calls = { list: 0, titles: [] }
  return {
    calls,
    async listSessions() {
      calls.list += 1
      return records
    },
    async readTitle(id) {
      calls.titles.push(id)
      if (failTitles.includes(id)) throw new Error('read failed')
      const title = titles[id]
      return title === undefined ? undefined : { title }
    },
  }
}

test('session metadata decorates titles and project names', async () => {
  const query = fakeQuery({
    records: [
      { header: { id: 'session-a', cwd: '/Users/kevin/work/demo' } },
      { header: { id: 'session-b' } },
      { header: { id: 'session-c', cwd: 'C:\\work\\other' } },
    ],
    titles: { 'session-a': 'Fix the ledger' },
  })
  const cache = new SessionMetaCache({ sessionQuery: query })
  await cache.refresh(['session-a', 'session-b', 'session-c'])

  assert.deepEqual({ ...cache.metaFor('session-a') }, { title: 'Fix the ledger', project: 'demo' })
  assert.deepEqual({ ...cache.metaFor('session-b') }, {})
  assert.deepEqual({ ...cache.metaFor('session-c') }, { project: 'other' })

  const snapshot = cache.decorateSnapshot({
    ranges: {
      today: {
        topSessions: [{ id: 'session-a', costCNY: 1 }],
        allSessions: [{ id: 'session-a', costCNY: 1 }, { id: 'session-b', costCNY: 2 }],
      },
      detail: { id: 'session-a', totalCNY: 1 },
    },
    currentSession: { id: 'session-a' },
    topSessions: [{ id: 'session-b', costCNY: 2 }],
  })
  assert.equal(snapshot.ranges.today.topSessions[0].title, 'Fix the ledger')
  assert.equal(snapshot.ranges.today.topSessions[0].project, 'demo')
  assert.equal(snapshot.ranges.today.allSessions[1].title, undefined)
  assert.equal(snapshot.ranges.detail.title, 'Fix the ledger')
  assert.equal(snapshot.currentSession.project, 'demo')
  assert.equal(snapshot.topSessions[0].title, undefined)
  assert.equal(snapshot.ranges.today.topSessions[0].costCNY, 1)
})

test('session and title caches expire independently', async () => {
  let now = Date.parse('2026-12-16T10:00:00+08:00')
  const query = fakeQuery({
    records: [{ header: { id: 'session-a', cwd: '/work/one' } }],
    titles: { 'session-a': 'First title' },
  })
  const cache = new SessionMetaCache({ sessionQuery: query, now: () => now })

  await cache.refresh(['session-a'])
  assert.equal(query.calls.list, 1)
  assert.equal(query.calls.titles.length, 1)
  assert.equal(cache.metaFor('session-a').title, 'First title')

  now += 30_000
  await cache.refresh(['session-a'])
  assert.equal(query.calls.list, 1)
  assert.equal(query.calls.titles.length, 1)

  now += 5 * 60_000
  await cache.refresh(['session-a'])
  assert.equal(query.calls.titles.length, 1)

  now += 6 * 60_000
  await cache.refresh(['session-a'])
  assert.equal(query.calls.list, 3)
  assert.equal(query.calls.titles.length, 2)
})

test('failed title reads are retried after a minute and never throw', async () => {
  let now = Date.parse('2026-12-16T10:00:00+08:00')
  let fail = true
  const calls = []
  const cache = new SessionMetaCache({
    sessionQuery: {
      async listSessions() {
        return [{ header: { id: 'session-bad' } }]
      },
      async readTitle(id) {
        calls.push(id)
        if (fail) throw new Error('read failed')
        return { title: 'Recovered' }
      },
    },
    now: () => now,
  })

  await cache.refresh(['session-bad'])
  assert.equal(calls.length, 1)
  assert.deepEqual({ ...cache.metaFor('session-bad') }, {})

  now += 30_000
  await cache.refresh(['session-bad'])
  assert.equal(calls.length, 1)

  now += 31_000
  fail = false
  await cache.refresh(['session-bad'])
  assert.equal(calls.length, 2)
  assert.equal(cache.metaFor('session-bad').title, 'Recovered')
})

test('a hanging title read times out and retries after a minute', async () => {
  let now = Date.parse('2026-12-16T10:00:00+08:00')
  let calls = 0
  const cache = new SessionMetaCache({
    sessionQuery: {
      async listSessions() {
        return [{ header: { id: 'session-slow' } }]
      },
      readTitle() {
        calls += 1
        if (calls === 1) return new Promise(() => {})
        return Promise.resolve({ title: 'Finally' })
      },
    },
    now: () => now,
    titleTimeoutMs: 20,
  })
  await cache.refresh(['session-slow'])
  assert.equal(calls, 1)
  assert.deepEqual({ ...cache.metaFor('session-slow') }, {})

  now += 30_000
  await cache.refresh(['session-slow'])
  assert.equal(calls, 1)

  now += 31_000
  await cache.refresh(['session-slow'])
  assert.equal(calls, 2)
  assert.equal(cache.metaFor('session-slow').title, 'Finally')
})

test('session list failures do not break metadata refresh', async () => {
  const cache = new SessionMetaCache({
    sessionQuery: {
      async listSessions() {
        throw new Error('list failed')
      },
      async readTitle() {
        return { title: 'Still readable' }
      },
    },
  })
  await cache.refresh(['session-a'])
  assert.equal(cache.metaFor('session-a').title, 'Still readable')
  assert.deepEqual({ ...cache.metaFor('session-a') }, { title: 'Still readable' })
})

test('missing session query capabilities degrade to empty metadata', async () => {
  const cache = new SessionMetaCache({})
  assert.equal(await cache.refresh(['session-a']), false)
  assert.deepEqual({ ...cache.metaFor('session-a') }, {})
  assert.equal(cache.decorateSession({ id: 'session-a', calls: 1 }).calls, 1)
  assert.equal(cache.decorateSession(null), null)
  assert.deepEqual({ ...cache.decorateSnapshot({ ranges: {} }) }, { ranges: {} })
})
