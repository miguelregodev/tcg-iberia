'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { SearchableSelect } from '@/components/b2b-orders/SearchableSelect';
import { RESTOCK_CAMPAIGN_SUBJECT, restockCampaignBody } from '@/lib/b2b/campaign-defaults';
import type { B2bCampaignProduct, B2bCampaignSummary } from '@/types';

interface Recipient { id: string; companyName: string; email: string }
interface History { id: string; subject: string; createdAt: string }
interface Preview { html: string; eligible: number; excluded: number }
interface BatchResult { busy: boolean; retryAfterMs?: number }
const input = 'w-full rounded-lg border border-dark-border bg-dark-surface p-3 text-text-primary focus:ring-2 focus:ring-premium-gold';
const button = 'rounded-lg border border-dark-border px-4 py-2 text-sm text-text-primary hover:bg-dark-surfaceHover focus-visible:ring-2 focus-visible:ring-premium-gold disabled:opacity-50';

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'No se pudo completar la operación.');
  return data;
}

export function AdminB2bCampaigns() {
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [excluded, setExcluded] = useState(0);
  const [history, setHistory] = useState<History[]>([]);
  const [pendingCampaigns, setPendingCampaigns] = useState<History[]>([]);
  const [subject, setSubject] = useState(RESTOCK_CAMPAIGN_SUBJECT);
  const [bodyHtml, setBodyHtml] = useState(() => restockCampaignBody());
  const [products, setProducts] = useState<B2bCampaignProduct[]>([]);
  const [matches, setMatches] = useState<B2bCampaignProduct[]>([]);
  const [query, setQuery] = useState('');
  const [attachPriceList, setAttachPriceList] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [summary, setSummary] = useState<B2bCampaignSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [productSearchStarted, setProductSearchStarted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const key = useRef<string | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const recipientOptions = useMemo(() => recipients.map((recipient) => ({
    value: recipient.id,
    label: recipient.companyName,
    keywords: recipient.email,
    data: recipient,
  })), [recipients]);
  const selectedProductOptions = useMemo(() => products.map((product) => ({
    value: product.id,
    label: product.name,
    data: product,
  })), [products]);
  const productOptions = useMemo(() => {
    const selectedIds = new Set(products.map((product) => product.id));
    return matches.map((product) => ({
      value: product.id,
      label: product.name,
      data: product,
      disabled: products.length >= 24 && !selectedIds.has(product.id),
    }));
  }, [matches, products]);

  useEffect(() => {
    let active = true;
    api<{ recipients: Recipient[]; excluded: number; campaigns: History[]; pendingCampaigns: History[] }>('/api/admin/b2b/campaigns')
      .then((data) => {
        if (!active) return;
        setRecipients(data.recipients); setSelected(data.recipients.map((c) => c.id));
        setExcluded(data.excluded); setHistory(data.campaigns); setPendingCampaigns(data.pendingCampaigns);
      })
      .catch((e: Error) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!productSearchStarted) return;
    const controller = new AbortController();
    const search = query.trim();
    setMatches([]);
    if (search.length === 1) {
      setSearching(false);
      return () => controller.abort();
    }
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const url = search ? `/api/admin/b2b/products?q=${encodeURIComponent(search)}` : '/api/admin/b2b/products';
        const data = await api<{ products: B2bCampaignProduct[] }>(url, { signal: controller.signal });
        if (!controller.signal.aborted) setMatches(data.products);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Error de búsqueda.');
      } finally { if (!controller.signal.aborted) setSearching(false); }
    }, search ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, productSearchStarted]);

  const updateSummary = useCallback((current: B2bCampaignSummary) => {
    setSummary(current);
    setPendingCampaigns((previous) => {
      if (current.pending || current.sending) {
        return previous.some((item) => item.id === current.id)
          ? previous
          : [...previous, { id: current.id, subject: current.subject, createdAt: current.createdAt }];
      }
      return previous.filter((item) => item.id !== current.id);
    });
  }, []);

  const campaignId = summary?.id;
  useEffect(() => {
    if (!running || !campaignId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function run() {
      try {
        while (!cancelled) {
          const batch = await api<BatchResult>('/api/admin/b2b/campaigns/process', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ campaignId }),
          });
          if (cancelled) return;
          const current = await api<B2bCampaignSummary>(`/api/admin/b2b/campaigns/${campaignId}`);
          if (cancelled) return;
          updateSummary(current);
          if (!current.pending && !current.sending) { setRunning(false); break; }
          await new Promise<void>((resolve) => {
            timer = setTimeout(resolve, batch.busy ? batch.retryAfterMs ?? 2000 : 2000);
          });
        }
      } catch (e) {
        if (!cancelled) { setError(e instanceof Error ? e.message : 'Error de envío.'); setRunning(false); }
      }
    }
    void run();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [running, campaignId, updateSummary]);

  useEffect(() => {
    if (!running) return;
    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [running]);

  const payload = () => ({ subject, bodyHtml, attachPriceList, productIds: products.map((p) => p.id), recipientIds: selected });
  async function showPreview() {
    setBusy(true); setError('');
    try {
      setPreview(await api<Preview>('/api/admin/b2b/campaigns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload(), preview: true }),
      }));
    } catch (e) { setError(e instanceof Error ? e.message : 'Error de vista previa.'); }
    finally { setBusy(false); }
  }
  async function send() {
    if (!preview || !window.confirm(`Confirmar campaña:\n${subject}\n${preview.eligible} destinatarios elegibles\n${excluded + preview.excluded} clientes excluidos\n${products.length} productos\nExcel: ${attachPriceList ? 'Sí' : 'No'}\n\nSe revalidará la suscripción antes de cada envío. Mantén abierta la página B2B hasta que termine; si sales, podrás reanudarlo.`)) return;
    setBusy(true); setSubmitted(true); setError('');
    key.current ??= crypto.randomUUID();
    try {
      const result = await api<B2bCampaignSummary>('/api/admin/b2b/campaigns', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload(), idempotencyKey: key.current }),
      });
      updateSummary(result);
      setHistory((previous) => [{ id: result.id, subject: result.subject, createdAt: result.createdAt },
        ...previous.filter((item) => item.id !== result.id)].slice(0, 20));
      setRunning(true); setPreview(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Error al crear campaña.'); }
    finally { setBusy(false); }
  }
  function format(before: string, after = '') {
    const textarea = editor.current;
    if (!textarea) return;
    const start = textarea.selectionStart, end = textarea.selectionEnd;
    setBodyHtml(bodyHtml.slice(0, start) + before + bodyHtml.slice(start, end) + after + bodyHtml.slice(end));
    textarea.focus();
  }
  async function openHistory(id: string) {
    setError(''); setRunning(false); setBusy(true);
    try { updateSummary(await api<B2bCampaignSummary>(`/api/admin/b2b/campaigns/${id}`)); setPreview(null); }
    catch (e) { setError(e instanceof Error ? e.message : 'Error al recuperar campaña.'); }
    finally { setBusy(false); }
  }
  async function retry() {
    if (!summary || !window.confirm('¿Reintentar solo los correos rechazados por SMTP? Se comprobarán de nuevo las suscripciones.')) return;
    setBusy(true); setError('');
    try {
      updateSummary(await api<B2bCampaignSummary>(`/api/admin/b2b/campaigns/${summary.id}`, { method: 'POST' }));
      setRunning(true);
    } catch (e) { setError(e instanceof Error ? e.message : 'Error al reintentar.'); }
    finally { setBusy(false); }
  }

  return <section className="space-y-5 text-text-primary">
    <h2 className="text-xl font-bold">Campañas B2B</h2>
    <p className="text-sm text-text-secondary">Solo clientes B2B activos con consentimiento comercial. Los correos transaccionales no se modifican.</p>
    <p className="text-sm text-text-secondary">Mantén abierta esta página B2B hasta terminar el envío; puedes cambiar de pestaña dentro de ella. Si sales, reanuda los destinatarios pendientes desde «Campañas pendientes».</p>
    {error ? <p role="alert" className="rounded border border-danger p-3 text-danger">{error}</p> : null}
    {loading ? <p role="status">Cargando destinatarios…</p> : null}
    {pendingCampaigns.length ? <section className="rounded-xl border border-dark-border p-4 space-y-2">
      <h3 className="font-semibold">Campañas pendientes</h3>
      <p className="text-sm text-text-secondary">Abre una campaña y pulsa «Continuar envío» para reanudarla.</p>
      <ul className="space-y-2">{pendingCampaigns.map((item) => <li key={item.id}>
        <button type="button" className={button} disabled={busy || running} onClick={() => void openHistory(item.id)}>
          {new Date(item.createdAt).toLocaleDateString('es-ES')} · {item.subject}
        </button>
      </li>)}</ul>
    </section> : null}
    {summary ? <section className="rounded-xl border border-dark-border p-5 space-y-3" aria-live="polite">
      <h3 className="font-semibold">{summary.subject}</h3>
      <p className="text-sm">{new Date(summary.createdAt).toLocaleString('es-ES')} · {summary.createdBy}</p>
      <p>Total: {summary.total} · Aceptados por SMTP: {summary.accepted} · Fallidos: {summary.failed} · Inciertos: {summary.unknown} · Excluidos: {summary.excluded} · Pendientes: {summary.pending + summary.sending}</p>
      <p className="text-sm text-text-secondary">Aceptado no significa entregado. Los resultados inciertos no se reenvían: revisa los registros SMTP para evitar duplicados.</p>
      <ul className="text-sm">{summary.failures.map((f) => <li key={f.email}>{f.email} · {f.status} · {f.error}</li>)}</ul>
      {summary.pending || summary.sending ? <button className={button} disabled={running || busy} onClick={() => { setError(''); setRunning(true); }}>{running ? 'Procesando lotes…' : 'Continuar envío'}</button> : null}
      {summary.failed ? <button className={button} disabled={running || busy} onClick={() => void retry()}>Reintentar rechazados</button> : null}
      <button className={button} disabled={running || busy} onClick={() => {
        setSummary(null); setSubmitted(false); key.current = null; setProducts([]);
        setSubject(RESTOCK_CAMPAIGN_SUBJECT); setBodyHtml(restockCampaignBody());
      }}>Nueva campaña</button>
    </section> : preview ? <section className="space-y-4">
      <h3 className="font-semibold">Vista previa: {subject}</h3>
      <p>{preview.eligible} destinatarios · {excluded + preview.excluded} excluidos · {products.length} productos · Excel: {attachPriceList ? 'Sí' : 'No'}</p>
      <iframe title="Vista previa del correo comercial" sandbox="" srcDoc={preview.html} className="w-full h-[650px] rounded-lg border border-dark-border bg-white" />
      <button className={button} disabled={busy || submitted} onClick={() => setPreview(null)}>Volver al editor</button>
      <button className={button} disabled={busy || !preview.eligible} onClick={() => void send()}>{busy ? 'Creando campaña…' : submitted ? 'Reintentar la misma solicitud' : 'Confirmar y enviar'}</button>
    </section> : <form onSubmit={(e) => { e.preventDefault(); void showPreview(); }} className="space-y-4">
      <fieldset disabled={loading || busy} className="space-y-4">
        <section className="rounded-xl border border-dark-border p-4 space-y-3">
          <h3 className="font-semibold">Destinatarios ({selected.length} seleccionados)</h3>
          <p className="text-sm">{recipients.length} elegibles · {excluded} excluidos por estado, email o falta de consentimiento.</p>
          <SearchableSelect
            id="campaign-recipient-search"
            label="Buscar cliente"
            hint="Busca por nombre o email. Selecciona un cliente para incluirlo o excluirlo."
            placeholder="Seleccionar destinatarios…"
            options={recipientOptions}
            selectedValues={selected}
            onSelect={(option) => setSelected((previous) => previous.includes(option.value)
              ? previous.filter((id) => id !== option.value)
              : [...previous, option.value])}
            renderOption={(option) => <span className="flex items-center gap-3">
              <input type="checkbox" checked={selected.includes(option.value)} readOnly tabIndex={-1} aria-hidden="true" className="pointer-events-none shrink-0 accent-premium-gold" />
              <span>{option.label} · {option.data.email}</span>
            </span>}
            loading={loading}
            emptyMessage="No hay clientes que coincidan."
          />
          <div className="flex gap-2"><button type="button" className={button} onClick={() => setSelected(recipients.map((r) => r.id))}>Seleccionar todos</button>
            <button type="button" className={button} onClick={() => setSelected([])}>Deseleccionar todos</button></div>
        </section>
        <label className="block" htmlFor="campaign-subject">Asunto</label>
        <input id="campaign-subject" required maxLength={200} className={input} value={subject} onChange={(e) => setSubject(e.target.value)} />
        <label className="block" htmlFor="campaign-body">Mensaje (formato HTML básico)</label>
        <p id="campaign-body-help" className="text-sm text-text-secondary">Usa párrafos, negrita, enlaces y saltos de línea. Selecciona texto y aplica el formato; cambia https://ejemplo.com por el destino deseado.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} onClick={() => format('<p>', '</p>')}>Párrafo</button>
          <button type="button" className={button} onClick={() => format('<strong>', '</strong>')}>Negrita</button>
          <button type="button" className={button} onClick={() => format('<a href="https://ejemplo.com">', '</a>')}>Enlace</button>
          <button type="button" className={button} onClick={() => format('<br/>')}>Salto de línea</button>
          <button type="button" className={button} onClick={() => {
            if (window.confirm('¿Sustituir el asunto y el mensaje actuales por la plantilla de restock?')) {
              setSubject(RESTOCK_CAMPAIGN_SUBJECT); setBodyHtml(restockCampaignBody());
            }
          }}>Restaurar plantilla de restock</button>
        </div>
        <textarea id="campaign-body" ref={editor} aria-describedby="campaign-body-help" required maxLength={30000} rows={10} className={input} value={bodyHtml} onChange={(e) => setBodyHtml(e.target.value)} />
        <div onFocusCapture={() => setProductSearchStarted(true)} onClickCapture={() => setProductSearchStarted(true)}>
          <SearchableSelect
            id="campaign-product-search"
            label={`Productos destacados (${products.length}/24)`}
            hint="Selecciona productos o busca por nombre o referencia (mínimo 2 caracteres)."
            placeholder="Seleccionar productos…"
            options={productOptions}
            selectedValues={products.map((product) => product.id)}
            selectedOptions={selectedProductOptions}
            onSelect={(option) => setProducts((previous) => {
              if (previous.some((product) => product.id === option.value)) {
                return previous.filter((product) => product.id !== option.value);
              }
              return previous.length < 24 ? [...previous, option.data] : previous;
            })}
            renderOption={(option) => <span className="flex items-center gap-3">
              <input type="checkbox" checked={products.some((product) => product.id === option.value)} readOnly tabIndex={-1} aria-hidden="true" className="pointer-events-none shrink-0 accent-premium-gold" />
              <span>{option.label}{typeof option.data.stock === 'number' ? ` · Stock: ${option.data.stock}` : ''}</span>
            </span>}
            loading={searching}
            emptyMessage={query.trim().length === 1 ? 'Escribe al menos 2 caracteres.' : 'No hay productos que coincidan.'}
            onQueryChange={setQuery}
            initialQuery={query}
            maxLength={100}
          />
        </div>
        {products.length >= 24 ? <p role="status" className="text-sm text-text-secondary">Has alcanzado el límite de 24 productos.</p> : null}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">{products.map((p) => <article key={p.id} className="rounded-lg border border-dark-border p-3 text-center">
          {p.imageUrl ? <div className="relative h-40"><Image src={p.imageUrl} alt={p.name} fill sizes="160px" unoptimized className="object-contain" /></div> : null}
          <p className="text-sm my-2">{p.name}</p>
          <button type="button" className={button} aria-label={`Quitar ${p.name}`} onClick={() => setProducts((prev) => prev.filter((s) => s.id !== p.id))}>Quitar</button>
        </article>)}</div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={attachPriceList} onChange={(e) => setAttachPriceList(e.target.checked)} />Adjuntar lista de precios B2B en Excel</label>
        <button type="submit" className={button} disabled={!selected.length}>{busy ? 'Preparando…' : 'Vista previa'}</button>
      </fieldset>
    </form>}
    <details className="rounded-xl border border-dark-border p-4"><summary className="cursor-pointer">Campañas recientes (últimas 20)</summary>
      <ul className="mt-3 space-y-2">{history.map((item) => <li key={item.id}>
        <button className={button} disabled={busy || running} onClick={() => void openHistory(item.id)}>{new Date(item.createdAt).toLocaleDateString('es-ES')} · {item.subject}</button>
      </li>)}</ul>
    </details>
  </section>;
}
