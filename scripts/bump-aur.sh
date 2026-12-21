#!/usr/bin/env bash

# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
# This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
# No warranty is provided.
# See the LICENSE file for the full license text.
# Regenerate packaging/aur/PKGBUILD and .SRCINFO for a version plus both
# tarball sha256 hashes (binary linux-x64 tarball and the source tarball).
#
# Usage:
# scripts/bump-aur.sh <version> <binary-tarball-sha256> <source-tarball-sha256>
#
# Copies icons/linux/256x256.png into packaging/aur/sentry-overlay.png when present
# and refreshes local-file hashes. Uses `makepkg --printsrcinfo` when available;
# otherwise writes .SRCINFO by hand (and says so).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AUR="$ROOT/packaging/aur"
VERSION="${1:-}"
TARBALL_SHA="${2:-}"
SOURCE_SHA="${3:-}"

if [[ -z "$VERSION" || -z "$TARBALL_SHA" || -z "$SOURCE_SHA" ]]; then
  echo "Usage: $0 <version> <binary-tarball-sha256> <source-tarball-sha256>" >&2
  exit 1
fi
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([a-zA-Z0-9._-]+)?$ ]]; then
  echo "Invalid version: $VERSION" >&2
  exit 1
fi
if [[ ! "$TARBALL_SHA" =~ ^[a-fA-F0-9]{64}$ ]]; then
  echo "binary tarball sha256 must be 64 hex characters" >&2
  exit 1
fi
if [[ ! "$SOURCE_SHA" =~ ^[a-fA-F0-9]{64}$ ]]; then
  echo "source tarball sha256 must be 64 hex characters" >&2
  exit 1
fi

mkdir -p "$AUR"
if [[ -f "$ROOT/icons/linux/256x256.png" ]]; then
  cp "$ROOT/icons/linux/256x256.png" "$AUR/sentry-overlay.png"
elif [[ -f "$ROOT/icons/icon.png" ]]; then
  cp "$ROOT/icons/icon.png" "$AUR/sentry-overlay.png"
fi

if [[ ! -f "$AUR/sentry-overlay.desktop" ]]; then
  echo "missing $AUR/sentry-overlay.desktop" >&2
  exit 1
fi
if [[ ! -f "$AUR/sentry-overlay.png" ]]; then
  echo "missing $AUR/sentry-overlay.png" >&2
  exit 1
fi

DESKTOP_SHA="$(sha256sum "$AUR/sentry-overlay.desktop" | awk '{print $1}')"
PNG_SHA="$(sha256sum "$AUR/sentry-overlay.png" | awk '{print $1}')"
TARBALL_SHA="$(echo "$TARBALL_SHA" | tr 'A-F' 'a-f')"
SOURCE_SHA="$(echo "$SOURCE_SHA" | tr 'A-F' 'a-f')"

if [[ ! -f "$AUR/PKGBUILD" ]]; then
  echo "missing $AUR/PKGBUILD" >&2
  exit 1
fi

sed -i -e "s/^pkgver=.*/pkgver=${VERSION}/" -e "s/^pkgrel=.*/pkgrel=1/" "$AUR/PKGBUILD"

python3 - "$AUR/PKGBUILD" "$TARBALL_SHA" "$SOURCE_SHA" "$DESKTOP_SHA" "$PNG_SHA" <<'PY'
import pathlib, re, sys
path = pathlib.Path(sys.argv[1])
text = path.read_text()
block = (
    "sha256sums=(\n"
    f"  '{sys.argv[2]}'\n"
    f"  '{sys.argv[3]}'\n"
    f"  '{sys.argv[4]}'\n"
    f"  '{sys.argv[5]}'\n"
    ")"
)
new, n = re.subn(r"sha256sums=\([\s\S]*?\)", block, text, count=1)
if n != 1:
    raise SystemExit("could not replace sha256sums in PKGBUILD")
path.write_text(new)
PY

generate_srcinfo() {
  cat <<EOF
pkgbase = sentry-overlay-bin
	pkgdesc = Always-on-top SENTRY overlay for Star Citizen
	pkgver = ${VERSION}
	pkgrel = 1
	url = https://sentry.wildknightsquadron.com/overlay.html
	arch = x86_64
	license = GPL-3.0-only
	depends = gtk3
	depends = nss
	depends = alsa-lib
	depends = libxss
	depends = libnotify
	depends = xdg-utils
	depends = libsecret
	provides = sentry-overlay
	conflicts = sentry-overlay
	options = !strip
	options = !debug
	source = sentry-overlay-${VERSION}-linux-x64.tar.gz::https://sentry.wildknightsquadron.com/downloads/sentry-overlay-${VERSION}-linux-x64.tar.gz
	source = sentry-overlay-${VERSION}-source.tar.gz::https://sentry.wildknightsquadron.com/downloads/sentry-overlay-${VERSION}-source.tar.gz
	source = sentry-overlay.desktop
	source = sentry-overlay.png
	noextract = sentry-overlay-${VERSION}-linux-x64.tar.gz
	noextract = sentry-overlay-${VERSION}-source.tar.gz
	sha256sums = ${TARBALL_SHA}
	sha256sums = ${SOURCE_SHA}
	sha256sums = ${DESKTOP_SHA}
	sha256sums = ${PNG_SHA}

pkgname = sentry-overlay-bin
EOF
}

if command -v makepkg >/dev/null 2>&1; then
  (cd "$AUR" && makepkg --printsrcinfo) > "$AUR/.SRCINFO"
else
  echo "makepkg not available; writing .SRCINFO by hand" >&2
  generate_srcinfo > "$AUR/.SRCINFO"
fi

echo "Updated $AUR/PKGBUILD and $AUR/.SRCINFO for $VERSION"
