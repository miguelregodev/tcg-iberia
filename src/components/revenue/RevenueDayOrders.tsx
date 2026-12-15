'use client';

import Link from 'next/link';
import type { RevenueDayDetail } from '@/types';
import { formatRevenue, formatRevenueDateTime } from '@/lib/revenue/presentation';
import { B2B_DOCUMENT_STATUS_LABEL, B2B_DOCUMENT_TYPE_LABEL } from '@/lib/b2b/order-status';
import { btnSecondary } from '@/components/b2b-orders/B2bOrderUi';

interface RevenueDayOrdersProps {
  detail: RevenueDayDetail;
  onPage: (page: number) => void;
}

export function RevenueDayOrders({ detail, onPage }: RevenueDayOrdersProps) {
  return (
    <>
      <p className="mb-4 text-lg text-text-primary">
        <strong>{formatRevenue(detail.total.revenueCents)}</strong> · {detail.total.orderCount} pedidos pagados
      </p>
      {detail.total.estimatedDateOrderCount > 0 ? (
        <p role="status" className="mb-4 text-sm text-warning">
          {detail.total.estimatedDateOrderCount} pedidos sin fecha de pago: se usa su fecha de creación.
        </p>
      ) : null}
      {detail.total.orderCount === 0 ? (
        <p role="status" className="text-text-secondary">No hay pedidos pagados para este día y canal.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-text-primary">
              <caption className="sr-only">Pedidos que contribuyen a los ingresos del día seleccionado</caption>
              <thead className="text-xs text-text-secondary">
                <tr>
                  {['Pedido', 'Canal', 'Cliente', 'Creación', 'Pago / atribución', 'Estado de pago', 'Total', 'Factura'].map((heading) => (
                    <th key={heading} scope="col" className="p-3">{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-dark-border">
                {detail.orders.map((order) => (
                  <tr key={`${order.channel}-${order.id}`}>
                    <th scope="row" className="p-3 font-medium">
                      <Link href={order.href} className="text-premium-gold underline focus-visible:outline focus-visible:outline-2">
                        {order.orderNumber}
                      </Link>
                    </th>
                    <td className="p-3">{order.channel}</td>
                    <td className="p-3">{order.customer}</td>
                    <td className="p-3 whitespace-nowrap">{formatRevenueDateTime(order.createdAt)}</td>
                    <td className="p-3 whitespace-nowrap">
                      {formatRevenueDateTime(order.revenueAt)}{order.estimatedDate ? ' (estimada)' : ''}
                    </td>
                    <td className="p-3">Pagado (PAID)</td>
                    <td className="p-3 whitespace-nowrap">{formatRevenue(order.revenueCents)}</td>
                    <td className="p-3">
                      {order.channel === 'B2C' ? 'No disponible en B2C' : order.invoices.length === 0 ? 'Sin factura' : (
                        <ul className="space-y-2">
                          {order.invoices.map((invoice) => (
                            <li key={invoice.id}>
                              {invoice.status === 'ISSUED' ? (
                                <a
                                  href={`/api/admin/b2b/orders/${encodeURIComponent(order.id)}/documents/${encodeURIComponent(invoice.id)}`}
                                  target="_blank" rel="noopener noreferrer"
                                  className="text-premium-gold underline focus-visible:outline focus-visible:outline-2"
                                >
                                  {invoice.number}
                                </a>
                              ) : invoice.number}
                              <span className="block text-xs text-text-secondary">
                                {B2B_DOCUMENT_TYPE_LABEL[invoice.type]} · {B2B_DOCUMENT_STATUS_LABEL[invoice.status]}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <button type="button" className={btnSecondary} disabled={detail.page <= 1} onClick={() => onPage(detail.page - 1)}>Anterior</button>
            <span className="text-sm text-text-secondary">Página {detail.page} de {detail.totalPages}</span>
            <button type="button" className={btnSecondary} disabled={detail.page >= detail.totalPages} onClick={() => onPage(detail.page + 1)}>Siguiente</button>
          </div>
        </>
      )}
    </>
  );
}
