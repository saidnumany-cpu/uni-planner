import { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import EmptyState from './EmptyState';
import { examKind, byExamDate } from '../utils/exams';
import { courseGrade, courseWeights, parseScore, hasScore, WEIGHT_KINDS, FINAL_MIN } from '../utils/grades';
import { parseLocalDate } from '../utils/helpers';
import { AlertCircleIcon, EditIcon, ExamIcon, PlusIcon } from '../icons/SVGIcons';

const fmt = (n) => (n == null ? '—' : n.toLocaleString('tr-TR', { maximumFractionDigits: 1 }));

/** Sınav notu kutusu: odaktan çıkınca / Enter ile kaydeder */
function ScoreInput({ exam, onSave, label }) {
  const [value, setValue] = useState(hasScore(exam) ? String(exam.score).replace('.', ',') : '');
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setValue(hasScore(exam) ? String(exam.score).replace('.', ',') : '');
    setInvalid(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam.score]);

  const commit = () => {
    const parsed = parseScore(value.trim());
    if (parsed === undefined) { setInvalid(true); return; }
    setInvalid(false);
    const current = hasScore(exam) ? exam.score : null;
    if (parsed !== current) onSave(exam, parsed);
  };

  return (
    <input
      className="input score-input tabular"
      inputMode="decimal"
      enterKeyHint="done"
      value={value}
      placeholder="—"
      aria-label={label}
      aria-invalid={invalid}
      title={invalid ? '0 ile 100 arasında bir not gir' : undefined}
      onChange={e => { setValue(e.target.value); if (invalid) setInvalid(false); }}
      onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    />
  );
}

/** Ders için sınav ağırlıkları */
function WeightsModal({ course, onClose, onSave }) {
  const [form, setForm] = useState({});
  const [error, setError] = useState('');
  useEffect(() => {
    if (!course) return;
    const w = courseWeights(course);
    setForm(Object.fromEntries(WEIGHT_KINDS.map(k => [k, w[k] ? String(w[k]) : ''])));
    setError('');
  }, [course]);

  const sum = WEIGHT_KINDS.reduce((s, k) => s + (Number(form[k]) || 0), 0);

  const submit = (e) => {
    e.preventDefault();
    if (Math.round(sum) !== 100) { setError(`Ağırlıkların toplamı %100 olmalı (şu an %${fmt(sum)}).`); return; }
    const gradeWeights = {};
    WEIGHT_KINDS.forEach(k => { const n = Number(form[k]); if (n > 0) gradeWeights[k] = n; });
    onSave(course, gradeWeights);
  };

  return (
    <Modal
      isOpen={!!course}
      onClose={onClose}
      title="Not ağırlıkları"
      description={course?.name}
      size="sm"
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>İptal</button>
          <button type="submit" form="weights-form" className="btn btn-primary">Kaydet</button>
        </>
      }
    >
      <form id="weights-form" className="form-grid" onSubmit={submit} noValidate>
        <div className="weights-grid">
          {WEIGHT_KINDS.map((k, i) => (
            <label key={k} className="weights-row">
              <span>{examKind(k).label}</span>
              <span className="weights-input">
                <input
                  className="input tabular"
                  inputMode="numeric"
                  value={form[k] ?? ''}
                  placeholder="0"
                  onChange={e => { setForm(f => ({ ...f, [k]: e.target.value.replace(/[^\d.,]/g, '').replace(',', '.') })); setError(''); }}
                  data-autofocus={i === 0 ? true : undefined}
                />
                <span className="subtle">%</span>
              </span>
            </label>
          ))}
        </div>
        <div className={`row-between text-sm${Math.round(sum) === 100 ? '' : ' text-danger'}`} style={{ fontWeight: 600 }}>
          <span>Toplam</span><span className="tabular">%{fmt(sum)}</span>
        </div>
        {error && <span className="field-error"><AlertCircleIcon size={14} />{error}</span>}
        <span className="field-hint">
          Oranlar ders izlencesinde (syllabus) yazar. Bütünleme finalin yerine geçer; aynı türden birden çok sınav
          (ör. 2 quiz) varsa ortalaması alınır.
        </span>
      </form>
    </Modal>
  );
}

/** Tek dersin not kartı */
function CourseGradeCard({ course, exams, onSaveScore, onEditWeights, onAddExam }) {
  const g = useMemo(() => courseGrade(course, exams), [course, exams]);
  const list = exams.filter(e => e.courseId === course.id).sort(byExamDate);
  const weightedKinds = new Set(Object.keys(g.weights));
  const missingKinds = Object.keys(g.weights).filter(k =>
    !list.some(e => e.kind === k || (k === 'final' && e.kind === 'butunleme'))
  );
  const shown = g.letter || null;

  return (
    <section className="card card-tight grade-card" style={{ '--c': course.color || 'var(--primary)' }} aria-label={`${course.name} notları`}>
      <div className="grade-head">
        <span className="color-dot" style={{ background: course.color }} aria-hidden="true" />
        <span className="grow">
          <strong className="grade-name">{course.name}</strong>
          <button type="button" className="link-btn text-xs" onClick={() => onEditWeights(course)}>
            {Object.entries(g.weights).map(([k, w]) => `${examKind(k).label} %${fmt(w)}`).join(' · ')}
            <EditIcon size={12} style={{ marginLeft: 4, verticalAlign: '-1px' }} />
          </button>
        </span>
        <span className="grade-score">
          <strong className="tabular">{g.complete ? fmt(g.average) : g.partial != null ? fmt(g.partial) : '—'}</strong>
          {shown
            ? <span className={`badge badge-${shown.tone}`}>{shown.letter}</span>
            : g.partial != null ? <span className="subtle text-xs">şimdilik</span> : null}
        </span>
      </div>

      {list.length > 0 && (
        <ul className="grade-exams">
          {list.map(e => {
            const kind = examKind(e.kind);
            const counted = weightedKinds.has(e.kind) || (e.kind === 'butunleme' && weightedKinds.has('final'));
            const d = parseLocalDate(e.date);
            return (
              <li key={e.id} className={`grade-exam${counted ? '' : ' is-uncounted'}`}>
                <span className={`badge ${kind.tone ? `badge-${kind.tone}` : ''}`}>{kind.label}</span>
                <span className="grow subtle text-sm truncate">
                  {e.title && e.title !== kind.label ? `${e.title} · ` : ''}
                  {d ? d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }) : 'Tarihsiz'}
                  {!counted && ' · ortalamaya girmiyor'}
                </span>
                <ScoreInput exam={e} onSave={onSaveScore} label={`${course.name} ${kind.label} notu`} />
              </li>
            );
          })}
        </ul>
      )}

      {missingKinds.length > 0 && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {missingKinds.map(k => (
            <button key={k} type="button" className="chip" onClick={() => onAddExam(course.id, k)}>
              <PlusIcon size={14} /> {examKind(k).label} ekle
            </button>
          ))}
        </div>
      )}

      <GradeStatus g={g} />
    </section>
  );
}

/** Kartın altındaki açıklama satırı */
function GradeStatus({ g }) {
  if (g.finalFailed) {
    return (
      <p className="grade-note is-danger">
        Finalden {FINAL_MIN}'nin altında alındığı için ders geçilemiyor (FF). Bütünlemeye girersen notunu
        bütünleme sınavı olarak ekle; finalin yerine geçer.
      </p>
    );
  }
  if (g.complete) {
    const l = g.letter.letter;
    const msg = ['DC', 'DD'].includes(l)
      ? 'Koşullu geçer: genel ortalaman (AGNO) 1,80\'in üstündeyse geçmiş sayılırsın.'
      : l === 'FF' ? 'Bu ortalamayla ders geçilemiyor.' : 'Dersi geçiyorsun.';
    return <p className={`grade-note${l === 'FF' ? ' is-danger' : ['DC', 'DD'].includes(l) ? ' is-warning' : ''}`}>{msg}</p>;
  }
  if (g.needed) {
    const missing = g.slots.filter(s => s.score == null).map(s => examKind(s.kind).label.toLowerCase());
    const from = missing.length === 1 ? `${missing[0]}den` : 'kalan sınavlardan';
    const [cc, dd] = g.needed;
    const part = (x) => (x.score > 100 ? `${x.letter} artık mümkün değil` : `${x.letter} için ${fmt(x.score)}`);
    return (
      <p className="grade-note">
        Notların %{fmt(g.knownWeight)}'lık kısmı belli. Geçmek için {from} en az: <strong>{part(cc)}</strong>
        {' · '}koşullu {part(dd)}.
      </p>
    );
  }
  return null;
}

/** Sınavlar sekmesi → Notlar görünümü */
export default function GradesView({ courses, exams, onSaveScore, onUpdateCourse, onAddExam }) {
  const [weightsFor, setWeightsFor] = useState(null);
  const grades = courses.map(c => courseGrade(c, exams));
  const done = grades.filter(g => g.complete);
  const passing = done.filter(g => g.letter && g.letter.coef >= 2).length;

  if (!courses.length) return null;

  return (
    <div className="stack">
      <div className="grade-summary">
        <span><strong className="tabular">{done.length}</strong>/{courses.length} dersin notu tamam</span>
        {done.length > 0 && <span><strong className="tabular">{passing}</strong> geçiyor</span>}
      </div>

      {exams.length === 0 && (
        <div className="card">
          <EmptyState
            compact
            icon={<ExamIcon size={24} />}
            title="Henüz sınav yok"
            description="Sınavlarını ekle ya da takvimi içe aktar; notlarını buraya yazınca dersin ortalaması ve harf notu hesaplanır."
          />
        </div>
      )}

      <div className="grade-list">
        {courses.map(c => (
          <CourseGradeCard
            key={c.id}
            course={c}
            exams={exams}
            onSaveScore={onSaveScore}
            onEditWeights={setWeightsFor}
            onAddExam={onAddExam}
          />
        ))}
      </div>

      <p className="subtle text-xs" style={{ margin: 0 }}>
        Harf notları İMÜ mutlak değerlendirme tablosuna göredir (AA 90–100 … CC 60–69, DD 50–54, FF 0–49).
        Bağıl değerlendirme yapılan derslerde gerçek harf notun farklı olabilir.
      </p>

      <WeightsModal
        course={weightsFor}
        onClose={() => setWeightsFor(null)}
        onSave={(course, gradeWeights) => { onUpdateCourse(course, { gradeWeights }); setWeightsFor(null); }}
      />
    </div>
  );
}
