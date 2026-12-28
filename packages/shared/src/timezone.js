export const APP_TIMEZONE = 'Asia/Jakarta';
export const WIB_OFFSET = '+07:00';

const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const HOUR_TIME_REGEX = /^([01]\d|2[0-3]):00(?::00)?$/;
const TIME_HMS_REGEX = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

export function isValidDateString(dateStr) {
  if (typeof dateStr !== 'string') return false;
  const match = DATE_REGEX.exec(dateStr);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function isValidHourlyTime(timeStr) {
  return typeof timeStr === 'string' && HOUR_TIME_REGEX.test(timeStr);
}

export function parseTimeToMinutes(timeStr) {
  if (typeof timeStr !== 'string') {
    throw new Error(`Invalid time value: ${timeStr}`);
  }
  if (timeStr === '24:00' || timeStr === '24:00:00') {
    return 24 * 60;
  }
  const match = TIME_HMS_REGEX.exec(timeStr);
  if (!match) {
    throw new Error(`Invalid time format: ${timeStr}`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours * 60 + minutes;
}

export function parseHourFromTime(timeStr) {
  if (!isValidHourlyTime(timeStr)) {
    throw new Error(`Time must be an exact hour (HH:00): ${timeStr}`);
  }
  return Number(timeStr.slice(0, 2));
}

function addDaysToDateStr(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = String(dt.getUTCFullYear()).padStart(4, '0');
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function buildWibIso(dateStr, hourInt) {
  if (!isValidDateString(dateStr)) {
    throw new Error(`Invalid date string: ${dateStr}`);
  }
  if (!Number.isInteger(hourInt) || hourInt < 0 || hourInt > 24) {
    throw new Error(`Hour must be an integer between 0 and 24: ${hourInt}`);
  }
  const finalDate = hourInt === 24 ? addDaysToDateStr(dateStr, 1) : dateStr;
  const finalHour = hourInt === 24 ? '00' : String(hourInt).padStart(2, '0');
  return `${finalDate}T${finalHour}:00:00${WIB_OFFSET}`;
}

export function buildSlotRange(dateStr, startHour, durationHours) {
  if (!Number.isInteger(durationHours) || durationHours < 1) {
    throw new Error('Duration must be an integer >= 1 hour');
  }
  const endHour = startHour + durationHours;
  if (endHour > 24) {
    throw new Error('Reservation cannot cross midnight (end hour > 24)');
  }
  const startIso = buildWibIso(dateStr, startHour);
  const endIso = buildWibIso(dateStr, endHour);
  return {
    startIso,
    endIso,
    startDate: new Date(startIso),
    endDate: new Date(endIso),
    pgRange: `[${startIso},${endIso})`,
  };
}

export function formatHour(hourInt) {
  return `${String(hourInt).padStart(2, '0')}:00`;
}

export function getWibParts(dateInput) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

