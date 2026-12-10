---
name: Price list update
about: Add or update a built-in brand price list
title: "data: "
labels: data
---

## Brand & effective date

## Checklist
- [ ] New JSON added in `public/pricelists/` with effective date in filename
- [ ] `public/pricelists/manifest.json` updated (and `version` bumped if updating an existing list)
- [ ] `npm run validate:pricelists` passes
- [ ] At least 10 random items verified against source Excel/PDF
- [ ] Confirmed new list installs on a browser with the old list
