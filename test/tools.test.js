import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import { startOfBeijingDay } from '../pricing.js'
import { projectInfo } from '../session-meta.js'

test('today_spend and spend_report include the v2.0.0 additions', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-tools-'))
  const tools = {}
  const disposers = []
  const ctx = {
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
    connection: { fetch: { register() {} } },
    tools: { register(definition) { tools[definition.name] = definition } },
    sessionQuery: {
      async listSessions() {
        return [{ header: { id: 'session-tools', cwd: '/work/demo' } }]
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

  try {
    await apply(ctx, {})
    // The initial scan runs in the background; let the immediate fixture reads settle.
    await new Promise(resolve => setTimeout(resolve, 0))

    const today = await tools.today_spend.execute()
    assert.equal(today.readOnly, false)
    const todayText = tools.today_spend.output.render(undefined, today)[0].text
    assert.doesNotMatch(todayText, /只读模式/)
    assert.match(todayText, /按当前速度预测/)
    assert.match(todayText, /最近一次调用/)
    assert.match(todayText, /花费最高的会话/)
    assert.match(todayText, /花费最高的项目/)
    assert.match(todayText, /demo/)
    assert.doesNotMatch(todayText, /\/work\/demo/)
    assert.equal(today.projects[0].name, 'demo')
    assert.equal(today.projects[0].unassigned, false)
    assert.equal(today.projects.length, 1)

    const week = await tools.spend_report.execute({ period: 'week' })
    const weekText = tools.spend_report.output.render(undefined, week)[0].text
    assert.match(weekText, /按当前速度预测/)
    assert.match(weekText, /最近一次调用/)
  } finally {
    for (const dispose of disposers.reverse()) await dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

async function withTools(config, sessionEvents, fn, options = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-tools-'))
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
    connection: { fetch: { register() {} } },
    tools: { register(definition) { tools[definition.name] = definition } },
    sessionQuery: {
      async listSessions() {
        return [{ header: { id: 'session-tools', ...(options.cwd === undefined ? {} : { cwd: options.cwd }) } }]
      },
      async readSession() {
        return { inheritedEventCount: 0, events: sessionEvents }
      },
    },
  }
  try {
    await apply(ctx, config)
    // The initial scan runs in the background; let the immediate fixture reads settle.
    await new Promise(resolve => setTimeout(resolve, 0))
    return await fn(tools)
  } finally {
    for (const dispose of disposers.reverse()) await dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
}

test('project budgets appear in tool JSON and only add text lines after reaching warning', async () => {
  const cwd = '/work/demo'
  const key = projectInfo(cwd).key
  const events = [assistantEvent({ inputTokens: 1_000_000, outputTokens: 100_000 })]
  const quiet = await withTools({}, events, async tools => {
    const value = await tools.today_spend.execute()
    return {
      value,
      text: tools.today_spend.output.render(undefined, value)[0].text,
    }
  }, { cwd })
  assert.deepEqual(quiet.value.projectBudgets, [])
  assert.doesNotMatch(quiet.text, /项目预算/)

  const configured = await withTools({
    projectBudgets: { [key]: { dailyCNY: 0.5, monthlyCNY: 20 } },
  }, events, async tools => {
    const value = await tools.today_spend.execute()
    const report = await tools.spend_report.execute({ period: 'month' })
    return {
      value,
      text: tools.today_spend.output.render(undefined, value)[0].text,
      report,
      description: tools.today_spend.description,
    }
  }, { cwd })
  assert.equal(configured.value.projectBudgets.length, 1)
  assert.equal(configured.value.projectBudgets[0].key, key)
  assert.equal(configured.value.projectBudgets[0].name, 'demo')
  assert.match(configured.text, /项目预算 「demo」：今日预算/)
  assert.match(configured.text, /超出/)
  assert.deepEqual(configured.report.projectBudgets, configured.value.projectBudgets)
  assert.match(configured.description, /项目预算/)
})

function assistantEvent(usage) {
  return {
    seq: 1,
    time: startOfBeijingDay(Date.now()) + 10 * 60 * 60 * 1000,
    type: 'assistant/message',
    data: {
      message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
      usage,
    },
  }
}

test('tool text lists cache-write tokens when present and keeps the default wording when zero', async () => {
  const withCacheWrite = await withTools({}, [assistantEvent({
    inputTokens: 200_000,
    cacheReadTokens: 500_000,
    cacheWriteTokens: 300_000,
    outputTokens: 100_000,
  })], async tools => {
    const value = await tools.today_spend.execute()
    const text = tools.today_spend.output.render(undefined, value)[0].text
    return { value, text }
  })
  assert.equal(withCacheWrite.value.cacheHitRate, 0.5)
  assert.match(withCacheWrite.text, /输入 200,000、缓存命中 500,000、缓存写入 300,000、输出 100,000/)
  assert.match(withCacheWrite.text, /共 1,100,000 tokens/)

  const zero = await withTools({}, [assistantEvent({
    inputTokens: 500_000,
    cacheReadTokens: 500_000,
    outputTokens: 100_000,
  })], async tools => {
    const value = await tools.today_spend.execute()
    return tools.today_spend.output.render(undefined, value)[0].text
  })
  assert.match(zero, /输入 500,000、缓存命中 500,000、输出 100,000/)
  assert.doesNotMatch(zero, /缓存写入/)
  assert.match(zero, /金额按 DeepSeek 官方价格估算；已内置 2025–2027 年法定节假日与调休日历，可用 holidays \/ makeupWorkdays 覆盖。$/)
})

test('tool text token breakdown adds up to the displayed total', async () => {
  const text = await withTools({}, [assistantEvent({
    inputTokens: 1_234,
    cacheReadTokens: 1_234,
    outputTokens: 0,
  })], async tools => {
    const value = await tools.today_spend.execute()
    return tools.today_spend.output.render(undefined, value)[0].text
  })
  const match = text.match(/共 ([\d,]+) tokens（输入 ([\d,]+)、缓存命中 ([\d,]+)、输出 ([\d,]+)）。/)
  assert.ok(match, 'breakdown line exists')
  const count = text => Number(text.replaceAll(',', ''))
  assert.equal(count(match[1]), 2_468)
  assert.equal(count(match[2]) + count(match[3]) + count(match[4]), count(match[1]))
  assert.match(text, /共 2,468 tokens（输入 1,234、缓存命中 1,234、输出 0）。/)
})

test('tool descriptions and footer reflect configured prices and calendar', async () => {
  const events = [assistantEvent({ inputTokens: 1_000_000, outputTokens: 0 })]

  const customPrices = await withTools({
    prices: { 'deepseek-flash': { output: 5 } },
  }, events, async tools => {
    const value = await tools.today_spend.execute()
    return {
      todayDescription: tools.today_spend.description,
      reportDescription: tools.spend_report.description,
      todayText: tools.today_spend.output.render(undefined, value)[0].text,
      reportText: tools.spend_report.output.render(undefined, await tools.spend_report.execute({ period: 'today' }))[0].text,
    }
  })
  assert.match(customPrices.todayDescription, /按当前配置价格计算/)
  assert.doesNotMatch(customPrices.todayDescription, /官方价格/)
  assert.match(customPrices.reportDescription, /当前配置价格估算/)
  assert.match(customPrices.todayText, /金额按当前配置价格估算；已内置 2025–2027 年法定节假日与调休日历/)
  assert.match(customPrices.reportText, /金额按当前配置价格估算；已内置 2025–2027 年法定节假日与调休日历/)

  const noBuiltin = await withTools({ holidayCalendar: false }, events, async tools => {
    const value = await tools.today_spend.execute()
    return {
      todayDescription: tools.today_spend.description,
      reportDescription: tools.spend_report.description,
      todayText: tools.today_spend.output.render(undefined, value)[0].text,
      reportText: tools.spend_report.output.render(undefined, await tools.spend_report.execute({ period: 'week' }))[0].text,
    }
  })
  assert.match(noBuiltin.todayDescription, /未启用内置节假日日历/)
  assert.match(noBuiltin.reportDescription, /未启用内置节假日日历/)
  assert.match(noBuiltin.todayText, /未启用内置节假日日历。/)
  assert.match(noBuiltin.reportText, /未启用内置节假日日历。/)

  const customCalendar = await withTools({
    holidays: ['2026-01-01'],
    makeupWorkdays: ['2026-01-04'],
  }, events, async tools => {
    const value = await tools.today_spend.execute()
    return {
      todayDescription: tools.today_spend.description,
      reportDescription: tools.spend_report.description,
      todayText: tools.today_spend.output.render(undefined, value)[0].text,
      reportText: tools.spend_report.output.render(undefined, await tools.spend_report.execute({ period: 'month' }))[0].text,
    }
  })
  assert.match(customCalendar.todayDescription, /应用配置的 holidays \/ makeupWorkdays 覆盖内置日历/)
  assert.match(customCalendar.reportDescription, /并应用配置的 holidays \/ makeupWorkdays 覆盖/)
  assert.match(customCalendar.todayText, /并应用配置的 holidays \/ makeupWorkdays 覆盖。/)
  assert.match(customCalendar.reportText, /并应用配置的 holidays \/ makeupWorkdays 覆盖。/)
})

test('tool text reflects configured peak multipliers and ignores invalid overrides', async () => {
  const events = [assistantEvent({ inputTokens: 1_000_000, outputTokens: 0 })]

  const peak = await withTools({ peakMultiplier: 3 }, events, async tools => {
    const value = await tools.today_spend.execute()
    return {
      todayDescription: tools.today_spend.description,
      reportDescription: tools.spend_report.description,
      todayText: tools.today_spend.output.render(undefined, value)[0].text,
      reportText: tools.spend_report.output.render(undefined, await tools.spend_report.execute({ period: 'week' }))[0].text,
    }
  })
  assert.match(peak.todayDescription, /按当前配置价格（高峰 3 倍）计算/)
  assert.match(peak.reportDescription, /当前配置价格（高峰 3 倍）估算/)
  assert.match(peak.todayText, /金额按当前配置价格（高峰 3 倍）估算；/)
  assert.match(peak.reportText, /金额按当前配置价格（高峰 3 倍）估算；/)
  assert.doesNotMatch(peak.todayDescription, /官方价格/)
  assert.doesNotMatch(peak.todayText, /官方价格/)

  const invalid = await withTools({
    prices: {
      'deepseek-flash': {},
      'deepseek-v4-pro': { output: 'not-a-number' },
    },
    holidays: ['2026-02-30'],
    makeupWorkdays: ['2026-00-10'],
  }, events, async tools => {
    const value = await tools.today_spend.execute()
    return {
      todayDescription: tools.today_spend.description,
      reportDescription: tools.spend_report.description,
      todayText: tools.today_spend.output.render(undefined, value)[0].text,
      reportText: tools.spend_report.output.render(undefined, await tools.spend_report.execute({ period: 'week' }))[0].text,
    }
  })
  assert.match(invalid.todayDescription, /按 DeepSeek 官方价格计算。$/)
  assert.doesNotMatch(invalid.todayDescription, /应用配置的 holidays/)
  assert.match(invalid.reportDescription, /金额按 DeepSeek 官方价格估算，使用内置 2025–2027 年法定节假日与调休日历。$/)
  assert.match(invalid.todayText, /金额按 DeepSeek 官方价格估算；已内置 2025–2027 年法定节假日与调休日历，可用 holidays \/ makeupWorkdays 覆盖。$/)
  assert.match(invalid.reportText, /金额按 DeepSeek 官方价格估算；已内置 2025–2027 年法定节假日与调休日历，可用 holidays \/ makeupWorkdays 覆盖。$/)
})

test('read-only ledgers surface the warning in tool values, tool text, and snapshots', async t => {
  if (process.platform === 'win32' || process.getuid?.() === 0) {
    t.skip('needs a non-root POSIX user')
    return
  }
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-tools-readonly-'))
  const dir = path.join(home, 'storages', 'today-spend')
  await fs.mkdir(dir, { recursive: true })
  const ledgerPath = path.join(dir, 'ledger-test.json')
  await fs.mkdir(ledgerPath)
  await fs.chmod(dir, 0o500)
  const tools = {}
  const routes = []
  const disposers = []
  const ctx = {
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
    await apply(ctx, {})
    await new Promise(resolve => setTimeout(resolve, 0))
    const today = await tools.today_spend.execute()
    assert.equal(today.readOnly, true)
    const todayText = tools.today_spend.output.render(undefined, today)[0].text
    assert.match(todayText, /只读模式：当前无法将账本写入磁盘，重启后本次新增数据会丢失。/)
    const week = await tools.spend_report.execute({ period: 'week' })
    assert.equal(week.readOnly, true)
    const weekText = tools.spend_report.output.render(undefined, week)[0].text
    assert.match(weekText, /只读模式/)
    const snapshot = await routes[0].fetch(new Request('http://localhost/api/today-spend'))
      .then(response => response.json())
    assert.equal(snapshot.readOnly, true)
  } finally {
    await fs.chmod(dir, 0o700).catch(() => {})
    for (const dispose of disposers.reverse()) await dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})

function assistantEventAt(time, usage) {
  return {
    seq: 1,
    time,
    type: 'assistant/message',
    data: {
      message: { source: { provider: 'deepseek-official', model: 'deepseek-flash' } },
      usage,
    },
  }
}

async function withFixedNow(iso, fn) {
  const fixed = Date.parse(iso)
  const original = Date.now
  Date.now = () => fixed
  try {
    return await fn(fixed)
  } finally {
    Date.now = original
  }
}

test('tools return nextPeriod and render deterministic period and budget lines', async () => {
  await withFixedNow('2026-12-15T10:00:00+08:00', async fixed => {
    await withTools({ dailyBudgetCNY: 1, monthlyBudgetCNY: 200 }, [
      assistantEventAt(fixed, { inputTokens: 500_000 }),
    ], async tools => {
      const today = await tools.today_spend.execute()
      assert.deepEqual(today.nextPeriod, {
        at: Date.parse('2026-12-15T12:00:00+08:00'),
        period: 'offpeak',
      })
      assert.equal(today.nextPeriod.at > today.generatedAt, true)
      const text = tools.today_spend.output.render(undefined, today)[0].text
      assert.ok(text.includes('当前为高峰时段（高峰 2 倍）；下一次切换：今天 12:00 至空闲时段（北京时间）。'))
      assert.ok(text.includes('今日预算 ¥1.00：已用 ¥1.00（100%），剩余 ¥0.00'))
      assert.ok(text.includes('本月预算 ¥200.00：已用 ¥1.00（0.5%），剩余 ¥199.00，余下 17 天，日均可用 ¥11.71'))

      const report = await tools.spend_report.execute({ period: 'week' })
      assert.deepEqual(report.nextPeriod, today.nextPeriod)
      const reportText = tools.spend_report.output.render(undefined, report)[0].text
      assert.ok(reportText.includes('下一次切换：今天 12:00 至空闲时段（北京时间）。'))
      assert.ok(reportText.includes('本月预算 ¥200.00'))
    })
  })

  await withFixedNow('2026-12-18T19:00:00+08:00', async fixed => {
    await withTools({}, [], async tools => {
      const today = await tools.today_spend.execute()
      assert.equal(today.period, 'offpeak')
      assert.deepEqual(today.nextPeriod, {
        at: Date.parse('2026-12-21T09:00:00+08:00'),
        period: 'peak',
      })
      const text = tools.today_spend.output.render(undefined, today)[0].text
      assert.ok(text.includes('当前为空闲时段；下一次切换：12月21日 09:00 至高峰时段（北京时间）。'))
    })
  })

  await withFixedNow('2026-12-15T10:00:00+08:00', async fixed => {
    await withTools({ peakMultiplier: 1, dailyBudgetCNY: 0.25, monthlyBudgetCNY: 0 }, [
      assistantEventAt(fixed, { inputTokens: 500_000 }),
    ], async tools => {
      const today = await tools.today_spend.execute()
      const text = tools.today_spend.output.render(undefined, today)[0].text
      assert.ok(text.includes('当前为高峰时段（与空闲同价）；下一次切换：今天 12:00 至空闲时段（北京时间）。'))
      assert.ok(text.includes('今日预算 ¥0.250：已用 ¥0.500（200%），超出 ¥0.250'))
      assert.ok(!text.includes('本月预算'))
      assert.ok(!text.includes('日均可用'))
    })
  })
})
