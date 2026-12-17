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
  source = source.replace(EXPORT_MARKER, `    globalThis.__helpers = { buildReport, buildCsv, buildJson, csvField, exportFileName, notificationFor, notificationsFor, anomalyFor, median, monthCutoff, pruneNotified, readNotified, writeNotified, readMonthlyNotified, writeMonthlyNotified, quickRange, compareRanges, isDay, formatBytes, openSessionSafely, dictionaries, beijingClock, validNextPeriod, formatBeijingBoundary, formatDuration, effectivePeriod, boundaryReloadKey, periodNotice }\n${EXPORT_MARKER}`)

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

function translated(dictionary, key, params = {}) {
  let text = dictionary[key] ?? key
  for (const [name, value] of Object.entries(params)) {
    text = text.split(`{${name}}`).join(value)
  }
  return text
}

test('Beijing clock and boundary labels ignore the host timezone', () => {
  const { beijingClock, formatBeijingBoundary, dictionaries } = helperClient()
  const zh = (key, params) => translated(dictionaries.zh, key, params)
  const en = (key, params) => translated(dictionaries.en, key, params)
  const at = text => Date.parse(`${text}+08:00`)

  assert.equal(beijingClock(Date.parse('2026-12-15T02:30:00Z')), '10:30')
  assert.equal(beijingClock(Date.parse('2026-12-15T16:05:00Z')), '00:05')
  assert.equal(beijingClock(Number.NaN), '')

  assert.equal(formatBeijingBoundary(at('2026-12-15T12:00:00'), at('2026-12-15T10:30:00'), zh), '今天 12:00')
  assert.equal(formatBeijingBoundary(at('2026-12-15T12:00:00'), at('2026-12-15T10:30:00'), en), 'today 12:00')
  assert.equal(formatBeijingBoundary(at('2026-12-16T09:00:00'), at('2026-12-15T23:30:00'), zh), '明天 09:00')
  assert.equal(formatBeijingBoundary(at('2026-12-16T09:00:00'), at('2026-12-15T23:30:00'), en), 'tomorrow 09:00')
  assert.equal(formatBeijingBoundary(at('2026-12-21T09:00:00'), at('2026-12-18T19:00:00'), zh), '12月21日 09:00')
  assert.equal(formatBeijingBoundary(at('2026-12-21T09:00:00'), at('2026-12-18T19:00:00'), en), '12/21 09:00')
  assert.equal(formatBeijingBoundary(at('2027-01-04T09:00:00'), at('2026-12-31T19:00:00'), zh), '2027年1月4日 09:00')
  assert.equal(formatBeijingBoundary(at('2027-01-04T09:00:00'), at('2026-12-31T19:00:00'), en), '2027/1/4 09:00')
  assert.equal(formatBeijingBoundary(Number.NaN, at('2026-12-15T10:30:00'), zh), '')
})

test('duration formatting rounds up to minutes and rolls up to days', () => {
  const { formatDuration, dictionaries } = helperClient()
  const zh = (key, params) => translated(dictionaries.zh, key, params)
  const en = (key, params) => translated(dictionaries.en, key, params)

  assert.equal(formatDuration(59_999, zh), '不到 1 分钟')
  assert.equal(formatDuration(59_999, en), '< 1 min')
  assert.equal(formatDuration(60_000, zh), '1 分钟')
  assert.equal(formatDuration(60_001, zh), '2 分钟')
  assert.equal(formatDuration(59 * 60_000, en), '59 min')
  assert.equal(formatDuration(4_800_000, zh), '1 小时 20 分钟')
  assert.equal(formatDuration(4_800_000, en), '1 h 20 min')
  assert.equal(formatDuration(4 * 3_600_000, zh), '4 小时')
  assert.equal(formatDuration(23 * 3_600_000, en), '23 h')
  assert.equal(formatDuration(24 * 3_600_000, zh), '1 天')
  assert.equal(formatDuration(24 * 3_600_000, en), '1 d')
  assert.equal(formatDuration(62 * 3_600_000, zh), '2 天 14 小时')
  assert.equal(formatDuration(62 * 3_600_000, en), '2 d 14 h')
  assert.equal(formatDuration(0, zh), '')
  assert.equal(formatDuration(-1, zh), '')
  assert.equal(formatDuration(Number.NaN, zh), '')
})

test('effective period flips locally at the boundary and ignores malformed fields', () => {
  const { effectivePeriod, validNextPeriod, boundaryReloadKey } = helperClient()
  const at = text => Date.parse(`${text}+08:00`)
  const peak = {
    period: 'peak',
    nextPeriod: { at: at('2026-12-15T12:00:00'), period: 'offpeak' },
  }

  const beforeBoundary = effectivePeriod(peak, at('2026-12-15T11:59:59'))
  assert.equal(beforeBoundary.period, 'peak')
  assert.equal(beforeBoundary.switched, false)
  assert.deepEqual({ ...beforeBoundary.boundary }, {
    at: at('2026-12-15T12:00:00'), period: 'offpeak',
  })
  assert.deepEqual({ ...effectivePeriod(peak, at('2026-12-15T12:00:00')) }, {
    period: 'offpeak', switched: true, boundary: null,
  })
  assert.deepEqual({ ...effectivePeriod(peak, at('2026-12-15T12:01:00')) }, {
    period: 'offpeak', switched: true, boundary: null,
  })
  const offpeak = {
    period: 'offpeak',
    nextPeriod: { at: at('2026-12-15T14:00:00'), period: 'peak' },
  }
  assert.deepEqual({ ...effectivePeriod(offpeak, at('2026-12-15T14:00:00')) }, {
    period: 'peak', switched: true, boundary: null,
  })
  assert.deepEqual({ ...effectivePeriod({ period: 'peak' }, at('2026-12-15T10:00:00')) }, {
    period: 'peak', switched: false, boundary: null,
  })
  assert.deepEqual({ ...effectivePeriod({ period: 'peak', nextPeriod: { at: Number.NaN, period: 'offpeak' } }, at('2026-12-15T10:00:00')) }, {
    period: 'peak', switched: false, boundary: null,
  })
  assert.deepEqual({ ...effectivePeriod(undefined, at('2026-12-15T10:00:00')) }, {
    period: 'offpeak', switched: false, boundary: null,
  })

  assert.equal(validNextPeriod(null), null)
  assert.equal(validNextPeriod({ at: 1, period: 'other' }), null)
  assert.equal(validNextPeriod({ at: Number.NaN, period: 'peak' }), null)
  assert.deepEqual({ ...validNextPeriod({ at: 5, period: 'peak', extra: true }) }, { at: 5, period: 'peak' })

  const boundary = { nextPeriod: { at: 100, period: 'offpeak' } }
  assert.equal(boundaryReloadKey(boundary, 99), null)
  assert.equal(boundaryReloadKey(boundary, 100), 100)
  assert.equal(boundaryReloadKey(boundary, 101), 100)
  assert.equal(boundaryReloadKey(boundary, Number.NaN), null)
  assert.equal(boundaryReloadKey({}, 101), null)
})

test('period notices follow peakMultiplier, Beijing boundaries and off-peak next peak', () => {
  const { periodNotice, dictionaries } = helperClient()
  const zh = (key, params) => translated(dictionaries.zh, key, params)
  const en = (key, params) => translated(dictionaries.en, key, params)
  const at = text => Date.parse(`${text}+08:00`)
  const now = at('2026-12-15T10:30:00')
  const peakAt = text => ({
    period: 'peak',
    peakMultiplier: 2,
    nextPeriod: { at: at(text), period: 'offpeak' },
  })
  const offpeak = {
    period: 'offpeak',
    peakMultiplier: 2,
    nextPeriod: { at: at('2026-12-18T09:00:00'), period: 'peak' },
  }
  const offpeakNow = at('2026-12-17T19:00:00')

  assert.deepEqual({ ...periodNotice(peakAt('2026-12-15T12:00:00'), now, zh) }, {
    period: 'peak',
    switched: false,
    text: '高峰为空闲价的 2 倍 · 1 小时 30 分钟后恢复空闲价（今天 12:00，北京时间）',
  })
  assert.deepEqual({ ...periodNotice(peakAt('2026-12-15T12:00:00'), now, en) }, {
    period: 'peak',
    switched: false,
    text: 'Peak is 2× off-peak · back to off-peak in 1 h 30 min (today 12:00 Beijing time)',
  })
  for (const multiplier of [1.5, 3, 0.5]) {
    const text = periodNotice({ ...peakAt('2026-12-15T12:00:00'), peakMultiplier: multiplier }, now, zh).text
    assert.ok(text.includes(`高峰为空闲价的 ${multiplier} 倍`), `${multiplier} shown`)
    assert.ok(!text.includes('减半'), 'no hard-coded half price')
  }
  assert.equal(
    periodNotice({ ...peakAt('2026-12-15T12:00:00'), peakMultiplier: 1 }, now, zh).text,
    '已配置为 1 倍，与空闲同价 · 1 小时 30 分钟后恢复空闲价（今天 12:00，北京时间）',
  )
  assert.equal(
    periodNotice({ ...peakAt('2026-12-15T12:00:00'), peakMultiplier: 1 }, now, en).text,
    'Configured at 1× — same price as off-peak · back to off-peak in 1 h 30 min (today 12:00 Beijing time)',
  )
  assert.equal(
    periodNotice({ ...peakAt('2026-12-15T12:00:00'), peakMultiplier: undefined }, now, zh).text,
    '1 小时 30 分钟后恢复空闲价（今天 12:00，北京时间）',
  )
  assert.equal(
    periodNotice({ period: 'peak', peakMultiplier: 2 }, now, zh).text,
    '高峰为空闲价的 2 倍',
  )
  assert.equal(
    periodNotice({ period: 'peak', peakMultiplier: 2, nextPeriod: { at: Number.NaN, period: 'offpeak' } }, now, zh).text,
    '高峰为空闲价的 2 倍',
  )

  assert.equal(
    periodNotice(offpeak, offpeakNow, zh).text,
    '下次高峰：明天 09:00（北京时间，14 小时后） · 高峰为空闲价的 2 倍',
  )
  assert.equal(
    periodNotice(offpeak, offpeakNow, en).text,
    'Next peak: tomorrow 09:00 (Beijing time, in 14 h) · Peak is 2× off-peak',
  )
  assert.equal(
    periodNotice({ ...offpeak, nextPeriod: { at: at('2026-12-21T09:00:00'), period: 'peak' } }, at('2026-12-18T19:00:00'), zh).text,
    '下次高峰：12月21日 09:00（北京时间，2 天 14 小时后） · 高峰为空闲价的 2 倍',
  )
  assert.equal(
    periodNotice({ ...offpeak, peakMultiplier: 1 }, offpeakNow, zh).text,
    '下次高峰：明天 09:00（北京时间，14 小时后）',
  )
  assert.equal(
    periodNotice({ period: 'offpeak', peakMultiplier: 2 }, now, zh).text,
    '',
  )

  assert.deepEqual({ ...periodNotice(peakAt('2026-12-15T12:00:00'), at('2026-12-15T12:00:00'), zh) }, {
    period: 'offpeak',
    switched: true,
    text: '时段已切换，正在更新提示…',
  })
  assert.deepEqual({ ...periodNotice(offpeak, at('2026-12-18T09:00:00'), en) }, {
    period: 'peak',
    switched: true,
    text: 'Period changed — updating the hint…',
  })
  assert.deepEqual({ ...periodNotice(undefined, now, zh) }, {
    period: 'offpeak', switched: false, text: '',
  })
})

test('Chinese and English dictionaries expose the same keys', () => {
  const { dictionaries } = helperClient()
  assert.deepEqual(Object.keys(dictionaries.en).sort(), Object.keys(dictionaries.zh).sort())
})

test('panel badge and hint follow the effective period color', () => {
  const at = text => Date.parse(`${text}+08:00`)
  const renderPanel = (value, nowMs) => {
    const sandbox = loadClient({ notification: { permission: 'granted' } })
    const fixed = { 0: { status: 'ready', value }, 1: true, 19: nowMs }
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
        const chosen = Object.hasOwn(fixed, index)
          ? fixed[index]
          : typeof initial === 'function' ? initial() : initial
        return [chosen, () => {}]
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
    const { dictionaries } = sandbox.__helpers
    const t = (key, params = {}) => translated(dictionaries.zh, key, params)
    stateIndex = 0
    return component({ t })
  }
  const textOf = node => (typeof node.children?.[0] === 'string' ? node.children.join('') : '')
  const walk = (node, visit) => {
    if (node === null || typeof node !== 'object') return
    visit(node)
    for (const child of node.children ?? []) walk(child, visit)
  }
  const colored = tree => {
    const found = []
    walk(tree, node => {
      const color = node.props?.style?.color
      if (typeof color === 'string' && node.type === 'span' && node.props?.style?.borderColor === color && typeof node.children?.[0] === 'string') {
        found.push({ kind: 'badge', text: textOf(node), title: node.props.title, color })
      }
      if (typeof color === 'string' && node.type === 'div' && node.props?.style?.marginTop === '2px' && typeof node.children?.[0] === 'string') {
        found.push({ kind: 'hint', text: textOf(node), color })
      }
    })
    return found
  }

  const now = at('2026-12-15T10:30:00')
  const peakTree = renderPanel({
    ...snapshot,
    period: 'peak',
    peakMultiplier: 2,
    nextPeriod: { at: at('2026-12-15T12:00:00'), period: 'offpeak' },
  }, now)
  const peak = colored(peakTree)
  const peakBadge = peak.find(item => item.kind === 'badge')
  const peakHint = peak.find(item => item.kind === 'hint')
  assert.equal(peakBadge.text, '当前：高峰时段')
  assert.equal(peakBadge.color, 'var(--dsw-alias-state-warn-primary)')
  assert.ok(peakHint.text.includes('2 倍') && peakHint.text.includes('1 小时 30 分钟'))
  assert.equal(peakHint.color, peakBadge.color)
  assert.equal(peakBadge.title, `${peakBadge.text} · ${peakHint.text}`)

  const offpeakTree = renderPanel({
    ...snapshot,
    period: 'offpeak',
    peakMultiplier: 2,
    nextPeriod: { at: at('2026-12-18T09:00:00'), period: 'peak' },
  }, at('2026-12-17T19:00:00'))
  const offpeak = colored(offpeakTree)
  const offpeakBadge = offpeak.find(item => item.kind === 'badge')
  const offpeakHint = offpeak.find(item => item.kind === 'hint')
  assert.equal(offpeakBadge.text, '当前：空闲时段')
  assert.equal(offpeakBadge.color, 'var(--dsw-alias-state-success-primary)')
  assert.ok(offpeakHint.text.includes('明天 09:00') && offpeakHint.text.includes('14 小时'))
  assert.equal(offpeakHint.color, offpeakBadge.color)

  const switched = colored(renderPanel({
    ...snapshot,
    period: 'peak',
    peakMultiplier: 2,
    nextPeriod: { at: at('2026-12-15T12:00:00'), period: 'offpeak' },
  }, at('2026-12-15T12:00:00')))
  const switchedBadge = switched.find(item => item.kind === 'badge')
  const switchedHint = switched.find(item => item.kind === 'hint')
  assert.equal(switchedBadge.text, '当前：空闲时段')
  assert.equal(switchedBadge.color, 'var(--dsw-alias-state-success-primary)')
  assert.ok(switchedHint.text.includes('时段已切换'))
  assert.ok(!switchedHint.text.includes('12:00'))
  assert.equal(switchedHint.color, switchedBadge.color)

  assert.doesNotThrow(() => renderPanel({ ...snapshot, ranges: {} }, now))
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
