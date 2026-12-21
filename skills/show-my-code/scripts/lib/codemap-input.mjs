// Read and validate codemap.json for the standalone builder CLIs (build-map, build-report,
// build-exports, render-video).
//
// Every page embeds the whole codemap, so the CLIs check it with validateCodemap first, exactly as
// build.mjs does: unknown keys, nesting deeper than the schema and secret-looking strings are errors,
// and nothing is embedded until the file is clean.
//
//   const codemap = readValidCodemap(file)   → the parsed codemap; throws CodemapInputError otherwise
import fs from 'node:fs';
import path from 'node:path';
import { validateCodemap } from '../validate.mjs';

/** Thrown when the codemap can't be read or doesn't pass validation. `problems` lists each issue. */
export class CodemapInputError extends Error {
  constructor(message, problems = []) {
    super(message);
    this.name = 'CodemapInputError';
    this.problems = problems;
  }
}

/**
 * Read `file`, parse it and validate it. Warnings go to `onWarning` (one string each).
 * @returns {object} the codemap
 */
export function readValidCodemap(file, { onWarning = () => {} } = {}) {
  const abs = path.resolve(String(file));
  let codemap;
  try { codemap = JSON.parse(fs.readFileSync(abs, 'utf8')); }
  catch (e) { throw new CodemapInputError(`could not read ${abs}: ${e.message}`); }
  const { errors, warnings } = validateCodemap(codemap);
  warnings.forEach((w) => onWarning(w));
  if (errors.length) {
    throw new CodemapInputError(
      `${errors.map((e) => '✗ ' + e).join('\n')}\n\n✗ ${path.basename(abs)} has ${errors.length} error(s); nothing was written. ` +
      `Fix them and run again (node scripts/validate.mjs "${abs}" lists them too).`,
      errors,
    );
  }
  return codemap;
}

/** For a CLI's main(): read + validate, print warnings, or print the problems and exit 1. */
export function readValidCodemapOrExit(file) {
  try {
    return readValidCodemap(file, { onWarning: (w) => console.log('! ' + w) });
  } catch (e) {
    console.error(e instanceof CodemapInputError && e.problems.length ? e.message : `✗ ${e.message}`);
    process.exit(1);
  }
}
