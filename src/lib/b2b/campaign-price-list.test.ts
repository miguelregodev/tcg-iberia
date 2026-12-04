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

  it('exports exactly two columns with canonical net prices and workbook formatting', async () => {
    const output = await buildCampaignPriceList([
      { name: 'Caja japonesa', b2bPrice: 121 },
      { name: 'Fundas', b2bPrice: 12.1 },
      { name: 'Sin tarifa', b2bPrice: null },
      { name: 'Inválido', b2bPrice: 0 },
    ], new Date('2026-12-03T10:00:00Z'));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(output.content).buffer);
    const sheet = workbook.getWorksheet('B2B')!;
    expect(sheet.columnCount).toBe(2);
    expect(sheet.getRow(1).values).toEqual([undefined, 'Product', 'B2B Price (excl. VAT)']);
    expect(sheet.getRow(2).values).toEqual([undefined, 'Caja japonesa', 100]);
    expect(sheet.getRow(3).values).toEqual([undefined, 'Fundas', 10]);
    expect(sheet.rowCount).toBe(3);
    expect(sheet.getCell('B2').type).toBe(ExcelJS.ValueType.Number);
    expect(sheet.getCell('B2').numFmt).toContain('0.00');
    expect(sheet.getCell('B2').numFmt).toContain('€');
    expect(sheet.getRow(1).font.bold).toBe(true);
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(sheet.autoFilter).toBe('A1:B3');
    expect(output.filename).toBe('TCG_Iberia_B2B_Price_List_2026-12-03.xlsx');
  });
});
