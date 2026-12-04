import ExcelJS from 'exceljs';
import { db } from '@/lib/db';
import { getCategoryForProductType } from '@/lib/products/categories';
import { b2bNetPrice } from './company';

interface PriceListProduct {
  name: string;
  type: string | null;
  language: string | null;
  b2bPrice: { toString(): string } | number | null;
}

const LANGUAGE_LABELS: Record<string, string> = {
  ENGLISH: 'Inglés', JAPANESE: 'Japonés', KOREAN: 'Coreano', SPANISH: 'Español', CHINESE: 'Chino',
};

export async function buildCampaignPriceList(products: PriceListProduct[], now = new Date()) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('B2B', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: 'Product', key: 'name', width: 65 },
    { header: 'Language', key: 'language', width: 18 },
    { header: 'B2B Price (excl. VAT)', key: 'price', width: 26 },
  ];
  for (const product of products) {
    if (product.b2bPrice === null) continue;
    const price = Number(product.b2bPrice.toString());
    if (!Number.isFinite(price) || price <= 0) continue;
    const accessory = getCategoryForProductType(product.type)?.href === '/accesorios';
    sheet.addRow({
      name: product.name,
      language: accessory || !product.language ? 'N/A' : LANGUAGE_LABELS[product.language] ?? product.language,
      price: b2bNetPrice(price),
    });
  }
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF111827' } };
  sheet.getColumn(3).numFmt = '#,##0.00 "€"';
  sheet.autoFilter = { from: 'A1', to: `C${sheet.rowCount}` };
  return {
    filename: `TCG_Iberia_B2B_Price_List_${now.toISOString().slice(0, 10)}.xlsx`,
    content: Buffer.from(await workbook.xlsx.writeBuffer()),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
}

export async function generateCampaignPriceList() {
  // Same catalog rules as B2B ordering: only visible products with a wholesale price.
  const products = await db.product.findMany({
    where: { visible: true, b2bPrice: { gt: 0 } },
    select: { name: true, type: true, language: true, b2bPrice: true },
    orderBy: { name: 'asc' },
  });
  return buildCampaignPriceList(products);
}
