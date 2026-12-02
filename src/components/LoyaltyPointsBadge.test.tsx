import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ProductPointsEstimate } from '@/lib/loyalty/product-points';
import { LoyaltyPointsLabel, resolveLoyaltyBadgeState, selectVariantEstimate } from './LoyaltyPointsBadge';

const defaultEstimate: ProductPointsEstimate = {
  tierName: 'Principiante', personalized: false,
  sealed: { points: 125, value: '1.25' }, live: { points: 99, value: '0.99' },
};
const personal: ProductPointsEstimate = {
  tierName: 'Experto', personalized: true,
  sealed: { points: 187, value: '1.87' }, live: { points: 148, value: '1.48' },
};

const base = { defaultEstimate, sessionStatus: 'unauthenticated' as const, isB2B: false, b2bLoading: false, personal: undefined };

function text(html: string) {
  return html.replace(/<[^>]+>/g, '').replace(/\u00a0/g, ' ');
}

describe('resolveLoyaltyBadgeState', () => {
  it('shows the default tier to anonymous visitors', () => {
    expect(resolveLoyaltyBadgeState(base)).toEqual({ kind: 'ready', estimate: defaultEstimate });
  });

  it('shows only the personalized estimate to customers, never the default meanwhile', () => {
    const customer = { ...base, sessionStatus: 'authenticated' as const };
    expect(resolveLoyaltyBadgeState(customer)).toEqual({ kind: 'loading' });
    expect(resolveLoyaltyBadgeState({ ...customer, personal })).toEqual({ kind: 'ready', estimate: personal });
    expect(resolveLoyaltyBadgeState({ ...customer, personal: null })).toEqual({ kind: 'hidden' });
  });

  it('never shows the label to B2B customers, nor before the B2B session is known', () => {
    expect(resolveLoyaltyBadgeState({ ...base, b2bLoading: true })).toEqual({ kind: 'loading' });
    expect(resolveLoyaltyBadgeState({ ...base, isB2B: true })).toEqual({ kind: 'hidden' });
    expect(resolveLoyaltyBadgeState({ ...base, isB2B: true, sessionStatus: 'authenticated', personal })).toEqual({ kind: 'hidden' });
  });

  it('waits for the customer session and hides when customers cannot earn points', () => {
    expect(resolveLoyaltyBadgeState({ ...base, sessionStatus: 'loading' })).toEqual({ kind: 'loading' });
    expect(resolveLoyaltyBadgeState({ ...base, defaultEstimate: null })).toEqual({ kind: 'hidden' });
  });
});

describe('LoyaltyPointsLabel', () => {
  it('renders the Spanish text with points and euro value', () => {
    const html = renderToStaticMarkup(<LoyaltyPointsLabel estimate={defaultEstimate} variant="sealed" />);
    expect(text(html)).toBe('Ganarás 125 puntos (1,25 €) al comprar este producto');
    expect(html).not.toContain('Nivel');
  });

  it('follows the selected variant price', () => {
    expect(selectVariantEstimate(defaultEstimate, 'live')).toEqual({ points: 99, value: '0.99' });
    expect(selectVariantEstimate({ ...defaultEstimate, live: null }, 'live')).toEqual({ points: 125, value: '1.25' });
    const html = renderToStaticMarkup(<LoyaltyPointsLabel estimate={personal} variant="live" />);
    expect(text(html)).toBe('Ganarás 148 puntos (1,48 €) al comprar este productoNivel Experto');
  });

  it('formats large values for the Spanish locale and singular points', () => {
    const big = { ...defaultEstimate, sealed: { points: 12345, value: '123.45' } };
    expect(text(renderToStaticMarkup(<LoyaltyPointsLabel estimate={big} variant="sealed" />)))
      .toBe('Ganarás 12.345 puntos (123,45 €) al comprar este producto');
    const one = { ...defaultEstimate, sealed: { points: 1, value: '0.01' } };
    expect(text(renderToStaticMarkup(<LoyaltyPointsLabel estimate={one} variant="sealed" />)))
      .toBe('Ganarás 1 punto (0,01 €) al comprar este producto');
  });

  it('renders nothing for zero points', () => {
    const zero = { ...defaultEstimate, sealed: { points: 0, value: '0.00' } };
    expect(renderToStaticMarkup(<LoyaltyPointsLabel estimate={zero} variant="sealed" />)).toBe('');
  });

  it('wraps on narrow screens without squeezing the icon', () => {
    const html = renderToStaticMarkup(<LoyaltyPointsLabel estimate={defaultEstimate} variant="sealed" />);
    expect(html).toContain('min-w-0');
    expect(html).toContain('shrink-0');
    expect(html).not.toMatch(/whitespace-nowrap|w-\[\d+px\]/);
  });
});
