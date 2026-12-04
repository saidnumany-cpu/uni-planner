import { useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import { EXAM_KINDS, examKind } from '../utils/exams';
import { extractExams, readScheduleFile, rowsFromText } from '../utils/examImport';
import { periodsOn } from '../utils/academic';
import { parseLocalDate, toDateInputValue } from '../utils/helpers';
import { useSettings } from '../contexts/SettingsContext';
import { AlertCircleIcon, CheckIcon, UploadIcon, SearchIcon } from '../icons/SVGIcons';

/** Akademik takvim dönemi → sınav türü (tür belgede yazmıyorsa) */
const PERIOD_TO_KIND = { midterm: 'vize', final: 'final', makeup: 'butunleme' };

const ACCEPT = '.pdf,.xlsx,.xlsm,.csv,.txt,application/pdf,text/csv,text/plain';

/**
 * Okulun sınav takviminden programdaki derslerin sınavlarını seçip ekler.
 * 1) Dosya (PDF / Excel / CSV) ya da yapıştırılan metin
 * 2) Bulunan sınavları gözden geçir → seçilenleri ekle
 */
export default function ExamImportModal({ isOpen, onClose, courses, exams, onImport, onSaveAlias }) {
  const { periods } = useSettings();
  const fileRef = useRef(null);
  const [step, setStep] = useState('source');
  const [text, setText] = useState('');
  const [source, setSource] = useState(null); // { name, rows }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [kindChoice, setKindChoice] = useState('auto');
  const [aliases, setAliases] = useState({});
  const [aliasDraft, setAliasDraft] = useState({});
  const [selected, setSelected] = useState({});
  const [edits, setEdits] = useState({});

  useEffect(() => {
    if (!isOpen) return;
    setStep('source');
    setText('');
    setSource(null);
    setBusy(false);
    setError('');
    setKindChoice('auto');
    setAliases({});
    setAliasDraft({});
    setSelected({});
    setEdits({});
  }, [isOpen]);

  const today = toDateInputValue(new Date());

  const result = useMemo(
    () => (source ? extractExams(source.rows, courses, { aliases }) : null),
    [source, courses, aliases]
  );

  const courseById = useMemo(() => Object.fromEntries(courses.map(c => [c.id, c])), [courses]);

  const resolveKind = (item) => {
    if (kindChoice !== 'auto') return kindChoice;
    if (item.rowKind) return item.rowKind;
    if (result?.docKind) return result.docKind;
    const d = parseLocalDate(item.date);
    const p = d ? periodsOn(periods, d).find(x => PERIOD_TO_KIND[x.kind]) : null;
    return p ? PERIOD_TO_KIND[p.kind] : 'vize';
  };

  // Bulunan sınavlar: düzenlemeler uygulanmış, tarihe göre sıralı
  const items = useMemo(() => {
    if (!result) return [];
    return result.items
      .map(it => {
        const e = edits[it.key] || {};
        const merged = { ...it, ...e };
        const kind = e.kind || resolveKind(merged);
        const duplicate = exams.some(x => x.courseId === it.courseId && x.date && x.date === merged.date && (x.kind || 'diger') === kind);
        const past = merged.date && merged.date < today;
        return { ...merged, kind, duplicate, past };
      })
      .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.startTime || '').localeCompare(b.startTime || ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, edits, exams, kindChoice, periods, today]);

  const isSelected = (it) => selected[it.key] ?? (!!it.date && !it.duplicate && !it.past);
  const chosen = items.filter(it => isSelected(it) && it.date);

  const foundIds = new Set(items.map(it => it.courseId));
  const missing = courses.filter(c => !foundIds.has(c.id));
  const multi = new Set(
    Object.entries(items.reduce((acc, it) => ({ ...acc, [it.courseId]: (acc[it.courseId] || 0) + 1 }), {}))
      .filter(([, n]) => n > 1).map(([id]) => id)
  );

  const load = async (getRows, name) => {
    setBusy(true);
    setError('');
    try {
      const rows = await getRows();
      if (!rows.length) throw new Error('Bu kaynakta okunabilir metin bulunamadı. Taranmış (görsel) bir PDF olabilir; metni kopyalayıp yapıştırmayı dene.');
      setSource({ name, rows });
      setSelected({});
      setEdits({});
      setStep('review');
    } catch (err) {
      console.error(err);
      setError(err?.message || 'Dosya okunamadı.');
    } finally {
      setBusy(false);
    }
  };

  const onFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) load(() => readScheduleFile(file), file.name);
  };

  const edit = (key, field) => (e) => {
    const value = e?.target ? e.target.value : e;
    setEdits(p => ({ ...p, [key]: { ...p[key], [field]: value } }));
    if (field === 'date' && value) setSelected(p => ({ ...p, [key]: true }));
  };

  const applyAlias = (courseId) => {
    const v = (aliasDraft[courseId] || '').trim();
    if (v) setAliases(p => ({ ...p, [courseId]: v }));
  };

  const submit = () => {
    onImport(chosen.map(it => ({
      courseId: it.courseId,
      kind: it.kind,
      title: '',
      date: it.date,
      startTime: it.startTime || '',
      location: (it.location || '').trim(),
      topics: ''
    })));
    // Takvimde farklı adla geçen dersler bir sonraki içe aktarma için hatırlanır
    Object.entries(aliases).forEach(([id, alias]) => {
      if (items.some(it => it.courseId === id)) onSaveAlias?.(courseById[id], alias);
    });
  };

  /* ---------------- Adım 1: kaynak ---------------- */
  if (step === 'source') {
    return (
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Sınav takvimini içe aktar"
        description="Okulun sınav programını ekle; programındaki derslerin sınavları otomatik seçilir."
        footer={
          <>
            <span className="spacer" />
            <button type="button" className="btn" onClick={onClose}>İptal</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!text.trim() || busy}
              onClick={() => load(async () => rowsFromText(text), 'Yapıştırılan metin')}
            >
              <SearchIcon size={18} /> Derslerimi bul
            </button>
          </>
        }
      >
        <div className="form-grid">
          <input ref={fileRef} type="file" accept={ACCEPT} onChange={onFile} hidden />
          <button type="button" className="import-drop" onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? <span className="spinner spinner-sm" aria-hidden="true" /> : <UploadIcon size={26} />}
            <strong>{busy ? 'Okunuyor…' : 'Dosya seç'}</strong>
            <span className="subtle text-sm">PDF, Excel (.xlsx) ya da CSV</span>
          </button>

          <div className="import-or" aria-hidden="true"><span>ya da</span></div>

          <div className="field">
            <label className="field-label" htmlFor="import-text">Takvim metnini yapıştır</label>
            <textarea
              id="import-text"
              className="textarea"
              rows={6}
              value={text}
              onChange={e => setText(e.target.value)}
              placeholder={'Örn.\n05.01.2027  09:00  GİT301  Tipografi II  B-204\n05.01.2027  13:00  Sanat Tarihi  Amfi 2'}
            />
            <span className="field-hint">
              Takvim fotoğraf ya da ekran görüntüsüyse: iPhone'da görseldeki metne basılı tut → Tümünü Seç → Kopyala, sonra buraya yapıştır.
            </span>
          </div>

          {error && (
            <div className="alert alert-danger" role="alert">
              <AlertCircleIcon size={18} />
              <span>{error}</span>
            </div>
          )}

          <p className="subtle text-sm" style={{ margin: 0 }}>
            Dosya cihazında okunur, hiçbir yere yüklenmez. Ders adları takvimdekinden farklıysa
            ders ayarlarına <strong>ders kodu</strong> ekleyebilirsin (ör. GİT301).
          </p>
        </div>
      </Modal>
    );
  }

  /* ---------------- Adım 2: gözden geçir ---------------- */
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Bulunan sınavlar"
      description={source?.name}
      footer={
        <>
          <button type="button" className="btn" onClick={() => setStep('source')}>Geri</button>
          <span className="spacer" />
          <button type="button" className="btn btn-primary" disabled={!chosen.length} onClick={submit}>
            <CheckIcon size={18} /> {chosen.length ? `${chosen.length} sınavı ekle` : 'Sınav seç'}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className={`alert ${items.length ? 'alert-info' : 'alert-warning'}`} role="status">
          <AlertCircleIcon size={18} />
          <span>
            <strong>
              {items.length
                ? `${courses.length} dersinden ${foundIds.size} tanesi takvimde bulundu`
                : 'Takvimde programındaki derslerden hiçbiri bulunamadı'}
            </strong>
            {items.length
              ? 'Tarih ve saatleri kontrol et; yanlış olanların işaretini kaldır.'
              : 'Aşağıdan derslerin takvimde geçen adını ya da kodunu yazıp tekrar ara.'}
          </span>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="import-kind">Sınav türü</label>
          <select id="import-kind" className="select" value={kindChoice} onChange={e => { setKindChoice(e.target.value); setEdits(p => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, { ...v, kind: undefined }]))); }}>
            <option value="auto">
              Otomatik{result?.docKind ? ` (${examKind(result.docKind).label})` : ' (takvim dönemine göre)'}
            </option>
            {EXAM_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </div>

        {items.length > 0 && (
          <ul className="import-list" aria-label="Bulunan sınavlar">
            {items.map(it => {
              const c = courseById[it.courseId];
              const on = isSelected(it);
              return (
                <li key={it.key} className={`import-item${on ? '' : ' is-off'}`} style={{ '--c': c?.color || 'var(--primary)' }}>
                  <div className="import-item-head">
                    <button
                      type="button"
                      className="check"
                      role="checkbox"
                      aria-checked={on}
                      aria-label={`${c?.name} sınavını ${on ? 'çıkar' : 'ekle'}`}
                      onClick={() => setSelected(p => ({ ...p, [it.key]: !on }))}
                    >
                      <span><CheckIcon size={14} strokeWidth={3} /></span>
                    </button>
                    <span className="grow">
                      <strong className="import-course">{c?.name}</strong>
                      <span className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                        {it.duplicate && <span className="badge badge-success">Zaten ekli</span>}
                        {!it.date && <span className="badge badge-danger">Tarih bulunamadı</span>}
                        {it.past && <span className="badge">Geçmiş tarih</span>}
                        {multi.has(it.courseId) && <span className="badge badge-warning">Birden çok kayıt</span>}
                      </span>
                    </span>
                    <select
                      className="select select-sm"
                      value={it.kind}
                      onChange={edit(it.key, 'kind')}
                      aria-label={`${c?.name} sınav türü`}
                    >
                      {EXAM_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}
                    </select>
                  </div>
                  <div className="import-item-fields">
                    <input type="date" className="input" value={it.date || ''} onChange={edit(it.key, 'date')} aria-label={`${c?.name} sınav tarihi`} />
                    <input type="time" className="input" value={it.startTime || ''} onChange={edit(it.key, 'startTime')} aria-label={`${c?.name} sınav saati`} />
                    <input className="input" value={it.location || ''} onChange={edit(it.key, 'location')} placeholder="Yer" aria-label={`${c?.name} sınav yeri`} />
                  </div>
                  <p className="import-source" title={it.source}>Takvimde: {it.source}</p>
                </li>
              );
            })}
          </ul>
        )}

        {missing.length > 0 && (
          <section className="fieldset" aria-labelledby="import-missing">
            <h3 id="import-missing" className="field-label" style={{ margin: 0 }}>
              Takvimde bulunamayan dersler · {missing.length}
            </h3>
            <span className="field-hint">Takvimde farklı adla ya da kodla geçiyorsa yaz; bir dahaki sefere hatırlanır.</span>
            {missing.map(c => (
              <form
                key={c.id}
                className="import-alias"
                onSubmit={(e) => { e.preventDefault(); applyAlias(c.id); }}
              >
                <span className="color-dot" style={{ background: c.color }} aria-hidden="true" />
                <span className="truncate import-alias-name">{c.name}</span>
                <input
                  className="input"
                  value={aliasDraft[c.id] || ''}
                  onChange={e => setAliasDraft(p => ({ ...p, [c.id]: e.target.value }))}
                  placeholder="Takvimdeki adı / kodu"
                  aria-label={`${c.name} için takvimdeki ad ya da kod`}
                  enterKeyHint="search"
                />
                <button type="submit" className="btn btn-sm" disabled={!(aliasDraft[c.id] || '').trim()}>Ara</button>
              </form>
            ))}
          </section>
        )}
      </div>
    </Modal>
  );
}
