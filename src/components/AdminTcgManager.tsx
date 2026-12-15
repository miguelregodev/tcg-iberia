'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { TradingCardGame } from '@/types';

export function AdminTcgManager() {
  const [games, setGames] = useState<TradingCardGame[]>([]);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/admin/tcgs', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('No se han podido cargar los juegos.');
        const data: TradingCardGame[] = await response.json();
        if (!controller.signal.aborted) setGames(data);
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, []);

  async function save(method: 'POST' | 'PATCH', payload: object) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/admin/tcgs', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const { error } = await response.json();
        throw new Error(error || 'No se ha podido guardar el juego.');
      }
      const game: TradingCardGame = await response.json();
      setGames((previous) => [...previous.filter(({ id }) => id !== game.id), game].sort((a, b) => a.name.localeCompare(b.name)));
      setMessage(`${game.name}: ${game.active ? 'activo' : 'inactivo'}`);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se ha podido guardar el juego.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    if (await save('POST', { name: values.get('name'), slug: values.get('slug') })) form.reset();
  }

  const inputClass = 'rounded-lg border border-dark-border bg-dark-bg px-3 py-2 text-sm';
  return (
    <section className="mb-6 space-y-4 rounded-xl border border-dark-border bg-dark-surface p-4" aria-label="Gestionar juegos">
      <p className="text-sm text-text-secondary">Desactivar un juego oculta sus productos del catálogo sin eliminar productos ni pedidos. El slug no se puede cambiar.</p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={create}>
        <label className="grid gap-1 text-sm">Nombre<input name="name" required maxLength={100} className={inputClass} /></label>
        <label className="grid gap-1 text-sm">Slug<input name="slug" required maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" className={inputClass} /></label>
        <button type="submit" className="btn btn-primary" disabled={busy}>Añadir juego</button>
      </form>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {message && <p role="status">{message}</p>}
      <ul className="space-y-2">
        {games.map((game) => (
          <li key={game.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>{game.name} <span className="text-sm text-text-secondary">({game.slug} · {game.active ? 'Activo' : 'Inactivo'})</span></span>
            <button type="button" className="btn btn-secondary" disabled={busy}
              aria-label={`${game.active ? 'Desactivar' : 'Activar'} ${game.name}`}
              onClick={() => void save('PATCH', { id: game.id, active: !game.active })}>
              {game.active ? 'Desactivar' : 'Activar'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
