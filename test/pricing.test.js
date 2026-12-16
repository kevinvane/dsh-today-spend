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
