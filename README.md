# QuoteDesk – Electrical Quotation Software

Quotation maker for electrical dealers and distributors. Type a catalogue number and the app fills in the description and MRP from the brand's price list, applies discount and GST, and makes a quotation PDF.

## Run it

You need **Node.js 18 or newer** (https://nodejs.org).

```bash
cd D:\quotation-saas
npm install
npm run dev
```

The app opens at http://localhost:5173. On Windows you can also double-click **start.bat**.

Build for hosting: `npm run build` (output in `dist/`, can be hosted on Netlify, Vercel, Hostinger etc.).

## What it does

| Page | Use |
|---|---|
| **New Quote** | Party details → *Type Cat No.* or *Search product & filters* (e.g. `mccb 100a 4p 36ka`, filters for brand, product, rating, poles, kA, curve) → adjust qty / discount → for MCCBs the app lists matching accessories (spreaders, rotary handles, aux contacts…) → Download PDF, Excel or copy for WhatsApp |
| **Quotations** | All saved quotes: search, open, re-download PDF, copy as new, delete |
| **Price Lists** | Add a price list per brand from Excel/CSV (pick Cat No., Description, MRP columns), set default discount per brand, switch lists on/off, export to Excel |
| **Settings** | Company name, address, GSTIN, logo, quote number prefix, terms, bank details (printed on the PDF) |

Cat numbers with a suffix (e.g. `CS97009B000`) use the MRP of their base number (`CS97009`).

## Product attributes

Each built-in item may carry `[cat, desc, mrp, attrs]` where `attrs` = `{c: category, a: amps, p: poles, k: kA, cv: MCB curve, f: [frames], t: accessory type}`. They were read from the PDF tables, so some are blank. Search words understood: product names (mcb, mccb, rccb, rcbo, acb, contactor, mpcb, relay, isolator, changeover, db), `100a`, `4p`/`fp`/`tpn`, `36ka`, `c curve`, brands (lt, abb, siemens, schneider) and accessory words (spreader, handle, aux, shunt, uv, lug).

## Built-in price lists

- `public/pricelists/lt-lk-esp-2026-08-15.json` – about 3,100 items from the Lauritz Knudsen (L&T) ESP price list effective 15-08-2026.
- `public/pricelists/abb-ep-2026-08-10.json` – about 3,200 items from the ABB Electrification India price list effective 10-08-2026. Codes with `□□` (contactor coil voltage) match any two characters, so typing `1SBL901074R8010` finds `1SBL901074R□□10`.

- `public/pricelists/siemens-allinone-2026-07-01.json` – about 5,500 items from the Siemens All in One price list effective 01-07-2026 (contactors, MPCB, MCCB, ACB, MCB, SINOVA, SINOPLUS…). `..` coil codes are stored as `□□`.
- `public/pricelists/schneider-2026-06-10.json` – about 1,970 items from Schneider Electric India lists: Acti9, MCCB/EasyPact CVS, EasyPact EZC, TeSys (w.e.f. 10-06-2026) and Easy9 (w.e.f. 15-08-2026). TeSys coil codes (`*`) are stored as `□□`.

Descriptions were generated from the PDF tables. Items marked "Price on Request" / "Upon request" are not included.

To ship another built-in list to all users: add its JSON (`{"items":[["CATNO","Description",1234], ...]}`) in `public/pricelists/` and an entry in `public/pricelists/manifest.json`. New lists install automatically on next load.

## Project layout

```
src/
  services/storage.ts   ← ALL saving/loading (IndexedDB today). Swap with API calls for the SaaS backend.
  AppContext.tsx        ← app state: profile, price lists, search index, quotations
  lib/pricing.ts        ← Cat No. search (exact, suffix, text), line and quote totals
  lib/pdf.ts            ← quotation PDF (jsPDF)
  lib/excel.ts          ← price list import/export, quotation Excel
  lib/format.ts         ← ₹ format, dates, amount in words
  components/CatSearch.tsx
  pages/QuoteEditor.tsx, Quotes.tsx, PriceLists.tsx, Settings.tsx
  styles.css            ← light theme (change --brand to re-colour)
```

## Data

Everything is stored in the browser (IndexedDB) on that computer. Clearing browser data deletes it. Different browsers/computers do not share data yet.

## Roadmap to SaaS

1. **Backend + login** – Supabase (Postgres + Auth) or Node/Express + Postgres. Tables: `tenants`, `users`, `price_lists`, `price_items`, `quotes`, `quote_items`. Replace functions in `src/services/storage.ts` with API calls; add `tenant_id` to every row.
2. **Central price lists** – you upload each brand's list once (admin panel); every customer gets it. Customers keep their own discounts.
3. **Plans & billing** – Razorpay subscriptions (e.g. per company per month), trial period, limits by plan.
4. **More** – customer (party) master, follow-ups, quote → order/invoice, WhatsApp/email sending, multi-user with roles, ₹ symbol in PDF via embedded font (Noto Sans).
