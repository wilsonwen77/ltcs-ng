import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FACILITY_SERVICE_TYPES,
  createOrganization,
  facilityServiceTypesOf,
  lastSource,
  listOrganizations,
  orgName,
  type FacilityServiceType,
  type OrganizationResource,
} from '../api/organization';
import {
  lifecycleOf,
  listPersonnel,
  PERSONNEL_CATEGORIES,
  type PersonnelCategory,
  type PractitionerResource,
} from '../api/personnel';
import {
  createRole,
  listRoles,
  practitionerIdOf,
  roleCategoryOf,
  supervisorRoleIdOf,
  type PractitionerRoleResource,
} from '../api/practitionerRole';

type State = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok' } | { kind: 'err' };

export default function OrgRolePage() {
  const { t } = useTranslation();
  const [refresh, setRefresh] = useState(0);

  const [orgs, setOrgs] = useState<OrganizationResource[]>([]);
  const [people, setPeople] = useState<PractitionerResource[]>([]);
  const [roles, setRoles] = useState<PractitionerRoleResource[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [orgSource, setOrgSource] = useState<'live' | 'mock'>('live');

  // 建機構
  const [orgNameInput, setOrgNameInput] = useState('');
  const [serviceTypes, setServiceTypes] = useState<FacilityServiceType[]>(['home']);
  const [orgSubmit, setOrgSubmit] = useState<State>({ kind: 'idle' });

  // 指派角色
  const [practitionerId, setPractitionerId] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [category, setCategory] = useState<PersonnelCategory>('care-service');
  const [supervisorRoleId, setSupervisorRoleId] = useState('');
  const [roleSubmit, setRoleSubmit] = useState<State>({ kind: 'idle' });

  // 角色清單：依督導過濾（看團隊）
  const [teamFilter, setTeamFilter] = useState('');

  useEffect(() => {
    let live = true;
    setLoadErr(false);
    // 機構（服務類型軸）獨立載入：DEV 後端未起時退示範機構，軸仍可呈現；不被人員/角色端點拖垮。
    listOrganizations()
      .then((o) => { if (live) { setOrgs(o); setOrgSource(lastSource); } })
      .catch(() => { if (live) { setOrgs([]); setLoadErr(true); } });
    Promise.all([listPersonnel(), listRoles()])
      .then(([p, r]) => { if (live) { setPeople(p); setRoles(r); } })
      .catch(() => { if (live) { setPeople([]); setRoles([]); } });
    return () => { live = false; };
  }, [refresh]);

  // 顯示用：依督導過濾（看團隊）；下拉候選一律用完整 roles，避免過濾後候選消失。
  const shownRoles = useMemo(
    () => (teamFilter ? roles.filter((r) => supervisorRoleIdOf(r) === teamFilter) : roles),
    [roles, teamFilter],
  );

  const personName = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of people) if (typeof p.id === 'string') m.set(p.id, String(p.name?.[0]?.text ?? p.id));
    return m;
  }, [people]);
  const orgNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const o of orgs) if (typeof o.id === 'string') m.set(o.id, orgName(o) || o.id);
    return m;
  }, [orgs]);
  const roleLabel = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of roles) {
      if (typeof r.id !== 'string') continue;
      const pid = practitionerIdOf(r);
      m.set(r.id, personName.get(pid) ?? pid);
    }
    return m;
  }, [roles, personName]);
  const selectedPractitionerActive = useMemo(() => {
    const selected = people.find((p) => p.id === practitionerId);
    return selected ? lifecycleOf(selected).active : false;
  }, [people, practitionerId]);

  const catLabel = (c: PersonnelCategory) => t(`personnel.categories.${c}`);

  async function onCreateOrg() {
    if (orgSubmit.kind === 'busy' || orgNameInput.trim() === '' || serviceTypes.length === 0) return;
    setOrgSubmit({ kind: 'busy' });
    try {
      await createOrganization({ name: orgNameInput.trim(), serviceTypes });
      setOrgNameInput(''); setServiceTypes(['home']); setOrgSubmit({ kind: 'ok' }); setRefresh((v) => v + 1);
    } catch { setOrgSubmit({ kind: 'err' }); }
  }

  async function onAssignRole() {
    if (roleSubmit.kind === 'busy' || practitionerId === '' || organizationId === '' || !selectedPractitionerActive) return;
    setRoleSubmit({ kind: 'busy' });
    try {
      await createRole({ practitionerId, organizationId, category, supervisorRoleId: supervisorRoleId || undefined });
      setRoleSubmit({ kind: 'ok' }); setSupervisorRoleId(''); setRefresh((v) => v + 1);
    } catch { setRoleSubmit({ kind: 'err' }); }
  }

  return (
    <div className="intake-page org-role-page">
      <header className="list-head"><h1>{t('orgRole.title')}</h1></header>
      <p className="muted">{t('orgRole.intro')}</p>
      {loadErr && <p className="alert" role="alert">{t('orgRole.loadErr')}</p>}

      <section className="card" aria-label={t('orgRole.orgTitle')}>
        <div className="list-head">
          <h2>{t('orgRole.orgTitle')}</h2>
          {!loadErr && (
            <span className={`source-pill ${orgSource}`}>
              {orgSource === 'mock' ? t('orgRole.sourceMock') : t('orgRole.sourceLive')}
            </span>
          )}
        </div>
        <label className="field">
          <span>{t('orgRole.orgNameLabel')}</span>
          <input value={orgNameInput} maxLength={200} onChange={(e) => setOrgNameInput(e.target.value)} />
        </label>
        <fieldset className="field">
          <legend>{t('orgRole.serviceTypeLabel')}</legend>
          {FACILITY_SERVICE_TYPES.map((type) => (
            <label key={type}>
              <input
                type="checkbox"
                checked={serviceTypes.includes(type)}
                onChange={() => setServiceTypes((current) => current.includes(type) ? current.filter((v) => v !== type) : [...current, type])}
              />
              {t(`orgRole.serviceTypes.${type}`)}
            </label>
          ))}
          {serviceTypes.length === 0 && <small className="alert">{t('orgRole.serviceTypeRequired')}</small>}
        </fieldset>
        <button type="button" className="btn-primary" disabled={orgSubmit.kind === 'busy' || orgNameInput.trim() === '' || serviceTypes.length === 0} onClick={onCreateOrg}>
          {orgSubmit.kind === 'busy' ? t('orgRole.saving') : t('orgRole.orgAdd')}
        </button>
        {orgSubmit.kind === 'ok' && <p role="status">{t('orgRole.orgAdded')}</p>}
        {orgSubmit.kind === 'err' && <p className="alert" role="alert">{t('orgRole.failed')}</p>}
        {orgs.length === 0 ? (
          <p className="muted">{t('orgRole.orgEmpty')}</p>
        ) : (
          <ul className="org-list">
            {orgs.map((o) => {
              const types = facilityServiceTypesOf(o);
              const typeLabel = types.length > 0 ? types.map((type) => t(`orgRole.serviceTypes.${type}`)).join('、') : t('orgRole.serviceTypeNone');
              return <li key={String(o.id)}>{orgName(o)}<span className="muted">（{t('orgRole.serviceTypesSummary')}{typeLabel}）</span></li>;
            })}
          </ul>
        )}
      </section>

      <section className="card" aria-label={t('orgRole.assignTitle')}>
        <h2>{t('orgRole.assignTitle')}</h2>
        {orgs.length === 0 || people.length === 0 ? (
          <p className="muted">{t('orgRole.assignNeedData')}</p>
        ) : (
          <>
            <label className="field">
              <span>{t('orgRole.practitionerLabel')}</span>
              <select value={practitionerId} onChange={(e) => setPractitionerId(e.target.value)}>
                <option value="">{t('orgRole.pickPlaceholder')}</option>
                {people.map((p) => {
                  const active = lifecycleOf(p).active;
                  return <option key={String(p.id)} value={String(p.id)} disabled={!active}>
                    {String(p.name?.[0]?.text ?? p.id)}{active ? '' : `（${t('orgRole.inactive')}）`}
                  </option>;
                })}
              </select>
            </label>
            <label className="field">
              <span>{t('orgRole.orgLabel')}</span>
              <select value={organizationId} onChange={(e) => setOrganizationId(e.target.value)}>
                <option value="">{t('orgRole.pickPlaceholder')}</option>
                {orgs.map((o) => <option key={String(o.id)} value={String(o.id)}>{orgName(o)}</option>)}
              </select>
            </label>
            <label className="field">
              <span>{t('orgRole.categoryLabel')}</span>
              <select value={category} onChange={(e) => setCategory(e.target.value as PersonnelCategory)}>
                {PERSONNEL_CATEGORIES.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
              </select>
            </label>
            <label className="field">
              <span>{t('orgRole.supervisorLabel')}</span>
              <select value={supervisorRoleId} onChange={(e) => setSupervisorRoleId(e.target.value)}>
                <option value="">{t('orgRole.supervisorNone')}</option>
                {roles.filter((r) => practitionerIdOf(r) !== practitionerId).map((r) => (
                  <option key={String(r.id)} value={String(r.id)}>{roleLabel.get(String(r.id)) ?? String(r.id)}</option>
                ))}
              </select>
            </label>
            <button type="button" className="btn-primary" disabled={roleSubmit.kind === 'busy' || practitionerId === '' || organizationId === '' || !selectedPractitionerActive} onClick={onAssignRole}>
              {roleSubmit.kind === 'busy' ? t('orgRole.saving') : t('orgRole.assign')}
            </button>
            {roleSubmit.kind === 'ok' && <p role="status">{t('orgRole.assigned')}</p>}
            {roleSubmit.kind === 'err' && <p className="alert" role="alert">{t('orgRole.assignFailed')}</p>}
          </>
        )}
      </section>

      <section className="card" aria-label={t('orgRole.listTitle')}>
        <div className="list-head">
          <h2>{t('orgRole.listTitle')}</h2>
          <select value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)} aria-label={t('orgRole.teamFilterLabel')}>
            <option value="">{t('orgRole.teamFilterAll')}</option>
            {roles.length > 0 && people.length > 0 &&
              // 以現有角色作為「督導」候選（任何角色都可能是某人的督導）。
              roles.map((r) => <option key={`f-${String(r.id)}`} value={String(r.id)}>{roleLabel.get(String(r.id)) ?? String(r.id)}</option>)}
          </select>
        </div>
        {shownRoles.length === 0 ? (
          <p className="muted">{t('orgRole.listEmpty')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('orgRole.colPerson')}</th><th>{t('orgRole.colOrg')}</th><th>{t('orgRole.colRole')}</th><th>{t('orgRole.colSupervisor')}</th></tr></thead>
            <tbody>
              {shownRoles.map((r) => {
                const pid = practitionerIdOf(r);
                const oid = typeof r.organization?.reference === 'string' && r.organization.reference.startsWith('Organization/')
                  ? r.organization.reference.slice('Organization/'.length) : '';
                const cat = roleCategoryOf(r);
                const supId = supervisorRoleIdOf(r);
                return (
                  <tr key={String(r.id)}>
                    <td>{personName.get(pid) ?? pid}</td>
                    <td>{orgNameById.get(oid) ?? oid}</td>
                    <td>{cat ? catLabel(cat) : ''}</td>
                    <td>{supId ? (roleLabel.get(supId) ?? supId) : t('common.dash')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
