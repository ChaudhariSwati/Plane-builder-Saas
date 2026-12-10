# QuoteDesk – Project Workflow

## 1. Branches

`main` always builds and is safe to release. Nobody pushes to it directly.

| Prefix | Use | Example |
|---|---|---|
| `feature/` | New functionality | `feature/customer-master` |
| `fix/` | Bug fix | `fix/gst-rounding` |
| `data/` | Price list changes | `data/abb-price-update` |
| `chore/` | Docs, setup, dependencies | `chore/update-readme` |

Keep each branch to one task, ideally merged within a few days.

## 2. Daily cycle

1. Pick an issue (or create one from `.github/ISSUE_TEMPLATE/`) and assign it to yourself.
2. Start from the latest code:
   ```bash
   git switch main
   git pull
   git switch -c feature/short-name
   ```
3. Run `npm install`, then `npm run dev`.
4. Commit small changes as `type: summary`, using `feat`, `fix`, `data`, `docs`, `refactor` or `chore`.
5. Run `npm run validate:pricelists` and `npm run build` (type check and production build).
6. Push with `git push -u origin feature/short-name` and open a pull request (the template in `.github/pull_request_template.md` loads automatically).
7. Get one teammate's review and a passing CI run (`.github/workflows/ci.yml`), then **Squash and merge** and delete the branch.

## 3. Definition of done

- `npm run validate:pricelists` passes.
- `npm run build` passes (`tsc --noEmit && vite build`).
- The relevant manual checks below pass.
- Saved quotes and price lists from the previous version still open.
- No passwords, API keys, `.env` files, or real customer data are committed.
- `README.md` is updated if behaviour or setup changed.

## 4. Manual checks (no unit-test suite yet)

- Search by exact Cat No., suffixed Cat No. (`CS97009B000`) and text (`mccb 100a 4p 36ka`).
- Change quantity and discount; verify the line totals, GST and grand total by hand.
- Save a quote, reload the page, reopen it and copy it as new.
- Download the PDF and Excel file, and try the WhatsApp copy.
- Import an Excel/CSV price list.
- Save company settings and confirm they appear on the PDF.

## 5. Price list updates

1. Add the new JSON file in `public/pricelists/`, with the effective date in its name.
2. Update `public/pricelists/manifest.json`. If you change an existing built-in list, bump its `version` there so it reinstalls.
3. Run `npm run validate:pricelists` to verify JSON structure, manifest links, and item counts.
4. Compare at least 10 random items against the source list.
5. Confirm the new list installs on a browser that already has the old one.

## 6. Releases

1. Run all manual checks and `npm run validate:pricelists` on `main`.
2. Update `version` in `package.json` through a pull request.
3. Tag the merged commit: `git tag v1.1.0` and `git push origin v1.1.0`.
4. Deploy the `dist/` folder. If something breaks, redeploy the previous tag.

## 7. Roadmap order

| Phase | Work | Finished when |
|---|---|---|
| 1. Stabilise | Tests for `lib/pricing.ts`, review `xlsx` dependency | Pricing tests run in CI |
| 2. Backend | Login, database, replace `services/storage.ts` | One tenant cannot read another's data |
| 3. Central price lists | Admin upload, per-customer discounts | All users receive a published list |
| 4. Billing | Plans, trial, Razorpay subscriptions | Test-mode payment changes plan access |
| 5. Extras | Customer master, follow-ups, invoices, roles | Planned issue by issue |
