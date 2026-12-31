import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  CONFIG_KEYS,
  defaultConfig,
  readConfigDigest,
  readConfigFile,
  resolveConfig,
  sanitizeLayer,
  validateField,
  writeConfigFile,
} from '../config.js'

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'today-spend-config-'))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

test('CONFIG_KEYS and defaultConfig expose all eighteen canonical fields', () => {
  assert.equal(CONFIG_KEYS.length, 18)
  assert.deepEqual(new Set(CONFIG_KEYS), new Set([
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
    'projectBudgets',
  ]))
  const defaults = defaultConfig()
  assert.deepEqual(defaults, {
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
  })
  defaults.holidays.push('2026-01-01')
  assert.deepEqual(defaultConfig().holidays, [])
})

test('strict validation accepts canonical values and reports stable codes', () => {
  for (const key of CONFIG_KEYS) {
    const value = defaultConfig()[key]
    assert.equal(validateField(key, value).ok, true, `${key} default is valid`)
  }

  for (const key of ['dailyBudgetCNY', 'monthlyBudgetCNY', 'anomalyMinCNY']) {
    assert.deepEqual(validateField(key, 0), { ok: true, value: 0 })
    assert.deepEqual(validateField(key, -0), { ok: true, value: 0 })
    assert.deepEqual(validateField(key, 0.25), { ok: true, value: 0.25 })
    assert.deepEqual(validateField(key, -1), { ok: false, code: 'range' })
    assert.deepEqual(validateField(key, null), { ok: false, code: 'type' })
    assert.deepEqual(validateField(key, '5'), { ok: false, code: 'type' })
    assert.deepEqual(validateField(key, Number.NaN), { ok: false, code: 'type' })
    assert.deepEqual(validateField(key, Number.POSITIVE_INFINITY), { ok: false, code: 'type' })
  }

  assert.deepEqual(validateField('historyDays', 31), { ok: true, value: 31 })
  assert.deepEqual(validateField('historyDays', 365), { ok: true, value: 365 })
  assert.deepEqual(validateField('historyDays', 30), { ok: false, code: 'range' })
  assert.deepEqual(validateField('historyDays', 366), { ok: false, code: 'range' })
  assert.deepEqual(validateField('historyDays', 35.5), { ok: false, code: 'integer' })
  assert.deepEqual(validateField('historyDays', '35'), { ok: false, code: 'type' })
  assert.deepEqual(validateField('historyDays', Number.NaN), { ok: false, code: 'type' })

  assert.deepEqual(validateField('peakMultiplier', 0.5), { ok: true, value: 0.5 })
  assert.deepEqual(validateField('peakMultiplier', 0), { ok: false, code: 'range' })
  assert.deepEqual(validateField('peakMultiplier', -2), { ok: false, code: 'range' })
  assert.deepEqual(validateField('peakMultiplier', null), { ok: false, code: 'type' })

  assert.deepEqual(validateField('budgetWarnRatio', 0.001), { ok: true, value: 0.001 })
  assert.deepEqual(validateField('budgetWarnRatio', 0), { ok: false, code: 'range' })
  assert.deepEqual(validateField('budgetWarnRatio', 1), { ok: false, code: 'range' })
  assert.deepEqual(validateField('budgetWarnRatio', -0.5), { ok: false, code: 'range' })

  assert.deepEqual(validateField('anomalyMultiplier', 1.01), { ok: true, value: 1.01 })
  assert.deepEqual(validateField('anomalyMultiplier', 1), { ok: false, code: 'range' })
  assert.deepEqual(validateField('anomalyLookbackDays', 3), { ok: true, value: 3 })
  assert.deepEqual(validateField('anomalyLookbackDays', 30), { ok: true, value: 30 })
  assert.deepEqual(validateField('anomalyLookbackDays', 2), { ok: false, code: 'range' })
  assert.deepEqual(validateField('anomalyLookbackDays', 31), { ok: false, code: 'range' })
  assert.deepEqual(validateField('anomalyLookbackDays', 7.5), { ok: false, code: 'integer' })

  for (const key of ['holidayCalendar', 'anomalyAlerts', 'forecastAlerts', 'quietHoursEnabled']) {
    assert.deepEqual(validateField(key, false), { ok: true, value: false })
    assert.deepEqual(validateField(key, true), { ok: true, value: true })
    assert.deepEqual(validateField(key, 'true'), { ok: false, code: 'type' })
    assert.deepEqual(validateField(key, null), { ok: false, code: 'type' })
  }

  for (const key of ['quietHoursStart', 'quietHoursEnd']) {
    assert.deepEqual(validateField(key, '00:00'), { ok: true, value: '00:00' })
    assert.deepEqual(validateField(key, '09:05'), { ok: true, value: '09:05' })
    assert.deepEqual(validateField(key, '23:59'), { ok: true, value: '23:59' })
    for (const bad of ['24:00', '9:05', '09:5', '09:60', '08:00:00', '', ' 08:00', '8:00']) {
      assert.deepEqual(validateField(key, bad), { ok: false, code: 'format' }, `${key} rejects ${JSON.stringify(bad)}`)
    }
    for (const bad of [800, null, undefined, ['08:00'], { value: '08:00' }]) {
      assert.deepEqual(validateField(key, bad), { ok: false, code: 'type' }, `${key} rejects non-string`)
    }
  }

  assert.deepEqual(validateField('unknownKey', 1), { ok: false, code: 'unknown-key' })
})

test('strict validation normalizes date lists and rejects malformed items', () => {
  assert.deepEqual(
    validateField('holidays', ['2026-10-02', '2026-10-01', '2026-10-02']),
    { ok: true, value: ['2026-10-01', '2026-10-02'] },
  )
  assert.deepEqual(validateField('makeupWorkdays', []), { ok: true, value: [] })
  assert.deepEqual(validateField('holidays', '2026-10-01'), { ok: false, code: 'type' })
  assert.deepEqual(validateField('holidays', ['2026-02-30']), { ok: false, code: 'format' })
  assert.deepEqual(validateField('holidays', ['2026-1-01']), { ok: false, code: 'format' })
  assert.deepEqual(validateField('holidays', [20261001]), { ok: false, code: 'format' })
  assert.deepEqual(validateField('holidays', Array.from({ length: 1001 }, (_, index) => `2026-01-${String((index % 28) + 1).padStart(2, '0')}`)), { ok: false, code: 'too-many' })
  const max = Array.from({ length: 1000 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10)
    return day
  })
  const accepted = validateField('holidays', max)
  assert.equal(accepted.ok, true)
  assert.equal(accepted.value.length, 1000)
})

test('strict validation checks price objects, fields and keys', () => {
  assert.deepEqual(validateField('prices', {
    'deepseek-flash': { output: 5 },
    'deepseek-official/deepseek-flash': { cacheHit: 0.1, cacheWrite: 0 },
  }), {
    ok: true,
    value: {
      'deepseek-flash': { output: 5 },
      'deepseek-official/deepseek-flash': { cacheHit: 0.1, cacheWrite: 0 },
    },
  })
  assert.deepEqual(validateField('prices', []), { ok: false, code: 'type' })
  assert.deepEqual(validateField('prices', null), { ok: false, code: 'type' })
  assert.deepEqual(validateField('prices', { 'deepseek-flash': 1 }), { ok: false, code: 'type' })
  assert.deepEqual(validateField('prices', { 'deepseek-flash': { output: 1, extra: 2 } }), { ok: false, code: 'unknown-field' })
  assert.deepEqual(validateField('prices', { 'deepseek-flash': { output: -1 } }), { ok: false, code: 'range' })
  assert.deepEqual(validateField('prices', { 'deepseek-flash': { output: Number.NaN } }), { ok: false, code: 'type' })
  assert.deepEqual(validateField('prices', { '': { output: 1 } }), { ok: false, code: 'format' })
  assert.deepEqual(validateField('prices', { ['a'.repeat(129)]: { output: 1 } }), { ok: false, code: 'format' })
  assert.deepEqual(validateField('prices', { 'bad\nmodel': { output: 1 } }), { ok: false, code: 'format' })
  assert.deepEqual(validateField('prices', JSON.parse('{"__proto__":{"output":1}}')), { ok: false, code: 'format' })
  assert.deepEqual(validateField('prices', { constructor: { output: 1 } }), { ok: false, code: 'format' })
  assert.deepEqual(validateField('prices', { prototype: { output: 1 } }), { ok: false, code: 'format' })
  const hundred = {}
  for (let index = 0; index < 100; index += 1) hundred[`model-${index}`] = { output: index }
  assert.equal(validateField('prices', hundred).ok, true)
  assert.deepEqual(validateField('prices', { ...hundred, 'model-100': { output: 1 } }), { ok: false, code: 'too-many' })
})

test('patch loose validation keeps v2.4 fallback semantics and emits warnings', () => {
  const loose = sanitizeLayer({
    dailyBudgetCNY: null,
    monthlyBudgetCNY: -3,
    historyDays: 10,
    peakMultiplier: 0,
    holidayCalendar: 'no',
    anomalyAlerts: 0,
    budgetWarnRatio: 1,
    anomalyMultiplier: '3',
    anomalyMinCNY: -1,
    anomalyLookbackDays: 3.5,
    forecastAlerts: 'yes',
    quietHoursEnabled: 1,
    quietHoursStart: '24:00',
    quietHoursEnd: '8:00',
    holidays: ['2026-01-01', 'bad', '2026-01-01'],
    makeupWorkdays: '2026-01-01',
  }, { strict: false })
  assert.equal(loose.values.dailyBudgetCNY, 0)
  assert.equal(loose.values.historyDays, 31)
  assert.deepEqual(loose.values.holidays, ['2026-01-01'])
  assert.equal('monthlyBudgetCNY' in loose.values, false)
  assert.equal('holidayCalendar' in loose.values, false)
  assert.equal('anomalyAlerts' in loose.values, false)
  assert.equal('forecastAlerts' in loose.values, false)
  assert.equal('quietHoursEnabled' in loose.values, false)
  assert.equal('quietHoursStart' in loose.values, false)
  assert.equal('quietHoursEnd' in loose.values, false)
  assert.equal('makeupWorkdays' in loose.values, false)
  assert.ok(loose.warnings.some(item => item.key === 'monthlyBudgetCNY' && item.code === 'range'))
  assert.ok(loose.warnings.some(item => item.key === 'quietHoursStart' && item.code === 'format'))
  assert.ok(loose.warnings.some(item => item.key === 'forecastAlerts' && item.code === 'type'))
  assert.ok(loose.warnings.some(item => item.key === 'holidays' && item.code === 'format'))

  const raw = sanitizeLayer({
    dailyBudgetCNY: null,
    monthlyBudgetCNY: -3,
    historyDays: 500,
    peakMultiplier: 0,
    holidayCalendar: 'no',
    anomalyAlerts: 0,
    budgetWarnRatio: 1,
    anomalyMultiplier: '3',
    anomalyMinCNY: -1,
    anomalyLookbackDays: 3.5,
    forecastAlerts: 'yes',
    quietHoursStart: '24:00',
    quietHoursEnd: '8:00',
    holidays: ['2026-01-01', 'bad', '2026-01-01'],
    makeupWorkdays: '2026-01-01',
    prices: {
      'deepseek-flash': { output: 5, bogus: 1, cacheHit: -1 },
      'bad-model': 4,
    },
    unknownTop: true,
  }, { strict: false })
  assert.equal(raw.values.dailyBudgetCNY, 0)
  assert.equal(raw.values.historyDays, 365)
  assert.equal('monthlyBudgetCNY' in raw.values, false)
  assert.equal('peakMultiplier' in raw.values, false)
  assert.equal('holidayCalendar' in raw.values, false)
  assert.equal('anomalyAlerts' in raw.values, false)
  assert.equal('budgetWarnRatio' in raw.values, false)
  assert.equal('anomalyMultiplier' in raw.values, false)
  assert.equal('anomalyMinCNY' in raw.values, false)
  assert.equal('anomalyLookbackDays' in raw.values, false)
  assert.deepEqual(raw.values.holidays, ['2026-01-01'])
  assert.equal('makeupWorkdays' in raw.values, false)
  assert.deepEqual(raw.values.prices, { 'deepseek-flash': { output: 5 } })
  assert.ok(raw.warnings.some(item => item.key === 'unknownTop' && item.code === 'unknown-key'))
  assert.ok(raw.warnings.some(item => item.key === 'prices' && item.code === 'unknown-field'))
  assert.ok(raw.warnings.some(item => item.key === 'prices' && item.code === 'range'))
  assert.ok(raw.warnings.some(item => item.key === 'prices' && item.code === 'type'))
  assert.ok(raw.warnings.some(item => item.key === 'holidays' && item.code === 'format'))
})

test('resolveConfig layers defaults, patch and overrides per whole field', () => {
  const resolved = resolveConfig({
    patch: {
      dailyBudgetCNY: 7,
      monthlyBudgetCNY: null,
      prices: { 'deepseek-flash': { output: 5 }, 'deepseek-v4-pro': { output: 9 } },
      holidays: ['2026-05-02', '2026-05-01'],
      anomalyMultiplier: 4,
      historyDays: 50,
    },
    overrides: {
      dailyBudgetCNY: 2,
      prices: { 'deepseek-v4-pro': { output: 12 } },
      anomalyAlerts: false,
    },
  })
  assert.equal(resolved.effective.dailyBudgetCNY, 2)
  assert.equal(resolved.inherited.dailyBudgetCNY, 7)
  assert.equal(resolved.sources.dailyBudgetCNY, 'settings')
  assert.equal(resolved.effective.monthlyBudgetCNY, 0)
  assert.equal(resolved.inherited.monthlyBudgetCNY, 0)
  assert.equal(resolved.sources.monthlyBudgetCNY, 'patch')
  assert.equal(resolved.effective.historyDays, 50)
  assert.equal(resolved.sources.historyDays, 'patch')
  assert.equal(resolved.effective.anomalyMultiplier, 4)
  assert.equal(resolved.sources.anomalyMultiplier, 'patch')
  assert.equal(resolved.effective.anomalyAlerts, false)
  assert.equal(resolved.sources.anomalyAlerts, 'settings')
  assert.deepEqual(resolved.effective.prices, { 'deepseek-v4-pro': { output: 12 } })
  assert.deepEqual(resolved.inherited.prices, {
    'deepseek-flash': { output: 5 },
    'deepseek-v4-pro': { output: 9 },
  })
  assert.equal(resolved.sources.prices, 'settings')
  assert.deepEqual(resolved.effective.holidays, ['2026-05-02', '2026-05-01'])
  assert.equal(resolved.sources.holidays, 'patch')
  assert.equal(resolved.sources.peakMultiplier, 'default')
  assert.equal(resolved.effective.peakMultiplier, 2)
  assert.deepEqual(resolved.warnings, [])

  const withWarnings = resolveConfig({
    patch: { anomalyMultiplier: 1, unknownPatchKey: true },
    overrides: { historyDays: 20, anomalyMinCNY: 3 },
  })
  assert.equal(withWarnings.effective.anomalyMultiplier, 3)
  assert.equal(withWarnings.sources.anomalyMultiplier, 'default')
  assert.equal(withWarnings.effective.anomalyMinCNY, 3)
  assert.equal(withWarnings.sources.anomalyMinCNY, 'settings')
  assert.ok(withWarnings.warnings.some(item => item.key === 'anomalyMultiplier' && item.code === 'range' && item.source === 'patch'))
  assert.ok(withWarnings.warnings.some(item => item.key === 'unknownPatchKey' && item.code === 'unknown-key' && item.source === 'patch'))
  assert.ok(withWarnings.warnings.some(item => item.key === 'historyDays' && item.code === 'range' && item.source === 'file'))
})

test('empty config resolves exactly to v2.4 default values', () => {
  const resolved = resolveConfig({ patch: {}, overrides: {} })
  assert.deepEqual(resolved.effective, defaultConfig())
  assert.deepEqual(resolved.inherited, defaultConfig())
  assert.deepEqual(resolved.sources, Object.fromEntries(CONFIG_KEYS.map(key => [key, 'default'])))
  assert.deepEqual(resolved.warnings, [])
})

test('config file missing, written and read round-trip atomically with 0600 permissions', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'nested', 'config-test.json')
    assert.deepEqual(await readConfigFile(filePath), {
      revision: 0,
      overrides: {},
      warnings: [],
      digest: 'missing',
    })
    assert.equal(await readConfigDigest(filePath), 'missing')

    const written = await writeConfigFile(filePath, {
      revision: 3,
      updatedAt: '2026-12-22T08:00:00.000Z',
      overrides: {
        dailyBudgetCNY: 8,
        holidays: ['2026-10-01'],
        prices: { 'deepseek-flash': { output: 5 } },
        anomalyMinCNY: 0,
      },
    })
    assert.deepEqual(written, {
      version: 1,
      revision: 3,
      updatedAt: '2026-12-22T08:00:00.000Z',
      overrides: {
        dailyBudgetCNY: 8,
        holidays: ['2026-10-01'],
        prices: { 'deepseek-flash': { output: 5 } },
        anomalyMinCNY: 0,
      },
    })
    const raw = JSON.parse(await fs.readFile(filePath, 'utf8'))
    assert.deepEqual(raw, written)
    assert.equal(Object.keys(raw).join(','), 'version,revision,updatedAt,overrides')
    const stat = await fs.stat(filePath)
    assert.equal(stat.mode & 0o777, 0o600)
    const files = await fs.readdir(path.dirname(filePath))
    assert.deepEqual(files, ['config-test.json'])
    const digest = await readConfigDigest(filePath)
    assert.notEqual(digest, 'missing')
    const loaded = await readConfigFile(filePath)
    assert.equal(loaded.revision, 3)
    assert.deepEqual(loaded.overrides, written.overrides)
    assert.deepEqual(loaded.warnings, [])
    assert.equal(loaded.digest, digest)
  })
})

test('corrupt, unsupported and non-object config files are preserved and reset', async () => {
  await withTempDir(async dir => {
    const cases = [
      '{broken',
      JSON.stringify({ version: 2, revision: 4, overrides: { dailyBudgetCNY: 1 } }),
      JSON.stringify([]),
      JSON.stringify({ version: 1, revision: 4, overrides: [] }),
    ]
    for (const [index, content] of cases.entries()) {
      const filePath = path.join(dir, `config-${index}.json`)
      await fs.writeFile(filePath, content, 'utf8')
      const loaded = await readConfigFile(filePath)
      assert.equal(loaded.revision, 0)
      assert.deepEqual(loaded.overrides, {})
      assert.deepEqual(loaded.warnings, [{ key: 'config', code: 'format' }])
      assert.equal(await fs.readFile(filePath, 'utf8'), content)
      const files = await fs.readdir(dir)
      const backup = files.find(name => name.startsWith(`config-${index}.json.invalid.`) && name.endsWith('.bak'))
      assert.ok(backup !== undefined, 'invalid copy preserved')
      assert.equal(await fs.readFile(path.join(dir, backup), 'utf8'), content)
      assert.equal(loaded.digest, await readConfigDigest(filePath))
    }
  })
})

test('valid config JSON drops invalid fields with warnings and normalizes revision', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'config-test.json')
    const raw = {
      version: 1,
      revision: 'nope',
      overrides: {
        dailyBudgetCNY: 8,
        historyDays: 5,
        'unknown-key': 1,
        holidays: ['2026-02-30'],
        anomalyMinCNY: null,
        prices: { 'deepseek-flash': { output: 5, bogus: 2 } },
      },
    }
    await fs.writeFile(filePath, JSON.stringify(raw), 'utf8')
    const loaded = await readConfigFile(filePath)
    assert.equal(loaded.revision, 0)
    assert.deepEqual(loaded.overrides, {
      dailyBudgetCNY: 8,
    })
    assert.ok(loaded.warnings.some(item => item.key === 'historyDays' && item.code === 'range'))
    assert.ok(loaded.warnings.some(item => item.key === 'unknown-key' && item.code === 'unknown-key'))
    assert.ok(loaded.warnings.some(item => item.key === 'holidays' && item.code === 'format'))
    assert.ok(loaded.warnings.some(item => item.key === 'anomalyMinCNY' && item.code === 'type'))
    assert.ok(loaded.warnings.some(item => item.key === 'prices' && item.code === 'unknown-field'))
    assert.equal(loaded.digest, await readConfigDigest(filePath))
  })
})

test('invalid config backups keep only the newest five matching files', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'config-test.json')
    const matching = []
    for (let index = 0; index < 7; index += 1) {
      const name = `config-test.json.invalid.2020-01-0${index + 1}T00-00-00-000Z.bak`
      matching.push(name)
      await fs.writeFile(path.join(dir, name), `old-${index}`, 'utf8')
    }
    await fs.writeFile(path.join(dir, 'config-test.json.other.2020-01-01.bak'), 'keep', 'utf8')
    await fs.writeFile(path.join(dir, 'config-other.json.invalid.2020-01-01T00-00-00-000Z.bak'), 'keep', 'utf8')
    await fs.writeFile(filePath, '{broken', 'utf8')

    await readConfigFile(filePath)
    const files = await fs.readdir(dir)
    const remaining = files.filter(name => /^config-test\.json\.invalid\.\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.bak$/.test(name))
    assert.equal(remaining.length, 5)
    assert.ok(!remaining.includes(matching[0]))
    assert.ok(!remaining.includes(matching[1]))
    assert.ok(files.includes('config-test.json.other.2020-01-01.bak'))
    assert.ok(files.includes('config-other.json.invalid.2020-01-01T00-00-00-000Z.bak'))
  })
})

test('failed writes keep the old file and leave no temporary file behind', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'config-test.json')
    await writeConfigFile(filePath, { revision: 1, overrides: { dailyBudgetCNY: 4 } })
    const before = await fs.readFile(filePath, 'utf8')
    await fs.chmod(dir, 0o500)
    try {
      await assert.rejects(() => writeConfigFile(filePath, { revision: 2, overrides: { dailyBudgetCNY: 9 } }))
    } finally {
      await fs.chmod(dir, 0o700)
    }
    assert.equal(await fs.readFile(filePath, 'utf8'), before)
    const files = await fs.readdir(dir)
    assert.deepEqual(files, ['config-test.json'])
  })
})

test('concurrent writes to the same config file are serialized', async () => {
  await withTempDir(async dir => {
    const filePath = path.join(dir, 'config-test.json')
    await Promise.all([
      writeConfigFile(filePath, { revision: 1, overrides: { dailyBudgetCNY: 1 } }),
      writeConfigFile(filePath, { revision: 2, overrides: { dailyBudgetCNY: 2 } }),
      writeConfigFile(filePath, { revision: 3, overrides: { dailyBudgetCNY: 3 } }),
    ])
    const loaded = await readConfigFile(filePath)
    assert.equal(loaded.revision, 3)
    assert.deepEqual(loaded.overrides, { dailyBudgetCNY: 3 })
    const files = await fs.readdir(dir)
    assert.deepEqual(files, ['config-test.json'])
  })
})
