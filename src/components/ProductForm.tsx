'use client';

import { useEffect, useState } from 'react';
import { Product, HitCard, type TradingCardGame } from '@/types';
import { is3DProductType, THREE_D_PRODUCT_TYPE } from '@/lib/products/categories';
import { ImageUpload } from './ImageUpload';
import { HitCardForm } from './HitCardForm';

interface ProductFormProps {
  product?: Product;
  /** Pre-fills the form fields. Use together with `isDuplicate` to show duplication UI. */
  initialData?: Partial<Product>;
  /** When true, shows "Duplicar producto" header. Defaults to false. */
  isDuplicate?: boolean;
  /** Called after a successful save. Receives the saved product when creating or updating. */
  onSuccess: (savedProduct?: Product) => void;
}

export const PRODUCT_TYPES = [
  { value: '', label: 'Selecciona un tipo' },
  { value: 'Booster Box', label: 'Booster Box' },
  { value: 'Booster Bundle', label: 'Booster Bundle' },
  { value: 'Booster Pack', label: 'Booster Pack' },
  { value: 'Elite Trainer Box', label: 'Elite Trainer Box' },
  { value: 'Mystery', label: 'Mystery Packs' },
  { value: 'PSA', label: 'PSA' },
  { value: 'Raw', label: 'Raw' },
  { value: 'Single Card', label: 'Carta individual' },
  { value: 'Accesorios', label: 'Accesorios' },
  { value: THREE_D_PRODUCT_TYPE, label: THREE_D_PRODUCT_TYPE },
];

const LANGUAGES = [
  { value: 'ENGLISH', label: 'Inglés' },
  { value: 'JAPANESE', label: 'Japonés' },
  { value: 'KOREAN', label: 'Coreano' },
  { value: 'SPANISH', label: 'Español' },
  { value: 'CHINESE', label: 'Chino' },
];

function FormSection({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description?: string;
  icon?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
      <header className="px-6 py-4 border-b border-gray-200 bg-gradient-to-r from-gray-50 to-white">
        <div className="flex items-center gap-3">
          {icon && (
            <img
              src={icon}
              alt=""
              className="w-5 h-5 object-contain"
            />
          )}
          <div>
            <h3 className="text-base font-bold text-gray-900">{title}</h3>
            {description && (
              <p className="text-xs text-gray-500 mt-0.5">{description}</p>
            )}
          </div>
        </div>
      </header>
      <div className="p-6 space-y-5">{children}</div>
    </section>
  );
}

function Field({
  label,
  htmlFor,
  required,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  required?: boolean;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-sm font-semibold text-gray-700 mb-1.5">
        {label}
        {required && <span className="text-red-500 ml-1">*</span>}
      </label>
      {children}
      {hint && <p className="text-xs text-gray-500 mt-1.5">{hint}</p>}
    </div>
  );
}

const inputClass =
  'w-full bg-white border border-gray-300 rounded-lg px-3.5 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-colors disabled:bg-gray-50 disabled:text-gray-500';

export function ProductForm({ product, initialData, isDuplicate = false, onSuccess }: ProductFormProps) {
  // When duplicating, `product` is undefined but `initialData` carries the source values.
  const seed = product ?? initialData;
  const [formData, setFormData] = useState({
    name: seed?.name || '',
    description: seed?.description || '',
    price: seed?.price ? String(seed.price) : '',
    discountPercentage: seed?.discountPercentage ? String(seed.discountPercentage) : '',
    liveOpeningPrice: seed?.liveOpeningPrice != null ? String(seed.liveOpeningPrice) : '',
    b2bPrice: seed?.b2bPrice ? String(seed.b2bPrice) : '',
    b2bPriceNoShrink: seed?.b2bPriceNoShrink ? String(seed.b2bPriceNoShrink) : '',
    noShrinkStock: String(seed?.noShrinkStock ?? 0),
    notes: seed?.notes || '',
    type: is3DProductType(seed?.type) ? THREE_D_PRODUCT_TYPE : seed?.type || '',
    releaseDate: seed?.releaseDate ? seed.releaseDate.slice(0, 10) : '',
    stock: seed?.stock ? String(seed.stock) : '',
    imageUrl: seed?.imageUrl || '',
    language: seed?.language && seed.language !== 'NONE' ? seed.language : 'ENGLISH',
    tcgId: seed?.tcgId ?? '',
    priority: seed?.priority ?? 999,
    visible: seed?.visible ?? true,
    weightGrams: seed?.weightGrams ? String(seed.weightGrams) : '',
    lengthCm: seed?.lengthCm ? String(seed.lengthCm) : '',
    widthCm: seed?.widthCm ? String(seed.widthCm) : '',
    heightCm: seed?.heightCm ? String(seed.heightCm) : '',
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [games, setGames] = useState<TradingCardGame[] | null>(null);
  const [gamesError, setGamesError] = useState(false);
  const is3D = is3DProductType(formData.type);
  const language = is3D ? 'NONE' : formData.language;

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/admin/tcgs', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Failed to load TCGs (${response.status})`);
        const options: TradingCardGame[] = await response.json();
        if (!controller.signal.aborted) setGames(options);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        console.error(cause);
        setGamesError(true);
      });
    return () => controller.abort();
  }, []);

  const gameOptions = games?.filter((game) => game.active || game.id === product?.tcgId);
  const tcgId = gameOptions?.some((game) => game.id === formData.tcgId) ? formData.tcgId : '';

  const [hitCards, setHitCards] = useState<HitCard[]>([]);
  const [showHitCardForm, setShowHitCardForm] = useState(false);
  const [editingHitCard, setEditingHitCard] = useState<HitCard | null>(null);
  const [loadingHitCards, setLoadingHitCards] = useState(false);

  useEffect(() => {
    if (product?.id) {
      fetchHitCards();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id]);

  const fetchHitCards = async () => {
    if (!product?.id) return;
    setLoadingHitCards(true);
    try {
      const response = await fetch(
        `/api/admin/products/${product.id}/hit-cards`,
      );
      if (response.ok) {
        const data = await response.json();
        setHitCards(data);
      }
    } catch (err) {
      console.error('Failed to fetch hit cards:', err);
    } finally {
      setLoadingHitCards(false);
    }
  };

  const handleDeleteHitCard = async (id: string) => {
    if (!confirm('¿Eliminar esta hit card?')) return;
    try {
      const response = await fetch(`/api/admin/hit-cards/${id}`, {
        method: 'DELETE',
      });
      if (response.ok) {
        setHitCards(hitCards.filter((h) => h.id !== id));
      }
    } catch (err) {
      console.error('Failed to delete hit card:', err);
    }
  };

  const handleChange = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >,
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleImageUpload = (url: string) => {
    setFormData((prev) => ({ ...prev, imageUrl: url }));
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      if (
        !formData.name ||
        !formData.description ||
        formData.price === '' ||
        formData.stock === '' ||
        !tcgId
      ) {
        setError(tcgId
          ? 'Nombre, descripción, precio y stock son obligatorios.'
          : 'Selecciona el juego (TCG) del producto.');
        setLoading(false);
        return;
      }

      const method = product ? 'PUT' : 'POST';
      const url = product
        ? `/api/admin/products/${product.id}`
        : '/api/admin/products';

      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          description: formData.description,
          price: parseFloat(String(formData.price)),
          discountPercentage:
            formData.discountPercentage === '' ||
            formData.discountPercentage === null
              ? null
              : parseFloat(String(formData.discountPercentage)),
          liveOpeningPrice:
            is3D || formData.liveOpeningPrice === '' || formData.liveOpeningPrice === null
              ? null
              : parseFloat(String(formData.liveOpeningPrice)),
          b2bPrice:
            formData.b2bPrice === '' || formData.b2bPrice === null
              ? null
              : parseFloat(String(formData.b2bPrice)),
          b2bPriceNoShrink: formData.b2bPriceNoShrink === '' ? null : Number(formData.b2bPriceNoShrink),
          noShrinkStock: Number(formData.noShrinkStock),
          ...(product ? { expectedStock: product.stock, expectedNoShrinkStock: product.noShrinkStock ?? 0 } : {}),
          notes: formData.notes || null,
          type: formData.type || null,
          releaseDate: formData.releaseDate || null,
          stock: parseInt(String(formData.stock), 10),
          imageUrl: formData.imageUrl || null,
          language,
          tcgId,
          priority: parseInt(String(formData.priority), 10) || 999,
          visible: formData.visible,
          weightGrams:
            formData.weightGrams === '' || formData.weightGrams === null
              ? null
              : parseInt(String(formData.weightGrams), 10),
          lengthCm:
            formData.lengthCm === '' || formData.lengthCm === null
              ? null
              : parseFloat(String(formData.lengthCm)),
          widthCm:
            formData.widthCm === '' || formData.widthCm === null
              ? null
              : parseFloat(String(formData.widthCm)),
          heightCm:
            formData.heightCm === '' || formData.heightCm === null
              ? null
              : parseFloat(String(formData.heightCm)),
        }),
      });

      if (response.ok) {
        const savedProduct: Product = await response.json();
        onSuccess(savedProduct);
      } else {
        const data = await response.json();
        setError(data.error || 'No se pudo guardar el producto');
      }
    } catch (err) {
      setError('Ha ocurrido un error. Inténtalo de nuevo.');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const isNewProduct = !product?.id;

  const previewFinalPrice =
    formData.price !== '' && Number(formData.price) >= 0
      ? formData.discountPercentage !== '' &&
        Number(formData.discountPercentage) > 0
        ? Number(formData.price) *
          (1 - Number(formData.discountPercentage) / 100)
        : Number(formData.price)
      : null;
  const previewLiveFinalPrice =
    formData.liveOpeningPrice !== '' &&
    Number.isFinite(Number(formData.liveOpeningPrice)) &&
    Number(formData.liveOpeningPrice) >= 0
      ? Number(formData.liveOpeningPrice) * (1 - Number(formData.discountPercentage) / 100)
      : null;

  return (
    <div className="space-y-6">
      {/* Header banner */}
      <div className="bg-gradient-to-r from-red-600 to-red-500 rounded-xl shadow-lg p-6 text-white">
        <h2 className="text-2xl font-bold tracking-tight">
          {product ? 'Editar producto' : isDuplicate ? 'Duplicar producto' : 'Nuevo producto'}
        </h2>
        <p className="text-red-100 text-sm mt-1">
          {product
            ? 'Modifica los detalles y guarda los cambios.'
            : isDuplicate
            ? 'Revisa y ajusta los datos copiados antes de guardar el nuevo producto.'
            : 'Rellena los campos para añadir un nuevo producto al catálogo.'}
        </p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-start gap-3">
          <span className="text-red-500 text-lg leading-none">⚠</span>
          <p className="text-red-700 text-sm">{error}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left column — main fields */}
          <div className="lg:col-span-2 space-y-6">
            <FormSection
              title="Información básica"
              description="Datos principales del producto que aparecerán en el catálogo."
              icon="/images/logo.png"
            >
              <Field label="Nombre del producto" required>
                <input
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  placeholder="Ej.: Charizard EX Holographic"
                  required
                  className={inputClass}
                  disabled={loading}
                />
              </Field>

              <Field label="Descripción" required>
                <textarea
                  name="description"
                  value={formData.description}
                  onChange={handleChange}
                  placeholder="Descripción detallada, condición, edición..."
                  required
                  rows={5}
                  className={inputClass + ' resize-y'}
                  disabled={loading}
                />
              </Field>

              <div className="grid md:grid-cols-3 gap-4">
                <Field label="Juego (TCG)" htmlFor="product-tcg" required>
                  <select id="product-tcg" name="tcgId" value={tcgId} onChange={handleChange}
                    className={inputClass} required disabled={loading || !games}>
                    <option value="">{games ? 'Selecciona un juego' : 'Cargando juegos…'}</option>
                    {gameOptions?.map((game) => (
                      <option key={game.id} value={game.id}>{game.name}{game.active ? '' : ' (inactivo)'}</option>
                    ))}
                  </select>
                  {gamesError && <p role="alert" className="mt-1 text-sm text-red-700">No se han podido cargar los juegos. Vuelve a abrir el formulario.</p>}
                </Field>
                <Field label="Tipo de producto">
                  <select
                    name="type"
                    value={formData.type}
                    onChange={handleChange}
                    className={inputClass}
                    disabled={loading}
                  >
                    {PRODUCT_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Idioma" htmlFor="product-language" required>
                  <select
                    id="product-language"
                    name="language"
                    value={language}
                    onChange={handleChange}
                    required
                    className={inputClass}
                    disabled={loading || is3D}
                  >
                    {is3D ? <option value="NONE">NONE</option> : LANGUAGES.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              <Field
                label="Fecha de lanzamiento"
                hint="Opcional. Si es futura, el producto se mostrará como reserva."
              >
                <input
                  type="date"
                  name="releaseDate"
                  value={formData.releaseDate}
                  onChange={handleChange}
                  className={inputClass}
                  disabled={loading}
                />
              </Field>
            </FormSection>

            <FormSection
              title="Precio e inventario"
              description="Configura el precio público, descuentos y disponibilidad."
              icon="/images/shopping-bag.png"
            >
              <div className="grid md:grid-cols-2 gap-4">
                <Field label="Precio Sellado (€)" required>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">
                      €
                    </span>
                    <input
                      type="number"
                      name="price"
                      value={formData.price}
                      onChange={handleChange}
                      step="0.01"
                      min="0"
                      placeholder="199.99"
                      required
                      className={inputClass + ' pl-7'}
                      disabled={loading}
                    />
                  </div>
                </Field>
                {!is3D ? (
                  <Field label="Precio Apertura en Directo (€)" hint="Opcional. Se abrirá en directo (TikTok) a un precio más bajo que el Sellado.">
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">
                        €
                      </span>
                      <input
                        type="number"
                        name="liveOpeningPrice"
                        value={formData.liveOpeningPrice}
                        onChange={handleChange}
                        step="0.01"
                        min="0"
                        placeholder="Opcional"
                        className={inputClass + ' pl-7'}
                        disabled={loading}
                      />
                    </div>
                  </Field>
                ) : null}
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <Field label="Descuento (%)" hint="Opcional. 0 - 100.">
                  <div className="relative">
                    <input
                      type="number"
                      name="discountPercentage"
                      value={formData.discountPercentage}
                      onChange={handleChange}
                      step="0.01"
                      min="0"
                      max="100"
                      placeholder="Ej.: 20"
                      className={inputClass + ' pr-8'}
                      disabled={loading}
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">
                      %
                    </span>
                  </div>
                </Field>
                <Field label="Stock" required>
                  <input
                    type="number"
                    name="stock"
                    value={formData.stock}
                    onChange={handleChange}
                    min="0"
                    placeholder="0"
                    required
                    className={inputClass}
                    disabled={loading}
                  />
                </Field>
              </div>

              {previewFinalPrice !== null &&
                Number(formData.discountPercentage) > 0 && (
                  <div className="bg-green-50 border border-green-200 rounded-lg px-4 py-3 text-sm space-y-2" aria-live="polite">
                    <p className="text-green-700 font-medium">
                      Precio final con descuento
                    </p>
                    <div className="flex items-center justify-between gap-4 text-green-700">
                      <span>Sellado</span>
                      <span className="font-bold">{previewFinalPrice.toFixed(2)}€</span>
                    </div>
                    {!is3D ? (
                      <div className="flex items-center justify-between gap-4 text-green-700">
                        <span>Apertura en directo</span>
                        <span className={previewLiveFinalPrice !== null ? 'font-bold' : ''}>
                          {previewLiveFinalPrice !== null ? `${previewLiveFinalPrice.toFixed(2)}€` : 'No configurada'}
                        </span>
                      </div>
                    ) : null}
                  </div>
                )}

              <div className="grid md:grid-cols-2 gap-4">
                <Field
                  label="Prioridad"
                  hint="Menor número = aparece antes. Por defecto 999."
                >
                  <input
                    type="number"
                    name="priority"
                    value={formData.priority}
                    onChange={handleChange}
                    min="0"
                    placeholder="999"
                    className={inputClass}
                    disabled={loading}
                  />
                </Field>
              </div>
            </FormSection>

            <FormSection
              title="Variantes B2B (mayorista)"
              description="Sellado utiliza el stock general, compartido con B2C. No Shrink tiene un inventario independiente y exclusivo B2B. Los precios conservan la conversión a neto existente."
              icon="/images/shopping-bag.png"
            >
              <Field
                label="Precio B2B Sellado (€)"
                hint="Opcional. Solo visible para cuentas B2B activas."
              >
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">
                    €
                  </span>
                  <input
                    type="number"
                    name="b2bPrice"
                    value={formData.b2bPrice}
                    onChange={handleChange}
                    step="0.01"
                    min="0"
                    placeholder="Opcional"
                    className={inputClass + ' pl-7'}
                    disabled={loading}
                  />
                </div>
              </Field>
              <p className="text-sm text-gray-700">Stock Sellado (compartido con B2C): {formData.stock || '0'}. Se modifica en el campo Stock general.</p>
              <div>
                <label htmlFor="b2b-no-shrink-price" className="block text-sm font-semibold text-gray-700 mb-1.5">Precio B2B No Shrink (€)</label>
                <input id="b2b-no-shrink-price" type="number" name="b2bPriceNoShrink" value={formData.b2bPriceNoShrink}
                  onChange={handleChange} step="0.01" min="0.01" placeholder="Opcional" className={inputClass} disabled={loading} />
              </div>
              <div>
                <label htmlFor="b2b-no-shrink-stock" className="block text-sm font-semibold text-gray-700 mb-1.5">Stock No Shrink (solo B2B)</label>
                <input id="b2b-no-shrink-stock" type="number" name="noShrinkStock" value={formData.noShrinkStock}
                  onChange={handleChange} step="1" min="0" required className={inputClass} disabled={loading} />
              </div>
              <p className="text-xs text-gray-600">
                Sellado: {Number(formData.b2bPrice) > 0 && Number(formData.stock) > 0 ? 'Disponible' : 'No disponible'}.
                {' '}No Shrink: {Number(formData.b2bPriceNoShrink) > 0 && Number(formData.noShrinkStock) > 0 ? 'Disponible' : 'No disponible'}.
              </p>
            </FormSection>

            <FormSection
              title="Detalles adicionales"
              description="Notas que aparecerán como puntos en la página del producto."
              icon="/images/search.png"
            >
              <Field
                label="Notas"
                hint="Separa con comas. Cada nota será un punto en la página del producto."
              >
                <textarea
                  name="notes"
                  value={formData.notes}
                  onChange={handleChange}
                  placeholder="Ej.: Edición limitada, Primera tirada, Holográfica"
                  rows={3}
                  className={inputClass + ' resize-y'}
                  disabled={loading}
                />
              </Field>
            </FormSection>

            <FormSection
              title="Envío y Logística"
              description="Especifica el peso y dimensiones de una unidad para el cálculo automático de costos de envío."
              icon="/images/add-to-cart.png"
            >
              <Field label="Peso (gramos)" hint="Opcional. El peso de una unidad del producto.">
                <input
                  type="number"
                  name="weightGrams"
                  value={formData.weightGrams}
                  onChange={handleChange}
                  min="1"
                  placeholder="Ej.: 500"
                  className={inputClass}
                  disabled={loading}
                />
              </Field>

              <div className="grid md:grid-cols-3 gap-4">
                <Field label="Largo (cm)" hint="Opcional. Dimensión máxima.">
                  <input
                    type="number"
                    name="lengthCm"
                    value={formData.lengthCm}
                    onChange={handleChange}
                    step="0.01"
                    min="0.01"
                    placeholder="Ej.: 30"
                    className={inputClass}
                    disabled={loading}
                  />
                </Field>
                <Field label="Ancho (cm)" hint="Opcional.">
                  <input
                    type="number"
                    name="widthCm"
                    value={formData.widthCm}
                    onChange={handleChange}
                    step="0.01"
                    min="0.01"
                    placeholder="Ej.: 20"
                    className={inputClass}
                    disabled={loading}
                  />
                </Field>
                <Field label="Alto (cm)" hint="Opcional.">
                  <input
                    type="number"
                    name="heightCm"
                    value={formData.heightCm}
                    onChange={handleChange}
                    step="0.01"
                    min="0.01"
                    placeholder="Ej.: 20"
                    className={inputClass}
                    disabled={loading}
                  />
                </Field>
              </div>
            </FormSection>
          </div>

          {/* Right column — image + visibility */}
          <div className="space-y-6">
            <FormSection
              title="Imagen del producto"
              description="JPG, PNG o WebP. Máximo 5 MB."
              icon="/images/favorite.png"
            >
              {formData.imageUrl ? (
                <div className="space-y-3">
                  <div className="relative bg-gray-50 rounded-lg border border-gray-200 overflow-hidden aspect-square">
                    <img
                      src={formData.imageUrl}
                      alt="Vista previa"
                      className="w-full h-full object-contain p-3"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setFormData((prev) => ({ ...prev, imageUrl: '' }))
                      }
                      className="absolute top-2 right-2 bg-white/90 hover:bg-white border border-gray-200 rounded-full px-3 py-1 text-xs font-semibold text-gray-700 shadow-sm"
                    >
                      Quitar
                    </button>
                  </div>
                  <ImageUpload provider="r2" onUpload={handleImageUpload} />
                </div>
              ) : (
                <ImageUpload provider="r2" onUpload={handleImageUpload} />
              )}
            </FormSection>

            <FormSection title="Visibilidad" icon="/images/login.png">
              <label
                htmlFor="visible"
                className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                  formData.visible
                    ? 'border-red-500 bg-red-50'
                    : 'border-gray-200 bg-white hover:border-gray-300'
                }`}
              >
                <input
                  type="checkbox"
                  id="visible"
                  checked={formData.visible}
                  onChange={(e) =>
                    setFormData((prev) => ({
                      ...prev,
                      visible: e.target.checked,
                    }))
                  }
                  disabled={loading}
                  className="mt-0.5 h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-500"
                />
                <div>
                  <div className="text-sm font-semibold text-gray-900">
                    Visible en el catálogo público
                  </div>
                  <div className="text-xs text-gray-500 mt-0.5">
                    Si está desactivado, el producto se ocultará a los clientes
                    pero seguirá guardado.
                  </div>
                </div>
              </label>
            </FormSection>
          </div>
        </div>

        {/* Sticky action bar */}
        <div className="sticky bottom-4 z-10 bg-white rounded-xl shadow-lg border border-gray-200 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-gray-500">
            Los campos marcados con
            <span className="text-red-500 mx-1">*</span>
            son obligatorios.
          </p>
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary px-6"
            >
              {loading
                ? 'Guardando...'
                : product
                ? 'Guardar cambios'
                : 'Crear producto'}
            </button>
          </div>
        </div>
      </form>

      {/* Hit Cards section — only after product creation */}
      {!isNewProduct && product && (
        <FormSection
          title="Hit Cards"
          description="Cartas destacadas que pueden aparecer en este producto."
          icon="/images/psa.png"
        >
          {showHitCardForm && (
            <div className="mb-4">
              <HitCardForm
                productId={product.id}
                hitCard={editingHitCard || undefined}
                onSuccess={() => {
                  setShowHitCardForm(false);
                  setEditingHitCard(null);
                  fetchHitCards();
                }}
                onCancel={() => {
                  setShowHitCardForm(false);
                  setEditingHitCard(null);
                }}
              />
            </div>
          )}

          {!showHitCardForm && (
            <button
              type="button"
              onClick={() => {
                setEditingHitCard(null);
                setShowHitCardForm(true);
              }}
              className="btn btn-primary text-sm"
            >
              + Añadir hit card
            </button>
          )}

          {loadingHitCards ? (
            <p className="text-gray-600 text-sm">Cargando hit cards...</p>
          ) : hitCards.length === 0 ? (
            <p className="text-gray-500 text-sm">
              Aún no hay hit cards añadidas.
            </p>
          ) : (
            <div className="grid gap-3">
              {hitCards.map((hitCard) => (
                <div
                  key={hitCard.id}
                  className="bg-gray-50 border border-gray-200 rounded-lg p-3 flex justify-between items-start gap-3"
                >
                  <div className="flex gap-3">
                    <img
                      src={hitCard.imageUrl}
                      alt={hitCard.name}
                      className="w-16 h-22 object-cover rounded border border-gray-300"
                    />
                    <div>
                      <h4 className="font-semibold text-gray-900 text-sm mb-1">
                        {hitCard.name}
                      </h4>
                      <p className="text-xs text-gray-600">
                        Tipo: {hitCard.type}
                      </p>
                      <p className="text-xs text-gray-600">
                        Precio de mercado: €
                        {Number(hitCard.marketPrice).toFixed(2)}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingHitCard(hitCard);
                        setShowHitCardForm(true);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteHitCard(hitCard.id)}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-50 text-red-600 hover:bg-red-100 transition-colors"
                    >
                      Eliminar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </FormSection>
      )}
    </div>
  );
}
