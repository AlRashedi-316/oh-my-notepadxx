import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const srcDir = path.join(projectRoot, 'node_modules', '@excalidraw', 'excalidraw', 'dist', 'prod', 'fonts');
const destDir = path.join(projectRoot, 'public', 'fonts');

if (!fs.existsSync(srcDir)) {
  console.error(`[copy-excalidraw-assets] Error: Excalidraw source font directory not found: ${srcDir}`);
  process.exit(1);
}

fs.mkdirSync(destDir, { recursive: true });
fs.cpSync(srcDir, destDir, { recursive: true });

console.log(`[copy-excalidraw-assets] Successfully synchronized Excalidraw fonts from ${srcDir} to ${destDir}`);
