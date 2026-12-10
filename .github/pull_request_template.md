## Summary
- What changed and why:

## Issue
Closes #

## Change Type
- [ ] `feat:` New feature
- [ ] `fix:` Bug fix
- [ ] `data:` Price list update (`public/pricelists/`)
- [ ] `refactor:` / `chore:` / `docs:` / `test:`

## Automated Checks
- [ ] `npm run validate:pricelists` passes
- [ ] `npm test` passes
- [ ] `npm run typecheck` passes
- [ ] `npm run build` passes

## Manual QA & Safety Checks (see `WORKFLOW.md`)
- [ ] Relevant manual QA checks done (search, pricing/GST math, reload persistence, PDF/Excel/WhatsApp export, settings)
- [ ] Existing saved quotes and price lists in IndexedDB (`quotedesk`) still open cleanly
- [ ] If updating a built-in price list: bumped `version` in `public/pricelists/manifest.json` and spot-checked 10+ items
- [ ] No secrets, `.env` files, or real customer data included
- [ ] `README.md` / `WORKFLOW.md` updated if behaviour or setup changed
