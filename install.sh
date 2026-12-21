#!/usr/bin/env bash
# show-my-code: repository installer (forwards to skills/show-my-code/install.sh)
#
# The skill lives in skills/show-my-code/, and its installer is skills/show-my-code/install.sh. This
# file only forwards every argument to it, so installing from a clone stays one command:
#
#   git clone --depth 1 https://github.com/felipesalinasr/show-my-code
#   ./show-my-code/install.sh            # or: --here, --dir <skills-folder>, --help
#
# From a git clone, ./install.sh copies skills/show-my-code (and nothing else from this repository) to
# ~/.agents/skills/show-my-code and links ~/.claude/skills/show-my-code to it when ~/.claude exists.
# ./install.sh --here sets up skills/show-my-code in place, for development. Run ./install.sh --help
# for the details. Keep the second line of this file as it is: the skill's installer looks for it to
# recognize a clone of this repository.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
skill_installer="$here/skills/show-my-code/install.sh"
if [ ! -f "$skill_installer" ]; then
  printf '✗ %s is missing. Get a complete copy: git clone --depth 1 https://github.com/felipesalinasr/show-my-code\n' \
    "skills/show-my-code/install.sh" >&2
  exit 1
fi
exec bash "$skill_installer" "$@"
