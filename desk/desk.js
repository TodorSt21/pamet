import { parseWhen, formatWhen, yearOf, periodOf, PERIOD_ORDER } from './dates.js';
import { readMapFile, kmlDownloadUrl, buildKml } from './kml.js';
import * as exifr from './vendor/exifr.js';

const SUPABASE_URL = 'https://vcmypvmwtccejwuaiiod.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZjbXlwdm13dGNjZWp3dWFpaW9kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQxOTQzODgsImV4cCI6MjA4OTc3MDM4OH0.smL2oX-kbE5X0Ojfu-gwGBL_XO8khGedxIMh_1PAbvQ'; // публичен ключ; достъпът се пази от RLS
const MAPTILER_KEY = 'EUCoLY6ma4XHK9Gt2Xxq';
const MAP_STYLE = `https://api.maptiler.com/maps/streets/style.json?key=${MAPTILER_KEY}`;
const MAX_PINS = 5;
const EMOTIONS = ['Горд', 'Благодарен', 'Радостен', 'Носталгичен'];
const RETRO = [['idea', 'Идея'], ['script', 'Сценарий'], ['ready', 'За монтаж'], ['done', 'Публикуван']];
const CONTEXT = [
  ['music', 'Какво се слушаше и гледаше', 'касетки, VHS, предавания'],
  ['fashion', 'Какво се носеше', 'анцузи, широки дънки'],
  ['prices', 'Колко струваше', 'жетон, баничка, вестник'],
  ['tech', 'Каква техника имаше', 'пейджър, CRT монитор'],
  ['gone', 'Какво вече го няма', 'залата, видеотеката'],
];
const QUESTIONS = [
  'Кой звук от детството ти вече не се чува никъде?',
  'Какво имаше в джобовете ти, когато беше на десет?',
  'Кое място в квартала вече не съществува и какво има там сега?',
  'Какво си купи с първите си пари?',
  'Как миришеше у баба ти?',
  'Коя касета или игра си въртял до скъсване?',
  'Кой ти отваряше вратата, когато отидеше на гости без обаждане?',
  'За какво се чакаше на опашка?',
  'Какво правехте, когато спираше токът?',
  'Кой беше най-странният човек, който минаваше през работата ти?',
  'Каква беше първата ти среща с компютър?',
  'Къде се събирахте, когато нямаше къде да се отиде?',
  'Кой предмет си пазил, без да знаеш защо?',
  'Какво си спомняш от пътя до училище?',
];

const $ = (s) => document.querySelector(s);
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.filter((k) => k !== null && k !== undefined));
  return el;
};
const uniq = (a) => [...new Set(a.map((x) => String(x || '').trim()).filter(Boolean))];
const list = (s) => uniq(String(s || '').split(','));

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, storage: localStorage, autoRefreshToken: true, detectSessionInUrl: false },
});
const S = { user: null, memories: [], people: [], places: [], meta: {}, cur: null, view: 'write' };

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
}

/* ── Данни ─────────────────────────────────────────────── */
const photoUrl = (path) => sb.storage.from('memory-photos').getPublicUrl(path).data.publicUrl;
const check = ({ data, error }) => { if (error) throw error; return data; };

function fromRow(r) {
  const t = Array.isArray(r.tags) ? { general: r.tags } : (r.tags || {});
  const pins = r.pin ? (Array.isArray(r.pin) ? r.pin : [r.pin]) : [];
  return {
    id: r.id, title: r.title || '', text: r.text || '', date: r.event_date || '', precision: r.date_precision || 'day',
    location: r.location || '', persons: list(r.person), items: list(r.item), notes: r.notes || '', pins,
    tags: uniq(t.general || []), activity: uniq(t.activity || []), emotions: uniq(t.emotion || []),
    milestone: !!r.is_milestone, context: r.context || {}, retro: r.retro || {}, createdAt: r.created_at || '',
    media: (r.memory_media || []).slice().sort((a, b) => a.position - b.position),
  };
}
// Пращат се само променените колони, за да не се презапише нещо, редактирано от телефона.
const COLUMNS = {
  title: (m) => ({ title: titleOf(m) }),
  text: (m) => ({ text: m.text }),
  when: (m) => ({ event_date: m.date || null, date_precision: m.precision }),
  pins: (m) => ({ pin: m.pins.length ? m.pins : null, location: m.location }),
  persons: (m) => ({ person: m.persons.join(', ') }),
  items: (m) => ({ item: m.items.join(', ') }),
  tags: (m) => ({ tags: { general: m.tags, activity: m.activity, emotion: m.emotions } }),
  notes: (m) => ({ notes: m.notes }),
  milestone: (m) => ({ is_milestone: m.milestone }),
  context: (m) => ({ context: m.context }),
  retro: (m) => ({ retro: m.retro }),
};
const blank = (extra = {}) => ({
  id: crypto.randomUUID(), isNew: true, title: '', text: '', date: '', precision: 'day', location: '', persons: [], items: [],
  notes: '', pins: [], tags: [], activity: [], emotions: [], milestone: false, context: {}, retro: {}, media: [],
  createdAt: new Date().toISOString(), ...extra,
});
function autoTitle(text) {
  const first = text.trim().split(/\n|(?<=[.!?…])\s/)[0].trim();
  if (first.length <= 70) return first.replace(/[.…]$/, '');
  return `${first.slice(0, 70).replace(/\s+\S*$/, '')}…`;
}
const titleOf = (m) => m.title.trim() || autoTitle(m.text) || m.pins[0]?.name || 'Без заглавие';
const isPrivate = (m) => [...m.tags, ...m.activity].some((t) => /само за мен|лично/i.test(t));
const hasContent = (m) => m.title.trim() || m.text.trim() || m.media.length || m.uploads?.length;

/* ── Записване ─────────────────────────────────────────── */
const draftKey = (id) => `pamet-desk:${S.user.id}:${id}`;
function touch(m, ...fields) {
  m.dirty = m.dirty || new Set();
  fields.forEach((f) => m.dirty.add(f));
  if (m.isNew && !hasContent(m)) return;
  if (m.isNew && !S.memories.includes(m)) S.memories.push(m);
  storeDraft(m);
  showStatus(m, 'Записвам…');
  clearTimeout(m.timer);
  m.timer = setTimeout(() => save(m), 900);
  renderList();
}
function storeDraft(m) {
  const { dirty, timer, saving, uploads, ...data } = m;
  try { localStorage.setItem(draftKey(m.id), JSON.stringify({ data, dirty: [...(dirty || [])] })); } catch { /* пълно хранилище */ }
}
function showStatus(m, msg, bad = false) {
  if (m !== S.cur) return;
  $('#status').textContent = msg; $('#status').classList.toggle('bad', bad);
}
function save(m) {
  clearTimeout(m.timer);
  m.saving = (m.saving || Promise.resolve()).then(() => push(m));
  return m.saving;
}
async function push(m) {
  if (m.deleted || (!m.isNew && !m.dirty?.size) || (m.isNew && !hasContent(m))) return !m.isNew;
  const fields = m.isNew ? Object.keys(COLUMNS) : [...m.dirty];
  m.dirty = new Set();
  const row = Object.assign({}, ...fields.map((f) => COLUMNS[f](m)));
  try {
    if (m.isNew) check(await sb.from('memories').upsert({ id: m.id, user_id: S.user.id, ...row }));
    else if (!check(await sb.from('memories').update(row).eq('id', m.id).select('id')).length) throw new Error('Споменът е изтрит от друго устройство.');
    m.isNew = false;
    if (m.dirty.size) storeDraft(m); else { localStorage.removeItem(draftKey(m.id)); showStatus(m, 'Записано'); }
    return true;
  } catch (e) {
    fields.forEach((f) => m.dirty.add(f));
    storeDraft(m);
    showStatus(m, navigator.onLine ? `Не се записа: ${e.message}. Пазя го на компютъра и опитвам пак.` : 'Няма интернет. Пазя го на компютъра.', true);
    clearTimeout(m.timer); m.timer = setTimeout(() => save(m), 15000);
    return false;
  }
}
function restoreDrafts() {
  const prefix = draftKey('');
  for (const key of Object.keys(localStorage).filter((k) => k.startsWith(prefix))) {
    try {
      const { data, dirty } = JSON.parse(localStorage.getItem(key));
      let m = S.memories.find((x) => x.id === data.id);
      if (m) {
        const props = { when: ['date', 'precision'], pins: ['pins', 'location'], tags: ['tags', 'activity', 'emotions'] };
        dirty.flatMap((f) => props[f] || [f]).forEach((p) => { m[p] = data[p]; });
      } else if (data.isNew) { m = { ...data, media: [] }; S.memories.push(m); } else { localStorage.removeItem(key); continue; }
      m.dirty = new Set(dirty);
      save(m);
    } catch { localStorage.removeItem(key); }
  }
}
addEventListener('online', () => S.memories.filter((m) => m.dirty?.size).forEach(save));
addEventListener('beforeunload', (e) => {
  if (S.memories.some((m) => m.uploads?.length)) e.preventDefault();
});

async function load() {
  const [mem, ppl, plc] = await Promise.all([
    sb.from('memories').select('*, memory_media(*)').eq('user_id', S.user.id),
    sb.from('people').select('name').eq('user_id', S.user.id),
    sb.from('places').select('*').eq('user_id', S.user.id).order('name'),
  ]);
  const rows = check(mem).map(fromRow);
  S.people = check(ppl).map((p) => p.name);
  S.places = check(plc);
  // не пипай това, което в момента се пише
  const busy = S.memories.filter((m) => m.isNew || m.dirty?.size || m.uploads?.length);
  S.memories = [...rows.filter((r) => !busy.some((b) => b.id === r.id)), ...busy];
}

/* ── Списък ────────────────────────────────────────────── */
function matches(m, q) {
  if (!q) return true;
  const hay = [m.title, m.text, m.location, m.notes, formatWhen(m.date, m.precision), m.retro.hook, ...m.persons, ...m.items, ...m.tags,
    ...m.activity, ...m.emotions, ...Object.values(m.context), ...m.pins.map((p) => p.name)].join(' ').toLowerCase();
  return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}
function renderList() {
  const group = $('#group').value, box = $('#list'), groups = new Map();
  const byDate = (a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt.localeCompare(a.createdAt);
  const items = S.memories.filter((m) => matches(m, $('#search').value.trim()))
    .sort(group === 'recent' ? (a, b) => b.createdAt.localeCompare(a.createdAt) : byDate);
  for (const m of items) {
    const g = group === 'recent' ? 'Последно записани' : group === 'period' ? periodOf(m.date, S.meta.birth_year) : yearOf(m.date) || 'Без дата';
    groups.set(g, [...(groups.get(g) || []), m]);
  }
  let entries = [...groups];
  if (group === 'period') entries.sort((a, b) => PERIOD_ORDER.indexOf(a[0]) - PERIOD_ORDER.indexOf(b[0]));
  const top = box.scrollTop;
  box.replaceChildren(...entries.flatMap(([name, ms]) => [h('h2', { textContent: name }), ...ms.map((m) => h('button', {
    className: 'item', type: 'button', 'aria-current': m === S.cur ? 'true' : null, onclick: () => open(m),
  }, h('b', { textContent: titleOf(m) }), m.media[0] ? h('img', { src: photoUrl(m.media[0].storage_path), alt: '', loading: 'lazy' }) : null,
  h('small', { textContent: [formatWhen(m.date, m.precision), m.pins[0]?.name || m.location].filter(Boolean).join(', ') || 'без дата' })))]));
  if (!items.length) box.append(h('p', { className: 'hint', style: 'padding:16px 8px', textContent: S.memories.length ? 'Няма такъв спомен.' : 'Още няма спомени. Започни с един ред, останалото ще дойде.' }));
  box.scrollTop = top;
}

/* ── Редактор ──────────────────────────────────────────── */
const grow = (el) => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; };
function open(m, { focus = false } = {}) {
  if (S.cur && S.cur !== m && S.cur.dirty?.size && hasContent(S.cur)) save(S.cur);
  S.cur = m;
  setView('write');
  const auto = m.title && m.title === autoTitle(m.text);
  if (auto) m.title = '';
  $('#title').value = m.title; $('#text').value = m.text; $('#notes').value = m.notes;
  $('#title').placeholder = autoTitle(m.text) || 'Заглавие (може и накрая)';
  $('#when').value = formatWhen(m.date, m.precision); $('#when-hint').textContent = '';
  $('#where').value = ''; $('#milestone').checked = m.milestone;
  $('#question').hidden = true; $('#exif').hidden = true;
  $('#retro-status').value = m.retro.status || ''; $('#retro-hook').value = m.retro.hook || '';
  document.querySelectorAll('[data-ctx]').forEach((el) => { el.value = m.context[el.dataset.ctx] || ''; });
  $('#context').open = Object.values(m.context).some(Boolean);
  $('#retro-box').open = !!m.retro.status; $('#notes-box').open = !!m.notes;
  $('#remove').hidden = m.isNew && !hasContent(m);
  $('#status').classList.remove('bad');
  $('#status').textContent = m.isNew ? 'Пиши. Записва се само.' : m.dirty?.size ? 'Записвам…' : 'Записано';
  grow($('#title')); grow($('#text'));
  renderTokens(); renderEmotions(); renderPhotos(); renderPins(true); renderList();
  $('#page').scrollTop = 0; $('#details').scrollTop = 0;
  if (focus) $('#text').focus();
}
const create = (extra) => open(blank(extra), { focus: true });

function bindEditor() {
  $('#title').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\n/g, ' '); S.cur.title = e.target.value; grow(e.target); touch(S.cur, 'title'); $('#remove').hidden = false; });
  $('#title').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#text').focus(); } });
  $('#text').addEventListener('input', (e) => {
    S.cur.text = e.target.value; grow(e.target);
    $('#title').placeholder = autoTitle(S.cur.text) || 'Заглавие (може и накрая)';
    touch(S.cur, 'text', ...(S.cur.title.trim() ? [] : ['title'])); $('#remove').hidden = false;
  });
  $('#notes').addEventListener('input', (e) => { S.cur.notes = e.target.value; touch(S.cur, 'notes'); });
  $('#milestone').addEventListener('change', (e) => { S.cur.milestone = e.target.checked; touch(S.cur, 'milestone'); });

  const when = $('#when');
  const readWhen = () => parseWhen(when.value, { birth: S.meta.birth_year });
  when.addEventListener('input', () => {
    const w = readWhen();
    $('#when-hint').textContent = !when.value.trim() ? '' : w ? `Разбрах: ${formatWhen(w.date, w.precision)}` : 'Опитай „лято 1996“, „май 2003“ или „90-те“';
    if (w || !when.value.trim()) { Object.assign(S.cur, w || { date: '', precision: 'day' }); touch(S.cur, 'when'); }
  });
  when.addEventListener('blur', () => { if (!when.value.trim() || readWhen()) { when.value = formatWhen(S.cur.date, S.cur.precision); $('#when-hint').textContent = ''; } });

  for (const [key, label, ph] of CONTEXT) {
    $('#context').append(h('label', {}, label, h('textarea', { rows: 2, placeholder: ph, 'data-ctx': key, oninput: (e) => {
      const c = { ...S.cur.context };
      if (e.target.value.trim()) c[key] = e.target.value; else delete c[key];
      S.cur.context = c; touch(S.cur, 'context');
    } })));
  }
  $('#retro-status').append(h('option', { value: '', textContent: 'Не е за канала' }), ...RETRO.map(([value, textContent]) => h('option', { value, textContent })));
  $('#retro-status').addEventListener('change', (e) => setRetro(S.cur, { status: e.target.value }));
  $('#retro-hook').addEventListener('input', (e) => setRetro(S.cur, { hook: e.target.value }));
  $('#brief').addEventListener('click', () => copyBrief([S.cur], titleOf(S.cur)));
  $('#prompt').addEventListener('click', () => {
    const untold = untoldPlaces();
    const i = Math.floor(Math.random() * (QUESTIONS.length + Math.min(untold.length, QUESTIONS.length)));
    const place = i >= QUESTIONS.length ? untold[Math.floor(Math.random() * untold.length)] : null;
    if (hasContent(S.cur) || S.cur.pins.length) create();
    if (place) addPin({ lat: place.lat, lng: place.lng, name: place.name });
    $('#question').textContent = place ? `${place.name}. С кого беше там последния път и какво стана?` : QUESTIONS[i];
    $('#question').hidden = false; $('#text').focus();
  });
  $('#remove').addEventListener('click', removeCurrent);
}
function setRetro(m, change) {
  m.retro = Object.fromEntries(Object.entries({ ...m.retro, ...change }).filter(([, v]) => v));
  touch(m, 'retro');
}
async function removeCurrent() {
  const m = S.cur, dlg = $('#confirm');
  dlg.querySelector('p').textContent = `Да изтрия ли „${titleOf(m)}“${m.media.length ? ' и снимките към него' : ''}? Няма връщане назад.`;
  dlg.returnValue = ''; dlg.showModal();
  await new Promise((r) => dlg.addEventListener('close', r, { once: true }));
  if (dlg.returnValue !== 'yes') return;
  clearTimeout(m.timer); m.deleted = true;
  await m.saving;
  try {
    if (!m.isNew) {
      check(await sb.from('memories').delete().eq('id', m.id));
      if (m.media.length) await sb.storage.from('memory-photos').remove(m.media.map((x) => x.storage_path));
    }
    localStorage.removeItem(draftKey(m.id));
    S.memories = S.memories.filter((x) => x !== m);
    create();
  } catch (e) { m.deleted = false; toast(`Не се изтри: ${e.message}`); }
}

function renderEmotions() {
  $('#emotions').replaceChildren(...uniq([...EMOTIONS, ...S.cur.emotions]).map((name) => h('button', {
    type: 'button', textContent: name, 'aria-pressed': String(S.cur.emotions.includes(name)),
    onclick: () => { const e = S.cur.emotions; S.cur.emotions = e.includes(name) ? e.filter((x) => x !== name) : [...e, name]; touch(S.cur, 'tags'); renderEmotions(); },
  })));
}

/* Полета с чипове и подсказки */
const known = {
  persons: () => uniq([...S.people, ...S.memories.flatMap((m) => m.persons)]),
  items: () => uniq(S.memories.flatMap((m) => m.items)),
  tags: () => uniq(S.memories.flatMap((m) => [...m.tags, ...m.activity])),
};
function suggester(input, ul, getOptions, pick) {
  let opts = [], sel = -1;
  const close = () => { ul.hidden = true; sel = -1; };
  const paint = () => [...ul.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === sel)));
  const show = (o) => {
    opts = o; sel = -1; ul.hidden = !o.length;
    ul.replaceChildren(...o.map((x) => h('li', { onmousedown: (e) => { e.preventDefault(); close(); pick(x); } }, x.name, x.note ? h('small', { textContent: x.note }) : null)));
  };
  input.addEventListener('input', () => getOptions(input.value.trim(), show));
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    if (ul.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length; paint(); }
    if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); e.stopImmediatePropagation(); const x = opts[sel]; close(); pick(x); }
    if (e.key === 'Escape') close();
  });
  return close;
}
function renderTokens(only) {
  document.querySelectorAll('.tokens').forEach((box) => {
    const f = box.dataset.field;
    if (only && only !== f) return;
    const values = f === 'tags' ? [...S.cur.tags, ...S.cur.activity] : S.cur[f];
    const drop = (v) => {
      S.cur[f] = S.cur[f].filter((x) => x !== v);
      if (f === 'tags') S.cur.activity = S.cur.activity.filter((x) => x !== v);
      touch(S.cur, f); renderTokens(f);
    };
    const m = S.cur;
    const add = (raw) => {
      if (m !== S.cur) return;
      const fresh = list(raw).filter((v) => !values.some((x) => x.toLowerCase() === v.toLowerCase()));
      if (fresh.length) { S.cur[f] = [...S.cur[f], ...fresh]; touch(S.cur, f); }
      renderTokens(f);
    };
    const input = h('input', { id: f, autocomplete: 'off' });
    const ul = h('ul', { className: 'suggest', hidden: true });
    const refocus = (raw) => { input.value = ''; add(raw); box.querySelector('input').focus(); };
    suggester(input, ul, (q, show) => show(q ? known[f]().filter((v) => v.toLowerCase().includes(q.toLowerCase()) && !values.includes(v)).slice(0, 7).map((name) => ({ name })) : []), (x) => refocus(x.name));
    input.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ',') && input.value.trim()) { e.preventDefault(); refocus(input.value); }
      if (e.key === 'Backspace' && !input.value && values.length) { drop(values.at(-1)); box.querySelector('input').focus(); }
    });
    input.addEventListener('blur', () => { const raw = input.value; input.value = ''; if (raw.trim()) setTimeout(() => add(raw), 0); });
    box.replaceChildren(...values.map((v) => h('span', { className: 'chip' }, v, h('button', { type: 'button', 'aria-label': `Махни ${v}`, textContent: '×', onclick: () => drop(v) }))), input, ul);
  });
}

/* ── Снимки ────────────────────────────────────────────── */
async function shrink(file, max = 1600) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = h('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('снимката не се обработи'))), 'image/jpeg', 0.85));
}
async function addPhotos(files) {
  const m = S.cur, images = [...files].filter((f) => f.type.startsWith('image/'));
  if (!images.length) { if (files.length) toast('Тук могат да се добавят само снимки.'); return; }
  readExif(m, images);
  m.uploads = m.uploads || [];
  const jobs = images.map((file) => ({ file, preview: URL.createObjectURL(file) }));
  m.uploads.push(...jobs);
  $('#remove').hidden = false;
  if (m.isNew) touch(m, 'title');
  renderPhotos();
  for (const job of jobs) {
    try {
      if (m.isNew && !(await save(m))) throw new Error('споменът още не е записан');
      const blob = await shrink(job.file);
      const position = m.media.length ? Math.max(...m.media.map((x) => x.position)) + 1 : 0;
      const path = `${S.user.id}/${m.id}/${position}-${Date.now()}.jpg`;
      check(await sb.storage.from('memory-photos').upload(path, blob, { contentType: 'image/jpeg' }));
      const res = await sb.from('memory_media').insert({ memory_id: m.id, storage_path: path, position }).select().single();
      if (res.error) { await sb.storage.from('memory-photos').remove([path]); throw res.error; }
      m.media.push(res.data);
    } catch (e) { toast(`„${job.file.name}“ не се качи: ${e.message}`); }
    m.uploads = m.uploads.filter((x) => x !== job);
    URL.revokeObjectURL(job.preview);
    if (m === S.cur) renderPhotos();
  }
  renderList();
}
async function readExif(m, files) {
  for (const f of files) {
    const [tags, gps] = await Promise.all([exifr.parse(f).catch(() => null), exifr.gps(f).catch(() => null)]);
    const t = tags?.DateTimeOriginal;
    const date = t instanceof Date && !Number.isNaN(+t) ? `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}` : null;
    const useDate = date && !m.date, usePin = Number.isFinite(gps?.latitude) && !m.pins.length;
    if (!useDate && !usePin) continue;
    if (m !== S.cur) return;
    const box = $('#exif');
    box.replaceChildren(...['От снимката:', useDate ? h('button', { type: 'button', textContent: `Дата ${formatWhen(date)}`, onclick: (e) => {
      Object.assign(m, { date, precision: 'day' }); $('#when').value = formatWhen(date); touch(m, 'when'); e.target.remove(); if (!box.querySelector('button')) box.hidden = true;
    } }) : null, usePin ? h('button', { type: 'button', textContent: 'Място на картата', onclick: async (e) => {
      e.target.remove(); if (!box.querySelector('button')) box.hidden = true;
      addPin({ lat: gps.latitude, lng: gps.longitude, name: await nameAt(gps.latitude, gps.longitude) });
    } }) : null].filter(Boolean));
    box.hidden = false;
    return;
  }
}
function renderPhotos() {
  const m = S.cur;
  const cover = async (p) => {
    const order = [p, ...m.media.filter((x) => x !== p)];
    try {
      for (const [i, x] of order.entries()) if (x.position !== i) { check(await sb.from('memory_media').update({ position: i }).eq('id', x.id)); x.position = i; }
      m.media = order;
    } catch (e) { toast(`Корицата не се смени: ${e.message}`); }
    renderPhotos(); renderList();
  };
  const drop = async (p) => {
    try {
      check(await sb.from('memory_media').delete().eq('id', p.id));
      await sb.storage.from('memory-photos').remove([p.storage_path]);
      m.media = m.media.filter((x) => x !== p);
    } catch (e) { toast(`Снимката не се махна: ${e.message}`); }
    renderPhotos(); renderList();
  };
  $('#photos').replaceChildren(
    ...m.media.map((p, i) => h('div', { className: 'photo' },
      h('img', { src: photoUrl(p.storage_path), alt: `Снимка ${i + 1}`, onclick: (e) => { $('#viewer img').src = e.target.src; $('#viewer').showModal(); } }),
      i === 0 && m.media.length > 1 ? h('span', { textContent: 'Корица' }) : null,
      h('div', {}, i ? h('button', { type: 'button', textContent: 'Корица', onclick: () => cover(p) }) : null, h('button', { type: 'button', textContent: 'Махни', onclick: () => drop(p) })))),
    ...(m.uploads || []).map((u) => h('div', { className: 'photo busy' }, h('img', { src: u.preview, alt: '' }), h('span', { textContent: 'Качвам…' }))),
    h('button', { type: 'button', className: 'add-photo', textContent: 'Добави снимки', title: 'Може и с влачене или Ctrl+V', onclick: () => $('#file').click() }));
}
function bindPhotos() {
  $('#file').addEventListener('change', (e) => { addPhotos([...e.target.files]); e.target.value = ''; });
  addEventListener('paste', (e) => { if (S.view === 'write' && S.cur && e.clipboardData.files.length && !document.querySelector('dialog[open]')) { e.preventDefault(); addPhotos([...e.clipboardData.files]); } });
  const isFiles = (e) => S.user && [...(e.dataTransfer?.types || [])].includes('Files');
  let depth = 0;
  addEventListener('dragenter', (e) => { if (isFiles(e)) { depth++; $('#drop').hidden = !!document.querySelector('dialog[open]') || S.view !== 'write'; } });
  addEventListener('dragleave', (e) => { if (isFiles(e) && --depth <= 0) { depth = 0; $('#drop').hidden = true; } });
  addEventListener('dragover', (e) => { if (isFiles(e)) e.preventDefault(); });
  addEventListener('drop', (e) => {
    if (!isFiles(e)) return;
    e.preventDefault(); depth = 0; $('#drop').hidden = true;
    const files = [...e.dataTransfer.files], map = files.find((f) => /\.km[lz]$/i.test(f.name));
    if (map) importMap(map); else if (S.view === 'write') addPhotos(files);
  });
}

/* ── Карта ─────────────────────────────────────────────── */
let mini, big, miniMarkers = [], bigMarkers = [], popup;
const near = (a, b) => Math.hypot((a.lat - b.lat) * 111000, (a.lng - b.lng) * 111000 * Math.cos(a.lat * Math.PI / 180)) < 60;
const validPins = (m) => m.pins.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
const memoriesAt = (p) => S.memories.filter((m) => validPins(m).some((q) => near(p, q)));
const untoldPlaces = () => { const all = S.memories.flatMap(validPins); return S.places.filter((p) => !all.some((q) => near(p, q))); };
const placesGeo = () => ({ type: 'FeatureCollection', features: S.places.map((p) => ({ type: 'Feature', properties: { id: p.id }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } })) });

function makeMap(id, onClick) {
  const map = new maplibregl.Map({ container: id, style: MAP_STYLE, center: [25.4, 42.75], zoom: 5.8 });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
  map.on('load', () => {
    map.addSource('places', { type: 'geojson', data: placesGeo() });
    map.addLayer({ id: 'places', type: 'circle', source: 'places', paint: { 'circle-radius': 6.5, 'circle-color': '#C9923E', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.on('mouseenter', 'places', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'places', () => { map.getCanvas().style.cursor = ''; });
    if (map === big) $('#show-places').dispatchEvent(new Event('change'));
  });
  map.on('click', (e) => {
    const hit = map.getLayer('places') && map.getLayoutProperty('places', 'visibility') !== 'none' && map.queryRenderedFeatures(e.point, { layers: ['places'] })[0];
    onClick(e.lngLat, hit ? S.places.find((p) => p.id === hit.properties.id) : null);
  });
  return map;
}
const refreshPlaces = () => [mini, big].forEach((map) => map?.getSource?.('places')?.setData(placesGeo()));

async function geocode(q) {
  try {
    const r = await fetch(`https://api.maptiler.com/geocoding/${encodeURIComponent(q)}.json?key=${MAPTILER_KEY}&language=bg&limit=5`);
    return r.ok ? (await r.json()).features || [] : [];
  } catch { return []; }
}
async function nameAt(lat, lng) {
  const [f] = await geocode(`${lng},${lat}`);
  return f?.text || f?.place_name || 'Място на картата';
}
function setPins(m, pins) {
  m.pins = pins; m.location = uniq(pins.map((p) => p.name)).join(', ');
  touch(m, 'pins'); if (m === S.cur) renderPins();
}
function addPin(pin) {
  const m = S.cur;
  if (m.pins.length >= MAX_PINS) { toast(`Най-много ${MAX_PINS} места към един спомен.`); return; }
  setPins(m, [...m.pins, pin]);
  mini?.easeTo({ center: [pin.lng, pin.lat], zoom: Math.max(mini.getZoom(), 13) });
}
function renderPins(fit = false) {
  const m = S.cur, pins = validPins(m);
  $('#pins').replaceChildren(...m.pins.map((p, i) => h('li', { className: 'chip' }, p.name || 'Място', h('button', { type: 'button', 'aria-label': `Махни ${p.name || 'мястото'}`, textContent: '×', onclick: () => setPins(m, m.pins.filter((_, j) => j !== i)) }))));
  if (!m.pins.length && m.location) $('#pins').append(h('li', { className: 'hint', textContent: m.location }));
  if (!mini) return;
  miniMarkers.forEach((x) => x.remove());
  miniMarkers = pins.map((p) => new maplibregl.Marker({ element: h('div', { className: 'pin', title: p.name }) }).setLngLat([p.lng, p.lat]).addTo(mini));
  if (fit && pins.length) fitTo(mini, pins, 14);
}
function fitTo(map, points, maxZoom) {
  if (!points.length) return;
  const b = new maplibregl.LngLatBounds();
  points.forEach((p) => b.extend([p.lng, p.lat]));
  map.fitBounds(b, { padding: 45, maxZoom, duration: 0 });
}
function bindPlaces() {
  let timer, turn = 0;
  const input = $('#where');
  suggester(input, $('#where-list'), (q, show) => {
    clearTimeout(timer); const mine = ++turn;
    if (!q) { show([]); return; }
    const l = q.toLowerCase();
    const seen = new Set();
    const own = [...S.places.map((p) => ({ lat: p.lat, lng: p.lng, name: p.name, note: 'от Google картата' })),
      ...S.memories.flatMap(validPins).filter((p) => p.name).map((p) => ({ lat: p.lat, lng: p.lng, name: p.name, note: 'от друг спомен' }))]
      .filter((p) => p.name.toLowerCase().includes(l) && !seen.has(p.name.toLowerCase()) && seen.add(p.name.toLowerCase())).slice(0, 6);
    show(own);
    timer = setTimeout(async () => {
      const found = (await geocode(q)).map((f) => ({ lat: f.center[1], lng: f.center[0], name: f.text || f.place_name, note: f.place_name }));
      if (mine === turn && document.activeElement === input) show([...own, ...found]);
    }, 350);
  }, ({ lat, lng, name }) => { input.value = ''; addPin({ lat, lng, name }); });
}
function initMini() {
  try {
    mini = makeMap('minimap', async (ll, place) => {
      if (place) { addPin({ lat: place.lat, lng: place.lng, name: place.name }); return; }
      const m = S.cur, name = await nameAt(ll.lat, ll.lng);
      if (m === S.cur) addPin({ lat: ll.lat, lng: ll.lng, name });
    });
    fitTo(mini, S.memories.flatMap(validPins).concat(S.places), 12);
  } catch (e) { console.error(e); $('#minimap').textContent = 'Картата не се зареди.'; }
}
function memoryLinks(ms) {
  return ms.map((m) => h('button', { type: 'button', textContent: titleOf(m), onclick: () => open(m) }));
}
function showPopup(at, name, note, ms) {
  popup?.remove();
  popup = new maplibregl.Popup({ maxWidth: '300px' }).setLngLat([at.lng, at.lat]).setDOMContent(h('div', { style: 'display:contents' },
    h('b', { textContent: name }), note ? h('p', { textContent: note.slice(0, 400) }) : null, ...memoryLinks(ms),
    h('button', { type: 'button', className: 'primary', textContent: 'Нов спомен оттук', onclick: () => startAt({ lat: at.lat, lng: at.lng, name }) }))).addTo(big);
}
const startAt = (pin) => create({ pins: [pin], location: pin.name });
function renderMapView() {
  let first = false;
  if (!big) {
    first = true;
    try {
      big = makeMap('bigmap', async (ll, place) => {
        if (place) showPopup(place, place.name, place.description, memoriesAt(place));
        else showPopup(ll, await nameAt(ll.lat, ll.lng), '', []);
      });
    } catch (e) { console.error(e); $('#bigmap').textContent = 'Картата не се зареди.'; }
  }
  const pins = S.memories.flatMap((m) => validPins(m).map((p) => ({ ...p, m })));
  const spots = [];
  pins.forEach((p) => { const s = spots.find((x) => near(x, p)); if (s) s.ms.add(p.m); else spots.push({ lat: p.lat, lng: p.lng, name: p.name || 'Място', ms: new Set([p.m]) }); });
  if (big) {
    big.resize(); refreshPlaces(); bigMarkers.forEach((x) => x.remove());
    bigMarkers = $('#show-memories').checked ? spots.map((s) => {
      const ms = [...s.ms], pic = ms.find((m) => m.media[0]);
      const el = h('button', { type: 'button', className: `pin${pic ? ' photo-pin' : ''}`, 'aria-label': `${s.name}, спомени: ${ms.length}`, onclick: (e) => { e.stopPropagation(); showPopup(s, s.name, '', ms); } });
      if (pic) el.style.backgroundImage = `url("${photoUrl(pic.media[0].storage_path)}")`;
      return new maplibregl.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(big);
    }) : [];
    if (first) fitTo(big, [...pins, ...S.places], 13);
  }
  $('#n-pins').textContent = spots.length; $('#n-places').textContent = S.places.length;
  $('#map-empty').hidden = !!S.places.length;
  const untold = untoldPlaces();
  $('#untold-box').hidden = !untold.length;
  $('#untold').replaceChildren(...untold.map((p) => h('li', {}, h('button', { type: 'button', onclick: () => startAt({ lat: p.lat, lng: p.lng, name: p.name }) }, p.name, p.layer ? h('small', { textContent: p.layer }) : null))));
}
async function importMap(file) {
  const out = $('#map-result'), dlg = $('#settings');
  if (!dlg.open) dlg.showModal();
  out.className = ''; out.textContent = 'Чета картата…';
  try {
    const { mapName, places, skipped } = await readMapFile(file);
    const before = S.places.filter((p) => p.map_name === mapName), keys = new Set(places.map((p) => p.external_key));
    for (let i = 0; i < places.length; i += 200) {
      check(await sb.from('places').upsert(places.slice(i, i + 200).map((p) => ({ ...p, map_name: mapName, user_id: S.user.id })), { onConflict: 'user_id,map_name,external_key' }));
    }
    S.places = check(await sb.from('places').select('*').eq('user_id', S.user.id).order('name'));
    refreshPlaces(); if (S.view === 'map') renderMapView();
    const fresh = places.filter((p) => !before.some((b) => b.external_key === p.external_key)).length;
    const gone = before.filter((p) => !keys.has(p.external_key));
    out.replaceChildren(`„${mapName}“. Места: ${places.length}, нови: ${fresh}.${skipped ? ` Прескочени линии и области: ${skipped}.` : ''} `);
    if (gone.length) {
      out.append(h('button', { type: 'button', textContent: `Махни ${gone.length}, които вече не са в Google`, onclick: async (e) => {
        try {
          e.target.disabled = true;
          check(await sb.from('places').delete().in('id', gone.map((p) => p.id)));
          S.places = S.places.filter((p) => !gone.some((g) => g.id === p.id)); refreshPlaces(); if (S.view === 'map') renderMapView();
          e.target.remove();
        } catch (err) { e.target.disabled = false; toast(`Не стана: ${err.message}`); }
      } }));
    }
  } catch (e) { out.className = 'error'; out.textContent = `Картата не се внесе: ${e.message}`; }
}

/* ── Подбор ────────────────────────────────────────────── */
let picking = null, lastPick = null;
const RETRO_AFTER = 10; // години: по-новото се показва само при поискване
function pickQueue() {
  const limit = new Date().getFullYear() - RETRO_AFTER, all = $('#pick-recent').checked;
  return S.memories.filter((m) => !m.retro.status && !isPrivate(m) && (m.text.trim() || m.title.trim()) && (all || !m.date || yearOf(m.date) <= limit))
    .sort((a, b) => (a.retro.later || '').localeCompare(b.retro.later || '') || (a.date || '9999').localeCompare(b.date || '9999') || a.createdAt.localeCompare(b.createdAt));
}
function renderPick() {
  const queue = pickQueue(), m = queue[0], waiting = queue.filter((x) => !x.retro.later).length;
  picking = m || null;
  $('#pick-count').textContent = !m ? '' : waiting ? `Остават ${waiting}` : `Отложени: ${queue.length}`;
  ['#pick-yes', '#pick-private', '#pick-later'].forEach((s) => { $(s).disabled = !m; });
  $('#pick-hook').value = m?.retro.hook || ''; $('#pick-hook').disabled = !m; $('#pick-undo').hidden = !lastPick;
  const card = $('#pick-card');
  if (!m) {
    card.replaceChildren(h('h2', { textContent: 'Прегледа всичко' }), h('p', { className: 'muted', textContent: 'Избраните те чакат в „Ретро“. Нови стари спомени ще се появяват тук сами.' }),
      h('button', { type: 'button', className: 'primary', textContent: 'Към Ретро', onclick: () => setView('retro') }));
    return;
  }
  const same = titleOf(m) === m.text.trim();
  card.replaceChildren(...[h('h2', { textContent: titleOf(m) }),
    h('p', { className: 'muted', textContent: [formatWhen(m.date, m.precision) || 'без дата', m.location, ...m.tags].filter(Boolean).join(', ') }),
    m.persons.length ? h('p', { className: 'names', textContent: `Споменати хора: ${m.persons.join(', ')}. Смени имената, преди да излезе във видео.` }) : null,
    m.text.trim() && !same ? h('p', { className: 'story', textContent: m.text }) : null,
    m.media.length ? h('div', { className: 'thumbs' }, ...m.media.map((p) => h('img', { src: photoUrl(p.storage_path), alt: '', loading: 'lazy' }))) : null,
    m.notes ? h('p', { className: 'hint note', textContent: m.notes }) : null,
    h('button', { type: 'button', textContent: 'Отвори за писане', onclick: () => open(m) })].filter(Boolean));
  card.scrollTop = 0;
}
function pick(choice) {
  const m = picking;
  if (!m) return;
  lastPick = { m, retro: m.retro, tags: m.tags };
  const hook = $('#pick-hook').value.trim();
  if (choice === 'private') { m.tags = [...m.tags, 'само за мен']; touch(m, 'tags'); }
  setRetro(m, choice === 'yes' ? { status: 'idea', hook, later: '' } : choice === 'later' ? { hook, later: new Date().toISOString() } : { later: '' });
  $('#pick-hook').blur();
  renderPick();
}
function bindPick() {
  $('#pick-yes').addEventListener('click', () => pick('yes'));
  $('#pick-private').addEventListener('click', () => pick('private'));
  $('#pick-later').addEventListener('click', () => pick('later'));
  $('#pick-hook').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); pick('yes'); } });
  $('#pick-recent').addEventListener('change', () => renderPick());
  $('#pick-undo').addEventListener('click', () => {
    const { m, retro, tags } = lastPick;
    lastPick = null;
    if (m.tags !== tags) { m.tags = tags; touch(m, 'tags'); }
    m.retro = retro; touch(m, 'retro');
    renderPick();
  });
  addEventListener('keydown', (e) => {
    if (S.view !== 'pick' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target.closest?.('input,textarea,select') && e.target.type !== 'checkbox' || document.querySelector('dialog[open]')) return;
    const c = { 1: 'yes', 2: 'private', 3: 'later' }[e.key];
    if (c) { e.preventDefault(); pick(c); }
  });
}

/* ── Ретро ─────────────────────────────────────────────── */
function findThemes() {
  const groups = new Map();
  const put = (kind, name, m) => { const k = `${kind}|${name.toLowerCase()}`; if (!groups.has(k)) groups.set(k, { kind, name, ms: new Set() }); groups.get(k).ms.add(m); };
  for (const m of S.memories.filter((x) => !isPrivate(x) && x.text.trim())) {
    [...m.tags, ...m.activity].forEach((t) => put('таг', t, m));
    m.persons.forEach((p) => put('човек', p, m)); m.items.forEach((p) => put('предмет', p, m));
    uniq(m.pins.map((p) => p.name)).forEach((p) => put('място', p, m));
  }
  const seen = new Set();
  return [...groups.values()].filter((g) => g.ms.size >= 3).sort((a, b) => b.ms.size - a.ms.size)
    .filter((g) => { const k = [...g.ms].map((m) => m.id).sort().join(); return !seen.has(k) && seen.add(k); }).slice(0, 12);
}
function renderRetro() {
  $('#board').replaceChildren(...RETRO.map(([status, label]) => h('div', {
    className: 'col', ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); }, ondragleave: (e) => e.currentTarget.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); const m = S.memories.find((x) => x.id === e.dataTransfer.getData('text/plain')); if (m) setRetro(m, { status }); renderRetro(); },
  }, h('h2', { textContent: label }), ...S.memories.filter((m) => m.retro.status === status).map((m) => h('div', { className: 'card', draggable: true, ondragstart: (e) => e.dataTransfer.setData('text/plain', m.id) },
    h('b', { textContent: titleOf(m) }), h('p', { textContent: m.retro.hook || formatWhen(m.date, m.precision) }),
    h('select', { 'aria-label': 'Статус', onchange: (e) => { setRetro(m, { status: e.target.value }); renderRetro(); } }, ...RETRO.map(([value, textContent]) => h('option', { value, textContent, selected: value === status }))),
    h('div', { className: 'row' }, h('button', { type: 'button', textContent: 'Отвори', onclick: () => open(m) }), h('button', { type: 'button', textContent: 'За сценарий', onclick: () => copyBrief([m], titleOf(m)) })))))));
  const themes = findThemes();
  $('#themes').replaceChildren(...themes.map((g) => { const ms = [...g.ms]; return h('div', { className: 'card' }, h('b', { textContent: g.name }), h('p', { textContent: `${g.kind}, ${ms.length} спомена` }),
    ...ms.slice(0, 4).map((m) => h('button', { type: 'button', className: 'link', textContent: titleOf(m), onclick: () => open(m) })),
    h('button', { type: 'button', textContent: 'Копирай за сценарий', onclick: () => copyBrief(ms, g.name) })); }));
  if (!themes.length) $('#themes').append(h('p', { className: 'muted', textContent: 'Още няма. Появяват се сами, щом натрупаш спомени с общи тагове, места или хора.' }));
}
function briefText(ms, topic) {
  const one = (m, i) => [`${i + 1}. ${titleOf(m)}`, formatWhen(m.date, m.precision) && `Кога: ${formatWhen(m.date, m.precision)}`, m.location && `Къде: ${m.location}`,
    m.items.length && `Предмети: ${m.items.join(', ')}`, m.text.trim(), ...CONTEXT.filter(([k]) => m.context[k]).map(([k, l]) => `${l}: ${m.context[k]}`),
    m.retro.hook && `Идея за начало: ${m.retro.hook}`, m.media.length && `Имам снимки: ${m.media.length}`].filter(Boolean).join('\n');
  const names = uniq(ms.flatMap((m) => m.persons));
  return `Направи сценарий за кратко вертикално видео (45–60 секунди) за канала „ПАМЕТ · Ретро“.\nТема: ${topic}\n\nПравила: първо лице; свършено време за конкретния ден, несвършено за навиците. Тръгни от личния момент и стигни до общото за времето. Не измисляй факти, цени или имена; ако нещо липсва, попитай ме. ${names.length ? `Не използвай истинските имена (${names.join(', ')}), нито подробности, по които хората да се познаят. ` : ''}Дай глас зад кадър, какво се вижда на екрана и надписи.\n\nСПОМЕНИ\n\n${ms.map(one).join('\n\n')}`;
}
async function copyBrief(ms, topic) {
  try { await navigator.clipboard.writeText(briefText(ms, topic)); toast('Копирано. Постави го в Claude.'); } catch { toast('Копирането не стана. Опитай пак.'); }
}

/* ── Изгледи, настройки, вход ──────────────────────────── */
function setView(v) {
  S.view = v;
  document.querySelectorAll('.view').forEach((el) => { el.hidden = el.id !== v; });
  document.querySelectorAll('#rail [data-view]').forEach((b) => (b.dataset.view === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  if (v === 'map') renderMapView();
  if (v === 'pick') renderPick();
  if (v === 'retro') renderRetro();
  if (v === 'write') { mini?.resize(); }
}
function download(name, type, data) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  h('a', { href: url, download: name }).click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function saveMeta(change) {
  S.meta = { ...S.meta, ...change };
  const { error } = await sb.auth.updateUser({ data: change });
  if (error) toast(`Настройката не се записа: ${error.message}`);
}
function bindSettings() {
  const dlg = $('#settings'), url = $('#map-url'), link = $('#map-download');
  const showLink = () => { const k = kmlDownloadUrl(url.value.trim()); link.hidden = !k; if (k) link.href = k; return k; };
  const openIt = () => { url.value = S.meta.google_map_url || ''; $('#birth').value = S.meta.birth_year || ''; $('#map-result').textContent = ''; showLink(); dlg.showModal(); };
  $('#open-settings').addEventListener('click', openIt); $('#map-import').addEventListener('click', openIt);
  url.addEventListener('input', showLink);
  url.addEventListener('change', () => {
    const v = url.value.trim(), out = $('#map-result');
    if (v && !showLink()) { out.className = 'error'; out.textContent = 'Това не е линк към карта в My Maps. В адреса трябва да има „mid=“.'; return; }
    if (out.className === 'error') { out.className = ''; out.textContent = ''; }
    saveMeta({ google_map_url: v });
  });
  $('#birth').addEventListener('change', (e) => { if (e.target.checkValidity()) { saveMeta({ birth_year: Number(e.target.value) || null }); renderList(); } else e.target.reportValidity(); });
  $('#map-file-btn').addEventListener('click', () => $('#map-file').click());
  $('#map-file').addEventListener('change', (e) => { if (e.target.files[0]) importMap(e.target.files[0]); e.target.value = ''; });
  $('#export-kml').addEventListener('click', () => {
    const pts = S.memories.flatMap((m) => validPins(m).map((p) => ({ ...p, name: titleOf(m), description: [formatWhen(m.date, m.precision), p.name, m.text].filter(Boolean).join('\n') })));
    if (pts.length) download('pamet-spomeni.kml', 'application/vnd.google-earth.kml+xml', buildKml(pts)); else toast('Още няма спомени с място.');
  });
  $('#backup').addEventListener('click', () => download(`pamet-arhiv-${new Date().toISOString().slice(0, 10)}.json`, 'application/json', JSON.stringify({ people: S.people.map((name) => ({ name })), places: S.places,
    memories: S.memories.map((m) => ({ createdAt: m.id, title: titleOf(m), text: m.text, eventDate: m.date, datePrecision: m.precision, location: m.location, persons: m.persons, items: m.items, notes: m.notes, pins: m.pins,
      tags: { general: m.tags, activity: m.activity, emotion: m.emotions }, isMilestone: m.milestone, context: m.context, retro: m.retro, mediaDataUrls: m.media.map((x) => photoUrl(x.storage_path)) })) }, null, 2)));
  $('#logout').addEventListener('click', async () => {
    await Promise.all(S.memories.filter((m) => m.dirty?.size).map(save));
    if (S.memories.some((m) => m.dirty?.size)) { toast('Има незаписани спомени. Провери интернета и опитай пак.'); return; }
    await sb.auth.signOut({ scope: 'local' }); location.reload();
  });
}
function bindShell() {
  document.querySelectorAll('#rail [data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $('#new').addEventListener('click', () => create());
  $('#search').addEventListener('input', renderList);
  $('#group').addEventListener('change', (e) => { if (e.target.value === 'period' && !S.meta.birth_year) { toast('Добави година на раждане в Настройки.'); } renderList(); });
  $('#show-memories').addEventListener('change', renderMapView);
  $('#show-places').addEventListener('change', (e) => big?.getLayer('places') && big.setLayoutProperty('places', 'visibility', e.target.checked ? 'visible' : 'none'));
  addEventListener('keydown', (e) => {
    if (!S.user || document.querySelector('dialog[open]')) return;
    if (e.altKey && e.code === 'KeyN') { e.preventDefault(); create(); }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') { e.preventDefault(); setView('write'); $('#search').focus(); }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); if (S.cur) save(S.cur); }
  });
  addEventListener('resize', () => { grow($('#title')); grow($('#text')); });
  // връщане към прозореца: вземи новото от телефона
  let last = Date.now();
  addEventListener('focus', async () => {
    if (!S.user || Date.now() - last < 30000) return;
    last = Date.now();
    try {
      await load(); renderList(); refreshPlaces();
      const c = S.cur;
      if (S.view !== 'write') setView(S.view);
      else if (c && !S.memories.includes(c)) { const m = S.memories.find((x) => x.id === c.id); if (m && !document.activeElement?.closest('#page,#details')) open(m); else if (m) { S.memories[S.memories.indexOf(m)] = c; } }
    } catch (e) { console.warn('refresh', e); }
  });
}

let started = false;
async function start(user) {
  if (started) return;
  started = true; S.user = user; S.meta = user.user_metadata || {};
  $('#login').hidden = true; $('#boot').hidden = false;
  const slow = setTimeout(() => { $('#boot-msg').textContent = 'Базата се бави. Ако не си влизал скоро, Supabase може да я е спрял. Пуска се от supabase.com.'; }, 8000);
  try {
    await load();
    restoreDrafts();
    $('#boot').hidden = true; $('#app').hidden = false;
    initMini(); create();
  } catch (e) {
    started = false;
    $('#boot-msg').textContent = `Спомените не се заредиха: ${e.message}. Ако базата е спряна, пусни я от supabase.com и опитай пак.`;
    $('#boot').append(h('button', { type: 'button', textContent: 'Опитай пак', onclick: () => location.reload() }));
  } finally { clearTimeout(slow); }
}
bindShell(); bindEditor(); bindPhotos(); bindPlaces(); bindPick(); bindSettings();
$('#login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target), btn = e.target.querySelector('button');
  btn.disabled = true; $('#login-error').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') });
  btn.disabled = false;
  if (error) $('#login-error').textContent = /invalid/i.test(error.message) ? 'Грешен имейл или парола.' : `Няма връзка с базата: ${error.message}`;
});
// Без заявки вътре в callback-а: Supabase държи auth lock (познатият deadlock).
sb.auth.onAuthStateChange((event, session) => {
  if (session && (event === 'INITIAL_SESSION' || event === 'SIGNED_IN')) setTimeout(() => start(session.user), 0);
  else if (event === 'INITIAL_SESSION') { $('#boot').hidden = true; $('#login').hidden = false; }
  else if (event === 'SIGNED_OUT' && started) location.reload();
});
