import { describe, expect, it } from 'vitest';
import { buildShipmentDelayClaimEmail } from './email';

describe('buildShipmentDelayClaimEmail', () => {
  it('builds the Correos delay claim subject and body for a tracking number', () => {
    const { subject, text } = buildShipmentDelayClaimEmail('PKDKMH0200003710112002S');

    expect(subject).toBe('Retraso en envio PKDKMH0200003710112002S');
    expect(text).toBe(
      [
        'Buenos días,',
        '',
        'El envío PKDKMH0200003710112002S se encuentra fuera del plazo de entrega. Ruego que se proceda a su entrega a la mayor brevedad posible.',
        '',
        'Un saludo.',
      ].join('\n')
    );
  });
});
