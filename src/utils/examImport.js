/**
 * Sınav takvimi içe aktarma
 *
 * Okulun yayınladığı sınav programı (PDF, Excel, CSV ya da yapıştırılan metin) satır/hücre
 * yapısına çevrilir; kullanıcının programındaki dersler bu hücrelerde aranır ve her eşleşme için
 * tarih, saat ve yer bulunur.
 *
 * Tablo düzeni bilinmediği için arama sırası:
 *   tarih → aynı hücre → aynı satır → aynı sütunun üstü (ızgara düzeni: günler sütun başlığı)
 *           → yukarıdaki son tarihli satır (birleştirilmiş tarih hücreleri / gün başlıkları)
 *   saat  → aynı hücre → aynı satır → aynı sütunun üstü → tarihin geldiği satır
 *
 * Model: rows = [[{ text, x0, x1 }]]  (x: Excel'de sütun no, PDF'te yatay konum)
 */

import { toDateInputValue } from './helpers';

/* ------------------------------------------------------------------ */
/* Metin normalleştirme                                                */
/* ------------------------------------------------------------------ */

const TR_MAP = { ç: 'c', ğ: 'g', ı: 'i', i̇: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
const ROMAN = { 1: 'i', 2: 'ii', 3: 'iii', 4: 'iv', 5: 'v', 6: 'vi', 7: 'vii', 8: 'viii' };

/** Küçük harf, Türkçe karakterler sadeleşir, noktalama boşluk olur, "GİT 301" → "git301" */
export const normalize = (s) =>
  String(s ?? '')
    .toLocaleLowerCase('tr')
    .normalize('NFC')
    .replace(/[çğıöşüâîû]|i̇/g, ch => TR_MAP[ch] || ch)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b([a-z]{2,5}) (\d{3,4})\b/g, '$1$2')
    .trim();

const tokens = (s) => normalize(s).split(' ').filter(Boolean).map(t => ROMAN[t] || t);

/** "tasarim" ~ "tasarimi", "studyo" ~ "studyosu"; kısa kelimeler (I, II) birebir */
const sameWord = (a, b) =>
  a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a)));

/** needle kelimeleri hay içinde art arda geçiyor mu? */
const containsSeq = (hay, needle) => {
  if (!needle.length || needle.length > hay.length) return false;
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (!sameWord(hay[i + j], needle[j])) continue outer;
    }
    return true;
  }
  return false;
};

/* ------------------------------------------------------------------ */
/* Tarih / saat / tür bulma                                            */
/* ------------------------------------------------------------------ */

const MONTHS = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];
const MONTH_RE = '(oca(?:k)?|sub(?:at)?|mar(?:t)?|nis(?:an)?|may(?:is)?|haz(?:iran)?|tem(?:muz)?|agu(?:stos)?|ag(?:u)?s(?:tos)?|eyl(?:ul)?|eki(?:m)?|kas(?:im)?|ara(?:lik)?)';

const monthIndex = (word) => MONTHS.findIndex(m => m.startsWith(word.slice(0, 3)) || (word.startsWith('ag') && m === 'agustos'));

const valid = (y, m, d) => {
  const dt = new Date(y, m, d);
  return dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d ? dt : null;
};

/** Yılsız tarih için bugüne en yakın yıl */
const nearestYear = (m, d, now) => {
  let best = null;
  for (const y of [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1]) {
    const dt = valid(y, m, d);
    if (dt && (!best || Math.abs(dt - now) < Math.abs(best - now))) best = dt;
  }
  return best;
};

/** Metindeki tarihler: [{ date:'YYYY-MM-DD', index, length }] */
export const findDates = (text, now = new Date()) => {
  const out = [];
  const raw = String(text ?? '');
  // Türkçe ay adları için sadeleştirilmiş kopya (uzunluk korunur)
  const plain = raw.toLocaleLowerCase('tr').replace(/[çğıöşüâîû]/g, ch => TR_MAP[ch] || ch);
  const push = (dt, index, length) => {
    if (dt && !out.some(o => index < o.index + o.length && o.index < index + length)) {
      out.push({ date: toDateInputValue(dt), index, length });
    }
  };
  let m;
  const iso = /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g;
  while ((m = iso.exec(plain))) push(valid(+m[1], +m[2] - 1, +m[3]), m.index, m[0].length);
  const dmy = /\b(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b/g;
  while ((m = dmy.exec(plain))) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    push(valid(y, +m[2] - 1, +m[1]), m.index, m[0].length);
  }
  const named = new RegExp(`\\b(\\d{1,2})\\s*\\.?\\s*${MONTH_RE}[a-z]*\\.?(?:\\s*(20\\d{2}))?`, 'g');
  while ((m = named.exec(plain))) {
    const mi = monthIndex(m[2]);
    if (mi < 0) continue;
    const dt = m[3] ? valid(+m[3], mi, +m[1]) : nearestYear(mi, +m[1], now);
    push(dt, m.index, m[0].length);
  }
  return out.sort((a, b) => a.index - b.index);
};

/** Metindeki ilk saat ("09:00", "9.30", "09:00-10:30" → "09:00"); tarihler hariç */
export const findTime = (text, now) => {
  let s = String(text ?? '');
  for (const d of findDates(s, now)) s = s.slice(0, d.index) + ' '.repeat(d.length) + s.slice(d.index + d.length);
  const m = /(?:^|[^\d.:])([01]?\d|2[0-3])[:.]([0-5]\d)(?![\d.:]?\d)/.exec(s);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
};

const KIND_PATTERNS = [
  ['butunleme', /\bbutunleme|\bbut\b|\bmakeup/],
  ['final', /\bfinal|yariyil sonu|yy sonu|donem sonu/],
  ['vize', /\bvize|\bara sinav|\bmidterm/],
  ['quiz', /\bquiz|kisa sinav/],
  ['proje', /\bjuri|\bproje teslim/]
];

/** Metinden sınav türü (yoksa null) */
export const detectKind = (text) => {
  const n = normalize(text);
  return KIND_PATTERNS.find(([, re]) => re.test(n))?.[0] || null;
};

/** Belgenin genelinde en çok geçen tür (başlıktaki "Final Sınav Programı" gibi) */
const documentKind = (rows) => {
  const counts = {};
  rows.forEach((row, i) => {
    const k = detectKind(row.map(c => c.text).join(' '));
    if (k) counts[k] = (counts[k] || 0) + (i < 8 ? 3 : 1);
  });
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
};

/* ------------------------------------------------------------------ */
/* Kaynakları satır/hücre yapısına çevirme                             */
/* ------------------------------------------------------------------ */

const cleanRows = (rows) =>
  rows
    .map(r => r.filter(c => c.text && c.text.trim()).map(c => ({ ...c, text: c.text.replace(/\s+/g, ' ').trim() })))
    .filter(r => r.length);

/** Yapıştırılan metin: her satır bir satır; sekme, "|" ya da 2+ boşluk hücre ayırır */
export const rowsFromText = (text) =>
  cleanRows(
    String(text ?? '').split(/\r?\n/).map(line =>
      line.split(/\t|\s*\|\s*|\s{2,}|;/).map((t, i) => ({ text: t, x0: i, x1: i + 1 }))
    )
  );

/** Excel/CSV hücre değeri → metin (Date hücreleri tarih ya da saat olur) */
const cellText = (v) => {
  if (v == null) return '';
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return '';
    if (v.getUTCFullYear() < 1901) return `${String(v.getUTCHours()).padStart(2, '0')}:${String(v.getUTCMinutes()).padStart(2, '0')}`;
    const date = `${String(v.getUTCDate()).padStart(2, '0')}.${String(v.getUTCMonth() + 1).padStart(2, '0')}.${v.getUTCFullYear()}`;
    const hasTime = v.getUTCHours() || v.getUTCMinutes();
    return hasTime ? `${date} ${String(v.getUTCHours()).padStart(2, '0')}:${String(v.getUTCMinutes()).padStart(2, '0')}` : date;
  }
  return String(v);
};

/** 2B tablo (Excel / CSV) → satırlar */
export const rowsFromTable = (table) =>
  cleanRows(table.map(r => (r || []).map((v, c) => ({ text: cellText(v), x0: c, x1: c + 1 }))));

/** Basit CSV ayrıştırıcı (tırnaklı alanlar dahil; ; ya da , ayırıcı) */
export const parseCsv = (text) => {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += ch;
  }
  row.push(cur); rows.push(row);
  return rows;
};

/**
 * PDF metin parçaları → satırlar. Aynı yükseklikteki parçalar bir satır, aralarındaki
 * boşluk küçükse aynı hücre sayılır. Sayfalar alt alta eklenir.
 * pages: [{ items: [{ str, x, y, w, h }], hlines: [{ y, x0, x1 }] }]  (y: PDF koordinatı, yukarı artar)
 *
 * hlines (tablonun yatay çizgileri) varsa her hücrenin dikey kapsamı (span) hesaplanır:
 * birleştirilmiş, dikeyde ortalanmış "29.12.2026" hücresi hangi satırları kapsıyor, bulunur.
 */
export const rowsFromPdfItems = (pages) => {
  const all = [];
  pages.forEach((page, pageIndex) => {
    const items = Array.isArray(page) ? page : page.items;
    const hlines = Array.isArray(page) ? [] : (page.hlines || []);
    const base = pageIndex * 100000;
    const withSpan = (cell, y) => {
      const cx = (cell.x0 + cell.x1) / 2;
      let top = Infinity, bottom = -Infinity;
      for (const l of hlines) {
        if (l.x0 - 1 > cx || l.x1 + 1 < cx) continue;
        if (l.y > y && l.y < top) top = l.y;
        if (l.y < y && l.y > bottom) bottom = l.y;
      }
      cell.y = base - y;
      if (top < Infinity && bottom > -Infinity) cell.span = [base - top, base - bottom];
      return cell;
    };
    const lines = [];
    items
      .filter(it => it.str && it.str.trim())
      .sort((a, b) => b.y - a.y || a.x - b.x)
      .forEach(it => {
        const tol = Math.max(2, (it.h || 8) * 0.5);
        const line = lines.find(l => Math.abs(l.y - it.y) <= tol);
        if (line) line.items.push(it);
        else lines.push({ y: it.y, items: [it] });
      });
    lines.sort((a, b) => b.y - a.y).forEach(line => {
      const cells = [];
      const mid = line.y + (line.items[0].h || 8) * 0.35;
      line.items.sort((a, b) => a.x - b.x).forEach(it => {
        const last = cells[cells.length - 1];
        const gap = last ? it.x - last.x1 : Infinity;
        if (last && gap < Math.max(4, (it.h || 8) * 0.9)) {
          last.text += (gap > 0.5 ? ' ' : '') + it.str;
          last.x1 = Math.max(last.x1, it.x + (it.w || 0));
        } else {
          cells.push({ text: it.str, x0: it.x, x1: it.x + (it.w || 0) });
        }
      });
      all.push(cells.map(c => withSpan(c, mid)));
    });
  });
  return cleanRows(all);
};

/* ------------------------------------------------------------------ */
/* Eşleştirme                                                          */
/* ------------------------------------------------------------------ */

/** Bir dersin takvimde aranacak adları: ad + kod/takma ad (virgülle birden çok olabilir) */
const courseNeedles = (course, extra) =>
  [course.name, ...String(course.code || '').split(','), ...String(extra || '').split(',')]
    .map(s => tokens(s))
    .filter(t => t.length && t.join('').length >= 3);

/** Hücreyle en iyi eşleşen ders (en uzun eşleşme kazanır: "Tipografi II" > "Tipografi") */
const matchCell = (cellTokens, matchers) => {
  let best = null;
  for (const m of matchers) {
    for (const needle of m.needles) {
      if (containsSeq(cellTokens, needle)) {
        const score = needle.join(' ').length;
        if (!best || score > best.score) best = { course: m.course, score };
      }
    }
  }
  return best;
};

const overlaps = (a, b) => a.x0 < b.x1 - 0.01 && b.x0 < a.x1 - 0.01;
const centerDist = (a, b) => Math.abs((a.x0 + a.x1) / 2 - (b.x0 + b.x1) / 2);

/** "Derslik", "Salon" gibi yer sütunlarının başlık hücreleri */
const LOCATION_HEAD = /^(derslik|derslikler|salon|salonlar|sinif|siniflar|yer|sinav yeri|mekan|amfi|sinav salonu)$/;
const LOCATION_WORD = /\b(amfi|salon|derslik|lab|laboratuvar|atolye|studyo|online|uzaktan)\b/i;
/** Satır içinde yer: "Amfi 3", "Salon B-12", "B204", "A-101" */
const LOCATION_INLINE = /(?:amfi|salon|derslik|lab|atölye|atolye|stüdyo|studyo)\s*[-:]?\s*[A-ZÇĞİÖŞÜ]?-?\d{1,4}[A-Z]?|(?<![\wçğıöşüÇĞİÖŞÜ])[A-ZÇĞİÖŞÜ]-?\d{2,3}[A-Z]?(?![\w])/i;

/**
 * Takvim satırlarında dersleri arar.
 * @param rows  rowsFrom*() çıktısı
 * @param courses kullanıcının dersleri
 * @param opts { aliases: {courseId: 'GİT301'}, now: Date }
 * @returns {{ items: Array, docKind: string|null, rowCount: number }}
 */
export const extractExams = (rows, courses, { aliases = {}, now = new Date() } = {}) => {
  const matchers = courses
    .map(course => ({ course, needles: courseNeedles(course, aliases[course.id]) }))
    .filter(m => m.needles.length);

  // Her hücrenin tarih/saat bilgisi bir kez hesaplanır
  const grid = rows.map(row => row.map(cell => ({
    ...cell,
    tokens: tokens(cell.text),
    dates: findDates(cell.text, now),
    time: findTime(cell.text, now)
  })));

  const locHeads = [];
  grid.forEach((row, r) => row.forEach(c => { if (LOCATION_HEAD.test(c.tokens.join(' '))) locHeads.push({ ...c, r }); }));

  // PDF: birleştirilmiş (çok satırlı) hücre, bu hücrenin hizasını kapsıyor mu?
  const spanning = (cell, pick) => {
    if (cell.y == null) return null;
    let best = null;
    grid.forEach(row => row.forEach(c => {
      if (c === cell || !c.span || !pick(c)) return;
      if (c.span[0] - 0.5 > cell.y || cell.y > c.span[1] + 0.5) return;
      // En dar kapsayan hücre; eşitse yatayda en yakını
      const h = c.span[1] - c.span[0];
      const bh = best ? best.span[1] - best.span[0] : Infinity;
      if (h < bh - 0.5 || (Math.abs(h - bh) <= 0.5 && centerDist(c, cell) < centerDist(best, cell))) best = c;
    }));
    return best;
  };

  const columnAbove = (r, cell, pick) => {
    for (let i = r - 1; i >= 0; i--) {
      const hits = grid[i].filter(c => overlaps(c, cell) && pick(c));
      if (hits.length) return hits.sort((a, b) => centerDist(a, cell) - centerDist(b, cell))[0];
    }
    return null;
  };

  const findDate = (r, cell) => {
    if (cell.dates.length) return { date: cell.dates[0].date, row: r, how: 'cell' };
    const same = grid[r].filter(c => c !== cell && c.dates.length);
    if (same.length) {
      // Önce soldaki en yakın hücre (tarih sütunu genelde solda)
      const left = same.filter(c => c.x1 <= cell.x0 + 0.01).sort((a, b) => b.x1 - a.x1)[0];
      return { date: (left || same[0]).dates[0].date, row: r, how: 'row' };
    }
    const merged = spanning(cell, c => c.dates.length);
    if (merged) return { date: merged.dates[0].date, row: null, how: 'merged' };
    const above = columnAbove(r, cell, c => c.dates.length);
    if (above) return { date: above.dates[0].date, row: null, how: 'column' };
    for (let i = r - 1; i >= 0; i--) {
      const hits = grid[i].filter(c => c.dates.length);
      if (hits.length) {
        const c = hits.sort((a, b) => centerDist(a, cell) - centerDist(b, cell))[0];
        return { date: c.dates[0].date, row: i, how: 'carry' };
      }
    }
    return null;
  };

  const findTimeFor = (r, cell, dateInfo) => {
    if (cell.time) return cell.time;
    const same = grid[r].filter(c => c !== cell && c.time);
    if (same.length) {
      const left = same.filter(c => c.x1 <= cell.x0 + 0.01).sort((a, b) => b.x1 - a.x1)[0];
      return (left || same[0]).time;
    }
    const merged = spanning(cell, c => c.time && !c.tokens.some(t => t.length > 3 && !/\d/.test(t)));
    if (merged) return merged.time;
    const above = columnAbove(r, cell, c => c.time && !c.tokens.some(t => t.length > 3 && !/\d/.test(t)));
    if (above) return above.time;
    if (dateInfo?.how === 'carry' && dateInfo.row != null) {
      const t = grid[dateInfo.row].find(c => c.time);
      if (t) return t.time;
    }
    return '';
  };

  const findLocation = (r, cell) => {
    for (const head of locHeads) {
      if (head.r >= r) continue;
      const hit = grid[r].find(c => c !== cell && overlaps(c, head));
      if (hit && !hit.dates.length && !hit.time) return hit.text;
    }
    const word = grid[r].find(c => c !== cell && LOCATION_WORD.test(c.text) && c.text.length <= 40);
    if (word) return word.text;
    // Tek hücrelik satırlar (yapıştırılan metin): satırın içinden ara
    for (const c of [cell, ...grid[r].filter(c => c !== cell && !matchCell(c.tokens, matchers))]) {
      const m = LOCATION_INLINE.exec(c.text);
      if (m && !findDates(m[0], now).length) return m[0].trim();
    }
    return '';
  };

  const docKind = documentKind(rows);
  const seen = new Set();
  const items = [];

  grid.forEach((row, r) => {
    const rowText = row.map(c => c.text).join(' · ');
    row.forEach(cell => {
      const hit = matchCell(cell.tokens, matchers);
      if (!hit) return;
      const dateInfo = findDate(r, cell);
      const date = dateInfo?.date || '';
      const startTime = findTimeFor(r, cell, dateInfo);
      const key = `${hit.course.id}|${date}|${startTime}`;
      if (seen.has(key)) return;
      seen.add(key);
      items.push({
        key,
        courseId: hit.course.id,
        date,
        startTime,
        location: findLocation(r, cell),
        rowKind: detectKind(rowText),
        source: rowText.length > 160 ? `${rowText.slice(0, 157)}…` : rowText,
        row: r
      });
    });
  });

  return { items, docKind, rowCount: rows.length };
};

/* ------------------------------------------------------------------ */
/* Dosya okuma (tarayıcı)                                              */
/* ------------------------------------------------------------------ */

/**
 * Sayfadaki yatay çizgiler (tablo satır sınırları). Çizgiler, ince dikdörtgenler ve
 * hücre zeminlerinin üst/alt kenarları dahil.
 */
const pdfHorizontalLines = async (page, pdfjs) => {
  const { OPS } = pdfjs;
  // Matris çarpımı (canvas / pdf.js düzeni): önce m2, sonra m1
  const mul = (m1, m2) => [
    m1[0] * m2[0] + m1[2] * m2[1], m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3], m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4], m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
  ];
  const ops = await page.getOperatorList();
  const out = [];
  const stack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const pt = (x, y) => [x * ctm[0] + y * ctm[2] + ctm[4], x * ctm[1] + y * ctm[3] + ctm[5]];
  const addSeg = (a, b) => {
    if (Math.abs(a[1] - b[1]) < 1 && Math.abs(a[0] - b[0]) > 8) {
      out.push({ y: (a[1] + b[1]) / 2, x0: Math.min(a[0], b[0]), x1: Math.max(a[0], b[0]) });
    }
  };
  const addBox = (x0, y0, x1, y1) => {
    const p = [pt(x0, y0), pt(x1, y0), pt(x1, y1), pt(x0, y1)];
    const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    const [ax, bx, ay, by] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    if (bx - ax <= 8) return;
    out.push({ y: ay, x0: ax, x1: bx });
    if (by - ay >= 1) out.push({ y: by, x0: ax, x1: bx });
  };
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = mul(ctm, Array.from(args));
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (Array.isArray(args?.[0]) || ArrayBuffer.isView(args?.[0])) ctm = mul(ctm, Array.from(args[0])); }
    else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.constructPath) {
      const data = args?.[1]?.[0];
      if (data && typeof data.length === 'number' && typeof data[0] === 'number') {
        // Yeni biçim: [kod, koordinatlar…] — 0 moveTo, 1 lineTo, 2 curveTo, 3 quadraticCurveTo, 4 closePath
        let k = 0, cur = null, start = null;
        while (k < data.length) {
          const op = data[k];
          if (op === 0) { cur = start = pt(data[k + 1], data[k + 2]); k += 3; }
          else if (op === 1) { const n = pt(data[k + 1], data[k + 2]); if (cur) addSeg(cur, n); cur = n; k += 3; }
          else if (op === 2) { cur = pt(data[k + 5], data[k + 6]); k += 7; }
          else if (op === 3) { cur = pt(data[k + 3], data[k + 4]); k += 5; }
          else if (op === 4) { if (cur && start) addSeg(cur, start); cur = start; k += 1; }
          else break;
        }
      } else if (args?.[2] && args[2].length === 4) {
        // Eski biçim: yalnızca sınır kutusunu kullan
        const [x0, y0, x1, y1] = args[2];
        addBox(x0, y0, x1, y1);
      }
    }
  }
  // Aynı hizadaki parçaları birleştir
  out.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const merged = [];
  for (const l of out) {
    const m = merged.find(x => Math.abs(x.y - l.y) < 1 && l.x0 <= x.x1 + 2 && l.x1 >= x.x0 - 2);
    if (m) { m.x0 = Math.min(m.x0, l.x0); m.x1 = Math.max(m.x1, l.x1); }
    else merged.push({ ...l });
  }
  return merged;
};

export { pdfHorizontalLines };

const readPdf = async (file) => {
  const pdfjs = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let hlines = [];
    try { hlines = await pdfHorizontalLines(page, pdfjs); } catch (err) { console.warn('PDF çizgileri okunamadı', err); }
    pages.push({ hlines, items: content.items.map(it => ({
      str: it.str,
      x: it.transform[4],
      y: it.transform[5],
      w: it.width,
      h: it.height || Math.abs(it.transform[3]) || 8
    })) });
  }
  return rowsFromPdfItems(pages);
};

const readXlsx = async (file) => {
  const { default: readExcelFile } = await import('read-excel-file/browser');
  const sheets = await readExcelFile(file);
  // Tüm sayfalar alt alta (genelde tek sayfa)
  return sheets.flatMap(s => rowsFromTable(s.data));
};

/** Dosyayı türüne göre satırlara çevirir */
export const readScheduleFile = async (file) => {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return readPdf(file);
  if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) return readXlsx(file);
  if (name.endsWith('.xls')) {
    throw new Error('Eski .xls biçimi okunamıyor. Dosyayı Excel/Numbers\'ta açıp .xlsx ya da PDF olarak kaydet, veya tabloyu kopyalayıp yapıştır.');
  }
  const text = await file.text();
  if (name.endsWith('.csv')) return rowsFromTable(parseCsv(text));
  return rowsFromText(text);
};
