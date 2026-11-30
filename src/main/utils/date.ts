const PK_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Karachi',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Returns YYYY-MM-DD in Pakistan Standard Time (Asia/Karachi, UTC+5).
 * Avoids the UTC midnight shift where 00:00–04:59 PKT becomes yesterday's date.
 */
export function formatDatePK(date: Date = new Date()): string {
  return PK_DATE_FORMATTER.format(date);
}

/**
 * Returns today's YYYY-MM-DD date string in Asia/Karachi timezone.
 */
export function todayPK(): string {
  return formatDatePK(new Date());
}

/**
 * Returns local start-of-day and end-of-day Date objects for a YYYY-MM-DD string.
 */
export function localDayBoundsFromDateStr(dateStr: string): { dayStart: Date; dayEnd: Date } {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) {
    const now = new Date();
    return {
      dayStart: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0),
      dayEnd: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999),
    };
  }
  return {
    dayStart: new Date(y, m - 1, d, 0, 0, 0, 0),
    dayEnd: new Date(y, m - 1, d, 23, 59, 59, 999),
  };
}
