import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import {
  createRespite,
  listRespites,
  lastSource,
  RESPITE_SERVICE_SETTINGS,
  type RespiteRow,
  type RespiteServiceSetting,
} from '../api/respite';

type SubmitState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; id: string } | { kind: 'err' };

function formatWhen(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/** datetime-local 值（本地無時區）→ ISO8601（含時區）；空值回空字串。 */
function localToIso(local: string): string {
  if (!local) return '';
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

/**
 * 個案喘息服務紀錄頁（住民照顧者支持／長照3.0；服務記錄骨架）。
 * 🔴 不顯示/不計 GA 給付碼、金額、年度額度、部分負擔（紅線）；僅記服務型態＋時段＋戶外延伸旗標。
 */
export default function CaseRespitePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [setting, setSetting] = useState<RespiteServiceSetting>('home');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [outdoor, setOutdoor] = useState(false);
  const [note, setNote] = useState('');
  const [submit, setSubmit] = useState<SubmitState>({ kind: 'idle' });
  const [rows, setRows] = useState<RespiteRow[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [source, setSource] = useState<'live' | 'mock'>('live');
  const [refresh, setRefresh] = useState(0);

  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  useEffect(() => {
    if (!valid) return;
    let live = true;
    setLoadErr(false);
    listRespites(patientId)
      .then((list) => { if (live) { setRows(list); setSource(lastSource); } })
      .catch(() => { if (live) { setRows([]); setLoadErr(true); } });
    return () => { live = false; };
  }, [patientId, valid, refresh]);

  // 戶外延伸旗標僅居家喘息可用；切離 home 自動取消，避免送出被後端擋。
  useEffect(() => { if (setting !== 'home' && outdoor) setOutdoor(false); }, [setting, outdoor]);

  const startIso = useMemo(() => localToIso(start), [start]);
  const endIso = useMemo(() => localToIso(end), [end]);
  const periodValid = !!startIso && !!endIso && Date.parse(endIso) > Date.parse(startIso);

  if (!valid) return <Navigate to="/cases" replace />;

  const settingLabel = (s: RespiteServiceSetting) => t(`respite.settings.${s}`);

  async function onSubmit() {
    if (submit.kind === 'busy' || !periodValid) return;
    setSubmit({ kind: 'busy' });
    try {
      const created = await createRespite({
        patientId, setting, start: startIso, end: endIso,
        outdoorExtension: setting === 'home' && outdoor,
        note: note.trim() || undefined,
      });
      setSubmit({ kind: 'ok', id: created.id });
      setNote('');
      setRefresh((v) => v + 1);
    } catch {
      setSubmit({ kind: 'err' });
    }
  }

  return (
    <div className="intake-page respite-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="list-head">
        <h1>{t('respite.title')}</h1>
        {!loadErr && (
          <span className={`source-pill ${source}`}>
            {source === 'mock' ? t('respite.sourceMock') : t('respite.sourceLive')}
          </span>
        )}
      </header>
      <p className="muted">{t('respite.intro')}</p>

      <section className="card" aria-label={t('respite.add')}>
        <label className="field">
          <span>{t('respite.settingLabel')}</span>
          <select value={setting} onChange={(e) => setSetting(e.target.value as RespiteServiceSetting)}>
            {RESPITE_SERVICE_SETTINGS.map((s) => <option key={s} value={s}>{settingLabel(s)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t('respite.startLabel')}</span>
          <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('respite.endLabel')}</span>
          <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        {!periodValid && (start !== '' || end !== '') && <p className="muted">{t('respite.periodHint')}</p>}
        <label className="field checkbox">
          <input type="checkbox" checked={outdoor} disabled={setting !== 'home'} onChange={(e) => setOutdoor(e.target.checked)} />
          <span>{t('respite.outdoorLabel')}</span>
        </label>
        {setting !== 'home' && <p className="muted">{t('respite.outdoorHint')}</p>}
        <label className="field">
          <span>{t('respite.noteLabel')}</span>
          <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn-primary" disabled={submit.kind === 'busy' || !periodValid} onClick={onSubmit}>
          {submit.kind === 'busy' ? t('respite.adding') : t('respite.add')}
        </button>
        {submit.kind === 'ok' && <p role="status">{t('respite.added', { id: submit.id })}</p>}
        {submit.kind === 'err' && <p className="alert" role="alert">{t('respite.failed')}</p>}
      </section>

      <section className="card" aria-label={t('respite.listTitle')}>
        <h2>{t('respite.listTitle')}</h2>
        {loadErr ? (
          <p className="alert" role="alert">{t('respite.loadErr')}</p>
        ) : rows.length === 0 ? (
          <p className="muted">{t('respite.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('respite.colSetting')}</th>
                <th>{t('respite.colStart')}</th>
                <th>{t('respite.colEnd')}</th>
                <th>{t('respite.colOutdoor')}</th>
                <th>{t('respite.colNote')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.setting ? settingLabel(r.setting) : t('common.dash')}</td>
                  <td>{formatWhen(r.start)}</td>
                  <td>{formatWhen(r.end)}</td>
                  <td>{r.outdoorExtension ? t('respite.outdoorYes') : t('common.dash')}</td>
                  <td>{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
