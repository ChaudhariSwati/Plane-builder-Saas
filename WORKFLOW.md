# Panel Builder SaaS (QuoteDesk) – End-to-End Project Workflow

This handbook defines both:
1. **Part I — Product & Operations Workflow:** How a customer moves end-to-end across **Leads → Site Visit → Quotation → Payments → Inventory & Dispatch → Complaints**, supported by **HRMS**, **Reports**, and **Settings** (aligned with the handwritten domain blueprint and the CRM UI architecture).
2. **Part II — Engineering & Delivery Workflow:** How code, built-in price lists, pull requests, automated checks, and releases move safely from issue to production in `pannel-builder-saas`.

---

# Part I — Product & Operations Workflow

## 1. End-to-End Business Lifecycle

```mermaid
flowchart LR
    A["1. Leads\n(Capture, Assign, Follow-up, Site Visit)"] --> B["2. Quotation\n(Built in GitHub / QuoteDesk)"]
    B -->|Quote Accepted| C["3. Payments\n(Advance, Milestones, Balance)"]
    C --> D["4. Inventory Check & Reserve\n(Switchgear, Panels, Accessories)"]
    D --> E["5. Dispatch\n(Items Sent, Driver, Mobile, E-Way Bill)"]
    E -->|Deduct Stock| D
    E --> F["6. Handover & Complaints\n(Service Tickets, SLA, Spares)"]
    H["HRMS\n(Employees, Roles, Attendance)"] -.->|Assign Staff| A
    H -.->|Drivers & Engineers| E
    H -.->|Technicians| F
    R["Reports & Settings\n(Dashboards, GST, Company, Price Lists)"] -.-> A
    R -.-> B
    R -.-> C
    R -.-> E
    R -.-> F
```

---

## 2. UI Shell & Information Architecture (CRM Layout Standard)

Model the application shell after a clean, two-tier SaaS CRM workspace:

### Top Navigation Bar
- **Global Search:** Search leads, quotes, parties, and dispatches by name, mobile, city, or quote/cat number.
- **Plan / Workspace Badge:** Active subscription tier badge (e.g., `Pro plan`).
- **Notifications Bell:** Due/overdue follow-ups, scheduled site visits, pending payments, low-stock alerts, and open complaint SLAs.
- **User Profile & Role:** Logged-in user name and role badge (e.g., `Admin`, `Sales`, `Accounts`, `Dispatch`, `Technician`).

### Collapsible Left Sidebar (Grouped Navigation)
| Group | Menu Items | Status |
|---|---|---|
| **Sales & Pre-Sales** | `Leads`, `Quotations`, `Site Visits` / `Documents` | `Quotations` implemented; `Leads` & `Site Visits` planned |
| **Projects & Execution** | `Payments`, `Dispatch`, `Inventory`, `Installation / Handover`, `Complaints` | Planned |
| **People & Admin** | `HRMS`, `Reports`, `Price Lists`, `Settings` | `Price Lists` & `Settings` implemented; `HRMS` & `Reports` planned |

### Standard Form & Page Conventions
- **Breadcrumbs & Header:** Always display clear navigation context (e.g., `Leads > New` → **New lead**).
- **Card-Based Sections:** Group inputs inside clean titled cards (e.g., **Contact details**) with a 2-column responsive grid, explicit `*` required markers, and sensible defaults (e.g., `City`, `State`).

---

## 3. Module-by-Module Operational Workflow

### 3.1 Leads (`Leads > New`, Follow-Ups & Site Visits)
**Goal:** Capture every inbound inquiry, assign ownership immediately, and prevent dropped follow-ups.

1. **Lead Capture (`Contact details`):**
   - **Required:** `Customer / business name *`, `Mobile *`, `City *`
   - **Optional:** `Alternate mobile`, `Email`, `Address`, `District`, `State`, `Pincode`
   - **Source & Requirement:** Lead source (walk-in, call, referral, channel partner), panel/load summary, notes.
2. **Employee Assignment:**
   - Assign an owner (`employeeId` from **HRMS**) immediately on creation or triage.
   - Reassignment logs previous owner, new owner, and timestamp.
3. **Follow-Up Loop (Core Daily Action):**
   - Every active lead must have a `nextFollowUpAt` date/time.
   - Two explicit one-click actions on every follow-up:
     - **Reschedule:** Pick a new date/time and log reason/call note (never overwrite history; append to activity timeline).
     - **Mark Done:** Complete current follow-up with outcome (`Interested`, `Site Visit Needed`, `Quote Requested`, `Lost`) and prompt for next step if lead remains open.
4. **Site Visit:**
   - Schedule a site visit from a lead with assigned engineer (`HRMS`), visit date/time, site address, and technical checklist (panel dimensions, incoming supply, earthing/cable entry, load details).
   - Completing a site visit marks visit status `Completed` and enables one-click **Create Quotation** pre-filled with the lead's party details.

**Lead Status Flow:** `New` → `Contacted` → `Follow-Up Scheduled` → `Site Visit Scheduled` → `Quoted` → `Won` / `Lost`

---

### 3.2 Quotation *(Existing Module — QuoteDesk on GitHub)*
**Goal:** Generate accurate, brand-priced electrical panel & switchgear quotations in minutes.

1. **Create from Lead or Standalone:** Pre-fill `Party` (`name`, `mobile`, `address`, `gstin`) from a Lead or enter manually.
2. **Catalogue & Product Search (`src/lib/pricing.ts`):**
   - Search built-in brand lists (L&T / Lauritz Knudsen, ABB, Siemens, Schneider) or custom imported Excel/CSV lists.
   - Supports exact Cat No., suffix fallback (`CS97009B000` → `CS97009`), coil placeholders (`□□`), and natural text (`mccb 100a 4p 36ka`), plus automatic MCCB accessory suggestions (`AccessoryPanel`).
3. **Pricing & Tax:** Apply brand default or line-level discount (`%`), quantity, and GST rate (`defaultGst` from Settings).
4. **Output & Sharing:** Export **PDF** (`src/lib/pdf.ts`), **Excel** (`src/lib/excel.ts`), or formatted **WhatsApp** summary.
5. **Conversion:** When a quote is approved by the customer, convert it into an active **Project / Order** (`quoteId` linked) to unlock **Payments**, **Inventory reservation**, and **Dispatch**.

**Quote Status Flow:** `Draft` → `Sent` → `Revised` → `Approved` / `Rejected` / `Expired`

---

### 3.3 Payments
**Goal:** Track every rupee received against a converted quote/project before and after dispatch.

1. **Payment Schedule:** Link to `quoteId` / `projectId` and `partyId` (auto-calculated from quote grand total).
2. **Record Transactions:** Capture amount, payment date, mode (`UPI`, `NEFT/RTGS`, `Cheque`, `Cash`), reference/UTR number, milestone (`Advance`, `Before Dispatch`, `On Delivery`, `Final`), and notes.
3. **Live Ledger:** Automatically compute **Total Order Value**, **Total Paid**, and **Balance Due**.
4. **Dispatch Gate (Policy Check):** Flag unpaid advance/pre-dispatch balances clearly on the Dispatch screen (allow admin override with reason if credit terms apply).

**Payment Status Flow:** `Unpaid` → `Partially Paid` → `Paid` (plus `Overdue` alerts in Notifications)

---

### 3.4 Dispatch & Inventory (Connected Workflow)
**Goal:** Ensure stock accuracy and full traceability of every item leaving the warehouse.

#### Inventory
1. **Item Master:** Track panel enclosures, switchgear (`Cat No.`, brand, unit, current stock, reserved stock, reorder level), and consumables/accessories.
2. **Stock Movements:** Every inward purchase (GRN), project reservation, outward dispatch, return, or complaint replacement writes an immutable ledger entry (`+qty` / `-qty`, `referenceId`, `userId`, `timestamp`).
3. **Low-Stock Alerts:** Trigger notification when `availableStock <= reorderLevel`.

#### Dispatch (*"kya kya dia — driver, mobile, e-way"*)
1. **Create Dispatch Note (Challan):** Linked to `quoteId` / `projectId` (or standalone order).
2. **Itemized Packing List (`kya kya dia`):** Select items and quantities from the approved quote/inventory (`cat`, `desc`, `qtyDispatched`, `serial/batch` if applicable). Supports partial/split dispatches.
3. **Logistics & Compliance Details:**
   - **Driver Name** (select from HRMS drivers or enter external transporter)
   - **Driver Mobile**
   - **Vehicle Number**
   - **E-Way Bill Number & Date** (required above GST threshold)
   - **Dispatch Date & Delivery Address**
4. **Stock Deduction & Delivery Confirmation:**
   - Marking dispatch as `Dispatched` automatically deducts quantities from **Inventory**.
   - Marking `Delivered` captures delivery timestamp / proof of delivery (POD) and moves the project to **Installation / Handover** (or **Completed**).

**Dispatch Status Flow:** `Pending Packing` → `Ready` → `Dispatched` → `In Transit` → `Delivered`

---

### 3.5 Complaints (Post-Delivery Service & AMC)
**Goal:** Resolve customer issues fast with clear accountability and spare-part tracking.

1. **Log Complaint:** Link to existing Customer / Quote / Dispatch (or create new ticket with customer mobile, site address, issue category, priority `Low/Medium/High/Critical`, and description/photos).
2. **Assign Technician:** Pick an engineer/technician from **HRMS**.
3. **Resolution & Spares:** Record site visit notes, replaced parts (linked to **Inventory** deduction if spares are issued), and customer sign-off.
4. **Closure:** Track open duration vs. SLA target and mark `Resolved` / `Closed`.

**Complaint Status Flow:** `Open` → `Assigned` → `In Progress` → `Waiting for Spares` → `Resolved` → `Closed`

---

### 3.6 HRMS (People & Roles)
**Goal:** Centralize staff records so every operational module has verified assignees and role-based access.

1. **Employee Directory:** Name, mobile, email, role (`Admin`, `Sales`, `Site Engineer`, `Dispatch / Driver`, `Accounts`, `Technician`), department, joining date, active/inactive status.
2. **Attendance & Availability:** Daily check-in/out or leave status (helps managers avoid assigning follow-ups, site visits, or complaints to staff on leave).
3. **Role-Based Access Control (RBAC):** Restrict sensitive actions (e.g., discount overrides, deleting quotes/payments, changing company GST/bank details, managing users).

---

### 3.7 Reports & Settings
- **Reports:**
  - **Sales & Leads:** Leads by source/city/employee, overdue follow-ups, site visit conversion rate, quote win/loss ratio.
  - **Finance:** Quote value vs. payments collected, pending receivables aging.
  - **Operations:** Inventory valuation & low-stock items, dispatch register (with E-Way Bill numbers), open vs. resolved complaints & average resolution time.
- **Settings (extends `src/pages/Settings.tsx`):**
  - Company profile (`name`, `address`, `phone`, `email`, `gstin`, `logo`, `terms`, `bankDetails`, `quotePrefix`, `nextQuoteNo`, `defaultGst`).
  - Numbering prefixes for Leads, Projects, Payments, Dispatch Challans, and Complaints.
  - Price list management (`src/pages/PriceLists.tsx`), staff roles, and subscription/plan management.

---

## 4. Cross-Module Data Linkage

Every downstream record keeps traceable foreign keys back to its origin so nothing is re-typed:

| Record | Links To | Key Fields Carried Forward |
|---|---|---|
| `Lead` | `assignedEmployeeId` | Customer name, mobile, alternate mobile, email, address, city, district, state, pincode |
| `SiteVisit` | `leadId`, `engineerId` | Site address, visit date, technical requirements |
| `Quote` | `leadId` (optional), `createdBy` | `Party` details, quoted items, discounts, GST, total |
| `Payment` | `quoteId` / `projectId`, `receivedBy` | Order total, paid amount, mode, UTR/reference, milestone |
| `Dispatch` | `quoteId` / `projectId`, `driverId` | Dispatched items (`kya kya dia`), driver name, driver mobile, vehicle no., E-Way bill |
| `InventoryMovement` | `itemId`, `dispatchId` / `complaintId` | Qty delta (`+/-`), movement type, actor |
| `Complaint` | `customerId` / `quoteId` / `dispatchId`, `technicianId` | Issue summary, priority, spares used, resolution notes |

---

# Part II — Engineering, Git & Delivery Workflow

## 5. Architecture & Ownership Boundaries

Keep changes aligned with the existing module boundaries in `pannel-builder-saas`:

| Path | Responsibility | Change Rules |
|---|---|---|
| `src/services/storage.ts` | IndexedDB (`quotedesk` v1: `kv`, `priceItems`, `quotes`) | Preserve backward compatibility with existing browser data; future SaaS API swap happens here without changing UI callers. |
| `src/lib/pricing.ts` | Natural-language search (`parseQuery`, `PriceIndex`), accessory matching, line & quote totals | Any logic change requires updating/adding unit tests in `tests/pricing.test.mjs`. |
| `src/lib/format.ts` | `round2`, `catKey`, currency formatting, Indian amount-in-words, date helpers | Any logic change requires updating/adding unit tests in `tests/format.test.mjs`. |
| `src/lib/pdf.ts` | Quotation PDF generation (`jsPDF`, `jspdf-autotable`) | Built-in PDF fonts lack the `₹` glyph and currently use `Rs. ` until Noto Sans embedding. |
| `src/lib/excel.ts` | Excel/CSV price-list import & quotation export (`xlsx`) | Keep Excel parsing defensive; never trust unvalidated user spreadsheet columns. |
| `src/pages/`, `src/components/` | React UI (`QuoteEditor`, `Quotes`, `PriceLists`, `Settings`, `CatSearch`, `ProductFinder`, `AccessoryPanel`) | Keep business math in `src/lib/` rather than duplicating calculations in components. |
| `public/pricelists/` | Built-in brand JSON lists + `manifest.json` | Must pass `npm run validate:pricelists`. |
| `scripts/` | Repository automation (`validate-pricelists.mjs`) | Must stay runnable on Node 22 with zero external setup. |
| `tests/` | Automated unit tests (`node --test` + `ts-loader.mjs`) | Run on every PR via `npm test`. |

---

## 6. Branching & Naming Strategy

`main` is the single source of truth—it must always build, pass checks, and be safe to deploy. **Never push directly to `main`.**

| Prefix | Purpose | Example |
|---|---|---|
| `feature/` | New product modules or capabilities | `feature/leads-module` |
| `fix/` | Bug fixes | `fix/gst-rounding` |
| `data/` | Built-in price list additions or updates | `data/abb-price-update` |
| `chore/` | Tooling, CI, docs, dependencies, refactors | `chore/project-workflow` |
| `release/` | Version bump / release prep | `release/v1.1.0` |

**Rules:**
- One logical task/module slice per branch; keep PRs small enough to review in 15–30 minutes.
- Delete remote and local branches immediately after merging.

---

## 7. Daily Development Cycle

### Prerequisites
- **Node.js 22** (required for native TypeScript stripping in `npm test`; Node 18+ works for Vite dev/build).

### Step-by-Step Workflow
1. **Pick or file an issue** using `.github/ISSUE_TEMPLATE/` (`bug_report.md`, `feature_request.md`, or `pricelist_update.md`) and assign it to yourself.
2. **Branch from up-to-date `main`:**
   ```bash
   git switch main
   git pull
   git switch -c feature/short-name
   ```
3. **Install & run locally:**
   ```bash
   npm install
   npm run dev
   ```
   App opens at `http://localhost:5173`. (On Windows, `start.bat` also installs packages if needed and runs `npm run dev`.)
4. **Commit small, logical changes** using conventional prefixes (`feat:`, `fix:`, `data:`, `docs:`, `refactor:`, `test:`, `chore:`):
   ```bash
   git commit -m "feat(leads): add follow-up reschedule and mark-done actions"
   ```
5. **Run all local verification gates before pushing:**
   ```bash
   npm run check
   ```
   (`npm run check` runs `validate:pricelists`, `test`, `typecheck`, and `build` in sequence.)
6. **Push & open a Pull Request:**
   ```bash
   git push -u origin feature/short-name
   ```
   Fill out every section of `.github/pull_request_template.md`, link `Closes #<issue>`, and confirm CI passes.
7. **Review & Merge:**
   - Require passing `.github/workflows/ci.yml` checks and at least 1 reviewer approval (`@adiiiiiitya92-prog` per `.github/CODEOWNERS`).
   - Use **Squash and merge**, then delete the feature branch.

---

## 8. Automated Quality Gates (CI/CD)

Every `push` to `main` and every `pull_request` targeting `main` runs `.github/workflows/ci.yml`:

| Gate | Command | What it verifies |
|---|---|---|
| Clean install | `npm ci` | `package.json` and `package-lock.json` are strictly in sync |
| Price list integrity | `npm run validate:pricelists` | `manifest.json` schema, unique IDs/files, `YYYY-MM-DD` dates, non-empty item rows, valid MRPs, no orphan `.json` files |
| Unit tests | `npm test` | Business logic in `src/lib/` (`node --import ./tests/ts-loader.mjs --test`) |
| Type checking | `npm run typecheck` | `tsc --noEmit` with `strict`, `noUnusedLocals`, `noUnusedParameters` |
| Production bundle | `npm run build` | `tsc --noEmit && vite build` produces deployable `dist/` |

**Additional automation:**
- Concurrency group cancels superseded CI runs when new commits are pushed to an open PR.
- `.github/dependabot.yml` opens weekly dependency update PRs for `npm` and `github-actions`.

---

## 9. Definition of Done (DoD)

A PR is ready to merge only when **all** of the following hold:
- [ ] `npm run check` passes locally and CI is green on GitHub.
- [ ] New or changed logic in `src/lib/` has unit tests in `tests/`.
- [ ] Relevant manual QA checks (Section 10) pass for touched flows.
- [ ] Backward compatibility preserved: existing quotes, company profile, and price lists in IndexedDB (`quotedesk` v1) still load cleanly.
- [ ] No passwords, API keys, `.env*` files, or real customer quotes/PII are committed.
- [ ] `README.md` and `WORKFLOW.md` updated if setup, scripts, or behaviour changed.

---

## 10. Manual QA Regression Matrix

Run the checks relevant to your PR (run **all** checks before any release):

| Area | Verification steps |
|---|---|
| **Catalogue & natural search** | Search exact Cat No., suffixed Cat No. (`CS97009B000`), coil placeholder (`1SBL901074R8010`), and text (`mccb 100a 4p 36ka`); confirm MCCB accessories populate by frame/poles. |
| **Pricing & GST math** | Change quantity, line discount, and GST rate; verify line net rate, MRP total, total discount, GST, and grand total match manual calculation. |
| **IndexedDB persistence** | Save a quote, reload the browser, reopen it from **Quotations**, copy as new, edit, and delete. |
| **Exports** | Download quotation **PDF** and **Excel**, and test **WhatsApp** clipboard copy formatting. |
| **Excel/CSV import** | Import a brand sheet on **Price Lists**, map columns (`Cat No.`, `Description`, `MRP`), toggle enable/disable, and export back to Excel. |
| **Company Settings** | Save company name, GSTIN, logo, quote prefix, terms, and bank details; verify they persist across reload and render correctly on the generated PDF. |

*(Extend this matrix with Lead follow-up/site-visit, Payment balance, Dispatch stock deduction, Complaint closure, and RBAC checks as each phase ships.)*

---

## 11. Built-in Price List Update Runbook (`data/` branches)

1. Create a `data/<brand>-<yyyy-mm>` branch from `main`.
2. Add the new JSON file under `public/pricelists/` with the effective date in the filename (e.g. `abb-ep-2026-08-10.json`), formatted as `{"items":[["CATNO","Description",1234,{...}], ...]}`.
3. Update `public/pricelists/manifest.json`:
   - If adding a new list, add a unique `id`, `brand`, `name`, `effectiveDate` (`YYYY-MM-DD`), `file`, `defaultDiscount`, and `version: 1`.
   - If updating an existing list, **increment its `version` integer** so existing users' browsers automatically reinstall it on next load.
4. Run `npm run validate:pricelists` and confirm zero errors or orphan `.json` files.
5. Spot-check at least **10 random items** (Cat No., description, MRP, and attributes) against the manufacturer Excel/PDF in `price-lists-excel/`.
6. Test in a browser that already has the previous version installed in IndexedDB and confirm the new item count and prices load cleanly.

---

## 12. Security & Repository Hygiene

- **Secrets:** `.env` and `.env.*` (except `!.env.example`) are git-ignored. Never hardcode API keys, database URLs, or payment secrets in `src/`.
- **Customer Privacy:** Never commit real customer names, phone numbers, GSTINs, or quotations into tests, fixtures, or docs.
- **Least-Privilege CI:** Keep `permissions: contents: read` in `.github/workflows/ci.yml`.
- **Dependency Risk (`xlsx`):** `xlsx@0.18.5` is tracked for replacement/hardening in Phase 1; do not add unvetted browser file parsers without reviewing bundle size and security advisories.

---

## 13. Release & Rollback Runbook

### Release
1. Ensure `main` is green in CI and run the full **Manual QA Regression Matrix** (Section 10) on `main`.
2. Open a `release/vX.Y.Z` or `chore/bump-vX.Y.Z` PR updating `"version"` in `package.json` and merge via PR.
3. Pull the merged `main` commit and create an annotated SemVer tag:
   ```bash
   git switch main
   git pull
   git tag -a v1.1.0 -m "Release v1.1.0"
   git push origin v1.1.0
   ```
4. Build and deploy `dist/` (`npm run build`) to the static host (Netlify / Vercel / Hostinger).

### Rollback
- **Hosting rollback:** Redeploy the previous release tag (`git checkout v1.0.0 && npm ci && npm run build`) or revert via the host's deployment history.
- **Code rollback:** Open a revert PR on `main` (`git revert <bad-commit>`) rather than force-pushing `main`.

---

## 14. GitHub Repo Settings Checklist (One-Time Admin Setup)

Enable in GitHub **Settings → Branches → Branch protection rules** for `main`:
- [ ] Require a pull request before merging (at least 1 approval + require review from Code Owners).
- [ ] Require status checks to pass before merging (`build` job from `.github/workflows/ci.yml`).
- [ ] Require branches to be up to date before merging.
- [ ] Disable force pushes and branch deletions on `main`.
- [ ] Enable **Automatically delete head branches** in **Settings → General**.

---

## 15. Product & SaaS Implementation Roadmap

| Phase | Scope | Exit Criteria |
|---|---|---|
| **1. Stabilise QuoteDesk Core** | Unit tests for `lib/pricing.ts` & `lib/format.ts`, price-list validation, resolve `xlsx` risk, Noto Sans `₹` PDF font | `npm run check` passes in CI; quotation exports & search are regression-safe |
| **2. Backend, Auth & HRMS Core** | Auth + multi-tenant Postgres (RLS), `src/services/storage.ts` API swap, Employee directory & roles (`Admin`, Sales, Engineer, Dispatch, Technician) | Tenant A cannot read/mutate Tenant B; staff roles & assignees work across modules |
| **3. Leads & Site Visits + CRM Shell** | Top bar (global search, notifications, plan badge), grouped collapsible sidebar, **Leads** (`Contact details`, employee assign, follow-up **Reschedule / Mark Done**), **Site Visits**, one-click **Lead → Quotation** | Full pre-sales pipeline flows into existing QuoteDesk editor without re-typing party data |
| **4. Payments, Inventory & Dispatch** | Quote → Order conversion, **Payments** ledger & balance gate, **Inventory** stock movements, **Dispatch** (`kya kya dia`, driver, mobile, E-Way bill) with automatic stock deduction | Stock quantities, payment balances, and dispatch challans stay reconciled end-to-end |
| **5. Complaints, Reports & Billing** | **Complaints** ticketing + spare-part tracking, **Reports** dashboards (pipeline, dues, stock, SLA), central brand price lists, Razorpay subscription plans (`Pro plan`) | Complete closed-loop CRM + SaaS billing lifecycle verified in staging |
