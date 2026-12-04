import ExcelJS from 'exceljs';
import { db } from '@/lib/db';
import { b2bNetPrice } from './company';

interface PriceListProduct {
  name: string;
  b2bPrice: { toString(): string } | number | null;
}

export async function buildCampaignPriceList(products: PriceListProduct[], now = new Date()) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('B2B', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: 'Product', key: 'name', width: 65 },
    { header: 'B2B Price (excl. VAT)', key: 'price', width: 26 },
  ];
  for (const product of products) {
    if (product.b2bPrice === null) continue;
    const price = Number(product.b2bPrice.toString());
    if (!Number.isFinite(price) || price <= 0) continue;
    sheet.addRow({ name: product.name, price: b2bNetPrice(price) });
  }
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF111827' } };
  sheet.getColumn(2).numFmt = '#,##0.00 "€"';
  sheet.autoFilter = { from: 'A1', to: `B${sheet.rowCount}` };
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
    select: { name: true, b2bPrice: true },
    orderBy: { name: 'asc' },
  });
  return buildCampaignPriceList(products);
}
