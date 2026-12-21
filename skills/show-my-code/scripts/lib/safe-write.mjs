// Symlink-safe output writes.
//
// Everything Show My Code produces lands in <repo>/.show-my-code/, a folder inside a repo the user
// may not have written. A repo can ship that folder (or a file in it) as a symbolic link, so a
// plain fs.writeFile / page.screenshot({ path }) / `ffmpeg -y <path>` would write THROUGH the link
// and overwrite any file the user can write (for example ~/.bashrc). The rules here:
//
//   1. The output folder must be a real directory. A symlinked (or non-directory) folder is refused.
//   2. Nothing is ever opened for writing at a final output path. Data goes to a new temp file in
//      the same folder, created exclusively (O_CREAT|O_EXCL, plus O_NOFOLLOW where the OS has it),
//      and is then renamed over the final name. rename() replaces a symlink itself, never its target.
//   3. Tools that write by path (ffmpeg) write into a fresh private folder made by mkdtemp inside the
//      output folder; the finished file is then renamed into place the same way.
//
//   ensureOutDir(dir, { create })  → absolute path of a real directory (created if missing)
//   writeFileSafe(file, data)      → write file contents safely (sync)
//   withTempOutput(file, fn)       → await fn(tmpPath), then move tmpPath over file
//   readFileNoFollow(file)         → read a file, refusing symlinks
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

/** Thrown when an output location could redirect writes outside the output folder. */
export class UnsafePathError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsafePathError';
    this.code = 'SMC_UNSAFE_PATH';
  }
}

function lstatOrNull(p) {
  try { return fs.lstatSync(p); } catch (e) {
    if (e && e.code === 'ENOENT') return null;
    throw e;
  }
}

/**
 * Make sure `dir` is a real directory (never a symlink) and return its absolute path.
 * Creates it (and missing parents) when `create` is true and it does not exist yet.
 */
export function ensureOutDir(dir, { create = true } = {}) {
  if (typeof dir !== 'string' || !dir) throw new TypeError('output folder is required');
  const abs = path.resolve(dir);
  let st = lstatOrNull(abs);
  if (!st && create) {
    fs.mkdirSync(abs, { recursive: true });
    st = lstatOrNull(abs);
  }
  if (!st) {
    const e = new Error(`output folder ${abs} does not exist`);
    e.code = 'ENOENT';
    throw e;
  }
  if (st.isSymbolicLink()) {
    throw new UnsafePathError(`refusing to write into ${abs}: it is a symbolic link, so files could land somewhere else ` +
      `on this machine. Delete the link (it is not a folder Show My Code made) and run again.`);
  }
  if (!st.isDirectory()) throw new UnsafePathError(`refusing to write into ${abs}: it exists but is not a folder`);
  return abs;
}

function refuseDirectoryAt(abs) {
  const st = lstatOrNull(abs);
  if (st && st.isDirectory()) throw new UnsafePathError(`refusing to replace ${abs}: it is a folder, not a file`);
}

function tempName(abs) {
  return `.${path.basename(abs).slice(0, 80)}.${crypto.randomBytes(6).toString('hex')}.tmp`;
}

/**
 * Write `data` to `file` without ever following a symlink: exclusive temp file in the same
 * folder, then rename over the final name (replacing a symlink there, not its target).
 * @returns {string} absolute path written
 */
export function writeFileSafe(file, data) {
  if (typeof file !== 'string' || !file) throw new TypeError('output file is required');
  const abs = path.resolve(file);
  const dir = ensureOutDir(path.dirname(abs));
  refuseDirectoryAt(abs);
  const tmp = path.join(dir, tempName(abs));
  const fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW, 0o666);
  try {
    try { fs.writeFileSync(fd, data); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, abs);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    throw e;
  }
  return abs;
}

/**
 * For tools that write by path (ffmpeg): run `fn(tmpPath)` where tmpPath sits in a fresh private
 * folder (mkdtemp) inside the output folder and has the same file name as `file`. When fn
 * resolves, the result must be a regular file; it is renamed over `file`. The private folder is
 * always removed. Returns whatever fn returns.
 */
export async function withTempOutput(file, fn) {
  if (typeof file !== 'string' || !file) throw new TypeError('output file is required');
  const abs = path.resolve(file);
  const dir = ensureOutDir(path.dirname(abs));
  refuseDirectoryAt(abs);
  const tmpDir = fs.mkdtempSync(path.join(dir, '.smc-tmp-'));
  const tmp = path.join(tmpDir, path.basename(abs));
  try {
    const result = await fn(tmp);
    const st = lstatOrNull(tmp);
    if (!st || !st.isFile()) throw new Error(`${path.basename(abs)} was not produced`);
    refuseDirectoryAt(abs);
    fs.renameSync(tmp, abs);
    return result;
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
  }
}

/** Read a file as UTF-8, refusing a symlink at that path. */
export function readFileNoFollow(file) {
  const abs = path.resolve(file);
  const st = lstatOrNull(abs);
  if (st && st.isSymbolicLink()) throw new UnsafePathError(`refusing to read ${abs}: it is a symbolic link`);
  const fd = fs.openSync(abs, fs.constants.O_RDONLY | O_NOFOLLOW);
  try { return fs.readFileSync(fd, 'utf8'); } finally { fs.closeSync(fd); }
}
