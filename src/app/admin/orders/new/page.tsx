'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AdminNav } from '@/components/AdminNav';
import { SearchableSelect } from '@/components/b2b-orders/SearchableSelect';
import { calculateSubtotal } from '@/lib/shipping/free-shipping';

interface Customer {
  id: string;
  email: string;
  fullName: string | null;
  phone: string | null;
  addressLine: string | null;
  postalCode: string | null;
  city: string | null;
  locality: string | null;
  province: string | null;
}

interface Product {
  id: string;
  name: string;
  price: number;
  liveOpeningPrice: number | null;
  discountPercentage: number | null;
  stock: number;
}

type RetailVariant = 'SEALED' | 'LIVE_OPENING';
interface OrderLine { product: Product; variant: RetailVariant; quantity: number }
interface CustomLine { key: number; name: string; price: string; quantity: number }

interface Details {
  fullName: string;
  phone: string;
  shippingAddress: string;
  shippingPostalCode: string;
  shippingCity: string;
  shippingLocality: string;
  shippingProvince: string;
}

const emptyDetails: Details = {
  fullName: '', phone: '', shippingAddress: '', shippingPostalCode: '',
  shippingCity: '', shippingLocality: '', shippingProvince: '',
};
const fields: Array<{ key: keyof Details; label: string; maxLength: number }> = [
  { key: 'fullName', label: 'Nombre completo', maxLength: 255 },
  { key: 'phone', label: 'Teléfono', maxLength: 20 },
  { key: 'shippingAddress', label: 'Dirección', maxLength: 1000 },
  { key: 'shippingPostalCode', label: 'Código postal', maxLength: 20 },
  { key: 'shippingCity', label: 'Ciudad', maxLength: 255 },
  { key: 'shippingLocality', label: 'Localidad', maxLength: 255 },
  { key: 'shippingProvince', label: 'Provincia', maxLength: 255 },
];
const inputClass = 'w-full rounded-lg border border-dark-border bg-dark-surface px-3 py-2 text-text-primary focus:outline-none focus:ring-2 focus:ring-premium-gold';
const buttonClass = 'rounded-lg border border-dark-border px-3 py-2 text-text-primary focus:outline-none focus:ring-2 focus:ring-premium-gold';
const currency = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const variantLabel: Record<RetailVariant, string> = { SEALED: 'Sellado', LIVE_OPENING: 'Apertura en directo' };

function variantPrice(product: Product, variant: RetailVariant): number {
  return variant === 'LIVE_OPENING' ? product.liveOpeningPrice ?? 0 : product.price;
}

// Sellado is preferred when both variants are free; null when every variant is already in the order.
function variantTaken(product: Product, lines: OrderLine[], variant: RetailVariant): boolean {
  return lines.some((line) => line.product.id === product.id && line.variant === variant);
}

function freeVariant(product: Product, lines: OrderLine[]): RetailVariant | null {
  if (!variantTaken(product, lines, 'SEALED')) return 'SEALED';
  if (product.liveOpeningPrice !== null && !variantTaken(product, lines, 'LIVE_OPENING')) return 'LIVE_OPENING';
  return null;
}

function isValidAmount(value: string): boolean {
  const amount = Number(value);
  return value.trim() !== '' && Number.isFinite(amount) && amount >= 0 && amount <= 9999999 &&
    Math.abs(Math.round(amount * 100) - amount * 100) < 1e-6;
}

function useSearch<T>(type: 'customers' | 'products', search: string) {
  const [results, setResults] = useState<T[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const query = search.trim();
    setResults([]);
    setError('');
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ type, search: query });
        const response = await fetch(`/api/admin/orders/options?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error('No se pudo realizar la búsqueda.');
        const data: T[] = await response.json();
        if (!controller.signal.aborted) setResults(data);
      } catch {
        if (!controller.signal.aborted) setError('No se pudo realizar la búsqueda.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [type, search]);

  return { results, error, loading };
}

export default function NewOrderPage() {
  const router = useRouter();
  const [customerSearch, setCustomerSearch] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const customers = useSearch<Customer>('customers', customerSearch);
  const products = useSearch<Product>('products', productSearch);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [details, setDetails] = useState<Details>(emptyDetails);
  const [items, setItems] = useState<OrderLine[]>([]);
  const [customItems, setCustomItems] = useState<CustomLine[]>([]);
  const nextCustomKey = useRef(0);
  const [paid, setPaid] = useState(false);
  const [groupedShipping, setGroupedShipping] = useState(false);
  const [freeShipping, setFreeShipping] = useState(true);
  const [shippingCost, setShippingCost] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const subtotal = calculateSubtotal([
    ...items.map(({ product, variant, quantity }) => ({ ...product, price: variantPrice(product, variant), quantity })),
    ...customItems.map(({ price, quantity }) => ({ price: Number(price) || 0, quantity })),
  ]);
  const shipping = groupedShipping || freeShipping ? 0 : Number(shippingCost);

  function updateCustomItem(key: number, changes: Partial<CustomLine>) {
    setCustomItems((current) => current.map((item) => item.key === key ? { ...item, ...changes } : item));
  }

  function selectCustomer(selected: Customer) {
    setCustomer(selected);
    setCustomerSearch('');
    setDetails({
      fullName: selected.fullName ?? '', phone: selected.phone ?? '',
      shippingAddress: selected.addressLine ?? '', shippingPostalCode: selected.postalCode ?? '',
      shippingCity: selected.city ?? '', shippingLocality: selected.locality ?? '',
      shippingProvince: selected.province ?? '',
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customer || items.length + customItems.length === 0) {
      setError('Selecciona un cliente y al menos un producto.');
      return;
    }
    if ([...items, ...customItems].some(({ quantity }) => !Number.isSafeInteger(quantity) || quantity < 1)) {
      setError('Introduce cantidades válidas.');
      return;
    }
    if (customItems.some(({ name, price }) => !name.trim() || !isValidAmount(price))) {
      setError('Introduce nombre y precio válidos para los productos personalizados.');
      return;
    }
    if (!groupedShipping && !freeShipping && !isValidAmount(shippingCost)) {
      setError('Introduce un coste de envío válido.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/admin/orders/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: customer.id, ...details, paid, groupedShipping, shippingCost: shipping,
          items: [
            ...items.map(({ product, variant, quantity }) => ({ productId: product.id, variant, quantity })),
            ...customItems.map(({ name, price, quantity }) => ({ custom: true, name: name.trim(), price: Number(price), quantity })),
          ],
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'No se pudo crear el pedido.');
      router.push('/admin/orders');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el pedido.');
      setSaving(false);
    }
  }

  return (
    <>
      <AdminNav />
      <main className="min-h-screen bg-dark-bg">
        <div className="container-custom section max-w-4xl">
          <Link href="/admin/orders" className="text-premium-gold">← Volver a pedidos</Link>
          <h1 className="text-h2 mt-4">Nuevo pedido</h1>
          <p className="mt-2 text-text-secondary">El pedido se creará con la fecha actual y descontará el stock inmediatamente. Si se cancela, el stock debe reponerse manualmente.</p>
          <form onSubmit={submit} className="mt-6 space-y-8">
            <section className="space-y-3">
              <h2 className="text-xl font-semibold">Cliente registrado</h2>
              <SearchableSelect
                id="customer-search"
                label="Seleccionar cliente"
                hint="Escribe el email para buscar. Se muestran hasta 20 resultados."
                placeholder="Selecciona o busca un cliente..."
                options={customers.results.map((result) => ({ value: result.id, label: result.email, data: result }))}
                loading={customers.loading}
                emptyMessage={customers.error || 'No se encontraron clientes.'}
                maxLength={100}
                onQueryChange={setCustomerSearch}
                onSelect={(option) => selectCustomer(option.data)}
                renderOption={({ data }) => <>{data.email}{data.fullName ? ` — ${data.fullName}` : ''}</>}
              />
              {customers.error && <p role="alert" className="text-danger">{customers.error}</p>}
              {customer && <p>Cliente seleccionado: <strong>{customer.email}</strong></p>}
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-semibold">Datos de contacto y envío</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {fields.map(({ key, label, maxLength }) => (
                  <div key={key}>
                    <label htmlFor={key} className="block text-text-secondary mb-1">{label}</label>
                    <input id={key} required maxLength={maxLength} value={details[key]} onChange={(event) => setDetails({ ...details, [key]: event.target.value })} className={inputClass} />
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-semibold">Productos</h2>
              <SearchableSelect
                id="product-search"
                label="Añadir producto"
                hint="Escribe el nombre para buscar. Se muestran hasta 20 resultados."
                placeholder="Selecciona o busca un producto..."
                options={products.results.map((product) => ({
                  value: product.id,
                  label: product.name,
                  data: product,
                  disabled: product.stock < 1 || freeVariant(product, items) === null,
                }))}
                loading={products.loading}
                emptyMessage={products.error || 'No se encontraron productos.'}
                maxLength={100}
                onQueryChange={setProductSearch}
                onSelect={({ data }) => setItems((current) => {
                  const variant = freeVariant(data, current);
                  return variant ? [...current, { product: data, variant, quantity: 1 }] : current;
                })}
                renderOption={({ data }) => (
                  <>{data.name} — {currency.format(data.price * (1 - (data.discountPercentage ?? 0) / 100))} — Stock: {data.stock}</>
                )}
              />
              {products.error && <p role="alert" className="text-danger">{products.error}</p>}
              {items.map(({ product, variant, quantity }) => {
                const lineId = `${product.id}-${variant}`;
                const unitPrice = variantPrice(product, variant);
                return (
                  <div key={lineId} className="flex flex-wrap items-center gap-3">
                    <span className="flex-1">{product.name} — {currency.format(unitPrice * (1 - (product.discountPercentage ?? 0) / 100))} / ud.</span>
                    <label htmlFor={`variant-${lineId}`}>Variante</label>
                    <select id={`variant-${lineId}`} value={variant} onChange={(event) => setItems(items.map((item) => item.product.id === product.id && item.variant === variant ? { ...item, variant: event.target.value as RetailVariant } : item))} className={`${inputClass} max-w-56`}>
                      <option value="SEALED" disabled={variant !== 'SEALED' && variantTaken(product, items, 'SEALED')}>{variantLabel.SEALED}</option>
                      <option value="LIVE_OPENING" disabled={product.liveOpeningPrice === null || (variant !== 'LIVE_OPENING' && variantTaken(product, items, 'LIVE_OPENING'))}>{variantLabel.LIVE_OPENING}</option>
                    </select>
                    <label htmlFor={`quantity-${lineId}`}>Cantidad</label>
                    <input id={`quantity-${lineId}`} type="number" min="1" max={product.stock} required value={quantity} onChange={(event) => setItems(items.map((item) => item.product.id === product.id && item.variant === variant ? { ...item, quantity: Number(event.target.value) } : item))} className={`${inputClass} max-w-24`} />
                    <button type="button" className={buttonClass} onClick={() => setItems(items.filter((item) => !(item.product.id === product.id && item.variant === variant)))}>Quitar</button>
                  </div>
                );
              })}
              {customItems.map(({ key, name, price, quantity }) => (
                <fieldset key={key} className="flex flex-wrap items-end gap-3 rounded-lg border border-dark-border p-3">
                  <legend className="px-1 text-sm text-text-secondary">Producto personalizado (no descuenta stock)</legend>
                  <div className="flex-1 min-w-48">
                    <label htmlFor={`custom-name-${key}`} className="block text-text-secondary mb-1">Nombre</label>
                    <input id={`custom-name-${key}`} required maxLength={255} value={name} onChange={(event) => updateCustomItem(key, { name: event.target.value })} className={inputClass} />
                  </div>
                  <div>
                    <label htmlFor={`custom-price-${key}`} className="block text-text-secondary mb-1">Precio / ud. (€)</label>
                    <input id={`custom-price-${key}`} type="number" min="0" max="9999999" step="0.01" required value={price} onChange={(event) => updateCustomItem(key, { price: event.target.value })} className={`${inputClass} max-w-36`} />
                  </div>
                  <div>
                    <label htmlFor={`custom-quantity-${key}`} className="block text-text-secondary mb-1">Cantidad</label>
                    <input id={`custom-quantity-${key}`} type="number" min="1" max="10000" required value={quantity} onChange={(event) => updateCustomItem(key, { quantity: Number(event.target.value) })} className={`${inputClass} max-w-24`} />
                  </div>
                  <button type="button" className={buttonClass} onClick={() => setCustomItems((current) => current.filter((item) => item.key !== key))}>Quitar</button>
                </fieldset>
              ))}
              <button
                type="button"
                className={buttonClass}
                onClick={() => {
                  nextCustomKey.current += 1;
                  setCustomItems((current) => [...current, { key: nextCustomKey.current, name: '', price: '', quantity: 1 }]);
                }}
              >
                + Añadir producto personalizado
              </button>
            </section>

            <section className="space-y-3">
              <h2 className="text-xl font-semibold">Pago y envío</h2>
              <label className="flex items-center gap-2"><input type="checkbox" checked={paid} onChange={(event) => setPaid(event.target.checked)} /> Pedido pagado</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={groupedShipping} onChange={(event) => setGroupedShipping(event.target.checked)} /> Envío agrupado</label>
              {groupedShipping && <p className="text-sm text-text-secondary">El envío no se cobra ahora: el cliente lo solicitará y pagará desde Mi cuenta → Pedidos, junto con otros pedidos agrupados. Solo los pedidos pagados pueden incluirse en una solicitud de envío.</p>}
              {!groupedShipping && <label className="flex items-center gap-2"><input type="checkbox" checked={freeShipping} onChange={(event) => setFreeShipping(event.target.checked)} /> Envío gratis</label>}
              {!groupedShipping && !freeShipping && <div><label htmlFor="shippingCost" className="block text-text-secondary mb-1">Coste de envío (€)</label><input id="shippingCost" type="number" min="0" max="9999999" step="0.01" required value={shippingCost} onChange={(event) => setShippingCost(event.target.value)} className={`${inputClass} max-w-48`} /></div>}
              <p>Productos: {currency.format(subtotal)}</p>
              {groupedShipping && <p>Envío: pendiente de solicitar</p>}
              <p>Total: {currency.format(subtotal + (Number.isFinite(shipping) ? shipping : 0))}</p>
            </section>
            {error && <p role="alert" className="text-danger">{error}</p>}
            <button type="submit" disabled={saving} className="rounded-lg bg-premium-gold px-5 py-3 font-semibold text-black disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-premium-gold">
              {saving ? 'Creando pedido...' : 'Crear pedido'}
            </button>
          </form>
        </div>
      </main>
    </>
  );
}
