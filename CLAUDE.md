# Latch Billing — notes for Claude

GST invoicing web app for Latch Infinity Private Limited (Bengaluru, GSTIN 29AAFCL7230F1ZI). It replaces two Excel files: a per-invoice template and a monthly invoice register (`LI_<Mon>_<Year>.xlsx`). Read `README.md` for the feature list and business rules.

## Status

- **Data lives in Cloudflare D1** (database `latchbilling`, binding `DB`), shared by everyone signed in. Nothing business-related is stored in browsers. `src/lib/store.tsx` loads `/api/data` and sends each change to the API; `worker/index.ts` is the API. Schema: `migrations/`.
- **Sign-in is email + 6-digit PIN** (`src/pages/SignIn.tsx`, `/api/login`):
  - Approved people are rows in the `users` table; add one with `wrangler d1 execute DB --remote --command "INSERT INTO users (email,name) VALUES (...)"` and add the email to the Access policy.
  - PINs are HMAC-peppered (Worker secret `PIN_PEPPER`), salted, PBKDF2-hashed. 5 misses → 15-minute lock; 10 → locked until a new PIN is set; 20 misses per IP per hour → blocked.
  - Setting or resetting a PIN needs a Cloudflare Access email code: the Access app guards only `/api/setup/*`, and the Worker verifies the Access JWT (`ACCESS_AUD`, `ACCESS_TEAM_DOMAIN` in `wrangler.jsonc`).
  - Sessions: random token in `__Host-lb_session` (HttpOnly, Secure, SameSite=Strict, 12 h); only its SHA-256 is stored. Writes must be same-origin JSON.
- **Payments (money out)**: `payees` (employees, consultants, vendors, landlord) and `payments` (8 categories: salary, consultant, product, service, rent, welfare, travel, misc; GST input, TDS, paid/due) in D1 via `/api/payees/:id` and `/api/payments/:id`. Pages: `Payments.tsx`, `Team.tsx`; logic in `src/lib/payments.ts`, `src/lib/flows.ts`.
  - Run payroll picks a month (this or an earlier one), a pay date (an earlier month defaults to its last day, marked paid) and shows a preview first; people who joined after that month are skipped; its entries carry `payment.payroll = <yyyy-mm>`, and "Undo payroll" removes that month's ones still unpaid (paid ones stay). Entries made before this tag existed cannot be undone in bulk.
  - Their invoice number (`payment.billNo`): asked on every payment except salaries; consultant, product, service and rent payments without one show "Add invoice no." and a "No invoice no." filter tab, and opening one focuses that field. In the payments export as "Their Invoice No.".
  - Upload a bill (`PaymentForm.tsx`, `src/lib/readBill.ts`, Worker `/api/extract-bill`): a PDF or photo of a supplier's invoice or receipt fills in the form. A PDF that names fonts has real text and is sent alone; the Worker reads its text with the fast text model (`EXTRACT_MODEL`). Scanned PDFs (no fonts) are drawn by the browser with pdf.js (lazy-loaded, preloaded when the upload box is pressed) and the page picture is read with `@cf/meta/llama-4-scout-17b-16e-instruct`. If the text alone finds nothing (422), the browser retries once with the picture. The Worker tries text, text + picture, picture, then picture without the schema, and stores nothing. The form then matches the payee (GSTIN, PAN, name), sets TDS on the value before GST, marks paid/due, and shows notes to check: TDS, reverse charge, a bill not addressed to Latch's GSTIN, totals that don't add up, an invoice number already recorded. An unknown sender can be added as a payee with its GSTIN, PAN and bank account. The file itself is not kept.
  - Bills in another currency (`payment.currency`, `foreignAmount`, `fxRate`; no migration): the form shows Currency, Bill amount and Rate (₹ per unit) with a **Market rate** button (Worker `GET /api/fx?from=USD&date=`, European Central Bank rates through Frankfurter, open.er-api.com as a fallback, cached a day). ₹ amount = bill amount × rate; typing the ₹ amount from the bank statement recalculates the rate. An uploaded foreign bill fills these in and fetches the rate. No reverse-charge GST is tracked (the user's choice). The list shows "USD 118 @ ₹86.27"; the export adds Bill Currency, Bill Amount and Rate.
  - Deductions (`deductionsFor`): employees are paid the full salary less ₹200 professional tax (`payee.profTax`, `payment.pt`, due to the state by the 20th); consultants less 10% TDS (194J). Paid out = amount − TDS − PT.
  - Team sheet upload (`src/lib/importTeam.ts`, `TeamSetup.tsx`): the joining form's Excel (Timestamp, Full Name, Designation, Date of Joining, … LinkedIn Profile URL) adds or updates team members; personal details go in `payee.profile` (JSON, no migration). Matching is by PAN, then name. Only http(s) links are kept. The owner then picks employee/consultant and the monthly amount per person.
- **Roles**: `users.role` is `owner` or `staff` (migration 0002). Staff never receive or write salary/consultant payments or employee/consultant payees (server-enforced). Today all three users are `owner` by the user's choice; new users default to `staff`.
- **Overview** (`Dashboard.tsx`): month chips, "Where <Month>'s money went", four shares (Kept, Salaries, Consultants, Other costs), a three.js ring (`Ring3D.tsx`, lazy-loaded; flat SVG fallback) that tips into 3D and lifts the hovered piece, kept-by-month capsules (`KeptChart.tsx`), coming up and latest invoices.
- **Demo build**: `VITE_DEMO=1 npx vite build --outDir dist-demo` gives a no-login copy on fictional sample data (`src/lib/demo.ts`) used for private previews; the real build excludes it.
- **Preview builds share the production D1 database.** Pushing a non-main branch makes Workers Builds upload a preview version bound to the live data, so push branches only when that is acceptable; apply new migrations to the live database before the code that needs them reaches `main`.
- Browsers that still hold the old localStorage data (`latchbilling.v1`) are offered a one-time move into D1.
- **Live app:** https://latch-billing.data-3c4.workers.dev
  - Cloudflare Workers Builds (Worker `latch-billing`) redeploys on every push to `main`. Build command `npm run build`; deploy command `npx wrangler deploy --name latch-billing --assets ./dist --compatibility-date 2026-11-20`; build variable `NODE_VERSION=22` (also pinned in `.node-version`). If a build log says "Installing nodejs 2", that variable has a wrong value: the build variable wins over the file.
  - `wrangler.jsonc` configures the Worker, its assets (`dist`) and D1. Static security headers are in `public/_headers`.
  - The repo is not the place for business data: never commit the real SBI account or real client data. Bank details are entered in Settings.
  - The old GitHub Pages demo workflow was removed.

## Commands

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # tsc -b, worker type-check, vite build; must pass before pushing
```

Local full stack: `npm run build`, put `PIN_PEPPER=...` and `DEV_ACCESS_EMAIL=you@latchinfinity.com` in `.dev.vars` (git-ignored; the email stands in for Access on localhost only), run `npx wrangler d1 migrations apply DB --local`, insert a user, then `npx wrangler dev`.

No test suite yet. Verify UI changes in a browser at desktop (1440×900) and phone widths (iPhone 13, iPhone SE). On phones, check that the page never scrolls sideways.

## Stack and layout

- React 19, TypeScript and Vite. No router or UI library.
- Hash routes live in `src/lib/router.ts`; `vite.config.ts` uses `base: './'` so the build works at any address.
- `src/lib/`: types, GST rules (`gst.ts`), amount in words (`words.ts`), formatting, Excel export, motion hooks.
- `src/components/`:
  - `Brand.tsx`: symbol, lines, climb and nest SVG devices.
  - `InvoiceDocument.tsx`: the A4 paper.
  - `FitPaper.tsx`: scales the paper to its container.
  - `Intro.tsx`, `CommandBar.tsx` (⌘K), `Portal.tsx`.
- `src/pages/`: Dashboard, Invoices (register), InvoiceView, Composer (the four-step new/edit invoice flow), Clients, Settings.
- All styles are in `src/styles.css`. The phone layout lives in the `@media (max-width: 900px)` block.

## Brand rules (Latch Infinity Brand Lookbook, Edition 01, 2026)

- **Colour:**
  - Deep `#333A32` and Mint `#B1F7BB` are the core.
  - Ice (`#2E3542` / `#B4E2FF`) and Lilac (`#37323F` / `#D8CCFF`) are expressions, used for IGST and export badges and in the money views.
  - Each family has an 11-step ramp from its dark to its light value (the Lookbook strips): `--green-0…10`, `--ice-0…10`, `--lilac-0…10` in `styles.css`, plus `--ice-soft` / `--lilac-soft` tints. Pick colours from these rather than inventing new ones.
  - Money colours: Kept = Mint, Salaries = Deep green, Consultants = Ice, Other costs = Lilac (Overview ring and shares, Payments chips and bars). Coming up marks tax in Lilac and payments in Ice; Kept-by-month walks the Green ramp to Mint.
- **Type:** Archivo, with headlines at `font-stretch: 125%` (Archivo Wide). Headlines are regular weight, never bold, with a small grey intro above them.
- **Geometry:**
  - Every graphic device uses one stroke weight and the 57° latch angle.
  - Parallel lines and bands keep equal spacing on the diagonal. `Brand.tsx` computes true offsets with concentric arcs; keep that if you touch it.
- **Motion:**
  - Entrance animations must end on `transform: none` and `filter: none`. Otherwise `position: fixed` bars inside the page stop being fixed.
  - Respect `prefers-reduced-motion`.

## Business rules (see `src/lib/gst.ts`)

- **Invoice number:** `<FY><prefix><seq>`, e.g. `2627INLI00036`. The running number restarts every April.
- **GST type:** compare the client's state code (first two digits of the GSTIN) with the company's (29):
  - Same state: CGST + SGST, half the rate each.
  - Different state: IGST.
  - Non-INR invoices: zero-rated export (LUT).
- **TDS:** a percentage of the taxable value. It is not printed on the invoice. "After TDS" = taxable value − TDS, as in the Latch register (e.g. ₹50,000 − 10% = ₹45,000).
- **Register columns** (`LI_<Mon>_<Year>.xlsx`, mirrored by the Invoices table and the export): Sl. No., Year, Month, Short Name, Billing Name, Address, GSTIN (NA if none), email, Invoice Name, Invoice Number, Invoice Date, Currency, Invoice Amount, Original Currency (taxable), GST, After TDS. Clients keep a short name (register) and a billing name + address (printed under Bill To).
- **Invoice paper** matches the company's Excel invoice line for line (the user asked for no extra fields such as place of supply or reverse charge): supplier block (name, address, email, website; phone/CIN only if set), Tax Invoice / number / date / GSTIN, Bill To with Invoice Date and Customer GSTIN, SL No. · Description · HSN/ SAC · Quantity · Rate · Amount, Subtotal, Tax Rate, Tax (with IGST or CGST + SGST noted), Total, Amount in words, Payment Details, signature (stored in D1, never in the repo). Amounts print as "₹ 3,00,000" (paise only when present).
- The paper is exactly one A4 page (`@page { margin: 0 }`, fixed 1123 px height). Ligatures and tabular figures are off inside `.doc` so the PDF text layer keeps "Infinity" and the digits.

## Open items

- **GST rate options:** currently 0/5/12/18/28%. The Sept 2025 reform moved most items to 5% and 18% (with 40% for luxury/sin goods). The user still has to confirm whether to change the options to 0/5/18/40.
- **TDS default per client:** proposed (2% under the contracts rules vs 10% for professional fees); confirm with the user's CA.
- **Payment tracking:** paid or pending, TDS actually deducted.
- **Server PDF and emailing invoices.**
- **Spacing:** the user's spacing screenshot never arrived.
