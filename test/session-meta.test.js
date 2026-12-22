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

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('failed title reads keep the previous title and retry after a minute', async () => {
  let now = Date.parse('2026-12-16T10:00:00+08:00')
  let calls = 0
  let fail = false
  const cache = new SessionMetaCache({
    sessionQuery: {
      async listSessions() {
        return [{ header: { id: 'session-title' } }]
      },
      async readTitle() {
        calls += 1
        if (fail) throw new Error('transient failure')
        return { title: calls === 1 ? 'Original title' : 'Updated title' }
      },
    },
    now: () => now,
  })

  await cache.refresh(['session-title'])
  assert.equal(cache.metaFor('session-title').title, 'Original title')

  now += 10 * 60_000 + 1
  fail = true
  await cache.refresh(['session-title'])
  assert.equal(calls, 2)
  assert.equal(cache.metaFor('session-title').title, 'Original title', 'failure must not erase the cached title')
  assert.equal(cache.titles.get('session-title').failedAt, now)

  now += 30_000
  await cache.refresh(['session-title'])
  assert.equal(calls, 2, 'retry waits for the failure window')
  assert.equal(cache.metaFor('session-title').title, 'Original title')

  now += 31_000
  fail = false
  await cache.refresh(['session-title'])
  assert.equal(calls, 3)
  assert.equal(cache.metaFor('session-title').title, 'Updated title')
})

test('concurrent refreshes share one single-flight promise', async () => {
  const gate = deferred()
  let listCalls = 0
  let titleCalls = 0
  const cache = new SessionMetaCache({
    sessionQuery: {
      async listSessions() {
        listCalls += 1
        return [{ header: { id: 'session-a' } }]
      },
      async readTitle(id) {
        titleCalls += 1
        await gate.promise
        return { title: `Title ${id}` }
      },
    },
  })

  const first = cache.refresh(['session-a'])
  const second = cache.refresh(['session-a'])
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(listCalls, 1)
  assert.equal(titleCalls, 1)
  gate.resolve()
  const [firstResult, secondResult] = await Promise.all([first, second])
  assert.equal(firstResult, true)
  assert.equal(secondResult, true)
  assert.equal(listCalls, 1)
  assert.equal(titleCalls, 1)
  assert.equal(cache.metaFor('session-a').title, 'Title session-a')
})

test('refresh covers session ids added while the shared refresh is in flight', async () => {
  const started = deferred()
  const release = deferred()
  let listCalls = 0
  const titleCalls = []
  const cache = new SessionMetaCache({
    sessionQuery: {
      async listSessions() {
        listCalls += 1
        return [{ header: { id: 'session-a' } }, { header: { id: 'session-b' } }]
      },
      async readTitle(id) {
        titleCalls.push(id)
        if (id === 'session-a') {
          started.resolve()
          await release.promise
        }
        return { title: `Title ${id}` }
      },
    },
  })

  const first = cache.refresh(['session-a'])
  await started.promise
  const second = cache.refresh(['session-a', 'session-b'])
  assert.equal(second, first, 'concurrent refreshes share one promise')
  release.resolve()
  const [firstResult, secondResult] = await Promise.all([first, second])
  assert.equal(firstResult, true)
  assert.equal(secondResult, true)
  assert.equal(listCalls, 1)
  assert.deepEqual(titleCalls, ['session-a', 'session-b'])
  assert.equal(cache.metaFor('session-a').title, 'Title session-a')
  assert.equal(cache.metaFor('session-b').title, 'Title session-b')
})

test('metadata caches shrink when sessions leave the ledger and host list', async () => {
  let now = Date.parse('2026-12-16T10:00:00+08:00')
  let records = [
    { header: { id: 'session-a', cwd: '/work/one' } },
    { header: { id: 'session-b', cwd: '/work/two' } },
  ]
  const cache = new SessionMetaCache({
    sessionQuery: {
      async listSessions() {
        return records
      },
      async readTitle(id) {
        return { title: `Title ${id}` }
      },
    },
    now: () => now,
  })

  await cache.refresh(['session-a', 'session-b'])
  assert.equal(cache.metaFor('session-b').title, 'Title session-b')
  assert.equal(cache.metaFor('session-b').project, 'two')

  records = [{ header: { id: 'session-a', cwd: '/work/one' } }]
  now += 61_000
  await cache.refresh(['session-a'])
  assert.equal(cache.metaFor('session-b').title, undefined)
  assert.equal(cache.metaFor('session-b').project, undefined)
  assert.equal(cache.titles.has('session-b'), false)
  assert.equal(cache.projects.has('session-b'), false)
  assert.equal(cache.metaFor('session-a').title, 'Title session-a')
  assert.equal(cache.metaFor('session-a').project, 'one')
})

test('metadata titles stay bounded while ledger project mappings are retained', async () => {
  const records = ['a', 'b', 'c', 'd', 'e'].map(id => ({ header: { id, cwd: `/work/${id}` } }))
  const cache = new SessionMetaCache({
    sessionQuery: {
      async listSessions() {
        return records
      },
      async readTitle(id) {
        return { title: `Title ${id}` }
      },
    },
    maxEntries: 2,
  })
  await cache.refresh(['a', 'b', 'c', 'd', 'e'])
  assert.equal(cache.titles.size, 2)
  assert.equal(cache.projects.size, 5)
  assert.equal(cache.resolveProject('e').name, 'e')
})

test('canonical working directories produce stable keys and root labels', async () => {
  const { canonicalCwd, projectName, projectInfo } = await import('../session-meta.js')
  assert.equal(canonicalCwd('/Users/kevin/work/demo/'), '/Users/kevin/work/demo')
  assert.equal(canonicalCwd('C:\\Work\\Other\\'), 'c:/Work/Other')
  assert.equal(canonicalCwd('C:\\'), 'c:')
  assert.equal(canonicalCwd('\\\\server\\share\\'), '//server/share')
  assert.equal(canonicalCwd('relative\\path\\'), 'relative/path')
  assert.equal(projectName('/Users/kevin/work/demo'), 'demo')
  assert.equal(projectName('C:\\work\\other'), 'other')
  assert.equal(projectName('/'), '/')
  assert.equal(projectName('C:\\'), 'C:')
  assert.equal(projectName('\\\\server\\share'), '//server/share')
  assert.equal(projectName(''), undefined)
  const first = projectInfo('C:\\Work\\Other')
  const second = projectInfo('c:/Work/Other/')
  assert.equal(first.key, second.key)
  assert.equal(first.name, 'Other')
  assert.match(first.key, /^[0-9a-f]{12}$/)
  assert.notEqual(projectInfo('/work/demo').key, projectInfo('/other/demo').key)
})

test('resolveProject never throws and temporary list omissions keep ledger mappings', async () => {
  let records = [
    { header: { id: 'session-a', cwd: '/work/one' } },
    { header: { id: 'session-b', cwd: '/work/two' } },
  ]
  let fail = false
  let now = Date.parse('2026-12-16T10:00:00+08:00')
  const cache = new SessionMetaCache({
    sessionQuery: {
      async listSessions() {
        if (fail) throw new Error('temporary failure')
        return records
      },
      async readTitle() {
        return { title: 'Title' }
      },
    },
    now: () => now,
  })
  await cache.refresh(['session-a', 'session-b'])
  const first = cache.resolveProject('session-b')
  assert.equal(first.name, 'two')

  records = [{ header: { id: 'session-a', cwd: '/work/one' } }]
  now += 61_000
  await cache.refresh(['session-a', 'session-b'])
  assert.deepEqual(cache.resolveProject('session-b'), first, 'ledger session keeps its project when list omits it')

  fail = true
  now += 61_000
  await cache.refresh(['session-a', 'session-b'])
  assert.deepEqual(cache.resolveProject('session-b'), first, 'failed list refresh keeps the previous mapping')

  assert.equal(cache.resolveProject(null), null)
  assert.equal(cache.resolveProject('missing'), null)
  assert.equal(cache.resolveProject('session-a').key, cache.resolveProject('session-a').key)
})
