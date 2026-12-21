---
version: "1.0"
name: Show My Code
description: "A Linear-inspired product UI for exploring a codebase. Near-black 'inverted L' chrome (sidebar + header, #08090a) frames one inset content panel (#0d0e10, 12px radius, 1px hairline). Hierarchy comes from a 4-step surface ladder and 1px hairlines, never glows or gradients. One scarce accent, Show My Code brand blue (#0050f0), only for the primary button, focus ring, selection and the active flow. Layer colors are Linear-style label colors, used only as small dots, icon glyphs and flow pulses. Type is Inter (Display optical size for headings) at 13px app density, JetBrains Mono for paths. Everything is bundled, with no network."
inspiration:
  - "Linear app: inverted-L layout, board columns, issue properties sidebar, ⌘K command menu, Display options popover, tooltips with kbd hints, floating action bar"
  - "VoltAgent awesome-design-md: design-md/linear.app/DESIGN.md (surface ladder, hairlines, radii, type scale)"

colors:
  chrome: "#08090a"            # sidebar + header (the inverted L)
  panel: "#0d0e10"             # inset content panel / map canvas
  surface-1: "#121315"         # node cards, rows on hover
  surface-2: "#17181b"         # hovered cards, selected rows
  surface-3: "#1c1d21"         # popovers, menus, tooltips, floating bars
  surface-4: "#232428"         # pressed, kbd chips on surface-3
  hairline: "#222327"
  hairline-strong: "#2e3035"
  hairline-tertiary: "#3e3f45"
  highlight: "rgba(255,255,255,0.05)"   # 1px top edge on lifted surfaces
  ink: "#f7f8f8"
  ink-muted: "#d0d6e0"
  ink-subtle: "#8a8f98"
  ink-tertiary: "#62666d"
  accent: "#0050f0"            # brand blue — scarce
  accent-hover: "#1a62ff"
  accent-text: "#7ea3ff"       # accent used as text/icon on dark
  accent-soft: "rgba(0,80,240,0.16)"
  focus-ring: "0 0 0 2px rgba(46,107,255,0.55)"
  edge: "#34363c"
  edge-strong: "#6b6f78"
  layer-palette: ["#9B8AFB", "#26B5CE", "#F2C94C", "#F2994A", "#4CB782"]

typography:
  family: "Inter (variable, wght 100–900, opsz 14–32), bundled in shared/fonts; font-feature-settings 'cv01','ss03'"
  mono: "JetBrains Mono 400, bundled"
  title:      { size: 15px, weight: 600, tracking: -0.2px }    # view header title, panel title
  heading:    { size: 20px, weight: 600, tracking: -0.4px }    # dialog / overview headline (opsz 32 = Inter Display)
  body:       { size: 13px, weight: 400, lineHeight: 1.5 }     # app default (Linear density)
  body-strong:{ size: 13px, weight: 500 }
  small:      { size: 12px, weight: 400 }                      # meta, properties labels
  section:    { size: 12px, weight: 500, color: ink-subtle }   # sidebar/panel section labels — sentence case, NOT uppercase
  kbd:        { size: 11px, weight: 500, family: Inter }
  mono:       { size: 12px }                                   # file paths

rounded: { xs: 4px, sm: 6px, md: 8px, card: 10px, lg: 12px, xl: 16px, pill: 9999px }
spacing: "4px base: 4, 8, 12, 16, 20, 24, 32"
elevation:
  flat: "panel + hairline"
  lift: "surface-1, 1px hairline-strong, inset top highlight"
  pop: "surface-3, ring 1px hairline-strong, 0 8px 24px rgba(0,0,0,.45), inset top highlight"   # menus, tooltips, floating bars
  dialog: "surface-2, ring 1px hairline-strong, 0 24px 64px rgba(0,0,0,.6), 16px radius"
motion: "120ms (hover/press) and 200ms (panels/dialogs), cubic-bezier(0.2,0,0,1); fade+4px translate for popovers; no bounce; respect prefers-reduced-motion"
---

The tokens live in [`shared/theme.css`](../skills/show-my-code/shared/theme.css); this file explains them. File paths in this document (`shared/`, `templates/`, `scripts/`) are relative to the skill folder, [`skills/show-my-code/`](../skills/show-my-code). The design is inspired by Linear's public product UI. Show My Code is not affiliated with or endorsed by Linear.

## Principles

1. **The code is the protagonist.** Chrome is quiet so the map reads first, the way Linear lets the issue list lead.
2. **Inverted L.** Sidebar and header share `chrome`. The map lives in an inset `panel` with a 12px radius and a 1px `hairline`, with 8px of chrome showing on its right and bottom.
3. **Hierarchy through surfaces and hairlines.** No glows, no gradients, no colored card fills, no uppercase tracked eyebrows.
4. **One accent, used rarely:** the primary "Watch explainer" button, the focus ring, the selected node ring and the active flow path. Nothing else is blue.
5. **Layer colors are labels:** a 6–8px dot, an icon glyph, a pulse. Never a fill or a border.
6. **Linear density.** 13px body, 28–32px rows, 8px gaps, everything aligned to the 4px grid, with icons at 16px in 28–32px hit areas.
7. **Keyboard-first.** Every action has a shortcut, shown in tooltips and in the command menu.

## Layout (map page)

```
┌──────────────┬───────────────────────────────────────────────────────────────┐
│ ◧ Snapnote ⌄ │  Snapnote / Map      142 files · 12k lines ▮▮▮   ⊞ Display  ▶ Watch explainer 0:52 │  ← header 48px (chrome)
│ ⌕ Search  ⌘K │ ┌───────────────────────────────────────────────┬───────────┐ │
│              │ │ ● Interface 2   ● Server 4   ● Data 1   ● Out… │ Overview  │ │
│ Journeys     │ │  ┌──────┐       ┌──────┐                       │ or        │ │
│ ▶ Saving a n…│ │  │ card │ ───── │ card │ ...                   │ Part      │ │
│ ▶ Getting an…│ │  └──────┘       └──────┘                       │ details   │ │
│              │ │                                                │ (360px)   │ │
│ Parts        │ │        [ floating flow bar / zoom controls ]   │           │ │
│ ● Interface  │ └───────────────────────────────────────────────┴───────────┘ │
│   ◫ Web app  │                                                               │
│ ◧ Made with  │                                                               │
└──────────────┴───────────────────────────────────────────────────────────────┘
  sidebar 240px (chrome)          inset panel (panel bg, 12px radius, hairline)
```

## Components

**Source of truth:** every component below is implemented once, in `shared/ui.css` (styles) and
`shared/ui.js` (`SMCUI` DOM builders: createElement/textContent only, no listeners). The map page
(`templates/map.html`), the explainer video and the one-pager all render these builders, so they cannot drift apart.
Change a component there, never in a page. For deterministic renders (video frames), put class
`smc-static` on `<body>` to switch every transition and animation off.

### Sidebar (240px, chrome)
- **Workspace row:** a 20px project avatar tile (first letter, 5px radius, neutral surface-4 with ink text), the project name in body-strong, and a quiet chevron. The tagline appears in the overview only.
- **Search row:** looks like a Linear sidebar item: magnifier icon, "Search", and a right-aligned `⌘K` kbd (`Ctrl K` off macOS). It opens the command menu.
- **Sections** use section labels in sentence case: "Journeys", "Parts", "Worth knowing". Each section label collapses its section when clicked.
- **Rows** are 28px tall with a 6px radius and 8px padding: a 16px icon, then a label, then quiet meta on the right. Hovering uses surface-2. The active row uses surface-3 with ink text.
  - Journeys: a play glyph tinted with the journey's start-layer color, the title, and the step count on the right.
  - Parts: grouped by layer. Each group has a dot, the layer name and a count. Each part row has its kind icon (tinted with the layer color), the label, and lines of code on the right in ink-tertiary with tabular numbers. Clicking a row selects the node and pans to it.
- **Footer:** "Made with Show My Code" with the brand icon at 16px, in ink-tertiary.

### View header (48px, chrome)
- **Left:** a breadcrumb, "Project / Map", with the title type and ink-subtle separators.
- **Middle:** quiet stats ("385 files · 69,459 lines") and a 64×4px language bar with tooltips.
- **Right:** the "Display" button opens the Display popover and the "Export" button opens the Export menu (both secondary, 32px, with 16px icons), then the details-panel toggle (ghost icon). Last comes the primary button: "▶ Watch explainer" with its duration in a subtle pill. It has an accent background, 8px radius, 32px height and 13px/500 text. It's the only blue element in the chrome.

### Map canvas (panel)
- A dot grid at 4% white, 24px pitch. No vignettes or glows.
- **Board columns:** a lane background at 1.4% white with a 12px radius. The header has a dot, the label and a count (shared/render.js).
- **Node cards:** surface-1, a 1px hairline-strong border, a 10px radius and a top highlight. The kind icon sits in a 32px tile tinted with the layer color at 10%. The label is 14px/500; the path is in mono at 11px.
  - **Hover:** surface-2 and hairline-tertiary.
  - **Selected:** a 2px accent ring (no blur) plus an accent-soft halo ring 4px outside it.
- **Edges:**
  - Neutral `edge` color at 1.25px with small arrowheads.
  - Highlighted (hover or selection neighbors): edge-strong with the strong arrow and a visible label pill (surface-3, hairline, 6px radius).
  - Active flow hop: accent-text color.
- **Dimming:** unrelated nodes and edges drop to 25% opacity over 120ms.
- **Zoom control:** a floating "pop" segmented control at the bottom right: `−`, `93%`, `+`, a separator, then fit. Each button has a tooltip with its shortcut.

### Details panel (360px, right side of the inset panel, hairline left border)
- **Default view, Overview:**
  - project name in the heading type and the tagline in ink-subtle
  - the summary paragraph
  - a "Properties" list: Stack (chips), Languages (bar plus legend), Parts, Connections, Layers
  - "Worth knowing" items as rows with a small icon
- **Part view** (when a node is selected): this is Linear's issue sidebar.
  - **Header:** a back arrow (to Overview), the kind icon, the label in the title type, and a close button.
  - **Summary.**
  - **Properties:** rows of a label (ink-subtle, 96px column) and a value. The rows are Layer (dot + name), Kind, Lines of code (tabular), Share of code (a thin bar plus %), and Connections.
  - **Key files:** mono rows with a file icon, and a copy button that appears on hover. Copying shows a toast.
  - **Talks to / Used by:** rows with the kind icon and label, plus the edge label in ink-subtle on the right. Clicking selects that part.
  - **In journeys:** rows with a play glyph. Clicking plays that journey from the step where this part appears.
- The panel can be toggled with the `]` key and a header icon button. When closed, the canvas takes the full width.

### Command menu (⌘K, Ctrl+K, `/`)
- **Container:** a dialog 640px wide, positioned at 18vh, using the dialog elevation and a 12px radius. It sits on a scrim of black at 50%.
- **Input:** a 52px row at 15px with the placeholder "Search parts, files and journeys…" and an `esc` kbd on the right.
- **Groups**, each with a section label: Parts, Journeys, Files (the paths from every node), Actions and Export. The actions are Watch explainer, Fit map, Toggle edge labels, Toggle details panel, Toggle sidebar, Export… (`E`) and Keyboard shortcuts. The Export group lists the five downloads from the Export menu ("Download map image" with meta "PNG", …) in menu order; one that wasn't generated shows "Not generated", is dimmed, and is skipped by the arrow keys (clicking it explains why in a toast).
- **Rows:** 36px tall with a 6px radius. Each has an icon, the label with the matched characters in ink while the rest are muted, and meta or a kbd on the right. The active row uses surface-3. The arrow keys move between rows, ⏎ runs the row, and it's mouse-hover aware.
- **Footer:** the hints "↑↓ to navigate · ⏎ to open · esc to close" in ink-tertiary.
- Fuzzy matching runs on the label, the summary and the paths. With an empty query, the menu shows Journeys and Actions.

### Display popover (the "Display" button)
- A Linear-style popover at 280px with the pop elevation. It has toggles (Linear switch: a 28×16 track, surface-4 when off and accent when on) for:
  - Edge labels
  - File paths on cards
  - Dim unrelated parts on hover
  - Details panel
- Below the toggles is a "Reset view" button.

### Export menu (the "Export" button, `E`)
- A Linear-style dropdown at 280px with the pop elevation, anchored under the button's right edge. An "Export" section label, then one 32px row per download. Each row has a 16px icon (ink-subtle), the label, and the format as quiet meta on the right (12px, ink-tertiary):
  - Map image · PNG → `map.png` (image icon)
  - Map image, light · PNG → `map-light.png` (sun icon)
  - Map · SVG (vector) → `map.svg` (vector icon)
  - One-pager · PDF → `report.pdf` (document icon)
  - Explainer video · MP4 → `video.mp4` (film icon)
- Rows are `<a href download>` links with a friendly file name (`snapnote-map.png`) and `target="_blank"`. Over http they download. Over file:// Chrome ignores `download` and opens the file in a new tab, so the map is never replaced.
- An asset that wasn't generated renders the row disabled: ink-tertiary text, a dimmed icon, meta "Not generated", no hover fill. Clicking it explains in an info toast. The video row turns disabled when the video fails to load.
- Keyboard: `E` opens it with focus on the first enabled row, ↑↓ move, ⏎ downloads, esc closes. The same five downloads are ⌘K actions.

### Flow bar (when a journey plays)
- A floating pop bar centered 16px above the bottom of the canvas, max 720px wide. From left to right it holds:
  1. the journey dot and title
  2. "2 / 5" in a kbd-like tabular chip
  3. the caption in ink at 13px/500
  4. prev, play/pause and next icon buttons
  5. a separator and a close button
- A segmented progress row of 2px segments runs along the bottom edge. Each segment is tinted with its step's layer color when done and with the accent when active.
- During playback the active node gets the accent ring and a pulse travels along the hop, using the layer color with a white head. Non-flow nodes are dimmed.

### Tooltips
- Surface-3 with the pop elevation, a 6px radius, 12px ink text, 6px by 8px padding, and kbd chips on the right. They appear after a 400ms delay (instantly when moving between tooltips) and fade in over 120ms.

### Kbd
- Inter 11px/500, ink-subtle, surface-4 background, 1px hairline-strong border, 4px radius, a minimum width of 18px, and a height of 18px.

### Buttons
- **Primary:** accent background with white text; hover uses accent-hover.
- **Secondary:** surface-1 background with a hairline-strong border and ink text; hover uses surface-2.
- **Ghost / icon:** transparent with ink-subtle icons; hover uses surface-2 with ink.
- **Sizes:** 32px (default) and 28px (compact), with an 8px radius. Icons are 16px.
- **Focus:** every focusable element shows the focus ring.

### Dialogs
- **Explainer dialog:** the dialog elevation with a 16px radius. The header holds a "▶" icon tile, the title "Snapnote in 52 seconds" in the title type, a secondary "Download MP4" button and a close button. The video sits in a 10px-radius frame on black. The footer note reads "Rendered on your machine. Nothing was uploaded." in ink-tertiary with a lock icon.
- **Keyboard shortcuts dialog (`?`):** two columns of action and kbd rows. Groups: General, Journeys, Map, and Explainer and export (Watch explainer `V`, Export menu `E`, Download video `D`).

### Toasts
- Bottom right, pop elevation, 12px radius, a success-colored check icon, 13px text, auto-dismissed after 2.2s.

## Video (templates/video.html)

The video is a launch-style tour of the real app UI. The app window (1280×720 CSS px, the map page's frame built from the same `SMCUI` builders) sits on a 1920×1080 stage, and a camera moves over it. It is not a separate drawing of the map, so the video and the map can't drift apart.

**Scenes, in order**
1. **Intro:** the project's avatar tile, its name and the tagline.
2. **What it does:** the summary and the stack chips.
3. **By the numbers:** counters for files, lines and parts, plus the language bar (skipped when there are no stats).
4. **Map reveal** ("How it fits together"): the app window rises into frame, columns and cards pop in column by column, and the edges draw.
5. **Click a part** ("Click any part to see what it does"): a cursor clicks the most-connected part and the details panel slides in.
6. **Each journey** (up to 4): the cursor starts the first journey from the sidebar. The flow bar steps through the captions while a pulse travels along each hop and the map camera follows.
7. **⌘K** ("Jump to anything with ⌘K"): the command menu opens, a query is typed and a part opens.
8. **Worth knowing** (only when there are highlights): the overview in the details panel scrolls to "Worth knowing".
9. **Outro:** the name lockup, "Explore the interactive map → .show-my-code/index.html" and "Made with Show My Code".

**Look**
- Headlines sit in a band above the window: a sentence-case eyebrow (20px/500 ink-subtle with a 6px accent dot) over a title in Inter Display (opsz 32) at tight tracking. There's no gradient text.
- The background is `panel`, with no atmospheric blobs. The only glows allowed are flow pulses (the layer color with a white head), because they carry information.
- Journey captions are the app's own flow bar inside the window (the "2 / 5" chip and the 13px caption). The camera scales the window by about 1.5× during journeys, so the caption reads at about 20px on the 1080p frame. There is no separate lower-third.

**Timing and encoding**
- The length is always 30–60 seconds. The timeline is measured first, then its holds are stretched or shortened to fit, and anything still outside the range is time-scaled.
- 1920×1080 at 30 fps by default (`--fps` takes 24, 25, 30, 50 or 60). Frames are JPEGs piped to ffmpeg and encoded as H.264 (libx264, yuv420p, CRF 18). Music is mixed in afterwards as AAC 192 kbps with the video stream copied untouched.
- `video.jpg` (the poster) is the last frame, the outro lockup.
- Rendering is deterministic: one paused GSAP timeline is seeked frame by frame, and discrete UI states (details panel, active journey, ⌘K query) are keyframed "tracks" re-applied on every seek. `smc-static` switches CSS transitions off, so frames can be rendered in any order by parallel pages.

## Don'ts
- No uppercase letter-spaced labels, no gradient text, no colored card fills, no glows on static UI.
- Use only one accent. Never use blue for decoration.
- No emoji in the UI.
- No external fonts, CDNs or network requests.

## One-pager report (templates/report.html)

`report.pdf` is one US Letter page in portrait (816×1056 CSS px, 8.5×11in) that prints well in black and white. `report.png` is a 2× preview of the same page. Both are built by `scripts/build-report.mjs` and live at `.show-my-code/report.pdf` and `.png`.

**Built from the shared kit**
- The report renders every component through `shared/ui.js` (`SMCUI`) and `shared/ui.css`, the same kit as the map page and the video:
  - `chips`, `statBand`, `section`, `layerHead`, `partRow`
  - `journey` (numbered steps with a chain-line fallback)
  - `noteRow`, `brandMark`
- `templates/report.html` keeps only print layout: the page grid, title block, columns, map frame, density ladder and fit logic.
- The page carries `smc-doc`, the kit's document context. It lays the shared rows out as print rows and sizes them from `--doc-*` custom properties, which the density ladder sets.
- The template never restyles a kit component. A test checks this.

**Page**
- White paper with the `smc-light` tokens.
- Margins are 48px at the sides, 40px at the top and 24px under the footer, giving a 720px column.
- Every gap is on the 4px rhythm.
- No gradients, blurs or raster images, so the whole PDF stays vector and crisp at any zoom.
- Outlines are 1px borders or zero-blur rings, never soft shadows.
- Hierarchy comes from hairlines (`hairline` inside, `hairline-strong` on boxes), ink steps and weight. There are no fills.

**Top to bottom**
1. **Header**
   - A 40px avatar tile (first letter, 10px radius, `surface-3` with a `hairline-strong` border).
   - The name in Inter Display (opsz 32), 28px/600 at -2%. A long name shrinks to 22px before it wraps.
   - The tagline at 14px in ink-subtle.
   - On the right, "Codebase one-pager" (12px/500 ink-muted) over the date (ink-subtle).
2. **Overview**
   - The summary as a lead paragraph in ink-muted.
   - The stack as the kit's Linear chips (`SMCUI.chips`): 22px pills with a `hairline-strong` ring and 12px/500 text.
   - A boxed stat row with a 10px radius. Each cell has a number (21px/600 Display, tabular) over a label (11px ink-subtle): files, lines of code, parts and layers. When `stats` is missing, it falls back to parts, layers, connections and journeys.
   - The language cell is a 6px segmented bar with 2px gaps plus a legend. It uses the kit's monochrome ink ramp (`SMCUI.LANG_MONO`: ink-muted → hairline-strong tokens), never layer colors, so a language can't be mistaken for a layer.
3. **Section headings**
   - 13px/600 ink in sentence case, with a tabular count in ink-tertiary.
   - A hairline rule runs to the right edge.
4. **How it fits together**
   - The shared map (`layout(…, { theme: 'light' })` and `renderMap(…, { theme: 'light', edgeLabels: false })`) sits in a frame: `#fbfbfc`, 1px hairline, 12px radius, 12px side padding.
   - Columns are pulled to 84 layout units apart (screens use up to 208) with an exact piecewise-linear x-remap of the layout. Cards and edge endpoints keep their geometry.
   - The viewBox is cropped to the lanes plus 4 units.
   - The map always fills the frame width. Only a map taller than 300px (two crowded layers) is height-capped.
   - For print, card labels are 16.5 units and lane labels 15 units. That puts card labels at about 7pt on paper for 3–4 layers.
5. **Parts**
   - Grouped by layer in the map's top-to-bottom order, under a layer header: a 6px dot, the label and a count.
   - Each row has the kind icon in the layer color, the label (500), the first key file (JetBrains Mono, ink-subtle) and lines of code on the right (`3.2k`).
   - A path that doesn't fit keeps its useful end ("…/notes/route.ts") and is cut at a `/`.
   - The summary sits below, indented to the label.
   - Two columns, balanced in reading order. A group split across columns repeats its header.
6. **Journeys**
   - One to three sit side by side; four make a 2×2 grid.
   - Each starts with a play glyph in the starting layer's color, then the title (balanced wrap) and the step count.
   - Steps are 16px numbered rings on a hairline rail, with the part name (500, ink) and the caption (ink-subtle).
   - When space runs out, every journey switches together to a chain line: "Web app → Notes API → Database".
7. **Worth knowing**
   - Up to three items in columns, each with a 14px bulb icon.
8. **Footer**
   - A hairline above.
   - The brand icon at 14px, then "Made with Show My Code · Generated locally, nothing uploaded".
   - On the right, the repo-relative output path in mono.

**Fitting the page (density ladder)**
- The page measures itself in Chromium and walks 14 levels from comfortable to dense. It takes the first level that fits.
  - The type steps from 12.5px down to 9.5px (body text), and spacing tightens from 32px to 12px between sections.
  - Journeys keep their captions as long as possible. When they collapse to chain lines, spacing relaxes again.
  - The map never shrinks for normal maps.
- Space left over is shared out, so short reports stay balanced: first the map canvas breathes (up to 32px), then the section gaps open evenly (up to 24px each).
- If even the densest level overflows, which only happens when every string is at its schema limit, the text sections scale down uniformly. The map keeps its full width.
- Text is never truncated mid-line or clipped. Only file paths are front-trimmed, at a `/`.

**Safety**
- The page runs in sandboxed headless Chromium (the sandbox stays on unless the user opts out with `SMC_NO_SANDBOX=1`). Every request is aborted, and the page is loaded only with `page.setContent`.
- A strict CSP sets `default-src 'none'`, `base-uri 'none'` and `form-action 'none'`.
- Data is embedded as JSON with `<` `>` `&` U+2028 U+2029 escaped, and it reaches the DOM only through `textContent`.
- Fonts and the brand icon are inlined as data URIs.
