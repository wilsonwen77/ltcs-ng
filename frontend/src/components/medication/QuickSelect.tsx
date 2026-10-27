import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { searchDrugs, toBinding, type DrugBinding, type DrugCandidate } from '../../api/medication';

export interface QuickSelectProps {
  onSelect: (binding: DrugBinding, candidate: DrugCandidate) => void;
  limit?: number;
  debounceMs?: number;
}

export default function QuickSelect({ onSelect, limit = 10, debounceMs = 200 }: QuickSelectProps) {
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
    if (!open || loading || error || results.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => (index + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => (index - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (results[active]) choose(results[active]);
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
        aria-activedescendant={open && results[active] ? `${listId}-opt-${active}` : undefined}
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
      ) : !open ? null : results.length === 0 ? (
        <p className="med-qs-empty muted" role="status">{t('medication.quickSelect.noResult')}</p>
      ) : (
        <ul id={listId} role="listbox" aria-label={t('medication.quickSelect.listAria')} className="med-qs-list">
          {results.map((candidate, index) => (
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
