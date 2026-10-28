import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DrugBinding } from '../../api/medication';
import { createAndVerifyMedicationRequest, type CareType } from '../../api/medicationRequest';

export interface MedicationOrderPanelProps {
  /** 個案 opaque id。 */
  patientId: string;
  /** 已由上層單一快選選定的藥品綁定（本面板不自帶搜尋框）。 */
  binding: DrugBinding;
  /** 開立成功回呼（供上層刷新在用清單等）。 */
  onOrdered?: (id: string) => void;
}

type Status =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'confirmed'; id: string }
  | { kind: 'error' };

/**
 * Tier 1「開立用藥護理」動作（護理人員／藥師，非醫師處方箋）。
 * 不自帶藥品搜尋框——藥品由上層單一 QuickSelect 選定後以 binding 傳入，同頁可與「記成在用藥」並列兩個動作。
 */
export default function MedicationOrderPanel({ patientId, binding, onOrdered }: MedicationOrderPanelProps) {
  const { t } = useTranslation();
  const [careType, setCareType] = useState<CareType>('nursing-care');
  const [dosageText, setDosageText] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  async function submit() {
    if (status.kind === 'busy') return;
    setStatus({ kind: 'busy' });
    try {
      const result = await createAndVerifyMedicationRequest(
        patientId,
        binding,
        { careType, dosageText: dosageText.trim() || undefined },
      );
      setStatus({ kind: 'confirmed', id: result.id });
      setDosageText('');
      onOrdered?.(result.id);
    } catch {
      setStatus({ kind: 'error' });
    }
  }

  return (
    <div className="med-order" aria-label={t('medication.order.title')}>
      <h3 className="med-order-title">{t('medication.order.title')}</h3>
      <p className="muted med-order-intro">{t('medication.order.intro')}</p>

      <fieldset className="med-order-caretype">
        <legend>{t('medication.order.careTypeLabel')}</legend>
        <label>
          <input
            type="radio"
            name="med-order-caretype"
            checked={careType === 'nursing-care'}
            onChange={() => setCareType('nursing-care')}
          />
          {t('medication.order.nursingCare')}
        </label>
        <label>
          <input
            type="radio"
            name="med-order-caretype"
            checked={careType === 'pharmacist-care'}
            onChange={() => setCareType('pharmacist-care')}
          />
          {t('medication.order.pharmacistCare')}
        </label>
      </fieldset>

      <label className="med-order-dosage">
        <span>{t('medication.order.dosageLabel')}</span>
        <textarea
          value={dosageText}
          maxLength={1000}
          placeholder={t('medication.order.dosagePlaceholder')}
          onChange={(event) => setDosageText(event.target.value)}
        />
      </label>

      <button
        type="button"
        className="btn-primary med-order-submit"
        disabled={status.kind === 'busy'}
        onClick={submit}
      >
        {status.kind === 'busy' ? t('medication.order.confirming') : t('medication.order.submit')}
      </button>

      {status.kind === 'confirmed' && (
        <p className="med-order-ok" role="status">{t('medication.order.confirmed', { id: status.id })}</p>
      )}
      {status.kind === 'error' && (
        <p className="alert med-order-err" role="alert">{t('medication.order.failed')}</p>
      )}
    </div>
  );
}
