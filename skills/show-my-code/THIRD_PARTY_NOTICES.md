# Third-party notices

Show My Code's own code is released under the MIT License (the `LICENSE` file next to this one),
Copyright (c) 2026 Felipe Salinas. This file lists everything in the project, or installed by it,
that comes from someone else, with the license it's under. Those licenses, not MIT, apply to these
parts.

The same file ships at the top of the repository and inside the installed skill. Paths below are
relative to the skill folder: `skills/show-my-code/` in the repository
(https://github.com/felipesalinasr/show-my-code), or the folder the skill is installed in, such as
`~/.agents/skills/show-my-code/`.

## Bundled with the skill

### Inter (font)

- File: `assets/fonts/Inter.woff2`
- License: SIL Open Font License 1.1. Full text: `assets/fonts/OFL-Inter.txt`
- Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter)

### JetBrains Mono (font)

- File: `assets/fonts/JetBrainsMono.woff2`
- License: SIL Open Font License 1.1. Full text: `assets/fonts/OFL-JetBrainsMono.txt`
- Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)

Both fonts are embedded in the pages and images the skill generates, which the OFL allows. They
may not be sold on their own.

### Background music

- Files: `assets/music/*.m4a` (8 tracks)
- License: CC0 1.0 Universal Public Domain Dedication (https://creativecommons.org/publicdomain/zero/1.0/)
- Sources: FreePD.com (Kevin MacLeod's public-domain library, with tracks by Kevin MacLeod, Bryan
  Teoh and others) and HoliznaCC0. Track-by-track titles, composers and sources are in
  `assets/music/CREDITS.md`.

CC0 needs no attribution, so videos made with Show My Code can be shared anywhere. Credit is
given anyway.

### Show My Code logos

- Files: `assets/brand/**` in the skill, and the full logo kit in `docs/brand/**` at the top of the
  repository
- These are the project's trademarks and are **not** covered by the MIT License. You may use them
  to refer to Show My Code (for example, in an article, a list of tools, or a link to this
  repository). Don't use them to brand a different product or to suggest endorsement.

## Installed by `install.sh` (not stored in the repository or the skill)

`install.sh` runs `npm ci --ignore-scripts`, which installs the exact versions pinned in
`package-lock.json`, and then downloads Playwright's headless Chromium (Playwright fetches its
small ffmpeg helper along with it). None of this code is committed to the repository.

### Playwright and playwright-core 1.66.1

- License: Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0)
- Copyright (c) Microsoft Corporation. Playwright's own `NOTICE` and `ThirdPartyNotices.txt` are
  installed with it in `node_modules/playwright/`.
- Used to drive headless Chromium on your machine, with the sandbox on and all network blocked.

### Chromium (chrome-headless-shell)

- Downloaded once by `playwright install chromium-headless-shell` into Playwright's browser cache.
- Chromium is open source under the BSD 3-Clause license and the licenses of its components. Its
  license notices ship with the browser download (https://www.chromium.org/Home/).

### Playwright's ffmpeg helper

- Downloaded automatically by `playwright install` next to Chromium (a few MB), for Playwright's
  own screen-recording feature. Show My Code doesn't use it: it can't encode H.264, so the video
  is made with your own ffmpeg (below).
- License: GNU LGPL 2.1. Its license text ships with the download (`COPYING.LGPLv2.1`).

### GSAP 3.15.1

- License: GreenSock's Standard "No Charge" License, https://gsap.com/standard-license. This is
  not an OSI-approved open-source license. Read its terms before you reuse GSAP elsewhere.
- Copyright (c) 2008-2026, GreenSock. All rights reserved.
- Installed from npm. `scripts/render-video.mjs` inlines `gsap.min.js` into the video page it
  renders locally in headless Chromium to animate the explainer. GSAP's code isn't copied into
  this repository.

## System tools you install yourself

- **ffmpeg** encodes the video. It isn't bundled with this project or downloaded by its scripts;
  you install it with your package manager, and its license (LGPL or GPL, depending on the build)
  is between you and your ffmpeg distribution.
- **Node.js** and, optionally, **git** are also yours to install.
