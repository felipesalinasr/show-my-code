#!/usr/bin/env bash
# Show My Code installer. Scanning and rendering run locally. Your agent handles code under its own privacy policy.
#
# This is the skill's own installer: it sits in the skill folder (skills/show-my-code/ in the
# repository) and is copied along with the skill. The repository's top-level install.sh only
# forwards its arguments here, so `git clone ... && ./show-my-code/install.sh` works too.
#
#   ./install.sh               In a git clone of the repository: copy the skill (skills/show-my-code)
#                              to ~/.agents/skills/show-my-code (the shared folder read by Codex, Cursor,
#                              Copilot, Gemini CLI, Goose, Amp, Roo, OpenCode...), link
#                              ~/.claude/skills/show-my-code to it for Claude Code when ~/.claude exists,
#                              then set it up.
#   ./install.sh --here        Set up the skill folder in place (after `npx skills add`, `gh skill install`
#                              or a manual copy). This is also what happens when the skill folder is not
#                              inside a git clone of the repository.
#   ./install.sh --dir <dir>   Copy the skill to <dir>/show-my-code (one agent's skills folder), set it up.
#   ./install.sh --help
#
# Only the skill folder is ever copied (SKILL.md, scripts, shared assets, templates, references,
# examples, licenses): never the repository's tests, docs or CI files.
#
# "Set up" = `npm ci --ignore-scripts` (the packages pinned in package-lock.json: playwright, gsap and
# playwright-core; no install scripts run) + Playwright's headless Chromium, which Playwright fetches
# together with its small ffmpeg helper. Those are the only downloads. No sudo, no `curl | bash`, no
# telemetry. Your own ffmpeg (needed for the video; Playwright's helper can't encode it) is checked,
# never installed.
#
# Safety: it only writes into a destination that is missing, empty, or already holds this skill
# (a SKILL.md with `name: show-my-code`). Anything else is left untouched and the script stops.
# Re-running is safe: it refreshes the copy and skips what is already installed.
set -euo pipefail

SKILL_NAME="show-my-code"
REPO_URL="https://github.com/felipesalinasr/show-my-code"

say()  { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
ok()   { printf '  ✓ %s\n' "$*"; }
warn() { printf '  ! %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
die() {
  printf '\n✗ %s\n' "$1" >&2
  shift
  local line
  for line in "$@"; do printf '    %s\n' "$line" >&2; done
  exit 1
}

usage() {
  cat <<EOF
Show My Code installer. Scanning and rendering run locally. Your agent handles code under its own privacy policy.

Usage:
  ./install.sh                 In a git clone of the repository: copy the skill (its
                               skills/show-my-code folder) to ~/.agents/skills/show-my-code (read by
                               Codex, Cursor, GitHub Copilot, Gemini CLI, Goose, Amp, Roo, OpenCode
                               and more), link ~/.claude/skills/show-my-code to it for Claude Code
                               if ~/.claude exists, then set it up.
  ./install.sh --here          Set up the skill folder in place. Use it after \`npx skills add\`,
                               \`gh skill install\` or a manual copy, for example:
                                 bash ~/.agents/skills/show-my-code/install.sh --here
                               This is the default when the skill folder is not inside a git clone
                               of the repository. In a clone, it sets up skills/show-my-code where
                               it is (for development).
  ./install.sh --dir <folder>  Copy the skill to <folder>/show-my-code (an agent's skills folder,
                               for example ~/.cursor/skills), then set it up there.
  ./install.sh --help          Show this help.

Only the skill folder is copied: SKILL.md, its scripts, assets, templates, references, examples
and licenses. The repository's tests, docs and CI files stay in the clone.

Setup runs \`npm ci --ignore-scripts\` (the packages pinned in package-lock.json: playwright, gsap
and playwright-core; no install scripts run) and downloads Playwright's headless Chromium once
(about 200 MB on disk, plus Playwright's small ffmpeg helper, kept in Playwright's shared browser
cache). Nothing else is downloaded. No sudo, no telemetry.

Requirements: Node.js 20+ and npm. ffmpeg with libx264 is needed for the video only (the map,
images and PDF work without it); this script checks for it but never installs it. git is optional.

Re-running is safe. The script never overwrites a folder unless it is empty or already holds
this skill. Set SMC_NO_SANDBOX=1 only if Chromium's sandbox can't start on your Linux machine
and you accept running it without the sandbox (see the README at
$REPO_URL).

More: $REPO_URL
EOF
}

# ── helpers ────────────────────────────────────────────────────────────────────

# Physical path of an existing folder (symlinks resolved); prints nothing and fails otherwise.
phys() { (cd "$1" 2>/dev/null && pwd -P); }

dir_is_empty() { [ -z "$(ls -A "$1" 2>/dev/null)" ]; }

# True if <dir>/SKILL.md has YAML frontmatter with `name: show-my-code`. (Plain awk: works with mawk.)
is_our_skill() {
  [ -f "$1/SKILL.md" ] || return 1
  awk -v want="$SKILL_NAME" '
    NR == 1 { if ($0 !~ /^---[ \t\r]*$/) { bad = 1; exit }; next }
    /^---[ \t\r]*$/ { exit }
    /^name:/ { v = $0; sub(/^name:[ \t]*/, "", v); gsub(/["'\'' \t\r]/, "", v); if (v == want) found = 1; exit }
    END { exit (found && !bad) ? 0 : 1 }
  ' "$1/SKILL.md"
}

# Show paths under $HOME as ~/... (display only).
tildify() {
  case "$1" in
    "$HOME_P"/*) printf '~/%s' "${1#"$HOME_P"/}" ;;
    "$HOME"/*) printf '~/%s' "${1#"$HOME"/}" ;;
    *) printf '%s' "$1" ;;
  esac
}

# A path to paste into a shell command: ~/... when it needs no quoting, else the quoted full path.
qpath() {
  case "$1" in
    *[!A-Za-z0-9._/+-]*) printf '"%s"' "$1" ;;
    *) tildify "$1" ;;
  esac
}

expand_tilde() {
  case "$1" in
    "~") printf '%s' "$HOME" ;;
    "~/"*) printf '%s/%s' "$HOME" "${1#\~/}" ;;
    *) printf '%s' "$1" ;;
  esac
}

case "$(uname -s 2>/dev/null || echo unknown)" in
  Darwin) PLATFORM=macos ;;
  Linux) PLATFORM=linux ;;
  MINGW* | MSYS* | CYGWIN*) PLATFORM=windows ;;
  *) PLATFORM=other ;;
esac

node_hint() {
  case "$PLATFORM" in
    macos) info "Install it with Homebrew (brew install node) or from https://nodejs.org" ;;
    linux) info "Install Node.js 20+ from https://nodejs.org/en/download (distro packages are often older)" ;;
    *) info "Install it from https://nodejs.org" ;;
  esac
}

git_hint() {
  case "$PLATFORM" in
    macos) info "Install it with: xcode-select --install   (or: brew install git)" ;;
    linux) info "Install it with your package manager, for example: sudo apt install git" ;;
    *) info "Install it from https://git-scm.com" ;;
  esac
}

ffmpeg_hint() {
  case "$PLATFORM" in
    macos)
      if command -v brew >/dev/null 2>&1; then info "Install it with: brew install ffmpeg"
      else info "Install Homebrew (https://brew.sh), then: brew install ffmpeg   (or get a build from https://ffmpeg.org/download.html)"
      fi ;;
    linux)
      if command -v apt-get >/dev/null 2>&1; then info "Install it with: sudo apt install ffmpeg"
      elif command -v dnf >/dev/null 2>&1; then info "Install it with: sudo dnf install ffmpeg   (Fedora: enable RPM Fusion first; ffmpeg-free has no libx264)"
      elif command -v pacman >/dev/null 2>&1; then info "Install it with: sudo pacman -S ffmpeg"
      elif command -v zypper >/dev/null 2>&1; then info "Install it with: sudo zypper install ffmpeg   (openSUSE: from the Packman repo for libx264)"
      elif command -v apk >/dev/null 2>&1; then info "Install it with: sudo apk add ffmpeg"
      else info "Install ffmpeg with your package manager, or get a build from https://ffmpeg.org/download.html"
      fi ;;
    *) info "Get a build from https://ffmpeg.org/download.html" ;;
  esac
  info "This script never runs sudo or installs system packages; run the command yourself."
}

playwright_cache() {
  if [ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then
    if [ "$PLAYWRIGHT_BROWSERS_PATH" = "0" ]; then printf '%s' "$TARGET/node_modules/playwright-core/.local-browsers"
    else printf '%s' "$PLAYWRIGHT_BROWSERS_PATH"; fi
  elif [ "$PLATFORM" = macos ]; then printf '%s' "$HOME/Library/Caches/ms-playwright"
  else printf '%s' "${XDG_CACHE_HOME:-$HOME/.cache}/ms-playwright"
  fi
}

# ── arguments ──────────────────────────────────────────────────────────────────

: "${HOME:?HOME is not set}"
HOME_P="$(phys "$HOME" || printf '%s' "$HOME")"
MODE=""
SKILLS_DIR=""
usage_error() {
  printf '✗ %s\n' "$1" >&2
  [ $# -lt 2 ] || printf '    %s\n' "$2" >&2
  printf '    See: ./install.sh --help\n' >&2
  exit 2
}
set_mode() {
  if [ -n "$MODE" ] && [ "$MODE" != "$1" ]; then usage_error "Use either --here or --dir, not both."; fi
  MODE="$1"
}
while [ $# -gt 0 ]; do
  case "$1" in
    -h | --help) usage; exit 0 ;;
    --global) set_mode global ;;
    --here) set_mode here ;;
    --dir)
      case "${2:-}" in '' | -*) usage_error "--dir needs a skills folder, for example: ./install.sh --dir ~/.cursor/skills" ;; esac
      set_mode dir; SKILLS_DIR="$2"; shift ;;
    --dir=*)
      set_mode dir; SKILLS_DIR="${1#--dir=}"
      [ -n "$SKILLS_DIR" ] || usage_error "--dir needs a skills folder, for example: ./install.sh --dir ~/.cursor/skills" ;;
    *)
      usage_error "Unknown argument: $1" "To install into one agent's skills folder, use: ./install.sh --dir <skills-folder>" ;;
  esac
  shift
done

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
is_our_skill "$SRC" || die "This folder doesn't look like Show My Code: $SRC" \
  "Its SKILL.md with \`name: $SKILL_NAME\` is missing. Run install.sh from the skill's own folder."
[ -f "$SRC/package.json" ] && [ -f "$SRC/package-lock.json" ] || die "package.json or package-lock.json is missing in $SRC." \
  "Get a complete copy: git clone --depth 1 $REPO_URL"

# In the repository, the skill is <root>/skills/show-my-code and <root>/install.sh forwards here (it
# carries REPO_MARKER). REPO_ROOT is that <root> (a git clone or a downloaded archive); CLONE_ROOT is
# set only for a git clone. An installed copy of the skill has neither.
REPO_MARKER="show-my-code: repository installer (forwards to skills/show-my-code/install.sh)"
repo_root_of() {
  local parent root
  parent="$(dirname "$1")"
  [ "$(basename "$parent")" = skills ] || return 1
  root="$(dirname "$parent")"
  [ -f "$root/install.sh" ] && grep -qF "$REPO_MARKER" "$root/install.sh" 2>/dev/null || return 1
  printf '%s' "$root"
}
REPO_ROOT="$(repo_root_of "$SRC" || true)"
CLONE_ROOT=""
if [ -n "$REPO_ROOT" ] && [ -e "$REPO_ROOT/.git" ]; then CLONE_ROOT="$REPO_ROOT"; fi

TARGET=""        # the folder that gets set up
LINK_CLAUDE=0    # also link ~/.claude/skills/show-my-code → TARGET
COPIED=0
UPDATED=0

say "Show My Code installer"
say "Scanning and rendering run locally. Your agent handles code under its own privacy policy."

# ── requirements ───────────────────────────────────────────────────────────────

step "Checking requirements"
# The probes below run from the skill folder, never from the folder this script was started in (often
# the user's repo, when an agent follows SKILL.md): like the skill's scripts, they don't let a repo
# supply a program or, on Windows, a DLL from its working directory.
in_src() { (cd "$SRC" && "$@"); }
if [ "$PLATFORM" = windows ]; then
  warn "Native Windows isn't tested. Use WSL 2 (for example Ubuntu) and run this script there."
fi
if [ "$PLATFORM" = linux ] && [ "$(id -u 2>/dev/null || echo 1000)" = 0 ]; then
  warn "Running as root: Chromium won't start its sandbox as root. Run this as your normal user."
fi

if ! in_src command -v node >/dev/null 2>&1; then
  printf '  ✗ Node.js not found (Node.js 20 or newer is required)\n'
  node_hint
  die "Install Node.js 20+, then re-run this script."
fi
NODE_MAJOR="$(in_src node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
case "$NODE_MAJOR" in '' | *[!0-9]*) NODE_MAJOR=0 ;; esac
if [ "$NODE_MAJOR" -lt 20 ]; then
  printf '  ✗ Node.js 20 or newer is required (found %s)\n' "$(in_src node -v 2>/dev/null || echo unknown)"
  node_hint
  die "Update Node.js, then re-run this script."
fi
ok "node $(in_src node -v)"

if ! in_src command -v npm >/dev/null 2>&1; then
  printf '  ✗ npm not found (it normally comes with Node.js)\n'
  node_hint
  die "Install npm, then re-run this script."
fi
ok "npm $(in_src npm -v 2>/dev/null || echo '?')"

if in_src command -v git >/dev/null 2>&1; then
  ok "$(in_src git --version 2>/dev/null || echo git)"
else
  warn "git not found (optional). With git, the scan skips files your .gitignore excludes; without it, it walks the folder."
  git_hint
fi

# FFMPEG_PATH, as in the skill's scripts: a path is relative to the folder this script was started in
# (made absolute here, and passed on that way to the preflight, which runs in the skill folder); a bare
# name is looked up on PATH.
FFMPEG_BIN="${FFMPEG_PATH:-ffmpeg}"
case "$FFMPEG_BIN" in
  /* | [A-Za-z]:[\\/]*) ;;
  */* | *\\*) FFMPEG_BIN="${PWD%/}/${FFMPEG_BIN#./}" ;;
esac
if [ -n "${FFMPEG_PATH:-}" ]; then export FFMPEG_PATH="$FFMPEG_BIN"; fi
FFMPEG_OK=1
if in_src command -v "$FFMPEG_BIN" >/dev/null 2>&1; then
  encoders="$(in_src "$FFMPEG_BIN" -hide_banner -encoders 2>/dev/null || true)"
  case "$encoders" in
    *libx264*) ok "ffmpeg with libx264 ($FFMPEG_BIN)" ;;
    *)
      FFMPEG_OK=0
      warn "ffmpeg ($FFMPEG_BIN) has no libx264 encoder, so it can't encode the video."
      info "The map, images and PDF work without it."
      ffmpeg_hint ;;
  esac
else
  FFMPEG_OK=0
  warn "ffmpeg not found. It's needed only for the video; the map, images and PDF work without it."
  ffmpeg_hint
fi

# ── where to install ───────────────────────────────────────────────────────────

# Build a clean candidate on the same filesystem. Keep the live copy usable
# through downloads and preflight. In-place setup replaces only node_modules.
stage_install() {
  local parent="$1" name
  WORK="$(mktemp -d "$parent/.smc-install.XXXXXXXX")"
  trap cleanup_install EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP
  TARGET="$WORK/candidate"
  mkdir "$TARGET"
  for name in SKILL.md LICENSE THIRD_PARTY_NOTICES.md install.sh package.json package-lock.json assets examples references scripts shared templates; do
    cp -pR "$SRC/$name" "$TARGET/"
  done
}

cleanup_install() {
  if { [ -e "$WORK/previous" ] || [ -L "$WORK/previous" ]; } && [ ! -e "$LIVE" ] && [ ! -L "$LIVE" ]; then
    mv "$WORK/previous" "$LIVE" || { warn "Restore the previous installation from $WORK/previous"; return 1; }
  fi
  rm -rf "${WORK:?}"
}

activate_install() {
  local candidate="$TARGET" item name
  if [ "$COPIED" = 0 ]; then
    candidate="$TARGET/node_modules"
  elif [ -d "$LIVE" ]; then
    # Keep user-created top-level entries outside the managed runtime.
    for item in "$LIVE"/* "$LIVE"/.[!.]* "$LIVE"/..?*; do
      [ -e "$item" ] || [ -L "$item" ] || continue
      name="${item##*/}"
      [ -e "$TARGET/$name" ] || cp -pR "$item" "$TARGET/"
    done
  fi
  if [ -e "$LIVE" ] || [ -L "$LIVE" ]; then mv "$LIVE" "$WORK/previous"; fi
  mv "$candidate" "$LIVE"
  TARGET="$FINAL"
  if [ "$UPDATED" = 1 ]; then ok "Updated the existing copy"; fi
}

# Absolute physical path of a folder that may not exist yet (its existing part has symlinks resolved).
abs_path() {
  local p="$1" rest=""
  case "$p" in /*) ;; *) p="$PWD/$p" ;; esac
  while [ ! -d "$p" ]; do
    rest="/$(basename "$p")$rest"
    p="$(dirname "$p")"
  done
  case "$rest" in */. | */./* | */.. | */../*) die "Use a plain path for --dir (no . or .. after the part that exists): $1" ;; esac
  p="$(phys "$p")" || die "Can't open $1. Nothing was changed."
  printf '%s%s' "${p%/}" "$rest"
}

# True if <dir> sits directly in an agent's skills folder: <...>/.<agent>/skills/<dir> or
# <...>/.config/<agent>/skills/<dir> (for example ~/.claude/skills/show-my-code).
in_agent_skills_dir() {
  local parent grand
  parent="$(dirname "$1")"
  [ "$(basename "$parent")" = skills ] || return 1
  grand="$(dirname "$parent")"
  case "$(basename "$grand")" in .?*) return 0 ;; esac
  [ "$(basename "$(dirname "$grand")")" = .config ]
}

# Install a copy into <skills-dir>/show-my-code, refusing anything that isn't missing, empty or ours.
install_copy() {
  local skills_dir skills_p dest target_p
  skills_dir="$(expand_tilde "$1")"
  if [ "$(basename "$skills_dir")" = "$SKILL_NAME" ]; then
    die "--dir takes the skills folder that should contain $SKILL_NAME, not the skill folder itself." \
      "Example: ./install.sh --dir ~/.cursor/skills   (installs to ~/.cursor/skills/$SKILL_NAME)"
  fi
  if [ -e "$skills_dir" ] && [ ! -d "$skills_dir" ]; then die "$skills_dir exists and is not a folder. Nothing was changed."; fi
  skills_p="$(abs_path "$skills_dir")"
  dest="$skills_p/$SKILL_NAME"

  if [ -L "$dest" ]; then
    target_p="$(phys "$dest" || true)"
    if [ -n "$target_p" ] && [ "$target_p" = "$SRC" ]; then in_place "$(tildify "$dest") links to this folder."; return 0; fi
    die "$(tildify "$dest") is a symbolic link to $(tildify "${target_p:-a folder that no longer exists}"). Leaving it alone." \
      "To set up the skill it points to, run install.sh --here from that folder." \
      "To install a separate copy here instead, remove the link yourself and re-run."
  fi
  if [ "$dest" = "$SRC" ]; then in_place "That is the folder this script runs from."; return 0; fi
  case "$dest/" in "$SRC/"*) die "Refusing to install inside the source folder ($(tildify "$SRC")). Nothing was changed." ;; esac
  case "$SRC/" in "$dest/"*)
    if [ -n "$REPO_ROOT" ] && [ "$dest" = "$(phys "$REPO_ROOT" || true)" ]; then
      die "This clone is $(tildify "$dest"), the folder the skill would be installed to. Nothing was changed." \
        "Agents look for SKILL.md directly in that folder, and the clone keeps it in skills/$SKILL_NAME." \
        "Clone the repository somewhere else (for example ~/src/$SKILL_NAME) and run ./install.sh there."
    fi
    die "Refusing to install over a folder that contains the source ($(tildify "$dest")). Nothing was changed." ;;
  esac

  if [ -e "$dest" ] || [ -L "$dest" ]; then
    if [ ! -d "$dest" ]; then die "$(tildify "$dest") exists and is not a folder. Leaving it alone; nothing was changed."; fi
    if dir_is_empty "$dest"; then
      :
    elif is_our_skill "$dest"; then
      if [ -e "$dest/.git" ]; then
        die "$(tildify "$dest") is a git clone of Show My Code. Leaving it alone; nothing was changed." \
          "Update that clone instead: cd $(qpath "$dest") && git pull && ./install.sh --here"
      fi
      UPDATED=1
    else
      die "$(tildify "$dest") already exists and is not Show My Code. Leaving it alone; nothing was changed." \
        "Move or rename that folder yourself, or choose another skills folder with --dir."
    fi
  fi

  step "Copying the skill to $(tildify "$dest")"
  if [ ! -d "$skills_p" ]; then
    mkdir -p "$skills_p"
    info "Created $(tildify "$skills_p")"
  fi
  COPIED=1
  FINAL="$dest"
  LIVE="$dest"
  stage_install "$skills_p"
}

in_place() {
  FINAL="$SRC"
  LIVE="$SRC/node_modules"
  stage_install "$SRC"
  step "Setting up in place: $(tildify "$SRC")"
  if [ -n "${1:-}" ]; then info "$1"; fi
}

case "${MODE:-auto}" in
  global)
    install_copy "$HOME/.agents/skills"
    LINK_CLAUDE=1 ;;
  here)
    in_place ;;
  dir)
    install_copy "$SKILLS_DIR" ;;
  auto)
    agents_dest="$HOME/.agents/skills/$SKILL_NAME"
    if [ -z "$CLONE_ROOT" ] && [ -n "$REPO_ROOT" ]; then
      in_place "This is a downloaded copy of the repository, not a git clone, so the skill is set up where it is (same as --here)."
      info "Agents only load skills from their skills folders. To install it there, run: ./install.sh --dir ~/.agents/skills"
    elif [ -z "$CLONE_ROOT" ]; then
      in_place "This folder is not inside a git clone of the repository, so it is set up where it is (same as --here)."
    elif [ "$(phys "$agents_dest" || true)" = "$SRC" ]; then
      in_place "$(tildify "$agents_dest") already is this clone's skill folder."
      LINK_CLAUDE=1
    else
      if in_agent_skills_dir "$CLONE_ROOT" && [ "$CLONE_ROOT" != "$(abs_path "$agents_dest")" ]; then
        warn "This clone sits in an agent's skills folder ($(tildify "$CLONE_ROOT")). Agents won't load it from there:"
        info "the skill is in its skills/$SKILL_NAME folder. It is installed to ~/.agents/skills instead."
      fi
      install_copy "$HOME/.agents/skills"
      LINK_CLAUDE=1
    fi ;;
esac

# ── Claude Code link ───────────────────────────────────────────────────────────

CLAUDE_LINK=""
CLAUDE_IS_CLONE=""   # set when ~/.claude/skills/show-my-code is this clone itself (Claude Code can't load it)
link_claude() {
  local claude_dir link target_p repo_p=""
  claude_dir="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
  [ -d "$claude_dir" ] || return 0
  link="$claude_dir/skills/$SKILL_NAME"
  if [ -n "$REPO_ROOT" ]; then repo_p="$(phys "$REPO_ROOT" || true)"; fi
  step "Linking the skill for Claude Code"
  if [ -L "$link" ]; then
    target_p="$(phys "$link" || true)"
    if [ "$target_p" = "$TARGET" ]; then ok "$(tildify "$link") → $(tildify "$TARGET") (already linked)"; CLAUDE_LINK="$link"; return 0; fi
    if [ -n "$repo_p" ] && [ "$target_p" = "$repo_p" ]; then
      # A link to this repository's top folder (where SKILL.md used to be): only the link is replaced.
      info "$(tildify "$link") linked to this clone, whose skill is now in skills/$SKILL_NAME. Relinking it."
    elif [ -n "$target_p" ] && ! is_our_skill "$target_p"; then
      warn "$(tildify "$link") links to $(tildify "$target_p"), which is not Show My Code. Leaving it alone."
      return 0
    fi
    rm -f "$link"   # a broken link, or a link to another copy of this skill: only the link is removed
  elif [ -e "$link" ]; then
    target_p="$(phys "$link" || true)"
    if [ "$target_p" = "$TARGET" ]; then ok "$(tildify "$link") is this install"; CLAUDE_LINK="$link"; return 0; fi
    if [ "$target_p" = "$SRC" ]; then
      warn "$(tildify "$link") is the folder this script runs from. Leaving it alone."
      return 0
    fi
    if [ -d "$link" ] && dir_is_empty "$link"; then
      rmdir "$link"
    elif [ -d "$link" ] && is_our_skill "$link" && [ ! -e "$link/.git" ]; then
      rm -rf "${link:?}"
      info "Replaced an older copy of Show My Code at $(tildify "$link") with a link."
    elif [ -d "$link" ] && is_our_skill "$link"; then
      warn "$(tildify "$link") is a git clone of Show My Code. Leaving it alone; Claude Code keeps using it."
      return 0
    elif [ -n "$repo_p" ] && [ "$target_p" = "$repo_p" ]; then
      warn "$(tildify "$link") is this clone of the repository. Its skill is in skills/$SKILL_NAME, so Claude Code can't load it from there."
      info "Move the clone elsewhere (for example ~/src/$SKILL_NAME), then run ./install.sh from it to link Claude Code to $(tildify "$TARGET")."
      CLAUDE_IS_CLONE="$link"
      return 0
    else
      warn "$(tildify "$link") already exists and isn't Show My Code. Leaving it alone."
      info "Claude Code won't see this install until you move that folder away and re-run ./install.sh"
      return 0
    fi
  fi
  mkdir -p "$claude_dir/skills"
  ln -s "$TARGET" "$link"
  ok "$(tildify "$link") → $(tildify "$TARGET")"
  CLAUDE_LINK="$link"
}


# ── setup ──────────────────────────────────────────────────────────────────────

step "Preparing npm packages for $(tildify "$FINAL")"
info "npm ci --ignore-scripts: the exact versions pinned in package-lock.json (playwright, gsap, playwright-core)."
info "Install scripts are disabled, so no package code runs during install."
if ! (cd "$TARGET" && NPM_CONFIG_UPDATE_NOTIFIER=false npm ci --ignore-scripts --no-audit --no-fund --loglevel=error); then
  die "npm ci failed (see the npm output above)." \
    "Check your internet connection and npm registry settings, then re-run this script."
fi
ok "npm packages installed"

step "Installing headless Chromium (Playwright's chromium-headless-shell)"
info "Downloaded once (about 200 MB on disk, with Playwright's small ffmpeg helper) into Playwright's shared cache: $(tildify "$(playwright_cache)")"
info "If it's already there, nothing is downloaded."
if ! (cd "$TARGET" && node node_modules/playwright/cli.js install chromium-headless-shell); then
  die "The Chromium download failed (see the output above)." \
    "Check your internet connection, then re-run this script."
fi
ok "headless Chromium installed"

# ── checks ─────────────────────────────────────────────────────────────────────

step "Checking that headless Chromium starts"
# Uses the skill's own launcher when present (sandbox ON unless SMC_NO_SANDBOX=1, explained errors).
PROBE_JS='
import path from "node:path";
import { pathToFileURL } from "node:url";
const dir = process.argv[1];
let launch = null;
try { ({ launchChromium: launch } = await import(pathToFileURL(path.join(dir, "scripts/lib/chromium.mjs")).href)); } catch {}
try {
  let browser;
  if (typeof launch === "function") browser = await launch();
  else {
    const { chromium } = await import(pathToFileURL(path.join(dir, "node_modules/playwright/index.mjs")).href);
    browser = await chromium.launch({ headless: true, chromiumSandbox: String(process.env.SMC_NO_SANDBOX ?? "").trim() !== "1", timeout: 60000 });
  }
  await browser.close();
} catch (e) {
  console.log("KIND=" + ((e && e.kind) || "unknown"));
  console.log(String((e && e.message) || e).split("\n").slice(0, 14).join("\n"));
  process.exit(1);
}'
SANDBOX_NOTE="sandbox on"
if [ "$(printf '%s' "${SMC_NO_SANDBOX:-}" | tr -d '[:space:]')" = "1" ]; then SANDBOX_NOTE="sandbox OFF: SMC_NO_SANDBOX=1"; fi
if PROBE_OUT="$(cd "$TARGET" && node --input-type=module -e "$PROBE_JS" "$TARGET" 2>&1)"; then
  ok "headless Chromium starts ($SANDBOX_NOTE)"
else
  printf '  ✗ headless Chromium did not start\n'
  printf '%s\n' "$PROBE_OUT" | grep -v '^KIND=' | sed 's/^/      /'
  rerun="bash $(qpath "$SRC/install.sh") --here"
  if [ "$COPIED" = 1 ]; then rerun="bash $(qpath "$SRC/install.sh") --dir $(qpath "$(dirname "$FINAL")")"; fi
  case "$PROBE_OUT" in
    *KIND=sandbox*)
      # The skill's launcher already explained the trade-off above; add the install-specific command.
      die "Chromium's sandbox can't start on this machine, and Show My Code never turns it off silently." \
        "To opt out on purpose: SMC_NO_SANDBOX=1 $rerun" \
        "and keep SMC_NO_SANDBOX=1 set when you use the skill." ;;
    *"No usable sandbox"* | *"Running as root without --no-sandbox"*)
      die "Chromium's sandbox can't start on this machine, and Show My Code never turns it off silently." \
        "Best fix: run as a normal (non-root) user, or allow the sandbox (Ubuntu 23.10+ restricts user namespaces:" \
        "https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md)." \
        "Or opt out on purpose: SMC_NO_SANDBOX=1 $rerun" \
        "and keep SMC_NO_SANDBOX=1 set when you use the skill. Rendering stays offline with every network request" \
        "blocked, but without the sandbox as a second wall. Only do this for code you trust." ;;
    *KIND=missing-libs* | *"missing dependencies"* | *"shared libraries"*)
      die "Chromium needs system libraries that aren't installed." \
        "Install them yourself (this script never uses sudo):" \
        "  cd $(qpath "$SRC") && npm ci --ignore-scripts && npx --no-install playwright install-deps chromium" \
        "Then re-run: $rerun" ;;
    *KIND=missing-browser* | *"Executable doesn't exist"*)
      die "Playwright's Chromium is missing although the download step finished." \
        "Re-run: $rerun   (if PLAYWRIGHT_BROWSERS_PATH is set, keep it the same when you use the skill)" ;;
    *)
      die "Headless Chromium could not start (details above)." \
        "Re-run: $rerun" \
        "If it keeps failing, open an issue with this output: $REPO_URL/issues" ;;
  esac
fi

step "Running the skill's preflight (node scripts/build.mjs --check)"
if CHECK_OUT="$(cd "$TARGET" && node scripts/build.mjs --check 2>&1)"; then CHECK_RC=0; else CHECK_RC=$?; fi
printf '%s\n' "$CHECK_OUT" | sed 's/^/  /'
if [ "$CHECK_RC" -ne 0 ] && [ "$FFMPEG_OK" = 1 ]; then
  die "The preflight check failed (see above)." \
    "Fix what it lists, then re-run: bash $(qpath "$SRC/install.sh") --here"
fi

activate_install
if [ "$LINK_CLAUDE" = 1 ]; then link_claude; fi

# ── summary ────────────────────────────────────────────────────────────────────

printf '\n'
if [ "$FFMPEG_OK" = 1 ]; then
  say "✓ Show My Code is ready: $(tildify "$TARGET")"
else
  say "✓ Show My Code is installed: $(tildify "$TARGET")"
  say "  The map, images and PDF work now. The video also needs ffmpeg with libx264 (see the hint"
  say "  above). Once it's installed, check with: node $(qpath "$TARGET/scripts/build.mjs") --check"
fi
if [ -n "$CLAUDE_LINK" ]; then
  say "  Claude Code reads it through the link $(tildify "$CLAUDE_LINK")."
elif [ -n "$CLAUDE_IS_CLONE" ]; then
  say "  Claude Code can't load it yet: $(tildify "$CLAUDE_IS_CLONE") is this clone, and its skill is in skills/$SKILL_NAME."
  say "  Move the clone elsewhere (for example ~/src/$SKILL_NAME), then run ./install.sh from it."
fi
case "$TARGET" in
  "$HOME_P/.agents/skills/"* | "$HOME/.agents/skills/"*)
    say "  Codex, Cursor, GitHub Copilot, Gemini CLI, Goose, Amp, Roo, OpenCode and others read ~/.agents/skills." ;;
esac
say ""
say "Use it: open your AI agent in any project and say \"show my code\"."
say "  No skill support in your agent? Ask it to read $(tildify "$TARGET/SKILL.md") and follow it."
say ""
if [ "$COPIED" = 1 ]; then
  again="./install.sh"
  if [ "$MODE" = dir ]; then again="./install.sh --dir $(qpath "$(dirname "$TARGET")")"; fi
  if [ "$MODE" = global ]; then
    say "Update:    npx show-my-code@latest"
  elif [ "${SMC_NPX_INSTALL:-}" = 1 ]; then
    say "Update:    npx show-my-code@latest --dir $(qpath "$(dirname "$TARGET")")"
  elif [ -n "$CLONE_ROOT" ]; then
    say "Update:    cd $(qpath "$CLONE_ROOT") && git pull && $again"
  else
    from="${REPO_ROOT:-$SRC}"
    say "Update:    get the new version into $(tildify "$from"), then run: cd $(qpath "$from") && $again"
  fi
elif [ -n "$CLONE_ROOT" ]; then
  say "Update:    cd $(qpath "$CLONE_ROOT") && git pull && ./install.sh --here"
elif [ -n "$REPO_ROOT" ]; then
  say "Update:    download the new version of the repository, then run its ./install.sh"
else
  say "Update:    update it the way you installed it (for example: npx skills update), then run"
  say "           bash $(qpath "$SRC/install.sh") --here   (updates replace the folder and its packages)"
fi
say "Uninstall: delete $(tildify "$TARGET")${CLAUDE_LINK:+ and the link $(tildify "$CLAUDE_LINK")}."
say "           Playwright's browser cache ($(tildify "$(playwright_cache)")) can go too if nothing else uses it."
