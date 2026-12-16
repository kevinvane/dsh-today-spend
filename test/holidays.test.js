import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILTIN_CALENDAR_YEARS,
  BUILTIN_HOLIDAYS,
  BUILTIN_MAKEUP_WORKDAYS,
  daysInYear,
} from '../holidays.js'
import { beijingDate, isPeak, nextPeriodChange, resolvePricing } from '../pricing.js'

const at = text => Date.parse(`${text}+08:00`)

test('built-in calendar is legal, covers 2025-2027, and has no overlap', () => {
  const all = [...BUILTIN_HOLIDAYS, ...BUILTIN_MAKEUP_WORKDAYS]
  for (const day of all) {
    assert.match(day, /^\d{4}-\d{2}-\d{2}$/)
    const time = Date.parse(`${day}T00:00:00+08:00`)
    assert.equal(beijingDate(time), day, `${day} is a real Beijing day`)
  }
  assert.deepEqual(BUILTIN_CALENDAR_YEARS, [2025, 2026, 2027])
  for (const year of BUILTIN_CALENDAR_YEARS) {
    assert.ok(daysInYear(BUILTIN_HOLIDAYS, year).length > 0, `${year} has holidays`)
    assert.ok(daysInYear(BUILTIN_MAKEUP_WORKDAYS, year).length > 0, `${year} has make-up days`)
  }
  const holidays = new Set(BUILTIN_HOLIDAYS)
  assert.equal(BUILTIN_MAKEUP_WORKDAYS.some(day => holidays.has(day)), false)
  assert.equal(new Set(BUILTIN_HOLIDAYS).size, BUILTIN_HOLIDAYS.length)
  assert.equal(new Set(BUILTIN_MAKEUP_WORKDAYS).size, BUILTIN_MAKEUP_WORKDAYS.length)
})

test('built-in 2027 Spring Festival is off-peak and make-up weekends are peak', () => {
  const calendar = resolvePricing({})
  assert.equal(isPeak(at('2027-02-08T10:00:00'), calendar), false)
  assert.equal(isPeak(at('2027-02-13T10:00:00'), calendar), false)
  assert.equal(isPeak(at('2027-01-31T10:00:00'), calendar), true)
  assert.equal(isPeak(at('2027-02-14T10:00:00'), calendar), true)
})

test('built-in 2026 Spring Festival spans nine days', () => {
  const calendar = resolvePricing({})
  assert.equal(isPeak(at('2026-02-16T10:00:00'), calendar), false)
  assert.equal(isPeak(at('2026-02-23T10:00:00'), calendar), false)
  assert.equal(isPeak(at('2026-02-14T10:00:00'), calendar), true)
  assert.equal(isPeak(at('2026-02-28T10:00:00'), calendar), true)
})

test('built-in 2027 National Day is off-peak and make-up days are peak', () => {
  const calendar = resolvePricing({})
  for (let day = 1; day <= 7; day += 1) {
    assert.equal(isPeak(at(`2027-10-0${day}T10:00:00`), calendar), false)
  }
  assert.equal(isPeak(at('2027-09-26T10:00:00'), calendar), true)
  assert.equal(isPeak(at('2027-10-09T10:00:00'), calendar), true)
})

test('configured days override the built-in calendar in both directions', () => {
  const calendar = resolvePricing({
    holidays: ['2027-01-31'],
    makeupWorkdays: ['2027-02-08'],
  })
  assert.equal(isPeak(at('2027-01-31T10:00:00'), calendar), false)
  assert.equal(isPeak(at('2027-02-08T10:00:00'), calendar), true)
  assert.equal(isPeak(at('2027-02-09T10:00:00'), calendar), false)
})

test('holidayCalendar false leaves only the configured lists', () => {
  const calendar = resolvePricing({ holidayCalendar: false })
  assert.equal(isPeak(at('2027-02-08T10:00:00'), calendar), true)
  assert.equal(isPeak(at('2027-01-31T10:00:00'), calendar), false)

  const manual = resolvePricing({ holidayCalendar: false, holidays: ['2027-02-08'] })
  assert.equal(isPeak(at('2027-02-08T10:00:00'), manual), false)
  assert.equal(isPeak(at('2027-02-09T10:00:00'), manual), true)
})

test('nextPeriodChange walks across the built-in Spring Festival and National Day', () => {
  const calendar = resolvePricing({})
  assert.deepEqual(nextPeriodChange(at('2027-02-04T19:00:00'), calendar), {
    at: at('2027-02-14T09:00:00'),
    period: 'peak',
  })
  assert.deepEqual(nextPeriodChange(at('2027-09-30T19:00:00'), calendar), {
    at: at('2027-10-08T09:00:00'),
    period: 'peak',
  })
})
