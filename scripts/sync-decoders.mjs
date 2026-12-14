import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');

const copies = [
  {
    src: resolve(rootDir, 'node_modules/three/examples/jsm/libs/draco'),
    dest: resolve(rootDir, 'public/assets/decoders/draco'),
  },
  {
    src: resolve(rootDir, 'node_modules/three/examples/jsm/libs/basis'),
    dest: resolve(rootDir, 'public/assets/decoders/basis'),
  },
];

for (const { src, dest } of copies) {
  if (!existsSync(src)) {
    continue;
  }
  mkdirSync(dest, { recursive: true });
  cpSync(src, dest, { recursive: true, force: true });
}
