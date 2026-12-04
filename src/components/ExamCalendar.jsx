import { useMemo, useState } from 'react';
import { byExamDate } from '../utils/exams';
import { periodsOn, periodKind, periodLabel } from '../utils/academic';
import { parseLocalDate, toDateInputValue } from '../utils/helpers';
import { ChevronLeftIcon, ChevronRightIcon } from '../icons/SVGIcons';

const WEEKDAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

const monthStart = (d) => new Date(d.getFullYear(), d.getMonth(), 1);

/** Ayın görünen günleri (Pazartesi'den başlayan tam haftalar) */
const monthGrid = (month) => {
  const first = monthStart(month);
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7));
  const days = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    if (i >= 35 && d.getMonth() !== first.getMonth()) break;
    days.push(d);
  }
  return days;
};

/**
 * Sınav takvimi: aylık ızgara + seçilen günün sınavları.
 * Vize / final / bütünleme haftaları renkli zeminle işaretlenir.
 */
export default function ExamCalendar({ exams, courseById, periods, now, renderExam, focusDate }) {
  const todayKey = toDateInputValue(now);

  const byDay = useMemo(() => {
    const map = {};
    exams.filter(e => e.date).sort(byExamDate).forEach(e => { (map[e.date] ||= []).push(e); });
    return map;
  }, [exams]);

  // Açılışta: bugünden sonraki ilk sınavın ayı (yoksa bu ay)
  const firstUpcoming = Object.keys(byDay).sort().find(k => k >= todayKey);
  const initial = focusDate || firstUpcoming;
  const [month, setMonth] = useState(() => monthStart(parseLocalDate(initial) || now));
  const [selected, setSelected] = useState(() => initial || todayKey);

  const days = useMemo(() => monthGrid(month), [month]);
  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
  const monthCount = Object.entries(byDay).filter(([k]) => k.startsWith(monthKey)).reduce((n, [, l]) => n + l.length, 0);

  const go = (delta) => {
    const next = new Date(month.getFullYear(), month.getMonth() + delta, 1);
    setMonth(next);
    const key = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    setSelected(Object.keys(byDay).sort().find(k => k.startsWith(key)) || toDateInputValue(next));
  };
  const goToday = () => { setMonth(monthStart(now)); setSelected(todayKey); };

  const selectedDate = parseLocalDate(selected);
  const selectedExams = byDay[selected] || [];
  const selectedPeriods = selectedDate ? periodsOn(periods, selectedDate).filter(p => periodKind(p).noClasses) : [];

  return (
    <div className="stack">
      <section className="card exam-cal" aria-label="Sınav takvimi">
        <div className="exam-cal-head">
          <button type="button" className="icon-btn" onClick={() => go(-1)} aria-label="Önceki ay"><ChevronLeftIcon size={20} /></button>
          <h2 className="exam-cal-title">
            <span className="exam-cal-month">{month.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })}</span>
            <span className="subtle text-sm" style={{ fontWeight: 500 }}>{monthCount ? ` · ${monthCount} sınav` : ''}</span>
          </h2>
          <button type="button" className="btn btn-sm btn-ghost" onClick={goToday}>Bugün</button>
          <button type="button" className="icon-btn" onClick={() => go(1)} aria-label="Sonraki ay"><ChevronRightIcon size={20} /></button>
        </div>

        <div className="exam-cal-grid" role="grid" aria-label={month.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' })}>
          {WEEKDAYS.map(w => <span key={w} className="exam-cal-wd" aria-hidden="true">{w}</span>)}
          {days.map(d => {
            const key = toDateInputValue(d);
            const list = byDay[key] || [];
            const period = periodsOn(periods, d).find(p => periodKind(p).noClasses);
            const tone = period ? periodKind(period).tone : '';
            const outside = d.getMonth() !== month.getMonth();
            return (
              <button
                key={key}
                type="button"
                role="gridcell"
                className={`exam-cal-day${outside ? ' is-outside' : ''}${key === todayKey ? ' is-today' : ''}${key === selected ? ' is-selected' : ''}`}
                data-tone={tone || undefined}
                aria-selected={key === selected}
                aria-label={`${d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' })}${list.length ? `, ${list.length} sınav` : ''}${period ? `, ${periodLabel(period)}` : ''}`}
                onClick={() => { setSelected(key); if (outside) setMonth(monthStart(d)); }}
              >
                <span className="exam-cal-num">{d.getDate()}</span>
                {list.length > 0 && (
                  <span className="exam-cal-pills">
                    {list.slice(0, 3).map(e => {
                      const c = courseById[e.courseId];
                      return (
                        <span key={e.id} className="exam-cal-pill" style={{ '--c': c?.color || 'var(--primary)' }}>
                          <span className="exam-cal-pill-text">{c?.name}</span>
                        </span>
                      );
                    })}
                    {list.length > 3 && <span className="exam-cal-more">+{list.length - 3}</span>}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {periods.some(p => periodKind(p).noClasses) && (
          <div className="exam-cal-legend" aria-hidden="true">
            {['midterm', 'final', 'makeup'].filter(k => periods.some(p => p.kind === k)).map(k => {
              const pk = periodKind({ kind: k });
              return <span key={k} className="row" style={{ gap: 6 }}><span className="exam-cal-swatch" data-tone={pk.tone} />{pk.short}</span>;
            })}
          </div>
        )}
      </section>

      <section aria-live="polite" aria-label="Seçilen gün">
        <h2 className="section-title">
          {selectedDate?.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' })}
          {selectedPeriods.length ? ` · ${periodLabel(selectedPeriods[0])}` : ''}
        </h2>
        {selectedExams.length ? (
          <div className="hw-list">{selectedExams.map(renderExam)}</div>
        ) : (
          <p className="subtle text-sm" style={{ margin: 0 }}>
            Bu gün sınav yok.
            {Object.keys(byDay).length === 0 ? ' Takvimi içe aktar ya da sınav ekle.' : ''}
          </p>
        )}
      </section>
    </div>
  );
}

