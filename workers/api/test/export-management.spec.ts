import {describe, it, expect} from 'vitest';
import {buildCsv, exportDatasets} from '../src/export-management.js';

describe('CSV export builder without persisted school fixtures', () => {
  it('writes a header row then quoted, escaped value rows', () => {
    const rows = [
      {id: '1', fullName: 'Sharma "Vinod" Kumar', email: null},
      {id: '2', fullName: 'New\nline', email: 'a@b.in'},
    ];
    expect(buildCsv(rows)).toBe(
      'id,fullName,email\n' +
        '"1","Sharma ""Vinod"" Kumar",""\n' +
        '"2","New\nline","a@b.in"',
    );
  });

  it('produces an empty body when the tenant has no records, so callers emit a stub, not a fake row', () => {
    expect(buildCsv([])).toBe('');
  });

  it('exposes only the shipped dataset ids with friendly titles', () => {
    const ids = exportDatasets().map(d => d.id);
    for (const expected of ['students', 'teachers', 'staff', 'parents', 'notices', 'exams', 'fee_invoices', 'fee_receipts', 'staff_leaves', 'attendance', 'library_loans', 'inventory_items', 'transport_assignments', 'visitors', 'discipline', 'users']) {
      expect(ids).toContain(expected);
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(exportDatasets().every(d => d.title.length > 0)).toBe(true);
  });
});
