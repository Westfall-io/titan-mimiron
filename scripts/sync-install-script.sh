#!/usr/bin/env bash
# Refresh ./install.sh from titan-tyr@main.
#
# Documented manual sync per mimiron#81. Run after titan-tyr ships
# changes to scripts/install.sh; review the diff, commit + push, then
# the next image build serves the updated script at
# https://watchervault.digitalforge.app/install.sh.
#
# Why manual and not CI: build-time fetch would couple every mimiron
# image build to titan-tyr's GitHub availability; a scheduled GHA
# sync would PR-spam this repo. Manual sync keeps drift visible in
# git history and bounds the surface where things can go wrong.

set -euo pipefail

SRC="https://raw.githubusercontent.com/Westfall-io/titan-tyr/main/scripts/install.sh"
DST="$(git rev-parse --show-toplevel)/install.sh"

echo "Fetching ${SRC}"
TMP="$(mktemp)"
trap 'rm -f "${TMP}"' EXIT
curl -fsSL "${SRC}" -o "${TMP}"

if cmp -s "${TMP}" "${DST}"; then
  echo "no changes — ${DST} already matches upstream"
  exit 0
fi

mv "${TMP}" "${DST}"
chmod +x "${DST}"
echo
echo "updated ${DST}; review:"
echo
git --no-pager diff -- "${DST}" | head -60
echo
echo "if good: git add install.sh && git commit -m '🔧 sync install.sh from titan-tyr@main'"
