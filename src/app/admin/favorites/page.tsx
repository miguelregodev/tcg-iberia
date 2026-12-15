import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { NotificationStatus } from '@prisma/client';
import { AdminNav } from '@/components/AdminNav';
import { verifyAdminSessionToken } from '@/lib/admin-auth';
import {
  listAdminSavedProducts,
  parseAdminSavedProductsFilter,
  type AdminSavedProductsFilter,
} from '@/lib/admin-saved-products';
import { captureServerError } from '@/lib/observability/sentry';

export const dynamic = 'force-dynamic';

const sections = [
  { value: 'favorites', label: 'Favoritos' },
  { value: 'alerts', label: 'Alertas de stock' },
] as const;
const channels = [
  { value: 'all', label: 'Todos' },
  { value: 'b2c', label: 'B2C' },
  { value: 'b2b', label: 'B2B' },
] as const;
const alertStatuses: Record<NotificationStatus, string> = {
  PENDING: 'Pendiente',
  SENDING: 'Enviando',
  SENT: 'Enviada',
  CANCELLED: 'Cancelada',
};
const dateFormat = new Intl.DateTimeFormat('es-ES', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Madrid',
});

function activityHref({ section, channel, page }: AdminSavedProductsFilter) {
  return `/admin/favorites?${new URLSearchParams({ section, channel, page: String(page) })}`;
}

function filterClass(active: boolean) {
  return `rounded-lg px-3 py-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-premium-gold ${
    active ? 'bg-premium-gold/15 text-premium-gold' : 'text-text-secondary hover:bg-dark-surfaceHover hover:text-text-primary'
  }`;
}

async function loadActivity(filter: AdminSavedProductsFilter) {
  try {
    return await listAdminSavedProducts(filter);
  } catch (error) {
    captureServerError({ error, module: 'admin_saved_products', extra: { ...filter } });
    return null;
  }
}

export default async function AdminFavoritesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const store = await cookies();
  if (!verifyAdminSessionToken(store.get('tcg_admin_auth')?.value, process.env.ADMIN_PASSWORD)) {
    redirect('/admin/login');
  }

  const filter = parseAdminSavedProductsFilter(await searchParams);
  const result = await loadActivity(filter);
  const isAlerts = filter.section === 'alerts';

  return (
    <div className="min-h-screen bg-dark-bg">
      <AdminNav />
      <div className="container-custom px-4 py-8">
        <h1 className="text-2xl font-bold text-text-primary">Favoritos y alertas de stock</h1>
        <p className="mt-1 text-sm text-text-secondary">
          Consulta qué productos han guardado los clientes y quién ha solicitado un aviso de reposición.
        </p>

        <section className="card mt-6 space-y-4">
          <nav aria-label="Tipo de registro" className="flex flex-wrap gap-2">
            {sections.map(({ value, label }) => (
              <Link
                key={value}
                href={activityHref({ ...filter, section: value, page: 1 })}
                prefetch={false}
                aria-current={filter.section === value ? 'page' : undefined}
                className={filterClass(filter.section === value)}
              >
                {label}
              </Link>
            ))}
          </nav>
          <nav aria-label="Tipo de cliente" className="flex flex-wrap gap-2">
            {channels.map(({ value, label }) => (
              <Link
                key={value}
                href={activityHref({ ...filter, channel: value, page: 1 })}
                prefetch={false}
                aria-current={filter.channel === value ? 'page' : undefined}
                className={filterClass(filter.channel === value)}
              >
                {label}
              </Link>
            ))}
          </nav>

          {!result ? (
            <p role="alert" className="rounded-lg border border-danger/30 bg-danger-bg p-4 text-sm text-danger">
              No se pudieron cargar los registros. Vuelve a intentarlo.
            </p>
          ) : result.entries.length === 0 ? (
            <p className="py-6 text-sm text-text-secondary">No hay registros en esta página.</p>
          ) : (
            <div
              className="ph-no-capture overflow-x-auto focus-visible:ring-2 focus-visible:ring-premium-gold"
              data-sentry-block
              role="region"
              aria-label={isAlerts ? 'Alertas de stock' : 'Productos guardados en favoritos'}
              tabIndex={0}
            >
              <table className="w-full text-left text-sm">
                <caption className="sr-only">{isAlerts ? 'Alertas de stock' : 'Productos guardados en favoritos'}</caption>
                <thead className="border-b border-dark-border text-text-secondary">
                  <tr>
                    <th scope="col" className="px-3 py-3">Producto</th>
                    <th scope="col" className="px-3 py-3">Cliente</th>
                    <th scope="col" className="px-3 py-3">Tipo</th>
                    <th scope="col" className="px-3 py-3">
                      {isAlerts ? 'Alerta creada' : 'Añadido a favoritos'}
                    </th>
                    {isAlerts && <th scope="col" className="px-3 py-3">Estado</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-dark-border text-text-primary">
                  {result.entries.map((entry) => (
                    <tr key={`${entry.customerType}:${entry.sourceId}:${entry.productId}`}>
                      <td className="px-3 py-3">
                        <p className="font-medium">{entry.productName}</p>
                        <p className="break-all text-xs text-text-secondary">{entry.productSlug}</p>
                      </td>
                      <td className="px-3 py-3">
                        {entry.companyName && <p className="font-medium">{entry.companyName}</p>}
                        {entry.customerName && <p>{entry.customerName}</p>}
                        <p className="break-all text-text-secondary">{entry.email}</p>
                      </td>
                      <td className="px-3 py-3">
                        <span className="font-medium">{entry.customerType}</span>
                        {!entry.hasAccount && <p className="text-xs text-text-secondary">Sin cuenta vinculada</p>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <time dateTime={entry.createdAt.toISOString()}>{dateFormat.format(entry.createdAt)}</time>
                      </td>
                      {isAlerts && <td className="px-3 py-3">{entry.status && alertStatuses[entry.status]}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {result && (filter.page > 1 || result.hasNextPage) && (
            <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-3 border-t border-dark-border pt-4">
              <span className="text-sm text-text-secondary">Página {filter.page}</span>
              <div className="flex gap-2">
                {filter.page > 1 && (
                  <Link prefetch={false} href={activityHref({ ...filter, page: filter.page - 1 })} className="btn btn-secondary text-sm">
                    Anterior
                  </Link>
                )}
                {result.hasNextPage && (
                  <Link prefetch={false} href={activityHref({ ...filter, page: filter.page + 1 })} className="btn btn-secondary text-sm">
                    Siguiente
                  </Link>
                )}
              </div>
            </nav>
          )}
        </section>
      </div>
    </div>
  );
}
