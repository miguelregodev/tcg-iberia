import ExcelJS from 'exceljs';
import { db } from '@/lib/db';
import { b2bNetPrice } from './company';

interface PriceListProduct {
  name: string;
  language?: string | null;
  type?: string | null;
  b2bPrice: { toString(): string } | number | null;
  b2bPriceNoShrink?: { toString(): string } | number | null;
}

export async function buildCampaignPriceList(products: PriceListProduct[], now = new Date()) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('B2B', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: 'Product', key: 'name', width: 65 },
    { header: 'Language', key: 'language', width: 18 },
    { header: 'Variant', key: 'variant', width: 18 },
    { header: 'B2B Price (excl. VAT)', key: 'price', width: 26 },
  ];
  for (const product of products) {
    const languages: Record<string, string> = { JAPANESE: 'Japanese', KOREAN: 'Korean', ENGLISH: 'English', SPANISH: 'Spanish', CHINESE: 'Chinese' };
    const language = product.type?.toLowerCase().includes('accesori') || !product.language || product.language === 'NONE' ? 'N/A' : languages[product.language] ?? product.language;
    for (const [variant, raw] of [['Sealed', product.b2bPrice], ['No Shrink', product.b2bPriceNoShrink]] as const) {
      if (raw == null) continue;
      const price = Number(raw.toString());
      if (!Number.isFinite(price) || price <= 0) continue;
      sheet.addRow({ name: product.name, language, variant, price: b2bNetPrice(price) });
    }
  }
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF111827' } };
  sheet.getColumn(4).numFmt = '#,##0.00 "€"';
  sheet.autoFilter = { from: 'A1', to: `D${sheet.rowCount}` };
  return {
    filename: `TCG_Iberia_B2B_Price_List_${now.toISOString().slice(0, 10)}.xlsx`,
    content: Buffer.from(await workbook.xlsx.writeBuffer()),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}

export async function generateCampaignPriceList() {
  // Same catalog rules as B2B ordering: only visible products with a wholesale price.
  const products = await db.product.findMany({
    where: { visible: true, OR: [{ b2bPrice: { gt: 0 } }, { b2bPriceNoShrink: { gt: 0 } }] },
    select: { name: true, language: true, type: true, b2bPrice: true, b2bPriceNoShrink: true },
    orderBy: { name: 'asc' },
  });
  return buildCampaignPriceList(products);
}
