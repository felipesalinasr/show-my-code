# codemap.json — the contract

`codemap.json` is the single file your agent writes after reading a codebase. Every
output (the interactive map, the explainer video, the map images and the one-page PDF)
is rendered from it by fixed templates. `scripts/validate.mjs` enforces every rule
below; fix any error it reports before rendering.

Write for a smart person who did **not** read the code: plain words, no jargon
unless it is the name of a tool they chose (e.g. "Supabase"). Short beats complete.
Every value is plain, single-line text: Markdown and HTML are shown as typed, not rendered.

```jsonc
{
  "version": 1,                               // always 1
  "project": {
    "name": "Snapnote",                       // ≤ 32 chars
    "tagline": "Notes that summarize themselves", // ≤ 60 chars, what it is
    "summary": "Write notes in the browser; an AI model turns long ones into short summaries you can search.", // ≤ 180 chars, what it does for its user
    "stack": ["Next.js", "Supabase", "OpenAI"],  // 1–6 items, each ≤ 20 chars
    "stats": {                                // OPTIONAL — omit it: the build fills it from scan.json
      "files": 142,
      "lines": 12034,
      "languages": [ { "name": "TypeScript", "share": 0.82 } ] // 1–5, share 0–1
    }
  },
  "layers": [                                 // 2–5 columns, drawn left → right
    { "id": "interface", "label": "Interface" }, // id: kebab-case; label ≤ 18 chars
    { "id": "server",    "label": "Server" },
    { "id": "data",      "label": "Data" },
    { "id": "external",  "label": "Outside services" }
  ],
  "nodes": [                                  // 4–12 parts of the app, max 7 per layer
    {
      "id": "web-app",                        // kebab-case, unique
      "label": "Web app",                     // ≤ 22 chars
      "layer": "interface",                   // must match a layers[].id
      "kind": "ui",                           // ui | api | logic | data | auth | external | config | job | util
      "summary": "The pages you click around in: note list, editor and search.", // ≤ 140 chars
      "files": ["app/(notes)/page.tsx", "components/"], // 1–8 real paths relative to repo root (dirs end with /), never a sensitive file
      "loc": 3200                             // OPTIONAL — omit it: the build counts the lines in `files`
    }
  ],
  "edges": [                                  // REQUIRED; [] if parts never call each other
    { "from": "web-app", "to": "notes-api", "label": "saves notes" } // direction of the call; no self-loops or duplicates; label optional, ≤ 22 chars
  ],
  "flows": [                                  // 1–4 journeys through the app
    {
      "id": "save-note",                      // kebab-case, unique
      "title": "Saving a note",               // ≤ 36 chars
      "steps": [                              // 2–6 steps; each consecutive pair SHOULD be an edge (either direction)
        { "node": "web-app",   "caption": "You hit save in the editor" }, // caption ≤ 64 chars
        { "node": "notes-api", "caption": "The API checks who you are" }
      ]
    }
  ],
  "highlights": [                             // OPTIONAL: 0–3 "worth knowing" facts, each ≤ 90 chars
    "All database access goes through lib/db.ts"
  ]
}
```

## Notes

- Layer ids are free-form kebab-case. Typical labels: `Interface`, `Server`, `Data`, `Outside services`. A CLI might use `Commands`, `Core`, `Storage`.
- Leave out `stats` and `loc`. `build.mjs` fills them from `scan.json` and real line counts.
- Only the keys shown above are allowed. Any other key is an **error**, not a warning.
- The guard checks every string, keys included, and rejects (as errors) any string that contains:
  - a secret: an API key, token, JWT, private key, URL with a password, or long random-looking string;
  - personal or internal details: an email address; a phone number (`+1 415 555 0199`, `(415) 555-0199`); an absolute path inside a home folder (`/Users/<name>`, `/home/<name>/<folder>`, `C:\Users\<name>`); an internal host name (`*.internal`, `*.corp`, `*.intranet`, `*.localdomain`, `*.home.arpa`, or `*.local` / `*.lan` in a URL or with a port) or a private IP address (`10.x.x.x`, `192.168.x.x`, `172.16–31.x.x`, `169.254.x.x`);
  - a control character, or an invisible or text-direction character (zero-width characters, bidi marks, soft hyphens and similar). This includes U+200C, the zero-width non-joiner used in Persian and some Indic scripts: write those words without it. Emoji sequences are fine.

  Invisible characters are stripped and look-alike forms (such as fullwidth letters) are folded to plain text before matching, so they can't hide a secret. Name services, never their credentials.
- Size limits (errors): nothing may be nested more than 8 levels deep (the schema above needs 5), a path in `files` may be at most 300 characters, and the whole file may hold at most 20,000 keys and strings. Paths in `files` must be relative to the repo root: absolute paths, `~`, `..` and sensitive files (keys, `.env`, credentials) are errors.
- Routes: a route written as `/home/<a>/<b>` (for example `/home/settings/billing`) or `/Users/<a>` looks like a home-folder path and is rejected. Describe the page in words ("the billing settings page") or drop the leading slash (`home/settings/billing`). Route parameters such as `/users/:id` or `/home/[slug]/posts` are fine.
- Warnings don't block the build, but fix the ones that make sense: a node with no edges, a flow step with no edge to the previous one, or a path that doesn't exist.
- How to choose good nodes, edges and flows is covered in SKILL.md, step 3.
