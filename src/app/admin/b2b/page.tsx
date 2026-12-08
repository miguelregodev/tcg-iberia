'use client';

/**
 * Admin B2B management page.
 *
 * Three tabs:
 *   1. Solicitudes  → pending / approved / rejected requests
 *                      · Review form (edit collected documentation)
 *                      · Approve / Reject actions
 *   2. Clientes     → approved customers
 *                      · Filter by status + free-text search
 *                      · Edit / Enable / Disable / Delete / Resend activation
 *   3. Pedidos      → B2B order management (src/components/b2b-orders/)
 *
 * All API calls go through `/api/admin/b2b/**` which are gated by the
 * existing `tcg_admin_auth` cookie — this page inherits admin auth from the
 * shared AdminNav layout convention.
 */

import { useCallback, useEffect, useState } from 'react';
import { AdminNav } from '@/components/AdminNav';
import { AdminB2bOrdersPanel } from '@/components/b2b-orders/AdminB2bOrdersPanel';
import dynamic from 'next/dynamic';
import { B2bMarketingPreference } from '@/components/B2bMarketingPreference';

const AdminB2bCampaigns = dynamic(() => import('@/components/AdminB2bCampaigns').then((mod) => mod.AdminB2bCampaigns));

// ── Types ───────────────────────────────────────────────────────────────────

type B2bRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
type B2bCustomerStatus = 'PENDING' | 'ACTIVE' | 'DISABLED';
type B2bActivity =
  | 'ONLINE_STORE'
  | 'VENDING_MACHINE'
  | 'PHYSICAL_STORE'
  | 'DISTRIBUTOR'
  | 'OTHER';

interface B2bRequest {
  id: string;
  email: string;
  status: B2bRequestStatus;
  companyName: string | null;
  vatNumber: string | null;
  modelo036Verified: boolean;
  equivalenceSurcharge: boolean;
  activity: B2bActivity | null;
  activityOther: string | null;
  shippingAddress: string | null;
  billingAddress: string | null;
  contactName: string | null;
  nationalId: string | null;
  phone: string | null;
  website: string | null;
  estimatedVolume: string | null;
  preferredLanguages: string | null;
  notes: string | null;
  reviewedAt: string | null;
  reviewedByEmail: string | null;
  rejectionReason: string | null;
  customerId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface B2bCustomer {
  id: string;
  marketingEmailsEnabled: boolean;
  email: string;
  status: B2bCustomerStatus;
  companyName: string;
  vatNumber: string;
  equivalenceSurcharge: boolean;
  activity: B2bActivity;
  activityOther: string | null;
  shippingAddress: string;
  billingAddress: string | null;
  contactName: string;
  nationalId: string | null;
  phone: string;
  website: string | null;
  estimatedVolume: string | null;
  preferredLanguages: string | null;
  notes: string | null;
  lastLoginAt: string | null;
  disabledAt: string | null;
  activatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface Notification {
  id: number;
  type: 'success' | 'error';
  message: string;
}

// ── Constants ───────────────────────────────────────────────────────────────

const ACTIVITY_OPTIONS: Array<{ value: B2bActivity; label: string }> = [
  { value: 'ONLINE_STORE', label: 'Tienda online' },
  { value: 'VENDING_MACHINE', label: 'Vending' },
  { value: 'PHYSICAL_STORE', label: 'Tienda física' },
  { value: 'DISTRIBUTOR', label: 'Distribuidor' },
  { value: 'OTHER', label: 'Otro' },
];

const REQUEST_STATUS_LABEL: Record<B2bRequestStatus, string> = {
  PENDING: 'Pendiente',
  APPROVED: 'Aprobada',
  REJECTED: 'Rechazada',
};

const REQUEST_STATUS_BADGE: Record<B2bRequestStatus, string> = {
  PENDING: 'bg-warning-bg text-warning',
  APPROVED: 'bg-success-bg text-success',
  REJECTED: 'bg-dark-surfaceHover text-text-secondary',
};

const CUSTOMER_STATUS_LABEL: Record<B2bCustomerStatus, string> = {
  PENDING: 'Pendiente de activación',
  ACTIVE: 'Activo',
  DISABLED: 'Desactivado',
};

const CUSTOMER_STATUS_BADGE: Record<B2bCustomerStatus, string> = {
  PENDING: 'bg-warning-bg text-warning',
  ACTIVE: 'bg-success-bg text-success',
  DISABLED: 'bg-dark-surfaceHover text-text-secondary',
};

const inputClass =
  'w-full bg-dark-surface border border-dark-border rounded-lg px-3.5 py-2.5 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:ring-2 focus:ring-premium-gold focus:border-premium-gold transition-colors disabled:bg-dark-bg disabled:text-text-muted';

// ── Utilities ───────────────────────────────────────────────────────────────

const dateFmt = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  try {
    return dateFmt.format(new Date(iso));
  } catch {
    return '—';
  }
}

// ── Page ────────────────────────────────────────────────────────────────────

export default function AdminB2bPage() {
  const [tab, setTab] = useState<'requests' | 'customers' | 'orders' | 'campaigns'>('requests');
  const [campaignsVisited, setCampaignsVisited] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'orders' || params.has('orderId')) setTab('orders');
  }, []);

  const pushNotification = useCallback((type: 'success' | 'error', message: string) => {
    const id = Date.now() + Math.random();
    setNotifications((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setNotifications((prev) => prev.filter((n) => n.id !== id));
    }, 4000);
  }, []);

  return (
    <div className="min-h-screen bg-dark-bg">
      <AdminNav />

      {/* Notifications */}
      <div className="fixed top-20 right-4 z-40 space-y-2 max-w-sm">
        {notifications.map((n) => (
          <div
            key={n.id}
            className={`px-4 py-3 rounded-lg shadow-lg text-sm font-medium ${
              n.type === 'success'
                ? 'bg-success text-dark-bg'
                : 'bg-danger text-dark-bg'
            }`}
          >
            {n.message}
          </div>
        ))}
      </div>

      <div className="container-custom px-4 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-text-primary">B2B</h1>
          <p className="text-sm text-text-secondary mt-1">
            Gestiona las solicitudes de cuenta mayorista y los clientes activos.
          </p>
        </div>

        <div className="mb-6 flex flex-wrap border-b border-dark-border">
          {(['requests', 'customers', 'orders', 'campaigns'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => { if (t === 'campaigns') setCampaignsVisited(true); setTab(t); }}
              className={`px-4 py-2.5 -mb-px border-b-2 text-sm font-medium transition-colors ${
                tab === t
                  ? 'border-premium-gold text-premium-gold'
                  : 'border-transparent text-text-muted hover:text-text-secondary'
              }`}
            >
              {t === 'requests'
                ? 'Solicitudes'
                : t === 'customers'
                  ? 'Clientes'
                  : t === 'orders' ? 'Pedidos' : 'Campañas B2B'}
            </button>
          ))}
        </div>

        {tab === 'requests' ? (
          <RequestsTab notify={pushNotification} />
        ) : tab === 'customers' ? (
          <CustomersTab notify={pushNotification} />
        ) : tab === 'orders' ? (
          <AdminB2bOrdersPanel notify={pushNotification} />
        ) : null}
        {campaignsVisited ? <div hidden={tab !== 'campaigns'}><AdminB2bCampaigns /></div> : null}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Requests Tab
// ─────────────────────────────────────────────────────────────────────────────

function RequestsTab({
  notify,
}: {
  notify: (type: 'success' | 'error', message: string) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | B2bRequestStatus>('PENDING');
  const [requests, setRequests] = useState<B2bRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [reviewing, setReviewing] = useState<B2bRequest | null>(null);

  const fetchRequests = useCallback(async () => {
    setLoading(true);
    try {
      const url =
        statusFilter === 'ALL'
          ? '/api/admin/b2b/requests'
          : `/api/admin/b2b/requests?status=${statusFilter}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('load');
      const data = (await res.json()) as { requests: B2bRequest[] };
      setRequests(data.requests ?? []);
    } catch {
      notify('error', 'No se pudieron cargar las solicitudes.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, notify]);

  useEffect(() => {
    void fetchRequests();
  }, [fetchRequests]);

  return (
    <>
      <div className="bg-dark-surface border border-dark-border rounded-2xl shadow-sm">
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-dark-border">
          <label className="text-sm text-text-secondary">Estado:</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | B2bRequestStatus)}
            className="rounded-lg border border-dark-border px-3 py-2 text-sm bg-dark-bg text-text-primary focus:outline-none focus:ring-2 focus:ring-premium-gold"
          >
            <option value="ALL">Todas</option>
            <option value="PENDING">Pendientes</option>
            <option value="APPROVED">Aprobadas</option>
            <option value="REJECTED">Rechazadas</option>
          </select>
          <span className="ml-auto text-xs text-text-muted">
            {requests.length} solicitudes
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-dark-bgSecondary text-xs uppercase tracking-wider text-text-muted">
              <tr>
                <th className="px-4 py-3 text-left">Email</th>
                <th className="px-4 py-3 text-left">Empresa</th>
                <th className="px-4 py-3 text-left">Fecha</th>
                <th className="px-4 py-3 text-left">Estado</th>
                <th className="px-4 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-border">
              {loading && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-text-muted">
                    Cargando…
                  </td>
                </tr>
              )}
              {!loading && requests.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-text-muted">
                    No hay solicitudes para este filtro.
                  </td>
                </tr>
              )}
              {!loading &&
                requests.map((r) => (
                  <tr key={r.id} className="hover:bg-dark-surfaceHover">
                    <td className="px-4 py-3 font-medium text-text-primary">{r.email}</td>
                    <td className="px-4 py-3 text-text-secondary">{r.companyName ?? '—'}</td>
                    <td className="px-4 py-3 text-text-muted whitespace-nowrap">
                      {formatDate(r.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${
                          REQUEST_STATUS_BADGE[r.status]
                        }`}
                      >
                        {REQUEST_STATUS_LABEL[r.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setReviewing(r)}
                        className="text-xs font-medium px-3 py-1.5 rounded-lg bg-dark-surfaceHover text-text-primary hover:bg-dark-borderStrong"
                      >
                        Revisar
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {reviewing && (
        <RequestReviewModal
          request={reviewing}
          onClose={() => setReviewing(null)}
          onChanged={() => {
            setReviewing(null);
            void fetchRequests();
          }}
          notify={notify}
        />
      )}
    </>
  );
}

// ── Request review modal ────────────────────────────────────────────────────

interface B2bClientForm {
  companyName: string;
  vatNumber: string;
  modelo036Verified: boolean;
  equivalenceSurcharge: boolean;
  activity: B2bActivity | '';
  activityOther: string;
  shippingAddress: string;
  billingAddress: string;
  contactName: string;
  nationalId: string;
  phone: string;
  website: string;
  estimatedVolume: string;
  preferredLanguages: string;
  notes: string;
}

const EMPTY_B2B_CLIENT_FORM: B2bClientForm = {
  companyName: '',
  vatNumber: '',
  modelo036Verified: false,
  equivalenceSurcharge: false,
  activity: '',
  activityOther: '',
  shippingAddress: '',
  billingAddress: '',
  contactName: '',
  nationalId: '',
  phone: '',
  website: '',
  estimatedVolume: '',
  preferredLanguages: '',
  notes: '',
};

function RequestReviewModal({
  request,
  onClose,
  onChanged,
  notify,
}: {
  request: B2bRequest;
  onClose: () => void;
  onChanged: () => void;
  notify: (type: 'success' | 'error', message: string) => void;
}) {
  const readOnly = request.status !== 'PENDING';
  const [form, setForm] = useState<B2bClientForm>({
    companyName: request.companyName ?? '',
    vatNumber: request.vatNumber ?? '',
    modelo036Verified: request.modelo036Verified,
    equivalenceSurcharge: request.equivalenceSurcharge,
    activity: (request.activity ?? '') as B2bActivity | '',
    activityOther: request.activityOther ?? '',
    shippingAddress: request.shippingAddress ?? '',
    billingAddress: request.billingAddress ?? '',
    contactName: request.contactName ?? '',
    nationalId: request.nationalId ?? '',
    phone: request.phone ?? '',
    website: request.website ?? '',
    estimatedVolume: request.estimatedVolume ?? '',
    preferredLanguages: request.preferredLanguages ?? '',
    notes: request.notes ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/b2b/requests/${request.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? 'save');
      }
      notify('success', 'Cambios guardados.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Error al guardar.');
    } finally {
      setSaving(false);
    }
  };

  const approve = async () => {
    if (!window.confirm('¿Aprobar esta solicitud y crear el cliente B2B?')) return;
    setApproving(true);
    // Save any pending edits first so the approval uses the latest data.
    await save();
    try {
      const res = await fetch(`/api/admin/b2b/requests/${request.id}/approve`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'No se pudo aprobar la solicitud.');
      if (data.emailSent) {
        notify('success', 'Solicitud aprobada. Se ha enviado el email de activación.');
      } else {
        notify('error', 'Solicitud aprobada, pero no se pudo enviar el email. Reenvía el enlace desde Clientes.');
      }
      onChanged();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Error.');
    } finally {
      setApproving(false);
    }
  };

  const reject = async () => {
    if (!window.confirm('¿Rechazar esta solicitud?')) return;
    setRejecting(true);
    try {
      const res = await fetch(`/api/admin/b2b/requests/${request.id}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: rejectionReason.trim() || undefined }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? 'reject');
      }
      notify('success', 'Solicitud rechazada.');
      onChanged();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Error.');
    } finally {
      setRejecting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 px-4 py-8 animate-fadeIn"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="relative w-full max-w-3xl bg-dark-surface rounded-2xl shadow-2xl animate-slideUp">
        <div className="flex items-center justify-between px-6 py-4 border-b border-dark-border">
          <div>
            <h2 className="text-lg font-bold text-text-primary">Revisar solicitud</h2>
            <p className="text-xs text-text-secondary mt-0.5">
              <span className="font-medium text-text-primary">{request.email}</span> ·{' '}
              {formatDate(request.createdAt)} ·{' '}
              <span className={`px-1.5 py-0.5 rounded ${REQUEST_STATUS_BADGE[request.status]}`}>
                {REQUEST_STATUS_LABEL[request.status]}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-text-muted hover:text-text-primary text-2xl leading-none"
            aria-label="Cerrar"
          >
            ×
          </button>
        </div>

        <div className="px-6 py-6 space-y-4">
          <B2bClientFormFields form={form} setForm={setForm} readOnly={readOnly} />

          {request.status === 'REJECTED' && request.rejectionReason && (
            <div className="rounded-lg bg-dark-surfaceHover border border-dark-border p-4 text-sm text-text-secondary">
              <div className="font-semibold text-gray-700 mb-1">Motivo del rechazo:</div>
              <div className="text-gray-600 whitespace-pre-wrap">{request.rejectionReason}</div>
            </div>
          )}

          {!readOnly && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900">
              <div className="font-semibold mb-1">Antes de aprobar</div>
              Asegúrate de haber verificado el Modelo 036 y de que todos los datos son correctos. Una vez aprobada, se creará el cliente y se enviará automáticamente el email de activación.
            </div>
          )}
        </div>

        {!readOnly && (
          <div className="px-6 py-4 border-t border-gray-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[280px]">
              <input
                type="text"
                placeholder="Motivo del rechazo (opcional)"
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                className={inputClass}
              />
              <button
                type="button"
                onClick={reject}
                disabled={rejecting || approving}
                className="whitespace-nowrap px-4 py-2.5 rounded-lg border border-dark-border text-text-primary text-sm font-medium hover:bg-dark-surfaceHover disabled:opacity-50"
              >
                {rejecting ? 'Rechazando…' : 'Rechazar'}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={save}
                disabled={saving || approving || rejecting}
                className="px-4 py-2.5 rounded-lg border border-dark-border text-text-primary text-sm font-medium hover:bg-dark-surfaceHover disabled:opacity-50"
              >
                {saving ? 'Guardando…' : 'Guardar cambios'}
              </button>
              <button
                type="button"
                onClick={approve}
                disabled={approving || rejecting}
                className="px-4 py-2.5 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50"
              >
                {approving ? 'Aprobando…' : 'Aprobar y crear cliente'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Customers Tab
// ─────────────────────────────────────────────────────────────────────────────

function CustomersTab({
  notify,
}: {
  notify: (type: 'success' | 'error', message: string) => void;
}) {
  const [customers, setCustomers] = useState<B2bCustomer[]>([]);
  const [loading, setLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | B2bCustomerStatus>('ALL');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<B2bCustomer | null>(null);
  const [creating, setCreating] = useState(false);

  const fetchCustomers = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (query.trim()) params.set('q', query.trim());
      const res = await fetch(
        `/api/admin/b2b/customers${params.size ? `?${params.toString()}` : ''}`,
        { cache: 'no-store' }
      );
      if (!res.ok) throw new Error('load');
      const data = (await res.json()) as { customers: B2bCustomer[] };
      setCustomers(data.customers ?? []);
    } catch {
      notify('error', 'No se pudieron cargar los clientes.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, query, notify]);

  useEffect(() => {
    void fetchCustomers();
  }, [fetchCustomers]);

  const handleEnable = useCallback(
    async (c: B2bCustomer) => {
      const res = await fetch(`/api/admin/b2b/customers/${c.id}/enable`, { method: 'POST' });
      if (!res.ok) {
        notify('error', 'No se pudo activar.');
        return;
      }
      notify('success', 'Cliente activado.');
      void fetchCustomers();
    },
    [fetchCustomers, notify]
  );

  const handleDisable = useCallback(
    async (c: B2bCustomer) => {
      if (!window.confirm(`¿Desactivar a "${c.companyName}"?`)) return;
      const res = await fetch(`/api/admin/b2b/customers/${c.id}/disable`, { method: 'POST' });
      if (!res.ok) {
        notify('error', 'No se pudo desactivar.');
        return;
      }
      notify('success', 'Cliente desactivado.');
      void fetchCustomers();
    },
    [fetchCustomers, notify]
  );

  const handleDelete = useCallback(
    async (c: B2bCustomer) => {
      if (
        !window.confirm(
          `¿Eliminar permanentemente el cliente "${c.companyName}"? Esta acción no se puede deshacer.`
        )
      )
        return;
      const res = await fetch(`/api/admin/b2b/customers/${c.id}`, { method: 'DELETE' });
      if (!res.ok) {
        notify('error', 'No se pudo eliminar.');
        return;
      }
      notify('success', 'Cliente eliminado.');
      void fetchCustomers();
    },
    [fetchCustomers, notify]
  );

  const handleResend = useCallback(
    async (c: B2bCustomer) => {
      const res = await fetch(`/api/admin/b2b/customers/${c.id}/resend-activation`, {
        method: 'POST',
      });
      if (!res.ok) {
        notify('error', 'No se pudo reenviar el enlace.');
        return;
      }
      notify('success', 'Enlace de activación reenviado por email.');
    },
    [notify]
  );

  return (
    <>
      <div className="bg-dark-surface border border-dark-border rounded-2xl shadow-sm">
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-dark-border">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar empresa, email, CIF…"
            className="flex-1 min-w-[220px] rounded-lg border border-dark-border px-3 py-2 text-sm bg-dark-bg text-text-primary placeholder-text-muted focus:outline-none focus:ring-2 focus:ring-premium-gold"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | B2bCustomerStatus)}
            className="rounded-lg border border-dark-border px-3 py-2 text-sm bg-dark-bg text-text-primary focus:outline-none focus:ring-2 focus:ring-premium-gold"
          >
            <option value="ALL">Todos los estados</option>
            <option value="PENDING">Pendiente</option>
            <option value="ACTIVE">Activo</option>
            <option value="DISABLED">Desactivado</option>
          </select>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="px-4 py-2 rounded-lg bg-premium-gold text-dark-bg text-sm font-semibold hover:opacity-90"
          >
            Nuevo cliente
          </button>
          <span className="ml-auto text-xs text-text-muted">
            {customers.length} clientes
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-dark-bgSecondary text-xs uppercase tracking-wider text-text-muted">
              <tr>
                <th className="px-4 py-3 text-left">Empresa</th>
                <th className="px-4 py-3 text-left">Contacto</th>
                <th className="px-4 py-3 text-left">Email</th>
                <th className="px-4 py-3 text-left">NIF/CIF</th>
                <th className="px-4 py-3 text-left">Estado</th>
                <th className="px-4 py-3 text-left">Creado</th>
                <th className="px-4 py-3 text-left">Último acceso</th>
                <th className="px-4 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dark-border">
              {loading && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-text-muted">
                    Cargando…
                  </td>
                </tr>
              )}
              {!loading && customers.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-text-muted">
                    Sin clientes.
                  </td>
                </tr>
              )}
              {!loading &&
                customers.map((c) => (
                  <tr key={c.id} className="hover:bg-dark-surfaceHover">
                    <td className="px-4 py-3 font-medium text-text-primary">
                      <div className="max-w-[220px] truncate" title={c.companyName}>
                        {c.companyName}
                      </div>
                      <p className="text-xs text-text-secondary">Email comercial: {c.marketingEmailsEnabled ? 'Suscrito' : 'No suscrito'}</p>
                    </td>
                    <td className="px-4 py-3 text-text-secondary">{c.contactName}</td>
                    <td className="px-4 py-3 text-text-secondary">{c.email}</td>
                    <td className="px-4 py-3 text-text-secondary font-mono text-xs">{c.vatNumber}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${
                          CUSTOMER_STATUS_BADGE[c.status]
                        }`}
                      >
                        {CUSTOMER_STATUS_LABEL[c.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-text-muted whitespace-nowrap">
                      {formatDate(c.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-text-muted whitespace-nowrap">
                      {formatDate(c.lastLoginAt)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setEditing(c)}
                          className="px-2.5 py-1 rounded text-xs font-medium text-text-primary hover:bg-dark-surfaceHover"
                        >
                          Editar
                        </button>
                        {c.status === 'DISABLED' ? (
                          <button
                            type="button"
                            onClick={() => handleEnable(c)}
                            className="px-2.5 py-1 rounded text-xs font-medium text-success hover:bg-success-bg"
                          >
                            Activar
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDisable(c)}
                            className="px-2.5 py-1 rounded text-xs font-medium text-warning hover:bg-warning-bg"
                          >
                            Desactivar
                          </button>
                        )}
                        {c.status === 'PENDING' && (
                          <button
                            type="button"
                            onClick={() => handleResend(c)}
                            className="px-2.5 py-1 rounded text-xs font-medium text-premium-gold hover:bg-dark-surfaceHover"
                          >
                            Reenviar activación
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(c)}
                          className="px-2.5 py-1 rounded text-xs font-medium text-danger hover:bg-danger-bg"
                        >
                          Eliminar
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>

      {creating && (
        <CustomerCreateModal
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            void fetchCustomers();
          }}
          notify={notify}
        />
      )}

      {editing && (
        <CustomerEditModal
          customer={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void fetchCustomers();
          }}
          notify={notify}
        />
      )}
    </>
  );
}

function CustomerEditModal({
  customer,
  onClose,
  onSaved,
  notify,
}: {
  customer: B2bCustomer;
  onClose: () => void;
  onSaved: () => void;
  notify: (type: 'success' | 'error', message: string) => void;
}) {
  const [form, setForm] = useState({
    companyName: customer.companyName,
    vatNumber: customer.vatNumber,
    equivalenceSurcharge: customer.equivalenceSurcharge,
    activity: customer.activity,
    activityOther: customer.activityOther ?? '',
    shippingAddress: customer.shippingAddress,
    billingAddress: customer.billingAddress ?? '',
    contactName: customer.contactName,
    nationalId: customer.nationalId ?? '',
    phone: customer.phone,
    website: customer.website ?? '',
    estimatedVolume: customer.estimatedVolume ?? '',
    preferredLanguages: customer.preferredLanguages ?? '',
    notes: customer.notes ?? '',
  });
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/admin/b2b/customers/${customer.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? 'save');
      }
      notify('success', 'Cliente actualizado.');
      onSaved();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Error.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 px-4 py-8 animate-fadeIn">
      <div className="relative w-full max-w-2xl bg-white rounded-2xl shadow-2xl animate-slideUp">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <div>
            <h2 className="text-lg font-bold text-gray-900">Editar cliente B2B</h2>
            <p className="text-xs text-gray-500 mt-0.5">{customer.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-2xl leading-none"
            aria-label="Cerrar"
          >
            ×
          </button>
        </div>
        <div className="px-6 py-6 space-y-4">
          <B2bMarketingPreference customerId={customer.id} />
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Razón social" required>
              <input
                type="text"
                className={inputClass}
                value={form.companyName}
                onChange={(e) => setForm((p) => ({ ...p, companyName: e.target.value }))}
              />
            </Field>
            <Field label="NIF / CIF" required>
              <input
                type="text"
                className={inputClass}
                value={form.vatNumber}
                onChange={(e) => setForm((p) => ({ ...p, vatNumber: e.target.value }))}
              />
            </Field>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <input
                id="customer-equivalence-surcharge"
                type="checkbox"
                checked={form.equivalenceSurcharge}
                onChange={(e) => setForm((p) => ({ ...p, equivalenceSurcharge: e.target.checked }))}
                aria-describedby="customer-equivalence-surcharge-help"
                className="h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-500"
              />
              <label htmlFor="customer-equivalence-surcharge" className="text-sm font-medium text-gray-700">
                Cliente en Recargo de Equivalencia
              </label>
            </div>
            <p id="customer-equivalence-surcharge-help" className="mt-1 ml-6 text-xs text-gray-500">
              Aplica un 5,2% adicional sobre la base imponible en los pedidos nuevos y aparece como concepto propio en la factura. Los pedidos ya creados no cambian.
            </p>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Actividad" required>
              <select
                className={inputClass}
                value={form.activity}
                onChange={(e) => setForm((p) => ({ ...p, activity: e.target.value as B2bActivity }))}
              >
                {ACTIVITY_OPTIONS.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </Field>
            {form.activity === 'OTHER' && (
              <Field label="Describe la actividad">
                <input
                  type="text"
                  className={inputClass}
                  value={form.activityOther}
                  onChange={(e) => setForm((p) => ({ ...p, activityOther: e.target.value }))}
                />
              </Field>
            )}
          </div>
          <Field label="Dirección de envío" required>
            <textarea
              rows={2}
              className={inputClass}
              value={form.shippingAddress}
              onChange={(e) => setForm((p) => ({ ...p, shippingAddress: e.target.value }))}
            />
          </Field>
          <Field label="Dirección de facturación">
            <textarea
              rows={2}
              className={inputClass}
              value={form.billingAddress}
              onChange={(e) => setForm((p) => ({ ...p, billingAddress: e.target.value }))}
            />
          </Field>
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Persona de contacto" required>
              <input
                type="text"
                className={inputClass}
                value={form.contactName}
                onChange={(e) => setForm((p) => ({ ...p, contactName: e.target.value }))}
              />
            </Field>
            <Field label="DNI/NIE/Pasaporte">
              <input
                type="text"
                className={inputClass}
                value={form.nationalId}
                onChange={(e) => setForm((p) => ({ ...p, nationalId: e.target.value }))}
              />
            </Field>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Teléfono" required>
              <input
                type="tel"
                className={inputClass}
                value={form.phone}
                onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
              />
            </Field>
            <Field label="Sitio web">
              <input
                type="url"
                className={inputClass}
                value={form.website}
                onChange={(e) => setForm((p) => ({ ...p, website: e.target.value }))}
              />
            </Field>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Volumen estimado">
              <input
                type="text"
                className={inputClass}
                value={form.estimatedVolume}
                onChange={(e) => setForm((p) => ({ ...p, estimatedVolume: e.target.value }))}
              />
            </Field>
            <Field label="Idiomas preferentes">
              <input
                type="text"
                className={inputClass}
                value={form.preferredLanguages}
                onChange={(e) =>
                  setForm((p) => ({ ...p, preferredLanguages: e.target.value }))
                }
              />
            </Field>
          </div>
          <Field label="Notas">
            <textarea
              rows={3}
              className={inputClass}
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
            />
          </Field>
        </div>
        <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-lg border border-dark-border text-text-primary text-sm font-medium hover:bg-dark-surfaceHover"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="px-4 py-2.5 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50"
          >
            {saving ? 'Guardando…' : 'Guardar cambios'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared B2B client form (review request + create client)
// ─────────────────────────────────────────────────────────────────────────────

function B2bClientFormFields({
  form,
  setForm,
  readOnly,
}: {
  form: B2bClientForm;
  setForm: React.Dispatch<React.SetStateAction<B2bClientForm>>;
  readOnly: boolean;
}) {
  const bind = <K extends keyof B2bClientForm>(field: K) => ({
    value: form[field] as string | boolean,
    onChange: (
      e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
    ) => {
      const value =
        e.target.type === 'checkbox'
          ? (e.target as HTMLInputElement).checked
          : e.target.value;
      setForm((p) => ({ ...p, [field]: value }));
    },
  });

  return (
    <>
      <div className="grid md:grid-cols-2 gap-4">
        <Field label="Razón social" required>
          <input
            type="text"
            className={inputClass}
            disabled={readOnly}
            {...(bind('companyName') as React.InputHTMLAttributes<HTMLInputElement>)}
          />
        </Field>
        <Field label="NIF / CIF / VAT" required>
          <input
            type="text"
            className={inputClass}
            disabled={readOnly}
            {...(bind('vatNumber') as React.InputHTMLAttributes<HTMLInputElement>)}
          />
        </Field>
      </div>

      <div className="flex items-center gap-2">
        <input
          id="modelo036"
          type="checkbox"
          checked={form.modelo036Verified}
          onChange={(e) => setForm((p) => ({ ...p, modelo036Verified: e.target.checked }))}
          disabled={readOnly}
          className="h-4 w-4 rounded border-dark-border text-premium-gold focus:ring-premium-gold"
        />
        <label htmlFor="modelo036" className="text-sm text-text-primary">
          Modelo 036 verificado
        </label>
      </div>

      <div>
        <div className="flex items-center gap-2">
          <input
            id="request-equivalence-surcharge"
            type="checkbox"
            checked={form.equivalenceSurcharge}
            onChange={(e) => setForm((p) => ({ ...p, equivalenceSurcharge: e.target.checked }))}
            disabled={readOnly}
            aria-describedby="request-equivalence-surcharge-help"
            className="h-4 w-4 rounded border-dark-border text-premium-gold focus:ring-premium-gold"
          />
          <label htmlFor="request-equivalence-surcharge" className="text-sm text-text-primary">
            Cliente en Recargo de Equivalencia
          </label>
        </div>
        <p id="request-equivalence-surcharge-help" className="mt-1 ml-6 text-xs text-text-secondary">
          Aplica un 5,2% adicional sobre la base imponible en los pedidos nuevos y aparece como concepto propio en la factura.
        </p>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Field label="Tipo de actividad" required>
          <select
            value={form.activity}
            onChange={(e) => setForm((p) => ({ ...p, activity: e.target.value as B2bActivity }))}
            disabled={readOnly}
            className={inputClass}
          >
            <option value="">— Selecciona —</option>
            {ACTIVITY_OPTIONS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
        {form.activity === 'OTHER' && (
          <Field label="Describe la actividad">
            <input
              type="text"
              className={inputClass}
              disabled={readOnly}
              {...(bind('activityOther') as React.InputHTMLAttributes<HTMLInputElement>)}
            />
          </Field>
        )}
      </div>

      <Field label="Dirección de envío" required>
        <textarea
          rows={2}
          className={inputClass}
          disabled={readOnly}
          {...(bind('shippingAddress') as React.TextareaHTMLAttributes<HTMLTextAreaElement>)}
        />
      </Field>

      <Field label="Dirección de facturación (si es distinta)">
        <textarea
          rows={2}
          className={inputClass}
          disabled={readOnly}
          {...(bind('billingAddress') as React.TextareaHTMLAttributes<HTMLTextAreaElement>)}
        />
      </Field>

      <div className="grid md:grid-cols-2 gap-4">
        <Field label="Persona de contacto" required>
          <input
            type="text"
            className={inputClass}
            disabled={readOnly}
            {...(bind('contactName') as React.InputHTMLAttributes<HTMLInputElement>)}
          />
        </Field>
        <Field label="DNI / NIE / Pasaporte">
          <input
            type="text"
            className={inputClass}
            disabled={readOnly}
            {...(bind('nationalId') as React.InputHTMLAttributes<HTMLInputElement>)}
          />
        </Field>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Field label="Teléfono" required>
          <input
            type="tel"
            className={inputClass}
            disabled={readOnly}
            {...(bind('phone') as React.InputHTMLAttributes<HTMLInputElement>)}
          />
        </Field>
        <Field label="Sitio web">
          <input
            type="url"
            className={inputClass}
            disabled={readOnly}
            {...(bind('website') as React.InputHTMLAttributes<HTMLInputElement>)}
          />
        </Field>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Field label="Volumen mensual estimado">
          <input
            type="text"
            className={inputClass}
            disabled={readOnly}
            {...(bind('estimatedVolume') as React.InputHTMLAttributes<HTMLInputElement>)}
          />
        </Field>
        <Field label="Idiomas preferentes">
          <input
            type="text"
            className={inputClass}
            disabled={readOnly}
            placeholder="Ej.: Japonés, Inglés"
            {...(bind('preferredLanguages') as React.InputHTMLAttributes<HTMLInputElement>)}
          />
        </Field>
      </div>

      <Field label="Notas adicionales">
        <textarea
          rows={3}
          className={inputClass}
          disabled={readOnly}
          {...(bind('notes') as React.TextareaHTMLAttributes<HTMLTextAreaElement>)}
        />
      </Field>
    </>
  );
}

function CustomerCreateModal({
  onClose,
  onCreated,
  notify,
}: {
  onClose: () => void;
  onCreated: () => void;
  notify: (type: 'success' | 'error', message: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [form, setForm] = useState<B2bClientForm>(EMPTY_B2B_CLIENT_FORM);
  const [saving, setSaving] = useState(false);

  const create = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/admin/b2b/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'No se pudo crear el cliente.');
      if (data.emailSent) {
        notify('success', 'Cliente creado. Se ha enviado el email de activación.');
      } else {
        notify('error', 'Cliente creado, pero no se pudo enviar el email. Reenvía el enlace desde la lista.');
      }
      onCreated();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Error al crear el cliente.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 px-4 py-8 animate-fadeIn"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="relative w-full max-w-3xl bg-dark-surface rounded-2xl shadow-2xl animate-slideUp">
        <div className="flex items-center justify-between px-6 py-4 border-b border-dark-border">
          <div>
            <h2 className="text-lg font-bold text-text-primary">Nuevo cliente B2B</h2>
            <p className="text-xs text-text-secondary mt-0.5">
              Se creará el cliente en estado pendiente y se enviará el email de activación.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-text-muted hover:text-text-primary text-2xl leading-none"
            aria-label="Cerrar"
          >
            ×
          </button>
        </div>

        <div className="px-6 py-6 space-y-4">
          <Field label="Email de acceso" required>
            <input
              type="email"
              className={inputClass}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>

          <B2bClientFormFields form={form} setForm={setForm} readOnly={saving} />
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2.5 rounded-lg border border-dark-border text-text-primary text-sm font-medium hover:bg-dark-surfaceHover disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={create}
            disabled={saving}
            className="px-4 py-2.5 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50"
          >
            {saving ? 'Creando…' : 'Crear cliente'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Field helper ────────────────────────────────────────────────────────────
function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      {children}
    </div>
  );
}
