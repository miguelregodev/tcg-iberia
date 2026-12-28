# TCG Iberia - Pokémon TCG Premium Ecommerce

A production-ready, premium ecommerce landing page for Pokémon TCG collectors. Built with Next.js 15, TypeScript, Tailwind CSS, Prisma, and Supabase (Postgres + Storage).

## Features

✨ **Public Website**
- Premium dark luxury design
- Dynamic product catalog
- Retail category catalogs list purchasable products first in configured priority order (lower numbers first), followed by sold-out products. Price sorting applies within each group.
- Category, search, and B2B catalogs support a two-handle price slider and ascending/descending price sorting, with separate and combined reset actions. The slider starts at the lowest and highest catalog prices; filtering applies when a handle is released (or after keyboard adjustment), without an Apply button. Prices match the cards (discounted lowest public variant, or sealed wholesale price excluding taxes for B2B); resetting sorting restores the original catalog/relevance order.
- Product detail pages
- The shopping-cart header includes "Vaciar carrito" to remove all items and persist the empty cart.
- Only the `/raw` catalog shows product-card cart buttons: beside the compact price and stock on mobile, and over the product image's bottom-right corner on desktop. Other catalogs use product-detail pages for purchasing.
- Filtered category catalogs with no results offer "Restablecer filtros" to clear price, language, and availability filters while keeping the catalog type and selected sort order.
- Trust/credibility section
- Contact CTA (WhatsApp/Email)
- Mobile-first responsive design
- SEO optimized

🚀 **Tech Stack**
- **Framework**: Next.js 15 (App Router)
- **Language**: TypeScript
- **Styling**: Tailwind CSS with dark theme
- **Database**: Supabase PostgreSQL + Prisma ORM
- **Storage**: Supabase Storage (product-images)
- **Deployment**: Vercel

## Quick Start

### Prerequisites
- Node.js >=18.0
- Supabase account
- Git

### 1. Setup Environment

```bash
cd tcg-iberia
npm install
cp .env.example .env.local
```

### 2. Configure Environment Variables

Edit `.env.local` with your credentials:

```env
DATABASE_URL=postgresql://user:password@host/database
NEXT_PUBLIC_SUPABASE_URL=https://xyzcompany.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=public-anon-key
SUPABASE_SERVICE_ROLE_KEY=service-role-key
ADMIN_PASSWORD=your-secure-password
JWT_SECRET=your-jwt-secret
```

### 3. Setup Database

```bash
npm run prisma:migrate
```

### 4. Start Development

```bash
npm run dev
```

Visit http://localhost:3000

Development servers started with `npm run dev` use a separate compilation
directory for each port (`.next/dev-3000` by default). For an additional local
preview, use `npm run dev -- --port 34122`. This prevents parallel servers from
overwriting chunks and causing `ChunkLoadError`. Production builds still use
`.next`; do not run a production build while development servers are running.

## Admin Panel

### Redsys payments with loyalty points

Points are reserved when checkout starts, so a lower available balance is not
proof of payment. The verified Redsys notification confirms the order and
settles the points in one transaction. Order confirmation emails are attempted
after that transaction commits. For a charged order still pending, verify the
operation in Redsys and check Sentry for `redsys_notification_payment_success`
before asking the customer to retry or changing the order status.

### Party loyalty rewards

When staff finalize a Shared Box or Batalla Party, every participant with a
confirmed, non-refunded spot earns points on the amount they paid. Winning
does not affect the reward. The calculation uses the customer's current tier,
but the payment does not count toward tier upgrades. Rewards use the existing
loyalty checkout settings and program activation; previously finalized Parties
are not credited retroactively.

### Favorites and stock alerts

Open **Favoritos** from the admin landing page or navigation. The report lists
current favorites and existing stock-alert subscriptions, newest first. Filter
by B2C or B2B to see the product, customer, and recorded date (Europe/Madrid).
Alerts include their current status; retail alerts without a linked account
are identified by their subscription email. Removed favorites are not retained.

To run the report integration tests, point `TCG_ADMIN_SAVED_PRODUCTS_TEST_DATABASE_URL`
at a migrated local `tcg_admin_saved_products_test_*` database and run
`npm test -- src/lib/admin-saved-products.integration.test.ts`.

### Revenue & Invoicing

Open `/admin/revenue` from the admin landing card or navigation. The dashboard
defaults to separate B2C/B2B charts and daily tables for the last seven calendar
days, including today. Shared date filters apply to both channels. The combined
view uses the same server-calculated data without refetching or resetting dates.
Charts include zero-revenue days; the daily tables (separate and combined) list
only days with at least one paid order.

- **Channel identification:** retail `Order` rows are B2C; `B2bOrder` rows are B2B,
  linked to `B2bCustomer`. Customer emails and order numbers are not classifiers.
- **Eligibility:** only current `paymentStatus = PAID` counts, enforced in the
  shared [database queries](src/lib/revenue/queries.ts). Other payment statuses,
  including B2B `REFUNDED`, are excluded. Returned orders (retail `status = DEVUELTO`,
  B2B `fulfillmentStatus = RETURNED`) are always excluded, even if still PAID.
  Otherwise lifecycle and fulfillment are independent:
  cancelled-but-still-paid orders remain included until payment status changes.
- **Revenue:** gross `Order.totalAmount` / `B2bOrder.total`, including charged
  shipping and taxes, without deducting costs. Integer cents keep combined totals
  exactly equal to B2C plus B2B. Separate `Shipment` payments are not included.
- **Dates:** confirmed `paymentPaidAt` (retail) / `paidAt` (B2B), grouped and
  filtered in Europe/Madrid, including DST. Legacy PAID orders lacking payment
  timestamps use immutable creation dates, with estimated-date warnings in the
  dashboard and daily details; mutable `updatedAt` is never used.
- **Refund limitations:** partial/loyalty refunds, party refunds that leave the
  order PAID, and corrective invoices do not independently reduce these figures.
  This is a current-PAID gross-revenue report, not a net-refund or profit report.
- **Daily details:** loaded on demand, paginated at 50 orders, with existing
  retail order links and B2B detail-modal deep links
  (`/admin/b2b?tab=orders&orderId=...`). Existing private B2B fiscal documents are
  linked directly; there is no B2C invoice model to reuse.
- **Access/performance:** both revenue APIs verify the signed admin session,
  return uncached data, and aggregate in PostgreSQL. Date ranges are validated
  server-side and capped at 731 days. Recharts loads lazily.
  The [migration](prisma/migrations/20261208190000_revenue_paid_date_indexes/migration.sql)
  adds partial paid-date expression indexes, with no order-model/data changes.

Run focused tests with `npm test -- src/lib/revenue src/app/api/admin/revenue`.
PostgreSQL integration tests are opt-in: set `RUN_REVENUE_INTEGRATION_TESTS=1`
and point **both** `DATABASE_URL` and `DIRECT_URL` only at a dedicated, migrated
local database named `tcg_revenue_test` before running that command.

### B2B custom order items

In the admin create/edit order form, type a product name in **Añadir producto**.
If there are no matches, choose **Añadir «nombre» manualmente** (or press Enter),
then enter the name, quantity and unit price **excluding VAT**. Custom items can
be mixed with catalog products, edited or removed. Prices must be positive, have
at most two decimal places and not exceed EUR 10,000.

Custom items are saved only within the order snapshot: they do not create catalog
products or change stock. Quotes, proformas and invoices include their saved names,
quantities and prices, with the usual discounts, VAT and equivalence surcharge.
After editing an order, reissue its preliminary documents as usual; existing fiscal
documents remain immutable. No database migration is needed.

### B2B final invoices

New final invoice PDFs show the customer's business name, tax ID and billing
address, without contact details or a separate shipping address. When the
billing address is empty, the customer's shipping address is used as the
billing address. Already stored PDFs remain unchanged, including those
recovered during a retry.

### B2B Email Campaigns

Open **B2B > Campañas B2B** to select subscribed customers, compose a message
with paragraphs/bold/links, feature catalog products, preview and confirm sending.
The optional Excel attachment contains every visible catalog product with a positive
B2B price (the same products B2B customers can order). Its only columns are Product and
B2B Price (excl. VAT). Prices reuse `b2bNetPrice(b2bPrice)`. The workbook is generated in memory at dispatch time, never stored.

**Setup**

1. Install dependencies (`exceljs` and `xss`, both with TypeScript types) and
   apply the included migration with `npm run prisma:migrate`.
   ExcelJS's UUID dependency is overridden to the compatible patched 11.1.1 release.
   It enables RLS on the new server-only tables so the Supabase public Data API
   cannot read them. The Prisma connection
   must use the existing server database owner/service role (not anon/authenticated).
2. Keep the existing `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and
   `SMTP_FROM`. Set `NEXT_PUBLIC_APP_URL` to the canonical public **HTTPS** origin.
   Local development previews use the current request origin, including its port;
   actual email sending still requires public HTTPS URLs.
3. Campaigns do not need a Vercel cron or `CRON_SECRET`. Keep the B2B admin page
   open until sending finishes; you can switch between its tabs. If you leave or
   close the page, reopen **Campañas B2B**, choose a campaign under **Campañas
   pendientes**, and click **Continuar envío**. Only that campaign is resumed.
4. Match your SMTP quota using `B2B_CAMPAIGN_INTERVAL_MS` (default 1000, range
   1000–3600000). A global database lease serializes commercial batches; the
   cooldown persists across invocations. Each invocation handles up to five
   recipients and stops starting new recipients after 35 seconds. Provider daily
   limits still apply.
5. Configure the provider's domain authentication (SPF/DKIM/DMARC); DKIM must cover
   `List-Unsubscribe` and `List-Unsubscribe-Post` for RFC 8058 recognition.

**Consent and opt-out**

All existing and new customers default to **not subscribed**: an active B2B account
or prior purchase is not treated as consent. In the customer editor administrators
can inspect preferences/history and record a change. Activation/reactivation requires
explicit consent, a reason/reference to its evidence and confirmation; actor, source
and timestamp are audited, and historical unsubscriptions are preserved. The admin
login is shared: the actor is the configured `ADMIN_EMAIL`, not a per-person identity.
The business must validate consent evidence and retention/legal requirements.

Only active, valid-email B2B accounts with marketing enabled are selectable.
Eligibility is enforced server-side again at creation and immediately before every
individual dispatch, including retries. The campaign interface cannot override a
subscription preference. Transactional order, invoice, payment and account emails
continue independently of this setting.

Every commercial email includes a unique public `/b2b/baja?token=...` opt-out link
and RFC 8058 headers. Tokens contain no customer identifiers, are random 256-bit
values and are stored only as SHA-256 hashes. They do not expire by default,
remain usable for disabled accounts and repeated opt-outs are idempotent.
GET displays a confirmation button without changing the preference, avoiding
accidental opt-outs by link scanners. Submitting the form records an email-link
opt-out; RFC 8058 POST still unsubscribes in one click and records the email-client
source.
The landing page is no-store/noindex/no-referrer. Customer deletion is restricted
while audit, opt-out token or campaign records reference the account; disabling
the account preserves its opt-out links and business history.

**Delivery and recovery**

Campaign history stores the initiator/date and recipient outcomes, without copying
customer profiles or retaining spreadsheets. Mail is individual, never CC/BCC.
`ACCEPTED` means accepted by SMTP, **not confirmed delivered**; the current SMTP
integration has no delivery webhook. Known SMTP rejections can be explicitly retried.
Ambiguous/time-out/interrupted attempts become `UNKNOWN`, are never automatically
resent, and must be reconciled with provider logs. Accepted recipients cannot be
resent by retrying the same campaign. Campaign creation uses an idempotency key.

HTML is allowlist-sanitized and previewed through the same renderer in a sandboxed
iframe; preview sends nothing. Email uses inline styles and an Outlook table fallback.
HTTPS local/Supabase/configured R2 images reuse the Next image optimizer, while other
public catalog image hosts retain their original URL. Validate the first campaign in
your supported email clients before a production mailing.

Navigate to http://localhost:3000/admin and log in with your `ADMIN_PASSWORD`.

### Admin Features
- Add/Edit/Delete products
- Select `3D` when creating, editing, or duplicating a product to set its language to `NONE` automatically. The `/3d` storefront catalog has no language filters, and B2C detail pages show only the Sellado price with no format selector.
- Image upload to S3
- Manage stock and pricing
- Discount previews show the final Sellado price and, for non-3D products, the optional Apertura en directo price ("No configurada" when not set).
- The admin product list shows discounted prices and crossed-out original prices in both Sellado and Apertura en directo columns.
- Toggle product visibility
- Auto-generated product slugs

## API Documentation

**Public Endpoints:**
- `GET /api/products` - List visible products
- `GET /api/products/[slug]` - Get product details

**Admin Endpoints (Protected):**
- `POST /api/admin/products` - Create product
- `PUT /api/admin/products/[id]` - Update product
- `DELETE /api/admin/products/[id]` - Delete product

## Deployment

### Deploy to Vercel

```bash
npm install -g vercel
vercel
```

Set environment variables in Vercel dashboard, then run:
```bash
vercel env pull .env.production.local
npm run prisma:migrate
```

## Development Commands

```bash
npm run dev              # Start dev server
npm run build            # Build for production
npm start                # Start production server
npm run prisma:migrate   # Run database migrations
npm run prisma:studio    # Open Prisma Studio
npm run lint             # Lint code
```

## B2B Sealed / No Shrink inventory

- `Product.stock` remains the physical Sealed pool shared by B2C, live opening,
  and B2B Sealed. It is not copied into another inventory.
- `Product.noShrinkStock` is an independent, B2B-only pool.
  `b2bPrice` prices Sealed; `b2bPriceNoShrink` prices No Shrink. Both retain the
  existing stored-price-to-net conversion (`b2bNetPrice`); VAT and shipping rules
  are unchanged. Only a positive configured price **and** positive variant stock
  make a variant purchasable.
- New B2B orders deduct stock atomically on submission, including pending
  requests/quotations. Edits release old quantities and acquire new ones in the
  same transaction. Cancellation/rejection releases a new order's inventory
  exactly once. Returns/refunds do not automatically restock: inspect returned
  goods and adjust the appropriate variant in administration.
- Legacy orders have `inventoryDebited=false`; cancelling them never creates
  inventory. Legacy cart/order lines without a variant read as `SEALED`.
  Existing order JSON and issued documents are not rewritten.
- Admin inventory adjustments and B2B order movements are recorded in
  `B2bInventoryMovement`. Product IDs remain in this audit trail after catalog
  deletion. The admin product table and form expose both stock quantities.
- The authenticated Excel export has Product, Language, Variant and numeric
  B2B Price (excl. VAT) columns, one row per configured positive variant price
  (including out-of-stock variants).

### Deployment

Back up the database, then run `npm run prisma:migrate` and
`npm run prisma:generate` before deploying the new application. The additive
`20261204130000_b2b_no_shrink_inventory` migration preserves all Sealed stock and
historical orders; all existing No Shrink quantities start at **zero** with no
configured price. Administrators must explicitly configure/restock No Shrink.
Do not run a database reset or copy Sealed stock into No Shrink.

No new production environment variables are required. The Sealed nonnegative
constraint is installed `NOT VALID` to preserve any legacy negative rows while
rejecting future negative writes. Inspect/correct any such rows against physical
inventory before separately validating `Product_stock_nonnegative`.

For PostgreSQL integration tests, apply migrations to a disposable local
database named `b2b_variants_test`, then set `B2B_TEST_DATABASE_URL` to its
`postgresql://...@127.0.0.1:<port>/b2b_variants_test` URL and run
`npm test -- src/lib/b2b/inventory.integration.test.ts`. These tests create and
clean up their own fixtures; without that variable they are skipped. Never
point integration tests at production.

## Design

- Dark luxury theme with gold accents
- Mobile-first responsive design
- Premium component library
- Smooth animations and transitions
- Optimized images with Next.js Image

## Security

- Admin password in environment variables
- Secure HttpOnly cookies
- AWS credentials with IAM roles
- CORS configured for S3
- Input validation on all endpoints

## Future Ready

Architecture supports:
- User authentication
- Shopping cart & checkout
- Payment processing (Stripe)
- Order management
- Email notifications
- Analytics dashboard