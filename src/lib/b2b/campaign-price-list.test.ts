import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db', () => ({ db: { product: { findMany } } }));
import { buildCampaignPriceList, generateCampaignPriceList } from './campaign-price-list';

describe('commercial B2B Excel', () => {
  it('exports only visible catalog products with a wholesale price, like B2B ordering', async () => {
    findMany.mockResolvedValue([]);
    await generateCampaignPriceList();
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { visible: true, b2bPrice: { gt: 0 } },
    }));
  });

  it('exports exactly three columns with canonical net prices, languages and workbook formatting', async () => {
    const output = await buildCampaignPriceList([
      { name: 'Caja japonesa', type: 'Booster Box', language: 'JAPANESE', b2bPrice: 121 },
      { name: 'Fundas', type: 'Accesorios', language: 'ENGLISH', b2bPrice: 12.1 },
      { name: 'Sin idioma', type: null, language: null, b2bPrice: 24.2 },
      { name: 'Sin tarifa', type: null, language: 'SPANISH', b2bPrice: null },
      { name: 'Inválido', type: null, language: 'SPANISH', b2bPrice: 0 },
    ], new Date('2026-12-03T10:00:00Z'));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(output.content).buffer);
    const sheet = workbook.getWorksheet('B2B')!;
    expect(sheet.columnCount).toBe(3);
    expect(sheet.getRow(1).values).toEqual([undefined, 'Product', 'Language', 'B2B Price (excl. VAT)']);
    expect(sheet.getRow(2).values).toEqual([undefined, 'Caja japonesa', 'Japonés', 100]);
    expect(sheet.getRow(3).values).toEqual([undefined, 'Fundas', 'N/A', 10]);
    expect(sheet.getRow(4).values).toEqual([undefined, 'Sin idioma', 'N/A', 20]);
    expect(sheet.rowCount).toBe(4);
    expect(sheet.getCell('C2').type).toBe(ExcelJS.ValueType.Number);
    expect(sheet.getCell('C2').numFmt).toContain('0.00');
    expect(sheet.getCell('C2').numFmt).toContain('€');
    expect(sheet.getRow(1).font.bold).toBe(true);
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(sheet.autoFilter).toBe('A1:C4');
    expect(output.filename).toBe('TCG_Iberia_B2B_Price_List_2026-12-03.xlsx');
  });
});
