// Only <p>, <br />, <strong> and <a href> survive sanitizeCampaignBody; the shared
// B2B email shell applies the typography, so the template sticks to those tags.

export const RESTOCK_CAMPAIGN_SUBJECT = 'Restock B2B: vuelven a estar disponibles los productos más demandados';

export function restockCampaignBody(appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || ''): string {
  const catalog = appUrl
    ? `<a href="${appUrl.replace(/\/+$/, '')}/b2b-catalog">catálogo B2B</a>`
    : 'catálogo B2B';
  return [
    '<p>Hola,</p>',
    '<p>¡Buenas noticias! Acabamos de recibir una <strong>nueva reposición de stock</strong> y algunas de las referencias más solicitadas por nuestros clientes mayoristas vuelven a estar disponibles.</p>',
    '<p>Debajo encontrarás la selección de productos repuestos. Las unidades son <strong>limitadas</strong> y los pedidos se asignan <strong>por orden de entrada</strong>, así que te recomendamos reservar cuanto antes para asegurar tu cupo.</p>',
    `<p>Puedes consultar precios mayoristas y disponibilidad, y realizar tu pedido directamente desde el ${catalog} o pulsando <strong>«Ver producto»</strong> en cualquiera de las referencias destacadas.</p>`,
    '<p>Si necesitas cantidades especiales o tienes cualquier duda, nuestro equipo comercial estará encantado de ayudarte.</p>',
    '<p>Un saludo,<br /><strong>Equipo comercial B2B · TCG Iberia</strong></p>',
  ].join('\n');
}
