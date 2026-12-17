// Minimal iCalendar (RFC 5545) writer: all-day events, one per task.
const CRLF = '\r\n';

/** Escape text values: backslash, semicolon, comma and line breaks; drop other control characters. */
function escapeText(value) {
  return String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** Lines may be at most 75 bytes; longer ones continue on the next line after one space. Never splits a character. */
function fold(line) {
  const parts = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch);
    if (bytes + size > 75) {
      parts.push(current);
      current = ' ';
      bytes = 1;
    }
    current += ch;
    bytes += size;
  }
  parts.push(current);
  return parts.join(CRLF);
}

/** '2026-12-31' -> '20261231' */
const dateValue = (ymd) => String(ymd).replace(/-/g, '');

/** The day after '2026-12-31', as '20270101'. The end of an all-day event is the next day. */
function nextDay(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return dateValue(new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10));
}

/** '2026-12-18T10:20:30.123Z' -> '20261218T102030Z' */
const stamp = (date) => date.toISOString().replace(/[-:]|\.\d{3}/g, '');

/** events: [{ uid, date: 'YYYY-MM-DD', summary, description, url }] */
function calendar({ name, events, now = new Date() }) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TugasHub//Tasks//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART;VALUE=DATE:${dateValue(e.date)}`,
      `DTEND;VALUE=DATE:${nextDay(e.date)}`,
      `SUMMARY:${escapeText(e.summary)}`,
      `DESCRIPTION:${escapeText(e.description)}`,
      `URL:${e.url}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join(CRLF) + CRLF;
}

module.exports = { escapeText, fold, dateValue, nextDay, calendar };
