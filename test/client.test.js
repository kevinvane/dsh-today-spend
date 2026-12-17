import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const CLIENT_URL = new URL('../client.js', import.meta.url)
const EXPORT_MARKER = "    return {\n      inject: ['slots', 'locale'],"

const snapshot = {
  day: '2026-12-15',
  currency: 'CNY',
  generatedAt: Date.parse('2026-12-15T21:00:00+08:00'),
  budgets: {
    daily: { limitCNY: 5, spentCNY: 3, ratio: 0.6 },
    monthly: { limitCNY: 100, spentCNY: 3, ratio: 0.03 },
  },
  forecast: {
    day: { projectedCNY: 4, overBudget: false },
    month: { projectedCNY: 7, overBudget: false },
  },
  lastCall: {
    model: 'deepseek-flash',
    costCNY: 0.01,
    priced: true,
    time: Date.parse('2026-12-15T20:59:00+08:00'),
  },
  daily: [{ day: '2026-12-15', totalCNY: 3, tokens: 100, calls: 1 }],
  coverage: { liveSince: Date.parse('2026-12-01T00:00:00+08:00') },
  ranges: {
    today: {
      from: '2026-12-15', to: '2026-12-15', totalCNY: 3, totalTokens: 100, calls: 1, sessions: 1,
      cacheHitRate: 0.5, cacheSavedCNY: 0.01,
      peak: { calls: 1, costCNY: 3, tokens: 100 },
      offpeak: { calls: 0, costCNY: 0, tokens: 0 },
      models: [{ provider: 'p', model: 'deepseek-flash', costCNY: 3, calls: 1, tokens: 100, priced: true }],
      purposes: [{ purpose: 'assistant', costCNY: 3, calls: 1, tokens: 100 }],
      topSessions: [{ id: 'session-1234567890', costCNY: 3, calls: 1, tokens: 100, lastTime: Date.parse('2026-12-15T20:00:00+08:00') }],
    },
    week: {
      from: '2026-12-09', to: '2026-12-15', totalCNY: 12, totalTokens: 400, calls: 4, sessions: 2,
      cacheHitRate: 0.4, cacheSavedCNY: 0.04,
      peak: { calls: 4, costCNY: 12, tokens: 400 },
      offpeak: { calls: 0, costCNY: 0, tokens: 0 },
      models: [], purposes: [], topSessions: [],
    },
    month: {
      from: '2026-12-01', to: '2026-12-15', totalCNY: 30, totalTokens: 900, calls: 9, sessions: 3,
      cacheHitRate: 0.4, cacheSavedCNY: 0.1,
      peak: { calls: 9, costCNY: 30, tokens: 900 },
      offpeak: { calls: 0, costCNY: 0, tokens: 0 },
      models: [], purposes: [], topSessions: [],
    },
  },
}

function fakeStorage(initial = {}) {
  const items = new Map(Object.entries(initial))
  return {
    getItem: key => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => { items.set(key, String(value)) },
    removeItem: key => { items.delete(key) },
    key: index => [...items.keys()][index] ?? null,
    get length() { return items.size },
  }
}

function loadClient({ notification, storage } = {}) {
  let source = fs.readFileSync(CLIENT_URL, 'utf8')
  assert.ok(source.includes(EXPORT_MARKER), 'factory tail found')
  source = source.replace(EXPORT_MARKER, `    globalThis.__helpers = { buildReport, buildCsv, buildJson, csvField, exportFileName, notificationFor, notificationsFor, anomalyFor, median, monthCutoff, pruneNotified, readNotified, writeNotified, readMonthlyNotified, writeMonthlyNotified, quickRange, compareRanges, isDay, formatBytes, openSessionSafely, dictionaries }\n${EXPORT_MARKER}`)

  const sandbox = {
    console, Date, JSON, Math, Number, String, Array, Object, Set, Map, Promise, Error,
    navigator: {},
    document: { createElement: () => ({ style: {}, remove() {} }), body: { appendChild() {} } },
  }
  if (notification !== undefined) sandbox.Notification = notification
  if (storage !== undefined) {
    sandbox.localStorage = storage
    sandbox.window = {
      localStorage: storage,
      setTimeout(fn) { fn() },
      focus() {},
      addEventListener() {},
      removeEventListener() {},
      __ModuleLoader__: { load(definition) { sandbox.__definition = definition } },
    }
  } else {
    sandbox.window = {
      localStorage: fakeStorage(),
      setTimeout(fn) { fn() },
      focus() {},
      addEventListener() {},
      removeEventListener() {},
      __ModuleLoader__: { load(definition) { sandbox.__definition = definition } },
    }
  }

  vm.runInNewContext(source, sandbox)
  return sandbox
}

function helperClient(options) {
  const sandbox = loadClient(options)
  sandbox.__definition.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useRef() {} }))
  return sandbox.__helpers
}

test('CSV fields neutralise formula prefixes but keep numbers intact', () => {
  const { csvField } = helperClient()
  assert.equal(csvField('=1+1'), "'=1+1")
  assert.equal(csvField('+SUM(A1)'), "'+SUM(A1)")
  assert.equal(csvField('-2+3'), "'-2+3")
  assert.equal(csvField('@cmd'), "'@cmd")
  assert.equal(csvField('\tindent'), "'\tindent")
  assert.equal(csvField('\rline'), '"\'\rline"')
  assert.equal(csvField(-5), '-5')
  assert.equal(csvField('plain'), 'plain')
  assert.equal(csvField('a,"b"'), '"a,""b"""')
  assert.equal(csvField(null), '')
})

test('export file names describe the real range', () => {
  const { exportFileName } = helperClient()
  assert.equal(exportFileName(snapshot, 'today', 'csv'), 'today-spend-2026-12-15-today.csv')
  assert.equal(exportFileName(snapshot, 'week', 'csv'), 'today-spend-2026-12-09_2026-12-15-week.csv')
  assert.equal(exportFileName(snapshot, 'month', 'json'), 'today-spend-2026-12-01_2026-12-15-month.json')
})

test('CSV export keeps the BOM, summary and sanitised sessions', () => {
  const { buildCsv } = helperClient()
  const value = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      today: {
        ...snapshot.ranges.today,
        topSessions: [{ id: '=SUM(A1)', costCNY: 3, calls: 1, tokens: 100, lastTime: Date.now() }],
      },
    },
  }
  const csv = buildCsv(value, 'today')
  assert.ok(csv.startsWith('\uFEFFsection,date'), 'BOM and header')
  assert.ok(csv.includes('summary,2026-12-15..2026-12-15'), 'summary row')
  assert.ok(csv.includes("'=SUM(A1)"), 'formula-like session id is prefixed')
})

test('JSON and report exports carry the expected fields', () => {
  const { buildJson, buildReport } = helperClient()
  const json = JSON.parse(buildJson(snapshot, 'week'))
  assert.equal(json.view, 'week')
  assert.equal(json.from, '2026-12-09')
  assert.equal(json.totalCNY, 12)
  assert.equal(json.daily.length, 1)
  assert.equal(json.forecast.day.projectedCNY, 4)

  const t = (key, params) => key + (params === undefined ? '' : ` ${JSON.stringify(params)}`)
  const report = buildReport(snapshot, 'today', t)
  assert.ok(report.includes('heading.today'))
  assert.ok(report.includes('session-12'))
  assert.ok(report.includes('lastCall.model'))
  assert.ok(report.includes('DeepSeek Flash'))
})

test('session exports use the session id and the full session list', () => {
  const { exportFileName, buildCsv, buildJson } = helperClient()
  const value = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      session: {
        id: 'session-1234567890',
        from: '2026-12-01',
        to: '2026-12-15',
        totalCNY: 4,
        totalTokens: 200,
        calls: 2,
        sessions: 1,
        cacheHitRate: 0,
        cacheSavedCNY: 0,
        peak: { calls: 2, costCNY: 4, tokens: 200 },
        offpeak: { calls: 0, costCNY: 0, tokens: 0 },
        models: [],
        purposes: [],
        topSessions: [],
        daily: [{ day: '2026-12-15', totalCNY: 4, tokens: 200, calls: 2 }],
      },
    },
  }

  assert.equal(
    exportFileName(value, 'session', 'csv'),
    'today-spend-session-2026-12-01_2026-12-15-session.csv',
  )
  const csv = buildCsv(value, 'session', [value.ranges.session])
  assert.ok(csv.includes('daily,2026-12-15'), 'session daily row')
  assert.ok(csv.includes('session-1234567890'), 'session row')

  const json = JSON.parse(buildJson(value, 'week', [{ id: 'all-session', calls: 2, tokens: 20, costCNY: 2 }]))
  assert.equal(json.sessions[0].id, 'all-session')
})

test('quick ranges cover yesterday, last week, and last month across boundaries', () => {
  const { quickRange } = helperClient()
  const at = text => Date.parse(`${text}T12:00:00+08:00`)

  assert.deepEqual({ ...quickRange('yesterday', at('2026-12-16')) }, {
    from: '2026-12-15',
    to: '2026-12-15',
  })
  assert.deepEqual({ ...quickRange('lastWeek', at('2026-12-16')) }, {
    from: '2026-12-07',
    to: '2026-12-13',
  })
  assert.deepEqual({ ...quickRange('lastMonth', at('2026-12-16')) }, {
    from: '2026-11-01',
    to: '2026-11-30',
  })
  assert.deepEqual({ ...quickRange('lastWeek', at('2027-01-01')) }, {
    from: '2026-12-21',
    to: '2026-12-27',
  })
  assert.deepEqual({ ...quickRange('lastMonth', at('2027-01-01')) }, {
    from: '2026-12-01',
    to: '2026-12-31',
  })
  assert.deepEqual({ ...quickRange('lastMonth', at('2028-03-01')) }, {
    from: '2028-02-01',
    to: '2028-02-29',
  })
})

test('custom range comparison reports direction and unavailability', () => {
  const { compareRanges } = helperClient()
  const up = compareRanges({ totalCNY: 12 }, { totalCNY: 8 }, false)
  assert.equal(up.kind, 'up')
  assert.equal(up.diff, 4)
  assert.equal(up.percent, 0.5)

  const down = compareRanges({ totalCNY: 6 }, { totalCNY: 8 }, false)
  assert.equal(down.kind, 'down')
  assert.equal(down.diff, -2)

  assert.equal(compareRanges({ totalCNY: 8 }, { totalCNY: 8 }, false).kind, 'same')
  assert.equal(compareRanges({ totalCNY: 8 }, { totalCNY: 8 }, true).kind, 'unavailable')
  assert.equal(compareRanges({ totalCNY: 0 }, { totalCNY: 0 }, false).kind, 'same')
  assert.equal(compareRanges({ totalCNY: 2 }, { totalCNY: 0 }, false).kind, 'unavailable')
})

test('custom range exports use the real interval', () => {
  const { exportFileName, buildCsv, buildJson } = helperClient()
  const value = {
    ...snapshot,
    daily: [
      { day: '2026-12-04', totalCNY: 2, tokens: 20, calls: 1 },
      { day: '2026-12-05', totalCNY: 4, tokens: 40, calls: 2 },
    ],
    ranges: {
      ...snapshot.ranges,
      custom: {
        from: '2026-12-04', to: '2026-12-05',
        requestedFrom: '2026-12-04', requestedTo: '2026-12-05', clamped: false,
        previousFrom: '2026-12-02', previousTo: '2026-12-03', previousPartial: false,
        previous: { totalCNY: 1 },
        totalCNY: 6, totalTokens: 60, calls: 3, sessions: 1,
        cacheHitRate: 0, cacheSavedCNY: 0,
        peak: { calls: 3, costCNY: 6, tokens: 60 },
        offpeak: { calls: 0, costCNY: 0, tokens: 0 },
        models: [], purposes: [], topSessions: [],
      },
    },
  }
  assert.equal(
    exportFileName(value, 'custom', 'csv'),
    'today-spend-2026-12-04_2026-12-05-custom.csv',
  )
  const csv = buildCsv(value, 'custom')
  assert.ok(csv.includes('summary,2026-12-04..2026-12-05'))
  assert.ok(csv.includes('daily,2026-12-05'))

  const json = JSON.parse(buildJson(value, 'custom'))
  assert.equal(json.view, 'custom')
  assert.equal(json.from, '2026-12-04')
  assert.equal(json.to, '2026-12-05')
  assert.equal(json.previous.totalCNY, 1)
  assert.equal(json.daily.length, 2)
})

test('notification thresholds only fire at 80% and 100%', () => {
  const { notificationFor } = helperClient()
  assert.equal(notificationFor(undefined), null)
  assert.equal(notificationFor({ limitCNY: 0, ratio: 2 }), null)
  assert.equal(notificationFor({ limitCNY: 5, ratio: 0.79 }), null)
  assert.equal(notificationFor({ limitCNY: 5, ratio: 0.8 }), 'warn')
  assert.equal(notificationFor({ limitCNY: 5, ratio: 0.99 }), 'warn')
  assert.equal(notificationFor({ limitCNY: 5, ratio: 1 }), 'over')
})

test('notification markers use separate day and month retention windows', () => {
  const storage = fakeStorage({
    'today-spend:notified:2026-12-01': '{"daily:warn":true}',
    'today-spend:notified:2026-12-10': '{"daily:warn":true}',
    'today-spend:notified:2026-12-15': '{"daily:over":true}',
    'today-spend:notified-month:2025-11': '{"monthly:warn":true}',
    'today-spend:notified-month:2025-12': '{"monthly:warn":true}',
    'today-spend:notified-month:2026-12': '{"monthly:over":true}',
    'unrelated': 'keep',
  })
  const { pruneNotified, monthCutoff } = helperClient({ storage })
  const now = Date.parse('2026-12-15T12:00:00+08:00')
  assert.equal(monthCutoff(now), '2025-12')
  assert.equal(pruneNotified(now), 2)
  assert.equal(storage.getItem('today-spend:notified:2026-12-01'), null)
  assert.equal(storage.getItem('today-spend:notified-month:2025-11'), null)
  assert.equal(storage.getItem('today-spend:notified:2026-12-10'), '{"daily:warn":true}')
  assert.equal(storage.getItem('today-spend:notified:2026-12-15'), '{"daily:over":true}')
  assert.equal(storage.getItem('today-spend:notified-month:2025-12'), '{"monthly:warn":true}')
  assert.equal(storage.getItem('today-spend:notified-month:2026-12'), '{"monthly:over":true}')
  assert.equal(storage.getItem('unrelated'), 'keep')
  assert.equal(pruneNotified(now), 0)
})

test('notification flags round-trip through localStorage', () => {
  const storage = fakeStorage()
  const { readNotified, writeNotified, readMonthlyNotified, writeMonthlyNotified } = helperClient({ storage })
  assert.deepEqual({ ...readNotified('2026-12-15') }, {})
  writeNotified('2026-12-15', { 'daily:warn': true })
  assert.deepEqual({ ...readNotified('2026-12-15') }, { 'daily:warn': true })
  writeNotified('2026-12-15', { ...readNotified('2026-12-15'), spike: true })
  assert.deepEqual({ ...readNotified('2026-12-15') }, { 'daily:warn': true, spike: true })
  storage.setItem('today-spend:notified:2026-12-16', 'not json')
  assert.deepEqual({ ...readNotified('2026-12-16') }, {})

  assert.deepEqual({ ...readMonthlyNotified('2026-12') }, {})
  writeMonthlyNotified('2026-12', { 'monthly:over': true })
  assert.deepEqual({ ...readMonthlyNotified('2026-12') }, { 'monthly:over': true })
  storage.setItem('today-spend:notified-month:2027-01', '[]')
  assert.deepEqual({ ...readMonthlyNotified('2027-01') }, {})
})

test('daily and monthly budgets produce independent notifications', () => {
  const { notificationsFor } = helperClient()
  assert.equal(notificationsFor(undefined).length, 0)
  assert.equal(notificationsFor({ day: '2026-12-15', budgets: {} }).length, 0)

  const quiet = notificationsFor({
    day: '2026-12-15',
    budgets: {
      daily: { limitCNY: 5, spentCNY: 3.9, ratio: 0.78 },
      monthly: { limitCNY: 100, spentCNY: 50, ratio: 0.5 },
    },
  })
  assert.equal(quiet.length, 0)

  const both = notificationsFor({
    day: '2026-12-15',
    budgets: {
      daily: { limitCNY: 5, spentCNY: 4.1, ratio: 0.82 },
      monthly: { limitCNY: 100, spentCNY: 120, ratio: 1.2 },
    },
  })
  assert.deepEqual([...both.map(item => item.key)], ['daily:warn', 'monthly:over'])
  assert.deepEqual([...both.map(item => item.scope)], ['daily', 'monthly'])
  assert.equal(both[0].tag, 'today-spend-daily-warn-2026-12-15')
  assert.equal(both[1].tag, 'today-spend-monthly-over-2026-12')
  assert.equal(both[0].spentCNY, 4.1)
  assert.equal(both[1].ratio, 1.2)

  const monthlyOnly = notificationsFor({
    day: '2026-12-15',
    budgets: {
      daily: { limitCNY: 5, spentCNY: 1, ratio: 0.2 },
      monthly: { limitCNY: 100, spentCNY: 80, ratio: 0.8 },
    },
  })
  assert.deepEqual([...monthlyOnly.map(item => item.key)], ['monthly:warn'])
})

test('anomaly detection needs enough baseline days, a real jump, and no budget warning', () => {
  const { anomalyFor } = helperClient()
  const day = '2026-12-15'
  const baseDaily = (amounts, todayCNY = 6) => [
    ...amounts.map((amount, index) => ({
      day: `2026-12-${String(index + 1).padStart(2, '0')}`,
      totalCNY: amount,
    })),
    { day, totalCNY: todayCNY },
  ]
  const value = (daily, ratio = 0.2) => ({
    day,
    daily,
    budgets: { daily: { limitCNY: 5, spentCNY: 1, ratio } },
    ranges: { today: { totalCNY: daily.find(row => row.day === day)?.totalCNY ?? 0 } },
  })

  assert.equal(anomalyFor(undefined), null)
  assert.equal(anomalyFor(value(baseDaily([1, 2], 6))), null, 'fewer than three baseline days')
  assert.equal(anomalyFor(value(baseDaily([1, 2, 1], 2.9))), null, 'below 3× median')
  assert.equal(anomalyFor(value([{ day: '2026-12-08', totalCNY: 0.1 }, { day: '2026-12-09', totalCNY: 0.1 }, { day: '2026-12-10', totalCNY: 0.1 }, { day, totalCNY: 0.9 }])), null, 'below ¥1 floor')
  assert.equal(anomalyFor(value(baseDaily([1, 1, 1, 1], 6), 0.8)), null, 'suppressed at 80% daily budget')

  const spike = anomalyFor(value(baseDaily([0.5, 1, 1, 1, 2], 4)))
  assert.equal(spike.day, day)
  assert.equal(spike.baselineCNY, 1)
  assert.equal(spike.todayCNY, 4)
  assert.equal(spike.ratio, 4)
  assert.equal(spike.tag, `today-spend-anomaly-${day}`)

  const zero = anomalyFor({
    day,
    daily: [{ day, totalCNY: 0 }],
    budgets: { daily: { limitCNY: 5, spentCNY: 0, ratio: 0 } },
  })
  assert.equal(zero, null)
})

test('opening a session degrades safely when the workspace service is missing or throws', () => {
  const { openSessionSafely } = helperClient()
  assert.deepEqual({ ...openSessionSafely(undefined, 'session-a') }, { ok: false, reason: 'unavailable' })
  assert.deepEqual({ ...openSessionSafely({}, 'session-a') }, { ok: false, reason: 'unavailable' })
  assert.deepEqual({ ...openSessionSafely({ openSession() {} }, '') }, { ok: false, reason: 'invalid' })

  const opened = []
  const ok = openSessionSafely({ openSession(id) { opened.push(id) } }, 'session-a')
  assert.deepEqual({ ...ok }, { ok: true })
  assert.deepEqual(opened, ['session-a'])

  const failed = openSessionSafely({
    openSession() {
      throw new Error('not found')
    },
  }, 'session-missing')
  assert.equal(failed.ok, false)
  assert.equal(failed.reason, 'failed')
  assert.equal(failed.error, 'not found')
})

test('backup sizes format compactly', () => {
  const { formatBytes } = helperClient()
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(2048), '2.0 KB')
  assert.equal(formatBytes(1_572_864), '1.5 MB')
  assert.equal(formatBytes(Number.NaN), '—')
})

test('Chinese and English dictionaries expose the same keys', () => {
  const { dictionaries } = helperClient()
  assert.deepEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.zh).sort())
})

test('legacy callback permission API updates the panel state', () => {
  const notification = {
    permission: 'default',
    requestPermission(callback) {
      if (typeof callback === 'function') callback('granted')
      return undefined
    },
  }
  const sandbox = loadClient({ notification })
  const states = []
  let stateIndex = 0
  const React = {
    createElement(type, props, ...children) {
      return {
        type,
        props: props ?? {},
        children: children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false),
      }
    },
    useState(initial) {
      const index = stateIndex
      stateIndex += 1
      const value = index === 0
        ? { status: 'ready', value: snapshot }
        : index === 1
          ? true
          : typeof initial === 'function' ? initial() : initial
      return [value, next => { states.push([index, next]) }]
    },
    useEffect() {},
    useRef() { return { current: null } },
  }
  const module = sandbox.__definition.factory(name => {
    if (name === 'react') return React
    throw new Error(`unexpected require ${name}`)
  })

  let component
  module.apply({
    effect() {},
    locale: { register() {} },
    slots: {
      inject(_name, callback) { callback() },
      register(_definition, value) { component = value },
    },
  })
  const t = (key, params) => key + (params === undefined ? '' : ` ${JSON.stringify(params)}`)
  stateIndex = 0
  const tree = component({ t })

  const findButton = (node, label) => {
    if (node === null || typeof node !== 'object') return null
    if (node.type === 'button') {
      const text = node.children.map(child => (typeof child === 'string' ? child : '')).join('')
      if (text.includes(label)) return node
    }
    for (const child of node.children ?? []) {
      const found = findButton(child, label)
      if (found !== null) return found
    }
    return null
  }

  const button = findButton(tree, 'notify.enable')
  assert.ok(button !== null, 'enable button rendered')
  button.props.onClick()
  assert.deepEqual(states.at(-1), [7, 'granted'])
})
