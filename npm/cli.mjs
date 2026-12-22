#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args.length === 1 && ['--version', '-v'].includes(args[0])) {
  console.log(JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).version);
} else if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
  console.log(`Usage: npx show-my-code [--dir <skills-folder>]

Installs or updates Show My Code in ~/.agents/skills, links Claude Code
when available and downloads the pinned packages and headless Chromium.
Use --dir to install in a specific agent's skills folder.
Requires Node 20+ and Bash. Video also requires ffmpeg with libx264.
After setup, open a project in your agent and say "show my code".`);
} else if (args.length && !(args.length === 2 && args[0] === '--dir' && args[1] && !args[1].startsWith('-'))) {
  console.error('Usage: npx show-my-code [--dir <skills-folder>]');
  process.exitCode = 2;
} else if (process.platform === 'win32') {
  console.error('Run npx show-my-code inside WSL on Windows.');
  process.exitCode = 1;
} else {
  const installer = fileURLToPath(new URL('./runtime/install.sh', import.meta.url));
  const result = spawnSync('bash', [installer, ...(args.length ? args : ['--global'])], { stdio: 'inherit', env: { ...process.env, SMC_NPX_INSTALL: '1' } });
  if (result.error) console.error('Could not start Bash:', result.error.message);
  process.exitCode = result.status ?? 1;
}
