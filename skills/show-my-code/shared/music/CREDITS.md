# Music credits

Every bundled track is released under the **CC0 1.0 Universal Public Domain Dedication**
(https://creativecommons.org/publicdomain/zero/1.0/). You need no permission, pay no fee and owe
no credit, and the tracks may be redistributed. That means the skill can ship them, and videos
made with Show My Code can be shared anywhere. Credit is given here anyway.

## Product-demo tracks (FreePD.com)

FreePD.com was Kevin MacLeod's public-domain music library (2008–2025). These copies come from
Script Timer's mirror of that library, which notes that "every track was released under the
CC0 1.0 Universal public domain dedication on FreePD.com"
(https://script-timer.com/royalty-free-music/, checked Dec 2026). The composer names come from
the files' own tags.

| File | Mood (`--music`) | Track | Composer | Notes from the source |
|---|---|---|---|---|
| `demo.m4a` | `demo` (default) | Fresh Focus | not named in the file (FreePD.com) | "Explainers, product demos" |
| `launch.m4a` | `launch` | Inventing Flight | Bryan Teoh | "Launch videos, startup stories"; the file notes it was "dedicated to the Public Domain in 2020" |
| `keynote.m4a` | `keynote` | Inspiration | not named in the file (FreePD.com) | "Pitch videos, keynotes" |
| `tech.m4a` | `tech` | Screen Saver | Kevin MacLeod | "Tech explainers, screen recordings" |

## Lo-fi tracks (HoliznaCC0)

HoliznaCC0 releases their catalog as CC0: "This music is public domain Cc0, so use it how you want!"
Artist: https://freemusicarchive.org/music/holiznacc0 · Support: https://www.buymeacoffee.com/holizna

| File | Mood (`--music`) | Track | Collection | Source |
|---|---|---|---|---|
| `upbeat.m4a` | `upbeat` | Blue Skies | Happy Lo-Fi (Lofi Collection) | https://opengameart.org/content/happy-lo-fi-lofi-collection |
| `bright.m4a` | `bright` | Puppy Love | Happy Lo-Fi (Lofi Collection) | https://opengameart.org/content/happy-lo-fi-lofi-collection |
| `chill.m4a` | `chill` | City In The Rearview | Chill Beats (Collection) | https://opengameart.org/content/chill-beats-collection |
| `calm.m4a` | `calm` | Night Driving | Relaxing Instrumentals (Collection) | https://opengameart.org/node/161811 |

## A note on YouTube Content ID

Public-domain music is occasionally misregistered with Content ID by a third party. If a video
gets a claim, dispute it and cite the CC0 1.0 dedication and the source above.

## How the files were made

Each file is the first 70 seconds of the original MP3, with two-pass EBU R128 loudness
normalization to −16 LUFS / −1.5 dBTP, a 1.5 s fade-out, AAC 192 kbps, and all source metadata
stripped. The recipe is `tools/prepare-music.mjs` in the
[Show My Code repository](https://github.com/felipesalinasr/show-my-code) (it isn't shipped with
the installed skill and needs ffmpeg). From the repository root:

```bash
node tools/prepare-music.mjs <original.mp3> skills/show-my-code/shared/music/<mood>.m4a --seconds 70
```
