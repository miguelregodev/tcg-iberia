'use client';

import { useCallback, useEffect, useState } from 'react';

interface Preference {
  marketingEmailsEnabled: boolean;
  marketingSubscribedAt: string | null;
  marketingUnsubscribedAt: string | null;
  marketingChangedAt: string | null;
  marketingChangeSource: string | null;
  nextCursor: string | null;
  marketingPreferences: Array<{ id: string; enabled: boolean; createdAt: string; source: string;
    actor: string; reason: string; legalBasis: string | null }>;
}

interface B2bMarketingPreferenceProps { customerId: string }

const date = (value: string | null) => value ? new Date(value).toLocaleString('es-ES') : 'Sin registro';

export function B2bMarketingPreference({ customerId }: B2bMarketingPreferenceProps) {
  const [preference, setPreference] = useState<Preference | null>(null);
  const [reason, setReason] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const load = useCallback(async () => {
    const response = await fetch(`/api/admin/b2b/customers/${customerId}/marketing`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'No se pudieron cargar las preferencias.');
    setPreference(data);
  }, [customerId]);
  useEffect(() => { void load().catch((error: Error) => setMessage(error.message)); }, [load]);

  async function loadMore() {
    if (!preference?.nextCursor) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/b2b/customers/${customerId}/marketing?cursor=${encodeURIComponent(preference.nextCursor)}`);
      const data: Preference & { error?: string } = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo cargar el historial.');
      setPreference((previous) => previous ? { ...data,
        marketingPreferences: [...previous.marketingPreferences, ...data.marketingPreferences] } : data);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Error al cargar historial.'); }
    finally { setBusy(false); }
  }

  async function save() {
    if (!preference) return;
    if (!window.confirm(preference.marketingEmailsEnabled
      ? '¿Desactivar las comunicaciones comerciales?'
      : '¿Confirmas que existe un nuevo consentimiento explícito documentado, también si hubo una baja anterior?')) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(`/api/admin/b2b/customers/${customerId}/marketing`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !preference.marketingEmailsEnabled,
          legalBasis: consent ? 'EXPLICIT_CONSENT' : null, reason }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo actualizar la preferencia.');
      await load();
      setReason('');
      setConsent(false);
      setMessage('Preferencia comercial actualizada.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Error al actualizar la preferencia.');
    } finally { setBusy(false); }
  }

  return <section className="rounded-lg border border-gray-300 p-4 text-gray-900 space-y-3">
    <h3 className="font-semibold">Comunicaciones comerciales</h3>
    <p className="text-sm" role="status">{message}</p>
    {!preference ? <p>Cargando preferencias…</p> : <>
      <dl className="text-sm space-y-1">
        <div><dt className="inline font-semibold">Estado: </dt><dd className="inline">{preference.marketingEmailsEnabled ? 'Suscrito' : 'No suscrito'}</dd></div>
        <div><dt className="inline">Última alta: </dt><dd className="inline">{date(preference.marketingSubscribedAt)}</dd></div>
        <div><dt className="inline">Última baja: </dt><dd className="inline">{date(preference.marketingUnsubscribedAt)}</dd></div>
        <div><dt className="inline">Último cambio: </dt><dd className="inline">{date(preference.marketingChangedAt)} · {preference.marketingChangeSource || 'Sin registro'}</dd></div>
      </dl>
      <p className="text-xs">No afecta a los mensajes de pedidos, facturas, pagos ni cuenta. Una baja previa solo puede reactivarse con un nuevo consentimiento explícito verificable.</p>
      <label className="block text-sm" htmlFor={`marketing-reason-${customerId}`}>Motivo y referencia a la prueba de consentimiento</label>
      <textarea id={`marketing-reason-${customerId}`} rows={3} minLength={10} maxLength={2000}
        className="w-full border border-gray-400 rounded p-2 text-gray-900 bg-white focus:ring-2 focus:ring-red-600"
        value={reason} onChange={(e) => setReason(e.target.value)} />
      {!preference.marketingEmailsEnabled ? <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        He verificado el consentimiento explícito y he indicado su prueba en el motivo.
      </label> : null}
      <button type="button" onClick={() => void save()} disabled={busy || reason.trim().length < 10 || (!preference.marketingEmailsEnabled && !consent)}
        className="rounded bg-red-700 px-3 py-2 text-sm text-white disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-red-600">
        {busy ? 'Guardando…' : preference.marketingEmailsEnabled ? 'Dar de baja' : 'Activar con consentimiento'}
      </button>
      <details className="text-sm"><summary className="cursor-pointer">Historial de preferencias</summary>
        <ul className="space-y-2 mt-2">{preference.marketingPreferences.map((event) => <li key={event.id} className="border-t pt-2">
          {date(event.createdAt)} · {event.enabled ? 'Alta' : 'Baja'} · {event.source} · {event.actor}
          <p>{event.reason}{event.legalBasis ? ` · ${event.legalBasis}` : ''}</p>
        </li>)}</ul>
        {preference.nextCursor ? <button type="button" onClick={() => void loadMore()} disabled={busy}
          className="rounded border border-gray-400 px-3 py-2 mt-3 focus-visible:ring-2 focus-visible:ring-red-600">Cargar más cambios</button> : null}
      </details>
    </>}
  </section>;
}
