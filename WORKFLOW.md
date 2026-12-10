# QuoteDesk – Project Workflow & Engineering Handbook

This document defines the end-to-end engineering workflow for **QuoteDesk (`pannel-builder-saas`)**: how code, built-in price lists, pull requests, automated checks, and releases move safely from an issue to production.

---

## 1. Architecture & Ownership Boundaries

Keep changes aligned with the existing module boundaries:

| Path | Responsibility | Change Rules |
|---|---|---|
| `src/services/storage.ts` | IndexedDB (`quotedesk` v1: `kv`, `priceItems`, `quotes`) | Preserve backward compatibility with existing browser data; future SaaS API swap happens here without changing UI callers. |
| `src/lib/pricing.ts` | Natural-language search (`parseQuery`, `PriceIndex`), accessory matching, line & quote totals | Any logic change requires updating/adding unit tests in `tests/pricing.test.mjs`. |
| `src/lib/format.ts` | `round2`, `catKey`, currency formatting, Indian amount-in-words, date helpers | Any logic change requires updating/adding unit tests in `tests/format.test.mjs`. |
| `src/lib/pdf.ts` | Quotation PDF generation (`jsPDF`, `jspdf-autotable`) | Note: built-in PDF fonts lack the `₹` glyph and currently use `Rs. ` until Noto Sans embedding (Phase 5). |
| `src/lib/excel.ts` | Excel/CSV price-list import & quotation export (`xlsx`) | Keep Excel parsing defensive; never trust unvalidated user spreadsheet columns. |
| `src/pages/`, `src/components/` | React UI (`QuoteEditor`, `Quotes`, `PriceLists`, `Settings`, `CatSearch`, `ProductFinder`, `AccessoryPanel`) | Keep business math in `src/lib/` rather than duplicating calculations in components. |
| `public/pricelists/` | Built-in brand JSON lists + `manifest.json` | Must pass `npm run validate:pricelists`. |
| `scripts/` | Repository automation (`validate-pricelists.mjs`) | Must stay runnable on Node 22 with zero external setup. |
| `tests/` | Automated unit tests (`node --test` + `ts-loader.mjs`) | Run on every PR via `npm test`. |

---

## 2. Branching & Naming Strategy

`main` is the single source of truth—it must always build, pass checks, and be safe to deploy. **Never push directly to `main`.**

| Prefix | Purpose | Example |
|---|---|---|
| `feature/` | New product capabilities | `feature/customer-master` |
| `fix/` | Bug fixes | `fix/gst-rounding` |
| `data/` | Built-in price list additions or updates | `data/abb-price-update` |
| `chore/` | Tooling, CI, docs, dependencies, refactors | `chore/project-workflow` |
| `release/` | Version bump / release prep if needed | `release/v1.1.0` |

**Rules:**
- One logical task per branch; keep PRs small enough to review in 15–30 minutes (aim to merge within a few days).
- Delete remote and local branches immediately after merging.

---

## 3. Daily Development Cycle

### Prerequisites
- **Node.js 22** (required for native TypeScript stripping in `npm test`; Node 18+ works for Vite dev/build).

### Step-by-step workflow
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
   App opens at `http://localhost:5173`.
4. **Commit small, logical changes** using conventional prefixes (`feat:`, `fix:`, `data:`, `docs:`, `refactor:`, `test:`, `chore:`):
   ```bash
   git commit -m "fix: handle trailing footnote markers in catKey"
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

## 4. Automated Quality Gates (CI/CD)

Every `push` to `main` and every `pull_request` targeting `main` runs `.github/workflows/ci.yml`:

| Gate | Command | What it verifies |
|---|---|---|
| Clean install | `npm ci` | `package.json` and `package-lock.json` are strictly in sync |
| Price list integrity | `npm run validate:pricelists` | `manifest.json` schema, unique IDs/files, `YYYY-MM-DD` dates, non-empty item rows, valid MRPs, no orphan `.json` files |
| Unit tests | `npm test` | Business logic in `src/lib/format.ts` and `src/lib/pricing.ts` (`node --import ./tests/ts-loader.mjs --test`) |
| Type checking | `npm run typecheck` | `tsc --noEmit` with `strict`, `noUnusedLocals`, `noUnusedParameters` |
| Production bundle | `npm run build` | `tsc --noEmit && vite build` produces deployable `dist/` |

**Additional automation:**
- Concurrency group cancels superseded CI runs when new commits are pushed to an open PR.
- `.github/dependabot.yml` opens weekly dependency update PRs for `npm` and `github-actions`.

---

## 5. Definition of Done (DoD)

A PR is ready to merge only when **all** of the following hold:
- [ ] `npm run check` passes locally and CI is green on GitHub.
- [ ] New or changed logic in `src/lib/` has unit tests in `tests/`.
- [ ] Relevant manual QA checks (Section 6) pass for touched flows.
- [ ] Backward compatibility preserved: existing quotes, company profile, and price lists in IndexedDB (`quotedesk` v1) still load cleanly.
- [ ] No passwords, API keys, `.env*` files, or real customer quotes/PII are committed.
- [ ] `README.md` and `WORKFLOW.md` updated if setup, scripts, or behaviour changed.

---

## 6. Manual QA Regression Matrix

Run the checks relevant to your PR (run **all** checks before any release):

| Area | Verification steps |
|---|---|
| **Catalogue & natural search** | Search exact Cat No., suffixed Cat No. (`CS97009B000`), coil placeholder (`1SBL901074R8010`), and text (`mccb 100a 4p 36ka`); confirm MCCB accessories populate by frame/poles. |
| **Pricing & GST math** | Change quantity, line discount, and GST rate; verify line net rate, MRP total, total discount, GST, and grand total match manual calculation. |
| **IndexedDB persistence** | Save a quote, reload the browser, reopen it from **Quotations**, copy as new, edit, and delete. |
| **Exports** | Download quotation **PDF** and **Excel**, and test **WhatsApp** clipboard copy formatting. |
| **Excel/CSV import** | Import a brand sheet on **Price Lists**, map columns (`Cat No.`, `Description`, `MRP`), toggle enable/disable, and export back to Excel. |
| **Company Settings** | Save company name, GSTIN, logo, quote prefix, terms, and bank details; verify they persist across reload and render correctly on the generated PDF. |

---

## 7. Built-in Price List Update Runbook (`data/` branches)

1. Create a `data/<brand>-<yyyy-mm>` branch from `main`.
2. Add the new JSON file under `public/pricelists/` with the effective date in the filename (e.g. `abb-ep-2026-08-10.json`), formatted as `{"items":[["CATNO","Description",1234,{...}], ...]}`.
3. Update `public/pricelists/manifest.json`:
   - If adding a new list, add a unique `id`, `brand`, `name`, `effectiveDate` (`YYYY-MM-DD`), `file`, `defaultDiscount`, and `version: 1`.
   - If updating an existing list, **increment its `version` integer** so existing users' browsers automatically reinstall it on next load.
4. Run `npm run validate:pricelists` and confirm zero errors or orphan `.json` files.
5. Spot-check at least **10 random items** (Cat No., description, MRP, and attributes) against the manufacturer Excel/PDF in `price-lists-excel/`.
6. Test in a browser that already has the previous version installed in IndexedDB and confirm the new item count and prices load cleanly.

---

## 8. Security & Repository Hygiene

- **Secrets:** `.env` and `.env.*` (except `!.env.example`) are git-ignored. Never hardcode API keys, database URLs, or payment secrets in `src/`.
- **Customer Privacy:** Never commit real customer names, phone numbers, GSTINs, or quotations into tests, fixtures, or docs.
- **Least-Privilege CI:** Keep `permissions: contents: read` in `.github/workflows/ci.yml`.
- **Dependency Risk (`xlsx`):** `xlsx@0.18.5` is tracked for replacement/hardening in Phase 1; do not add unvetted browser file parsers without reviewing bundle size and security advisories.

---

## 9. Release & Rollback Runbook

### Release
1. Ensure `main` is green in CI and run the full **Manual QA Regression Matrix** (Section 6) on `main`.
2. Open a `release/vX.Y.Z` or `chore/bump-vX.Y.Z` PR updating `"version"` in `package.json` (`npm version` without auto-tag or manual edit) and merge via PR.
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

## 10. GitHub Repo Settings Checklist (One-Time Admin Setup)

Enable in GitHub **Settings → Branches → Branch protection rules** for `main`:
- [ ] Require a pull request before merging (at least 1 approval + require review from Code Owners).
- [ ] Require status checks to pass before merging (`build` job from `.github/workflows/ci.yml`).
- [ ] Require branches to be up to date before merging.
- [ ] Disable force pushes and branch deletions on `main`.
- [ ] Enable **Automatically delete head branches** in **Settings → General**.

---

## 11. SaaS Roadmap Order

| Phase | Scope | Exit Criteria |
|---|---|---|
| **1. Stabilise** | Unit tests for `lib/pricing.ts` & `lib/format.ts`, price-list validation, review/replace `xlsx` dependency | `npm test` + `validate:pricelists` + `build` pass in CI; `xlsx` risk resolved |
| **2. Backend & Auth** | Login, Postgres + RLS, replace `src/services/storage.ts` with API calls | Tenant A cannot read or mutate Tenant B's quotes or lists |
| **3. Central Price Lists** | Admin upload workflow, per-tenant/customer default discounts | Published brand lists propagate to all tenant accounts |
| **4. Billing** | Plans, free trial, Razorpay subscriptions & webhooks | Test-mode subscription lifecycle updates tenant plan access |
| **5. Extras** | Customer master, follow-ups, quote → order/invoice, roles, Noto Sans `₹` PDF font | Planned and shipped issue by issue |
