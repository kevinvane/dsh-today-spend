import test from 'node:test'
import assert from 'node:assert/strict'
import { DAY_MS, beijingDate, isPeak, nextPeriodChange, resolvePricing } from '../pricing.js'

const at = text => Date.parse(`${text}+08:00`)
const dayAfter = (day, offset) => beijingDate(at(`${day}T00:00:00`) + offset * DAY_MS)

test('peak windows follow Beijing weekday hours', () => {
  const calendar = resolvePricing({})
  assert.equal(isPeak(at('2026-12-15T08:59:00'), calendar), false)
  assert.equal(isPeak(at('2026-12-15T09:00:00'), calendar), true)
  assert.equal(isPeak(at('2026-12-15T11:59:00'), calendar), true)
  assert.equal(isPeak(at('2026-12-15T12:00:00'), calendar), false)
  assert.equal(isPeak(at('2026-12-15T14:00:00'), calendar), true)
  assert.equal(isPeak(at('2026-12-15T17:59:00'), calendar), true)
  assert.equal(isPeak(at('2026-12-15T18:00:00'), calendar), false)
  assert.equal(isPeak(at('2026-12-19T10:00:00'), calendar), false)
})

test('holidays are off-peak and make-up weekends are peak', () => {
  const calendar = resolvePricing({
    holidays: ['2026-12-15'],
    makeupWorkdays: ['2026-12-19'],
  })
  assert.equal(isPeak(at('2026-12-15T10:00:00'), calendar), false)
  assert.equal(isPeak(at('2026-12-19T10:00:00'), calendar), true)
  assert.equal(isPeak(at('2026-12-19T10:00:00'), resolvePricing({})), false)
})

test('invalid calendar dates are ignored', () => {
  const calendar = resolvePricing({
    holidays: ['2026-12-15', '2026-02-30', '2026-04-31', '2026-13-01', 'not-a-day', 20261215],
    makeupWorkdays: ['2026-12-19', '2026-00-10'],
  })
  assert.ok(calendar.holidays.has('2026-12-15'))
  assert.equal(calendar.holidays.has('2026-02-30'), false)
  assert.equal(calendar.holidays.has('2026-04-31'), false)
  assert.equal(calendar.holidays.has('2026-13-01'), false)
  assert.equal(calendar.holidays.has('not-a-day'), false)
  assert.ok(calendar.makeupWorkdays.has('2026-12-19'))
  assert.equal(calendar.makeupWorkdays.has('2026-00-10'), false)
})

test('nextPeriodChange walks over weekends and holidays', () => {
  const fridayEvening = at('2026-12-18T19:00:00')
  assert.deepEqual(nextPeriodChange(fridayEvening, resolvePricing({})), {
    at: at('2026-12-21T09:00:00'),
    period: 'peak',
  })

  const holidayMonday = resolvePricing({ holidays: ['2026-12-21'] })
  assert.deepEqual(nextPeriodChange(fridayEvening, holidayMonday), {
    at: at('2026-12-22T09:00:00'),
    period: 'peak',
  })
})

test('nextPeriodChange supports holiday blocks longer than 15 days', () => {
  const holidays = Array.from({ length: 20 }, (_, index) => dayAfter('2026-12-14', index))
  const calendar = resolvePricing({ holidays })
  assert.deepEqual(nextPeriodChange(at('2026-12-14T08:00:00'), calendar), {
    at: at('2027-01-04T09:00:00'),
    period: 'peak',
  })
})

test('peak boundaries inside a peak window fall back to off-peak', () => {
  assert.deepEqual(nextPeriodChange(at('2026-12-15T10:30:00'), resolvePricing({})), {
    at: at('2026-12-15T12:00:00'),
    period: 'offpeak',
  })
})

test('price overrides are independent of key order and use two phases', () => {
  const first = resolvePricing({
    prices: {
      'deepseek-official/deepseek-flash': { output: 5 },
      'deepseek-flash': { cacheMiss: 2 },
    },
  }).prices
  const second = resolvePricing({
    prices: {
      'deepseek-flash': { cacheMiss: 2 },
      'deepseek-official/deepseek-flash': { output: 5 },
    },
  }).prices
  assert.deepEqual(first, second)
  assert.equal(first['deepseek-flash'].cacheMiss, 2)
  assert.equal(first['deepseek-flash'].cacheWrite, 2)
  assert.equal(first['deepseek-flash'].cacheHit, 0.02)
  assert.equal(first['deepseek-flash'].output, 4)
  assert.deepEqual(first['deepseek-official/deepseek-flash'], {
    cacheHit: 0.02,
    cacheMiss: 2,
    cacheWrite: 2,
    output: 5,
  })
})

test('cacheMiss-only overrides make cacheWrite follow unless cacheWrite is explicit', () => {
  const missOnly = resolvePricing({
    prices: {
      'deepseek-flash': { cacheMiss: 2 },
      'deepseek-official/deepseek-flash': { cacheMiss: 3 },
    },
  }).prices
  assert.equal(missOnly['deepseek-flash'].cacheWrite, 2)
  assert.equal(missOnly['deepseek-official/deepseek-flash'].cacheWrite, 3)

  const explicit = resolvePricing({
    prices: {
      'deepseek-flash': { cacheMiss: 2, cacheWrite: 0.5 },
    },
  }).prices
  assert.equal(explicit['deepseek-flash'].cacheWrite, 0.5)
  assert.equal(explicit['deepseek-flash'].cacheMiss, 2)
})

test('bare overrides do not derive from other bare overrides in the same batch', () => {
  const forward = resolvePricing({
    prices: {
      'deepseek-flash': { output: 9 },
      'deepseek-chat': { cacheMiss: 2 },
    },
  }).prices
  const reverse = resolvePricing({
    prices: {
      'deepseek-chat': { cacheMiss: 2 },
      'deepseek-flash': { output: 9 },
    },
  }).prices
  assert.deepEqual(forward, reverse)
  assert.equal(forward['deepseek-chat'].output, 4)
  assert.equal(forward['deepseek-chat'].cacheMiss, 2)
  assert.equal(forward['deepseek-flash'].output, 9)
})

test('qualified overrides inherit finalized bare prices and alias defaults remain intact', () => {
  const prices = resolvePricing({
    prices: {
      'deepseek-chat': { cacheMiss: 1.5 },
      'deepseek-official/deepseek-chat': { output: 6 },
    },
  }).prices
  assert.equal(prices['deepseek-chat'].output, 4)
  assert.equal(prices['deepseek-chat'].cacheWrite, 1.5)
  assert.deepEqual(prices['deepseek-official/deepseek-chat'], {
    cacheHit: 0.02,
    cacheMiss: 1.5,
    cacheWrite: 1.5,
    output: 6,
  })
  assert.equal(prices['deepseek-flash'].cacheMiss, 1)
  assert.equal(prices['deepseek-flash'].cacheWrite, 1)
  assert.equal(prices['deepseek-v4-pro'].output, 13.5)
})
