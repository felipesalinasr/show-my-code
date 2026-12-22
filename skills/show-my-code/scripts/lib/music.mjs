// Show My Code: background music for the explainer.
//
// Bundled tracks are all CC0 1.0 (public domain): product-demo tracks from FreePD.com and
// lo-fi tracks by HoliznaCC0. See assets/music/CREDITS.md. They are pre-normalized to
// -16 LUFS and trimmed to 70s by tools/prepare-music.mjs (in the repository, not shipped with the skill).
//
//   resolveMusic('demo' | 'launch' | 'keynote' | 'tech' | 'upbeat' | 'bright' | 'chill' | 'calm' | 'none' | '<audio file>')
//   await addMusic({ videoFile, music, duration, markers })   // muxes in place, video stream copied
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { FFMPEG, ffmpegSpawnOptions } from './ffmpeg.mjs';
import { withTempOutput } from './safe-write.mjs';

const run = promisify(execFile);
const MUSIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'music');

// Titles, artists, collections and source links for every track are in assets/music/CREDITS.md;
// the feel of each mood is described in the repository README.
export const TRACKS = Object.freeze({
  // Product-demo tracks: CC0 1.0 via FreePD.com (Kevin MacLeod's public domain library).
  demo: Object.freeze({ file: 'demo.m4a', title: 'Fresh Focus', artist: 'FreePD', drop: null }),
  launch: Object.freeze({ file: 'launch.m4a', title: 'Inventing Flight', artist: 'Bryan Teoh', drop: 14.7 }),
  keynote: Object.freeze({ file: 'keynote.m4a', title: 'Inspiration', artist: 'FreePD', drop: null }),
  tech: Object.freeze({ file: 'tech.m4a', title: 'Screen Saver', artist: 'Kevin MacLeod', drop: null }),
  // Lo-fi tracks: CC0 1.0 by HoliznaCC0. drop: seconds into the track where the full beat lands.
  upbeat: Object.freeze({ file: 'upbeat.m4a', title: 'Blue Skies', artist: 'HoliznaCC0', drop: 11.7 }),
  bright: Object.freeze({ file: 'bright.m4a', title: 'Puppy Love', artist: 'HoliznaCC0', drop: null }),
  chill: Object.freeze({ file: 'chill.m4a', title: 'City In The Rearview', artist: 'HoliznaCC0', drop: null }),
  calm: Object.freeze({ file: 'calm.m4a', title: 'Night Driving', artist: 'HoliznaCC0', drop: null }),
});
export const DEFAULT_MUSIC = 'demo';
const LICENSE = 'CC0 1.0 (public domain)';

const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i;
const OFF = new Set(['none', 'off', 'no', 'false', '0']);

/**
 * Turn a --music value into a track descriptor, or null for no music.
 * Accepts a bundled mood name or a path to a local audio file. URLs and ffmpeg
 * protocol strings (http:, concat:, pipe:, …) are rejected, because only local
 * files are ever read.
 */
export function resolveMusic(choice = DEFAULT_MUSIC, { cwd = process.cwd() } = {}) {
  if (choice === false || choice === null) return null;
  if (choice === undefined || choice === true || choice === '') choice = DEFAULT_MUSIC;
  const raw = String(choice).trim();
  const key = raw.toLowerCase();
  if (OFF.has(key)) return null;
  if (Object.prototype.hasOwnProperty.call(TRACKS, key)) {
    const t = TRACKS[key];
    return { id: key, ...t, file: path.join(MUSIC_DIR, t.file), license: LICENSE, bundled: true };
  }
  const moods = Object.keys(TRACKS).join(', ');
  // "scheme:" prefixes would make ffmpeg open URLs or special protocols; allow Windows drive letters only.
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[a-z]:[\\/]/i.test(raw)) {
    throw new Error(`--music must be one of ${moods}, none, or a local audio file path (got "${raw}")`);
  }
  if (!AUDIO_EXT.test(raw)) {
    throw new Error(`--music "${raw}" is not a known mood (${moods}, none) or an audio file (.mp3 .m4a .aac .wav .ogg .opus .flac)`);
  }
  const abs = path.resolve(cwd, raw);
  let st;
  try { st = fs.statSync(abs); } catch { throw new Error(`music file not found: ${raw}`); }
  if (!st.isFile()) throw new Error(`music path is not a file: ${raw}`);
  if (st.size > 200 * 1024 * 1024) throw new Error(`music file is too large (>200 MB): ${raw}`);
  return { id: 'custom', file: abs, title: path.basename(abs).replace(AUDIO_EXT, ''), artist: null, license: null, drop: null, bundled: false };
}

/**
 * Plan where the track starts. A bundled track with a known beat drop is shifted
 * so the drop lands just as the map appears. Returns { offset, delay } in seconds:
 * offset skips into the track, and delay holds the track back from the video start.
 */
export function planSync(music, markers) {
  // +0.55s: the first map cards pop in ~0.5s after the map scene starts.
  const target = markers && Number.isFinite(markers.map) ? markers.map + 0.55 : null;
  if (!music || !Number.isFinite(music.drop) || target === null) return { offset: 0, delay: 0, synced: false };
  const d = music.drop - target;
  if (d >= 0) return { offset: Math.min(d, 8), delay: 0, synced: d <= 8 };
  return { offset: 0, delay: Math.min(-d, 3), synced: -d <= 3 };
}

/**
 * Mux a music track into an MP4 in place. The video stream is copied untouched and
 * the audio is AAC 192k / 48 kHz. Fades in and out; user tracks are loudness-normalized.
 */
export async function addMusic({ videoFile, music, duration, markers } = {}) {
  if (!music) return null;
  if (typeof videoFile !== 'string' || !/\.mp4$/i.test(videoFile)) throw new TypeError('videoFile must be an .mp4 path');
  if (!(duration > 0)) throw new TypeError('duration must be > 0');
  const st = fs.statSync(music.file);
  if (!st.isFile()) throw new Error('music file missing: ' + music.file);

  const { offset, delay, synced } = planSync(music, markers);
  const fadeIn = music.bundled ? 0.25 : 1.0;
  const fadeOut = Math.min(3, Math.max(1, duration * 0.06));
  const filters = [];
  if (delay > 0) {
    const ms = Math.round(delay * 1000);
    filters.push(`adelay=${ms}:all=1`);
  }
  if (!music.bundled) filters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
  filters.push(`afade=t=in:st=${delay.toFixed(3)}:d=${fadeIn}`);
  filters.push(`afade=t=out:st=${Math.max(0, duration - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
  filters.push('aresample=48000');

  // The video is replaced, never written through: refuse a symlink there, write the muxed file into a
  // private temp folder next to it, then rename it over the original.
  const out = path.resolve(videoFile);
  const vst = fs.lstatSync(out);
  if (vst.isSymbolicLink() || !vst.isFile()) throw new Error(`refusing to add music: ${out} is not a regular file`);
  try {
    await withTempOutput(out, (tmp) => run(FFMPEG, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-protocol_whitelist', 'file', '-i', 'file:' + out,
      '-protocol_whitelist', 'file', '-ss', offset.toFixed(3), '-stream_loop', '-1', '-i', 'file:' + path.resolve(music.file),
      '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'copy',
      '-af', filters.join(','),
      '-c:a', 'aac', '-b:a', '192k', '-ac', '2',
      '-t', duration.toFixed(3),
      '-movflags', '+faststart',
      'file:' + path.resolve(tmp),
    ], ffmpegSpawnOptions({ maxBuffer: 1 << 24 })));
  } catch (e) {
    throw new Error('adding music failed: ' + String((e && e.stderr) || (e && e.message) || e).trim().split('\n').slice(-3).join(' '));
  }
  return { title: music.title, artist: music.artist, license: music.license, offset, delay, synced };
}

/** One-line credit, e.g. "Blue Skies · HoliznaCC0 · CC0". */
export function musicCredit(music) {
  if (!music) return null;
  const by = music.artist && music.artist !== 'FreePD' ? music.artist : (music.bundled ? 'FreePD.com' : null);
  return [music.title, by, music.bundled ? 'CC0' : null].filter(Boolean).join(' · ');
}
