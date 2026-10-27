import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { searchDrugs, toBinding, type DrugBinding, type DrugCandidate } from '../../api/medication';

export interface QuickSelectProps {
  onSelect: (binding: DrugBinding, candidate: DrugCandidate) => void;
  limit?: number;
  debounceMs?: number;
  /** 常用度/在用清單健保碼：命中者在候選中優先置頂（SPEC §五 排序：常用>相關度）。 */
  priorityCodes?: string[];
}

/** 穩定重排：priorityCodes 命中者置前（維持後端相關度次序），其餘其後。純函式、可單測。 */
export function reorderByPriority<T extends { nhiCode: string }>(rows: T[], priorityCodes: string[]): T[] {
  if (priorityCodes.length === 0 || rows.length === 0) return rows;
  const pri = new Set(priorityCodes);
  const first = rows.filter((r) => pri.has(r.nhiCode));
  if (first.length === 0) return rows;
  const rest = rows.filter((r) => !pri.has(r.nhiCode));
  return [...first, ...rest];
}

export default function QuickSelect({ onSelect, limit = 10, debounceMs = 200, priorityCodes = [] }: QuickSelectProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [results, setResults] = useState<DrugCandidate[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const listId = useId();
  const requestSeq = useRef(0);
  const prioritySet = useMemo(() => new Set(priorityCodes), [priorityCodes]);
  const ranked = useMemo(() => reorderByPriority(results, priorityCodes), [results, priorityCodes]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query), debounceMs);
    return () => clearTimeout(id);
  }, [query, debounceMs]);

  useEffect(() => {
    const trimmed = debounced.trim();
    const seq = ++requestSeq.current;
    setActive(0);
    setError(false);
    if (!trimmed) {
      setResults([]);
      setLoading(false);
      setOpen(false);
      return;
    }
    setLoading(true);
    setOpen(true);
    searchDrugs(trimmed, limit)
      .then((rows) => {
        if (requestSeq.current !== seq) return;
        setResults(rows);
        setLoading(false);
      })
      .catch(() => {
        if (requestSeq.current !== seq) return;
        setResults([]);
        setError(true);
        setLoading(false);
      });
  }, [debounced, limit]);

  const choose = (candidate: DrugCandidate) => {
    onSelect(toBinding(candidate), candidate);
    setOpen(false);
  };

  const onQueryChange = (value: string) => {
    requestSeq.current += 1;
    setQuery(value);
    setResults([]);
    setActive(0);
    setError(false);
    setLoading(value.trim().length > 0);
    setOpen(value.trim().length > 0);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || loading || error || ranked.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => (index + 1) % ranked.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => (index - 1 + ranked.length) % ranked.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (ranked[active]) choose(ranked[active]);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  const hasQuery = debounced.trim().length > 0;
  return (
    <div className="med-quickselect">
      <label className="med-qs-label" htmlFor={`${listId}-input`}>{t('medication.quickSelect.label')}</label>
      <input
        id={`${listId}-input`}
        type="search"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && ranked[active] ? `${listId}-opt-${active}` : undefined}
        className="med-qs-input"
        placeholder={t('medication.quickSelect.placeholder')}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setOpen(hasQuery)}
      />
      <p className="med-qs-hint muted">{t('medication.quickSelect.hint')}</p>
      {!hasQuery ? (
        <p className="med-qs-prompt muted">{t('medication.quickSelect.typePrompt')}</p>
      ) : loading ? (
        <p className="muted" role="status">{t('medication.quickSelect.loading')}</p>
      ) : error ? (
        <p className="alert" role="alert">{t('medication.quickSelect.error')}</p>
      ) : !open ? null : ranked.length === 0 ? (
        <p className="med-qs-empty muted" role="status">{t('medication.quickSelect.noResult')}</p>
      ) : (
        <ul id={listId} role="listbox" aria-label={t('medication.quickSelect.listAria')} className="med-qs-list">
          {ranked.map((candidate, index) => (
            <li
              key={candidate.nhiCode}
              id={`${listId}-opt-${index}`}
              role="option"
              aria-selected={index === active}
              className={`med-qs-opt${index === active ? ' active' : ''}`}
              onMouseEnter={() => setActive(index)}
              onMouseDown={(event) => { event.preventDefault(); choose(candidate); }}
            >
              <div className="med-qs-opt-main">
                <span className="med-qs-name">{candidate.nameZh}</span>
                <span className="med-qs-en muted">{candidate.nameEn}</span>
                {prioritySet.has(candidate.nhiCode) && <span className="tag tag-frequent">{t('medication.quickSelect.frequent')}</span>}
                {candidate.highAlert && <span className="tag tag-high-alert">{t('medication.quickSelect.highAlert')}</span>}
                {candidate.highAlert === null && <span className="tag">{t('medication.quickSelect.highAlertUnknown')}</span>}
                {candidate.controlled && <span className="tag tag-controlled">{t('medication.quickSelect.controlled')}</span>}
              </div>
              <div className="med-qs-opt-meta muted">
                {candidate.form} · {candidate.dose}{candidate.doseUnit ? ` ${candidate.doseUnit}` : ''} · {candidate.manufacturer} · {t('medication.quickSelect.codeLabel')} {candidate.nhiCode}
                {candidate.atcLabel ? ` · ${candidate.atcLabel}` : ''}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
