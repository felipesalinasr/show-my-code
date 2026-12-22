# Using Show My Code

## What you get

Running it in a repo creates a `.show-my-code/` folder:

| File | What it is |
|---|---|
| `index.html` | An **interactive map** of your app's main parts and how they talk to each other. Click any part to see what it does, its key files and its connections. Play **journeys** ("Saving a note", "Signing in") step by step, search with ⌘K / Ctrl+K, watch the video, and export everything. A single file that works offline. |
| `video.mp4` | A **30–60 second explainer** (1920×1080): a guided tour of your app's map, with each journey animated and captioned, and background music. There's no voice; on-screen text tells the story. `video.jpg` is its poster frame. |
| `report.pdf` | A **one-page report** to print or share: what the app does, the numbers, the map, every part, the main journeys and what's worth knowing. `report.png` is a 2× preview of the same page. |
| `map.png` · `map-light.png` · `map.svg` | **The map as an image**: dark and light PNGs at 2× for docs and slides, plus a vector SVG that scales to any size. |
| `codemap.json` | The plain-English description of your app that your agent wrote ([schema](../skills/show-my-code/references/codemap-schema.md)). Every other file is rendered from it, so you can edit it and rebuild. |
| `scan.json` | The local inventory the agent used to decide what to read. Safe to delete. |

Everything can also be downloaded from the map's **Export** menu. Add `.show-my-code/` to your `.gitignore` if you don't want to commit it (the agent offers to do this).

## Use

In any project, ask your agent:

> show my code

"Map my codebase" or "make a video of my app" work too. Your agent scans the repo, reads the important files, writes `codemap.json`, checks it and builds everything. That usually takes a few minutes, of which the video takes about one.

You can also rebuild by hand, for example after editing `codemap.json`. `<skill-dir>` is where the skill is installed, such as `~/.agents/skills/show-my-code`:

```bash
node <skill-dir>/scripts/build.mjs .show-my-code                 # everything
node <skill-dir>/scripts/build.mjs .show-my-code --no-video      # skip the video
node <skill-dir>/scripts/build.mjs .show-my-code --music launch  # another soundtrack
node <skill-dir>/scripts/build.mjs --check                       # check the setup
```

| Option | What it does |
|---|---|
| `--check` | Checks Node, the npm packages, headless Chromium and ffmpeg, then exits. |
| `--no-video` | Builds the map, images and PDF, and skips the video (no ffmpeg needed). |
| `--fps <n>` | 24, 25, 30 (default), 50 or 60. Higher is smoother but slower to render. |
| `--music <mood>` | A bundled mood (see [Music](usage.md#music)), `none`, or your own local audio file: `.mp3`, `.m4a`, `.aac`, `.wav`, `.ogg`, `.oga`, `.opus` or `.flac`, up to 200 MB. |
| `--no-music` | Makes the video silent. |
| `--repo <dir>` | The repo that `codemap.json` describes, used to count lines and check paths. Default: the folder that contains the output folder. |

Exit code 0 means the build finished. 1 means fix the printed errors and run it again. 2 means the map (`index.html`) was built but some outputs were skipped: usually just the video (ffmpeg missing), or, if headless Chromium couldn't start, the images, the PDF and the video. A Chromium sandbox failure stops the build this way even with `--no-video`. The message says what was skipped and how to fix it: missing packages or browser, run `install.sh --here` in the skill folder; sandbox, see [Linux and the Chromium sandbox](troubleshooting.md). Lines starting with `!` are warnings or other skipped steps.

## Music

The video comes with background music, picked with `--music`. Every bundled track is **CC0** (public domain), so videos can be shared anywhere without crediting anyone.

**Product-demo tracks** (FreePD.com):

| Mood | Track | Feel |
|---|---|---|
| `demo` (default) | Fresh Focus | Bright, modern product-demo music, energetic from the first second |
| `launch` | Inventing Flight | Startup-launch energy; its lift lands right as the map appears |
| `keynote` | Inspiration | Inspiring keynote and pitch feel, steady and driving |
| `tech` | Screen Saver | Light, gentle tech electronica |

**Lo-fi tracks** (HoliznaCC0):

| Mood | Track | Feel |
|---|---|---|
| `upbeat` | Blue Skies | Upbeat lo-fi; the beat drops as the map appears |
| `bright` | Puppy Love | Warm, happy lo-fi |
| `chill` | City In The Rearview | Chill beats that build |
| `calm` | Night Driving | Calm, late-night instrumental |

Use `--no-music` for a silent video, or pass your own local file: `--music path/to/song.mp3`. The bundled tracks are already at −16 LUFS, your own file is loudness-normalized to the same level, and the music fades in and out with the video. Credits and sources are in [`assets/music/CREDITS.md`](../skills/show-my-code/assets/music/CREDITS.md).

## How it works

The scripts below live in the skill folder, [`skills/show-my-code/`](../skills/show-my-code).

1. **Scan.** [`scripts/scan.mjs`](../skills/show-my-code/scripts/scan.mjs) takes a fast, read-only inventory: languages, folders, frameworks, outside services, entry points, routes and imports. It writes `scan.json`.
2. **Understand.** Your agent reads the key files and writes `codemap.json`: 4–12 human-named parts, their connections, 1–4 user journeys and a few things worth knowing ([schema](../skills/show-my-code/references/codemap-schema.md)).
3. **Validate.** [`scripts/validate.mjs`](../skills/show-my-code/scripts/validate.mjs) checks the limits and blocks anything that looks like a secret.
4. **Render.** [`scripts/build.mjs`](../skills/show-my-code/scripts/build.mjs) fills in measured numbers (files, lines, languages) and renders every output. One shared layout and SVG renderer draws the map everywhere. The video is built in code: a GSAP timeline is played frame by frame in headless Chromium and encoded to H.264 with ffmpeg.

More detail is in [`docs/architecture.md`](../docs/architecture.md).
