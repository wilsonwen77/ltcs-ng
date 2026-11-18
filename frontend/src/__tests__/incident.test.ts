import { afterEach, describe, expect, it, vi } from 'vitest';
import { ackIncidentTask, createIncident, listIncidentTaskBoard, listIncidents } from '../api/incident';

const INCIDENT_CODE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident';
const INCIDENT_TYPE_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-type';
const INCIDENT_LOCATION_SYSTEM = 'https://fhir.ltcs-ng.tw/CodeSystem/ltc-incident-location';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}
const incident = (id: string, type: string, severity: string, where?: string, note?: string) => ({
  resourceType: 'Observation', id, status: 'final', effectiveDateTime: '2026-11-14T06:00:00Z',
  code: { coding: [{ system: INCIDENT_CODE_SYSTEM, code: 'incident-report' }], text: '意外快報' },
  valueString: severity,
  component: [
    { code: { coding: [{ system: INCIDENT_TYPE_SYSTEM, code: type }] }, valueString: type },
    ...(where ? [{ code: { coding: [{ system: INCIDENT_LOCATION_SYSTEM, code: where }] }, valueString: where }] : []),
  ],
  ...(note ? { note: [{ text: note }] } : {}),
});

describe('incident api', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('createIncident：POST 帶 Idempotency-Key(inc-)＋類型/嚴重度/選填欄位', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: incident('i-1', 'choking', 'severe', 'dining'), task: { id: 't-1' } }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    const r = await createIncident({ patientId: 'pat-1', incidentType: 'choking', severity: 'severe', where: 'dining', narrative: '嗆到' });
    expect(r).toMatchObject({ id: 'i-1', incidentType: 'choking', severity: 'severe', where: 'dining' });
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/incidents$/);
    expect(fetchSpy.mock.calls[0][1].headers['Idempotency-Key']).toMatch(/^inc-/);
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toMatchObject({ patientId: 'pat-1', incidentType: 'choking', severity: 'severe', where: 'dining', narrative: '嗆到' });
  });

  it('createIncident：非法個案 id → 丟且無 fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createIncident({ patientId: '../x', incidentType: 'fall', severity: 'none' })).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('createIncident：後端 400 → 丟', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ message: 'bad' }, 400));
    vi.stubGlobal('fetch', fetchSpy);
    await expect(createIncident({ patientId: 'pat-1', incidentType: 'fall', severity: 'none' })).rejects.toThrow();
  });

  it('listIncidents：映射類型/嚴重度/地點；非意外碼被排除', async () => {
    const nonIncident = { resourceType: 'Observation', id: 'x', status: 'final', code: { coding: [{ system: 'http://loinc.org', code: '8310-5' }] } };
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({
      total: 3, entries: [incident('i-1', 'fall', 'severe', 'bathroom', '跌倒'), incident('i-2', 'wander', 'none'), nonIncident],
    }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listIncidents('pat-1');
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/incidents\/active\?patientId=pat-1$/);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ incidentType: 'fall', severity: 'severe', where: 'bathroom', narrative: '跌倒' });
    expect(rows[1]).toMatchObject({ incidentType: 'wander', severity: 'none' });
  });

  it('listIncidentTaskBoard：映射 overdue/狀態；overdue=true 帶查詢參數', async () => {
    const task = (id: string, overdue: boolean) => ({
      resourceType: 'Task', id, overdue, authoredOn: '2026-11-14T06:00:00Z',
      for: { reference: 'Patient/pat-1' }, focus: { reference: 'Observation/i-1' },
      businessStatus: { text: 'awaiting-ack' }, description: '意外通知（fall/severe）',
    });
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ total: 1, entries: [task('t-1', true)] }, 200));
    vi.stubGlobal('fetch', fetchSpy);
    const rows = await listIncidentTaskBoard(true);
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/incidents\/tasks\/board\?overdue=true$/);
    expect(rows[0]).toMatchObject({ id: 't-1', patientId: 'pat-1', incidentId: 'i-1', overdue: true, businessStatus: 'awaiting-ack' });
  });

  it('createIncident：帶法規事件單欄位時只送有值者（CR-17）', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(jsonResponse({ created: true, resource: incident('i-9', 'fall', 'severe'), task: { id: 't-9' } }, 201));
    vi.stubGlobal('fetch', fetchSpy);
    await createIncident({
      patientId: 'pat-1', incidentType: 'fall', severity: 'severe',
      regulatory: { accidentCategory: 'medication', injurySeverity: 'death', assessorId: 'prac-1', assessmentDate: '2026-11-18', followUp: '  ', improvement: '雙核' },
    });
    const sent = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(sent).toMatchObject({ accidentCategory: 'medication', injurySeverity: 'death', assessorId: 'prac-1', assessmentDate: '2026-11-18', improvement: '雙核' });
    expect(sent).not.toHaveProperty('followUp'); // 空白不送
    expect(sent).not.toHaveProperty('supervisorId');
  });

  it('ackIncidentTask：非法 Task id → 丟且無 fetch；合法→POST ack', async () => {
    const noFetch = vi.fn();
    vi.stubGlobal('fetch', noFetch);
    await expect(ackIncidentTask('../x')).rejects.toThrow();
    expect(noFetch).not.toHaveBeenCalled();
    const okFetch = vi.fn().mockResolvedValueOnce(jsonResponse({ resource: { resourceType: 'Task', id: 't-1' } }, 200));
    vi.stubGlobal('fetch', okFetch);
    await ackIncidentTask('t-1');
    expect(okFetch.mock.calls[0][0]).toMatch(/\/incidents\/tasks\/t-1\/ack$/);
    expect(okFetch.mock.calls[0][1].method).toBe('POST');
  });
});
