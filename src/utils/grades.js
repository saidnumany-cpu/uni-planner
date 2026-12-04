/**
 * Ders başarı notu hesabı (İMÜ Lisans Eğitim-Öğretim ve Sınav Yönetmeliği, 2025 — mutlak sistem)
 *
 * - Her sınav türünün (vize, final, quiz…) dersin notundaki ağırlığı ders bazında girilir.
 *   Aynı türden birden çok sınav varsa (ör. 2 quiz) o türün ortalaması alınır.
 * - Bütünleme, finalin yerine geçer.
 * - Finalden (ya da bütünlemeden) 50'nin altında alan dersten geçemez.
 * - Bağıl değerlendirme yapılan derslerde gerçek harf notu farklı olabilir.
 */

export const DEFAULT_WEIGHTS = { vize: 40, final: 60 };

/** Ağırlık girilebilen türler; bütünleme ayrı ağırlık almaz (finalin yerine geçer) */
export const WEIGHT_KINDS = ['vize', 'final', 'quiz', 'proje', 'diger'];

export const FINAL_MIN = 50;

export const LETTERS = [
  { letter: 'AA', min: 90, coef: 4.0, tone: 'success' },
  { letter: 'BA', min: 85, coef: 3.5, tone: 'success' },
  { letter: 'BB', min: 80, coef: 3.0, tone: 'success' },
  { letter: 'CB', min: 70, coef: 2.5, tone: 'success' },
  { letter: 'CC', min: 60, coef: 2.0, tone: 'success' },
  { letter: 'DC', min: 55, coef: 1.5, tone: 'warning' },
  { letter: 'DD', min: 50, coef: 1.0, tone: 'warning' },
  { letter: 'FF', min: 0, coef: 0, tone: 'danger' }
];

/** 100'lük puan → harf (yuvarlanmış puana göre) */
export const letterFor = (score) => {
  if (score == null || Number.isNaN(score)) return null;
  const s = Math.round(score);
  return LETTERS.find(l => s >= l.min) || LETTERS[LETTERS.length - 1];
};

/** Geçerli not: 0–100 arası sayı ya da null */
export const parseScore = (value) => {
  if (value === '' || value == null) return null;
  const n = Number(String(value).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) / 100 : undefined;
};

export const hasScore = (exam) => typeof exam?.score === 'number' && Number.isFinite(exam.score);

/** Dersin ağırlıkları (kayıtlı değilse varsayılan vize %40 / final %60) */
export const courseWeights = (course) => {
  const w = course?.gradeWeights;
  if (!w || typeof w !== 'object') return { ...DEFAULT_WEIGHTS };
  const out = {};
  WEIGHT_KINDS.forEach(k => {
    const n = Number(w[k]);
    if (Number.isFinite(n) && n > 0) out[k] = n;
  });
  return Object.keys(out).length ? out : { ...DEFAULT_WEIGHTS };
};

const avg = (list) => list.reduce((s, x) => s + x, 0) / list.length;
const round1 = (n) => Math.round(n * 10) / 10;

/**
 * Bir dersin not durumu.
 * @returns {{
 *   weights, slots: Array<{kind, weight, score|null, count, makeup:boolean}>,
 *   complete:boolean, average:number|null, letter, finalFailed:boolean,
 *   partial:number|null, knownWeight:number, totalWeight:number,
 *   needed: Array<{letter, score}>|null
 * }}
 */
export const courseGrade = (course, exams) => {
  const weights = courseWeights(course);
  const mine = exams.filter(e => e.courseId === course.id);
  const scored = (kind) => mine.filter(e => e.kind === kind && hasScore(e)).map(e => e.score);

  const slots = Object.entries(weights).map(([kind, weight]) => {
    if (kind === 'final') {
      const but = scored('butunleme');
      if (but.length) return { kind, weight, score: Math.max(...but), count: but.length, makeup: true };
    }
    const list = scored(kind);
    return { kind, weight, score: list.length ? avg(list) : null, count: list.length, makeup: false };
  });

  const totalWeight = slots.reduce((s, x) => s + x.weight, 0);
  const known = slots.filter(s => s.score != null);
  const knownWeight = known.reduce((s, x) => s + x.weight, 0);
  const knownSum = known.reduce((s, x) => s + x.weight * x.score, 0);
  const complete = known.length === slots.length && totalWeight > 0;

  const finalSlot = slots.find(s => s.kind === 'final');
  const finalFailed = !!finalSlot && finalSlot.score != null && finalSlot.score < FINAL_MIN;

  const average = complete ? round1(knownSum / totalWeight) : null;
  let letter = complete ? letterFor(average) : null;
  if (letter && finalFailed) letter = LETTERS[LETTERS.length - 1];

  // Eksik sınavlardan (eşit) en az kaç alınmalı: CC (geçme) ve DD (koşullu geçme) için
  let needed = null;
  const missingWeight = totalWeight - knownWeight;
  if (!complete && known.length > 0 && missingWeight > 0) {
    const finalMissing = finalSlot && finalSlot.score == null;
    needed = ['CC', 'DD'].map(l => {
      const target = LETTERS.find(x => x.letter === l).min - 0.5; // yuvarlama: 59,5 → 60
      let req = (target * totalWeight - knownSum) / missingWeight;
      if (finalMissing) req = Math.max(req, FINAL_MIN);
      return { letter: l, score: Math.max(0, Math.ceil(req - 1e-9)) };
    });
  }

  return {
    weights,
    slots,
    complete,
    average,
    letter,
    finalFailed,
    partial: knownWeight > 0 ? round1(knownSum / knownWeight) : null,
    knownWeight,
    totalWeight,
    needed
  };
};
