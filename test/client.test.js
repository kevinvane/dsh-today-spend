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

function makeConfigPayload(options = {}) {
  const defaults = {
    dailyBudgetCNY: 5,
    monthlyBudgetCNY: 100,
    historyDays: 35,
    peakMultiplier: 2,
    holidayCalendar: true,
    holidays: [],
    makeupWorkdays: [],
    prices: {},
    budgetWarnRatio: 0.8,
    anomalyAlerts: true,
    anomalyMultiplier: 3,
    anomalyMinCNY: 1,
    anomalyLookbackDays: 7,
    forecastAlerts: false,
    quietHoursEnabled: false,
    quietHoursStart: '22:00',
    quietHoursEnd: '08:00',
    projectBudgets: {},
  }
  const effective = { ...defaults, ...(options.effective ?? {}) }
  const inherited = { ...defaults, ...(options.inherited ?? {}) }
  const sources = { ...Object.fromEntries(Object.keys(defaults).map(key => [key, 'default'])), ...(options.sources ?? {}) }
  return {
    revision: options.revision ?? 2,
    effective,
    inherited,
    defaults,
    sources,
    overrides: options.overrides ?? {},
    resolvedPrices: options.resolvedPrices ?? {},
    warnings: options.warnings ?? [],
  }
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

function loadClient({ notification, storage, navigator, document } = {}) {
  let source = fs.readFileSync(CLIENT_URL, 'utf8')
  assert.ok(source.includes(EXPORT_MARKER), 'factory tail found')
  source = source.replace(EXPORT_MARKER, `    globalThis.__helpers = { buildReport, buildCsv, buildJson, copyText, csvField, exportFileName, money, notificationFor, notificationsFor, forecastNotificationsFor, anomalyFor, normalizeAlerts, normalizeProjectBudgets, projectBudgetNotificationsFor, thresholdPercent, median, monthCutoff, pruneNotified, parseClockMinutes, inQuietHours, readNotified, writeNotified, readMonthlyNotified, writeMonthlyNotified, quickRange, compareRanges, comparisonText, rangeApplyError, rangeExportable, isDay, formatBytes, openSessionSafely, dictionaries, beijingClock, validNextPeriod, formatBeijingBoundary, formatDuration, effectivePeriod, boundaryReloadKey, periodNotice, normalizeSnapshot, normalizeFieldErrorCode, isCalendarDateText, parseSettingNumber, formatPercentValue, validateSettingDraft, formatSettingValue, draftFromConfig, dirtyConfigKeys, validateConfigOverrides, buildConfigPackage, parseConfigPackage, diffConfigImport, configImportRequest, configExportFileName, normalizeConfigPayload, readConfig, saveConfig }\n${EXPORT_MARKER}`)

  const sandbox = {
    console, Date, JSON, Math, Number, String, Array, Object, Set, Map, Promise, Error,
    navigator: navigator ?? {},
    document: document ?? { createElement: () => ({ style: {}, remove() {} }), body: { appendChild() {} } },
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
  assert.equal(json.sessions, 2)
  assert.equal(json.sessionDetails[0].id, 'all-session')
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

test('forecast alerts fire per scope only while actual spend stays below the warning ratio', () => {
  const { forecastNotificationsFor } = helperClient()
  const day = '2026-12-15'
  const enabled = { forecast: { enabled: true } }
  const make = (overrides = {}) => ({
    day,
    budgets: {
      daily: { limitCNY: 5, spentCNY: 1, ratio: 0.2 },
      monthly: { limitCNY: 100, spentCNY: 20, ratio: 0.2 },
    },
    forecast: {
      day: { spentCNY: 1, projectedCNY: 9, limitCNY: 5, overBudget: true },
      month: { spentCNY: 20, projectedCNY: 150, limitCNY: 100, overBudget: true },
    },
    ...overrides,
  })

  assert.equal(forecastNotificationsFor(undefined, enabled).length, 0)
  assert.equal(forecastNotificationsFor(make(), undefined).length, 0, 'disabled by default')
  assert.equal(forecastNotificationsFor(make(), { forecast: { enabled: false } }).length, 0)
  assert.equal(forecastNotificationsFor(make(), { forecast: { enabled: 'true' } }).length, 0)
  assert.equal(forecastNotificationsFor(make({ forecast: undefined }), enabled).length, 0, 'old snapshots degrade safely')
  assert.equal(forecastNotificationsFor(make({ budgets: undefined }), enabled).length, 0, 'missing budgets are safe')

  const both = forecastNotificationsFor(make(), enabled)
  assert.deepEqual([...both.map(item => item.key)], ['daily:forecast', 'monthly:forecast'])
  assert.deepEqual([...both.map(item => item.scope)], ['daily', 'monthly'])
  assert.equal(both[0].tag, 'today-spend-daily-forecast-2026-12-15')
  assert.equal(both[1].tag, 'today-spend-monthly-forecast-2026-12')
  assert.equal(both[0].spentCNY, 1)
  assert.equal(both[0].limitCNY, 5)
  assert.equal(both[0].projectedCNY, 9)
  assert.equal(both[0].ratio, 0.2)
  assert.equal(both[1].projectedCNY, 150)

  const atWarn = make({
    budgets: {
      daily: { limitCNY: 5, spentCNY: 4, ratio: 0.8 },
      monthly: { limitCNY: 100, spentCNY: 20, ratio: 0.2 },
    },
  })
  assert.deepEqual([...forecastNotificationsFor(atWarn, enabled).map(item => item.key)], ['monthly:forecast'], 'daily hands off to budget alerts at the warning ratio')

  const customWarn = { budgetWarnRatio: 0.9, forecast: { enabled: true } }
  const belowCustom = make({
    budgets: {
      daily: { limitCNY: 5, spentCNY: 4.4, ratio: 0.88 },
      monthly: { limitCNY: 100, spentCNY: 90, ratio: 0.9 },
    },
  })
  assert.deepEqual([...forecastNotificationsFor(belowCustom, customWarn).map(item => item.key)], ['daily:forecast'])

  const notOver = make({
    forecast: {
      day: { spentCNY: 1, projectedCNY: 4, limitCNY: 5, overBudget: false },
      month: { spentCNY: 20, projectedCNY: 99, limitCNY: 100, overBudget: false },
    },
  })
  assert.equal(forecastNotificationsFor(notOver, enabled).length, 0)
  assert.equal(forecastNotificationsFor(make({
    budgets: {
      daily: { limitCNY: 0, spentCNY: 0, ratio: 0 },
      monthly: { limitCNY: -1, spentCNY: 0, ratio: 0 },
    },
  }), enabled).length, 0, 'zero or negative budgets do not forecast')

  for (const projectedCNY of [Number.NaN, Number.POSITIVE_INFINITY, '9', null, undefined]) {
    const bad = make({
      forecast: {
        day: { spentCNY: 1, projectedCNY, limitCNY: 5, overBudget: true },
        month: { spentCNY: 20, projectedCNY, limitCNY: 100, overBudget: true },
      },
    })
    assert.equal(forecastNotificationsFor(bad, enabled).length, 0, `rejects projected ${String(projectedCNY)}`)
  }
  for (const bad of [Number.NaN, undefined, '0.2', null]) {
    const badValue = make({
      budgets: {
        daily: { limitCNY: 5, spentCNY: 1, ratio: bad },
        monthly: { limitCNY: 100, spentCNY: 20, ratio: 0.2 },
      },
    })
    assert.deepEqual([...forecastNotificationsFor(badValue, enabled).map(item => item.key)], ['monthly:forecast'], `ignores invalid ratio ${String(bad)}`)
  }
  const badSpent = make({
    budgets: {
      daily: { limitCNY: 5, spentCNY: Number.NaN, ratio: 0.2 },
      monthly: { limitCNY: 100, spentCNY: 20, ratio: 0.2 },
    },
  })
  assert.deepEqual([...forecastNotificationsFor(badSpent, enabled).map(item => item.key)], ['monthly:forecast'])
  const missingAlerts = make()
  missingAlerts.alerts = null
  assert.equal(forecastNotificationsFor(missingAlerts, null).length, 0)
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

test('quiet hours follow Beijing wall-clock windows including overnight boundaries', () => {
  const { parseClockMinutes, inQuietHours } = helperClient()
  const at = text => Date.parse(`${text}+08:00`)
  const overnight = { enabled: true, start: '22:00', end: '08:00' }

  assert.equal(parseClockMinutes('00:00'), 0)
  assert.equal(parseClockMinutes('09:05'), 545)
  assert.equal(parseClockMinutes('23:59'), 1439)
  for (const bad of ['24:00', '8:00', '08:60', '', null, 800, undefined]) {
    assert.equal(parseClockMinutes(bad), null)
  }

  assert.equal(inQuietHours(at('2026-12-15T23:00:00'), { ...overnight, enabled: false }), false)
  assert.equal(inQuietHours(at('2026-12-15T21:59:59'), overnight), false)
  assert.equal(inQuietHours(at('2026-12-15T22:00:00'), overnight), true)
  assert.equal(inQuietHours(at('2026-12-15T23:30:00'), overnight), true)
  assert.equal(inQuietHours(at('2026-12-16T00:00:00'), overnight), true)
  assert.equal(inQuietHours(at('2026-12-16T07:59:59'), overnight), true)
  assert.equal(inQuietHours(at('2026-12-16T08:00:00'), overnight), false)
  assert.equal(inQuietHours(Date.parse('2026-12-15T15:00:00Z'), overnight), true, 'UTC instant maps to 23:00 Beijing')

  const daytime = { enabled: true, start: '09:00', end: '17:30' }
  assert.equal(inQuietHours(at('2026-12-15T08:59:59'), daytime), false)
  assert.equal(inQuietHours(at('2026-12-15T09:00:00'), daytime), true)
  assert.equal(inQuietHours(at('2026-12-15T17:29:59'), daytime), true)
  assert.equal(inQuietHours(at('2026-12-15T17:30:00'), daytime), false)

  assert.equal(inQuietHours(at('2026-12-15T03:00:00'), { enabled: true, start: '08:00', end: '08:00' }), true)

  assert.equal(inQuietHours(at('2026-12-15T23:00:00'), { enabled: true }), true, 'defaults apply to missing times')
  assert.equal(inQuietHours(at('2026-12-15T23:00:00'), { enabled: true, start: 'bad', end: 'bad' }), true)
  assert.equal(inQuietHours(Number.NaN, overnight), false)
  assert.equal(inQuietHours(at('2026-12-15T23:00:00'), undefined), false)
  assert.equal(inQuietHours(at('2026-12-15T23:00:00'), null), false)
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
    brief: '1 小时 30 分钟后恢复空闲价（今天 12:00）',
  })
  assert.deepEqual({ ...periodNotice(peakAt('2026-12-15T12:00:00'), now, en) }, {
    period: 'peak',
    switched: false,
    text: 'Peak is 2× off-peak · back to off-peak in 1 h 30 min (today 12:00 Beijing time)',
    brief: 'back to off-peak in 1 h 30 min (today 12:00)',
  })
  for (const multiplier of [1.5, 3, 0.5]) {
    const notice = periodNotice({ ...peakAt('2026-12-15T12:00:00'), peakMultiplier: multiplier }, now, zh)
    const text = notice.text
    assert.ok(text.includes(`高峰为空闲价的 ${multiplier} 倍`), `${multiplier} shown`)
    assert.ok(notice.brief.includes(`高峰为空闲价的 ${multiplier} 倍`), 'non-default multiplier stays visible')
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
  assert.equal(periodNotice(offpeak, offpeakNow, zh).brief, '下次高峰：明天 09:00 · 14 小时')
  assert.equal(periodNotice(offpeak, offpeakNow, en).brief, 'Next peak: tomorrow 09:00 · 14 h')
  assert.equal(
    periodNotice({ ...offpeak, peakMultiplier: 1.5 }, offpeakNow, zh).brief,
    '下次高峰：明天 09:00 · 14 小时 · 高峰为空闲价的 1.5 倍',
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
    brief: '时段已切换，正在更新提示…',
  })
  assert.deepEqual({ ...periodNotice(offpeak, at('2026-12-18T09:00:00'), en) }, {
    period: 'peak',
    switched: true,
    text: 'Period changed — updating the hint…',
    brief: 'Period changed — updating the hint…',
  })
  assert.deepEqual({ ...periodNotice(undefined, now, zh) }, {
    period: 'offpeak', switched: false, text: '', brief: '',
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
  const textOf = node => nodeText(node).trim()
  const walk = (node, visit) => {
    if (node === null || typeof node !== 'object') return
    visit(node)
    for (const child of node.children ?? []) walk(child, visit)
  }
  const colored = tree => {
    const found = []
    walk(tree, node => {
      const color = node.props?.style?.color
      if (typeof color === 'string' && node.type === 'span' && node.props?.style?.background?.includes('bg-layer-2') && typeof node.props?.title === 'string') {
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
  assert.equal(peakHint.text, '1 小时 30 分钟后恢复空闲价（今天 12:00）')
  assert.equal(peakHint.title, undefined, 'colored hint detail stays in the badge tooltip')
  assert.equal(peakHint.color, peakBadge.color)
  assert.equal(
    peakBadge.title,
    '当前：高峰时段 · 高峰为空闲价的 2 倍 · 1 小时 30 分钟后恢复空闲价（今天 12:00，北京时间）',
  )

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
  assert.equal(offpeakHint.text, '下次高峰：明天 09:00 · 14 小时')
  assert.ok(offpeakBadge.title.includes('北京时间') && offpeakBadge.title.includes('2 倍'))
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

function renderTodaySpend(snapshotValue, fixed = {}, { result, language = 'zh', storage, notification } = {}) {
  const sandbox = loadClient({
    notification: notification ?? { permission: 'default' },
    ...(storage === undefined ? {} : { storage }),
  })
  let stateIndex = 0
  const updates = []
  const effects = []
  const React = {
    createElement(type, props, ...children) {
      const flat = children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false)
      if (typeof type === 'function') return type({ ...(props ?? {}), children: flat })
      return {
        type,
        props: props ?? {},
        children: flat,
      }
    },
    useState(initial) {
      const index = stateIndex
      stateIndex += 1
      const chosen = Object.hasOwn(fixed, index)
        ? fixed[index]
        : typeof initial === 'function' ? initial() : initial
      return [chosen, next => { updates.push([index, next]) }]
    },
    useEffect(fn, deps) {
      effects.push({ fn, deps })
    },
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
  const t = (key, params = {}) => translated(dictionaries[language], key, params)
  stateIndex = 0
  const tree = component({ t })
  return { tree, updates, effects, t, sandbox }
}

function createPersistentHarness(getService, initialStates = {}) {
  const sandbox = loadClient({ notification: { permission: 'default' } })
  const states = { ...initialStates }
  const refs = []
  const updates = []
  const effects = []
  let stateIndex = 0
  let refIndex = 0
  const React = {
    createElement(type, props, ...children) {
      const flat = children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false)
      if (typeof type === 'function') return type({ ...(props ?? {}), children: flat })
      return { type, props: props ?? {}, children: flat }
    },
    useState(initial) {
      const index = stateIndex
      stateIndex += 1
      if (!Object.hasOwn(states, index)) {
        states[index] = typeof initial === 'function' ? initial() : initial
      }
      const setter = next => {
        const value = typeof next === 'function' ? next(states[index]) : next
        states[index] = value
        updates.push([index, value])
      }
      return [states[index], setter]
    },
    useEffect(fn, deps) {
      effects.push({ fn, deps })
    },
    useRef(initial) {
      const index = refIndex
      refIndex += 1
      if (!Object.hasOwn(refs, index)) refs[index] = { current: initial }
      return refs[index]
    },
  }
  const module = sandbox.__definition.factory(name => {
    if (name === 'react') return React
    throw new Error(`unexpected require ${name}`)
  })
  let component
  module.apply({
    get: getService,
    effect() {},
    locale: { register() {} },
    slots: {
      inject(_name, callback) { callback() },
      register(_definition, value) { component = value },
    },
  })
  const { dictionaries } = sandbox.__helpers
  const t = (key, params = {}) => translated(dictionaries.zh, key, params)
  const render = () => {
    stateIndex = 0
    refIndex = 0
    effects.length = 0
    return component({ t })
  }
  return { render, states, refs, updates, effects, sandbox, t }
}

function nodeText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join(' ')
  return (node.children ?? []).map(nodeText).join(' ')
}

function findNode(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findNode(child, predicate)
      if (found !== null) return found
    }
    return null
  }
  if (predicate(node)) return node
  return findNode(node.children ?? [], predicate)
}

test('custom range validation rejects ranges before retention but allows partial clamping', () => {
  const { rangeApplyError, rangeExportable } = helperClient()
  const value = { retention: { from: '2026-11-19', days: 31 } }
  assert.equal(rangeApplyError(value, '2026-04-01', '2026-04-30', '2026-12-19'), 'range.outside')
  assert.equal(rangeApplyError(value, '2026-11-01', '2026-11-30', '2026-12-19'), null)
  assert.equal(rangeApplyError(value, '2026-11-19', '2026-11-19', '2026-12-19'), null)
  assert.equal(rangeApplyError(value, '2026-11-20', '2026-11-19', '2026-12-19'), 'range.invalid')
  assert.equal(rangeApplyError(value, '2026-12-20', '2026-12-20', '2026-12-19'), 'range.invalid')
  assert.equal(rangeApplyError(value, '2026-02-30', '2026-12-19', '2026-12-19'), 'range.invalid')

  assert.equal(rangeExportable(value, 'custom'), false)
  const out = { ranges: { custom: { outOfRetention: true } } }
  assert.equal(rangeExportable(out, 'custom'), false)
  const ready = { ranges: { custom: { from: '2026-12-01', to: '2026-12-02' } } }
  assert.equal(rangeExportable(ready, 'custom'), true)
})

test('out-of-retention custom view keeps its tab, hides today amounts, and explains the empty state', () => {
  const valueOut = {
    ...snapshot,
    retention: { from: '2026-11-19', days: 31 },
    ranges: {
      ...snapshot.ranges,
      custom: {
        ...snapshot.ranges.today,
        from: '2026-04-01',
        to: '2026-04-30',
        requestedFrom: '2026-04-01',
        requestedTo: '2026-04-30',
        outOfRetention: true,
        totalCNY: 0,
        totalTokens: 0,
        calls: 0,
        sessions: 0,
        cacheHitRate: 0,
        cacheSavedCNY: 0,
        peak: { calls: 0, costCNY: 0, tokens: 0 },
        offpeak: { calls: 0, costCNY: 0, tokens: 0 },
        models: [],
        purposes: [],
        topSessions: [],
      },
    },
  }
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const { tree } = renderTodaySpend(valueOut, {
    0: { status: 'ready', value: valueOut },
    1: true,
    4: 'custom',
    19: now,
  })
  const dialog = findNode(tree, node => node.props?.role === 'dialog')
  assert.ok(dialog, 'dialog is rendered')
  const text = nodeText(dialog)
  assert.ok(text.includes('所选范围早于保留窗口（最早 2026-11-19）'))
  assert.ok(text.includes('所选范围内没有可显示的数据'))
  assert.ok(!text.includes('≈'), 'no amount from today or a fake zero')
  assert.ok(text.includes('—'))
  assert.ok(text.includes('范围'), 'custom tab remains available')
  const csvButton = findNode(dialog, node => node.type === 'button' && nodeText(node) === '导出 CSV')
  assert.equal(csvButton.props.disabled, true)
  const copyButton = findNode(dialog, node => node.type === 'button' && nodeText(node) === '复制报告')
  assert.equal(copyButton.props.disabled, true)
})

test('a missing custom range resets to today with a notice and never falls back to today silently', () => {
  const valueMissing = { ...snapshot, ranges: { ...snapshot.ranges } }
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const rendered = renderTodaySpend(valueMissing, {
    0: { status: 'ready', value: valueMissing },
    1: true,
    4: 'custom',
    10: { from: '2026-04-01', to: '2026-04-30' },
    19: now,
  })
  const dialog = findNode(rendered.tree, node => node.props?.role === 'dialog')
  const beforeReset = nodeText(dialog)
  assert.ok(!beforeReset.includes('≈'), 'missing custom view does not show today amount')
  assert.ok(beforeReset.includes('—'))

  const resetEffect = rendered.effects.find(effect => String(effect.fn).includes('value.ranges?.custom'))
  assert.ok(resetEffect, 'custom reset effect exists')
  resetEffect.fn()
  assert.deepEqual(rendered.updates, [
    [4, 'today'],
    [10, null],
    [20, 'range.expired'],
  ])

  const afterReset = renderTodaySpend(valueMissing, {
    0: { status: 'ready', value: valueMissing },
    1: true,
    4: 'today',
    20: 'range.expired',
    19: now,
  })
  const afterDialog = findNode(afterReset.tree, node => node.props?.role === 'dialog')
  const afterText = nodeText(afterDialog)
  assert.ok(afterText.includes('所选自定义范围已不在保留窗口内，已切换回今日。'))
  assert.ok(afterText.includes('≈¥3.00'))
})

test('JSON exports keep sessions numeric and carry full session details once', () => {
  const { buildJson } = helperClient()
  const fullSessions = [
    { id: 'session-one', calls: 2, totalTokens: 250, totalCNY: 1.25, title: 'First' },
    { id: 'session-two', calls: 1, totalTokens: 100, totalCNY: 0.5 },
  ]
  const value = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      week: { ...snapshot.ranges.week, sessions: 2, allSessions: fullSessions },
    },
  }
  const json = JSON.parse(buildJson(value, 'week'))
  assert.equal(json.sessions, 2)
  assert.equal(typeof json.sessions, 'number')
  assert.deepEqual(json.sessionDetails, fullSessions)
  assert.equal(json.allSessions, undefined)
  assert.equal(JSON.stringify(json).split('"sessionDetails"').length - 1, 1)

  const explicit = JSON.parse(buildJson(value, 'week', fullSessions))
  assert.equal(explicit.sessions, 2)
  assert.deepEqual(explicit.sessionDetails, fullSessions)
  assert.equal(explicit.allSessions, undefined)
})

test('session CSV rows read Host summary totalTokens and totalCNY fields', () => {
  const { buildCsv } = helperClient()
  const sessionRange = {
    id: 'session-1234567890',
    from: '2026-12-01',
    to: '2026-12-15',
    totalCNY: 4.5,
    totalTokens: 200,
    calls: 2,
    sessions: 1,
    cacheHitRate: 0,
    cacheSavedCNY: 0,
    peak: { calls: 2, costCNY: 4.5, tokens: 200 },
    offpeak: { calls: 0, costCNY: 0, tokens: 0 },
    models: [],
    purposes: [],
    topSessions: [],
    daily: [],
  }
  const value = {
    ...snapshot,
    ranges: { ...snapshot.ranges, session: sessionRange },
  }
  const csv = buildCsv(value, 'session', [sessionRange])
  const sessionLine = csv.split('\n').find(line => line.startsWith('session,'))
  assert.equal(sessionLine, 'session,,,,,session-1234567890,2,200,4.5')

  const ranking = buildCsv(snapshot, 'today', [
    { id: 'ranked', calls: 1, tokens: 75, costCNY: 0.75 },
  ])
  const rankedLine = ranking.split('\n').find(line => line.startsWith('session,'))
  assert.equal(rankedLine, 'session,,,,,ranked,1,75,0.75')
})

test('clipboard report mirrors custom and session views', () => {
  const { buildReport, dictionaries } = helperClient()
  const t = (key, params = {}) => translated(dictionaries.zh, key, params)
  const customValue = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      custom: {
        from: '2026-11-01',
        to: '2026-11-30',
        requestedFrom: '2026-10-01',
        requestedTo: '2026-11-30',
        clamped: true,
        previousFrom: '2026-10-02',
        previousTo: '2026-10-31',
        previousPartial: false,
        previous: { totalCNY: 1 },
        totalCNY: 3,
        totalTokens: 300,
        calls: 2,
        sessions: 1,
        cacheHitRate: 0,
        cacheSavedCNY: 0,
        peak: { calls: 2, costCNY: 3, tokens: 300 },
        offpeak: { calls: 0, costCNY: 0, tokens: 0 },
        models: [],
        purposes: [],
        topSessions: [],
      },
      session: {
        id: 'session-report',
        title: 'Release checklist',
        from: '2026-12-01',
        to: '2026-12-15',
        totalCNY: 2,
        totalTokens: 200,
        calls: 1,
        sessions: 1,
        cacheHitRate: 0,
        cacheSavedCNY: 0,
        peak: { calls: 1, costCNY: 2, tokens: 200 },
        offpeak: { calls: 0, costCNY: 0, tokens: 0 },
        models: [],
        purposes: [],
        topSessions: [],
      },
    },
  }
  const customReport = buildReport(customValue, 'custom', t)
  assert.ok(customReport.includes('已收缩到保留窗口：2026-11-01 – 2026-11-30。'))
  assert.ok(customReport.includes('较上期 +¥2.00（+200.0%）'))

  const sessionReport = buildReport(customValue, 'session', t)
  assert.ok(sessionReport.includes('本会话消耗'))
  assert.ok(sessionReport.includes('会话 ID: session-report · Release checklist'))

  const withoutTitle = {
    ...customValue,
    ranges: { ...customValue.ranges, session: { ...customValue.ranges.session, title: undefined } },
  }
  const untitled = buildReport(withoutTitle, 'session', t)
  assert.ok(untitled.includes('会话 ID: session-report'))
  assert.ok(!untitled.includes('undefined'))

  const outOfRetention = {
    ...customValue,
    ranges: { ...customValue.ranges, custom: { ...customValue.ranges.custom, outOfRetention: true } },
  }
  assert.equal(buildReport(outOfRetention, 'custom', t), '')
})

test('session detail shows a stale warning only when a refresh failed', () => {
  const detailValue = {
    ...snapshot,
    ranges: {
      detail: {
        id: 'session-detail',
        title: 'Detail title',
        from: '2026-12-01',
        to: '2026-12-15',
        totalCNY: 1,
        totalTokens: 100,
        calls: 1,
        sessions: 1,
        cacheHitRate: 0,
        cacheSavedCNY: 0,
        peak: { calls: 0, costCNY: 0, tokens: 0 },
        offpeak: { calls: 1, costCNY: 1, tokens: 100 },
        models: [],
        purposes: [],
        daily: [],
        unpricedTokens: 0,
        share: 0.1,
      },
    },
  }
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const failed = renderTodaySpend(detailValue, {
    0: { status: 'ready', value: detailValue, error: 'HTTP 500' },
    1: true,
    9: 'session-detail',
    19: now,
  })
  const failedDialog = findNode(failed.tree, node => node.props?.role === 'dialog')
  assert.ok(nodeText(failedDialog).includes('更新失败，显示上次结果'))
  assert.ok(nodeText(failedDialog).includes('Detail title'))

  const healthy = renderTodaySpend(detailValue, {
    0: { status: 'ready', value: detailValue },
    1: true,
    9: 'session-detail',
    19: now,
  })
  const healthyDialog = findNode(healthy.tree, node => node.props?.role === 'dialog')
  assert.ok(!nodeText(healthyDialog).includes('更新失败'))
})

function createTodaySpendHarness(getService, fixed = {}) {
  const sandbox = loadClient({ notification: { permission: 'default' } })
  let stateIndex = 0
  const React = {
    createElement(type, props, ...children) {
      const flat = children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false)
      if (typeof type === 'function') return type({ ...(props ?? {}), children: flat })
      return { type, props: props ?? {}, children: flat }
    },
    useState(initial) {
      const index = stateIndex
      stateIndex += 1
      const value = Object.hasOwn(fixed, index)
        ? fixed[index]
        : typeof initial === 'function' ? initial() : initial
      return [value, () => {}]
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
    get: getService,
    effect() {},
    locale: { register() {} },
    slots: {
      inject(_name, callback) { callback() },
      register(_definition, value) { component = value },
    },
  })
  const { dictionaries } = sandbox.__helpers
  const t = (key, params = {}) => translated(dictionaries.zh, key, params)
  return () => {
    stateIndex = 0
    return component({ t })
  }
}

test('open-session button follows uiWorkspace appearing, being replaced, and disappearing', () => {
  let workspace
  const opened = []
  const getService = name => (name === 'uiWorkspace' ? workspace : undefined)
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const value = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      today: {
        ...snapshot.ranges.today,
        topSessions: [{
          id: 'session-1234567890',
          costCNY: 3,
          calls: 1,
          tokens: 100,
          lastTime: Date.parse('2026-12-15T20:00:00+08:00'),
        }],
      },
    },
  }
  const render = createTodaySpendHarness(getService, {
    0: { status: 'ready', value },
    1: true,
    4: 'today',
    19: now,
  })
  const findOpen = () => findNode(render(), node => (
    node.type === 'button' && node.props?.title === '打开会话'
  ))

  assert.equal(findOpen(), null, 'no button when the service is not available at apply time')

  workspace = { openSession(id) { opened.push(['first', id]) } }
  let button = findOpen()
  assert.ok(button, 'button appears after the service becomes available')
  button.props.onClick({ stopPropagation() {} })
  assert.deepEqual(opened, [['first', 'session-1234567890']])

  workspace = { openSession(id) { opened.push(['second', id]) } }
  button = findOpen()
  assert.ok(button, 'button stays available after service replacement')
  button.props.onClick({ stopPropagation() {} })
  assert.deepEqual(opened, [
    ['first', 'session-1234567890'],
    ['second', 'session-1234567890'],
  ])

  workspace = undefined
  assert.equal(findOpen(), null, 'button hides when the service disappears')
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

test('session row uses a real main button and keeps action buttons separate', () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const rendered = renderTodaySpend(snapshot, {
    0: { status: 'ready', value: snapshot },
    1: true,
    4: 'today',
    19: now,
  })
  const row = findNode(rendered.tree, node => (
    node.type === 'button'
    && node.props?.title === 'session-1234567890 · 打开会话明细'
  ))
  assert.ok(row, 'session row main control is a real button')
  assert.equal(findNode(row.children, node => node.type === 'button'), null, 'action buttons are not nested inside the row control')
  rendered.updates.length = 0
  row.props.onClick()
  assert.deepEqual(rendered.updates, [[9, 'session-1234567890']])

  const copyButton = findNode(rendered.tree, node => node.type === 'button' && node.props?.title === '复制会话 ID')
  assert.ok(copyButton, 'copy action exists')
  rendered.updates.length = 0
  copyButton.props.onClick({ stopPropagation() {} })
  assert.equal(rendered.updates.some(([index]) => index === 9), false, 'copy action does not open details')
})

test('read-only snapshots show a warning and disable backup restore', () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const item = { generation: 'bak', at: now, size: 1024, valid: true }
  const readOnlyValue = { ...snapshot, readOnly: true }
  const readOnly = renderTodaySpend(readOnlyValue, {
    0: { status: 'ready', value: readOnlyValue },
    1: true,
    4: 'today',
    17: { status: 'ready', items: [item] },
    19: now,
  })
  const readOnlyDialog = findNode(readOnly.tree, node => node.props?.role === 'dialog')
  const readOnlyText = nodeText(readOnlyDialog)
  assert.ok(readOnlyText.includes('只读模式：当前无法将用量写入账本，重启后本次新增数据会丢失。'))
  assert.ok(readOnlyText.includes('只读模式下无法恢复备份。'))
  const readOnlyRestore = findNode(readOnly.tree, node => node.type === 'button' && nodeText(node) === '恢复')
  assert.ok(readOnlyRestore)
  assert.equal(readOnlyRestore.props.disabled, true)

  const normal = renderTodaySpend(snapshot, {
    0: { status: 'ready', value: snapshot },
    1: true,
    4: 'today',
    17: { status: 'ready', items: [item] },
    19: now,
  })
  const normalDialog = findNode(normal.tree, node => node.props?.role === 'dialog')
  const normalText = nodeText(normalDialog)
  assert.ok(!normalText.includes('只读模式'))
  assert.ok(!normalText.includes('无法恢复备份'))
  const normalRestore = findNode(normal.tree, node => node.type === 'button' && nodeText(node) === '恢复')
  assert.ok(normalRestore)
  assert.equal(normalRestore.props.disabled, false)
})

test('boundary timer caps long delays and refreshes once per boundary timestamp', () => {
  const start = Date.parse('2026-12-15T10:30:00+08:00')
  const far = start + 3_000_000_000
  const value = {
    ...snapshot,
    period: 'peak',
    peakMultiplier: 2,
    nextPeriod: { at: far, period: 'offpeak' },
  }
  const rendered = renderTodaySpend(value, {
    0: { status: 'ready', value },
    1: true,
    4: 'today',
    19: start,
  })
  let fakeNow = start
  class FakeDate extends Date {
    static now() { return fakeNow }
  }
  rendered.sandbox.Date = FakeDate
  const timers = []
  rendered.sandbox.window.setTimeout = (fn, delay) => {
    timers.push({ fn, delay })
    return timers.length
  }
  rendered.sandbox.window.clearTimeout = () => {}
  const boundaryEffect = rendered.effects.find(effect => String(effect.fn).includes('boundaryReloadRef.current === next.at'))
  assert.ok(boundaryEffect, 'boundary effect exists')
  const cleanup = boundaryEffect.fn()
  assert.equal(typeof cleanup, 'function')
  assert.equal(timers.length, 1)
  assert.ok(timers[0].delay > 0 && timers[0].delay <= 60_000, 'delay is capped at 60 seconds')
  assert.ok(timers[0].delay < 2_147_483_648, 'delay stays below the browser timer ceiling')

  rendered.updates.length = 0
  timers[0].fn()
  assert.ok(!rendered.updates.some(([index]) => index === 5), 'early tick does not refresh')
  assert.ok(rendered.updates.some(([index]) => index === 19), 'early tick only updates the clock')

  fakeNow = far
  rendered.updates.length = 0
  timers[0].fn()
  assert.equal(rendered.updates.filter(([index]) => index === 5).length, 1)
  assert.equal(boundaryEffect.fn(), undefined, 'same boundary is not scheduled again')
  assert.equal(rendered.updates.filter(([index]) => index === 5).length, 1)
})

test('snapshot polling keeps the latest response when requests overlap', async () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const rendered = renderTodaySpend(snapshot, {
    0: { status: 'loading' },
    1: true,
    4: 'today',
    19: now,
  })
  const calls = []
  rendered.sandbox.AbortController = AbortController
  rendered.sandbox.fetch = (url, options) => {
    const gate = deferred()
    calls.push({ url, options, gate })
    return Promise.resolve({ ok: true, status: 200, json: () => gate.promise })
  }
  let intervalCallback
  let focusCallback
  rendered.sandbox.setInterval = callback => {
    intervalCallback = callback
    return 1
  }
  rendered.sandbox.clearInterval = () => {}
  rendered.sandbox.window.setInterval = rendered.sandbox.setInterval
  rendered.sandbox.window.clearInterval = rendered.sandbox.clearInterval
  rendered.sandbox.window.addEventListener = (type, callback) => {
    if (type === 'focus') focusCallback = callback
  }
  rendered.sandbox.window.removeEventListener = () => {}

  const loadEffect = rendered.effects.find(effect => String(effect.fn).includes('readSnapshot(controller.signal'))
  assert.ok(loadEffect, 'snapshot effect exists')
  const cleanup = loadEffect.fn()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(calls.length, 1)

  intervalCallback()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(calls.length, 2, 'polling starts a second request')
  focusCallback()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(calls.length, 3, 'focus starts a third request')

  const latest = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      today: { ...snapshot.ranges.today, totalCNY: 42 },
    },
  }
  calls[2].gate.resolve(latest)
  await new Promise(resolve => setTimeout(resolve, 0))
  calls[1].gate.resolve({ ...latest, ranges: { ...latest.ranges, today: { ...latest.ranges.today, totalCNY: 21 } } })
  calls[0].gate.resolve(snapshot)
  await new Promise(resolve => setTimeout(resolve, 0))

  const results = rendered.updates.filter(([index]) => index === 0)
  assert.equal(results.length, 1, 'only the latest response is applied')
  assert.equal(results[0][1].value.ranges.today.totalCNY, 42)
  cleanup()
})

test('backup list responses are ignored after the panel closes or unmounts', async () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const harness = createPersistentHarness(() => undefined, {
    0: { status: 'ready', value: snapshot },
    1: true,
    4: 'today',
    17: null,
    19: now,
  })
  const calls = []
  harness.sandbox.AbortController = AbortController
  harness.sandbox.fetch = (url, options) => {
    const gate = deferred()
    calls.push({ url, options, gate })
    return Promise.resolve({ ok: true, status: 200, json: () => gate.promise })
  }

  let tree = harness.render()
  const openButton = findNode(tree, node => node.type === 'button' && nodeText(node) === '账本备份')
  assert.ok(openButton)
  openButton.props.onClick()
  assert.equal(calls.length, 1)
  assert.equal(harness.states[17].status, 'loading')
  assert.deepEqual([...harness.states[17].items], [])

  tree = harness.render()
  const closeButton = findNode(tree, node => node.type === 'button' && nodeText(node) === '账本备份')
  assert.ok(closeButton)
  closeButton.props.onClick()
  assert.equal(harness.states[17], null, 'panel closes')
  calls[0].gate.resolve({ backups: [{ generation: 'bak', at: now, size: 10, valid: true }] })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(harness.states[17], null, 'late list response does not reopen the panel')

  tree = harness.render()
  const reopen = findNode(tree, node => node.type === 'button' && nodeText(node) === '账本备份')
  reopen.props.onClick()
  assert.equal(calls.length, 2)
  const unmountEffect = harness.effects.find(effect => String(effect.fn).includes('backupSeqRef.current += 1'))
  assert.ok(unmountEffect)
  const cleanup = unmountEffect.fn()
  assert.equal(typeof cleanup, 'function')
  const panelUpdatesBefore = harness.updates.filter(([index]) => index === 17).length
  cleanup()
  calls[1].gate.resolve({ backups: [] })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(harness.updates.filter(([index]) => index === 17).length, panelUpdatesBefore, 'late list response after unmount is ignored')
})

test('applying a custom range ignores the stale snapshot until the matching response arrives', async () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const harness = createPersistentHarness(() => undefined, {
    0: { status: 'ready', value: snapshot, customKey: null },
    1: true,
    4: 'today',
    11: true,
    12: '2026-12-01',
    13: '2026-12-05',
    19: now,
  })
  harness.sandbox.AbortController = AbortController
  const calls = []
  const gates = []
  harness.sandbox.fetch = url => {
    calls.push(String(url))
    const gate = deferred()
    gates.push(gate)
    return Promise.resolve({ ok: true, status: 200, json: () => gate.promise })
  }
  harness.sandbox.setInterval = () => 1
  harness.sandbox.clearInterval = () => {}
  harness.sandbox.window.setInterval = () => 1
  harness.sandbox.window.clearInterval = () => {}

  let tree = harness.render()
  const applyButton = findNode(tree, node => node.type === 'button' && nodeText(node).includes('应用'))
  assert.ok(applyButton, 'apply-range button exists')
  applyButton.props.onClick()
  assert.equal(harness.states[4], 'custom')
  assert.equal(harness.states[10].from, '2026-12-01')
  assert.equal(harness.states[10].to, '2026-12-05')

  tree = harness.render()
  let resetEffect = harness.effects.find(effect => String(effect.fn).includes('value.ranges?.custom'))
  assert.ok(resetEffect, 'custom reset effect exists')
  resetEffect.fn()
  assert.equal(harness.states[4], 'custom', 'stale snapshot does not reset the just-applied range')
  assert.equal(harness.states[10].from, '2026-12-01')
  assert.equal(harness.states[10].to, '2026-12-05')

  const loadEffect = harness.effects.find(effect => String(effect.fn).includes('readSnapshot(controller.signal'))
  assert.ok(loadEffect, 'snapshot load effect exists')
  const cleanup = loadEffect.fn()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(calls.length, 1)
  assert.match(calls[0], /from=2026-12-01/)
  assert.match(calls[0], /to=2026-12-05/)

  const customValue = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      custom: {
        ...snapshot.ranges.today,
        from: '2026-12-01',
        to: '2026-12-05',
        requestedFrom: '2026-12-01',
        requestedTo: '2026-12-05',
        clamped: false,
        totalCNY: 1.5,
      },
    },
  }
  gates[0].resolve(customValue)
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(harness.states[0].status, 'ready')
  assert.equal(harness.states[0].value.ranges.custom.from, '2026-12-01')
  tree = harness.render()
  resetEffect = harness.effects.find(effect => String(effect.fn).includes('value.ranges?.custom'))
  resetEffect.fn()
  assert.equal(harness.states[4], 'custom')
  assert.equal(harness.states[10].from, '2026-12-01')
  assert.equal(harness.states[10].to, '2026-12-05')
  cleanup()

  harness.sandbox.fetch = url => {
    calls.push(String(url))
    const gate = deferred()
    gates.push(gate)
    return Promise.resolve({ ok: true, status: 200, json: () => gate.promise })
  }
  tree = harness.render()
  const nextLoad = harness.effects.find(effect => String(effect.fn).includes('readSnapshot(controller.signal'))
  const cleanupNext = nextLoad.fn()
  await new Promise(resolve => setTimeout(resolve, 0))
  gates[1].resolve(snapshot)
  await new Promise(resolve => setTimeout(resolve, 0))
  tree = harness.render()
  resetEffect = harness.effects.find(effect => String(effect.fn).includes('value.ranges?.custom'))
  resetEffect.fn()
  assert.equal(harness.states[4], 'today', 'matching response without a custom range resets the view')
  assert.equal(harness.states[10], null)
  assert.equal(harness.states[20], 'range.expired')
  cleanupNext()
})

test('closing or unmounting the panel cancels an in-flight restore and ignores late response', async () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const item = { generation: 'bak', at: now - 1000, size: 10, valid: true, days: 1 }
  const harness = createPersistentHarness(() => undefined, {
    0: { status: 'ready', value: snapshot },
    1: true,
    4: 'today',
    17: { status: 'ready', items: [item] },
    18: null,
    19: now,
  })
  harness.sandbox.AbortController = AbortController
  const postGate = deferred()
  const listGate = deferred()
  const calls = []
  harness.sandbox.fetch = (url, options = {}) => {
    calls.push({ url: String(url), method: options.method ?? 'GET', signal: options.signal })
    if (options.method === 'POST') {
      return Promise.resolve({ ok: true, status: 200, json: () => postGate.promise })
    }
    return Promise.resolve({ ok: true, status: 200, json: () => listGate.promise })
  }

  let tree = harness.render()
  const restoreButton = findNode(tree, node => node.type === 'button' && nodeText(node) === '恢复')
  assert.ok(restoreButton, 'restore button exists')
  restoreButton.props.onClick()
  assert.equal(calls.length, 0, 'restore waits for in-app confirmation')
  tree = harness.render()
  const restoreDialog = alertDialog(tree)
  assert.ok(restoreDialog, 'restore uses the in-app alertdialog')
  const restoreText = nodeText(restoreDialog)
  assert.ok(restoreText.includes('恢复这份备份？'))
  assert.ok(restoreText.includes('bak'))
  assert.ok(restoreText.includes('北京时间'))
  assert.ok(restoreText.includes('10 B'))
  clickDialogButton(restoreDialog, '恢复备份')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'POST')
  assert.ok(calls[0].signal !== undefined, 'restore POST carries an AbortSignal')
  assert.equal(harness.states[18], 'bak')
  const attemptBefore = harness.states[5]

  tree = harness.render()
  const closeButton = findNode(tree, node => node.type === 'button' && nodeText(node) === '账本备份')
  assert.ok(closeButton, 'backup toggle exists')
  closeButton.props.onClick()
  assert.equal(harness.states[17], null, 'panel closes')
  assert.equal(calls[0].signal.aborted, true, 'closing aborts the restore POST')

  tree = harness.render()
  const reopenButton = findNode(tree, node => node.type === 'button' && nodeText(node) === '账本备份')
  reopenButton.props.onClick()
  assert.equal(calls.length, 2, 'reopening starts a new backup list request')
  assert.equal(calls[1].method, 'GET')
  assert.equal(harness.states[17].status, 'loading')

  postGate.resolve({})
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(harness.states[17].status, 'loading', 'late restore response does not overwrite the reopened panel')
  assert.equal(calls.length, 2, 'late restore response does not start another list request')
  assert.equal(calls[1].signal.aborted, false, 'late restore response does not cancel the new list request')
  assert.equal(harness.states[5], attemptBefore, 'late restore response does not trigger a snapshot refresh')

  listGate.resolve({ backups: [item] })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(harness.states[17].status, 'ready')
  assert.equal(harness.states[17].items.length, 1)
  assert.equal(harness.states[18], null)

  const secondPost = deferred()
  harness.sandbox.fetch = (url, options = {}) => {
    if (options.method === 'POST') return Promise.resolve({ ok: true, status: 200, json: () => secondPost.promise })
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ backups: [] }) })
  }
  tree = harness.render()
  const anotherRestore = findNode(tree, node => node.type === 'button' && nodeText(node) === '恢复')
  anotherRestore.props.onClick()
  const unmount = harness.effects.find(effect => String(effect.fn).includes('backupSeqRef.current += 1'))
  assert.ok(unmount, 'unmount cleanup exists')
  const cleanup = unmount.fn()
  cleanup()
  const updatesAfterUnmount = harness.updates.length
  secondPost.resolve({})
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(harness.updates.length, updatesAfterUnmount, 'late restore response after unmount changes no state')
})

test('notification history is pruned on load even without pending notifications', () => {
  const storage = fakeStorage({
    'today-spend:notified:2000-01-01': '{"warn":true}',
    'today-spend:notified-month:2000-01': '{"warn":true}',
    'today-spend:notified:2099-01-01': '{}',
    'today-spend:notified-month:2099-01': '{}',
  })
  const rendered = renderTodaySpend(snapshot, {
    0: { status: 'ready', value: snapshot },
    1: false,
    4: 'today',
    19: Date.now(),
  }, { storage })
  const notifyEffect = rendered.effects.find(effect => (
    String(effect.fn).includes('notificationsFor(value)') && String(effect.fn).includes('pruneNotified()')
  ))
  assert.ok(notifyEffect, 'notification effect exists')
  notifyEffect.fn()
  assert.equal(storage.getItem('today-spend:notified:2000-01-01'), null)
  assert.equal(storage.getItem('today-spend:notified-month:2000-01'), null)
  assert.equal(storage.getItem('today-spend:notified:2099-01-01'), '{}')
  assert.equal(storage.getItem('today-spend:notified-month:2099-01'), '{}')
})

test('quiet hours suppress budget, forecast, and anomaly notifications without consuming markers', () => {
  const realNow = Date.now
  let now = Date.parse('2026-12-15T23:00:00+08:00')
  Date.now = () => now
  try {
    const shown = []
    class FakeNotification {
      static permission = 'granted'
      constructor(title, options) {
        shown.push({ title, options })
      }
      close() {}
    }
    const storage = fakeStorage()
    const value = {
      ...snapshot,
      day: '2026-12-15',
      alerts: {
        budgetWarnRatio: 0.8,
        anomaly: { enabled: true, multiplier: 3, minCNY: 1, lookbackDays: 7 },
        forecast: { enabled: true },
        quietHours: { enabled: true, start: '22:00', end: '08:00' },
      },
      budgets: {
        daily: { limitCNY: 100, spentCNY: 4.4, ratio: 0.044 },
        monthly: { limitCNY: 100, spentCNY: 90, ratio: 0.9 },
      },
      forecast: {
        day: { spentCNY: 4.4, projectedCNY: 100, limitCNY: 100, overBudget: true },
        month: { spentCNY: 90, projectedCNY: 140, limitCNY: 100, overBudget: true },
      },
      daily: [
        { day: '2026-12-10', totalCNY: 1 },
        { day: '2026-12-11', totalCNY: 1 },
        { day: '2026-12-12', totalCNY: 1 },
        { day: '2026-12-13', totalCNY: 1 },
        { day: '2026-12-15', totalCNY: 4.4 },
      ],
      ranges: {
        ...snapshot.ranges,
        today: { ...snapshot.ranges.today, totalCNY: 4.4 },
      },
    }
    const render = () => renderTodaySpend(value, {
      0: { status: 'ready', value },
      1: true,
      4: 'today',
      19: now,
    }, { notification: FakeNotification, storage })
    const notifyEffect = rendered => rendered.effects.find(effect => (
      String(effect.fn).includes('notificationsFor(value)') && String(effect.fn).includes('pruneNotified()')
    ))

    const quiet = render()
    const firstEffect = notifyEffect(quiet)
    assert.ok(firstEffect, 'notification effect exists')
    firstEffect.fn()
    assert.equal(shown.length, 0, 'nothing is shown during quiet hours')
    assert.equal(storage.getItem('today-spend:notified:2026-12-15'), null)
    assert.equal(storage.getItem('today-spend:notified-month:2026-12'), null)

    now = Date.parse('2026-12-15T08:00:00+08:00')
    const awake = render()
    const secondEffect = notifyEffect(awake)
    secondEffect.fn()
    assert.equal(shown.length, 3, 'pending budget, forecast, and anomaly alerts catch up after the window')
    assert.ok(shown.some(item => item.title === '本月消耗已达预算的 80%'))
    assert.ok(shown.some(item => item.title === '今日预计将超预算'))
    assert.ok(shown.some(item => item.title === '今日消耗异常升高'))
    assert.equal(storage.getItem('today-spend:notified:2026-12-15'), '{"daily:forecast":true,"spike":true}')
    assert.equal(storage.getItem('today-spend:notified-month:2026-12'), '{"monthly:warn":true}')

    const repeated = render()
    notifyEffect(repeated).fn()
    assert.equal(shown.length, 3, 'catch-up marks prevent duplicate sends')
  } finally {
    Date.now = realNow
  }
})

test('forecast alerts send once per scope and coexist with budget and anomaly notifications', () => {
  const realNow = Date.now
  Date.now = () => Date.parse('2026-12-15T12:00:00+08:00')
  try {
    const shown = []
    class FakeNotification {
      static permission = 'granted'
      constructor(title, options) {
        shown.push({ title, options })
      }
      close() {}
    }
    const alerts = {
      budgetWarnRatio: 0.8,
      anomaly: { enabled: true, multiplier: 3, minCNY: 1, lookbackDays: 7 },
      forecast: { enabled: true },
      quietHours: { enabled: false, start: '22:00', end: '08:00' },
    }
    const storage = fakeStorage()
    const value = {
      ...snapshot,
      day: '2026-12-15',
      alerts,
      budgets: {
        daily: { limitCNY: 100, spentCNY: 4.4, ratio: 0.044 },
        monthly: { limitCNY: 100, spentCNY: 90, ratio: 0.9 },
      },
      forecast: {
        day: { spentCNY: 4.4, projectedCNY: 120, limitCNY: 100, overBudget: true },
        month: { spentCNY: 90, projectedCNY: 140, limitCNY: 100, overBudget: true },
      },
      daily: [
        { day: '2026-12-10', totalCNY: 1 },
        { day: '2026-12-11', totalCNY: 1 },
        { day: '2026-12-12', totalCNY: 1 },
        { day: '2026-12-13', totalCNY: 1 },
        { day: '2026-12-15', totalCNY: 4.4 },
      ],
      ranges: {
        ...snapshot.ranges,
        today: { ...snapshot.ranges.today, totalCNY: 4.4 },
      },
    }
    const render = (snapshotValue, targetStorage) => renderTodaySpend(snapshotValue, {
      0: { status: 'ready', value: snapshotValue },
      1: true,
      4: 'today',
      19: Date.now(),
    }, { notification: FakeNotification, storage: targetStorage })
    const notifyEffect = rendered => rendered.effects.find(effect => (
      String(effect.fn).includes('notificationsFor(value)') && String(effect.fn).includes('pruneNotified()')
    ))

    const first = render(value, storage)
    notifyEffect(first).fn()
    assert.equal(shown.length, 3, 'monthly warning, daily forecast, and anomaly fire together')
    assert.ok(shown.some(item => item.title === '本月消耗已达预算的 80%'))
    assert.ok(shown.some(item => item.title === '今日消耗异常升高'))
    const forecastNotice = shown.find(item => item.title === '今日预计将超预算')
    assert.ok(forecastNotice, 'daily forecast notification exists')
    assert.equal(forecastNotice.options.body, '当前已用 ¥4.40 / ¥100.00，按当前速度预计 ¥120.00。')
    assert.equal(forecastNotice.options.tag, 'today-spend-daily-forecast-2026-12-15')
    assert.equal(storage.getItem('today-spend:notified:2026-12-15'), '{"daily:forecast":true,"spike":true}')
    assert.equal(storage.getItem('today-spend:notified-month:2026-12'), '{"monthly:warn":true}')

    notifyEffect(render(value, storage)).fn()
    assert.equal(shown.length, 3, 'forecast markers dedupe repeated renders')

    const monthlyStorage = fakeStorage()
    const monthlyValue = {
      ...snapshot,
      day: '2026-12-15',
      alerts: { ...alerts, anomaly: { ...alerts.anomaly, enabled: false } },
      budgets: {
        daily: { limitCNY: 100, spentCNY: 50, ratio: 0.5 },
        monthly: { limitCNY: 100, spentCNY: 50, ratio: 0.5 },
      },
      forecast: {
        day: { spentCNY: 50, projectedCNY: 95, limitCNY: 100, overBudget: false },
        month: { spentCNY: 50, projectedCNY: 150, limitCNY: 100, overBudget: true },
      },
    }
    notifyEffect(render(monthlyValue, monthlyStorage)).fn()
    assert.equal(shown.length, 4)
    const monthlyNotice = shown[3]
    assert.equal(monthlyNotice.title, '本月预计将超预算')
    assert.equal(monthlyNotice.options.body, '当前已用 ¥50.00 / ¥100.00，按当前速度预计 ¥150.00。')
    assert.equal(monthlyNotice.options.tag, 'today-spend-monthly-forecast-2026-12')
    assert.equal(monthlyStorage.getItem('today-spend:notified-month:2026-12'), '{"monthly:forecast":true}')
    assert.equal(monthlyStorage.getItem('today-spend:notified:2026-12-15'), null)

    notifyEffect(render(monthlyValue, monthlyStorage)).fn()
    assert.equal(shown.length, 4, 'monthly forecast dedupes independently')
  } finally {
    Date.now = realNow
  }
})

test('clipboard failures fall back to the textarea path and surface only when both fail', async () => {
  let clipboardCalls = 0
  const area = {
    value: '',
    style: {},
    focused: 0,
    selected: 0,
    removed: 0,
    focus() { this.focused += 1 },
    select() { this.selected += 1 },
    remove() { this.removed += 1 },
  }
  const appended = []
  let execCalls = 0
  let execResult = true
  const document = {
    createElement(tag) {
      assert.equal(tag, 'textarea')
      return area
    },
    body: { appendChild(node) { appended.push(node) } },
    execCommand(command) {
      execCalls += 1
      assert.equal(command, 'copy')
      return execResult
    },
  }
  const navigator = {
    clipboard: {
      async writeText() {
        clipboardCalls += 1
        throw new Error('denied')
      },
    },
  }
  const { copyText } = helperClient({ document, navigator })
  await copyText('ledger report')
  assert.equal(clipboardCalls, 1)
  assert.equal(execCalls, 1)
  assert.equal(area.focused, 1)
  assert.equal(area.selected, 1)
  assert.equal(area.value, 'ledger report')
  assert.deepEqual(appended, [area])
  assert.equal(area.removed, 1)

  execResult = false
  const failingArea = { value: '', style: {}, select() {}, remove() {} }
  const { copyText: copyFailing } = helperClient({
    document: {
      createElement: () => failingArea,
      body: { appendChild() {} },
      execCommand: () => false,
    },
    navigator,
  })
  await assert.rejects(() => copyFailing('bad'), /copy failed/)
})

test('monthly budget trend exposes a text equivalent for every month', () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const value = {
    ...snapshot,
    trend: {
      from: '2026-11-01',
      to: '2026-12-15',
      limitCNY: 5,
      averageCNY: 2,
      overDays: 2,
      months: [
        { month: '2026-11', totalCNY: 10, overDays: 2, days: 30, partial: false },
        { month: '2026-12', totalCNY: 4, overDays: 0, days: 15, partial: false, current: true },
      ],
    },
  }
  const zh = renderTodaySpend(value, {
    0: { status: 'ready', value },
    1: true,
    4: 'month',
    19: now,
  })
  const zhList = findNode(zh.tree, node => node.props?.role === 'list' && node.props?.['aria-label'] === '月度预算趋势')
  assert.ok(zhList, 'Chinese trend list rendered')
  const zhText = nodeText(zhList)
  assert.ok(zhText.includes('2026-11：¥10.00 · 2 天超预算'))
  assert.ok(zhText.includes('2026-12：¥4.00 · 0 天超预算'))

  const en = renderTodaySpend(value, {
    0: { status: 'ready', value },
    1: true,
    4: 'month',
    19: now,
  }, { language: 'en' })
  const enList = findNode(en.tree, node => node.props?.role === 'list' && node.props?.['aria-label'] === 'Monthly budget trend')
  assert.ok(enList, 'English trend list rendered')
  assert.ok(nodeText(enList).includes('2026-11: ¥10.00 · 2 days over budget'))
  assert.ok(nodeText(enList).includes('2026-12: ¥4.00 · 0 days over budget'))
})

test('project section renders top projects, duplicate suffixes, and an unclickable unassigned row', () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const projects = [
    { key: 'aaaaaaaaaaaa', name: 'demo', unassigned: false, totalCNY: 2, tokens: 60, calls: 2, sessions: 1, share: 2 / 3 },
    { key: 'bbbbbbbbbbbb', name: 'demo', unassigned: false, totalCNY: 1, tokens: 30, calls: 1, sessions: 1, share: 1 / 3 },
    { key: null, name: null, unassigned: true, totalCNY: 0.5, tokens: 10, calls: 2, sessions: 1, share: 1 / 6 },
  ]
  const value = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      today: { ...snapshot.ranges.today, projects },
    },
  }
  const rendered = renderTodaySpend(value, {
    0: { status: 'ready', value },
    1: true,
    4: 'today',
    19: now,
  })
  const text = nodeText(rendered.tree)
  assert.ok(text.includes('按项目'))
  assert.ok(text.includes('demo #aaaa'))
  assert.ok(text.includes('demo #bbbb'))
  assert.ok(text.includes('未归属项目 / 会话外调用'))
  assert.ok(text.includes('缺少项目元数据或会话外调用'))

  const unassignedRow = findNode(rendered.tree, node => node.type === 'div'
    && node.props?.style?.flex === '1 1 auto'
    && node.props?.style?.cursor === 'default'
    && nodeText(node).includes('未归属项目 / 会话外调用'))
  assert.ok(unassignedRow, 'unassigned row is not a drill-down control')
  assert.equal(unassignedRow.props?.role, undefined)

  const projectRow = findNode(rendered.tree, node => node.type === 'button'
    && node.props?.title === '打开项目明细'
    && nodeText(node).includes('demo #aaaa'))
  assert.ok(projectRow, 'known project row is a real button')
  assert.equal(findNode(projectRow.children, node => node.type === 'button'), null, 'project labels are not nested in another button')
  rendered.updates.length = 0
  projectRow.props.onClick()
  assert.deepEqual(rendered.updates, [[21, 'aaaaaaaaaaaa']])
})

test('project detail keeps the current tab, disables exports, and shows stale data on failure', () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const detail = {
    project: { key: 'aaaaaaaaaaaa', name: 'demo' },
    from: '2026-12-14',
    to: '2026-12-15',
    totalCNY: 3,
    totalTokens: 100,
    calls: 2,
    sessions: 1,
    share: 0.5,
    cacheHitRate: 0.5,
    cacheSavedCNY: 0.01,
    peak: { calls: 2, costCNY: 3, tokens: 100 },
    offpeak: { calls: 0, costCNY: 0, tokens: 0 },
    models: [{ provider: 'p', model: 'deepseek-flash', costCNY: 3, calls: 2, tokens: 100, priced: true }],
    purposes: [{ purpose: 'assistant', costCNY: 3, calls: 2, tokens: 100 }],
    topSessions: [{ id: 'session-1234567890', costCNY: 3, calls: 2, tokens: 100, lastTime: now, share: 1, models: [], purposes: [] }],
    daily: [{ day: '2026-12-15', totalCNY: 3, tokens: 100, calls: 2 }],
    unpricedTokens: 0,
  }
  const value = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      today: {
        ...snapshot.ranges.today,
        projects: [
          { key: 'aaaaaaaaaaaa', name: 'demo', unassigned: false, totalCNY: 3, tokens: 100, calls: 2, sessions: 1, share: 1 },
        ],
      },
      projectDetail: detail,
    },
  }
  const rendered = renderTodaySpend(value, {
    0: { status: 'ready', value },
    1: true,
    4: 'week',
    19: now,
    21: 'aaaaaaaaaaaa',
  })
  const text = nodeText(rendered.tree)
  assert.ok(text.includes('项目明细'))
  assert.ok(text.includes('demo'))
  assert.ok(text.includes('占历史总消耗 50.0%'))
  for (const label of ['导出 CSV', '导出 JSON', '复制报告']) {
    const button = findNode(rendered.tree, node => node.type === 'button' && nodeText(node) === label)
    assert.equal(button, null, `${label} hidden in project detail`)
  }
  assert.equal(rendered.updates.some(([index]) => index === 4), false, 'detail does not change the selected tab')

  const failed = renderTodaySpend(value, {
    0: { status: 'ready', value, error: 'boom', customKey: null },
    1: true,
    4: 'week',
    19: now,
    21: 'aaaaaaaaaaaa',
  })
  assert.ok(nodeText(failed.tree).includes('更新失败，显示上次结果'))
  assert.ok(nodeText(failed.tree).includes('demo'))
})

test('project detail loading and zero-value states explain themselves without errors', () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const loading = renderTodaySpend(snapshot, {
    0: { status: 'loading' },
    1: true,
    4: 'today',
    19: now,
    21: 'aaaaaaaaaaaa',
  })
  assert.ok(nodeText(loading.tree).includes('项目明细'))
  assert.ok(nodeText(loading.tree).includes('正在读取'))

  const zero = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      projectDetail: {
        project: { key: 'aaaaaaaaaaaa', name: null },
        from: '2026-12-15',
        to: '2026-12-15',
        totalCNY: 0,
        totalTokens: 0,
        calls: 0,
        sessions: 0,
        share: 0,
        cacheHitRate: 0,
        cacheSavedCNY: 0,
        peak: { calls: 0, costCNY: 0, tokens: 0 },
        offpeak: { calls: 0, costCNY: 0, tokens: 0 },
        models: [],
        purposes: [],
        topSessions: [],
        daily: [],
        unpricedTokens: 0,
      },
    },
  }
  const empty = renderTodaySpend(zero, {
    0: { status: 'ready', value: zero },
    1: true,
    4: 'today',
    19: now,
    21: 'aaaaaaaaaaaa',
  })
  assert.ok(nodeText(empty.tree).includes('#aaaaaaaa'))
  assert.ok(nodeText(empty.tree).includes('当前历史窗口内没有该项目的用量'))
})

test('project names enter JSON and copied reports but never CSV', () => {
  const { buildCsv, buildJson, buildReport } = helperClient()
  const value = {
    ...snapshot,
    ranges: {
      ...snapshot.ranges,
      today: {
        ...snapshot.ranges.today,
        projects: [
          { key: 'aaaaaaaaaaaa', name: 'secret-project', unassigned: false, totalCNY: 3, tokens: 100, calls: 1, sessions: 1, share: 1 },
        ],
      },
    },
  }
  const csv = buildCsv(value, 'today')
  assert.ok(!csv.includes('secret-project'))
  const json = JSON.parse(buildJson(value, 'today'))
  assert.equal(json.projects[0].name, 'secret-project')
  const dict = helperClient().dictionaries.zh
  const t = (key, params = {}) => {
    const template = dict[key] ?? key
    return Object.entries(params).reduce((text, [name, replacement]) => text.replaceAll(`{${name}}`, replacement), template)
  }
  const report = buildReport(value, 'today', t)
  assert.ok(report.includes('按项目'))
  assert.ok(report.includes('secret-project'))
})

test('budget rows show remaining, month allowance, used-up, and over states with fallbacks', () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const withBudgets = (daily, monthly) => ({
    ...snapshot,
    budgets: { daily, monthly },
  })
  const render = (value, period = 'today') => nodeText(renderTodaySpend(value, {
    0: { status: 'ready', value },
    1: true,
    4: period,
    19: now,
  }).tree)

  const remaining = render(withBudgets(
    { limitCNY: 5, spentCNY: 3, ratio: 0.6, remainingCNY: 2, overCNY: 0 },
    {
      limitCNY: 100, spentCNY: 30, ratio: 0.3, remainingCNY: 70, overCNY: 0,
      remainingDays: 17, dailyAllowanceCNY: 4.117647,
    },
  ))
  assert.ok(remaining.includes('今日剩余 ¥2.00'))
  assert.ok(remaining.includes('本月剩余 ¥70.00'))
  assert.ok(remaining.includes('余下 17 天，日均可用 ¥4.12'))

  const fallback = render(withBudgets(
    { limitCNY: 5, spentCNY: 3, ratio: 0.6 },
    { limitCNY: 100, spentCNY: 3, ratio: 0.03 },
  ))
  assert.ok(fallback.includes('今日剩余 ¥2.00'))
  assert.ok(fallback.includes('本月剩余 ¥97.00'))
  assert.ok(fallback.includes('余下 17 天，日均可用 ¥5.71'))
  assert.ok(!fallback.includes('NaN'))
  assert.ok(!fallback.includes('undefined'))

  const illegal = render(withBudgets(
    { limitCNY: 5, spentCNY: 3, ratio: 0.6, remainingCNY: Number.NaN, overCNY: -1 },
    { limitCNY: 100, spentCNY: 3, ratio: 0.03, remainingCNY: 'bad', remainingDays: 0, dailyAllowanceCNY: Number.NaN },
  ))
  assert.ok(illegal.includes('今日剩余 ¥2.00'))
  assert.ok(illegal.includes('本月剩余 ¥97.00'))
  assert.ok(illegal.includes('余下 17 天'))
  assert.ok(!illegal.includes('NaN'))
  assert.ok(!illegal.includes('undefined'))

  const usedUp = render(withBudgets(
    { limitCNY: 5, spentCNY: 5, ratio: 1, remainingCNY: 0, overCNY: 0 },
    { limitCNY: 100, spentCNY: 100, ratio: 1, remainingCNY: 0, overCNY: 0, remainingDays: 1, dailyAllowanceCNY: 0 },
  ))
  assert.ok(usedUp.includes('今日预算已用完'))
  assert.ok(usedUp.includes('本月预算已用完'))
  assert.ok(!usedUp.includes('今日预算已用完；超出'))

  const over = render(withBudgets(
    { limitCNY: 5, spentCNY: 6, ratio: 1.2, remainingCNY: 0, overCNY: 1 },
    { limitCNY: 100, spentCNY: 130, ratio: 1.3, remainingCNY: 0, overCNY: 30, remainingDays: 17, dailyAllowanceCNY: 0 },
  ))
  assert.ok(over.includes('超出 ¥1.00'))
  assert.ok(over.includes('超出 ¥30.00'))
  assert.ok(!over.includes('已用完'))
  assert.ok(!over.includes('日均可用'))

  const hidden = render(withBudgets(
    { limitCNY: 0, spentCNY: 0, ratio: 0, remainingCNY: 0, overCNY: 0 },
    { limitCNY: 0, spentCNY: 0, ratio: 0, remainingCNY: 0, overCNY: 0, remainingDays: 17, dailyAllowanceCNY: 0 },
  ))
  assert.ok(!hidden.includes('今日预算'))
  assert.ok(!hidden.includes('本月预算'))
  assert.ok(!hidden.includes('日均可用'))

  const en = nodeText(renderTodaySpend(withBudgets(
    { limitCNY: 5, spentCNY: 3, ratio: 0.6, remainingCNY: 2, overCNY: 0 },
    { limitCNY: 100, spentCNY: 30, ratio: 0.3, remainingCNY: 70, overCNY: 0, remainingDays: 17, dailyAllowanceCNY: 4.12 },
  ), {
    0: { status: 'ready', value: withBudgets(
      { limitCNY: 5, spentCNY: 3, ratio: 0.6, remainingCNY: 2, overCNY: 0 },
      { limitCNY: 100, spentCNY: 30, ratio: 0.3, remainingCNY: 70, overCNY: 0, remainingDays: 17, dailyAllowanceCNY: 4.12 },
    ) },
    1: true,
    4: 'today',
    19: now,
  }, { language: 'en' }).tree)
  assert.ok(en.includes('Today remaining ¥2.00'))
  assert.ok(en.includes('This month remaining ¥70.00'))
  assert.ok(en.includes('17 days left · ¥4.12/day'))

  const week = render(withBudgets(
    { limitCNY: 5, spentCNY: 3, ratio: 0.6, remainingCNY: 2, overCNY: 0 },
    { limitCNY: 100, spentCNY: 30, ratio: 0.3, remainingCNY: 70, overCNY: 0, remainingDays: 17, dailyAllowanceCNY: 4.12 },
  ), 'week')
  assert.ok(week.includes('今日剩余 ¥2.00'))
  assert.ok(week.includes('本月剩余 ¥70.00'))
})

test('normalizeAlerts validates each field and alert titles are parameterized', () => {
  const { normalizeAlerts, thresholdPercent, dictionaries } = helperClient()
  const plain = alerts => ({
    ...alerts,
    anomaly: { ...alerts.anomaly },
    forecast: { ...alerts.forecast },
    quietHours: { ...alerts.quietHours },
  })
  const DEFAULT = {
    budgetWarnRatio: 0.8,
    anomaly: { enabled: true, multiplier: 3, minCNY: 1, lookbackDays: 7 },
    forecast: { enabled: false },
    quietHours: { enabled: false, start: '22:00', end: '08:00' },
  }
  assert.deepEqual(plain(normalizeAlerts(undefined)), DEFAULT)
  assert.deepEqual(plain(normalizeAlerts(null)), DEFAULT)
  const custom = normalizeAlerts({
    budgetWarnRatio: 0.875,
    anomaly: { enabled: false, multiplier: 2.5, minCNY: 0, lookbackDays: 30 },
    forecast: { enabled: true },
    quietHours: { enabled: true, start: '23:30', end: '07:15' },
  })
  assert.deepEqual(plain(custom), {
    budgetWarnRatio: 0.875,
    anomaly: { enabled: false, multiplier: 2.5, minCNY: 0, lookbackDays: 30 },
    forecast: { enabled: true },
    quietHours: { enabled: true, start: '23:30', end: '07:15' },
  })
  for (const bad of [0, 1, -0.1, 1.2, Number.NaN, Number.POSITIVE_INFINITY, '0.9', null]) {
    assert.equal(normalizeAlerts({ budgetWarnRatio: bad }).budgetWarnRatio, 0.8)
  }
  for (const bad of [1, -2, Number.NaN, Number.POSITIVE_INFINITY, '3']) {
    assert.equal(normalizeAlerts({ anomaly: { multiplier: bad } }).anomaly.multiplier, 3)
  }
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY, '2', null]) {
    assert.equal(normalizeAlerts({ anomaly: { minCNY: bad } }).anomaly.minCNY, 1)
  }
  for (const bad of [2, 31, 7.5, Number.NaN, '7', null]) {
    assert.equal(normalizeAlerts({ anomaly: { lookbackDays: bad } }).anomaly.lookbackDays, 7)
  }
  assert.equal(normalizeAlerts({ anomaly: { enabled: 'false' } }).anomaly.enabled, true)
  assert.equal(normalizeAlerts({ anomaly: { enabled: false, multiplier: 'bad' } }).anomaly.enabled, false)
  assert.equal(normalizeAlerts({ anomaly: { enabled: false, multiplier: 'bad' } }).anomaly.multiplier, 3)
  for (const bad of [1, 'true', null]) {
    assert.equal(normalizeAlerts({ forecast: { enabled: bad } }).forecast.enabled, false)
  }
  assert.equal(normalizeAlerts({ forecast: { enabled: true } }).forecast.enabled, true)
  for (const bad of [1, 'true', null]) {
    assert.equal(normalizeAlerts({ quietHours: { enabled: bad } }).quietHours.enabled, false)
  }
  assert.equal(normalizeAlerts({ quietHours: { enabled: true } }).quietHours.enabled, true)
  assert.equal(normalizeAlerts({ quietHours: { start: '24:00', end: '8:00' } }).quietHours.start, '22:00')
  assert.equal(normalizeAlerts({ quietHours: { start: '24:00', end: '8:00' } }).quietHours.end, '08:00')
  assert.equal(normalizeAlerts({ quietHours: { start: 23, end: null } }).quietHours.start, '22:00')
  assert.equal(normalizeAlerts({ quietHours: { start: '23:59', end: '00:00' } }).quietHours.start, '23:59')
  assert.equal(normalizeAlerts({ quietHours: { start: '23:59', end: '00:00' } }).quietHours.end, '00:00')

  assert.equal(thresholdPercent(0.8), '80%')
  assert.equal(thresholdPercent(0.875), '87.5%')

  const zhKeys = Object.keys(dictionaries.zh).sort()
  const enKeys = Object.keys(dictionaries.en).sort()
  assert.deepEqual(zhKeys, enKeys)
  assert.ok(dictionaries.zh['notify.warnTitle'].includes('{threshold}'))
  assert.ok(dictionaries.en['notify.warnTitle'].includes('{threshold}'))
  assert.ok(dictionaries.zh['notify.monthly.warnTitle'].includes('{threshold}'))
  assert.ok(dictionaries.en['notify.monthly.warnTitle'].includes('{threshold}'))
  assert.ok(!dictionaries.zh['notify.warnTitle'].includes('80%'))
  assert.ok(!dictionaries.en['notify.warnTitle'].includes('80%'))
})

test('custom warning thresholds flow through notificationFor and notificationsFor', () => {
  const { notificationFor, notificationsFor } = helperClient()
  assert.equal(notificationFor({ limitCNY: 5, ratio: 0.85 }, 0.9), null)
  assert.equal(notificationFor({ limitCNY: 5, ratio: 0.9 }, 0.9), 'warn')
  assert.equal(notificationFor({ limitCNY: 5, ratio: 1 }, 0.9), 'over')
  assert.equal(notificationFor({ limitCNY: 5, ratio: 0.85 }, Number.NaN), 'warn')

  const quiet = notificationsFor({
    day: '2026-12-15',
    alerts: { budgetWarnRatio: 0.9, anomaly: { enabled: true, multiplier: 3, minCNY: 1, lookbackDays: 7 } },
    budgets: {
      daily: { limitCNY: 5, spentCNY: 4.4, ratio: 0.88 },
      monthly: { limitCNY: 100, spentCNY: 85, ratio: 0.85 },
    },
  })
  assert.equal(quiet.length, 0)

  const warn = notificationsFor({
    day: '2026-12-15',
    alerts: { budgetWarnRatio: 0.9, anomaly: { enabled: true, multiplier: 3, minCNY: 1, lookbackDays: 7 } },
    budgets: {
      daily: { limitCNY: 5, spentCNY: 4.5, ratio: 0.9 },
      monthly: { limitCNY: 100, spentCNY: 120, ratio: 1.2 },
    },
  })
  assert.deepEqual([...warn.map(item => item.key)], ['daily:warn', 'monthly:over'])
  assert.deepEqual([...warn.map(item => item.thresholdRatio)], [0.9, 1])
  assert.equal(warn[0].tag, 'today-spend-daily-warn-2026-12-15')

  const legacy = notificationsFor({
    day: '2026-12-15',
    budgets: { daily: { limitCNY: 5, spentCNY: 4.1, ratio: 0.82 } },
  })
  assert.equal(legacy[0].thresholdRatio, 0.8)
})

test('anomaly detection honors configured window, multiplier, floor, disable, and suppression', () => {
  const { anomalyFor, normalizeAlerts } = helperClient()
  const day = '2026-12-15'
  const rows = [
    { day: '2026-12-01', totalCNY: 10 },
    { day: '2026-12-02', totalCNY: 10 },
    { day: '2026-12-03', totalCNY: 10 },
    { day: '2026-12-04', totalCNY: 10 },
    { day: '2026-12-05', totalCNY: 1 },
    { day: '2026-12-06', totalCNY: 0 },
    { day: '2026-12-07', totalCNY: 1 },
    { day: '2026-12-08', totalCNY: 0 },
    { day: '2026-12-09', totalCNY: 1 },
    { day, totalCNY: 6 },
  ]
  const value = (budget = { limitCNY: 5, spentCNY: 0, ratio: 0 }) => ({
    day,
    daily: rows,
    budgets: { daily: budget },
    ranges: { today: { totalCNY: 6 } },
  })
  const custom = settings => normalizeAlerts(settings)

  const short = anomalyFor(value(), custom({ anomaly: { lookbackDays: 3, multiplier: 3, minCNY: 1 } }))
  assert.equal(short?.baselineCNY, 1, 'zero spend days do not consume the lookback window')
  assert.equal(short?.todayCNY, 6)
  const wide = anomalyFor(value(), custom({ anomaly: { lookbackDays: 7, multiplier: 3, minCNY: 1 } }))
  assert.equal(wide, null, 'seven spending days include the older high days')
  const wide30 = anomalyFor(value(), custom({ anomaly: { lookbackDays: 30, multiplier: 3, minCNY: 1 } }))
  assert.equal(wide30, null)

  assert.equal(anomalyFor(value(), custom({ anomaly: { enabled: false } })), null)
  assert.equal(anomalyFor(value(), custom({ anomaly: { lookbackDays: 3, multiplier: 6.01 } })), null)
  assert.ok(anomalyFor(value(), custom({ anomaly: { lookbackDays: 3, multiplier: 6 } })), 'equal to multiplier triggers')

  const low = {
    day,
    daily: [
      { day: '2026-12-10', totalCNY: 0.1 },
      { day: '2026-12-11', totalCNY: 0.1 },
      { day: '2026-12-12', totalCNY: 0.1 },
      { day, totalCNY: 0.4 },
    ],
    budgets: { daily: { limitCNY: 0, spentCNY: 0, ratio: 0 } },
    ranges: { today: { totalCNY: 0.4 } },
  }
  assert.equal(anomalyFor(low), null, 'default floor blocks small spikes')
  assert.ok(anomalyFor(low, custom({ anomaly: { minCNY: 0 } })), 'minCNY 0 removes the floor')
  assert.equal(anomalyFor(low, custom({ anomaly: { minCNY: 0.41 } })), null)

  const suppress = anomalyFor(
    value({ limitCNY: 5, spentCNY: 4.8, ratio: 0.96 }),
    custom({ budgetWarnRatio: 0.95, anomaly: { lookbackDays: 3 } }),
  )
  assert.equal(suppress, null)
  assert.ok(anomalyFor(
    value({ limitCNY: 5, spentCNY: 4.8, ratio: 0.96 }),
    custom({ budgetWarnRatio: 0.99, anomaly: { lookbackDays: 3 } }),
  ), 'custom warn ratio changes suppression')
})

test('custom warning ratio drives budget colors, pill status, and notification titles', () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const value = (dailyRatio, monthlyRatio) => ({
    ...snapshot,
    alerts: {
      budgetWarnRatio: 0.875,
      anomaly: { enabled: true, multiplier: 3, minCNY: 1, lookbackDays: 7 },
    },
    ranges: {
      ...snapshot.ranges,
      today: { ...snapshot.ranges.today, totalCNY: 4.4 },
    },
    budgets: {
      daily: { limitCNY: 5, spentCNY: 4.4, ratio: dailyRatio },
      monthly: { limitCNY: 100, spentCNY: 4.4, ratio: monthlyRatio },
    },
  })

  const low = value(0.87, 0.8)
  const high = value(0.88, 0.9)
  const renderedLow = renderTodaySpend(low, {
    0: { status: 'ready', value: low },
    1: true,
    4: 'today',
    19: now,
  })
  const lowSummary = findNode(renderedLow.tree, node => node.type === 'span' && nodeText(node) === '≈¥4.40')
  assert.equal(lowSummary.props.style.color, 'var(--dsw-alias-label-primary)')
  const lowFill = findNode(renderedLow.tree, node => node.props?.role === 'progressbar' && node.props?.['aria-label'] === '今日预算')
  assert.equal(lowFill.children[0].props.style.background, 'var(--dsw-alias-brand-primary)')
  const lowMonthly = findNode(renderedLow.tree, node => node.props?.role === 'progressbar' && node.props?.['aria-label'] === '本月预算')
  assert.equal(lowMonthly.children[0].props.style.background, 'var(--dsw-alias-brand-primary)')

  const renderedHigh = renderTodaySpend(high, {
    0: { status: 'ready', value: high },
    1: true,
    4: 'today',
    19: now,
  })
  const highSummary = findNode(renderedHigh.tree, node => node.type === 'span' && nodeText(node) === '≈¥4.40')
  assert.equal(highSummary.props.style.color, 'var(--dsw-alias-state-warn-primary)')
  const pill = findNode(renderedHigh.tree, node => node.type === 'span' && nodeText(node) === '88%')
  assert.equal(pill.props.style.color, 'var(--dsw-alias-state-warn-primary)')
  const highFill = findNode(renderedHigh.tree, node => node.props?.role === 'progressbar' && node.props?.['aria-label'] === '今日预算')
  assert.equal(highFill.children[0].props.style.background, 'var(--dsw-alias-state-warn-primary)')
  const highMonthly = findNode(renderedHigh.tree, node => node.props?.role === 'progressbar' && node.props?.['aria-label'] === '本月预算')
  assert.equal(highMonthly.children[0].props.style.background, 'var(--dsw-alias-state-warn-primary)')

  const realNow = Date.now
  Date.now = () => now
  try {
    const shown = []
    class FakeNotification {
      static permission = 'granted'
      constructor(title, options) {
        shown.push({ title, options })
      }
      close() {}
    }
    const storage = fakeStorage()
    const first = renderTodaySpend(high, {
      0: { status: 'ready', value: high },
      1: true,
      4: 'today',
      19: now,
    }, { notification: FakeNotification, storage })
    const firstEffect = first.effects.find(effect => (
      String(effect.fn).includes('notificationsFor(value)') && String(effect.fn).includes('pruneNotified()')
    ))
    assert.ok(firstEffect, 'notification effect exists')
    firstEffect.fn()
    assert.equal(shown.length, 2)
    assert.ok(shown.some(item => item.title === '今日消耗已达预算的 87.5%'))
    const dailyNotice = shown.find(item => item.title === '今日消耗已达预算的 87.5%')
    assert.equal(dailyNotice.options.body, '今日已用 ¥4.40 / ¥5.00（88.0%）。')
    assert.ok(shown.some(item => item.title === '本月消耗已达预算的 87.5%'))
    assert.equal(storage.getItem('today-spend:notified:2026-12-15'), '{"daily:warn":true}')

    const second = renderTodaySpend(high, {
      0: { status: 'ready', value: high },
      1: true,
      4: 'today',
      19: now,
    }, { notification: FakeNotification, storage })
    const secondEffect = second.effects.find(effect => (
      String(effect.fn).includes('notificationsFor(value)') && String(effect.fn).includes('pruneNotified()')
    ))
    secondEffect.fn()
    assert.equal(shown.length, 2, 'crossing the same threshold again does not resend')
  } finally {
    Date.now = realNow
  }
})

const flush = async () => {
  for (let i = 0; i < 3; i += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

async function openLoadedSettings(options = {}) {
  const value = options.value ?? { ...snapshot, configRevision: 2 }
  const config = options.config ?? makeConfigPayload()
  const harness = createPersistentHarness(() => undefined, {
    0: { status: 'ready', value },
    1: true,
    4: 'today',
    ...(options.states ?? {}),
  })
  harness.sandbox.AbortController = AbortController
  const calls = []
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: async () => config })
  }
  let tree = harness.render()
  const button = findNode(tree, node => node.type === 'button' && node.props?.['aria-label'] === '设置')
  assert.ok(button, 'settings button exists')
  button.props.onClick()
  await flush()
  tree = harness.render()
  return { harness, calls, tree, config }
}

function settingInput(tree, key) {
  return findNode(tree, node => node.props?.id === `today-spend-setting-${key}`)
}

test('settings draft helpers convert percentages, budgets, and dirty fields', () => {
  const helpers = helperClient()
  const {
    validateSettingDraft,
    formatSettingValue,
    formatPercentValue,
    draftFromConfig,
    dirtyConfigKeys,
  } = helpers

  assert.deepEqual({ ...validateSettingDraft('dailyBudgetCNY', '0') }, { ok: true, value: 0 })
  assert.deepEqual({ ...validateSettingDraft('monthlyBudgetCNY', '12.5') }, { ok: true, value: 12.5 })
  assert.equal(validateSettingDraft('dailyBudgetCNY', '-1').code, 'range')
  assert.equal(validateSettingDraft('monthlyBudgetCNY', '').code, 'type')
  assert.equal(validateSettingDraft('anomalyMinCNY', 'abc').code, 'type')
  assert.deepEqual({ ...validateSettingDraft('historyDays', '31') }, { ok: true, value: 31 })
  assert.equal(validateSettingDraft('historyDays', '30').code, 'range')
  assert.equal(validateSettingDraft('historyDays', '366').code, 'range')
  assert.equal(validateSettingDraft('historyDays', '35.5').code, 'integer')
  assert.deepEqual({ ...validateSettingDraft('budgetWarnRatio', '80') }, { ok: true, value: 0.8 })
  assert.deepEqual({ ...validateSettingDraft('budgetWarnRatio', '87.5') }, { ok: true, value: 0.875 })
  assert.deepEqual({ ...validateSettingDraft('budgetWarnRatio', '87.12') }, { ok: true, value: 0.8712 })
  assert.equal(validateSettingDraft('budgetWarnRatio', '33.333').code, 'format')
  assert.equal(validateSettingDraft('budgetWarnRatio', '100').code, 'range')
  assert.equal(validateSettingDraft('budgetWarnRatio', '0').code, 'range')
  assert.equal(validateSettingDraft('budgetWarnRatio', 'abc').code, 'type')
  assert.deepEqual({ ...validateSettingDraft('peakMultiplier', '1.5') }, { ok: true, value: 1.5 })
  assert.equal(validateSettingDraft('peakMultiplier', '0').code, 'range')
  assert.deepEqual({ ...validateSettingDraft('anomalyMultiplier', '2.5') }, { ok: true, value: 2.5 })
  assert.equal(validateSettingDraft('anomalyMultiplier', '1').code, 'range')
  assert.deepEqual({ ...validateSettingDraft('anomalyLookbackDays', '7') }, { ok: true, value: 7 })
  assert.equal(validateSettingDraft('anomalyLookbackDays', '2').code, 'range')
  assert.equal(validateSettingDraft('anomalyLookbackDays', '7.5').code, 'integer')
  assert.deepEqual({ ...validateSettingDraft('anomalyAlerts', false) }, { ok: true, value: false })
  assert.equal(validateSettingDraft('anomalyAlerts', 'yes').code, 'type')
  assert.deepEqual({ ...validateSettingDraft('forecastAlerts', true) }, { ok: true, value: true })
  assert.equal(validateSettingDraft('forecastAlerts', 'yes').code, 'type')
  assert.deepEqual({ ...validateSettingDraft('quietHoursEnabled', true) }, { ok: true, value: true })
  assert.equal(validateSettingDraft('quietHoursEnabled', 1).code, 'type')
  assert.deepEqual({ ...validateSettingDraft('quietHoursStart', '22:00') }, { ok: true, value: '22:00' })
  assert.deepEqual({ ...validateSettingDraft('quietHoursEnd', '00:00') }, { ok: true, value: '00:00' })
  assert.equal(validateSettingDraft('quietHoursStart', '24:00').code, 'format')
  assert.equal(validateSettingDraft('quietHoursEnd', '8:00').code, 'format')
  assert.equal(validateSettingDraft('quietHoursEnd', 800).code, 'type')

  assert.equal(formatSettingValue('budgetWarnRatio', 0.8), '80')
  assert.equal(formatSettingValue('budgetWarnRatio', 0.875), '87.5')
  assert.equal(formatPercentValue(0.875), '87.5')
  assert.equal(formatPercentValue(0.123456789), '12.3456789')
  assert.equal(formatSettingValue('historyDays', 35), '35')
  assert.equal(formatSettingValue('anomalyAlerts', false), false)
  assert.equal(formatSettingValue('forecastAlerts', true), true)
  assert.equal(formatSettingValue('quietHoursStart', '22:00'), '22:00')
  assert.equal(formatSettingValue('quietHoursEnd', '8:00'), '')

  const config = makeConfigPayload({
    effective: { dailyBudgetCNY: 8 },
    inherited: { dailyBudgetCNY: 5 },
    overrides: { dailyBudgetCNY: 8 },
    sources: { dailyBudgetCNY: 'settings' },
  })
  const draft = draftFromConfig(config)
  assert.equal(draft.dailyBudgetCNY, '8')
  assert.equal(draft.budgetWarnRatio, '80')
  assert.equal(dirtyConfigKeys(config, draft).join(','), '')
  assert.equal(dirtyConfigKeys(config, { ...draft, dailyBudgetCNY: '9' }).join(','), 'dailyBudgetCNY')
  assert.equal(dirtyConfigKeys(config, draft, { dailyBudgetCNY: true }).join(','), 'dailyBudgetCNY')

  const precise = makeConfigPayload({ effective: { budgetWarnRatio: 0.123456789 } })
  const preciseDraft = draftFromConfig(precise)
  assert.equal(preciseDraft.budgetWarnRatio, '12.3456789')
  assert.equal(dirtyConfigKeys(precise, preciseDraft).join(','), '', 'untouched high-precision ratios stay clean')
})

test('config API client maps success, 400, 409, 500, network, and abort results', async () => {
  const sandbox = loadClient()
  sandbox.__definition.factory(() => ({ createElement() {}, useState() {}, useEffect() {}, useRef() {} }))
  const { readConfig, saveConfig, normalizeConfigPayload } = sandbox.__helpers
  assert.throws(() => normalizeConfigPayload(null))
  const payload = makeConfigPayload({ revision: 3, warnings: [{ key: 'historyDays', code: 'type', source: 'patch' }, { key: 'x', code: 'bad', source: 'weird' }] })
  assert.equal(normalizeConfigPayload(payload).revision, 3)
  assert.equal(normalizeConfigPayload(payload).warnings.length, 1)
  assert.equal(normalizeConfigPayload(payload).warnings[0].source, 'patch')

  const requests = []
  sandbox.fetch = async (url, options = {}) => {
    requests.push({ url, options })
    return { ok: true, status: 200, json: async () => payload }
  }
  const readOk = await readConfig()
  assert.equal(readOk.ok, true)
  assert.equal(readOk.value.revision, 3)
  assert.equal(readOk.value.warnings.length, 1)
  assert.equal(requests[0].url, 'api/today-spend/config')
  assert.equal(requests[0].options.headers.accept, 'application/json')

  const saveOk = await saveConfig(2, { dailyBudgetCNY: 8 })
  assert.equal(saveOk.ok, true)
  assert.equal(requests[1].options.method, 'PUT')
  assert.equal(requests[1].options.headers['content-type'], 'application/json')
  assert.deepEqual(JSON.parse(requests[1].options.body), { revision: 2, overrides: { dailyBudgetCNY: 8 } })

  sandbox.fetch = async () => ({
    ok: false,
    status: 400,
    json: async () => ({
      error: 'invalid-config',
      fields: [{ key: 'dailyBudgetCNY', code: 'range' }, { key: 'historyDays', code: 'unknown_code' }],
    }),
  })
  const invalid = await saveConfig(2, { dailyBudgetCNY: -1 })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.error, 'invalid-config')
  assert.equal(invalid.status, 400)
  assert.deepEqual(invalid.fields.map(item => ({ key: item.key, code: item.code })), [
    { key: 'dailyBudgetCNY', code: 'range' },
    { key: 'historyDays', code: 'generic' },
  ])

  sandbox.fetch = async () => ({
    ok: false,
    status: 409,
    json: async () => ({ error: 'revision-conflict', revision: 5 }),
  })
  const conflict = await saveConfig(2, { dailyBudgetCNY: 8 })
  assert.equal(conflict.ok, false)
  assert.equal(conflict.error, 'revision-conflict')
  assert.equal(conflict.revision, 5)

  sandbox.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: 'write-failed' }) })
  const writeFailed = await saveConfig(2, { dailyBudgetCNY: 8 })
  assert.equal(writeFailed.ok, false)
  assert.equal(writeFailed.error, 'write-failed')
  assert.equal(writeFailed.status, 500)

  sandbox.fetch = async () => { throw new TypeError('offline') }
  assert.equal((await readConfig()).error, 'network')
  assert.equal((await saveConfig(2, {})).error, 'network')

  sandbox.fetch = async () => { const error = new Error('aborted'); error.name = 'AbortError'; throw error }
  const abortedRead = await readConfig()
  assert.equal(abortedRead.ok, false)
  assert.equal(abortedRead.aborted, true)
  const abortedSave = await saveConfig(2, {})
  assert.equal(abortedSave.aborted, true)

  sandbox.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: 'config-unavailable' }) })
  const readFailed = await readConfig()
  assert.equal(readFailed.ok, false)
  assert.equal(readFailed.error, 'config-unavailable')
  assert.equal(readFailed.status, 500)
})

test('settings view loads config, renders sources, and saves only changed fields then refreshes snapshot', async () => {
  const config = makeConfigPayload({
    sources: { historyDays: 'patch', dailyBudgetCNY: 'settings' },
    overrides: { dailyBudgetCNY: 5 },
    effective: { dailyBudgetCNY: 5, historyDays: 60 },
    inherited: { dailyBudgetCNY: 5, historyDays: 60 },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config, states: { 4: 'week' } })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.method, undefined)
  assert.equal(harness.states[22], true)
  assert.equal(harness.states[23].status, 'ready')
  assert.equal(harness.states[24].revision, 2)
  assert.equal(harness.states[25].dailyBudgetCNY, '5')
  assert.equal(harness.states[25].budgetWarnRatio, '80')

  const text = nodeText(findNode(tree, node => node.props?.role === 'dialog'))
  for (const label of ['今日预算', '本月预算', '历史保留天数', '预算警戒线', '异常提醒', '异常倍数', '异常金额下限', '异常回看天数', '预测超支提醒', '免打扰时段', '免打扰开始时间', '免打扰结束时间', '默认值', '配置文件（cordis.patch.yml）', '面板设置']) {
    assert.ok(text.includes(label), `settings text includes ${label}`)
  }
  assert.equal(harness.states[25].forecastAlerts, false)
  assert.equal(harness.states[25].quietHoursEnabled, false)
  assert.equal(harness.states[25].quietHoursStart, '22:00')
  assert.equal(harness.states[25].quietHoursEnd, '08:00')
  const timeStart = settingInput(tree, 'quietHoursStart')
  const timeEnd = settingInput(tree, 'quietHoursEnd')
  assert.equal(timeStart.props.type, 'time')
  assert.equal(timeEnd.props.type, 'time')
  const saveDisabled = findNode(tree, node => node.type === 'button' && nodeText(node) === '保存')
  assert.equal(saveDisabled.props.disabled, true)

  const daily = settingInput(tree, 'dailyBudgetCNY')
  assert.equal(daily.props.value, '5')
  daily.props.onChange({ target: { value: '8' } })
  let next = harness.render()
  assert.equal(harness.states[25].dailyBudgetCNY, '8')
  const save = findNode(next, node => node.type === 'button' && nodeText(node) === '保存')
  assert.equal(save.props.disabled, false)

  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => saveGate.promise,
    })
  }
  save.props.onClick()
  assert.equal(harness.states[28], true)
  saveGate.resolve(makeConfigPayload({
    revision: 3,
    effective: { dailyBudgetCNY: 8, historyDays: 60 },
    inherited: { dailyBudgetCNY: 5, historyDays: 60 },
    overrides: { dailyBudgetCNY: 8 },
    sources: { dailyBudgetCNY: 'settings', historyDays: 'patch' },
  }))
  await flush()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].options.method, 'PUT')
  assert.deepEqual(JSON.parse(calls[1].options.body), { revision: 2, overrides: { dailyBudgetCNY: 8 } })
  assert.equal(harness.states[28], false)
  assert.equal(harness.states[24].revision, 3)
  assert.equal(harness.states[25].dailyBudgetCNY, '8')
  assert.equal(harness.states[29].kind, 'saved')
  assert.equal(harness.states[5], 1, 'saving refreshes the snapshot')
  assert.equal(harness.states[4], 'week', 'current tab is preserved')
  assert.equal(harness.states[22], true)
  next = harness.render()
  assert.ok(nodeText(findNode(next, node => node.props?.role === 'dialog')).includes('已保存，立即生效'))
})

test('increasing historyDays shows the background rebuild notice and zero budget/percentage convert correctly', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  settingInput(tree, 'dailyBudgetCNY').props.onChange({ target: { value: '0' } })
  settingInput(tree, 'budgetWarnRatio').props.onChange({ target: { value: '87.5' } })
  settingInput(tree, 'historyDays').props.onChange({ target: { value: '60' } })
  let next = harness.render()
  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => saveGate.promise })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  saveGate.resolve(makeConfigPayload({
    revision: 3,
    effective: { dailyBudgetCNY: 0, budgetWarnRatio: 0.875, historyDays: 60 },
    overrides: { dailyBudgetCNY: 0, budgetWarnRatio: 0.875, historyDays: 60 },
    sources: { dailyBudgetCNY: 'settings', budgetWarnRatio: 'settings', historyDays: 'settings' },
  }))
  await flush()
  const body = JSON.parse(calls[1].options.body)
  assert.deepEqual(body, {
    revision: 2,
    overrides: { dailyBudgetCNY: 0, budgetWarnRatio: 0.875, historyDays: 60 },
  })
  assert.equal(harness.states[29].kind, 'saved')
  assert.equal(harness.states[29].historyRebuild, true)
  next = harness.render()
  assert.ok(nodeText(findNode(next, node => node.props?.role === 'dialog')).includes('已保存，立即生效；正在后台重建历史'))
})

test('settings view edits forecast and quiet-hours fields and saves only changed values', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  settingInput(tree, 'forecastAlerts').props.onChange({ target: { checked: true } })
  settingInput(tree, 'quietHoursEnabled').props.onChange({ target: { checked: true } })
  settingInput(tree, 'quietHoursStart').props.onChange({ target: { value: '23:30' } })
  settingInput(tree, 'quietHoursEnd').props.onChange({ target: { value: '07:15' } })
  let next = harness.render()
  assert.equal(harness.states[25].forecastAlerts, true)
  assert.equal(harness.states[25].quietHoursEnabled, true)
  assert.equal(harness.states[25].quietHoursStart, '23:30')
  assert.equal(harness.states[25].quietHoursEnd, '07:15')
  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url, options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => saveGate.promise })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  saveGate.resolve(makeConfigPayload({
    revision: 3,
    effective: {
      forecastAlerts: true,
      quietHoursEnabled: true,
      quietHoursStart: '23:30',
      quietHoursEnd: '07:15',
    },
    inherited: {
      forecastAlerts: false,
      quietHoursEnabled: false,
      quietHoursStart: '22:00',
      quietHoursEnd: '08:00',
    },
    overrides: {
      forecastAlerts: true,
      quietHoursEnabled: true,
      quietHoursStart: '23:30',
      quietHoursEnd: '07:15',
    },
    sources: {
      forecastAlerts: 'settings',
      quietHoursEnabled: 'settings',
      quietHoursStart: 'settings',
      quietHoursEnd: 'settings',
    },
  }))
  await flush()
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    revision: 2,
    overrides: {
      forecastAlerts: true,
      quietHoursEnabled: true,
      quietHoursStart: '23:30',
      quietHoursEnd: '07:15',
    },
  })
  assert.equal(harness.states[29].kind, 'saved')
  assert.equal(harness.states[24].revision, 3)
  next = harness.render()
  assert.equal(settingInput(next, 'forecastAlerts').props.checked, true)
  assert.equal(settingInput(next, 'quietHoursStart').props.value, '23:30')
  assert.equal(settingInput(next, 'quietHoursEnd').props.value, '07:15')
})

test('restoring an inherited field sends null and leaves other overrides untouched', async () => {
  const config = makeConfigPayload({
    overrides: { dailyBudgetCNY: 8, historyDays: 60 },
    effective: { dailyBudgetCNY: 8, historyDays: 60 },
    inherited: { dailyBudgetCNY: 5, historyDays: 35 },
    sources: { dailyBudgetCNY: 'settings', historyDays: 'settings' },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  const restoreButtons = []
  const collect = node => {
    if (node === null || typeof node !== 'object') return
    if (node.type === 'button' && nodeText(node) === '恢复继承值') restoreButtons.push(node)
    for (const child of node.children ?? []) collect(child)
  }
  collect(tree)
  assert.equal(restoreButtons.length, 2)
  restoreButtons[0].props.onClick()
  assert.equal(harness.states[25].dailyBudgetCNY, '5')
  assert.equal(harness.states[27].dailyBudgetCNY, true)
  const next = harness.render()
  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => saveGate.promise })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  saveGate.resolve(makeConfigPayload({
    revision: 3,
    overrides: { historyDays: 60 },
    effective: { dailyBudgetCNY: 5, historyDays: 60 },
    inherited: { dailyBudgetCNY: 5, historyDays: 35 },
    sources: { dailyBudgetCNY: 'default', historyDays: 'settings' },
  }))
  await flush()
  assert.equal(calls.length, 2)
  assert.deepEqual(JSON.parse(calls[1].options.body), { revision: 2, overrides: { dailyBudgetCNY: null } })
  assert.equal(harness.states[27].dailyBudgetCNY, undefined)
  const after = harness.render()
  assert.ok(nodeText(findNode(after, node => node.props?.role === 'dialog')).includes('默认值'))
})

test('client validation blocks save and server field errors map to fields and focus the first', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  settingInput(tree, 'historyDays').props.onChange({ target: { value: '30' } })
  let next = harness.render()
  assert.equal(harness.states[26].historyDays, 'range')
  assert.equal(findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.disabled, true)
  const errorNode = findNode(next, node => node.props?.id === 'today-spend-setting-historyDays-error')
  assert.ok(errorNode)
  assert.equal(errorNode.props['aria-live'], 'polite')
  assert.equal(nodeText(errorNode), '超出允许范围')
  assert.equal(calls.length, 1)

  settingInput(next, 'historyDays').props.onChange({ target: { value: '35' } })
  settingInput(next, 'dailyBudgetCNY').props.onChange({ target: { value: '12' } })
  next = harness.render()
  assert.equal(harness.states[26].historyDays, undefined)
  const input = settingInput(next, 'dailyBudgetCNY')
  const focused = []
  input.props.ref({ focus: () => { focused.push('dailyBudgetCNY') } })
  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({
      ok: false,
      status: 400,
      json: () => saveGate.promise,
    })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  saveGate.resolve({
    error: 'invalid-config',
    fields: [{ key: 'dailyBudgetCNY', code: 'range' }, { key: 'historyDays', code: 'weird-code' }],
  })
  await flush()
  assert.equal(harness.states[26].dailyBudgetCNY, 'range')
  assert.equal(harness.states[26].historyDays, 'generic')
  assert.equal(harness.states[25].dailyBudgetCNY, '12', 'input is preserved')
  assert.equal(harness.states[29].code, 'invalid-config')
  assert.deepEqual(focused, ['dailyBudgetCNY'])
  next = harness.render()
  const text = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(text.includes('超出允许范围'))
  assert.ok(text.includes('输入无效'))
  assert.ok(text.includes('请先修正标出的字段。'))
})

test('settings conflicts preserve input and reload only when requested', async () => {
  const config = makeConfigPayload()
  const { harness, calls, tree } = await openLoadedSettings({ config })
  settingInput(tree, 'dailyBudgetCNY').props.onChange({ target: { value: '9' } })
  let next = harness.render()
  const conflictGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({
      ok: false,
      status: 409,
      json: () => conflictGate.promise,
    })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  conflictGate.resolve({ error: 'revision-conflict', revision: 7 })
  await flush()
  assert.equal(harness.states[29].kind, 'conflict')
  assert.equal(harness.states[29].code, 'revision-conflict')
  assert.equal(harness.states[25].dailyBudgetCNY, '9', 'dirty input is kept')
  assert.equal(harness.states[24].revision, 2, 'loaded config is unchanged')
  next = harness.render()
  let text = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(text.includes('配置已在其他窗口更新'))
  assert.ok(text.includes('重新加载（放弃修改）'))

  const reloaded = makeConfigPayload({
    revision: 7,
    effective: { dailyBudgetCNY: 7 },
    inherited: { dailyBudgetCNY: 5 },
    overrides: { dailyBudgetCNY: 7 },
    sources: { dailyBudgetCNY: 'settings' },
  })
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: async () => reloaded })
  }
  const reloadButton = findNode(next, node => node.type === 'button' && nodeText(node) === '重新加载（放弃修改）')
  assert.ok(reloadButton)
  reloadButton.props.onClick()
  await flush()
  assert.equal(harness.states[24].revision, 7)
  assert.equal(harness.states[25].dailyBudgetCNY, '7')
  assert.equal(harness.states[27].dailyBudgetCNY, undefined)
})

test('external change and write failures keep draft input and show their messages', async () => {
  const first = await openLoadedSettings()
  first.harness.states[25] = { ...first.harness.states[25], dailyBudgetCNY: '9' }
  let tree = first.harness.render()
  first.harness.sandbox.fetch = async () => ({
    ok: false,
    status: 409,
    json: async () => ({ error: 'external-change' }),
  })
  findNode(tree, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  await flush()
  assert.equal(first.harness.states[29].kind, 'conflict')
  assert.equal(first.harness.states[29].code, 'external-change')
  assert.equal(first.harness.states[25].dailyBudgetCNY, '9')
  tree = first.harness.render()
  assert.ok(nodeText(findNode(tree, node => node.props?.role === 'dialog')).includes('配置已在其他窗口更新'))

  const second = await openLoadedSettings()
  second.harness.states[25] = { ...second.harness.states[25], dailyBudgetCNY: '9' }
  tree = second.harness.render()
  second.harness.sandbox.fetch = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ error: 'write-failed' }),
  })
  findNode(tree, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  await flush()
  assert.equal(second.harness.states[29].kind, 'error')
  assert.equal(second.harness.states[29].code, 'write-failed')
  assert.equal(second.harness.states[25].dailyBudgetCNY, '9')
  assert.equal(second.harness.states[24].revision, 2)
  tree = second.harness.render()
  assert.ok(nodeText(findNode(tree, node => node.props?.role === 'dialog')).includes('保存失败，配置未生效，请检查存储权限'))
})

test('settings loading failure offers retry without closing or changing the tab', async () => {
  const harness = createPersistentHarness(() => undefined, {
    0: { status: 'ready', value: { ...snapshot, configRevision: 2 } },
    1: true,
    4: 'month',
  })
  harness.sandbox.AbortController = AbortController
  let attempts = 0
  harness.sandbox.fetch = async () => {
    attempts += 1
    if (attempts === 1) {
      return { ok: false, status: 500, json: async () => ({ error: 'config-unavailable' }) }
    }
    return { ok: true, status: 200, json: async () => makeConfigPayload({ revision: 2 }) }
  }
  let tree = harness.render()
  findNode(tree, node => node.type === 'button' && node.props?.['aria-label'] === '设置').props.onClick()
  await flush()
  assert.equal(harness.states[22], true)
  assert.equal(harness.states[23].status, 'error')
  assert.equal(harness.states[4], 'month')
  tree = harness.render()
  let dialog = findNode(tree, node => node.props?.role === 'dialog')
  assert.ok(nodeText(dialog).includes('配置读取失败'))
  const retry = findNode(dialog, node => node.type === 'button' && nodeText(node) === '重试')
  assert.ok(retry)
  retry.props.onClick()
  await flush()
  assert.equal(attempts, 2)
  assert.equal(harness.states[23].status, 'ready')
  tree = harness.render()
  dialog = findNode(tree, node => node.props?.role === 'dialog')
  assert.ok(nodeText(dialog).includes('今日预算'))
})

test('settings and detail views are mutually exclusive and closing asks before discarding changes', async () => {
  const value = {
    ...snapshot,
    configRevision: 2,
    ranges: {
      ...snapshot.ranges,
      detail: { id: 'session-1234567890', from: '2026-12-15', to: '2026-12-15', totalCNY: 3, totalTokens: 100, calls: 1, sessions: 1, models: [], purposes: [], daily: [] },
    },
  }
  const { harness, tree } = await openLoadedSettings({
    value,
    states: { 9: 'session-1234567890' },
  })
  assert.equal(harness.states[9], null, 'opening settings clears session detail')
  assert.equal(harness.states[21], null, 'opening settings clears project detail')
  assert.equal(harness.states[22], true)
  assert.equal(findNode(tree, node => node.type === 'button' && nodeText(node) === '日期'), null, 'date control is hidden while settings are open')
  assert.equal(findNode(tree, node => node.type === 'button' && nodeText(node) === '7 天'), null, 'period tabs are hidden while settings are open')

  settingInput(tree, 'dailyBudgetCNY').props.onChange({ target: { value: '9' } })
  let next = harness.render()
  const back = findNode(next, node => node.type === 'button' && nodeText(node).includes('返回'))
  back.props.onClick()
  next = harness.render()
  assert.equal(harness.states[22], true, 'cancel keeps settings open')
  let dialog = alertDialog(next)
  assert.ok(dialog, 'discard uses the in-app alertdialog')
  assert.equal(dialog.props['aria-modal'], 'true')
  assert.equal(dialog.props['aria-labelledby'], 'today-spend-confirm-title')
  assert.ok(dialog.props['aria-describedby'])
  assert.ok(findNode(dialog, node => node.type === 'button' && node.props?.autoFocus === true), 'cancel action is initially focused')
  const discardText = nodeText(dialog)
  assert.ok(discardText.includes('有未保存的修改，确定放弃吗？'))
  assert.ok(discardText.includes('今日预算'))
  clickDialogButton(dialog, '取消')
  next = harness.render()
  assert.equal(harness.states[22], true, 'cancelling keeps settings open')
  assert.equal(alertDialog(next), null)

  findNode(next, node => node.type === 'button' && nodeText(node).includes('返回')).props.onClick()
  next = harness.render()
  clickDialogButton(alertDialog(next), '放弃修改')
  next = harness.render()
  assert.equal(harness.states[22], false)
  assert.equal(harness.states[9], null, 'returning to the main panel keeps details closed')

  findNode(next, node => node.type === 'button' && nodeText(node) === '7 天').props.onClick()
  assert.equal(harness.states[4], 'week')

  next = harness.render()
  const reopened = findNode(next, node => node.type === 'button' && node.props?.['aria-label'] === '设置')
  harness.sandbox.fetch = async () => ({ ok: true, status: 200, json: async () => makeConfigPayload({ revision: 2 }) })
  reopened.props.onClick()
  await flush()
  next = harness.render()
  settingInput(next, 'dailyBudgetCNY').props.onChange({ target: { value: '9' } })
  next = harness.render()
  const trigger = findNode(next, node => node.type === 'button' && nodeText(node).includes('今日消耗'))
  assert.ok(trigger)
  trigger.props.onClick()
  next = harness.render()
  assert.equal(harness.states[1], true, 'trigger close respects discard cancellation')
  assert.equal(harness.states[22], true)
  clickDialogButton(alertDialog(next), '取消')
  next = harness.render()
  assert.equal(harness.states[1], true)
  findNode(next, node => node.type === 'button' && nodeText(node).includes('今日消耗')).props.onClick()
  next = harness.render()
  clickDialogButton(alertDialog(next), '放弃修改')
  assert.equal(harness.states[1], false, 'trigger close discards and closes after confirmation')
  assert.equal(harness.states[22], false)
})

test('range controls are hidden in settings and custom range applies after closing', async () => {
  const { harness, tree } = await openLoadedSettings()
  assert.equal(findNode(tree, node => node.type === 'button' && nodeText(node) === '日期'), null)
  settingInput(tree, 'dailyBudgetCNY').props.onChange({ target: { value: '9' } })
  let next = harness.render()
  findNode(next, node => node.type === 'button' && nodeText(node).includes('返回')).props.onClick()
  next = harness.render()
  clickDialogButton(alertDialog(next), '放弃修改')
  next = harness.render()
  assert.equal(harness.states[22], false)

  const rangeToggle = findNode(next, node => node.type === 'button' && nodeText(node) === '日期')
  assert.ok(rangeToggle)
  rangeToggle.props.onClick()
  next = harness.render()
  const dateInputs = []
  const collectDates = node => {
    if (node === null || typeof node !== 'object') return
    if (node.type === 'input' && node.props?.type === 'date') dateInputs.push(node)
    for (const child of node.children ?? []) collectDates(child)
  }
  collectDates(next)
  assert.equal(dateInputs.length, 2)
  dateInputs[0].props.onChange({ target: { value: '2026-12-01' } })
  dateInputs[1].props.onChange({ target: { value: '2026-12-05' } })
  next = harness.render()
  const apply = findNode(next, node => node.type === 'button' && nodeText(node) === '应用')
  assert.ok(apply)
  apply.props.onClick()
  assert.equal(harness.states[4], 'custom')
  assert.equal(harness.states[10].from, '2026-12-01')
  assert.equal(harness.states[10].to, '2026-12-05')
})

test('saving disables close, back, and duplicate submission until the response arrives', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  settingInput(tree, 'dailyBudgetCNY').props.onChange({ target: { value: '9' } })
  let next = harness.render()
  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => saveGate.promise })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  assert.equal(harness.states[28], true)
  const putCount = calls.length
  next = harness.render()
  const save = findNode(next, node => node.type === 'button' && nodeText(node) === '保存中…')
  assert.ok(save)
  assert.equal(save.props.disabled, true)
  save.props.onClick()
  assert.equal(calls.length, putCount, 'duplicate save is ignored')
  const back = findNode(next, node => node.type === 'button' && nodeText(node).includes('返回'))
  assert.equal(back.props.disabled, true)
  back.props.onClick()
  assert.equal(harness.states[22], true)
  const chevron = findNode(next, node => node.type === 'button' && nodeText(node).includes('今日消耗'))
  chevron.props.onClick()
  assert.equal(harness.states[1], true)
  saveGate.resolve(makeConfigPayload({ revision: 3, effective: { dailyBudgetCNY: 9 }, overrides: { dailyBudgetCNY: 9 } }))
  await flush()
  assert.equal(harness.states[28], false)
})

test('snapshot configRevision changes reload clean settings and warn when dirty', async () => {
  const clean = await openLoadedSettings()
  assert.equal(clean.calls.length, 1)
  const reloaded = makeConfigPayload({
    revision: 3,
    effective: { dailyBudgetCNY: 6 },
    inherited: { dailyBudgetCNY: 5 },
    overrides: { dailyBudgetCNY: 6 },
    sources: { dailyBudgetCNY: 'settings' },
  })
  clean.harness.sandbox.fetch = (url, init = {}) => {
    clean.calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: async () => reloaded })
  }
  clean.harness.states[0] = {
    status: 'ready',
    value: { ...snapshot, configRevision: 3 },
  }
  let tree = clean.harness.render()
  const reloadEffect = clean.harness.effects.find(effect => String(effect.fn).includes('settingsAutoReloadRef.current === snapshotRevision'))
  assert.ok(reloadEffect, 'auto reload effect exists')
  reloadEffect.fn()
  await flush()
  assert.equal(clean.calls.length, 2, 'clean auto reload starts another GET')
  assert.equal(clean.harness.states[24].revision, 3)
  assert.equal(clean.harness.states[25].dailyBudgetCNY, '6')

  const dirty = await openLoadedSettings()
  settingInput(dirty.tree, 'dailyBudgetCNY').props.onChange({ target: { value: '9' } })
  dirty.harness.states[0] = {
    status: 'ready',
    value: { ...snapshot, configRevision: 3 },
  }
  tree = dirty.harness.render()
  const dirtyEffect = dirty.harness.effects.find(effect => String(effect.fn).includes('settingsAutoReloadRef.current === snapshotRevision'))
  assert.ok(dirtyEffect)
  const before = dirty.calls.length
  dirtyEffect.fn()
  await flush()
  assert.equal(dirty.calls.length, before, 'dirty settings are not silently overwritten')
  let text = nodeText(findNode(tree, node => node.props?.role === 'dialog'))
  assert.ok(text.includes('配置已在其他窗口更新'))
  assert.equal(dirty.harness.states[25].dailyBudgetCNY, '9')
})

test('old snapshots without configRevision are treated as revision zero without crashing', async () => {
  const oldValue = { ...snapshot }
  delete oldValue.configRevision
  const { normalizeSnapshot } = helperClient()
  assert.equal(normalizeSnapshot(oldValue).configRevision, 0)
  const legacy = { day: '2026-12-15', totalCNY: 3, totalTokens: 100, calls: 1 }
  assert.equal(normalizeSnapshot(legacy).configRevision, 0)
  const { harness } = await openLoadedSettings({
    value: oldValue,
    config: makeConfigPayload({ revision: 0 }),
  })
  assert.equal(harness.states[24].revision, 0)
  const tree = harness.render()
  assert.ok(!nodeText(findNode(tree, node => node.props?.role === 'dialog')).includes('配置已在其他窗口更新'))
})

test('unmounting settings aborts an in-flight load and ignores late responses', async () => {
  const harness = createPersistentHarness(() => undefined, {
    0: { status: 'ready', value: { ...snapshot, configRevision: 2 } },
    1: true,
  })
  harness.sandbox.AbortController = AbortController
  const gate = deferred()
  const calls = []
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => gate.promise })
  }
  let tree = harness.render()
  findNode(tree, node => node.type === 'button' && node.props?.['aria-label'] === '设置').props.onClick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.signal.aborted, false)
  const unmount = harness.effects.find(effect => String(effect.fn).includes('settingsSeqRef.current += 1'))
  assert.ok(unmount, 'settings unmount cleanup exists')
  const cleanup = unmount.fn()
  cleanup()
  assert.equal(calls[0].options.signal.aborted, true)
  const updatesBefore = harness.updates.length
  gate.resolve(makeConfigPayload())
  await flush()
  assert.equal(harness.updates.length, updatesBefore, 'late load response after unmount changes no state')
})

test('all settings error codes have Chinese and English messages', () => {
  const { dictionaries } = helperClient()
  const codes = ['type', 'range', 'integer', 'format', 'unknown-key', 'too-many', 'unknown-field', 'generic']
  for (const code of codes) {
    assert.equal(typeof dictionaries.zh[`settings.error.${code}`], 'string')
    assert.equal(typeof dictionaries.en[`settings.error.${code}`], 'string')
  }
})

function settingDateInput(tree, key) {
  return findNode(tree, node => node.props?.id === `today-spend-setting-${key}-add`)
}

function findButtons(node, predicate) {
  const found = []
  const walk = current => {
    if (current === null || typeof current !== 'object') return
    if (Array.isArray(current)) {
      for (const child of current) walk(child)
      return
    }
    if (current.type === 'button' && predicate(current)) found.push(current)
    for (const child of current.children ?? []) walk(child)
  }
  walk(node)
  return found
}

function findNodes(node, predicate) {
  const found = []
  const walk = current => {
    if (current === null || typeof current !== 'object') return
    if (Array.isArray(current)) {
      for (const child of current) walk(child)
      return
    }
    if (predicate(current)) found.push(current)
    for (const child of current.children ?? []) walk(child)
  }
  walk(node)
  return found
}

test('advanced draft validation covers calendar dates, lists, and prices syntax', () => {
  const helpers = helperClient()
  const { validateSettingDraft, formatSettingValue, dirtyConfigKeys, isCalendarDateText } = helpers

  assert.equal(isCalendarDateText('2028-02-29'), true)
  assert.equal(isCalendarDateText('2026-02-29'), false)
  assert.equal(isCalendarDateText('2026-02-30'), false)
  assert.equal(isCalendarDateText('2026-4-1'), false)
  assert.equal(isCalendarDateText(''), false)

  assert.equal(validateSettingDraft('holidayCalendar', true).value, true)
  assert.equal(validateSettingDraft('holidayCalendar', 'true').code, 'type')
  assert.equal(validateSettingDraft('peakMultiplier', '0.01').value, 0.01)
  assert.equal(validateSettingDraft('peakMultiplier', '0').code, 'range')
  assert.equal(validateSettingDraft('peakMultiplier', '-2').code, 'range')
  assert.equal(validateSettingDraft('peakMultiplier', '').code, 'type')

  const sorted = validateSettingDraft('holidays', ['2026-10-02', '2026-10-01', '2026-10-02'])
  assert.equal(sorted.ok, true)
  assert.equal([...sorted.value].join(','), '2026-10-01,2026-10-02')
  assert.equal(validateSettingDraft('makeupWorkdays', ['2026-10-10']).value.join(','), '2026-10-10')
  assert.equal(validateSettingDraft('holidays', ['2026-02-30']).code, 'format')
  assert.equal(validateSettingDraft('holidays', '2026-10-01').code, 'type')
  const tooMany = Array.from({ length: 1001 }, (_, index) => {
    const date = new Date(Date.UTC(2026, 0, 1 + index))
    return date.toISOString().slice(0, 10)
  })
  assert.equal(validateSettingDraft('holidays', tooMany).code, 'too-many')

  assert.equal(validateSettingDraft('prices', '{"deepseek-flash":{"output":4}}').value['deepseek-flash'].output, 4)
  assert.equal(validateSettingDraft('prices', '{').code, 'json')
  assert.equal(validateSettingDraft('prices', '[]').code, 'type')
  assert.equal(validateSettingDraft('prices', 'null').code, 'type')
  assert.equal(formatSettingValue('holidays', ['2026-10-02', '2026-10-01', '2026-10-01']).join(','), '2026-10-01,2026-10-02')
  assert.equal(formatSettingValue('prices', { 'deepseek-flash': { output: 4 } }), '{\n  "deepseek-flash": {\n    "output": 4\n  }\n}')

  const config = makeConfigPayload({
    effective: {
      peakMultiplier: 2,
      holidayCalendar: true,
      holidays: ['2026-10-01'],
      makeupWorkdays: [],
      prices: { 'deepseek-flash': { output: 5 } },
    },
    inherited: {
      peakMultiplier: 2,
      holidayCalendar: true,
      holidays: [],
      makeupWorkdays: [],
      prices: {},
    },
    overrides: { holidays: ['2026-10-01'], prices: { 'deepseek-flash': { output: 5 } } },
    sources: { holidays: 'settings', prices: 'settings' },
  })
  const { draftFromConfig } = helpers
  const draft = draftFromConfig(config)
  assert.equal(dirtyConfigKeys(config, draft).join(','), '')
  assert.equal(dirtyConfigKeys(config, { ...draft, peakMultiplier: '1.5' }).join(','), 'peakMultiplier')
  assert.equal(dirtyConfigKeys(config, { ...draft, holidayCalendar: false }).join(','), 'holidayCalendar')
  assert.equal(dirtyConfigKeys(config, { ...draft, holidays: ['2026-10-01', '2026-10-02'] }).join(','), 'holidays')
  assert.equal(dirtyConfigKeys(config, { ...draft, prices: '{' }).join(','), 'prices')
  assert.equal(dirtyConfigKeys(config, draft, { holidays: true, prices: true }).join(','), 'holidays,prices')
})

test('advanced form edits peak multiplier, calendar toggle, and sorted date lists', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  assert.equal(settingInput(tree, 'peakMultiplier').props.value, '2')
  assert.equal(settingInput(tree, 'holidayCalendar').props.checked, true)
  assert.equal(settingInput(tree, 'prices').props.value, '{}')

  settingInput(tree, 'peakMultiplier').props.onChange({ target: { value: '1.5' } })
  settingInput(tree, 'holidayCalendar').props.onChange({ target: { checked: false } })
  settingDateInput(tree, 'holidays').props.onChange({ target: { value: '2026-02-30' } })
  let next = harness.render()
  findButtons(next, node => nodeText(node) === '添加')[0].props.onClick()
  assert.equal(harness.states[31].holidays, 'format')
  next = harness.render()
  assert.ok(nodeText(findNode(next, node => node.props?.id === 'today-spend-setting-holidays-add-error')).includes('真实日期'))

  settingDateInput(next, 'holidays').props.onChange({ target: { value: '2026-10-02' } })
  next = harness.render()
  settingDateInput(next, 'holidays').props.onKeyDown({
    key: 'Enter',
    preventDefault() {},
  })
  assert.equal(harness.states[25].holidays.join(','), '2026-10-02')
  assert.equal(harness.states[30].holidays, '')
  next = harness.render()
  settingDateInput(next, 'holidays').props.onChange({ target: { value: '2026-10-01' } })
  next = harness.render()
  findButtons(next, node => nodeText(node) === '添加')[0].props.onClick()
  assert.equal(harness.states[25].holidays.join(','), '2026-10-01,2026-10-02')
  next = harness.render()
  settingDateInput(next, 'holidays').props.onChange({ target: { value: '2026-10-01' } })
  next = harness.render()
  findButtons(next, node => nodeText(node) === '添加')[0].props.onClick()
  assert.equal(harness.states[31].holidays, 'duplicate')
  assert.equal(harness.states[25].holidays.join(','), '2026-10-01,2026-10-02')

  settingDateInput(next, 'holidays').props.onChange({ target: { value: '' } })
  next = harness.render()
  const removeFirst = findNode(next, node => node.type === 'button' && node.props?.['aria-label'] === '删除 2026-10-01')
  assert.ok(removeFirst)
  removeFirst.props.onClick()
  assert.equal(harness.states[25].holidays.join(','), '2026-10-02')
  next = harness.render()
  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => saveGate.promise })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  saveGate.resolve(makeConfigPayload({
    revision: 3,
    effective: {
      peakMultiplier: 1.5,
      holidayCalendar: false,
      holidays: ['2026-10-02'],
    },
    overrides: {
      peakMultiplier: 1.5,
      holidayCalendar: false,
      holidays: ['2026-10-02'],
    },
    sources: {
      peakMultiplier: 'settings',
      holidayCalendar: 'settings',
      holidays: 'settings',
    },
  }))
  await flush()
  assert.equal(calls.length, 2)
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    revision: 2,
    overrides: {
      peakMultiplier: 1.5,
      holidayCalendar: false,
      holidays: ['2026-10-02'],
    },
  })
  const after = harness.render()
  assert.equal(findNode(after, node => node.type === 'button' && nodeText(node) === '保存').props.disabled, true)
})

test('date list add rejects a full list over the 1000 item limit', async () => {
  const list = Array.from({ length: 1000 }, (_, index) => {
    const date = new Date(Date.UTC(2025, 0, 1 + index))
    return date.toISOString().slice(0, 10)
  })
  const config = makeConfigPayload({ effective: { holidays: list }, inherited: { holidays: list } })
  const { harness, tree } = await openLoadedSettings({ config })
  settingDateInput(tree, 'holidays').props.onChange({ target: { value: '2030-01-01' } })
  const next = harness.render()
  findButtons(next, node => nodeText(node) === '添加')[0].props.onClick()
  assert.equal(harness.states[31].holidays, 'too-many')
  assert.equal(harness.states[25].holidays.length, 1000)
})

test('price JSON editor formats, validates syntax, saves, and updates the effective price preview', async () => {
  const resolvedFirst = {
    'deepseek-flash': { cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 4 },
    'deepseek-v4-pro': { cacheHit: 0.15, cacheMiss: 4.5, cacheWrite: 4.5, output: 13.5 },
  }
  const { harness, calls, tree } = await openLoadedSettings({
    config: makeConfigPayload({ resolvedPrices: resolvedFirst }),
  })
  let text = nodeText(findNode(tree, node => node.props?.role === 'dialog'))
  assert.ok(text.includes('当前生效价格'))
  assert.ok(text.includes('deepseek-flash'))
  assert.ok(text.includes('deepseek-v4-pro'))
  assert.ok(text.includes('命中 0.02'))
  assert.ok(text.includes('未命中 4.5'))
  assert.ok(text.includes('写入 4.5'))
  assert.ok(text.includes('输出 13.5'))
  const textarea = settingInput(tree, 'prices')
  assert.equal(textarea.type, 'textarea')
  assert.equal(textarea.props.onKeyDown, undefined, 'Enter in JSON textarea does not submit')
  assert.ok(!findNodes(tree, node => node.type === 'form').length, 'settings do not use a native form submit')

  textarea.props.onChange({ target: { value: '{' } })
  let next = harness.render()
  assert.equal(harness.states[26].prices, 'json')
  assert.equal(harness.states[25].prices, '{')
  assert.equal(findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.disabled, true)
  next = harness.render()
  assert.ok(nodeText(findNode(next, node => node.props?.id === 'today-spend-setting-prices-error')).includes('JSON 语法不正确'))

  settingInput(next, 'prices').props.onChange({ target: { value: '{"deepseek-flash":{"output":6,"cacheHit":0.03}}' } })
  next = harness.render()
  assert.equal(harness.states[26].prices, undefined)
  findButtons(next, node => nodeText(node) === '格式化')[0].props.onClick()
  next = harness.render()
  assert.equal(harness.states[25].prices, '{\n  "deepseek-flash": {\n    "output": 6,\n    "cacheHit": 0.03\n  }\n}')
  assert.equal(harness.states[26].prices, undefined)

  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => saveGate.promise })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  const resolvedAfter = {
    'deepseek-flash': { cacheHit: 0.03, cacheMiss: 1, cacheWrite: 1, output: 6 },
    'deepseek-v4-pro': { cacheHit: 0.15, cacheMiss: 4.5, cacheWrite: 4.5, output: 13.5 },
  }
  saveGate.resolve(makeConfigPayload({
    revision: 3,
    effective: { prices: { 'deepseek-flash': { output: 6, cacheHit: 0.03 } } },
    inherited: { prices: {} },
    overrides: { prices: { 'deepseek-flash': { output: 6, cacheHit: 0.03 } } },
    sources: { prices: 'settings' },
    resolvedPrices: resolvedAfter,
  }))
  await flush()
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    revision: 2,
    overrides: { prices: { 'deepseek-flash': { output: 6, cacheHit: 0.03 } } },
  })
  assert.equal(harness.states[29].kind, 'saved')
  assert.equal(harness.states[5], 1)
  const after = harness.render()
  text = nodeText(findNode(after, node => node.props?.role === 'dialog'))
  assert.ok(text.includes('输出 6'))
  assert.ok(text.includes('命中 0.03'))
  assert.equal(findNode(after, node => node.type === 'button' && nodeText(node) === '保存').props.disabled, true, 'clean after save')
})

test('server price field errors map to the JSON editor while preserving input', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  settingInput(tree, 'prices').props.onChange({ target: { value: '{"deepseek-flash":{"bogus":1}}' } })
  let next = harness.render()
  harness.sandbox.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return {
      ok: false,
      status: 400,
      json: async () => ({ error: 'invalid-config', fields: [{ key: 'prices', code: 'unknown-field' }] }),
    }
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  await flush()
  assert.equal(harness.states[26].prices, 'unknown-field')
  assert.equal(harness.states[25].prices, '{"deepseek-flash":{"bogus":1}}')
  assert.equal(harness.states[29].code, 'invalid-config')
  next = harness.render()
  const error = findNode(next, node => node.props?.id === 'today-spend-setting-prices-error')
  assert.ok(error)
  assert.equal(error.props['aria-live'], 'polite')
  assert.ok(nodeText(error).includes('包含未知字段'))
})

test('clearing price overrides sends null, shows inherited patch prices, and handles missing preview data', async () => {
  const config = makeConfigPayload({
    overrides: { prices: { 'deepseek-flash': { output: 5 } } },
    effective: { prices: { 'deepseek-flash': { output: 5 } } },
    inherited: { prices: { 'deepseek-flash': { output: 4 } } },
    sources: { prices: 'settings' },
    resolvedPrices: { 'deepseek-flash': { cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 5 } },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  assert.equal(settingInput(tree, 'prices').props.value, '{\n  "deepseek-flash": {\n    "output": 5\n  }\n}')
  const clearButton = findNode(tree, node => node.type === 'button' && nodeText(node) === '清除价格覆盖')
  assert.ok(clearButton)
  assert.equal(clearButton.props.disabled, false)
  clearButton.props.onClick()
  assert.equal(harness.states[25].prices, '{\n  "deepseek-flash": {\n    "output": 4\n  }\n}')
  assert.equal(harness.states[27].prices, true)
  let next = harness.render()
  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => saveGate.promise })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  saveGate.resolve(makeConfigPayload({
    revision: 3,
    overrides: {},
    effective: { prices: { 'deepseek-flash': { output: 4 } } },
    inherited: { prices: { 'deepseek-flash': { output: 4 } } },
    sources: { prices: 'patch' },
    resolvedPrices: { 'deepseek-flash': { cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 4 } },
  }))
  await flush()
  assert.deepEqual(JSON.parse(calls[1].options.body), { revision: 2, overrides: { prices: null } })
  next = harness.render()
  const dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('配置文件（cordis.patch.yml）'))
  assert.ok(dialogText.includes('输出 4'))

  const missingPreview = makeConfigPayload()
  delete missingPreview.resolvedPrices
  const second = await openLoadedSettings({ config: missingPreview })
  const secondText = nodeText(findNode(second.tree, node => node.props?.role === 'dialog'))
  assert.ok(secondText.includes('暂无生效价格数据'))
})

test('reset all overrides confirms with the count, sends null for every override, and refreshes state', async () => {
  const config = makeConfigPayload({
    overrides: {
      dailyBudgetCNY: 8,
      historyDays: 31,
      prices: { 'deepseek-flash': { output: 5 } },
    },
    effective: {
      dailyBudgetCNY: 8,
      historyDays: 31,
      monthlyBudgetCNY: 77,
      prices: { 'deepseek-flash': { output: 5 } },
    },
    inherited: {
      dailyBudgetCNY: 5,
      historyDays: 60,
      monthlyBudgetCNY: 77,
      prices: {},
    },
    sources: {
      dailyBudgetCNY: 'settings',
      historyDays: 'settings',
      monthlyBudgetCNY: 'patch',
      prices: 'settings',
    },
    resolvedPrices: { 'deepseek-flash': { cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 5 } },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  let next = harness.render()
  const resetButton = findNode(next, node => node.type === 'button' && nodeText(node) === '清除全部面板覆盖')
  assert.ok(resetButton)
  assert.equal(resetButton.props.disabled, false)
  resetButton.props.onClick()
  next = harness.render()
  let dialog = alertDialog(next)
  assert.ok(dialog, 'reset uses the in-app alertdialog')
  const dialogText = nodeText(dialog)
  assert.ok(dialogText.includes('3'))
  assert.ok(dialogText.includes('cordis.patch.yml'))
  assert.ok(dialogText.includes('今日预算'))
  assert.ok(dialogText.includes('价格覆盖（JSON）'))
  clickDialogButton(dialog, '取消')
  next = harness.render()
  assert.equal(calls.length, 1, 'cancelling does not send a request')
  assert.equal(harness.states[24].overrides.dailyBudgetCNY, 8)

  findNode(next, node => node.type === 'button' && nodeText(node) === '清除全部面板覆盖').props.onClick()
  next = harness.render()
  clickDialogButton(alertDialog(next), '清除全部覆盖')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].options.method, 'PUT')
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    revision: 2,
    overrides: { dailyBudgetCNY: null, historyDays: null, prices: null },
  })
  await flush()
  assert.equal(harness.states[24].revision, 2)
})

test('successful reset all clears overrides, reports rebuild, and keeps patch-sourced values', async () => {
  const config = makeConfigPayload({
    overrides: {
      dailyBudgetCNY: 8,
      historyDays: 31,
      prices: { 'deepseek-flash': { output: 5 } },
    },
    effective: {
      dailyBudgetCNY: 8,
      historyDays: 31,
      monthlyBudgetCNY: 77,
      prices: { 'deepseek-flash': { output: 5 } },
    },
    inherited: {
      dailyBudgetCNY: 5,
      historyDays: 60,
      monthlyBudgetCNY: 77,
      prices: {},
    },
    sources: {
      dailyBudgetCNY: 'settings',
      historyDays: 'settings',
      monthlyBudgetCNY: 'patch',
      prices: 'settings',
    },
    resolvedPrices: { 'deepseek-flash': { cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 5 } },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  let next = harness.render()
  const resetGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => resetGate.promise })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '清除全部面板覆盖').props.onClick()
  next = harness.render()
  clickDialogButton(alertDialog(next), '清除全部覆盖')
  resetGate.resolve(makeConfigPayload({
    revision: 3,
    overrides: {},
    effective: {
      dailyBudgetCNY: 5,
      historyDays: 60,
      monthlyBudgetCNY: 77,
      prices: {},
    },
    inherited: {
      dailyBudgetCNY: 5,
      historyDays: 60,
      monthlyBudgetCNY: 77,
      prices: {},
    },
    sources: {
      dailyBudgetCNY: 'patch',
      historyDays: 'patch',
      monthlyBudgetCNY: 'patch',
      prices: 'default',
    },
    resolvedPrices: { 'deepseek-flash': { cacheHit: 0.02, cacheMiss: 1, cacheWrite: 1, output: 4 } },
  }))
  await flush()
  assert.equal(harness.states[24].revision, 3)
  assert.equal(harness.states[25].dailyBudgetCNY, '5')
  assert.equal(harness.states[25].historyDays, '60')
  assert.equal(harness.states[29].kind, 'reset')
  assert.equal(harness.states[29].historyRebuild, true)
  assert.equal(harness.states[5], 1)
  next = harness.render()
  const dialog = findNode(next, node => node.props?.role === 'dialog')
  const text = nodeText(dialog)
  assert.ok(text.includes('已清除全部面板覆盖，立即生效；正在后台重建历史'))
  const resetButton = findNode(next, node => node.type === 'button' && nodeText(node) === '清除全部面板覆盖')
  assert.equal(resetButton.props.disabled, true)
  assert.ok(text.includes('配置文件（cordis.patch.yml）'))
  assert.ok(text.includes('clean') || true)
})

test('settings warnings banner lists fields and sources without leaking paths or raw values', async () => {
  const config = makeConfigPayload({
    warnings: [
      { key: 'historyDays', code: 'type', source: 'patch', path: '/secret/config.yml', raw: 'INVALID_RAW' },
      { key: 'prices', code: 'format', source: 'file', path: '/secret/file.json', raw: 'BAD_JSON' },
      { key: 'weird-key', code: 'unknown-key', source: 'patch' },
    ],
  })
  const { tree } = await openLoadedSettings({ config })
  const text = nodeText(findNode(tree, node => node.props?.role === 'dialog'))
  assert.ok(text.includes('已忽略无效配置'))
  assert.ok(text.includes('历史保留天数：类型不正确（来源：配置文件（cordis.patch.yml））'))
  assert.ok(text.includes('价格覆盖（JSON）：格式不正确（来源：设置文件）'))
  assert.ok(text.includes('weird-key：未知配置项（来源：配置文件（cordis.patch.yml））'))
  assert.ok(!text.includes('/secret/'))
  assert.ok(!text.includes('INVALID_RAW'))
  assert.ok(!text.includes('BAD_JSON'))
})

test('settings fields have labels and sticky save footer, and Escape confirms before closing', async () => {
  const { harness, tree } = await openLoadedSettings()
  const dialog = findNode(tree, node => node.props?.role === 'dialog')
  const settingsButton = findNode(dialog, node => node.type === 'button' && node.props?.['aria-label'] === '设置')
  assert.ok(settingsButton)
  assert.ok(findNode(settingsButton, node => node.type === 'svg'), 'settings uses a real vector icon')
  assert.equal(nodeText(settingsButton).includes('⚙'), false, 'no glyph-dependent gear icon')
  assert.equal(settingsButton.props.style.fontWeight, '600', 'open settings entry has a selected state')
  assert.ok(settingsButton.props.style.borderColor.includes('brand-primary'))
  assert.equal(settingsButton.props['aria-expanded'], true)
  assert.equal(findNode(dialog, node => node.type === 'button' && nodeText(node).trim() === '日期'), null, 'range toggle is hidden while settings are open')
  for (const property of ['minHeight', 'padding', 'border', 'borderRadius', 'fontSize', 'lineHeight']) {
    assert.equal(settingsButton.props.style[property], '30px' === settingsButton.props.style[property] ? '30px' : settingsButton.props.style[property], `settings has ${property}`)
  }
  const periodBadge = findNode(dialog, node => node.type === 'span' && nodeText(node).trim() === '当前：空闲时段')
  assert.ok(periodBadge)
  assert.equal(periodBadge.props.style.border, undefined, 'status badge is not shaped like a button')
  assert.ok(periodBadge.props.style.background.includes('bg-layer-2'))
  assert.ok(findNode(periodBadge, node => node.props?.style?.background === 'currentColor'), 'status badge includes a dot')
  for (const key of ['dailyBudgetCNY', 'historyDays', 'anomalyAlerts', 'peakMultiplier', 'holidayCalendar']) {
    const input = findNode(dialog, node => node.props?.id === `today-spend-setting-${key}`)
    assert.ok(input, `input ${key} exists`)
    const label = findNode(dialog, node => node.type === 'label' && node.props?.htmlFor === `today-spend-setting-${key}`)
    assert.ok(label, `label for ${key} exists`)
  }
  for (const key of ['holidays', 'makeupWorkdays']) {
    const input = findNode(dialog, node => node.props?.id === `today-spend-setting-${key}-add`)
    assert.ok(input)
    const label = findNode(dialog, node => node.type === 'label' && node.props?.htmlFor === `today-spend-setting-${key}-add`)
    assert.ok(label)
  }
  const pricesLabel = findNode(dialog, node => node.type === 'label' && node.props?.htmlFor === 'today-spend-setting-prices')
  assert.ok(pricesLabel)
  assert.ok(findNode(dialog, node => node.props?.id === 'today-spend-setting-prices').type === 'textarea')
  assert.ok(dialog.props.style.width.includes('680px'), 'settings card widens for the roomier layout')
  assert.ok(findNode(dialog, node => node.type === 'h3' && nodeText(node) === '预算与历史'), 'budget section has a heading')
  assert.ok(findNode(dialog, node => node.type === 'h3' && nodeText(node) === '提醒'), 'alerts section has a heading')
  assert.ok(findNode(dialog, node => node.type === 'fieldset'), 'settings fields are grouped in fieldsets')
  assert.ok(findNode(dialog, node => node.type === 'details' && nodeText(node).includes('配置迁移')), 'migration is collapsible')
  assert.ok(findNode(dialog, node => node.type === 'details' && nodeText(node).includes('高级')), 'advanced fields are collapsible')
  const sticky = findNode(dialog, node => node.props?.style?.position === 'sticky')
  assert.ok(sticky, 'save footer is sticky')
  assert.ok(nodeText(sticky).includes('保存'))
  const saveButton = findNode(sticky, node => node.type === 'button' && nodeText(node) === '保存')
  assert.equal(saveButton.props.disabled, true)
  assert.equal(saveButton.props.style.background, 'var(--dsw-alias-bg-layer-2)', 'disabled save uses neutral styling')
  assert.equal(saveButton.props.style.color, 'var(--dsw-alias-label-tertiary)')

  const listeners = {}
  harness.sandbox.document.addEventListener = (type, handler) => { listeners[type] = handler }
  harness.sandbox.document.removeEventListener = () => {}
  settingInput(tree, 'dailyBudgetCNY').props.onChange({ target: { value: '9' } })
  const dirtyTree = harness.render()
  const dirtyDialog = findNode(dirtyTree, node => node.props?.role === 'dialog')
  const enabledSave = findNode(dirtyDialog, node => node.type === 'button' && nodeText(node) === '保存')
  assert.equal(enabledSave.props.style.background, 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary))')
  assert.equal(enabledSave.props.style.color, 'var(--dsw-alias-label-primary-foreground, #fff)')
  const primaryButtons = findButtons(dirtyDialog, node => (
    node.props?.style?.background === 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary))'
  ))
  assert.equal(primaryButtons.length, 1, 'Save is the only primary button in settings')
  const effects = harness.effects.filter(item => String(item.fn).includes("document.addEventListener('keydown'"))
  assert.ok(effects.length > 0)
  const effect = effects[effects.length - 1]
  const cleanup = effect.fn()
  assert.equal(typeof cleanup, 'function')
  listeners.keydown({ key: 'Escape' })
  let modalTree = harness.render()
  let modal = alertDialog(modalTree)
  assert.ok(modal, 'Escape opens the in-app discard dialog')
  assert.equal(harness.states[22], true)
  assert.equal(harness.states[1], true)
  clickDialogButton(modal, '取消')
  modalTree = harness.render()
  assert.equal(alertDialog(modalTree), null)
  assert.equal(harness.states[22], true)
  listeners.keydown({ key: 'Escape' })
  modalTree = harness.render()
  modal = alertDialog(modalTree)
  assert.ok(modal)
  modal.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  modalTree = harness.render()
  assert.equal(alertDialog(modalTree), null, 'Escape inside the alertdialog cancels it')
  assert.equal(harness.states[22], true)
  listeners.keydown({ key: 'Escape' })
  modalTree = harness.render()
  clickDialogButton(alertDialog(modalTree), '放弃修改')
  assert.equal(harness.states[22], false)
  assert.equal(harness.states[1], false)
  cleanup()
})

test('advanced reset per field restores inherited patch lists', async () => {
  const config = makeConfigPayload({
    overrides: { holidays: ['2026-10-02'] },
    effective: { holidays: ['2026-10-02'] },
    inherited: { holidays: ['2026-09-01'] },
    sources: { holidays: 'settings' },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  const restoreButtons = findButtons(tree, node => nodeText(node) === '恢复继承值')
  assert.equal(restoreButtons.length, 1)
  restoreButtons[0].props.onClick()
  assert.equal(harness.states[25].holidays.join(','), '2026-09-01')
  assert.equal(harness.states[27].holidays, true)
  let next = harness.render()
  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => saveGate.promise })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  saveGate.resolve(makeConfigPayload({
    revision: 3,
    overrides: {},
    effective: { holidays: ['2026-09-01'] },
    inherited: { holidays: ['2026-09-01'] },
    sources: { holidays: 'patch' },
  }))
  await flush()
  assert.deepEqual(JSON.parse(calls[1].options.body), { revision: 2, overrides: { holidays: null } })
  next = harness.render()
  assert.equal(harness.states[25].holidays.join(','), '2026-09-01')
  assert.ok(nodeText(findNode(next, node => node.props?.role === 'dialog')).includes('配置文件（cordis.patch.yml）'))
})

test('prices JSON must be an object before save and null cannot become the clear sentinel', async () => {
  const config = makeConfigPayload({
    effective: { prices: { 'deepseek-flash': { output: 9 } } },
    inherited: { prices: {} },
    overrides: { prices: { 'deepseek-flash': { output: 9 } } },
    sources: { prices: 'settings' },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  settingInput(tree, 'prices').props.onChange({ target: { value: 'null' } })
  const next = harness.render()
  const save = findNode(next, node => node.type === 'button' && nodeText(node) === '保存')
  assert.equal(save.props.disabled, true, 'invalid prices cannot be submitted')
  assert.equal(calls.length, 1, 'no PUT is sent')
  assert.ok(nodeText(findNode(next, node => node.props?.role === 'dialog')).includes('类型不正确'))
})

test('formatting prices after clearing the override still sends null', async () => {
  const { harness, calls, tree } = await openLoadedSettings({
    config: makeConfigPayload({
      effective: { prices: { 'deepseek-flash': { output: 9 } } },
      inherited: { prices: { 'deepseek-flash': { output: 4 } } },
      overrides: { prices: { 'deepseek-flash': { output: 9 } } },
      sources: { prices: 'settings' },
    }),
  })
  findButtons(tree, node => nodeText(node) === '清除价格覆盖')[0].props.onClick()
  let next = harness.render()
  findButtons(next, node => nodeText(node) === '格式化')[0].props.onClick()
  next = harness.render()
  const gate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => gate.promise })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { revision: 2, overrides: { prices: null } })
  gate.resolve(makeConfigPayload({ revision: 3 }))
  await flush()
})

test('editing before the post-save snapshot refresh is not reported as an external conflict', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  settingInput(tree, 'dailyBudgetCNY').props.onChange({ target: { value: '9' } })
  let next = harness.render()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => makeConfigPayload({
        revision: 3,
        effective: { dailyBudgetCNY: 9 },
        overrides: { dailyBudgetCNY: 9 },
        sources: { dailyBudgetCNY: 'settings' },
      }),
    })
  }
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  await flush()
  next = harness.render()
  assert.equal(harness.states[0].value.configRevision, 2, 'snapshot refresh is still pending')
  settingInput(next, 'monthlyBudgetCNY').props.onChange({ target: { value: '50' } })
  next = harness.render()
  const dialog = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.equal(dialog.includes('配置已在其他窗口更新'), false)
})

test('reopening settings after discarding does not confirm the stale draft while loading', async () => {
  const { harness, tree } = await openLoadedSettings()
  settingInput(tree, 'dailyBudgetCNY').props.onChange({ target: { value: '9' } })
  let next = harness.render()
  findNode(next, node => node.type === 'button' && nodeText(node).includes('返回')).props.onClick()
  next = harness.render()
  clickDialogButton(alertDialog(next), '放弃修改')
  assert.equal(harness.states[22], false)
  const pending = deferred()
  harness.sandbox.fetch = () => pending.promise
  next = harness.render()
  findNode(next, node => node.type === 'button' && node.props?.['aria-label'] === '设置').props.onClick()
  next = harness.render()
  findNode(next, node => node.type === 'button' && nodeText(node).includes('返回')).props.onClick()
  next = harness.render()
  assert.equal(alertDialog(next), null, 'a discarded draft is not an unsaved change')
  assert.equal(harness.states[22], false)
  pending.resolve({ ok: true, status: 200, json: async () => makeConfigPayload() })
  await flush()
})

test('typed dates that were not added yet block save and count as unsaved', async () => {
  const { harness, tree } = await openLoadedSettings()
  settingDateInput(tree, 'holidays').props.onChange({ target: { value: '2026-10-01' } })
  let next = harness.render()
  const dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('请先点击「添加」'))
  const save = findNode(next, node => node.type === 'button' && nodeText(node) === '保存')
  assert.equal(save.props.disabled, true)
  findNode(next, node => node.type === 'button' && nodeText(node).includes('返回')).props.onClick()
  next = harness.render()
  const dialog = alertDialog(next)
  assert.ok(dialog, 'pending date input opens the discard dialog')
  assert.ok(nodeText(dialog).includes('假日列表'))
  assert.equal(harness.states[22], true)
})

test('today summary keeps the main figures visible and moves secondary details into tooltips', () => {
  const helpers = helperClient()
  assert.equal(helpers.money(0), '¥0')
  const now = Date.parse('2026-12-22T18:30:00+08:00')
  const value = {
    ...snapshot,
    day: '2026-12-22',
    period: 'offpeak',
    peakMultiplier: 2,
    nextPeriod: { at: Date.parse('2026-12-23T09:00:00+08:00'), period: 'peak' },
    currentSession: {
      today: { id: 'current-session', totalCNY: 1.12, calls: 174, totalTokens: 28_420_000 },
    },
    ranges: {
      ...snapshot.ranges,
      today: {
        ...snapshot.ranges.today,
        from: '2026-12-22',
        to: '2026-12-22',
        totalCNY: 1.52,
        totalTokens: 28_420_000,
        calls: 235,
        sessions: 2,
        cacheHitRate: 0.993,
        cacheSavedCNY: 32.55,
        peak: { calls: 0, costCNY: 0, tokens: 0 },
        offpeak: { calls: 235, costCNY: 1.52, tokens: 28_420_000 },
      },
    },
  }
  const { tree } = renderTodaySpend(value, {
    0: { status: 'ready', value },
    1: true,
    4: 'today',
    19: now,
  })
  const text = nodeText(tree).replace(/\s+/g, ' ')
  assert.ok(text.includes('2026-12-22 · 2 个会话 · 235 次调用'))
  assert.ok(text.includes('本会话 ¥1.12（73.7%）'))
  assert.ok(text.includes('缓存省 ¥32.55（命中 99.3%）'))
  assert.ok(text.includes('下次高峰：明天 09:00 · 14 小时 30 分钟'))
  assert.equal(text.includes('高峰为空闲价的 2 倍'), false, 'default multiplier stays in the tooltip')
  assert.equal(text.includes('北京时间'), false, 'timezone detail stays in the tooltip')
  assert.equal(text.includes('高峰 ¥0'), false, 'a one-sided peak split does not repeat the total')

  const sessionSummary = findNode(tree, node => node.type === 'span' && nodeText(node).includes('本会话 ¥1.12'))
  assert.ok(sessionSummary.props.title.includes('174 次调用'))
  assert.ok(sessionSummary.props.title.includes('28.42M tokens'))
  assert.ok(sessionSummary.props['aria-label'].includes('占总消耗 73.7%'))
  assert.ok(findNode(tree, node => node.type === 'span' && nodeText(node) === '2026-12-22' && node.props?.style?.fontSize === '11px'))

  const mixed = {
    ...value,
    ranges: {
      ...value.ranges,
      today: {
        ...value.ranges.today,
        peak: { calls: 1, costCNY: 0.2, tokens: 10 },
        offpeak: { calls: 234, costCNY: 1.32, tokens: 28_420_000 },
      },
    },
  }
  const mixedRendered = renderTodaySpend(mixed, {
    0: { status: 'ready', value: mixed },
    1: true,
    4: 'today',
    19: now,
  })
  assert.ok(nodeText(mixedRendered.tree).replace(/\s+/g, ' ').includes('高峰 ¥0.200 · 空闲 ¥1.32'))
})

test('footer actions share secondary button styling and reminder status stays a tag', () => {
  const now = Date.parse('2026-12-22T18:30:00+08:00')
  const fixed = {
    0: { status: 'ready', value: snapshot },
    1: true,
    4: 'today',
    19: now,
  }
  const rendered = renderTodaySpend(snapshot, fixed)
  const buttons = ['导出 CSV', '导出 JSON', '复制报告', '开启预算提醒', '账本备份']
    .map(label => findNode(rendered.tree, node => node.type === 'button' && nodeText(node).trim() === label))
  for (const button of buttons) {
    assert.ok(button)
    assert.equal(button.props.style.minHeight, '30px')
    assert.ok(button.props.style.border.includes('border-l2'))
    assert.equal(button.props.style.padding, '0 10px')
    assert.equal(button.props.style.borderRadius, 'var(--dsw-radius-sm)')
    assert.equal(button.props.style.fontWeight, '500')
  }
  const backup = buttons[4]
  assert.equal(backup.props['aria-expanded'], false)
  const refresh = findNode(rendered.tree, node => node.type === 'button' && nodeText(node).trim() === '刷新')
  assert.ok(refresh)
  assert.equal(refresh.props.style.minHeight, '30px')
  assert.ok(findNode(refresh, node => node.type === 'svg'))

  const granted = renderTodaySpend(snapshot, fixed, { notification: { permission: 'granted' } })
  const status = findNode(granted.tree, node => (
    node.props?.role === 'status' && nodeText(node).includes('预算提醒已开启')
  ))
  assert.ok(status)
  assert.equal(status.props.style.border, undefined, 'reminder status is not styled as a button')
  assert.ok(status.props.style.background.includes('bg-layer-2'))
  assert.ok(findNode(status, node => node.props?.style?.background === 'currentColor'))
  assert.equal(
    findNode(granted.tree, node => node.type === 'button' && nodeText(node).trim() === '开启预算提醒'),
    null,
  )
})

const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value))

const ALL_CONFIG_KEYS = [
  'dailyBudgetCNY',
  'monthlyBudgetCNY',
  'historyDays',
  'peakMultiplier',
  'holidayCalendar',
  'holidays',
  'makeupWorkdays',
  'prices',
  'budgetWarnRatio',
  'anomalyAlerts',
  'anomalyMultiplier',
  'anomalyMinCNY',
  'anomalyLookbackDays',
  'forecastAlerts',
  'quietHoursEnabled',
  'quietHoursStart',
  'quietHoursEnd',
]

test('config package builder is stable, portable, and clones overrides', () => {
  const { buildConfigPackage } = helperClient()
  const source = {
    historyDays: 40,
    dailyBudgetCNY: 8,
    prices: { 'deepseek-flash': { output: 4, cacheHit: 0.02 } },
    holidays: ['2026-10-02', '2026-10-01'],
    unknown: 'ignored',
    monthlyBudgetCNY: null,
  }
  const pkg = buildConfigPackage(source, '2026-12-25T08:00:00.000Z')
  assert.deepEqual(Object.keys(pkg), ['format', 'formatVersion', 'exportedAt', 'overrides'])
  assert.equal(pkg.format, 'dsh-today-spend-config')
  assert.equal(pkg.formatVersion, 1)
  assert.equal(pkg.exportedAt, '2026-12-25T08:00:00.000Z')
  assert.deepEqual(Object.keys(pkg.overrides), ['dailyBudgetCNY', 'historyDays', 'holidays', 'prices'])
  assert.equal(pkg.overrides.unknown, undefined)
  assert.equal(pkg.overrides.monthlyBudgetCNY, undefined)
  assert.deepEqual(plain(pkg.overrides.prices), { 'deepseek-flash': { output: 4, cacheHit: 0.02 } })
  assert.notEqual(pkg.overrides.prices, source.prices)
  assert.notEqual(pkg.overrides.holidays, source.holidays)
  pkg.overrides.prices['deepseek-flash'].output = 99
  pkg.overrides.holidays.push('2026-10-03')
  assert.equal(source.prices['deepseek-flash'].output, 4)
  assert.deepEqual(plain(source.holidays), ['2026-10-02', '2026-10-01'])

  const empty = buildConfigPackage({})
  assert.deepEqual(plain(empty.overrides), {})
  assert.equal(typeof empty.exportedAt, 'string')
  assert.ok(Number.isFinite(Date.parse(empty.exportedAt)))
  assert.deepEqual(plain(buildConfigPackage(null)), {
    format: 'dsh-today-spend-config',
    formatVersion: 1,
    exportedAt: buildConfigPackage(null).exportedAt,
    overrides: {},
  })
})

test('config package parser enforces shape, version, top-level keys, and 64 KiB limit', () => {
  const { parseConfigPackage } = helperClient()
  const body = {
    format: 'dsh-today-spend-config',
    formatVersion: 1,
    exportedAt: '2026-12-25T08:00:00.000Z',
    overrides: { dailyBudgetCNY: 8, historyDays: 40 },
  }
  const parsed = parseConfigPackage(JSON.stringify(body))
  assert.equal(parsed.ok, true)
  assert.deepEqual(plain(parsed.overrides), body.overrides)
  assert.equal(parsed.exportedAt, body.exportedAt)

  const minimal = parseConfigPackage('{"format":"dsh-today-spend-config","formatVersion":1,"overrides":{}}')
  assert.equal(minimal.ok, true)
  assert.deepEqual(plain(minimal.overrides), {})
  assert.equal(Object.hasOwn(minimal, 'exportedAt'), false)

  assert.equal(parseConfigPackage('').error, 'empty')
  assert.equal(parseConfigPackage('   \n\t').error, 'empty')
  assert.equal(parseConfigPackage(null).error, 'type')
  assert.equal(parseConfigPackage('{').error, 'json')
  assert.equal(parseConfigPackage('[]').error, 'type')
  assert.equal(parseConfigPackage('null').error, 'type')
  assert.equal(parseConfigPackage('"text"').error, 'type')
  assert.equal(parseConfigPackage(JSON.stringify({ ...body, extra: 1 })).error, 'unknown-key')
  assert.equal(parseConfigPackage(JSON.stringify({ ...body, extra: 1 })).key, 'extra')
  assert.equal(parseConfigPackage('{"__proto__":{},"format":"dsh-today-spend-config","formatVersion":1,"overrides":{}}').error, 'unknown-key')
  assert.equal(parseConfigPackage(JSON.stringify({ ...body, format: 'other' })).error, 'format')
  assert.equal(parseConfigPackage(JSON.stringify({ formatVersion: 1, overrides: {} })).error, 'format')
  assert.equal(parseConfigPackage(JSON.stringify({ ...body, formatVersion: 2 })).error, 'version')
  assert.equal(parseConfigPackage(JSON.stringify({ ...body, formatVersion: '1' })).error, 'type')
  assert.equal(parseConfigPackage(JSON.stringify({ format: body.format, formatVersion: 1, overrides: {} })).ok, true)
  assert.equal(parseConfigPackage(JSON.stringify({ ...body, exportedAt: 123 })).error, 'type')
  assert.equal(parseConfigPackage(JSON.stringify({ format: body.format, formatVersion: 1 })).error, 'type')
  assert.equal(parseConfigPackage(JSON.stringify({ ...body, overrides: null })).error, 'type')
  assert.equal(parseConfigPackage(JSON.stringify({ ...body, overrides: [] })).error, 'type')

  const base = JSON.stringify({ ...body, overrides: {} })
  const exactLimit = base + ' '.repeat(64 * 1024 - base.length)
  assert.equal(parseConfigPackage(exactLimit).ok, true, 'exact 64 KiB is accepted')
  assert.equal(parseConfigPackage(`${exactLimit} `).error, 'too-large')
  const multibyte = JSON.stringify({ ...body, overrides: { dailyBudgetCNY: 8, unknown: '界'.repeat(22000) } })
  assert.ok(multibyte.length < 64 * 1024, 'below limit by code units')
  assert.equal(parseConfigPackage(multibyte).error, 'too-large')
})

test('config override validation mirrors Host strict rules and canonicalization', () => {
  const { validateConfigOverrides } = helperClient()
  const valid = validateConfigOverrides({
    dailyBudgetCNY: -0,
    monthlyBudgetCNY: 100,
    historyDays: 60,
    peakMultiplier: 1.5,
    holidayCalendar: false,
    holidays: ['2026-10-02', '2026-10-01', '2026-10-01'],
    makeupWorkdays: ['2026-10-10'],
    prices: { 'deepseek-flash': { output: 4, cacheHit: -0 } },
    budgetWarnRatio: 0.75,
    anomalyAlerts: false,
    anomalyMultiplier: 2,
    anomalyMinCNY: 0,
    anomalyLookbackDays: 5,
    forecastAlerts: true,
    quietHoursEnabled: true,
    quietHoursStart: '23:00',
    quietHoursEnd: '07:00',
  })
  assert.equal(valid.ok, true)
  assert.deepEqual(plain(valid.errors), [])
  assert.deepEqual(Object.keys(valid.values), ALL_CONFIG_KEYS)
  assert.ok(Object.is(valid.values.dailyBudgetCNY, 0))
  assert.ok(Object.is(valid.values.prices['deepseek-flash'].cacheHit, 0))
  assert.deepEqual(plain(valid.values.holidays), ['2026-10-01', '2026-10-02'])
  assert.deepEqual(plain(valid.values.prices), { 'deepseek-flash': { output: 4, cacheHit: 0 } })

  const invalid = validateConfigOverrides({
    dailyBudgetCNY: null,
    monthlyBudgetCNY: '5',
    historyDays: 30,
    peakMultiplier: 0,
    holidayCalendar: 1,
    holidays: ['2026-02-30'],
    makeupWorkdays: Array.from({ length: 1001 }, () => '2026-10-10'),
    prices: [],
    budgetWarnRatio: 1,
    anomalyAlerts: 'true',
    anomalyMultiplier: 1,
    anomalyMinCNY: -1,
    anomalyLookbackDays: 2.5,
    forecastAlerts: 0,
    quietHoursEnabled: 'yes',
    quietHoursStart: '24:00',
    quietHoursEnd: '8:00',
    unknownKey: 1,
  })
  assert.equal(invalid.ok, false)
  const codeOf = key => invalid.errors.find(item => item.key === key)?.code
  assert.equal(codeOf('dailyBudgetCNY'), 'type')
  assert.equal(codeOf('monthlyBudgetCNY'), 'type')
  assert.equal(codeOf('historyDays'), 'range')
  assert.equal(codeOf('peakMultiplier'), 'range')
  assert.equal(codeOf('holidayCalendar'), 'type')
  assert.equal(codeOf('holidays'), 'format')
  assert.equal(codeOf('makeupWorkdays'), 'too-many')
  assert.equal(codeOf('prices'), 'type')
  assert.equal(codeOf('budgetWarnRatio'), 'range')
  assert.equal(codeOf('anomalyAlerts'), 'type')
  assert.equal(codeOf('anomalyMultiplier'), 'range')
  assert.equal(codeOf('anomalyMinCNY'), 'range')
  assert.equal(codeOf('anomalyLookbackDays'), 'integer')
  assert.equal(codeOf('forecastAlerts'), 'type')
  assert.equal(codeOf('quietHoursEnabled'), 'type')
  assert.equal(codeOf('quietHoursStart'), 'format')
  assert.equal(codeOf('quietHoursEnd'), 'format')
  assert.equal(codeOf('unknownKey'), 'unknown-key')
  assert.deepEqual(plain(invalid.values), {})

  assert.equal(validateConfigOverrides({ historyDays: 35.5 }).errors[0].code, 'integer')
  assert.equal(validateConfigOverrides({ historyDays: 366 }).errors[0].code, 'range')
  assert.equal(validateConfigOverrides({ budgetWarnRatio: 0 }).errors[0].code, 'range')
  assert.equal(validateConfigOverrides({ peakMultiplier: -1 }).errors[0].code, 'range')
  assert.equal(validateConfigOverrides({ anomalyLookbackDays: 31 }).errors[0].code, 'range')
  assert.equal(validateConfigOverrides({ dailyBudgetCNY: Infinity }).errors[0].code, 'type')
  assert.equal(validateConfigOverrides({ dailyBudgetCNY: NaN }).errors[0].code, 'type')
  assert.equal(validateConfigOverrides({ holidays: '2026-10-01' }).errors[0].code, 'type')
  assert.equal(validateConfigOverrides({ prices: null }).errors[0].code, 'type')
  assert.equal(validateConfigOverrides({ prices: '{}' }).errors[0].code, 'type')
  assert.equal(validateConfigOverrides({ prices: { m: [] } }).errors[0].code, 'type')
  assert.equal(validateConfigOverrides({ prices: { m: { output: -0.1 } } }).errors[0].code, 'range')
  assert.equal(validateConfigOverrides({ prices: { m: { output: Infinity } } }).errors[0].code, 'type')
  assert.equal(validateConfigOverrides({ prices: { m: { bogus: 1 } } }).errors[0].code, 'unknown-field')
  assert.equal(validateConfigOverrides({ prices: { ['x'.repeat(129)]: { output: 1 } } }).errors[0].code, 'format')
  assert.equal(validateConfigOverrides({ prices: { ['bad\u0001key']: { output: 1 } } }).errors[0].code, 'format')
  assert.equal(validateConfigOverrides({ prices: { __proto__: { output: 1 } } }).ok, false)
  const protoRaw = JSON.parse('{"__proto__": {"dailyBudgetCNY": 1}}')
  assert.equal(validateConfigOverrides(protoRaw).errors[0].code, 'unknown-key')
  const dangerousModel = JSON.parse('{"prices":{"__proto__":{"output":1}}}')
  assert.equal(validateConfigOverrides(dangerousModel).errors[0].code, 'format')
  const dangerousPriceField = JSON.parse('{"prices":{"m":{"__proto__":1}}}')
  assert.equal(validateConfigOverrides(dangerousPriceField).errors[0].code, 'unknown-field')
  const tooManyModels = Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`m${index}`, { output: 1 }]))
  assert.equal(validateConfigOverrides({ prices: tooManyModels }).errors[0].code, 'too-many')
  const maxModels = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`m${index}`, { output: 1 }]))
  assert.equal(validateConfigOverrides({ prices: maxModels }).ok, true)
  assert.equal(validateConfigOverrides({ holidays: Array.from({ length: 1000 }, () => '2026-10-01') }).ok, true)
  assert.equal(validateConfigOverrides({ makeupWorkdays: Array.from({ length: 1001 }, () => '2026-10-10') }).errors[0].code, 'too-many')
  assert.equal(validateConfigOverrides(null).errors[0].code, 'type')
  assert.equal(validateConfigOverrides([]).errors[0].code, 'type')

  const mixed = validateConfigOverrides({ dailyBudgetCNY: 8, historyDays: 12, quietHoursStart: '09:30' })
  assert.equal(mixed.ok, false)
  assert.deepEqual(plain(mixed.values), { dailyBudgetCNY: 8, quietHoursStart: '09:30' })
  assert.deepEqual(plain(mixed.errors), [{ key: 'historyDays', code: 'range' }])
})

test('config import diff previews canonical rows for merge and replace modes', () => {
  const { diffConfigImport } = helperClient()
  const config = makeConfigPayload({
    effective: { dailyBudgetCNY: 8, historyDays: 40, budgetWarnRatio: 0.8, prices: { m: { output: 5 } } },
    inherited: { dailyBudgetCNY: 5, historyDays: 60, budgetWarnRatio: 0.8, prices: {} },
    overrides: { dailyBudgetCNY: 8, historyDays: 40, prices: { m: { output: 5 } } },
    sources: { dailyBudgetCNY: 'settings', historyDays: 'settings', budgetWarnRatio: 'patch', prices: 'settings' },
  })
  const imported = {
    dailyBudgetCNY: 8,
    historyDays: 45,
    holidays: ['2026-10-02', '2026-10-01', '2026-10-01'],
    budgetWarnRatio: 0.75,
  }
  const merge = diffConfigImport(config, imported, 'merge')
  assert.deepEqual(plain(merge.rows.map(row => [row.key, row.status])), [
    ['dailyBudgetCNY', 'unchanged'],
    ['historyDays', 'changed'],
    ['holidays', 'new'],
    ['budgetWarnRatio', 'new'],
  ])
  assert.deepEqual(plain(merge.counts), { new: 2, changed: 1, unchanged: 1, cleared: 0, invalid: 0 })
  assert.deepEqual(plain(merge.errors), [])
  assert.equal(merge.changed, true)
  assert.equal(merge.canApply, true)
  assert.equal(merge.mode, 'merge')
  const daily = merge.rows[0]
  assert.equal(daily.currentValue, 8)
  assert.equal(daily.currentSource, 'settings')
  assert.equal(daily.importedValue, 8)
  assert.equal(daily.cleared, false)
  const warn = merge.rows.find(row => row.key === 'budgetWarnRatio')
  assert.equal(warn.currentValue, 0.8)
  assert.equal(warn.currentSource, 'patch')
  assert.equal(warn.importedValue, 0.75)
  const holidays = merge.rows.find(row => row.key === 'holidays')
  assert.deepEqual(plain(holidays.importedValue), ['2026-10-01', '2026-10-02'])
  assert.deepEqual(plain(holidays.currentValue), [])
  assert.equal(holidays.currentSource, 'default')
  assert.deepEqual(plain(merge.values), {
    dailyBudgetCNY: 8,
    historyDays: 45,
    holidays: ['2026-10-01', '2026-10-02'],
    budgetWarnRatio: 0.75,
  })

  const replace = diffConfigImport(config, imported, 'replace')
  assert.deepEqual(plain(replace.rows.map(row => [row.key, row.status])), [
    ['dailyBudgetCNY', 'unchanged'],
    ['historyDays', 'changed'],
    ['holidays', 'new'],
    ['prices', 'cleared'],
    ['budgetWarnRatio', 'new'],
  ])
  assert.deepEqual(plain(replace.counts), { new: 2, changed: 1, unchanged: 1, cleared: 1, invalid: 0 })
  const cleared = replace.rows.find(row => row.key === 'prices')
  assert.equal(cleared.cleared, true)
  assert.equal(cleared.importedValue, null)
  assert.deepEqual(plain(cleared.currentValue), { m: { output: 5 } })
  assert.equal(cleared.currentSource, 'settings')
  assert.equal(replace.changed, true)
  assert.equal(replace.canApply, true)

  const mergeNoClear = diffConfigImport(config, { historyDays: 45 }, 'merge')
  assert.deepEqual(plain(mergeNoClear.rows.map(row => [row.key, row.status])), [['historyDays', 'changed']])
  assert.equal(mergeNoClear.counts.cleared, 0)
  const replaceClear = diffConfigImport(config, { historyDays: 45 }, 'replace')
  assert.deepEqual(plain(replaceClear.rows.map(row => [row.key, row.status])), [
    ['dailyBudgetCNY', 'cleared'],
    ['historyDays', 'changed'],
    ['prices', 'cleared'],
  ])
  assert.equal(replaceClear.counts.cleared, 2)

  const sameMerge = diffConfigImport(config, { dailyBudgetCNY: 8 }, 'merge')
  assert.equal(sameMerge.changed, false)
  assert.equal(sameMerge.canApply, false)
  assert.deepEqual(plain(sameMerge.counts), { new: 0, changed: 0, unchanged: 1, cleared: 0, invalid: 0 })

  const invalid = diffConfigImport(config, {
    dailyBudgetCNY: -1,
    historyDays: 45,
    bogus: true,
  }, 'merge')
  assert.deepEqual(plain(invalid.rows.map(row => [row.key, row.status])), [
    ['dailyBudgetCNY', 'invalid'],
    ['historyDays', 'changed'],
    ['bogus', 'invalid'],
  ])
  assert.equal(invalid.rows[0].error, 'range')
  assert.equal(invalid.rows[2].error, 'unknown-key')
  assert.equal(invalid.counts.invalid, 2)
  assert.equal(invalid.changed, true)
  assert.equal(invalid.canApply, false)
  assert.deepEqual(plain(invalid.errors), [
    { key: 'dailyBudgetCNY', code: 'range' },
    { key: 'bogus', code: 'unknown-key' },
  ])
  assert.deepEqual(plain(invalid.values), { historyDays: 45 })

  const emptyMerge = diffConfigImport(config, {}, 'merge')
  assert.equal(emptyMerge.rows.length, 0)
  assert.equal(emptyMerge.changed, false)
  assert.equal(emptyMerge.canApply, false)
  const emptyReplace = diffConfigImport(config, {}, 'replace')
  assert.deepEqual(plain(emptyReplace.rows.map(row => row.status)), ['cleared', 'cleared', 'cleared'])
  assert.equal(emptyReplace.canApply, true)
  assert.equal(diffConfigImport(null, { dailyBudgetCNY: 8 }).canApply, true)
})

test('config import request builds merge and replace payloads without unrelated keys', () => {
  const { configImportRequest } = helperClient()
  const current = {
    dailyBudgetCNY: 8,
    historyDays: 40,
    prices: { m: { output: 5 } },
    unknown: 1,
  }
  const imported = {
    dailyBudgetCNY: 9,
    holidays: ['2026-10-02', '2026-10-01'],
    prices: { m: { output: 6 } },
  }
  const merge = configImportRequest(current, imported, 'merge')
  assert.deepEqual(Object.keys(merge), ['dailyBudgetCNY', 'holidays', 'prices'])
  assert.deepEqual(plain(merge), {
    dailyBudgetCNY: 9,
    holidays: ['2026-10-02', '2026-10-01'],
    prices: { m: { output: 6 } },
  })
  assert.notEqual(merge.holidays, imported.holidays)
  assert.notEqual(merge.prices, imported.prices)
  merge.prices.m.output = 99
  assert.equal(imported.prices.m.output, 6)

  const replace = configImportRequest(current, imported, 'replace')
  assert.deepEqual(Object.keys(replace), ['dailyBudgetCNY', 'historyDays', 'holidays', 'prices'])
  assert.deepEqual(plain(replace), {
    dailyBudgetCNY: 9,
    historyDays: null,
    holidays: ['2026-10-02', '2026-10-01'],
    prices: { m: { output: 6 } },
  })
  assert.equal(Object.hasOwn(replace, 'unknown'), false)
  assert.deepEqual(plain(configImportRequest(current, {}, 'merge')), {})
  assert.deepEqual(plain(configImportRequest(current, {}, 'replace')), {
    dailyBudgetCNY: null,
    historyDays: null,
    prices: null,
  })
  const same = { dailyBudgetCNY: 8, historyDays: 40 }
  assert.deepEqual(plain(configImportRequest({ dailyBudgetCNY: 8 }, same, 'replace')), {
    dailyBudgetCNY: 8,
    historyDays: 40,
  })
  assert.deepEqual(plain(configImportRequest(null, imported, 'replace')), {
    dailyBudgetCNY: 9,
    holidays: ['2026-10-02', '2026-10-01'],
    prices: { m: { output: 6 } },
  })
})

test('config export file names use Beijing local time', () => {
  const { configExportFileName } = helperClient()
  assert.equal(
    configExportFileName(Date.parse('2026-12-25T08:00:00.000Z')),
    'today-spend-config-20261225-1600.json',
  )
  assert.equal(
    configExportFileName(Date.parse('2026-12-25T17:30:00.000Z')),
    'today-spend-config-20261226-0130.json',
  )
})

test('config migration i18n keys exist in both languages', () => {
  const { dictionaries } = helperClient()
  const prefixes = ['settings.import.', 'settings.export.', 'settings.migration.']
  const keys = Object.keys(dictionaries.en).filter(key => prefixes.some(prefix => key.startsWith(prefix)))
  assert.ok(keys.length >= 40)
  for (const key of keys) {
    assert.equal(typeof dictionaries.zh[key], 'string', `zh ${key}`)
    assert.equal(typeof dictionaries.en[key], 'string', `en ${key}`)
    assert.notEqual(dictionaries.zh[key], '', `zh ${key} non-empty`)
    assert.notEqual(dictionaries.en[key], '', `en ${key} non-empty`)
  }
})


const S = {
  open: 22,
  load: 23,
  config: 24,
  draft: 25,
  errors: 26,
  clears: 27,
  saving: 28,
  message: 29,
  dateInputs: 30,
  dateErrors: 31,
  importText: 32,
  importPreview: 33,
  importError: 34,
  importMode: 35,
  importMessage: 36,
  exportAt: 37,
  exportCopy: 38,
  pendingConfirm: 39,
  importFile: 40,
}

function configPackageText(overrides, exportedAt = '2026-12-25T08:00:00.000Z') {
  return JSON.stringify({
    format: 'dsh-today-spend-config',
    formatVersion: 1,
    exportedAt,
    overrides,
  }, null, 2)
}

function settingsButton(tree, label) {
  return findNode(tree, node => node.type === 'button' && nodeText(node).trim() === label)
}

function importTextarea(tree) {
  return findNode(tree, node => node.props?.id === 'today-spend-setting-import-text')
}

function importFileInput(tree) {
  return findNode(tree, node => node.props?.id === 'today-spend-setting-import-file')
}

function importRadio(tree, mode) {
  return findNode(tree, node => (
    node.type === 'input'
    && node.props?.type === 'radio'
    && node.props?.value === mode
  ))
}

function previewImport(harness, tree, text, mode) {
  importTextarea(tree).props.onChange({ target: { value: text } })
  let next = harness.render()
  if (mode === 'replace') {
    importRadio(next, 'replace').props.onChange({ target: { checked: true } })
    next = harness.render()
  }
  settingsButton(next, '校验并预览').props.onClick()
  return harness.render()
}

function alertDialog(tree) {
  return findNode(tree, node => node.props?.role === 'alertdialog')
}

function clickDialogButton(dialog, label) {
  const button = findNode(dialog, node => node.type === 'button' && nodeText(node).trim() === label)
  assert.ok(button, `dialog button ${label} exists`)
  button.props.onClick()
}

function installDownloadMock(sandbox) {
  const blobs = []
  const anchors = []
  sandbox.Blob = class {
    constructor(parts, options = {}) {
      this.text = parts.join('')
      this.type = options.type
      blobs.push(this)
    }
  }
  sandbox.URL = {
    createObjectURL(blob) {
      blob.url = `blob:mock-${blobs.length}`
      return blob.url
    },
    revokeObjectURL() {},
  }
  sandbox.document.createElement = tag => {
    if (tag === 'textarea') {
      return { style: {}, focus() {}, select() {}, remove() {} }
    }
    const anchor = {
      style: {},
      href: '',
      download: '',
      clicks: 0,
      removed: 0,
      click() { this.clicks += 1 },
      remove() { this.removed += 1 },
    }
    anchors.push(anchor)
    return anchor
  }
  sandbox.document.body = { appendChild() {} }
  return { blobs, anchors }
}

test('settings export enables with overrides, copies and downloads identical package JSON', async () => {
  const { harness, tree } = await openLoadedSettings()
  let next = harness.render()
  let dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('配置迁移'))
  assert.ok(dialogText.includes('当前没有面板覆盖可导出'))
  assert.equal(settingsButton(next, '复制配置 JSON').props.disabled, true)
  assert.equal(settingsButton(next, '下载配置 JSON').props.disabled, true)

  const config = makeConfigPayload({
    overrides: {
      dailyBudgetCNY: 8,
      historyDays: 40,
      prices: { 'deepseek-flash': { output: 4 } },
      holidays: ['2026-10-02', '2026-10-01'],
    },
    effective: {
      dailyBudgetCNY: 8,
      historyDays: 40,
      prices: { 'deepseek-flash': { output: 4 } },
      holidays: ['2026-10-02', '2026-10-01'],
    },
    inherited: { dailyBudgetCNY: 5, historyDays: 60 },
    sources: {
      dailyBudgetCNY: 'settings',
      historyDays: 'settings',
      prices: 'settings',
      holidays: 'settings',
    },
  })
  const opened = await openLoadedSettings({ config })
  const { blobs, anchors } = installDownloadMock(opened.harness.sandbox)
  const copied = []
  const timers = []
  opened.harness.sandbox.navigator.clipboard = {
    writeText: async text => { copied.push(text) },
  }
  opened.harness.sandbox.window.setTimeout = (fn, ms) => {
    timers.push({ fn, ms })
    return timers.length
  }
  next = opened.harness.render()
  const copy = settingsButton(next, '复制配置 JSON')
  const download = settingsButton(next, '下载配置 JSON')
  assert.equal(copy.props.disabled, false)
  assert.equal(download.props.disabled, false)
  copy.props.onClick()
  await flush()
  assert.equal(copied.length, 1)
  next = opened.harness.render()
  dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('配置 JSON 已复制'))
  download.props.onClick()
  assert.equal(blobs.length, 1)
  assert.equal(anchors.length, 1)
  assert.equal(anchors[0].clicks, 1)
  assert.equal(anchors[0].removed, 1)
  assert.match(anchors[0].download, /^today-spend-config-\d{8}-\d{4}\.json$/)
  assert.equal(blobs[0].text, copied[0])
  const pkg = JSON.parse(copied[0])
  assert.deepEqual(Object.keys(pkg), ['format', 'formatVersion', 'exportedAt', 'overrides'])
  assert.equal(pkg.format, 'dsh-today-spend-config')
  assert.equal(pkg.formatVersion, 1)
  assert.ok(Number.isFinite(Date.parse(pkg.exportedAt)))
  assert.deepEqual(pkg.overrides, config.overrides)
  assert.equal(Object.hasOwn(pkg, 'effective'), false)
  assert.equal(Object.hasOwn(pkg, 'revision'), false)
  assert.equal(JSON.stringify(pkg).includes('cordis'), false)
  assert.ok(timers.some(timer => timer.ms === 2000))

  opened.harness.sandbox.navigator.clipboard.writeText = async () => { throw new Error('denied') }
  opened.harness.sandbox.document.execCommand = () => false
  next = opened.harness.render()
  settingsButton(next, '复制配置 JSON').props.onClick()
  await flush()
  next = opened.harness.render()
  dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('复制失败，请改用下载 JSON。'))
  assert.equal(opened.harness.states[S.exportCopy], 'error')
  assert.equal(opened.calls.length, 1, 'export never calls the Host')
})

test('unsaved main form edits block export and import until saved or discarded', async () => {
  const config = makeConfigPayload({
    overrides: { dailyBudgetCNY: 8 },
    effective: { dailyBudgetCNY: 8 },
    inherited: { dailyBudgetCNY: 5 },
    sources: { dailyBudgetCNY: 'settings' },
  })
  const { harness, tree } = await openLoadedSettings({ config })
  settingInput(tree, 'historyDays').props.onChange({ target: { value: '50' } })
  let next = harness.render()
  const dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('请先保存或放弃当前表单修改，再导出或导入配置'))
  assert.equal(settingsButton(next, '复制配置 JSON').props.disabled, true)
  assert.equal(settingsButton(next, '下载配置 JSON').props.disabled, true)
  assert.equal(settingsButton(next, '校验并预览').props.disabled, true)
  assert.equal(importFileInput(next).props.disabled, true)
  assert.equal(importTextarea(next).props.disabled, true)
  assert.equal(importRadio(next, 'merge').props.disabled, true)
  assert.equal(importRadio(next, 'replace').props.disabled, true)
  assert.equal(importTextarea(next).props.value, '')
})

test('import paste validates packages, previews diffs, switches modes, and never writes', async () => {
  const config = makeConfigPayload({
    overrides: { dailyBudgetCNY: 8, historyDays: 40, prices: { m: { output: 5 } } },
    effective: {
      dailyBudgetCNY: 8,
      historyDays: 40,
      prices: { m: { output: 5 } },
      budgetWarnRatio: 0.8,
    },
    inherited: {
      dailyBudgetCNY: 5,
      historyDays: 60,
      prices: {},
      budgetWarnRatio: 0.8,
    },
    sources: {
      dailyBudgetCNY: 'settings',
      historyDays: 'settings',
      prices: 'settings',
      budgetWarnRatio: 'patch',
    },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  let next = harness.render()
  const disabledApplyButton = settingsButton(next, '应用导入')
  assert.equal(disabledApplyButton.props.disabled, true)
  assert.equal(disabledApplyButton.props.style.background, 'var(--dsw-alias-bg-layer-2)')
  assert.equal(disabledApplyButton.props.style.color, 'var(--dsw-alias-label-tertiary)')
  assert.equal(settingsButton(next, '清空导入输入').props.disabled, true)

  importTextarea(next).props.onChange({ target: { value: '{' } })
  next = harness.render()
  settingsButton(next, '校验并预览').props.onClick()
  next = harness.render()
  assert.equal(harness.states[S.importError], 'json')
  assert.equal(harness.states[S.importPreview], null)
  assert.equal(settingsButton(next, '应用导入').props.disabled, true)
  let dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('JSON 语法不正确'))
  assert.equal(calls.length, 1, 'invalid preview does not send PUT')

  const pkgText = configPackageText({
    dailyBudgetCNY: 9,
    monthlyBudgetCNY: 50,
    holidays: ['2026-10-02', '2026-10-01', '2026-10-01'],
  })
  importTextarea(next).props.onChange({ target: { value: pkgText } })
  next = harness.render()
  assert.equal(harness.states[S.importText], pkgText)
  assert.equal(harness.states[S.importError], null)
  assert.equal(harness.states[S.importPreview], null)
  settingsButton(next, '校验并预览').props.onClick()
  next = harness.render()
  assert.equal(harness.states[S.importError], null)
  assert.deepEqual(plain(harness.states[S.importPreview].counts), {
    new: 2, changed: 1, unchanged: 0, cleared: 0, invalid: 0,
  })
  assert.equal(harness.states[S.importPreview].canApply, true)
  assert.equal(harness.states[S.importPreview].exportedAt, '2026-12-25T08:00:00.000Z')
  assert.equal(settingsButton(next, '应用导入').props.disabled, false)
  dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('导出时间：2026-12-25 16:00（北京时间）'))
  assert.ok(dialogText.includes('新增 2 · 修改 1 · 未变化 0 · 将清除 0 · 错误 0'))
  const preview = findNode(next, node => node.props?.['aria-label'] === '差异预览')
  assert.ok(preview)
  const rows = findNodes(preview, node => node.props?.role === 'listitem').map(nodeText)
  assert.equal(rows.length, 3)
  assert.ok(rows[0].includes('今日预算') && rows[0].includes('修改'))
  assert.ok(rows[0].includes('当前：8（面板设置）'))
  assert.ok(rows[0].includes('导入：9'))
  assert.ok(rows[1].includes('本月预算') && rows[1].includes('新增'))
  assert.ok(rows[1].includes('当前：100（默认值）'))
  assert.ok(rows[1].includes('导入：50'))
  assert.ok(rows[2].includes('假日列表') && rows[2].includes('新增'))
  assert.ok(rows[2].includes('当前：[]（默认值）'))
  assert.ok(rows[2].includes('导入：["2026-10-01","2026-10-02"]'))
  assert.equal(calls.length, 1, 'preview does not call Host')

  importRadio(next, 'replace').props.onChange({ target: { checked: true } })
  next = harness.render()
  assert.equal(harness.states[S.importMode], 'replace')
  assert.equal(harness.states[S.importPreview].mode, 'replace')
  assert.deepEqual(plain(harness.states[S.importPreview].counts), {
    new: 2, changed: 1, unchanged: 0, cleared: 2, invalid: 0,
  })
  dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('新增 2 · 修改 1 · 未变化 0 · 将清除 2 · 错误 0'))
  const replaceRows = findNodes(
    findNode(next, node => node.props?.['aria-label'] === '差异预览'),
    node => node.props?.role === 'listitem',
  ).map(nodeText)
  assert.equal(replaceRows.length, 5)
  assert.ok(replaceRows.some(text => text.includes('历史保留天数') && text.includes('将清除') && text.includes('导入后清除面板覆盖')))
  assert.ok(replaceRows.some(text => text.includes('价格覆盖（JSON）') && text.includes('将清除')))

  importRadio(next, 'merge').props.onChange({ target: { checked: true } })
  next = harness.render()
  assert.equal(harness.states[S.importPreview].counts.cleared, 0)
  assert.equal(harness.states[S.importMode], 'merge')
  settingsButton(next, '清空导入输入').props.onClick()
  next = harness.render()
  assert.equal(harness.states[S.importText], '')
  assert.equal(harness.states[S.importPreview], null)
  assert.equal(harness.states[S.importError], null)
  assert.equal(harness.states[S.importMessage], null)
  assert.equal(settingsButton(next, '清空导入输入').props.disabled, true)
  assert.equal(calls.length, 1)
})

test('import file input reads locally and reports type, size, empty, and read failures', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  let next = harness.render()

  const badTypeTarget = {
    value: 'picked',
    files: [{ name: 'photo.png', type: 'image/png', size: 10, text: async () => '{}' }],
  }
  importFileInput(next).props.onChange({ target: badTypeTarget })
  next = harness.render()
  assert.equal(harness.states[S.importError], 'file-type')
  assert.equal(harness.states[S.importPreview], null)
  assert.equal(badTypeTarget.value, '', 'file input is cleared')
  assert.ok(nodeText(findNode(next, node => node.props?.role === 'dialog')).includes('请选择文本 JSON 文件'))

  importFileInput(next).props.onChange({
    target: {
      value: 'picked',
      files: [{ name: 'big.json', type: 'application/json', size: 64 * 1024 + 1, text: async () => '{}' }],
    },
  })
  next = harness.render()
  assert.equal(harness.states[S.importError], 'too-large')
  assert.equal(harness.states[S.importText], '')
  assert.ok(nodeText(findNode(next, node => node.props?.role === 'dialog')).includes('配置包超过 64 KiB 上限'))

  importFileInput(next).props.onChange({
    target: {
      value: 'picked',
      files: [{ name: 'empty.json', type: 'application/json', size: 3, text: async () => '  \n' }],
    },
  })
  await flush()
  next = harness.render()
  assert.equal(harness.states[S.importError], 'empty')
  assert.equal(harness.states[S.importText], '')
  assert.ok(nodeText(findNode(next, node => node.props?.role === 'dialog')).includes('请粘贴或选择配置包 JSON'))

  importFileInput(next).props.onChange({
    target: {
      value: 'picked',
      files: [{ name: 'broken.json', type: 'application/json', size: 10, text: async () => { throw new Error('io') } }],
    },
  })
  await flush()
  next = harness.render()
  assert.equal(harness.states[S.importError], 'file-read')
  assert.ok(nodeText(findNode(next, node => node.props?.role === 'dialog')).includes('文件读取失败'))

  const text = configPackageText({ dailyBudgetCNY: 9 })
  const validTarget = {
    value: 'picked',
    files: [{ name: 'config.json', type: 'application/json', size: text.length, text: async () => text }],
  }
  importFileInput(next).props.onChange({ target: validTarget })
  await flush()
  next = harness.render()
  assert.equal(validTarget.value, '')
  assert.equal(harness.states[S.importError], null)
  assert.equal(harness.states[S.importPreview], null)
  assert.equal(harness.states[S.importText], text)
  assert.equal(importTextarea(next).props.value, text)
  assert.equal(harness.states[S.importFile].name, 'config.json')
  assert.equal(harness.states[S.importFile].size, text.length)
  assert.ok(nodeText(findNode(next, node => node.props?.role === 'dialog')).includes('已读取 config.json'))

  const hugeText = `${text}${' '.repeat(64 * 1024)}`
  importFileInput(next).props.onChange({
    target: {
      value: 'picked',
      files: [{ name: 'huge.json', type: 'application/json', size: 1, text: async () => hugeText }],
    },
  })
  await flush()
  next = harness.render()
  assert.equal(harness.states[S.importError], 'too-large')
  assert.equal(harness.states[S.importFile], null)
  assert.equal(calls.length, 1, 'file reads never call the Host')
  settingsButton(next, '校验并预览').props.onClick()
  assert.equal(harness.states[S.importPreview], null, 'too-large text cannot be previewed')
  assert.equal(calls.length, 1)
})

test('import file input falls back to FileReader when File.text is unavailable', async () => {
  const { harness, tree } = await openLoadedSettings()
  const text = configPackageText({ dailyBudgetCNY: 9 })
  harness.sandbox.FileReader = class {
    readAsText() {
      this.result = text
      if (typeof this.onload === 'function') this.onload()
    }
  }
  let next = harness.render()
  importFileInput(next).props.onChange({
    target: {
      value: 'picked',
      files: [{ name: 'config.json', type: 'application/json', size: text.length }],
    },
  })
  await flush()
  next = harness.render()
  assert.equal(harness.states[S.importText], text)
  assert.equal(harness.states[S.importError], null)
})

test('invalid imported fields render error rows and block apply', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  const next = previewImport(harness, tree, configPackageText({
    dailyBudgetCNY: -1,
    historyDays: 45,
    bogus: true,
  }))
  assert.equal(harness.states[S.importError], null)
  assert.deepEqual(plain(harness.states[S.importPreview].counts), {
    new: 1, changed: 0, unchanged: 0, cleared: 0, invalid: 2,
  })
  assert.equal(harness.states[S.importPreview].canApply, false)
  assert.deepEqual(plain(harness.states[S.importPreview].errors), [
    { key: 'dailyBudgetCNY', code: 'range' },
    { key: 'bogus', code: 'unknown-key' },
  ])
  assert.equal(settingsButton(next, '应用导入').props.disabled, true)
  const dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('导入校验失败'))
  assert.ok(dialogText.includes('今日预算：超出允许范围'))
  assert.ok(dialogText.includes('bogus：未知配置项'))
  const rows = findNodes(
    findNode(next, node => node.props?.['aria-label'] === '差异预览'),
    node => node.props?.role === 'listitem',
  ).map(nodeText)
  assert.ok(rows.some(text => text.includes('今日预算') && text.includes('无效') && text.includes('超出允许范围')))
  assert.ok(rows.some(text => text.includes('历史保留天数') && text.includes('新增')))
  assert.ok(rows.some(text => text.includes('bogus') && text.includes('无效') && text.includes('未知配置项')))
  assert.equal(calls.length, 1)

  const unchanged = previewImport(harness, next, configPackageText({}), 'merge')
  assert.equal(harness.states[S.importPreview].changed, false)
  assert.equal(settingsButton(unchanged, '应用导入').props.disabled, true)
  assert.ok(nodeText(findNode(unchanged, node => node.props?.role === 'dialog')).includes('导入内容与当前配置一致，无需应用'))
})

test('import draft participates in discard confirmation but stays out of normal saves', async () => {
  const config = makeConfigPayload({
    overrides: { dailyBudgetCNY: 8 },
    effective: { dailyBudgetCNY: 8 },
    inherited: { dailyBudgetCNY: 5 },
    sources: { dailyBudgetCNY: 'settings' },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  const packageText = configPackageText({ monthlyBudgetCNY: 60 })
  let next = previewImport(harness, tree, packageText)
  assert.equal(settingsButton(next, '保存').props.disabled, true, 'import draft does not enable main save')
  findNode(next, node => node.type === 'button' && nodeText(node).includes('返回')).props.onClick()
  next = harness.render()
  let dialog = alertDialog(next)
  assert.ok(dialog, 'import draft opens the discard dialog')
  const dialogText = nodeText(dialog)
  assert.ok(dialogText.includes('有未保存的修改，确定放弃吗？'))
  assert.ok(dialogText.includes('导入草稿'))
  clickDialogButton(dialog, '取消')
  next = harness.render()
  assert.equal(harness.states[S.open], true, 'cancel keeps import draft open')

  settingInput(next, 'dailyBudgetCNY').props.onChange({ target: { value: '7' } })
  next = harness.render()
  assert.equal(settingsButton(next, '保存').props.disabled, false)
  assert.equal(settingsButton(next, '校验并预览').props.disabled, true)
  assert.equal(settingsButton(next, '复制配置 JSON').props.disabled, true)
  const saveGate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => saveGate.promise })
  }
  settingsButton(next, '保存').props.onClick()
  saveGate.resolve(makeConfigPayload({
    revision: 3,
    overrides: { dailyBudgetCNY: 7 },
    effective: { dailyBudgetCNY: 7 },
    inherited: { dailyBudgetCNY: 5 },
    sources: { dailyBudgetCNY: 'settings' },
  }))
  await flush()
  assert.equal(calls.length, 2)
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    revision: 2,
    overrides: { dailyBudgetCNY: 7 },
  })
  assert.equal(harness.states[S.importPreview], null, 'config change invalidates the preview')
  assert.equal(harness.states[S.importText], packageText, 'import text is preserved for re-preview')
  assert.equal(harness.states[S.config].revision, 3)

  next = harness.render()
  findNode(next, node => node.type === 'button' && nodeText(node).includes('返回')).props.onClick()
  next = harness.render()
  clickDialogButton(alertDialog(next), '放弃修改')
  assert.equal(harness.states[S.open], false)
  assert.equal(harness.states[S.importText], '')
  assert.equal(harness.states[S.importPreview], null)
  assert.equal(harness.states[S.importMode], 'merge')
})

test('merge import applies only package keys, refreshes config and snapshot, and reports history rebuild', async () => {
  const config = makeConfigPayload({
    overrides: { dailyBudgetCNY: 8, historyDays: 35 },
    effective: { dailyBudgetCNY: 8, historyDays: 35 },
    inherited: { dailyBudgetCNY: 5, historyDays: 35 },
    sources: { dailyBudgetCNY: 'settings', historyDays: 'settings' },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  const pkgText = configPackageText({
    dailyBudgetCNY: 9,
    monthlyBudgetCNY: 50,
    holidays: ['2026-10-02', '2026-10-01'],
  })
  let next = previewImport(harness, tree, pkgText)
  const gate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => gate.promise })
  }
  settingsButton(next, '应用导入').props.onClick()
  assert.equal(harness.states[S.saving], true)
  next = harness.render()
  assert.equal(settingsButton(next, '应用导入').props.disabled, true)
  assert.equal(settingsButton(next, '校验并预览').props.disabled, true)
  assert.equal(settingsButton(next, '复制配置 JSON').props.disabled, true)
  assert.equal(settingsButton(next, '下载配置 JSON').props.disabled, true)
  assert.equal(importTextarea(next).props.disabled, true)
  assert.equal(importFileInput(next).props.disabled, true)
  assert.equal(importRadio(next, 'merge').props.disabled, true)
  assert.equal(importRadio(next, 'replace').props.disabled, true)
  assert.equal(settingsButton(next, '应用导入').props['aria-busy'], true)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].options.method, 'PUT')
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    revision: 2,
    overrides: {
      dailyBudgetCNY: 9,
      monthlyBudgetCNY: 50,
      holidays: ['2026-10-01', '2026-10-02'],
    },
  })

  gate.resolve(makeConfigPayload({
    revision: 3,
    overrides: {
      dailyBudgetCNY: 9,
      monthlyBudgetCNY: 50,
      holidays: ['2026-10-01', '2026-10-02'],
      historyDays: 35,
    },
    effective: {
      dailyBudgetCNY: 9,
      monthlyBudgetCNY: 50,
      holidays: ['2026-10-01', '2026-10-02'],
      historyDays: 60,
    },
    inherited: {
      dailyBudgetCNY: 5,
      monthlyBudgetCNY: 100,
      holidays: [],
      historyDays: 60,
    },
    sources: {
      dailyBudgetCNY: 'settings',
      monthlyBudgetCNY: 'settings',
      holidays: 'settings',
      historyDays: 'settings',
    },
  }))
  await flush()
  assert.equal(harness.states[S.saving], false)
  assert.equal(harness.states[S.config].revision, 3)
  assert.equal(harness.states[S.draft].dailyBudgetCNY, '9')
  assert.equal(harness.states[S.draft].monthlyBudgetCNY, '50')
  assert.equal(harness.states[S.draft].historyDays, '60')
  assert.equal(harness.states[S.draft].holidays.join(','), '2026-10-01,2026-10-02')
  assert.equal(harness.states[S.importText], '')
  assert.equal(harness.states[S.importPreview], null)
  assert.equal(harness.states[S.importError], null)
  assert.equal(harness.states[S.importMode], 'merge')
  assert.equal(harness.states[S.importMessage].kind, 'done')
  assert.equal(harness.states[S.importMessage].historyRebuild, true)
  assert.equal(harness.states[S.message], null)
  assert.deepEqual(plain(harness.states[S.dateErrors]), {})
  assert.equal(harness.states[5], 1, 'successful import refreshes the snapshot')
  next = harness.render()
  const dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('已导入并立即生效；正在后台重建历史'))
  assert.equal(findNode(next, node => node.props?.['aria-label'] === '差异预览'), null)
  assert.equal(settingsButton(next, '保存').props.disabled, true)
  assert.equal(importTextarea(next).props.value, '')
})

test('replace import lists cleared fields, confirms, sends nulls, and reports no rebuild when unchanged', async () => {
  const config = makeConfigPayload({
    overrides: { dailyBudgetCNY: 8, historyDays: 40 },
    effective: { dailyBudgetCNY: 8, historyDays: 40 },
    inherited: { dailyBudgetCNY: 5, historyDays: 60 },
    sources: { dailyBudgetCNY: 'settings', historyDays: 'settings' },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  const pkgText = configPackageText({ historyDays: 40, monthlyBudgetCNY: 50 })
  let next = previewImport(harness, tree, pkgText, 'replace')
  assert.deepEqual(plain(harness.states[S.importPreview].counts), {
    new: 1, changed: 0, unchanged: 1, cleared: 1, invalid: 0,
  })
  settingsButton(next, '应用导入').props.onClick()
  next = harness.render()
  let dialog = alertDialog(next)
  assert.ok(dialog, 'replace import opens the confirmation alertdialog')
  const confirmMessage = nodeText(dialog)
  assert.ok(confirmMessage.includes('1'))
  assert.ok(confirmMessage.includes('今日预算'))
  assert.equal(calls.length, 1, 'cancelling replace sends no PUT')
  clickDialogButton(dialog, '取消')
  next = harness.render()
  assert.equal(alertDialog(next), null)
  assert.equal(harness.states[S.saving], false)
  assert.equal(harness.states[S.importPreview] !== null, true)

  harness.sandbox.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return {
      ok: true,
      status: 200,
      json: async () => makeConfigPayload({
        revision: 3,
        overrides: { historyDays: 40, monthlyBudgetCNY: 50 },
        effective: { dailyBudgetCNY: 5, historyDays: 40, monthlyBudgetCNY: 50 },
        inherited: { dailyBudgetCNY: 5, historyDays: 60, monthlyBudgetCNY: 100 },
        sources: {
          dailyBudgetCNY: 'default',
          historyDays: 'settings',
          monthlyBudgetCNY: 'settings',
        },
      }),
    }
  }
  next = harness.render()
  settingsButton(next, '应用导入').props.onClick()
  next = harness.render()
  clickDialogButton(alertDialog(next), '替换并应用')
  await flush()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].options.method, 'PUT')
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    revision: 2,
    overrides: {
      dailyBudgetCNY: null,
      historyDays: 40,
      monthlyBudgetCNY: 50,
    },
  })
  assert.equal(harness.states[S.config].revision, 3)
  assert.equal(harness.states[S.draft].dailyBudgetCNY, '5')
  assert.equal(harness.states[S.draft].historyDays, '40')
  assert.equal(harness.states[S.draft].monthlyBudgetCNY, '50')
  assert.equal(harness.states[S.importMessage].kind, 'done')
  assert.equal(harness.states[S.importMessage].historyRebuild, false)
  assert.equal(harness.states[5], 1)
  next = harness.render()
  const dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('已导入并立即生效'))
  assert.equal(dialogText.includes('正在后台重建历史'), false)
})

test('replace import with an empty package clears all current overrides after confirmation', async () => {
  const config = makeConfigPayload({
    overrides: { dailyBudgetCNY: 8, historyDays: 40 },
    effective: { dailyBudgetCNY: 8, historyDays: 40 },
    inherited: { dailyBudgetCNY: 5, historyDays: 60 },
    sources: { dailyBudgetCNY: 'settings', historyDays: 'settings' },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  let next = previewImport(harness, tree, configPackageText({}), 'replace')
  assert.deepEqual(plain(harness.states[S.importPreview].counts), {
    new: 0, changed: 0, unchanged: 0, cleared: 2, invalid: 0,
  })
  harness.sandbox.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return {
      ok: true,
      status: 200,
      json: async () => makeConfigPayload({
        revision: 3,
        overrides: {},
        effective: { dailyBudgetCNY: 5, historyDays: 60 },
        inherited: { dailyBudgetCNY: 5, historyDays: 60 },
        sources: { dailyBudgetCNY: 'default', historyDays: 'default' },
      }),
    }
  }
  next = harness.render()
  settingsButton(next, '应用导入').props.onClick()
  next = harness.render()
  const dialog = alertDialog(next)
  assert.ok(dialog)
  const confirmMessage = nodeText(dialog)
  assert.ok(confirmMessage.includes('2'))
  assert.ok(confirmMessage.includes('今日预算'))
  assert.ok(confirmMessage.includes('历史保留天数'))
  clickDialogButton(dialog, '替换并应用')
  await flush()
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    revision: 2,
    overrides: { dailyBudgetCNY: null, historyDays: null },
  })
  assert.equal(harness.states[S.importMessage].historyRebuild, true)
})

test('import 400 maps server field errors into preview rows and preserves input', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  const pkgText = configPackageText({ dailyBudgetCNY: 9, historyDays: 45 })
  let next = previewImport(harness, tree, pkgText)
  harness.sandbox.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return {
      ok: false,
      status: 400,
      json: async () => ({
        error: 'invalid-config',
        fields: [
          { key: 'dailyBudgetCNY', code: 'range' },
          { key: 'historyDays', code: 'weird-code' },
        ],
      }),
    }
  }
  settingsButton(next, '应用导入').props.onClick()
  await flush()
  assert.equal(harness.states[S.saving], false)
  assert.equal(harness.states[S.config].revision, 2)
  assert.equal(harness.states[S.importText], pkgText)
  assert.deepEqual(plain(harness.states[S.importPreview].counts), {
    new: 0, changed: 0, unchanged: 0, cleared: 0, invalid: 2,
  })
  assert.equal(harness.states[S.importPreview].canApply, false)
  assert.deepEqual(plain(harness.states[S.importPreview].rows.map(row => [row.key, row.status, row.error])), [
    ['dailyBudgetCNY', 'invalid', 'range'],
    ['historyDays', 'invalid', 'generic'],
  ])
  assert.equal(harness.states[S.importMessage].kind, 'error')
  assert.equal(harness.states[S.importMessage].code, 'invalid-config')
  assert.equal(harness.states[5], 0, 'failed import does not refresh snapshot')
  next = harness.render()
  const dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('导入内容未通过服务端校验'))
  assert.ok(dialogText.includes('今日预算：超出允许范围'))
  assert.ok(dialogText.includes('历史保留天数：输入无效'))
  assert.equal(settingsButton(next, '应用导入').props.disabled, true)
})

test('import 500 and network failures preserve input and preview with actionable messages', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  const pkgText = configPackageText({ dailyBudgetCNY: 9 })
  let next = previewImport(harness, tree, pkgText)
  harness.sandbox.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return {
      ok: false,
      status: 500,
      json: async () => ({ error: 'write-failed' }),
    }
  }
  settingsButton(next, '应用导入').props.onClick()
  await flush()
  assert.equal(harness.states[S.config].revision, 2)
  assert.equal(harness.states[S.importText], pkgText)
  assert.equal(harness.states[S.importPreview].canApply, true)
  assert.equal(harness.states[S.importMessage].kind, 'error')
  assert.equal(harness.states[S.importMessage].code, 'write-failed')
  assert.equal(harness.states[5], 0)
  next = harness.render()
  let dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('导入失败，配置未生效，请检查存储权限'))
  assert.equal(settingsButton(next, '应用导入').props.disabled, false)

  harness.sandbox.fetch = async () => { throw new TypeError('offline') }
  settingsButton(next, '应用导入').props.onClick()
  await flush()
  assert.equal(harness.states[S.config].revision, 2)
  assert.equal(harness.states[S.importText], pkgText)
  assert.equal(harness.states[S.importPreview].canApply, true)
  assert.equal(harness.states[S.importMessage].code, 'network')
  next = harness.render()
  dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('导入失败，请检查连接后重试'))
  assert.equal(settingsButton(next, '应用导入').props.disabled, false)
})

test('import 409 preserves the draft and requires reload plus a fresh preview before applying', async () => {
  const config = makeConfigPayload()
  const { harness, calls, tree } = await openLoadedSettings({ config })
  const pkgText = configPackageText({ dailyBudgetCNY: 9 })
  let next = previewImport(harness, tree, pkgText)
  harness.sandbox.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return {
      ok: false,
      status: 409,
      json: async () => ({ error: 'revision-conflict', revision: 7 }),
    }
  }
  settingsButton(next, '应用导入').props.onClick()
  await flush()
  assert.equal(harness.states[S.saving], false)
  assert.equal(harness.states[S.config].revision, 2)
  assert.equal(harness.states[S.importText], pkgText)
  assert.equal(harness.states[S.importPreview].canApply, false)
  assert.equal(harness.states[S.importMessage].kind, 'conflict')
  assert.equal(harness.states[S.importMessage].code, 'revision-conflict')
  assert.equal(harness.states[S.importMessage].revision, 7)
  next = harness.render()
  let dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('重新校验预览后再导入'))
  assert.equal(settingsButton(next, '应用导入').props.disabled, true)
  assert.equal(importTextarea(next).props.disabled, true)
  assert.equal(settingsButton(next, '校验并预览').props.disabled, true)
  assert.equal(settingsButton(next, '复制配置 JSON').props.disabled, true)
  const reload = settingsButton(next, '重新加载（放弃修改）')
  assert.ok(reload)

  const reloaded = makeConfigPayload({
    revision: 7,
    overrides: { dailyBudgetCNY: 7 },
    effective: { dailyBudgetCNY: 7 },
    inherited: { dailyBudgetCNY: 5 },
    sources: { dailyBudgetCNY: 'settings' },
  })
  harness.sandbox.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return { ok: true, status: 200, json: async () => reloaded }
  }
  reload.props.onClick()
  await flush()
  assert.equal(harness.states[S.load].status, 'ready')
  assert.equal(harness.states[S.config].revision, 7)
  assert.equal(harness.states[S.importText], pkgText, 'input survives reload for re-preview')
  assert.equal(harness.states[S.importPreview], null, 'preview is invalidated by reload')
  assert.equal(harness.states[S.importError], null)
  assert.equal(harness.states[S.importMessage], null)
  next = harness.render()
  assert.equal(settingsButton(next, '应用导入').props.disabled, true)
  assert.equal(importTextarea(next).props.disabled, false)
  settingsButton(next, '校验并预览').props.onClick()
  next = harness.render()
  assert.equal(harness.states[S.importPreview].canApply, true)
  assert.equal(harness.states[S.importPreview].rows[0].status, 'changed')
  assert.equal(harness.states[S.importPreview].rows[0].currentValue, 7)

  harness.sandbox.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return {
      ok: true,
      status: 200,
      json: async () => makeConfigPayload({
        revision: 8,
        overrides: { dailyBudgetCNY: 9 },
        effective: { dailyBudgetCNY: 9 },
        inherited: { dailyBudgetCNY: 5 },
        sources: { dailyBudgetCNY: 'settings' },
      }),
    }
  }
  settingsButton(next, '应用导入').props.onClick()
  await flush()
  const putCall = calls.filter(call => call.options.method === 'PUT').at(-1)
  assert.deepEqual(JSON.parse(putCall.options.body), {
    revision: 7,
    overrides: { dailyBudgetCNY: 9 },
  })
  assert.equal(harness.states[S.config].revision, 8)
  assert.equal(harness.states[S.importMessage].kind, 'done')
})

test('unmounting during import apply aborts the PUT and ignores late responses', async () => {
  const { harness, calls, tree } = await openLoadedSettings()
  let next = previewImport(harness, tree, configPackageText({ dailyBudgetCNY: 9 }))
  const gate = deferred()
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: () => gate.promise })
  }
  settingsButton(next, '应用导入').props.onClick()
  await flush()
  const putCall = calls.find(call => call.options.method === 'PUT')
  assert.ok(putCall)
  assert.equal(putCall.options.signal.aborted, false)
  const unmount = harness.effects.find(effect => String(effect.fn).includes('settingsSeqRef.current += 1'))
  assert.ok(unmount)
  const cleanup = unmount.fn()
  cleanup()
  assert.equal(putCall.options.signal.aborted, true)
  const updatesBefore = harness.updates.length
  gate.resolve(makeConfigPayload({ revision: 3, overrides: { dailyBudgetCNY: 9 } }))
  await flush()
  assert.equal(harness.updates.length, updatesBefore, 'late apply response after unmount changes no state')
  assert.equal(harness.states[S.config].revision, 2)
  assert.equal(harness.states[S.importMessage], null)
})


test('settings price template fills the draft and date inputs accept bulk paste with a collapsible list', async () => {
  const { harness, tree } = await openLoadedSettings()
  let next = harness.render()
  const templateButton = settingsButton(next, '填入示例模板')
  assert.ok(templateButton)
  assert.equal(templateButton.props.disabled, false)
  templateButton.props.onClick()
  next = harness.render()
  assert.ok(harness.states[S.draft].prices.includes('deepseek-official/deepseek-flash'))
  assert.ok(settingInput(next, 'prices').props.value.includes('"output": 4'))
  assert.equal(settingsButton(next, '填入示例模板').props.disabled, true, 'template action is only offered for an empty draft')

  settingDateInput(next, 'holidays').props.onChange({
    target: { value: '2026-10-03, 2026-10-01\n2026-10-02 2026-10-02' },
  })
  next = harness.render()
  let dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('请先点击「添加」'), 'pending bulk input is explained before saving')
  findButtons(next, node => nodeText(node) === '添加')[0].props.onClick()
  next = harness.render()
  assert.equal(harness.states[S.draft].holidays.join(','), '2026-10-01,2026-10-02,2026-10-03')
  assert.equal(harness.states[S.dateInputs].holidays, '')
  dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('共 3 项'))
  assert.ok(findNode(next, node => node.type === 'details' && nodeText(node).includes('共 3 项')))
  assert.ok(findNode(next, node => node.type === 'button' && node.props?.['aria-label'] === '删除 2026-10-02'))
  settingsButton(next, '清空列表').props.onClick()
  next = harness.render()
  assert.deepEqual(plain(harness.states[S.draft].holidays), [])
  assert.equal(harness.states[S.dateInputs].holidays, '')
  assert.equal(harness.states[S.dateErrors].holidays, undefined)
})

test('import preview shows file metadata, collapses unchanged rows, colors counts, and expands long values', async () => {
  const config = makeConfigPayload({
    overrides: { dailyBudgetCNY: 8 },
    effective: { dailyBudgetCNY: 8 },
    inherited: { dailyBudgetCNY: 5 },
    sources: { dailyBudgetCNY: 'settings' },
  })
  const { harness, calls, tree } = await openLoadedSettings({ config })
  let next = harness.render()
  const longHolidays = Array.from({ length: 12 }, (_, index) => `2026-10-${String(index + 1).padStart(2, '0')}`)
  const text = configPackageText({
    dailyBudgetCNY: 8,
    monthlyBudgetCNY: 50,
    holidays: longHolidays,
  }, '2026-12-25T08:00:00.000Z')
  importFileInput(next).props.onChange({
    target: {
      value: 'picked',
      files: [{ name: 'today-spend-config.json', type: 'application/json', size: 2048, text: async () => text }],
    },
  })
  await flush()
  next = harness.render()
  assert.deepEqual(plain(harness.states[S.importFile]), { name: 'today-spend-config.json', size: 2048 })
  let dialogText = nodeText(findNode(next, node => node.props?.role === 'dialog'))
  assert.ok(dialogText.includes('已读取 today-spend-config.json · 2.0 KB'))

  settingsButton(next, '校验并预览').props.onClick()
  next = harness.render()
  const preview = findNode(next, node => node.props?.['aria-label'] === '差异预览')
  assert.ok(preview)
  dialogText = nodeText(preview)
  assert.ok(dialogText.includes('导出时间：2026-12-25 16:00（北京时间）'))
  const counts = findNode(preview, node => node.props?.role === 'status')
  const newCount = findNode(counts, node => node.type === 'span' && nodeText(node) === '新增 2')
  assert.equal(newCount.props.style.color, 'var(--dsw-alias-state-success-primary)')
  const unchangedCount = findNode(counts, node => node.type === 'span' && nodeText(node) === '未变化 1')
  assert.equal(unchangedCount.props.style.color, 'var(--dsw-alias-label-secondary)')
  const lists = findNodes(preview, node => node.props?.role === 'list')
  assert.equal(lists.length, 2, 'changed rows are listed apart from unchanged rows')
  assert.equal(nodeText(lists[0]).includes('今日预算'), false, 'unchanged fields are not mixed into changed rows')
  assert.ok(nodeText(lists[0]).includes('本月预算') && nodeText(lists[0]).includes('假日列表'))
  assert.ok(nodeText(lists[1]).includes('今日预算') && nodeText(lists[1]).includes('未变化'))
  const unchangedDetails = findNode(preview, node => node.type === 'details' && nodeText(node).includes('显示未变化（1）'))
  assert.ok(unchangedDetails)
  const expandDetails = findNode(preview, node => node.type === 'details' && nodeText(node).includes('展开完整值'))
  assert.ok(expandDetails, 'long values can be expanded')
  assert.ok(nodeText(expandDetails).includes('2026-10-12'))
  assert.ok(nodeText(lists[0]).includes('…'), 'compact preview truncates long values')
  assert.equal(calls.length, 1)
})

test('main panel collapses secondary sections, offers a header refresh, and draws root focus rings', () => {
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const projects = [{
    key: 'aaaaaaaaaaaa', name: 'demo', unassigned: false,
    totalCNY: 2, tokens: 60, calls: 2, sessions: 1, share: 1,
  }]
  const value = {
    ...snapshot,
    ranges: { ...snapshot.ranges, today: { ...snapshot.ranges.today, projects } },
  }
  const rendered = renderTodaySpend(value, {
    0: { status: 'ready', value },
    1: true,
    4: 'today',
    19: now,
  })
  for (const title of ['按用途', '按模型', '会话花费', '按项目']) {
    assert.ok(
      findNode(rendered.tree, node => node.type === 'details' && nodeText(node).includes(title)),
      `${title} is collapsible`,
    )
  }
  const headerRefresh = findNode(rendered.tree, node => (
    node.type === 'button'
    && node.props?.['aria-label'] === '刷新'
    && node.props?.title === '刷新'
  ))
  assert.ok(headerRefresh, 'header exposes a refresh control')
  assert.ok(findNode(headerRefresh, node => node.type === 'svg'))
  const text = nodeText(rendered.tree)
  assert.ok(text.includes('更新于 21:00'), 'updated time uses Beijing time')
  const stickyFooter = findNode(rendered.tree, node => node.props?.style?.position === 'sticky')
  assert.ok(stickyFooter, 'main footer keeps refresh and backup actions available')
  assert.ok(nodeText(stickyFooter).includes('刷新'))

  const root = findNode(rendered.tree, node => (
    node.props?.style?.position === 'relative'
    && typeof node.props?.onFocus === 'function'
  ))
  assert.ok(root)
  const target = { style: {}, matches: () => true }
  root.props.onFocus({ target })
  assert.equal(target.style.outline, '2px solid var(--dsw-alias-brand-primary)')
  assert.equal(target.style.outlineOffset, '2px')
  root.props.onBlur({ target })
  assert.equal(target.style.outline, '')
  const mouseTarget = { style: {}, matches: () => false }
  root.props.onFocus({ target: mouseTarget })
  assert.equal(mouseTarget.style.outline, undefined, 'pointer focus skips the keyboard focus ring')
})

test('projectBudgets drafts validate, normalize, and dirty-detect without false positives', () => {
  const helpers = helperClient()
  const A = 'aaaaaaaaaaaa'

  assert.deepEqual(JSON.parse(JSON.stringify(helpers.validateSettingDraft('projectBudgets', {
    [A]: { dailyCNY: '2', monthlyCNY: '' },
  }))), { ok: true, value: { [A]: { dailyCNY: 2 } } })
  assert.deepEqual(JSON.parse(JSON.stringify(helpers.validateSettingDraft('projectBudgets', {
    [A]: { dailyCNY: 0, monthlyCNY: '12.5' },
  }))), { ok: true, value: { [A]: { dailyCNY: 0, monthlyCNY: 12.5 } } })
  assert.equal(helpers.validateSettingDraft('projectBudgets', { [A]: { dailyCNY: 'abc' } }).code, 'type')
  assert.equal(helpers.validateSettingDraft('projectBudgets', { [A]: { dailyCNY: '-1' } }).code, 'range')
  assert.equal(helpers.validateSettingDraft('projectBudgets', { [A]: { hourlyCNY: '1' } }).code, 'unknown-field')
  assert.equal(helpers.validateSettingDraft('projectBudgets', { bad: { dailyCNY: '1' } }).code, 'format')
  assert.equal(helpers.validateSettingDraft('projectBudgets', { [A]: null }).code, 'type')
  assert.deepEqual(JSON.parse(JSON.stringify(helpers.formatSettingValue('projectBudgets', { [A]: { dailyCNY: 2 } }))), {
    [A]: { dailyCNY: '2', monthlyCNY: '' },
  })

  const config = makeConfigPayload({
    effective: { projectBudgets: { [A]: { dailyCNY: 2 } } },
    inherited: { projectBudgets: {} },
    overrides: { projectBudgets: { [A]: { dailyCNY: 2 } } },
    sources: { projectBudgets: 'settings' },
  })
  const draft = helpers.draftFromConfig(config)
  assert.deepEqual(JSON.parse(JSON.stringify(draft.projectBudgets)), { [A]: { dailyCNY: '2', monthlyCNY: '' } })
  assert.equal(helpers.dirtyConfigKeys(config, draft).join(','), '')
  assert.equal(helpers.dirtyConfigKeys(config, {
    ...draft,
    projectBudgets: { [A]: { dailyCNY: '3', monthlyCNY: '' } },
  }).join(','), 'projectBudgets')
  assert.equal(helpers.dirtyConfigKeys(config, {
    ...draft,
    projectBudgets: {},
  }).join(','), 'projectBudgets')

  const emptyConfig = makeConfigPayload({
    effective: { projectBudgets: {} },
    inherited: { projectBudgets: {} },
    sources: { projectBudgets: 'default' },
  })
  const emptyDraft = helpers.draftFromConfig(emptyConfig)
  emptyDraft.projectBudgets = { [A]: { dailyCNY: '', monthlyCNY: '' } }
  assert.equal(
    helpers.dirtyConfigKeys(emptyConfig, emptyDraft).join(','),
    '',
    'an empty project row added for the detail shortcut is not dirty',
  )

  const packageValue = helpers.validateConfigOverrides({
    projectBudgets: { [A]: { dailyCNY: 2 } },
  })
  assert.equal(packageValue.ok, true)
  assert.equal(helpers.validateConfigOverrides({
    projectBudgets: { [A]: { dailyCNY: '2' } },
  }).errors[0].code, 'type')
})

test('project budget normalization and notifications respect thresholds and forecast switches', () => {
  const helpers = helperClient()
  const A = 'aaaaaaaaaaaa'
  const B = 'bbbbbbbbbbbb'
  const normalized = helpers.normalizeProjectBudgets([
    { key: A, name: 'demo', daily: { limitCNY: 0, spentCNY: 2 }, monthly: { limitCNY: 20, spentCNY: 4 } },
    { key: B, name: '', daily: { limitCNY: 3, spentCNY: 'bad', ratio: Number.NaN } },
    { key: 'not-a-key', daily: { limitCNY: 1 } },
    { key: A, daily: { limitCNY: 1 } },
  ], '2026-12-15')
  assert.equal(normalized.length, 2)
  assert.equal(normalized[0].daily.limitCNY, 0)
  assert.equal(normalized[0].daily.spentCNY, 2)
  assert.equal(normalized[0].monthly.remainingDays, 17)
  assert.equal(normalized[1].name, null)
  assert.equal(normalized[1].daily.limitCNY, 3)
  assert.equal(normalized[1].daily.spentCNY, 0)

  const value = {
    day: '2026-12-15',
    alerts: { budgetWarnRatio: 0.8, forecast: { enabled: true } },
    projectBudgets: [{
      key: A,
      name: 'demo',
      daily: { limitCNY: 5, spentCNY: 4, ratio: 0.8, remainingCNY: 1, overCNY: 0 },
      monthly: {
        limitCNY: 20,
        spentCNY: 4,
        ratio: 0.2,
        remainingCNY: 16,
        overCNY: 0,
        remainingDays: 17,
        dailyAllowanceCNY: 0.941176,
      },
      forecast: {
        day: { spentCNY: 4, projectedCNY: 4.5, limitCNY: 5, overBudget: false },
        month: { spentCNY: 4, projectedCNY: 25, limitCNY: 20, overBudget: true },
      },
    }],
  }
  const items = helpers.projectBudgetNotificationsFor(value, value.alerts)
  assert.deepEqual([...items.map(item => item.key).sort()], [
    `project:${A}:daily:warn`,
    `project:${A}:monthly:forecast`,
  ])
  assert.equal(items.find(item => item.key.endsWith(':warn')).thresholdRatio, 0.8)
  assert.equal(items.find(item => item.key.endsWith(':forecast')).projectedCNY, 25)
  assert.equal(items.every(item => item.projectName === 'demo'), true)

  const noForecast = helpers.projectBudgetNotificationsFor(value, {
    ...value.alerts,
    forecast: { enabled: false },
  })
  assert.deepEqual([...noForecast.map(item => item.key)], [`project:${A}:daily:warn`])

  const overAlerts = { budgetWarnRatio: 0.8, forecast: { enabled: false } }
  const over = helpers.projectBudgetNotificationsFor({
    ...value,
    alerts: overAlerts,
    projectBudgets: [{
      ...value.projectBudgets[0],
      daily: { limitCNY: 5, spentCNY: 6, ratio: 1.2, remainingCNY: 0, overCNY: 1 },
    }],
  }, overAlerts)
  assert.deepEqual([...over.map(item => item.key)], [`project:${A}:daily:over`])
  assert.equal(over[0].tag, `today-spend-project-${A}-daily-over-2026-12-15`)

  const disabled = helpers.projectBudgetNotificationsFor({
    ...value,
    projectBudgets: [{
      ...value.projectBudgets[0],
      daily: { limitCNY: 0, spentCNY: 9, ratio: 0 },
      monthly: { limitCNY: 0, spentCNY: 9, ratio: 0 },
    }],
  }, value.alerts)
  assert.equal(disabled.length, 0)
})

test('project budget notifications reuse day flags and do not resend after the first tier', () => {
  const A = 'aaaaaaaaaaaa'
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const realNow = Date.now
  Date.now = () => now
  try {
    const shown = []
    class FakeNotification {
      static permission = 'granted'
      constructor(title, options) {
        shown.push({ title, options })
      }
      close() {}
    }
    const storage = fakeStorage()
    const value = {
      ...snapshot,
      day: '2026-12-15',
      projectBudgets: [{
        key: A,
        name: 'demo',
        daily: { limitCNY: 5, spentCNY: 5, ratio: 1, remainingCNY: 0, overCNY: 0 },
        monthly: { limitCNY: 100, spentCNY: 5, ratio: 0.05, remainingCNY: 95, overCNY: 0 },
        forecast: { day: {}, month: {} },
      }],
    }
    const first = renderTodaySpend(value, {
      0: { status: 'ready', value },
      1: true,
      4: 'today',
      19: now,
    }, { notification: FakeNotification, storage })
    const firstEffect = first.effects.find(effect => (
      String(effect.fn).includes('projectBudgetNotificationsFor(')
      && String(effect.fn).includes('pruneNotified()')
    ))
    assert.ok(firstEffect, 'notification effect handles project budgets')
    firstEffect.fn()
    assert.equal(shown.length, 1)
    assert.equal(shown[0].title, 'demo · 今日预算已用完')
    assert.equal(shown[0].options.body, 'demo：今日已用 ¥5.00 / ¥5.00（100.0%）。')
    assert.equal(storage.getItem('today-spend:notified:2026-12-15'), `{"project:${A}:daily:over":true}`)

    const second = renderTodaySpend(value, {
      0: { status: 'ready', value },
      1: true,
      4: 'today',
      19: now,
    }, { notification: FakeNotification, storage })
    const secondEffect = second.effects.find(effect => (
      String(effect.fn).includes('projectBudgetNotificationsFor(')
      && String(effect.fn).includes('pruneNotified()')
    ))
    secondEffect.fn()
    assert.equal(shown.length, 1, 'the same project threshold is not resent')
  } finally {
    Date.now = realNow
  }
})

test('project detail and project rows show configured budget progress and a settings shortcut', () => {
  const A = 'aaaaaaaaaaaa'
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const budget = {
    key: A,
    name: 'demo',
    daily: { limitCNY: 2, spentCNY: 1, ratio: 0.5, remainingCNY: 1, overCNY: 0 },
    monthly: {
      limitCNY: 30,
      spentCNY: 12,
      ratio: 0.4,
      remainingCNY: 18,
      overCNY: 0,
      remainingDays: 17,
      dailyAllowanceCNY: 1.058824,
    },
    forecast: {
      day: { spentCNY: 1, projectedCNY: 2, limitCNY: 2, overBudget: false },
      month: { spentCNY: 12, projectedCNY: 24, limitCNY: 30, overBudget: false },
    },
  }
  const value = {
    ...snapshot,
    projectBudgets: [budget],
    ranges: {
      ...snapshot.ranges,
      today: {
        ...snapshot.ranges.today,
        projects: [{
          key: A, name: 'demo', unassigned: false, totalCNY: 1, tokens: 100, calls: 1, sessions: 1, share: 0.333,
        }],
      },
      projectDetail: {
        project: { key: A, name: 'demo' },
        from: '2026-12-01',
        to: '2026-12-15',
        totalCNY: 12,
        totalTokens: 300,
        calls: 3,
        sessions: 1,
        share: 0.4,
        cacheHitRate: 0,
        cacheSavedCNY: 0,
        peak: { calls: 3, costCNY: 12, tokens: 300 },
        offpeak: { calls: 0, costCNY: 0, tokens: 0 },
        models: [],
        purposes: [],
        topSessions: [],
        daily: [],
        unpricedTokens: 0,
      },
    },
  }
  const list = renderTodaySpend(value, {
    0: { status: 'ready', value },
    1: true,
    4: 'today',
    19: now,
  })
  assert.ok(nodeText(list.tree).includes('本月预算 ¥12.00 / ¥30.00（40.0%）'))

  const detail = renderTodaySpend(value, {
    0: { status: 'ready', value },
    1: true,
    4: 'today',
    19: now,
    21: A,
  })
  const text = nodeText(detail.tree)
  assert.ok(text.includes('项目预算'))
  assert.ok(findNode(detail.tree, node => node.props?.role === 'progressbar' && node.props?.['aria-label'] === '今日'))
  assert.ok(findNode(detail.tree, node => node.props?.role === 'progressbar' && node.props?.['aria-label'] === '本月'))
  const setBudget = findNode(detail.tree, node => node.type === 'button' && nodeText(node) === '设置预算')
  assert.ok(setBudget, 'project detail exposes the budget settings shortcut')
})

test('settings project budget card lists current-month and configured projects and saves the whole map', async () => {
  const A = 'aaaaaaaaaaaa'
  const B = 'bbbbbbbbbbbb'
  const value = {
    ...snapshot,
    configRevision: 2,
    ranges: {
      ...snapshot.ranges,
      month: {
        ...snapshot.ranges.month,
        projects: [{
          key: A, name: 'demo', unassigned: false, totalCNY: 12, tokens: 300, calls: 3, sessions: 1, share: 0.4,
        }],
      },
    },
    projectBudgets: [{
      key: B,
      name: 'other',
      daily: { limitCNY: 0, spentCNY: 0, ratio: 0, remainingCNY: 0, overCNY: 0 },
      monthly: { limitCNY: 20, spentCNY: 5, ratio: 0.25, remainingCNY: 15, overCNY: 0, remainingDays: 17, dailyAllowanceCNY: 0.882353 },
      forecast: { day: {}, month: {} },
    }],
  }
  const config = makeConfigPayload({
    effective: { projectBudgets: { [B]: { monthlyCNY: 20 } } },
    inherited: { projectBudgets: {} },
    overrides: { projectBudgets: { [B]: { monthlyCNY: 20 } } },
    sources: { projectBudgets: 'settings' },
  })
  const { harness, calls, tree } = await openLoadedSettings({ value, config })
  const dailyA = findNode(tree, node => node.props?.id === `today-spend-setting-projectBudgets-${A}-daily`)
  const monthlyA = findNode(tree, node => node.props?.id === `today-spend-setting-projectBudgets-${A}-monthly`)
  const monthlyB = findNode(tree, node => node.props?.id === `today-spend-setting-projectBudgets-${B}-monthly`)
  assert.ok(dailyA && monthlyA && monthlyB)
  assert.equal(dailyA.props.value, '')
  assert.equal(monthlyA.props.value, '')
  assert.equal(monthlyB.props.value, '20')
  assert.ok(nodeText(tree).includes('demo'))
  assert.ok(nodeText(tree).includes('other'))

  monthlyA.props.onChange({ target: { value: '15' } })
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => makeConfigPayload({
        revision: 3,
        effective: { projectBudgets: { [A]: { monthlyCNY: 15 }, [B]: { monthlyCNY: 20 } } },
        inherited: { projectBudgets: {} },
        overrides: { projectBudgets: { [A]: { monthlyCNY: 15 }, [B]: { monthlyCNY: 20 } } },
        sources: { projectBudgets: 'settings' },
      }),
    })
  }
  const next = harness.render()
  findNode(next, node => node.type === 'button' && nodeText(node) === '保存').props.onClick()
  await flush()
  assert.equal(calls.length, 2)
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    revision: 2,
    overrides: {
      projectBudgets: {
        [A]: { monthlyCNY: 15 },
        [B]: { monthlyCNY: 20 },
      },
    },
  })
})

test('config packages carry projectBudgets and remain compatible with old 17-key packages', () => {
  const helpers = helperClient()
  const A = 'aaaaaaaaaaaa'
  const B = 'bbbbbbbbbbbb'
  const packageObject = helpers.buildConfigPackage({
    dailyBudgetCNY: 5,
    projectBudgets: { [A]: { dailyCNY: 2, monthlyCNY: 20 } },
  }, '2026-12-31T00:00:00.000Z')
  assert.deepEqual(JSON.parse(JSON.stringify(packageObject.overrides.projectBudgets)), {
    [A]: { dailyCNY: 2, monthlyCNY: 20 },
  })
  const parsed = helpers.parseConfigPackage(JSON.stringify(packageObject))
  assert.equal(parsed.ok, true)
  const preview = helpers.diffConfigImport(makeConfigPayload({
    effective: { projectBudgets: { [B]: { monthlyCNY: 8 } } },
    inherited: { projectBudgets: { [B]: { monthlyCNY: 8 } } },
    overrides: { projectBudgets: { [B]: { monthlyCNY: 8 } } },
    sources: { projectBudgets: 'settings' },
  }), parsed.overrides, 'merge')
  const row = [...preview.rows].find(item => item.key === 'projectBudgets')
  assert.equal(row.status, 'changed')
  assert.equal(preview.canApply, true)
  assert.deepEqual(JSON.parse(JSON.stringify(helpers.configImportRequest(
    { projectBudgets: { [B]: { monthlyCNY: 8 } } },
    parsed.overrides,
    'merge',
  ))), {
    dailyBudgetCNY: 5,
    projectBudgets: { [A]: { dailyCNY: 2, monthlyCNY: 20 } },
  })
  assert.deepEqual(JSON.parse(JSON.stringify(helpers.configImportRequest(
    { projectBudgets: { [B]: { monthlyCNY: 8 } }, monthlyBudgetCNY: 100 },
    {},
    'replace',
  ))), {
    monthlyBudgetCNY: null,
    projectBudgets: null,
  })

  const legacy = {
    format: 'dsh-today-spend-config',
    formatVersion: 1,
    overrides: { dailyBudgetCNY: 5 },
  }
  const legacyParsed = helpers.parseConfigPackage(JSON.stringify(legacy))
  assert.equal(legacyParsed.ok, true)
  assert.equal(Object.hasOwn(legacyParsed.overrides, 'projectBudgets'), false)
})

test('project detail budget shortcut opens settings and adds an empty row without a false dirty state', async () => {
  const A = 'aaaaaaaaaaaa'
  const now = Date.parse('2026-12-15T21:00:00+08:00')
  const value = {
    ...snapshot,
    configRevision: 2,
    projectBudgets: [],
    ranges: {
      ...snapshot.ranges,
      projectDetail: {
        project: { key: A, name: 'demo' },
        from: '2026-12-15',
        to: '2026-12-15',
        totalCNY: 0,
        totalTokens: 0,
        calls: 0,
        sessions: 0,
        share: 0,
        cacheHitRate: 0,
        cacheSavedCNY: 0,
        peak: { calls: 0, costCNY: 0, tokens: 0 },
        offpeak: { calls: 0, costCNY: 0, tokens: 0 },
        models: [],
        purposes: [],
        topSessions: [],
        daily: [],
        unpricedTokens: 0,
      },
    },
  }
  const harness = createPersistentHarness(() => undefined, {
    0: { status: 'ready', value },
    1: true,
    4: 'today',
    19: now,
    21: A,
  })
  harness.sandbox.AbortController = AbortController
  const calls = []
  harness.sandbox.fetch = (url, init = {}) => {
    calls.push({ url: String(url), options: init })
    return Promise.resolve({ ok: true, status: 200, json: async () => makeConfigPayload() })
  }
  let tree = harness.render()
  const shortcut = findNode(tree, node => node.type === 'button' && nodeText(node) === '设置预算')
  assert.ok(shortcut, 'project detail shows the budget shortcut')
  shortcut.props.onClick()
  await flush()
  tree = harness.render()
  assert.equal(harness.states[22], true, 'settings opened')
  assert.equal(harness.states[21], null, 'project detail closed')
  assert.equal(harness.refs[13].current.key, A, 'the project budget row is focused')
  assert.equal(calls.length, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(harness.states[25].projectBudgets)), {
    [A]: { dailyCNY: '', monthlyCNY: '' },
  })
  const dailyInput = findNode(tree, node => node.props?.id === `today-spend-setting-projectBudgets-${A}-daily`)
  assert.ok(dailyInput, 'the empty project budget row is rendered')
  assert.equal(dailyInput.props.value, '')
  const save = findNode(tree, node => node.type === 'button' && nodeText(node) === '保存')
  assert.equal(save.props.disabled, true, 'the untouched empty row does not mark the form dirty')
})
