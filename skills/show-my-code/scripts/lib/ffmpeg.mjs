// The ffmpeg binary every script uses. FFMPEG_PATH points at a specific build; default: `ffmpeg` on PATH.
//
// The scripts usually run with the user's repo as the working directory, and a repo is not trusted. So:
//   - ffmpeg is resolved to an absolute path from the absolute PATH entries only (never ".", "" or another
//     relative entry);
//   - on Windows, where a bare program name is also looked up in the working directory first,
//     NoDefaultCurrentDirectoryInExePath=1 turns that off for anything this process starts;
//   - ffmpeg is started with the skill's own folder as its working directory (ffmpegSpawnOptions), never
//     the scanned repo, and every input and output it gets is an absolute path. On Windows a process's
//     working directory is also searched for DLLs, so the repo can't supply one.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path of `name` from the absolute entries of PATH, or null. Windows: .exe/.com only. */
export function findOnPath(name, { env = process.env, platform = process.platform } = {}) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const pathVar = platform === 'win32'
    ? (Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH') || [])[1]
    : env.PATH;
  const exts = platform === 'win32'
    ? String(env.PATHEXT || '.COM;.EXE').split(';').map((e) => e.trim().toLowerCase()).filter((e) => e === '.exe' || e === '.com')
    : [''];
  if (platform === 'win32' && !exts.length) exts.push('.exe');
  for (const raw of String(pathVar || '').split(p.delimiter)) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1');
    if (!dir || !p.isAbsolute(dir)) continue; // skip "", "." and other paths relative to the working directory
    for (const ext of exts) {
      const file = p.join(dir, name + ext);
      try {
        if (!fs.statSync(file).isFile()) continue;
        if (platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch { /* not here */ }
    }
  }
  return null;
}

/** Windows: never resolve a bare program name from the working directory (set before anything is spawned). */
export function hardenExeLookup(platform = process.platform, env = process.env) {
  if (platform === 'win32') env.NoDefaultCurrentDirectoryInExePath = '1';
}
hardenExeLookup();

/** The skill's own folder (trusted, never the scanned repo): the working directory ffmpeg runs in. */
export const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** child_process options for every ffmpeg run: the skill folder as cwd, no console window on Windows. */
export function ffmpegSpawnOptions(extra = {}) {
  hardenExeLookup();
  return { windowsHide: true, ...extra, cwd: SKILL_DIR };
}

/**
 * FFMPEG_PATH, if set, wins: a path is taken relative to the folder the command was started in (ffmpeg
 * itself runs in the skill folder, so it is made absolute here); a bare name is looked up on PATH.
 */
export function resolveFfmpeg(env = process.env, platform = process.platform) {
  const pinned = env.FFMPEG_PATH;
  if (pinned) return /[\\/]/.test(pinned) ? path.resolve(pinned) : (findOnPath(pinned, { env, platform }) || pinned);
  return findOnPath('ffmpeg', { env, platform }) || 'ffmpeg';
}

export const FFMPEG = resolveFfmpeg();
