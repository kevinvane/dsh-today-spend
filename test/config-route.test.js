import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import {
  CONFIG_KEYS,
  defaultConfig,
  readConfigFile,
} from '../config.js'
import { resolvePricing } from '../pricing.js'

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-config-route-'))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function createContext(home, warnEntries) {
  const routes = []
  const tools = new Map()
  const toolRegistrations = []
  const disposers = []
  const ctx = {
    get(name) {
      return name === 'profileContext' ? { home, name: 'test' } : undefined
    },
    logger: {
      warn(...args) {
        warnEntries.push(args)
      },
    },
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
        const record = { name: definition.name, definition, disposed: 0 }
        toolRegistrations.push(record)
        tools.set(definition.name, definition)
        return () => {
          record.disposed += 1
          if (tools.get(definition.name) === definition) tools.delete(definition.name)
        }
      },
    },
    sessionQuery: {
      async listSessions() {
        return []
      },
      async readSession() {
        return { inheritedEventCount: 0, events: [] }
      },
    },
  }
  return { ctx, routes, tools, toolRegistrations, disposers, warnEntries }
}

async function startPlugin(home, patch = {}, warnEntries = []) {
  const state = createContext(home, warnEntries)
  await apply(state.ctx, patch)
  await new Promise(resolve => setTimeout(resolve, 0))
  let closed = false
  return {
    ...state,
    configRoute: state.routes.find(route => route.path === '/api/today-spend/config'),
    snapshotRoute: state.routes.find(route => route.path === '/api/today-spend'),
    async close() {
      if (closed) return
      closed = true
      for (const dispose of [...state.disposers].reverse()) await dispose()
    },
  }
}

async function configGet(app) {
  const response = await app.configRoute.fetch(new Request('http://localhost/api/today-spend/config'))
  return { response, body: await response.json() }
}

async function configPut(app, payload) {
  const response = await app.configRoute.fetch(new Request('http://localhost/api/today-spend/config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  }))
  return { response, body: await response.json() }
}

function configFileFor(home) {
  return path.join(home, 'storages', 'today-spend', 'config-test.json')
}

test('config GET exposes defaults, resolved prices, sources and snapshot revision', async () => {
  await withTempDir(async home => {
    const app = await startPlugin(home)
    try {
      assert.ok(app.configRoute !== undefined)
      assert.deepEqual(app.configRoute.methods, ['GET', 'PUT'])
      assert.equal(app.configRoute.requestBody, 'buffered')
      assert.equal(app.routes.length, 4)

      const { response, body } = await configGet(app)
      assert.equal(response.status, 200)
      assert.equal(body.revision, 0)
      assert.deepEqual(body.effective, defaultConfig())
      assert.deepEqual(body.inherited, defaultConfig())
      assert.deepEqual(body.defaults, defaultConfig())
      assert.deepEqual(body.overrides, {})
      assert.deepEqual(body.sources, Object.fromEntries(CONFIG_KEYS.map(key => [key, 'default'])))
      assert.deepEqual(body.resolvedPrices, resolvePricing({}).prices)
      assert.deepEqual(body.warnings, [])
      assert.ok(!JSON.stringify(body).includes(home))

      const snapshot = await app.snapshotRoute.fetch(new Request('http://localhost/api/today-spend'))
        .then(res => res.json())
      assert.equal(snapshot.configRevision, 0)
      assert.deepEqual(app.tools.size, 2)
      assert.deepEqual([...app.tools.keys()].sort(), ['spend_report', 'today_spend'])
    } finally {
      await app.close()
    }
  })
})

test('PUT config persists all fields, hot applies, rebuilds tools, and survives restart', async () => {
  await withTempDir(async home => {
    const patch = {
      dailyBudgetCNY: 7,
      prices: { 'deepseek-flash': { output: 5 } },
      holidays: ['2026-05-01'],
    }
    const app = await startPlugin(home, patch)
    let restarted
    try {
      const initialToolRecords = [...app.toolRegistrations]
      assert.equal(initialToolRecords.length, 2)

      const overrides = {
        dailyBudgetCNY: 2,
        monthlyBudgetCNY: 50,
        historyDays: 40,
        peakMultiplier: 3,
        holidayCalendar: true,
        holidays: ['2026-10-02', '2026-10-01', '2026-10-01'],
        makeupWorkdays: ['2026-10-10'],
        prices: {
          'deepseek-flash': { output: 8 },
          'deepseek-official/deepseek-flash': { cacheHit: 0.2 },
        },
        budgetWarnRatio: 0.5,
        anomalyAlerts: false,
        anomalyMultiplier: 4,
        anomalyMinCNY: 0,
        anomalyLookbackDays: 9,
        forecastAlerts: true,
        quietHoursEnabled: true,
        quietHoursStart: '23:15',
        quietHoursEnd: '06:45',
        projectBudgets: {
          abcdef012345: { dailyCNY: 1.5, monthlyCNY: 20 },
        },
      }
      const { response, body } = await configPut(app, { revision: 0, overrides })
      assert.equal(response.status, 200)
      assert.equal(body.revision, 1)
      assert.equal(body.effective.dailyBudgetCNY, 2)
      assert.equal(body.effective.monthlyBudgetCNY, 50)
      assert.equal(body.effective.historyDays, 40)
      assert.equal(body.effective.peakMultiplier, 3)
      assert.equal(body.effective.holidayCalendar, true)
      assert.deepEqual(body.effective.holidays, ['2026-10-01', '2026-10-02'])
      assert.deepEqual(body.effective.makeupWorkdays, ['2026-10-10'])
      assert.deepEqual(body.effective.prices, overrides.prices)
      assert.equal(body.effective.budgetWarnRatio, 0.5)
      assert.equal(body.effective.anomalyAlerts, false)
      assert.equal(body.effective.anomalyMultiplier, 4)
      assert.equal(body.effective.anomalyMinCNY, 0)
      assert.equal(body.effective.anomalyLookbackDays, 9)
      assert.equal(body.effective.forecastAlerts, true)
      assert.equal(body.effective.quietHoursEnabled, true)
      assert.equal(body.effective.quietHoursStart, '23:15')
      assert.equal(body.effective.quietHoursEnd, '06:45')
      assert.deepEqual(body.effective.projectBudgets, overrides.projectBudgets)
      assert.equal(body.inherited.dailyBudgetCNY, 7)
      assert.deepEqual(body.inherited.prices, patch.prices)
      assert.deepEqual(body.inherited.holidays, patch.holidays)
      assert.ok(CONFIG_KEYS.every(key => body.sources[key] === 'settings'))
      assert.deepEqual(body.overrides, {
        ...overrides,
        holidays: ['2026-10-01', '2026-10-02'],
      })
      assert.deepEqual(body.warnings, [])
      assert.equal(body.resolvedPrices['deepseek-flash'].output, 8)
      assert.equal(body.resolvedPrices['deepseek-official/deepseek-flash'].cacheHit, 0.2)
      assert.equal(body.resolvedPrices['deepseek-official/deepseek-flash'].output, 8)

      const file = await readConfigFile(configFileFor(home))
      assert.equal(file.revision, 1)
      assert.deepEqual(file.overrides, body.overrides)
      assert.equal((await fs.stat(configFileFor(home))).mode & 0o777, 0o600)

      const snapshot = await app.snapshotRoute.fetch(new Request('http://localhost/api/today-spend'))
        .then(res => res.json())
      assert.equal(snapshot.configRevision, 1)
      assert.equal(snapshot.budgets.daily.limitCNY, 2)
      assert.equal(snapshot.budgets.monthly.limitCNY, 50)
      assert.equal(snapshot.alerts.budgetWarnRatio, 0.5)
      assert.equal(snapshot.alerts.anomaly.enabled, false)
      assert.equal(snapshot.alerts.anomaly.multiplier, 4)
      assert.equal(snapshot.alerts.anomaly.minCNY, 0)
      assert.equal(snapshot.alerts.anomaly.lookbackDays, 9)
      assert.deepEqual(snapshot.alerts.forecast, { enabled: true })
      assert.deepEqual(snapshot.alerts.quietHours, {
        enabled: true,
        start: '23:15',
        end: '06:45',
      })
      assert.equal(snapshot.peakMultiplier, 3)

      assert.equal(app.tools.size, 2)
      assert.equal(app.toolRegistrations.length, 4)
      for (const record of initialToolRecords) assert.equal(record.disposed, 1)
      const todayTool = app.tools.get('today_spend')
      const reportTool = app.tools.get('spend_report')
      assert.match(todayTool.description, /按当前配置价格（高峰 3 倍）计算/)
      assert.match(reportTool.description, /并应用配置的 holidays \/ makeupWorkdays 覆盖/)
      const rendered = todayTool.output.render(undefined, await todayTool.execute())[0].text
      assert.match(rendered, /提醒设置：预算警戒线 50%；异常提醒已关闭；预测超支提醒已开启；免打扰 23:15–06:45（北京时间）。/)
      assert.match(rendered, /金额按当前配置价格（高峰 3 倍）估算/)

      await app.close()
      restarted = await startPlugin(home, patch)
      const after = await configGet(restarted)
      assert.equal(after.body.revision, 1)
      assert.deepEqual(after.body.effective, body.effective)
      assert.deepEqual(after.body.overrides, body.overrides)
      assert.ok(CONFIG_KEYS.every(key => after.body.sources[key] === 'settings'))
      const restartedSnapshot = await restarted.snapshotRoute.fetch(new Request('http://localhost/api/today-spend'))
        .then(res => res.json())
      assert.equal(restartedSnapshot.configRevision, 1)
      assert.equal(restartedSnapshot.budgets.daily.limitCNY, 2)
      assert.equal(restarted.tools.size, 2)
      assert.match(restarted.tools.get('spend_report').description, /并应用配置的 holidays \/ makeupWorkdays 覆盖/)
    } finally {
      try {
        await app.close()
      } catch {
        // Already closed before restart.
      }
      if (restarted !== undefined) await restarted.close()
    }
  })
})

test('null clears overrides back to patch or defaults and empty overrides is a no-op', async () => {
  await withTempDir(async home => {
    const patch = {
      dailyBudgetCNY: 7,
      monthlyBudgetCNY: 120,
      prices: { 'deepseek-flash': { output: 5 } },
      holidays: ['2026-05-01'],
    }
    const app = await startPlugin(home, patch)
    try {
      let result = await configPut(app, {
        revision: 0,
        overrides: {
          dailyBudgetCNY: 2,
          monthlyBudgetCNY: 0,
          prices: { 'deepseek-v4-pro': { output: 9 } },
          holidays: ['2026-06-01'],
        },
      })
      assert.equal(result.response.status, 200)
      assert.equal(result.body.revision, 1)
      assert.equal(result.body.effective.dailyBudgetCNY, 2)
      assert.equal(result.body.effective.monthlyBudgetCNY, 0)
      assert.deepEqual(result.body.effective.prices, { 'deepseek-v4-pro': { output: 9 } })
      assert.equal(result.body.sources.prices, 'settings')
      assert.equal(result.body.sources.dailyBudgetCNY, 'settings')

      result = await configPut(app, { revision: 1, overrides: {} })
      assert.equal(result.response.status, 200)
      assert.equal(result.body.revision, 1, 'empty patch does not rewrite')
      assert.equal((await readConfigFile(configFileFor(home))).revision, 1)

      result = await configPut(app, {
        revision: 1,
        overrides: {
          dailyBudgetCNY: null,
          monthlyBudgetCNY: null,
          prices: null,
          holidays: null,
        },
      })
      assert.equal(result.response.status, 200)
      assert.equal(result.body.revision, 2)
      assert.equal(result.body.effective.dailyBudgetCNY, 7)
      assert.equal(result.body.effective.monthlyBudgetCNY, 120)
      assert.equal(result.body.sources.dailyBudgetCNY, 'patch')
      assert.deepEqual(result.body.effective.prices, patch.prices)
      assert.deepEqual(result.body.effective.holidays, patch.holidays)
      assert.equal(result.body.sources.prices, 'patch')
      assert.deepEqual(result.body.overrides, {})

      result = await configPut(app, { revision: 2, overrides: { historyDays: 31 } })
      assert.equal(result.response.status, 200)
      assert.equal(result.body.revision, 3)
      result = await configPut(app, { revision: 3, overrides: { historyDays: null } })
      assert.equal(result.response.status, 200)
      assert.equal(result.body.revision, 4)
      assert.equal(result.body.effective.historyDays, 35)
      assert.equal(result.body.sources.historyDays, 'default')
    } finally {
      await app.close()
    }
  })
})

test('PUT rejects invalid fields with all field codes and leaves disk and memory unchanged', async () => {
  await withTempDir(async home => {
    const app = await startPlugin(home)
    try {
      const { response, body } = await configPut(app, {
        revision: 0,
        overrides: {
          historyDays: 5,
          peakMultiplier: 0,
          anomalyAlerts: 'yes',
          forecastAlerts: 1,
          quietHoursEnabled: 'false',
          quietHoursStart: '24:00',
          quietHoursEnd: '8:00',
          prices: { 'deepseek-flash': { output: 7, bogus: 1 } },
          holidays: ['2026-02-30'],
        },
      })
      assert.equal(response.status, 400)
      assert.deepEqual(body, {
        error: 'invalid-config',
        fields: [
          { key: 'historyDays', code: 'range' },
          { key: 'peakMultiplier', code: 'range' },
          { key: 'anomalyAlerts', code: 'type' },
          { key: 'forecastAlerts', code: 'type' },
          { key: 'quietHoursEnabled', code: 'type' },
          { key: 'quietHoursStart', code: 'format' },
          { key: 'quietHoursEnd', code: 'format' },
          { key: 'prices', code: 'unknown-field' },
          { key: 'holidays', code: 'format' },
        ],
      })
      await assert.rejects(() => fs.stat(configFileFor(home)), { code: 'ENOENT' })
      const after = await configGet(app)
      assert.equal(after.body.revision, 0)
      assert.deepEqual(after.body.effective, defaultConfig())
      assert.deepEqual(after.body.overrides, {})
    } finally {
      await app.close()
    }
  })
})

test('PUT rejects malformed, unknown, pollution, and oversized requests as invalid-request', async () => {
  await withTempDir(async home => {
    const app = await startPlugin(home)
    try {
      const cases = [
        'not json',
        '[]',
        'null',
        JSON.stringify({ revision: 0 }),
        JSON.stringify({ revision: '0', overrides: {} }),
        JSON.stringify({ revision: 1.5, overrides: {} }),
        JSON.stringify({ revision: -1, overrides: {} }),
        JSON.stringify({ revision: 0, overrides: [] }),
        JSON.stringify({ revision: 0, overrides: null }),
        JSON.stringify({ revision: 0, overrides: {}, extra: 1 }),
        JSON.stringify({ revision: 0, overrides: { unknownKey: 1 } }),
        '{"revision":0,"overrides":{"__proto__":{"dailyBudgetCNY":1}}}',
        '{"__proto__":{"revision":0},"revision":0,"overrides":{}}',
        '{"revision":0,"overrides":{"constructor":1}}',
        JSON.stringify({ revision: 0, overrides: { dailyBudgetCNY: 1 } }) + ' '.repeat(70_000),
      ]
      for (const payload of cases) {
        const { response, body } = await configPut(app, payload)
        assert.equal(response.status, 400, `status for ${String(payload).slice(0, 40)}`)
        assert.deepEqual(body, { error: 'invalid-request' })
      }
      await assert.rejects(() => fs.stat(configFileFor(home)), { code: 'ENOENT' })
      const after = await configGet(app)
      assert.equal(after.body.revision, 0)
      assert.deepEqual(after.body.effective, defaultConfig())

      const ok = await configPut(app, { revision: 0, overrides: { dailyBudgetCNY: 1 } })
      assert.equal(ok.response.status, 200)
      assert.equal(ok.body.revision, 1)
    } finally {
      await app.close()
    }
  })
})

test('PUT returns revision-conflict without touching the file or memory', async () => {
  await withTempDir(async home => {
    const app = await startPlugin(home)
    try {
      const first = await configPut(app, { revision: 0, overrides: { dailyBudgetCNY: 4 } })
      assert.equal(first.response.status, 200)
      assert.equal(first.body.revision, 1)
      const before = await fs.readFile(configFileFor(home), 'utf8')

      const conflict = await configPut(app, { revision: 0, overrides: { dailyBudgetCNY: 9 } })
      assert.equal(conflict.response.status, 409)
      assert.deepEqual(conflict.body, { error: 'revision-conflict', revision: 1 })
      assert.equal(await fs.readFile(configFileFor(home), 'utf8'), before)
      const after = await configGet(app)
      assert.equal(after.body.revision, 1)
      assert.equal(after.body.effective.dailyBudgetCNY, 4)
    } finally {
      await app.close()
    }
  })
})

test('PUT detects external disk changes even when revision looks unchanged', async () => {
  await withTempDir(async home => {
    const filePath = configFileFor(home)
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, JSON.stringify({
      version: 1,
      revision: 2,
      updatedAt: '2026-12-22T08:00:00.000Z',
      overrides: { dailyBudgetCNY: 4 },
    }), 'utf8')
    const app = await startPlugin(home)
    try {
      const initial = await configGet(app)
      assert.equal(initial.body.revision, 2)
      assert.equal(initial.body.effective.dailyBudgetCNY, 4)
      assert.equal(initial.body.sources.dailyBudgetCNY, 'settings')

      const external = {
        version: 1,
        revision: 2,
        updatedAt: '2026-12-22T09:00:00.000Z',
        overrides: { dailyBudgetCNY: 6 },
      }
      await fs.writeFile(filePath, JSON.stringify(external), 'utf8')

      const conflict = await configPut(app, { revision: 2, overrides: { dailyBudgetCNY: 8 } })
      assert.equal(conflict.response.status, 409)
      assert.deepEqual(conflict.body, { error: 'external-change' })
      assert.deepEqual(JSON.parse(await fs.readFile(filePath, 'utf8')), external)
      const after = await configGet(app)
      assert.equal(after.body.revision, 2)
      assert.equal(after.body.effective.dailyBudgetCNY, 4)
    } finally {
      await app.close()
    }
  })
})

test('PUT write failure returns write-failed with old memory and no path leaks', async () => {
  await withTempDir(async home => {
    const dir = path.join(home, 'storages', 'today-spend')
    const filePath = path.join(dir, 'config-test.json')
    await fs.mkdir(dir, { recursive: true })
    await fs.mkdir(filePath)
    const warnEntries = []
    const app = await startPlugin(home, {}, warnEntries)
    try {
      const initial = await configGet(app)
      assert.equal(initial.body.revision, 0)
      assert.deepEqual(initial.body.warnings, [{ key: 'config', code: 'type', source: 'file' }])
      assert.ok(!JSON.stringify(initial.body).includes(home))

      const failed = await configPut(app, { revision: 0, overrides: { dailyBudgetCNY: 4 } })
      assert.equal(failed.response.status, 500)
      assert.deepEqual(failed.body, { error: 'write-failed' })
      assert.ok(!JSON.stringify(failed.body).includes(home))
      const after = await configGet(app)
      assert.equal(after.body.revision, 0)
      assert.equal(after.body.effective.dailyBudgetCNY, 5)
      assert.equal(after.body.sources.dailyBudgetCNY, 'default')
      const snapshot = await app.snapshotRoute.fetch(new Request('http://localhost/api/today-spend'))
        .then(res => res.json())
      assert.equal(snapshot.configRevision, 0)
      const files = await fs.readdir(dir)
      assert.ok(!files.some(name => name.endsWith('.tmp')))
      assert.ok(files.includes('config-test.json'))
      assert.ok(!JSON.stringify(warnEntries).includes(home))
      assert.ok(!JSON.stringify(warnEntries).includes('"dailyBudgetCNY"'))
    } finally {
      await app.close()
    }
  })
})

test('corrupt config is preserved, warned, and replaced by the first successful save', async () => {
  await withTempDir(async home => {
    const filePath = configFileFor(home)
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, '{broken', 'utf8')
    const app = await startPlugin(home, { dailyBudgetCNY: 7 })
    try {
      const initial = await configGet(app)
      assert.equal(initial.body.revision, 0)
      assert.equal(initial.body.effective.dailyBudgetCNY, 7)
      assert.equal(initial.body.sources.dailyBudgetCNY, 'patch')
      assert.deepEqual(initial.body.warnings, [{ key: 'config', code: 'format', source: 'file' }])
      const files = await fs.readdir(path.dirname(filePath))
      const backup = files.find(name => /^config-test\.json\.invalid\..*\.bak$/.test(name))
      assert.ok(backup !== undefined)
      assert.equal(await fs.readFile(path.join(path.dirname(filePath), backup), 'utf8'), '{broken')

      const saved = await configPut(app, {
        revision: 0,
        overrides: { dailyBudgetCNY: 2, anomalyAlerts: false },
      })
      assert.equal(saved.response.status, 200)
      assert.equal(saved.body.revision, 1)
      assert.deepEqual(saved.body.warnings, [])
      assert.equal(saved.body.effective.dailyBudgetCNY, 2)
      assert.equal(saved.body.sources.dailyBudgetCNY, 'settings')
      const file = JSON.parse(await fs.readFile(filePath, 'utf8'))
      assert.equal(file.version, 1)
      assert.equal(file.revision, 1)
      assert.deepEqual(file.overrides, { dailyBudgetCNY: 2, anomalyAlerts: false })
      assert.equal(await fs.readFile(path.join(path.dirname(filePath), backup), 'utf8'), '{broken')
    } finally {
      await app.close()
    }
  })
})

test('patch warnings are reported with source and survive later saves', async () => {
  await withTempDir(async home => {
    const app = await startPlugin(home, {
      anomalyMultiplier: 1,
      unknownPatchKey: 'secret-raw-value',
      dailyBudgetCNY: 7,
    })
    try {
      const initial = await configGet(app)
      assert.equal(initial.body.effective.anomalyMultiplier, 3)
      assert.equal(initial.body.sources.anomalyMultiplier, 'default')
      assert.ok(initial.body.warnings.some(item =>
        item.key === 'anomalyMultiplier' && item.code === 'range' && item.source === 'patch'))
      assert.ok(initial.body.warnings.some(item =>
        item.key === 'unknownPatchKey' && item.code === 'unknown-key' && item.source === 'patch'))
      assert.ok(!JSON.stringify(initial.body).includes('secret-raw-value'))
      assert.ok(!JSON.stringify(initial.body).includes(home))

      const saved = await configPut(app, { revision: 0, overrides: { dailyBudgetCNY: 2 } })
      assert.equal(saved.response.status, 200)
      assert.ok(saved.body.warnings.some(item =>
        item.key === 'anomalyMultiplier' && item.code === 'range' && item.source === 'patch'))
      assert.equal(saved.body.warnings.some(item => item.source === 'file'), false)
    } finally {
      await app.close()
    }
  })
})

test('a transient tool refresh failure still returns success and restores the previous tools', async () => {
  await withTempDir(async home => {
    const app = await startPlugin(home, { dailyBudgetCNY: 5 })
    try {
      const originalToday = app.tools.get('today_spend')
      const originalReport = app.tools.get('spend_report')
      const originalRegister = app.ctx.tools.register
      let failOnce = true
      app.ctx.tools.register = definition => {
        if (failOnce) {
          failOnce = false
          throw new Error('transient registry failure')
        }
        return originalRegister(definition)
      }

      const { response, body } = await configPut(app, { revision: 0, overrides: { dailyBudgetCNY: 8 } })
      assert.equal(response.status, 200)
      assert.equal(body.revision, 1)
      assert.equal(body.effective.dailyBudgetCNY, 8)

      const file = await readConfigFile(configFileFor(home))
      assert.equal(file.revision, 1)
      assert.deepEqual(file.overrides, { dailyBudgetCNY: 8 })

      assert.equal(app.tools.size, 2)
      assert.equal(app.tools.get('today_spend'), originalToday)
      assert.equal(app.tools.get('spend_report'), originalReport)
      const snapshot = await app.snapshotRoute.fetch(new Request('http://localhost/api/today-spend'))
        .then(res => res.json())
      assert.equal(snapshot.configRevision, 1)
      assert.equal(snapshot.budgets.daily.limitCNY, 8)
    } finally {
      await app.close()
    }
  })
})
