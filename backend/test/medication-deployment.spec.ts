import { readFileSync } from 'fs';
import { join } from 'path';

describe('medication master deployment contract', () => {
  const root = join(__dirname, '..', '..');

  it('mounts the generated master read-only at the explicit BFF runtime path', () => {
    const compose = readFileSync(join(root, 'infra', 'docker-compose.yml'), 'utf8');
    expect(compose).toContain('DRUG_MASTER_PATH: /app/data/drug-master/master.ndjson');
    expect(compose).toContain('../backend/data/drug-master/master.ndjson:/app/data/drug-master/master.ndjson:ro');
  });

  it('refuses to start the runtime image when the master is missing or empty', () => {
    const dockerfile = readFileSync(join(root, 'backend', 'Dockerfile'), 'utf8');
    expect(dockerfile).toContain('ENV DRUG_MASTER_PATH=/app/data/drug-master/master.ndjson');
    expect(dockerfile).toContain('test -s \\"$DRUG_MASTER_PATH\\"');
  });

  it('does not pin NHI ValueSets to the IG shell version instead of the ETL content version', () => {
    for (const file of ['ValueSet-NHIDrugCode.json', 'ValueSet-MedicationCode.json']) {
      const valueSet = JSON.parse(readFileSync(join(root, 'packages', 'fhir-ig', 'output', file), 'utf8')) as {
        compose?: { include?: Array<{ system?: string; version?: string }> };
      };
      const nhiIncludes = valueSet.compose?.include?.filter((item) => item.system === 'https://fhir.ltcs-ng.tw/CodeSystem/NHIDrugCode') ?? [];
      expect(nhiIncludes).toHaveLength(1);
      expect(nhiIncludes[0]).not.toHaveProperty('version');
    }
  });
});
