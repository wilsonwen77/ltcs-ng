// bodyHub 健康中樞：住民健康總覽。半透明人體置中＋八大系統面板環繞，各帶數值與迷你趨勢線。
// 🔴 純顯示總覽：不送件、不申報、不寫入任何資源。可量測項（血氧/呼吸/心率/體重）接生理量測、其餘維度為示範值（標「示範」）。
// 🔴 淡藍泛光主題（沿用 var(--brand) 等變數，不改主題）；人體與面板以輕量 SVG 繪製、無第三方套件。
import { useEffect, useState, type CSSProperties } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isOpaquePatientId } from '../api/fhir';
import { fetchBodyHub, lastSource, type BodyHubData, type BodySystem } from '../api/bodyHub';
import { Sparkline } from '../components/charts';

// 八大系統面板左右分欄（對齊設計參考：左＝腦/心血管/身體組成/骨骼；右＝呼吸/消化/肌肉/運動）。
const LEFT_IDS = ['brain', 'cardiovascular', 'composition', 'skeletal'];
const RIGHT_IDS = ['respiratory', 'digestive', 'muscle', 'exercise'];
// 各系統圖標（emoji 輕量呈現，色票由資料 color 帶入面板）。
const SYS_ICON: Record<string, string> = {
  brain: '🧠', respiratory: '🫁', cardiovascular: '❤️', digestive: '🥣',
  composition: '⚖️', muscle: '💪', skeletal: '🦴', exercise: '🏃',
};

/** 半透明人體輪廓＋八系統錨點（百分比座標 → viewBox 200×440）。純裝飾，aria-hidden。 */
function BodyFigure({ systems }: { systems: BodySystem[] }) {
  const W = 200, H = 440;
  const px = (x: number) => (x / 100) * W;
  const py = (y: number) => (y / 100) * H;
  return (
    <svg className="bodyhub-figure" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="人體健康總覽示意" preserveAspectRatio="xMidYMid meet">
      <defs>
        <radialGradient id="bh-body" cx="50%" cy="35%" r="75%">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.30" />
          <stop offset="60%" stopColor="var(--brand)" stopOpacity="0.16" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0.06" />
        </radialGradient>
        <filter id="bh-glow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      {/* 人體輪廓（頭/頸/軀幹/手臂/腿，泛光描邊＋半透明填色） */}
      <g fill="url(#bh-body)" stroke="var(--brand)" strokeOpacity="0.45" strokeWidth="1.4">
        <ellipse cx="100" cy="38" rx="25" ry="29" />
        <rect x="90" y="63" width="20" height="16" rx="7" />
        <path d="M66 86 Q100 74 134 86 L128 210 Q100 222 72 210 Z" />
        <path d="M66 90 Q50 96 44 150 Q41 186 48 214 L60 212 Q56 170 64 128 Z" />
        <path d="M134 90 Q150 96 156 150 Q159 186 152 214 L140 212 Q144 170 136 128 Z" />
        <path d="M74 210 Q86 216 98 212 L96 300 Q92 360 86 410 L72 408 Q70 350 70 300 Z" />
        <path d="M126 210 Q114 216 102 212 L104 300 Q108 360 114 410 L128 408 Q130 350 130 300 Z" />
      </g>
      {/* 內臟示意（心/肺/胃腸）—— 低透明、僅作視覺層次 */}
      <g strokeWidth="0">
        <ellipse cx="88" cy="120" rx="14" ry="20" fill="#7fb6e8" opacity="0.28" />
        <ellipse cx="112" cy="120" rx="14" ry="20" fill="#7fb6e8" opacity="0.28" />
        <ellipse cx="97" cy="132" rx="9" ry="11" fill="#ef6b7f" opacity="0.40" />
        <ellipse cx="102" cy="168" rx="20" ry="16" fill="#f0a94b" opacity="0.30" />
        <ellipse cx="100" cy="190" rx="22" ry="14" fill="#f0a94b" opacity="0.22" />
      </g>
      {/* 八系統錨點：泛光圓點，色票對應面板 */}
      {systems.map((s) => (
        <g key={s.id} filter="url(#bh-glow)">
          <circle cx={px(s.anchor.x)} cy={py(s.anchor.y)} r="7" fill={s.color} opacity="0.25" />
          <circle cx={px(s.anchor.x)} cy={py(s.anchor.y)} r="3.6" fill={s.color} />
        </g>
      ))}
    </svg>
  );
}

function SystemPanel({ system }: { system: BodySystem }) {
  const { t } = useTranslation();
  return (
    <section className="bodyhub-panel" style={{ '--sys': system.color } as CSSProperties} aria-labelledby={`bh-${system.id}`}>
      <div className="bodyhub-panel-head">
        <span className="bodyhub-ic" aria-hidden="true">{SYS_ICON[system.id] ?? '•'}</span>
        <div className="bodyhub-titles">
          <h3 id={`bh-${system.id}`}>{t(`bodyHub.systems.${system.id}.title` as never)}</h3>
          <p className="muted">{t(`bodyHub.systems.${system.id}.sub` as never)}</p>
        </div>
      </div>
      <ul className="bodyhub-metrics">
        {system.metrics.map((m) => (
          <li className="bodyhub-metric" key={m.key}>
            <span className="bodyhub-metric-label">{t(`bodyHub.metrics.${m.key}` as never)}</span>
            <span className={`bodyhub-metric-value${m.tone ? ` tone-${m.tone}` : ''}`}>
              {m.textKey ? (
                t(`bodyHub.states.${m.textKey}` as never)
              ) : (
                <>
                  <b>{typeof m.value === 'number' ? m.value.toLocaleString('en-US') : '—'}</b>
                  {m.unit ? <span className="bodyhub-unit"> {m.unit}</span> : null}
                </>
              )}
            </span>
            <span className="bodyhub-spark">
              {m.trend && m.trend.length >= 2 ? <Sparkline data={m.trend} color={system.color} width={56} height={22} /> : null}
            </span>
            {m.demo && <span className="bodyhub-demo">{t('bodyHub.demoTag')}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function BodyHubPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const patientId = id ?? '';
  const valid = isOpaquePatientId(patientId);

  const [data, setData] = useState<BodyHubData | null>(null);
  const [source, setSource] = useState<'live' | 'mock'>('mock');
  const [loadErr, setLoadErr] = useState(false);

  useEffect(() => {
    if (!valid) return;
    let alive = true;
    setLoadErr(false);
    fetchBodyHub(patientId)
      .then((d) => { if (alive) { setData(d); setSource(lastSource); } })
      .catch(() => { if (alive) { setData(null); setLoadErr(true); } });
    return () => { alive = false; };
  }, [patientId, valid]);

  if (!valid) return <Navigate to="/cases" replace />;

  const byId = (ids: string[]) => (data ? ids.map((i) => data.systems.find((s) => s.id === i)).filter(Boolean) as BodySystem[] : []);

  return (
    <div className="intake-page bodyhub-page">
      <div className="detail-actions">
        <button className="btn-text back" onClick={() => navigate(`/cases/${encodeURIComponent(patientId)}`)}>{t('common.back')}</button>
      </div>
      <header className="detail-head">
        <div>
          <h1>{t('bodyHub.title')}</h1>
          <p className="muted">{t('bodyHub.intro')}</p>
        </div>
        <span className={`source-pill ${source}`}>
          {source === 'mock' ? t('bodyHub.sourceMock') : t('bodyHub.sourceLive')}
        </span>
      </header>

      {/* 🔴 紅線：純顯示總覽、不送件不申報；示範維度已標「示範」 */}
      <p className="muted" role="note">{t('bodyHub.redlineNote')}</p>

      {loadErr ? (
        <p className="alert" role="alert">{t('bodyHub.loadErr')}</p>
      ) : !data ? (
        <p className="muted">{t('common.loading')}</p>
      ) : (
        <div className="bodyhub-stage">
          <div className="bodyhub-col">
            {byId(LEFT_IDS).map((s) => <SystemPanel key={s.id} system={s} />)}
          </div>
          <div className="bodyhub-body">
            <BodyFigure systems={data.systems} />
          </div>
          <div className="bodyhub-col">
            {byId(RIGHT_IDS).map((s) => <SystemPanel key={s.id} system={s} />)}
          </div>
        </div>
      )}
    </div>
  );
}
