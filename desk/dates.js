// Дати по памет: „лято 1996“, „май 2003“, „90-те“. Пази се начална дата
// (event_date, вижда я и телефонният ап) + точност (date_precision).
const MONTHS = ['януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември'];
const STEMS = ['яну', 'фев', 'март', 'апр', 'май', 'юни', 'юли', 'авг', 'сеп', 'окт', 'ноем', 'дек'];
const SEASONS = { зима: 1, пролет: 4, лято: 7, есен: 10 };
const SEASON_BY_MONTH = { 1: 'зима', 4: 'пролет', 7: 'лято', 10: 'есен' };

const pad = (n) => String(n).padStart(2, '0');
export const iso = (y, m = 1, d = 1) => `${y}-${pad(m)}-${pad(d)}`;
const real = (y, m, d) => {
  const t = new Date(y, m - 1, d);
  return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d;
};
const fullYear = (s, now) => {
  const n = Number(s);
  if (s.length > 2) return n;
  return n <= now.getFullYear() % 100 ? 2000 + n : 1900 + n;
};

export function parseWhen(input, { now = new Date(), birth = null } = {}) {
  const s = String(input || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const maxYear = now.getFullYear() + 1;
  const ok = (y) => y >= 1850 && y <= maxYear;
  const day = (y, m, d) => (ok(y) && real(y, m, d) ? { date: iso(y, m, d), precision: 'day' } : null);
  const shift = (n) => { const t = new Date(now); t.setDate(t.getDate() - n); return day(t.getFullYear(), t.getMonth() + 1, t.getDate()); };
  if (s === 'днес') return shift(0);
  if (s === 'вчера') return shift(1);
  if (s === 'онзи ден') return shift(2);

  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return day(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})( ?г\.?)?$/);
  if (m) return day(fullYear(m[3], now), +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[./](\d{4})( ?г\.?)?$/);
  if (m) return ok(+m[2]) && +m[1] >= 1 && +m[1] <= 12 ? { date: iso(+m[2], +m[1]), precision: 'month' } : null;

  m = s.match(/(?:^|\D)(\d{4}|\d{2})\s?-?\s?те(?=$|[\s.,])/);
  if (m) {
    const raw = m[1];
    const y = raw.length === 4 ? +raw : (+raw <= 20 ? 2000 : 1900) + +raw;
    return y % 10 === 0 && ok(y) ? { date: iso(y), precision: 'decade' } : null;
  }

  m = s.match(/^(?:на )?(\d{1,2})(?: ?г\.?| години| годишен| годишна)$/);
  if (m && birth && s.length > 2) {
    const y = Number(birth) + +m[1];
    return ok(y) ? { date: iso(y), precision: 'year' } : null;
  }

  const ym = s.match(/(?:^|\D)(\d{4})(?!\d)/);
  if (!ym || !ok(+ym[1])) return null;
  const y = +ym[1];
  for (const [name, month] of Object.entries(SEASONS)) {
    if (s.includes(name) || (name === 'лято' && s.includes('лет'))) return { date: iso(y, month), precision: 'season' };
  }
  const mi = STEMS.findIndex((stem) => new RegExp(`(^|[\\s\\d.])${stem}`).test(s));
  if (mi >= 0) {
    const d = s.match(/^(\d{1,2})\s/);
    if (d) return day(y, mi + 1, +d[1]);
    return { date: iso(y, mi + 1), precision: 'month' };
  }
  return /^(?:през |около |към )?\d{4}( ?г\.?| година)?$/.test(s) ? { date: iso(y), precision: 'year' } : null;
}

export function formatWhen(date, precision = 'day') {
  if (!date) return '';
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  if (precision === 'decade') { const t = Math.floor(y / 10) * 10; return t >= 2000 ? `${t}-те` : `${t % 100}-те`; }
  if (precision === 'year') return String(y);
  if (precision === 'season') return `${SEASON_BY_MONTH[m] || MONTHS[m - 1]} ${y}`;
  if (precision === 'month') return `${MONTHS[m - 1]} ${y}`;
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export const yearOf = (date) => (date ? Number(date.slice(0, 4)) : null);

const PERIODS = [[10, 'До 10 години'], [15, '10–15 години'], [20, '15–20 години'], [30, '20–30 години'], [Infinity, 'След 30']];
export function periodOf(date, birth) {
  if (!date || !birth) return 'Без дата';
  const age = yearOf(date) - Number(birth);
  return PERIODS.find(([max]) => age < max)[1];
}
export const PERIOD_ORDER = PERIODS.map((p) => p[1]);
