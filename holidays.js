/**
 * Built-in Chinese statutory holiday and make-up workday calendar.
 *
 * Source: 国务院办公厅节假日安排通知 (中国政府网).
 * - 2025: 国办发明电〔2024〕12号，2024-11-12 发布
 * - 2026: 国办发明电〔2025〕7号，2025-11-04 发布
 * - 2027: 国办发明电〔2026〕10号，2026-11-05 发布
 *
 * Last checked: 2026-12-16.
 *
 * Update policy: add the next year once its notice is published, keep the
 * previous two years so `historyDays` backfills still use the right calendar.
 * Dates are plain Beijing calendar days; no timezone library is needed.
 */

/** Statutory holiday days (`YYYY-MM-DD`), including weekends inside each break. */
export const BUILTIN_HOLIDAYS = [
  // 2025
  '2025-01-01',
  '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31',
  '2025-02-01', '2025-02-02', '2025-02-03', '2025-02-04',
  '2025-04-04', '2025-04-05', '2025-04-06',
  '2025-05-01', '2025-05-02', '2025-05-03', '2025-05-04', '2025-05-05',
  '2025-05-31',
  '2025-06-01', '2025-06-02',
  '2025-10-01', '2025-10-02', '2025-10-03', '2025-10-04',
  '2025-10-05', '2025-10-06', '2025-10-07', '2025-10-08',

  // 2026
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04',
  '2026-10-05', '2026-10-06', '2026-10-07',

  // 2027
  '2027-01-01', '2027-01-02', '2027-01-03',
  '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09',
  '2027-02-10', '2027-02-11', '2027-02-12', '2027-02-13',
  '2027-04-03', '2027-04-04', '2027-04-05',
  '2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04', '2027-05-05',
  '2027-06-09',
  '2027-09-15',
  '2027-10-01', '2027-10-02', '2027-10-03', '2027-10-04',
  '2027-10-05', '2027-10-06', '2027-10-07',
]

/** Make-up workdays (`YYYY-MM-DD`): weekend days that follow the weekday peak rule. */
export const BUILTIN_MAKEUP_WORKDAYS = [
  // 2025
  '2025-01-26', '2025-02-08', '2025-04-27', '2025-09-28', '2025-10-11',

  // 2026
  '2026-01-04', '2026-02-14', '2026-02-28', '2026-05-09', '2026-09-20', '2026-10-10',

  // 2027
  '2027-01-31', '2027-02-14', '2027-05-08', '2027-09-26', '2027-10-09',
]

/** Years covered by the built-in calendar. */
export const BUILTIN_CALENDAR_YEARS = [2025, 2026, 2027]

/**
 * Select the days that belong to one calendar year.
 * @param {readonly string[]} days - `YYYY-MM-DD` day list.
 * @param {number} year - four-digit year.
 * @returns {string[]} matching days in their original order.
 */
export function daysInYear(days, year) {
  const prefix = `${String(year).padStart(4, '0')}-`
  return days.filter(day => day.startsWith(prefix))
}
