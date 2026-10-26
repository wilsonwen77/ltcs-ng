// 入案欄位元件（受控、label+error、a11y）。沿用既有 .field 樣式。
// 🔴 去敏：aria-label 一律用欄位標題，絕不帶入敏感值（如姓名）。
// error id 用穩定英文 `id`（非顯示文字），避免中文/空格把 aria-describedby 拆錯。
import { useTranslation } from 'react-i18next';

interface Base {
  id: string; // 穩定英文識別，對應欄位
  label: string;
  value: string;
  error?: string;
  touched?: boolean;
  onChange: (v: string) => void;
  onBlur?: () => void;
}

function describedBy(id: string, show: boolean) {
  return show ? `err-${id}` : undefined;
}

export function TextField({
  id, label, value, error, touched, onChange, onBlur, type = 'text', placeholder, inputMode,
}: Base & { type?: string; placeholder?: string; inputMode?: 'text' | 'numeric' }) {
  const show = !!(touched && error);
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        inputMode={inputMode}
        aria-label={label}
        aria-invalid={show}
        aria-describedby={describedBy(id, show)}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
      />
      {show && (
        <span className="field-error" id={`err-${id}`} role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

export function SelectField({
  id, label, value, error, touched, onChange, onBlur, options, placeholder,
}: Base & { options: readonly string[] | { value: string; label: string }[]; placeholder?: string }) {
  const { t } = useTranslation();
  const show = !!(touched && error);
  const ph = placeholder ?? t('common.selectPlaceholder');
  const opts = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <select
        id={id}
        value={value}
        aria-label={label}
        aria-invalid={show}
        aria-describedby={describedBy(id, show)}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
      >
        <option value="">{ph}</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {show && (
        <span className="field-error" id={`err-${id}`} role="alert">
          {error}
        </span>
      )}
    </label>
  );
}
