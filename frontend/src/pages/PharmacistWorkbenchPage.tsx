import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { exportPharmacistCsv, parsePharmacistCsv, type PharmacistCsvResult } from '../api/pharmacistCsv';
import { getDrug, toBinding } from '../api/medication';
import { createAndVerifyMedicationStatement } from '../api/medicationStatement';
import { enqueuePharmacistLocalFile } from '../api/pharmacistLocalAgent';

type WorkbenchMode = 'convenience' | 'vpn';

function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('file read failed'));
    reader.readAsText(file);
  });
}

export default function PharmacistWorkbenchPage() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<WorkbenchMode>('convenience');
  const [documentName, setDocumentName] = useState('');
  const [csv, setCsv] = useState<PharmacistCsvResult | null>(null);
  const [csvName, setCsvName] = useState('');
  const [reviewState, setReviewState] = useState<Record<number, 'busy' | 'confirmed' | 'error'>>({});
  const [intakeError, setIntakeError] = useState('');

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.type === 'text/csv' || file.name.toLowerCase().endsWith('.csv')) {
      setCsvName(file.name);
      setCsv(parsePharmacistCsv(await readFileText(file), { deferDrugCodeValidation: true }));
      return;
    }
    setIntakeError('');
    try {
      const documentType = file.name.toLowerCase().includes('處方') ? '處方箋' : file.name.toLowerCase().includes('藥袋') ? '藥袋' : '其他紙本';
      await enqueuePharmacistLocalFile(file, documentType);
      setDocumentName(file.name);
    } catch (error) {
      setDocumentName('');
      setIntakeError(error instanceof Error ? error.message : '本機 OCR agent 上傳失敗');
    }
  }

  function downloadCsv() {
    if (!csv || csv.rows.length === 0) return;
    const blob = new Blob([exportPharmacistCsv(csv.rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'pharmacist-records.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function confirmMedication(index: number) {
    const row = csv?.rows[index];
    if (!row?.patientId || !row.drugCode) return;
    setReviewState((current) => ({ ...current, [index]: 'busy' }));
    try {
      const drug = await getDrug(row.drugCode);
      if (!drug) throw new Error('正式藥品主檔查無此健保碼');
      await createAndVerifyMedicationStatement(row.patientId, toBinding(drug));
      setReviewState((current) => ({ ...current, [index]: 'confirmed' }));
    } catch {
      setReviewState((current) => ({ ...current, [index]: 'error' }));
    }
  }

  return (
    <div className={`intake-page pharmacist-workbench ${mode === 'vpn' ? 'pharmacist-workbench--vpn' : 'pharmacist-workbench--convenience'}`} data-testid="pharmacist-workbench" data-mode={mode}>
      <header className="list-head">
        <div>
          <p className="eyebrow">{t('pharmacistWorkbench.eyebrow')}</p>
          <h1>{t('pharmacistWorkbench.title')}</h1>
          <p className="muted">{t('pharmacistWorkbench.intro')}</p>
        </div>
        <div className="segmented-control" role="group" aria-label={t('pharmacistWorkbench.modeLabel')}>
          <button type="button" className={mode === 'convenience' ? 'active' : ''} aria-pressed={mode === 'convenience'} onClick={() => setMode('convenience')}>
            {t('pharmacistWorkbench.convenienceMode')}
          </button>
          <button type="button" className={mode === 'vpn' ? 'active' : ''} aria-pressed={mode === 'vpn'} onClick={() => setMode('vpn')}>
            {t('pharmacistWorkbench.vpnMode')}
          </button>
        </div>
      </header>

      <section className="card pharmacist-intake" aria-label={t('pharmacistWorkbench.intakeTitle')}>
        <div className="card-heading"><h2>{t('pharmacistWorkbench.intakeTitle')}</h2><span className="status-pill">{t('pharmacistWorkbench.localOnly')}</span></div>
        <p className="muted">{t('pharmacistWorkbench.intakeHint')}</p>
        <div className="pharmacist-actions">
          <label className="btn-primary pharmacist-upload">
            {t('pharmacistWorkbench.capture')}
            <input aria-label={t('pharmacistWorkbench.capture')} type="file" accept="image/*,.csv" capture="environment" onChange={onFile} hidden />
          </label>
          <label className="btn-text pharmacist-upload">
            {t('pharmacistWorkbench.importCsv')}
            <input aria-label={t('pharmacistWorkbench.importCsv')} type="file" accept=".csv,text/csv" onChange={onFile} hidden />
          </label>
          {documentName && <span role="status">{t('pharmacistWorkbench.documentReady', { name: documentName })}</span>}
          {intakeError && <span role="alert" className="alert">{intakeError}</span>}
        </div>
      </section>

      <section className="card pharmacist-queue" aria-label={t('pharmacistWorkbench.queueTitle')}>
        <div className="card-heading"><h2>{t('pharmacistWorkbench.queueTitle')}</h2><span className="status-pill pending">{t('pharmacistWorkbench.pending')}</span></div>
        {mode === 'convenience' ? (
          <div className="pharmacist-quick-grid"><div><strong>0</strong><span>{t('pharmacistWorkbench.awaitingReview')}</span></div><div><strong>0</strong><span>{t('pharmacistWorkbench.todayConfirmed')}</span></div><div><strong>0</strong><span>{t('pharmacistWorkbench.alerts')}</span></div></div>
        ) : (
          <table className="data-table pharmacist-dense-table"><thead><tr><th>{t('pharmacistWorkbench.colDocument')}</th><th>{t('pharmacistWorkbench.colCandidate')}</th><th>{t('pharmacistWorkbench.colStatus')}</th><th>{t('pharmacistWorkbench.colAction')}</th></tr></thead><tbody><tr><td colSpan={4}>{t('pharmacistWorkbench.emptyQueue')}</td></tr></tbody></table>
        )}
      </section>

      {csv && <section className="card pharmacist-csv-preview" aria-label="CSV 預覽">
        <div className="card-heading"><h2>CSV 預覽</h2><span className="muted">{csvName}</span></div>
        {csv.errors.length > 0 ? <div className="alert" role="alert">{csv.errors.join('；')}</div> : <p role="status">{t('pharmacistWorkbench.csvReady', { count: csv.rows.length })}</p>}
        {csv.errors.length === 0 && csv.rows.length > 0 && <div className="pharmacist-review-list">
          {csv.rows.map((row, index) => {
            const state = reviewState[index];
            return <div className="pharmacist-review-row" key={`${row.patientId}-${row.drugCode}-${index}`}>
              <span>{row.patientId} · {row.drugCode || '未填藥碼'}</span>
              {state === 'confirmed' ? <span role="status">已確認並完成 readback</span> : <button type="button" className="btn-primary" disabled={!row.drugCode || state === 'busy'} onClick={() => void confirmMedication(index)}>{state === 'busy' ? '確認中…' : state === 'error' ? '重試確認' : '人工確認並寫入'}</button>}
            </div>;
          })}
        </div>}
        <button type="button" className="btn-text" disabled={csv.rows.length === 0 || csv.errors.length > 0} onClick={downloadCsv}>{t('pharmacistWorkbench.exportCsv')}</button>
      </section>}
    </div>
  );
}
