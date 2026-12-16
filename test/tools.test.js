import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import { startOfBeijingDay } from '../pricing.js'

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
        return [{ header: { id: 'session-tools' } }]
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

    const today = await tools.today_spend.execute()
    const todayText = tools.today_spend.output.render(undefined, today)[0].text
    assert.match(todayText, /按当前速度预测/)
    assert.match(todayText, /最近一次调用/)
    assert.match(todayText, /花费最高的会话/)

    const week = await tools.spend_report.execute({ period: 'week' })
    const weekText = tools.spend_report.output.render(undefined, week)[0].text
    assert.match(weekText, /按当前速度预测/)
    assert.match(weekText, /最近一次调用/)
  } finally {
    for (const dispose of disposers.reverse()) await dispose()
    await fs.rm(home, { recursive: true, force: true })
  }
})
