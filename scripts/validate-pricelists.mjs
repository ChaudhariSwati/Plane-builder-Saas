import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pricelistsDir = path.join(root, 'public', 'pricelists');
const manifestPath = path.join(pricelistsDir, 'manifest.json');

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exitCode = 1;
}

if (!fs.existsSync(manifestPath)) {
  fail(`Missing manifest at ${manifestPath}`);
  process.exit(1);
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch (err) {
  fail(`Invalid JSON in manifest.json: ${err.message}`);
  process.exit(1);
}

if (!Array.isArray(manifest?.lists) || manifest.lists.length === 0) {
  fail('manifest.json must contain a non-empty "lists" array.');
  process.exit(1);
}

const seenIds = new Set();
const seenFiles = new Set();

for (const entry of manifest.lists) {
  for (const field of ['id', 'brand', 'name', 'effectiveDate', 'file']) {
    if (typeof entry?.[field] !== 'string' || entry[field].trim() === '') {
      fail(`Manifest entry missing valid string "${field}": ${JSON.stringify(entry)}`);
    }
  }
  if (typeof entry?.version !== 'number' || !Number.isInteger(entry.version) || entry.version < 1) {
    fail(`Manifest entry "${entry?.id}" must have integer version >= 1.`);
  }
  if (typeof entry?.defaultDiscount !== 'number' || entry.defaultDiscount < 0 || entry.defaultDiscount > 100) {
    fail(`Manifest entry "${entry?.id}" must have defaultDiscount between 0 and 100.`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry?.effectiveDate ?? '')) {
    fail(`Manifest entry "${entry?.id}" effectiveDate must use YYYY-MM-DD format.`);
  }
  if (seenIds.has(entry.id)) fail(`Duplicate manifest id: ${entry.id}`);
  seenIds.add(entry.id);

  if (seenFiles.has(entry.file)) fail(`Duplicate manifest file: ${entry.file}`);
  seenFiles.add(entry.file);

  const filePath = path.join(pricelistsDir, entry.file);
  if (!fs.existsSync(filePath)) {
    fail(`Missing price list file referenced by manifest: ${entry.file}`);
    continue;
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    fail(`Invalid JSON in ${entry.file}: ${err.message}`);
    continue;
  }

  if (!Array.isArray(data?.items) || data.items.length === 0) {
    fail(`${entry.file} must contain a non-empty "items" array.`);
    continue;
  }

  let badRows = 0;
  for (let i = 0; i < data.items.length; i++) {
    const row = data.items[i];
    const valid =
      Array.isArray(row) &&
      typeof row[0] === 'string' &&
      row[0].trim().length > 0 &&
      typeof row[1] === 'string' &&
      typeof row[2] === 'number' &&
      Number.isFinite(row[2]) &&
      row[2] >= 0;
    if (!valid) {
      badRows++;
      if (badRows <= 3) {
        fail(`${entry.file} row ${i} invalid: ${JSON.stringify(row)}`);
      }
    }
  }
  if (badRows > 3) {
    fail(`${entry.file} has ${badRows} invalid rows in total.`);
  } else if (badRows === 0) {
    console.log(`OK ${entry.file}: ${data.items.length} items (v${entry.version})`);
  }
}

for (const file of fs.readdirSync(pricelistsDir)) {
  if (file.endsWith('.json') && file !== 'manifest.json' && !seenFiles.has(file)) {
    fail(`Orphan price list file not listed in manifest.json: ${file}`);
  }
}

if (process.exitCode) {
  process.exit(process.exitCode);
}
console.log(`Validated ${manifest.lists.length} built-in price lists successfully.`);
