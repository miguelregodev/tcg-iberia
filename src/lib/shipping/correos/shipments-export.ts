/**
 * In-memory Excel export of Correos shipments for the Shipments backoffice.
 * Nothing is persisted: the workbook is streamed straight to the admin.
 */

import ExcelJS from 'exceljs';
import { CLAIM_ELIGIBILITY, type ClaimEligibility } from './delay-analysis';
import { isLocalDateInRange, type LocalDateRange } from './date-range';
import { isValidTrackingNumber, normalizeTrackingNumber } from './tracking-numbers';

export const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const MAX_EXPORT_ROWS = 20_000;

export type ShipmentsExportScope = 'all' | 'claimable';

export interface ShipmentExportRow {
  trackingNumber: string;
  /** Pre-registration (Spanish wall clock), used to enforce the export date range. */
  preRegisterLocal: string | null;
  /** Spanish wall-clock `YYYY-MM-DDTHH:mm:ss`. */
  admissionLocal: string | null;
  /** First delivery attempt, postal mailbox or delivery (claim-rule milestone). */
  milestoneLocal: string | null;
  eligibility: ClaimEligibility;
}

export const ELIGIBILITY_LABELS: Record<ClaimEligibility, string> = {
  [CLAIM_ELIGIBILITY.YES]: 'Reclamable',
  [CLAIM_ELIGIBILITY.NO]: 'No reclamable',
  [CLAIM_ELIGIBILITY.PENDING_NO_DELIVERY]: 'Revisión manual (sin entrega tras 2 días hábiles)',
  [CLAIM_ELIGIBILITY.PENDING_IN_TRANSIT]: 'En plazo (en tránsito)',
  [CLAIM_ELIGIBILITY.ERROR_MISSING_ADMISSION]: 'Error: sin admisión',
  [CLAIM_ELIGIBILITY.ERROR_TRACKING_API]: 'Error: no se pudo consultar Correos',
};

const ELIGIBILITY_FILLS: Partial<Record<ClaimEligibility, string>> = {
  [CLAIM_ELIGIBILITY.YES]: 'FFFDE2E2',
  [CLAIM_ELIGIBILITY.NO]: 'FFDCFCE7',
  [CLAIM_ELIGIBILITY.PENDING_NO_DELIVERY]: 'FFFEF3C7',
};

const LOCAL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;
const VALID_ELIGIBILITY = new Set<string>(Object.values(CLAIM_ELIGIBILITY));

function parseLocal(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === '') return null;
  return typeof value === 'string' && LOCAL_PATTERN.test(value) ? value : undefined;
}

/** Validates untrusted rows; returns null if any row is malformed. Deduplicates by tracking number. */
export function parseExportRows(input: unknown): ShipmentExportRow[] | null {
  if (!Array.isArray(input) || input.length > MAX_EXPORT_ROWS) return null;
  const rows = new Map<string, ShipmentExportRow>();
  for (const item of input) {
    const raw = item as Record<string, unknown> | null;
    const trackingNumber = normalizeTrackingNumber(typeof raw?.trackingNumber === 'string' ? raw.trackingNumber : null);
    const preRegisterLocal = parseLocal(raw?.preRegisterLocal);
    const admissionLocal = parseLocal(raw?.admissionLocal);
    const milestoneLocal = parseLocal(raw?.milestoneLocal);
    const eligibility = raw?.eligibility;
    if (
      !trackingNumber ||
      !isValidTrackingNumber(trackingNumber) ||
      preRegisterLocal === undefined ||
      admissionLocal === undefined ||
      milestoneLocal === undefined ||
      typeof eligibility !== 'string' ||
      !VALID_ELIGIBILITY.has(eligibility)
    ) {
      return null;
    }
    if (!rows.has(trackingNumber)) {
      rows.set(trackingNumber, {
        trackingNumber,
        preRegisterLocal,
        admissionLocal,
        milestoneLocal,
        eligibility: eligibility as ClaimEligibility,
      });
    }
  }
  return [...rows.values()];
}

/**
 * Keeps rows pre-registered within `range` (and only claimable ones for that scope).
 * Rows with no known pre-registration date (failed lookup or no `Prerregistrado`
 * event) cannot be placed in the range and are excluded; the UI reports their count.
 */
export function filterExportRows(
  rows: ShipmentExportRow[],
  scope: ShipmentsExportScope,
  range: LocalDateRange
): ShipmentExportRow[] {
  return rows.filter((r) => {
    if (!isLocalDateInRange(r.preRegisterLocal, range)) return false;
    return scope === 'all' || r.eligibility === CLAIM_ELIGIBILITY.YES;
  });
}

/** Excel has no time zones: the Spanish wall-clock value is stored as-is (UTC-encoded). */
function toExcelDate(local: string | null): Date | null {
  const m = local?.match(LOCAL_PATTERN);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
}

export function buildShipmentsExportFileName(scope: ShipmentsExportScope, range: LocalDateRange): string {
  return `envios-correos-${scope === 'claimable' ? 'reclamables' : 'todos'}-${range.from}_${range.to}.xlsx`;
}

export async function buildShipmentsExportWorkbook(
  rows: ShipmentExportRow[],
  scope: ShipmentsExportScope
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'TCG Iberia';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(scope === 'claimable' ? 'Envíos reclamables' : 'Envíos Correos', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = [
    { header: 'Nº de seguimiento', key: 'trackingNumber', width: 28 },
    { header: 'Fecha de admisión', key: 'admission', width: 22, style: { numFmt: 'dd/mm/yyyy hh:mm:ss' } },
    {
      header: 'Fecha de entrega o intento de entrega',
      key: 'milestone',
      width: 36,
      style: { numFmt: 'dd/mm/yyyy hh:mm:ss' },
    },
    { header: 'Reclamación', key: 'eligibility', width: 44 },
  ];

  for (const row of rows) {
    const added = sheet.addRow({
      trackingNumber: row.trackingNumber,
      admission: toExcelDate(row.admissionLocal),
      milestone: toExcelDate(row.milestoneLocal),
      eligibility: ELIGIBILITY_LABELS[row.eligibility],
    });
    const fill = ELIGIBILITY_FILLS[row.eligibility];
    if (fill) {
      added.getCell('eligibility').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
    }
  }

  const header = sheet.getRow(1);
  header.font = { bold: true };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, rows.length + 1), column: 4 } };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
