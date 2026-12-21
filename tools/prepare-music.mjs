#!/usr/bin/env node
// Dev-only (not shipped with the skill): how the bundled tracks in skills/show-my-code/shared/music/
// were made (reproducible recipe). Run from the repository root:
//   node tools/prepare-music.mjs <source-audio> skills/show-my-code/shared/music/<mood>.m4a [--seconds 70]
// Two-pass EBU R128 loudness normalization to -16 LUFS / -1.5 dBTP, trimmed to the
// first N seconds (default 70, as bundled) with a 1.5 s fade-out, AAC 192k, all source metadata stripped.
// Uses the same ffmpeg lookup as the skill (FFMPEG_PATH, else ffmpeg from the absolute PATH entries).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { FFMPEG, ffmpegSpawnOptions } from '../skills/show-my-code/scripts/lib/ffmpeg.mjs';

const run = promisify(execFile);
const [src, out, ...rest] = process.argv.slice(2);
const secIdx = rest.indexOf('--seconds');
const seconds = secIdx >= 0 ? Number(rest[secIdx + 1]) : 70;
if (!src || !out || !/\.m4a$/i.test(out) || !(seconds > 5)) {
  console.error('usage: node tools/prepare-music.mjs <source-audio> <out.m4a> [--seconds 70]');
  process.exit(1);
}
if (!fs.statSync(src).isFile()) throw new Error('source is not a file');
const input = 'file:' + path.resolve(src);
const output = path.resolve(out);
const TARGET = 'I=-16:TP=-1.5:LRA=11';

// Pass 1: measure.
const m = await run(FFMPEG, ['-hide_banner', '-nostats', '-protocol_whitelist', 'file', '-t', String(seconds), '-i', input,
  '-af', `loudnorm=${TARGET}:print_format=json`, '-f', 'null', '-'], ffmpegSpawnOptions({ maxBuffer: 1 << 24 })).catch((e) => e);
const text = String(m.stderr || '');
const json = JSON.parse(text.slice(text.lastIndexOf('{'), text.lastIndexOf('}') + 1));

// Pass 2: apply linearly (no pumping), trim, fade, encode.
const fadeAt = Math.max(0, seconds - 1.5);
const af = `loudnorm=${TARGET}:measured_I=${json.input_i}:measured_TP=${json.input_tp}:measured_LRA=${json.input_lra}` +
  `:measured_thresh=${json.input_thresh}:offset=${json.target_offset}:linear=true,afade=t=out:st=${fadeAt}:d=1.5,aresample=44100`;
fs.mkdirSync(path.dirname(output), { recursive: true });
await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file', '-t', String(seconds), '-i', input,
  '-map', '0:a:0', '-map_metadata', '-1', '-vn', '-af', af, '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', output],
  ffmpegSpawnOptions());

const check = await run(FFMPEG, ['-hide_banner', '-nostats', '-i', output, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'],
  ffmpegSpawnOptions()).catch((e) => e);
const got = (String(check.stderr).match(/^\s+I:\s+(-?[\d.]+) LUFS/m) || [])[1];
console.log(`✓ ${out}  input ${json.input_i} LUFS → ${got} LUFS, ${seconds}s, ${(fs.statSync(output).size / 1e6).toFixed(2)} MB`);
