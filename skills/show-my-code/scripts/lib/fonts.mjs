// Bundled fonts (SIL OFL 1.1, see shared/fonts/OFL-*.txt), inlined as data: URIs so
// generated pages and video frames look identical on every machine with zero network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FONT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'shared', 'fonts');
let cached = null;

/** @font-face CSS for "Inter" (variable: wght 100–900, opsz 14–32) and "JetBrains Mono". */
export function fontFaceCss() {
  if (cached) return cached;
  const b64 = (f) => fs.readFileSync(path.join(FONT_DIR, f)).toString('base64');
  cached =
    `@font-face{font-family:"Inter";src:url(data:font/woff2;base64,${b64('Inter.woff2')}) format("woff2");` +
    `font-weight:100 900;font-style:normal;font-display:block;}` +
    `@font-face{font-family:"JetBrains Mono";src:url(data:font/woff2;base64,${b64('JetBrainsMono.woff2')}) format("woff2");` +
    `font-weight:400;font-style:normal;font-display:block;}`;
  return cached;
}
