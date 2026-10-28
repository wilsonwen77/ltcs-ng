import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DrugBinding, DrugCandidate } from '../../api/medication';
import { createAndVerifyMedicationRequest, type CareType } from '../../api/medicationRequest';
import QuickSelect from './QuickSelect';

export interface MedicationOrderPanelProps {
  /** 個案 opaque id。 */
  patientId: string;
  /** 常用/在用優先健保碼（傳給快選置頂）。 */
  priorityCodes?: string[];
  /** 開立成功回呼（供上層刷新清單等）。 */
  onOrdered?: (id: string) => void;
}

type Status =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'confirmed'; id: string }
  | { kind: 'error' };

/**
 * Tier 1「開立用藥護理」面板：護理人員／藥師選正式健保藥品後開立用藥護理醫囑（非醫師處方箋）。
 * 選藥沿用 QuickSelect；送出經 createAndVerifyMedicationRequest（後端 Idempotency-Key＋讀回核對）。
 */
export default function MedicationOrderPanel({ patientId, priorityCodes = [], onOrdered }: MedicationOrderPanelProps) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<{ binding: DrugBinding; candidate: DrugCandidate } | null>(null);
  const [careType, setCareType] = useState<CareType>('nursing-care');
  const [dosageText, setDosageText] = useState('');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  async function submit() {
    if (!selected || status.kind === 'busy') return;
    setStatus({ kind: 'busy' });
    try {
      const result = await createAndVerifyMedicationRequest(
        patientId,
        selected.binding,
        { careType, dosageText: dosageText.trim() || undefined },
      );
      setStatus({ kind: 'confirmed', id: result.id });
      setSelected(null);
      setDosageText('');
      onOrdered?.(result.id);
    } catch {
      setStatus({ kind: 'error' });
    }
  }

  return (
    <section className="med-order" aria-label={t('medication.order.title')}>
      <h3 className="med-order-title">{t('medication.order.title')}</h3>
      <p className="muted med-order-intro">{t('medication.order.intro')}</p>

      <QuickSelect
        priorityCodes={priorityCodes}
        onSelect={(binding, candidate) => {
          setSelected({ binding, candidate });
          setStatus({ kind: 'idle' });
        }}
      />

      {selected && (
        <p className="med-order-selected">{t('medication.quickSelect.selected', { name: selected.candidate.nameZh })}</p>
      )}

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
        disabled={!selected || status.kind === 'busy'}
        onClick={submit}
      >
        {status.kind === 'busy' ? t('medication.order.confirming') : t('medication.order.submit')}
      </button>

      {!selected && <p className="muted med-order-hint">{t('medication.order.selectFirst')}</p>}
      {status.kind === 'confirmed' && (
        <p className="med-order-ok" role="status">{t('medication.order.confirmed', { id: status.id })}</p>
      )}
      {status.kind === 'error' && (
        <p className="alert med-order-err" role="alert">{t('medication.order.failed')}</p>
      )}
    </section>
  );
}
