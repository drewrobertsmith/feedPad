const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The longest date read; real ones are under 50 characters. */
const MAX_DATE = 100;

/**
 * Month names and abbreviations by the start they're recognised by, in English, German, French, Spanish, Italian,
 * Dutch and Portuguese, accents removed. The longest matching start wins, so "juil" (July) beats "jui".
 */
const MONTHS: [string, number][] = (
  [
    ['jan', 'ene', 'gen'],
    ['feb', 'fev'],
    ['mar', 'mrz', 'maa', 'mrt'],
    ['apr', 'abr', 'avr'],
    ['may', 'mai', 'mag', 'mei'],
    ['jun', 'juin', 'giu'],
    ['jul', 'juil', 'lug'],
    ['aug', 'ago', 'aou'],
    ['sep', 'set'],
    ['oct', 'okt', 'ott', 'out'],
    ['nov'],
    ['dec', 'dez', 'dic'],
  ] as const
)
  .flatMap((starts, month) => starts.map((start): [string, number] => [start, month]))
  .toSorted(([a], [b]) => b.length - a.length);

/** Time-zone names feeds use, as offsets from UTC. Ambiguous ones take their most common reading (IST: India). */
const ZONES: Record<string, number> = {
  z: 0, ut: 0, utc: 0, gmt: 0, wet: 0,
  bst: 1, ist: 5.5, cet: 1, met: 1, west: 1,
  cest: 2, mest: 2, eet: 2, sast: 2,
  eest: 3, msk: 3,
  hkt: 8, sgt: 8, awst: 8, jst: 9, kst: 9, acst: 9.5, aest: 10, aedt: 11, nzst: 12, nzdt: 13,
  est: -5, edt: -4, cst: -6, cdt: -5, mst: -7, mdt: -6, pst: -8, pdt: -7, akst: -9, akdt: -8, hst: -10,
};

/** A month's number (0–11) from its name in any language above, or undefined. */
function monthOf(name: string): number | undefined {
  const plain = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  return MONTHS.find(([start]) => plain.startsWith(start))?.[1];
}

/** A zone's offset from UTC in milliseconds: numeric (+0100, +01:00) or named. No zone is UTC; an unknown one, too. */
function offsetOf(zone: string): number {
  const numeric = zone.match(/^(?:gmt|utc)?([+-])(\d{2}):?(\d{2})/i);
  if (numeric) return (numeric[1] === '-' ? -1 : 1) * (Number(numeric[2]) * HOUR + Number(numeric[3]) * MINUTE);
  return (ZONES[zone.match(/^[a-z]*/i)![0].toLowerCase()] ?? 0) * HOUR;
}

/** The instant these parts name, or undefined when any is out of range (a 32nd of December, a 25th hour). */
function instant(year: number, month: number, day: number, hour: number, minute: number, second: number, ms: number, offset: number) {
  const at = Date.UTC(year, month, day, hour, minute, second, ms);
  const back = new Date(at);
  const valid = back.getUTCMonth() === month && back.getUTCDate() === day && hour < 24 && minute < 60 && second < 61;
  return valid ? at - offset : undefined;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?)?\s*(.*)$/i;
/** RFC 822 and its variants: an optional weekday, the day, the month by name, the year, then the time and zone. */
const RFC822 = /^(?:[^\d,]*,?\s*)?(\d{1,2})\s+([^\s\d.]+)\.?\s+(\d{4}|\d{2})(?!\d)(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(.*)$/;

/**
 * The instant a feed's date names (FEED-173), or undefined when it can't be read. Reads RFC 822 with month and
 * weekday names in several languages, zone names V8 doesn't know (CEST, IST), missing seconds, and ISO 8601. A date
 * with no zone is read as UTC, never as the server's local time.
 */
export function readDate(value: string): number | undefined {
  const trimmed = value.trim();
  // No real date is longer; a hostile one is never matched, which costs the square of its length (Q8).
  if (trimmed.length > MAX_DATE) return undefined;
  const iso = trimmed.match(ISO);
  if (iso) {
    const [, y, mo, d, h = '0', mi = '0', s = '0', frac = '0', zone] = iso;
    return instant(+y, +mo - 1, +d, +h, +mi, +s, Number(frac.padEnd(3, '0')), offsetOf(zone));
  }
  const rfc = trimmed.match(RFC822);
  if (rfc) {
    const [, d, name, y, h = '0', mi = '0', s = '0', zone] = rfc;
    const month = monthOf(name);
    if (month === undefined) return undefined;
    const year = y.length === 2 ? (Number(y) < 50 ? 2000 : 1900) + Number(y) : Number(y);
    return instant(year, month, +d, +h, +mi, +s, 0, offsetOf(zone));
  }
  return undefined;
}
