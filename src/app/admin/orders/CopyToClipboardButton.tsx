'use client';

import React, { useState } from 'react';

interface CopyToClipboardButtonProps {
  value: string;
  label: string;
}

interface ShippingAddress {
  shippingAddress: string;
  shippingPostalCode: string;
  shippingLocality: string;
  shippingCity: string;
  shippingProvince: string;
}

export function formatShippingAddress(address: ShippingAddress): string {
  const locality = [address.shippingLocality, address.shippingCity]
    .filter((part, index, parts) => part && parts.indexOf(part) === index)
    .join(', ');
  return [
    address.shippingAddress,
    [address.shippingPostalCode, locality].filter(Boolean).join(' '),
    address.shippingProvince,
  ].filter(Boolean).join('\n');
}

export function CopyToClipboardButton({ value, label }: CopyToClipboardButtonProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyState('copied');
    } catch {
      setCopyState('error');
    }
  };

  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          void copy();
        }}
        aria-label={`Copiar ${label}`}
        title={`Copiar ${label}`}
        className="rounded p-1 text-text-muted hover:text-premium-gold focus:outline-none focus-visible:ring-2 focus-visible:ring-premium-gold"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          className="h-4 w-4"
        >
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
        </svg>
      </button>
      <span aria-live="polite" className={`text-xs ${copyState === 'error' ? 'text-danger' : 'text-success'}`}>
        {copyState === 'copied' ? 'Copiado' : copyState === 'error' ? 'Error al copiar' : ''}
      </span>
    </span>
  );
}
