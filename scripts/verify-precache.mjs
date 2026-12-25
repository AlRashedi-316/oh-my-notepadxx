import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const swPath = path.join(projectRoot, 'dist', 'sw.js');

export function verifyPrecacheContent(content) {
  const regex = /\burl\s*:\s*["']([^"']+)["']/g;
  const counts = new Map();
  let match;

  while ((match = regex.exec(content)) !== null) {
    const url = match[1];
    counts.set(url, (counts.get(url) || 0) + 1);
  }

  const duplicates = [];
  for (const [url, count] of counts.entries()) {
    if (count > 1) {
      duplicates.push({ url, count });
    }
  }

  return { duplicates, total: counts.size };
}

export const findPrecacheDuplicates = verifyPrecacheContent;

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  if (!fs.existsSync(swPath)) {
    console.error(`[verify-precache] Error: ${swPath} not found. Please build the project first.`);
    process.exit(1);
  }

  const content = fs.readFileSync(swPath, 'utf8');
  const { duplicates, total } = verifyPrecacheContent(content);

  if (total === 0) {
    console.error('[verify-precache] Precache verification failed! Found 0 precached URLs in dist/sw.js.');
    process.exit(1);
  }

  if (duplicates.length > 0) {
    console.error(`[verify-precache] Precache verification failed! Found ${duplicates.length} duplicate URL(s):`);
    for (const { url, count } of duplicates) {
      console.error(`  - "${url}" appears ${count} times`);
    }
    process.exit(1);
  }

  console.log(`[verify-precache] Success: Verified ${total} precached URLs with 0 duplicates.`);
  process.exit(0);
}
