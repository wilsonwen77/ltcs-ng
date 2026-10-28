import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { DrugBinding, DrugCandidate } from '../api/medication';
import { isOpaquePatientId } from '../api/fhir';
import { createAndVerifyMedicationStatement, listActiveMedicationNhiCodes } from '../api/medicationStatement';
import QuickSelect from '../components/medication/QuickSelect';
import MedicationOrderPanel from '../components/medication/MedicationOrderPanel';

export default function CaseMedicationPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [selected, setSelected] = useState<{
    patientId: string;
    binding: DrugBinding;
    candidate: DrugCandidate;
  } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const pendingKeys = useRef(new Set<string>());
  const attemptedKeys = useRef(new Set<string>());
  const [, setAttemptedVersion] = useState(0);
  const [confirmed, setConfirmed] = useState<{ key: string; id: string } | null>(null);
  const [errorState, setErrorState] = useState<{ key: string; uncertain: boolean } | null>(null);
  // 個案現有 active 用藥健保碼→快選「在用優先」；activeRefresh 於確認寫入後 +1 以納入剛加的藥。
  const [priorityCodes, setPriorityCodes] = useState<string[]>([]);
  const [activeRefresh, setActiveRefresh] = useState(0);
  const operation = useRef(0);
  const lastRouteId = useRef(id);
  if (lastRouteId.current !== id) {
    lastRouteId.current = id;
    operation.current += 1; // 讓前一個案仍在飛行中的 Promise 失效。
  }

  useEffect(() => {
    if (!isOpaquePatientId(id)) { setPriorityCodes([]); return; }
    let alive = true;
    listActiveMedicationNhiCodes(id)
      .then((codes) => { if (alive) setPriorityCodes(codes); })
      .catch(() => { if (alive) setPriorityCodes([]); }); // 在用清單取用失敗→降級空優先，不阻斷快選
    return () => { alive = false; };
  }, [id, activeRefresh]);

  if (!isOpaquePatientId(id)) return <Navigate to="/cases" replace />;

  const current = selected?.patientId === id ? selected : null;
  const currentKey = current ? `${id}\u0000${current.candidate.nhiCode}` : null;
  const confirmedId = confirmed?.key === currentKey ? confirmed.id : null;
  const error = errorState?.key === currentKey ? errorState : null;

  async function submit() {
    if (!current || !currentKey || pendingKeys.current.has(currentKey) || attemptedKeys.current.has(currentKey)) return;
    const patientId = id!;
    const op = ++operation.current;
    pendingKeys.current.add(currentKey); // 同步擋快速雙擊；若 Patient 預讀失敗，finally 會釋放。
    setBusyKey(currentKey);
    setConfirmed(null);
    setErrorState(null);
    try {
      const result = await createAndVerifyMedicationStatement(patientId, current.binding, () => {
        // 只有 Patient 預讀通過、即將 POST 時才進入不確定寫入鎖；Set 保留 A→B→A 全部嘗試。
        attemptedKeys.current.add(currentKey);
        setAttemptedVersion((version) => version + 1);
      });
      if (operation.current === op && lastRouteId.current === patientId) {
        setConfirmed({ key: currentKey, id: result.id });
        setActiveRefresh((version) => version + 1); // 剛加的藥納入「在用優先」
      }
    } catch (e) {
      console.warn('[caseMedication]', (e as Error).message);
      if (operation.current === op && lastRouteId.current === patientId) {
        setErrorState({ key: currentKey, uncertain: attemptedKeys.current.has(currentKey) });
      }
    } finally {
      pendingKeys.current.delete(currentKey);
      if (operation.current === op && lastRouteId.current === patientId) setBusyKey(null);
    }
  }

  return (
    <div className="intake-page medication-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(id)}`)}>
          {t('common.back')}
        </button>
      </div>
      <header className="list-head"><h1>{t('medication.casePage.title')}</h1></header>
      <p className="muted">{t('medication.casePage.intro')}</p>
      <section className="card" aria-label={t('medication.quickSelect.label')}>
        <QuickSelect
          priorityCodes={priorityCodes}
          onSelect={(binding, candidate) => {
            const nextKey = `${id}\u0000${candidate.nhiCode}`;
            operation.current += 1; // 切換候選時，讓先前候選的晚回結果失效。
            setSelected({ patientId: id, binding, candidate });
            setBusyKey(null);
            setConfirmed((previous) => previous?.key === nextKey ? previous : null);
            setErrorState((previous) => previous?.key === nextKey ? previous : null);
          }}
        />
      </section>
      {current && (
        <section className="card" aria-live="polite">
          <h2>{t('medication.quickSelect.selected', { name: current.candidate.nameZh })}</h2>
          <p className="muted">{current.binding.coding[0].system} · {current.binding.coding[0].code}</p>
          <button
            type="button"
            className="btn-primary"
            disabled={pendingKeys.current.has(currentKey!) || attemptedKeys.current.has(currentKey!)}
            onClick={submit}
          >
            {busyKey === currentKey ? t('medication.casePage.confirming') : t('medication.casePage.add')}
          </button>
          {/* 同一選藥的第二個動作：Tier1 開立用藥護理（護理/藥師，非醫師處方箋）。共用上方單一搜尋框。 */}
          <MedicationOrderPanel
            patientId={id}
            binding={current.binding}
            onOrdered={() => setActiveRefresh((version) => version + 1)}
          />
        </section>
      )}
      {confirmedId && <p role="status">{t('medication.casePage.confirmed', { id: confirmedId })}</p>}
      {error && (
        <p className="alert" role="alert">
          {t(error.uncertain ? 'medication.casePage.unconfirmed' : 'medication.casePage.preflightFailed')}
        </p>
      )}
    </div>
  );
}
