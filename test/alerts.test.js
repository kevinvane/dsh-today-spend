import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'

async function withPlugin(config, fn) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-alerts-'))
  const routes = []
  const tools = {}
  const disposers = []
  const ctx = {
    get(name) {
      return name === 'profileContext' ? { home, name: 'test' } : undefined
    },
    logger: { warn() {} },
    effect(effect) {
      const dispose = effect()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    on() {
      return () => {}
    },
    connection: { fetch: { register(route) { routes.push(route); return () => {} } } },
    tools: { register(definition) { tools[definition.name] = definition } },
    sessionQuery: {
      async listSessions() {
        return []
      },
      async readSession() {
        return { inheritedEventCount: 0, events: [] }
      },
    },
  }
  try {
    await apply(ctx, config)
    await new Promise(resolve => setTimeout(resolve, 0))
    return await fn({ route: routes[0], tools })
  } finally {
    for (const dispose of disposers.reverse()) await dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
}

const EXPECTED_DEFAULT = {
  budgetWarnRatio: 0.8,
  anomaly: { enabled: true, multiplier: 3, minCNY: 1, lookbackDays: 7 },
  forecast: { enabled: false },
  quietHours: { enabled: false, start: '22:00', end: '08:00' },
}

test('alert config defaults, valid overrides, and invalid values resolve consistently', async () => {
  const cases = [
    [{}, EXPECTED_DEFAULT],
    [{
      budgetWarnRatio: 0.875,
      anomalyAlerts: false,
      anomalyMultiplier: 2.5,
      anomalyMinCNY: 0,
      anomalyLookbackDays: 30,
      forecastAlerts: true,
      quietHoursEnabled: true,
      quietHoursStart: '23:30',
      quietHoursEnd: '07:15',
    }, {
      budgetWarnRatio: 0.875,
      anomaly: { enabled: false, multiplier: 2.5, minCNY: 0, lookbackDays: 30 },
      forecast: { enabled: true },
      quietHours: { enabled: true, start: '23:30', end: '07:15' },
    }],
    [{
      budgetWarnRatio: 0,
      anomalyAlerts: 'false',
      anomalyMultiplier: 1,
      anomalyMinCNY: -1,
      anomalyLookbackDays: 2,
      forecastAlerts: 'true',
      quietHoursEnabled: 1,
      quietHoursStart: '24:00',
      quietHoursEnd: '8:00',
    }, EXPECTED_DEFAULT],
    [{
      budgetWarnRatio: 1,
      anomalyAlerts: null,
      anomalyMultiplier: Number.NaN,
      anomalyMinCNY: '1',
      anomalyLookbackDays: 31,
      forecastAlerts: null,
      quietHoursStart: null,
      quietHoursEnd: '08:60',
    }, EXPECTED_DEFAULT],
    [{
      budgetWarnRatio: Number.POSITIVE_INFINITY,
      anomalyMultiplier: Number.POSITIVE_INFINITY,
      anomalyMinCNY: Number.NaN,
      anomalyLookbackDays: 7.5,
    }, EXPECTED_DEFAULT],
    [{
      budgetWarnRatio: -0.2,
      anomalyMultiplier: -3,
      anomalyMinCNY: Number.POSITIVE_INFINITY,
      anomalyLookbackDays: '7',
    }, EXPECTED_DEFAULT],
    [{
      budgetWarnRatio: '0.9',
      anomalyMultiplier: '3',
      anomalyMinCNY: null,
      anomalyLookbackDays: null,
    }, EXPECTED_DEFAULT],
  ]

  for (const [config, expected] of cases) {
    await withPlugin(config, async ({ route, tools }) => {
      const snapshot = await route.fetch(new Request('http://localhost/api/today-spend'))
        .then(response => response.json())
      assert.deepEqual(snapshot.alerts, expected)
      for (const name of ['today_spend', 'spend_report']) {
        const value = name === 'today_spend'
          ? await tools[name].execute()
          : await tools[name].execute({ period: 'week' })
        assert.deepEqual(value.alerts, expected)
      }
    })
  }
})

test('custom alert settings appear in tool footers and closed anomaly alerts omit thresholds', async () => {
  await withPlugin({
    budgetWarnRatio: 0.9,
    anomalyMultiplier: 4,
    anomalyMinCNY: 2,
    anomalyLookbackDays: 14,
    forecastAlerts: true,
    quietHoursEnabled: true,
    quietHoursStart: '23:30',
    quietHoursEnd: '07:15',
  }, async ({ tools }) => {
    const value = await tools.today_spend.execute()
    const footer = tools.today_spend.output.render(undefined, value)[0].text.split('\n').at(-1)
    assert.equal(footer, '金额按 DeepSeek 官方价格估算；已内置 2025–2027 年法定节假日与调休日历，可用 holidays / makeupWorkdays 覆盖。提醒设置：预算警戒线 90%；异常提醒 4 倍 / 下限 ¥2.00 / 回看 14 个有消费日；预测超支提醒已开启；免打扰 23:30–07:15（北京时间）。')
    assert.doesNotMatch(tools.today_spend.description, /80%|3 倍|¥1/)
    assert.doesNotMatch(tools.spend_report.description, /80%|3 倍|¥1/)
  })

  await withPlugin({
    anomalyAlerts: false,
    quietHoursStart: '23:00',
    quietHoursEnd: '06:00',
  }, async ({ route, tools }) => {
    const snapshot = await route.fetch(new Request('http://localhost/api/today-spend'))
      .then(response => response.json())
    assert.equal(snapshot.alerts.anomaly.enabled, false)
    assert.equal(snapshot.alerts.forecast.enabled, false)
    assert.equal(snapshot.alerts.quietHours.enabled, false)
    assert.equal(snapshot.alerts.quietHours.start, '23:00')
    assert.equal(snapshot.alerts.quietHours.end, '06:00')
    const value = await tools.spend_report.execute({ period: 'month' })
    const text = tools.spend_report.output.render(undefined, value)[0].text
    assert.match(text, /提醒设置：预算警戒线 80%；异常提醒已关闭。$/)
    assert.doesNotMatch(text, /异常提醒 3 倍|回看 7 个有消费日|预测超支|免打扰/)
  })
})

test('default alert settings keep the existing tool footer verbatim', async () => {
  await withPlugin({}, async ({ tools }) => {
    const value = await tools.today_spend.execute()
    const text = tools.today_spend.output.render(undefined, value)[0].text
    assert.ok(text.endsWith('金额按 DeepSeek 官方价格估算；已内置 2025–2027 年法定节假日与调休日历，可用 holidays / makeupWorkdays 覆盖。'))
    assert.doesNotMatch(text, /提醒设置/)
  })
})
