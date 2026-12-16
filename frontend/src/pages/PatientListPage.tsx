// 個案清單：姓名去敏/床號/CMS等級/狀態；行動優先卡片 + 搜尋。
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useApp } from '../state/AppState';
import { listCases, lastSource } from '../api/cases';
import { isOpaquePatientId } from '../api/fhir';
import type { PatientCase } from '../types';
import Icon from '../components/Icon';

const STATUS_CLASS: Record<string, string> = {
  active: 'status-active',
  onboarded: 'status-onboarded',
  inactive: 'status-inactive',
};

export default function PatientListPage() {
  const { subsystem, session } = useApp();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [cases, setCases] = useState<PatientCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [source, setSource] = useState<'live' | 'mock'>('mock');
  const [q, setQ] = useState('');

  // storage:A：資料靠 httpOnly cookie（credentials:'include'），前端不再傳 token。
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError(false);
    listCases(subsystem)
      .then((rows) => {
        if (!alive) return;
        setCases(rows);
        setSource(lastSource);
        setLoading(false);
      })
      // 🔴 F3 fail-closed：PROD 401/503 失敗必須停 loading＋顯錯，不得永久轉圈、不退 mock。
      .catch(() => {
        if (!alive) return;
        setCases([]);
        setLoadError(true);
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [subsystem, session]);

  const filtered = useMemo(() => {
    const kw = q.trim();
    if (!kw) return cases;
    return cases.filter(
      (c) =>
        c.displayName.includes(kw) ||
        (c.bed ?? '').includes(kw) ||
        (c.cmsLevel ?? '').includes(kw),
    );
  }, [cases, q]);

  const subLabel = t(`subsystems.${subsystem}`);
  const genderLabel = (g: PatientCase['gender']) =>
    g === 'female' ? t('common.genderFemale') : g === 'male' ? t('common.genderMale') : t('common.dash');

  return (
    <div className="list-page">
      <div className="list-head">
        <h1>{t('cases.listTitleWithSub', { sub: subLabel })}</h1>
        {/* 🔴 錯誤態不顯來源標籤：避免 PROD 失敗時誤標「示範資料」（Codex Minor）。 */}
        {!loadError && (
          <span className={`source-pill ${source}`}>
            {source === 'mock' ? t('cases.sourceMock') : t('cases.sourceLive')}
          </span>
        )}
      </div>

      <label className="search">
        <span className="visually-hidden">{t('cases.searchLabel')}</span>
        <input
          type="search"
          placeholder={t('cases.searchPlaceholder')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </label>

      {loading ? (
        <p className="muted">{t('common.loading')}</p>
      ) : loadError ? (
        <p className="muted" role="alert">{t('cases.errLoad')}</p>
      ) : filtered.length === 0 ? (
        <p className="muted">{t('cases.empty')}</p>
      ) : (
        <ul className="case-list" aria-label={t('cases.listAria')}>
          {filtered.map((c) => {
            // 🔴 去敏鐵規：id 非 opaque（可能含真名）→ 不可導航，避免真名進 URL。
            const safe = isOpaquePatientId(c.id);
            return (
            <li key={c.id}>
              <button
                type="button"
                className="case-card"
                data-sex={c.gender}
                disabled={!safe}
                onClick={() => safe && navigate(`/cases/${encodeURIComponent(c.id)}`)}
                aria-label={t('cases.cardAria', {
                  name: c.displayName,
                  cms: c.cmsLevel ? t(`enums.cms.${c.cmsLevel}` as never, { defaultValue: c.cmsLevel }) : t('cases.ungraded'),
                  status: t(`enums.caseStatus.${c.statusLabel}` as never, { defaultValue: c.statusLabel }),
                })}
              >
                <span className="case-avatar" aria-hidden="true"><Icon name="residents" size={22} /></span>
                <div className="case-card-main">
                  <span className="case-name">{c.displayName}</span>
                  <span className="case-meta">
                    {genderLabel(c.gender)}
                    {c.age != null ? ` · ${t('cases.ageUnit', { age: c.age })}` : ''}
                    {c.bed ? ` · ${t('cases.bedPrefix', { bed: c.bed })}` : ''}
                  </span>
                </div>
                <div className="case-card-tags">
                  {c.cmsLevel && <span className="tag tag-cms">CMS {t(`enums.cms.${c.cmsLevel}` as never, { defaultValue: c.cmsLevel })}</span>}
                  <span className={`tag ${STATUS_CLASS[c.status]}`}>{t(`enums.caseStatus.${c.statusLabel}` as never, { defaultValue: c.statusLabel })}</span>
                </div>
              </button>
            </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
