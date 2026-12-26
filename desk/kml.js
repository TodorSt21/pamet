import { unzipSync, strFromU8 } from './vendor/fflate.js';

const text = (el, tag) => {
  const n = [...el.children].find((c) => c.localName === tag);
  return n ? n.textContent.trim() : '';
};
const plain = (html) => {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, '\n'), 'text/html');
  return doc.body.textContent.replace(/\n{3,}/g, '\n\n').trim();
};

export function parseKml(source) {
  const xml = new DOMParser().parseFromString(source, 'text/xml');
  if (xml.getElementsByTagName('parsererror').length) throw new Error('Файлът не е валиден KML.');
  const docEl = xml.getElementsByTagNameNS('*', 'Document')[0];
  const mapName = (docEl && text(docEl, 'name')) || 'Моята карта';
  const places = new Map();
  let skipped = 0;
  for (const pm of xml.getElementsByTagNameNS('*', 'Placemark')) {
    const point = pm.getElementsByTagNameNS('*', 'Point')[0];
    const coords = point && point.getElementsByTagNameNS('*', 'coordinates')[0];
    const [lng, lat] = coords ? coords.textContent.trim().split(',').map(Number) : [];
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) { skipped++; continue; }
    let folder = pm.parentElement;
    while (folder && folder.localName !== 'Folder') folder = folder.parentElement;
    const layer = folder ? text(folder, 'name') : '';
    const name = text(pm, 'name') || 'Без име';
    const key = [layer, name, lat.toFixed(5), lng.toFixed(5)].join('|');
    places.set(key, { external_key: key, name, layer, lat, lng, description: plain(text(pm, 'description')) });
  }
  if (!places.size && xml.getElementsByTagNameNS('*', 'NetworkLink').length) {
    throw new Error('Този файл съдържа само връзка към картата, не самите места. При експорт махни отметката за автоматично обновяване (network link).');
  }
  return { mapName, places: [...places.values()], skipped };
}

export async function readMapFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const files = unzipSync(bytes, { filter: (f) => /\.kml$/i.test(f.name) });
    const name = Object.keys(files).find((n) => /doc\.kml$/i.test(n)) || Object.keys(files)[0];
    if (!name) throw new Error('В този KMZ няма карта.');
    return parseKml(strFromU8(files[name]));
  }
  return parseKml(strFromU8(bytes));
}

// Линк към картата в My Maps → директно сваляне на KML със собствения вход в Google.
export function kmlDownloadUrl(mapUrl) {
  try {
    const u = new URL(mapUrl);
    if (!/(^|\.)google\.[a-z.]+$/.test(u.hostname)) return null;
    const mid = u.searchParams.get('mid');
    if (!mid) return null;
    const account = (u.pathname.match(/\/u\/(\d+)\//) || [])[1];
    return `https://www.google.com/maps/d/${account ? `u/${account}/` : ''}kml?mid=${encodeURIComponent(mid)}&forcekml=1`;
  } catch { return null; }
}

const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
export function buildKml(points) {
  const marks = points.map((p) => `<Placemark><name>${esc(p.name)}</name><description>${esc(p.description)}</description><Point><coordinates>${p.lng},${p.lat},0</coordinates></Point></Placemark>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Спомени от ПАМЕТ</name>\n${marks}\n</Document></kml>`;
}
