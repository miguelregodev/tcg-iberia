import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  buildShipmentsExportFileName,
  buildShipmentsExportWorkbook,
  filterExportRows,
  parseExportRows,
} from './shipments-export';

const december = { from: '2026-12-01', to: '2026-12-31' };

const rows = [
  { trackingNumber: 'pk0000000001', preRegisterLocal: '2026-12-10T19:00:00', admissionLocal: '2026-12-11T09:07:23', milestoneLocal: '2026-12-18T11:42:33', eligibility: 'YES' },
  { trackingNumber: 'PK0000000002', preRegisterLocal: '2026-12-13T20:00:00', admissionLocal: '2026-12-14T11:03:34', milestoneLocal: '2026-12-15T10:35:44', eligibility: 'NO' },
  { trackingNumber: 'PK0000000003', preRegisterLocal: null, admissionLocal: null, milestoneLocal: null, eligibility: 'ERROR - TRACKING API' },
  // Pre-registered in November: excluded from a December export even though admitted in December.
  { trackingNumber: 'PK0000000004', preRegisterLocal: '2026-11-30T23:59:59', admissionLocal: '2026-12-01T09:00:00', milestoneLocal: '2026-12-07T09:00:00', eligibility: 'YES' },
  // Tracked but Correos shows no "Prerregistrado" event: its date is unknown.
  { trackingNumber: 'PK0000000005', preRegisterLocal: null, admissionLocal: '2026-12-02T09:00:00', milestoneLocal: '2026-12-03T09:00:00', eligibility: 'NO' },
];

describe('parseExportRows', () => {
  it('normalizes and deduplicates valid rows', () => {
    const parsed = parseExportRows([...rows, { ...rows[0], trackingNumber: 'PK0000000001' }]);
    expect(parsed?.map((r) => r.trackingNumber)).toEqual([
      'PK0000000001',
      'PK0000000002',
      'PK0000000003',
      'PK0000000004',
      'PK0000000005',
    ]);
  });

  it('rejects malformed rows', () => {
    expect(parseExportRows([{ ...rows[0], eligibility: 'MAYBE' }])).toBeNull();
    expect(parseExportRows([{ ...rows[0], admissionLocal: '11/12/2026' }])).toBeNull();
    expect(parseExportRows([{ ...rows[0], preRegisterLocal: '2026-12-10' }])).toBeNull();
    expect(parseExportRows([{ ...rows[0], trackingNumber: 'bad value' }])).toBeNull();
    expect(parseExportRows('nope')).toBeNull();
  });
});

describe('buildShipmentsExportWorkbook', () => {
  it('exports only claimable shipments pre-registered in range, with Spanish wall-clock dates', async () => {
    const claimable = filterExportRows(parseExportRows(rows)!, 'claimable', december);
    const buffer = await buildShipmentsExportWorkbook(claimable, 'claimable');

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
    const sheet = workbook.worksheets[0];
    expect(sheet.name).toBe('Envíos reclamables');
    expect(sheet.rowCount).toBe(2);
    expect(sheet.getRow(2).getCell(1).value).toBe('PK0000000001');
    expect((sheet.getRow(2).getCell(2).value as Date).toISOString()).toBe('2026-12-11T09:07:23.000Z');
    expect((sheet.getRow(2).getCell(3).value as Date).toISOString()).toBe('2026-12-18T11:42:33.000Z');
    expect(sheet.getRow(2).getCell(4).value).toBe('Reclamable');
  });

  it('exports every shipment pre-registered in range for "all", excluding unknown pre-registration dates', async () => {
    const all = filterExportRows(parseExportRows(rows)!, 'all', december);
    expect(all.map((r) => r.trackingNumber)).toEqual(['PK0000000001', 'PK0000000002']);

    const buffer = await buildShipmentsExportWorkbook(all, 'all');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
    const sheet = workbook.worksheets[0];
    expect(sheet.name).toBe('Envíos Correos');
    expect(sheet.rowCount).toBe(3);
    expect(sheet.getRow(3).getCell(4).value).toBe('No reclamable');
  });
});

describe('buildShipmentsExportFileName', () => {
  it('uses the scope and the date range', () => {
    expect(buildShipmentsExportFileName('claimable', december)).toBe(
      'envios-correos-reclamables-2026-12-01_2026-12-31.xlsx'
    );
  });
});
