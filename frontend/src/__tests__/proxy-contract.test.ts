import { describe, expect, it } from 'vitest';
import { bffProxy } from '../../vite.proxy';

describe('Vite BFF proxy contract', () => {
  it('removes the frontend-only /api prefix before forwarding to Nest controllers', () => {
    const proxy = bffProxy('http://localhost:3000');
    expect(proxy).toBeTypeOf('object');
    expect(proxy.rewrite('/api/medication/statements')).toBe('/medication/statements');
    expect(proxy.rewrite('/api/fhir/Patient/pat-1')).toBe('/fhir/Patient/pat-1');
    expect(proxy.rewrite('/api')).toBe('');
  });
});
