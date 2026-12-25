import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

// The repo root uses "type": "module" for Vite and Vitest, while Electron's
// main & preload bundles are compiled as CommonJS into dist-main/.
const outDir = join(process.cwd(), 'dist-main');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'package.json'), JSON.stringify({ type: 'commonjs' }, null, 2) + '\n');
