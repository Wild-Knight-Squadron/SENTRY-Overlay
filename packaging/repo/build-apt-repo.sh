#!/usr/bin/env bash

# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
# This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
# No warranty is provided.
# See the LICENSE file for the full license text.
# Build a static apt repo tree for SENTRY Overlay.
#
# Env:
# GPG_KEY_ID signing key id / fingerprint (required)
# GPG_BIN gpg binary (default: gpg)
# REPO_OUT output directory (default: dist/repo/apt)
# DEB_DIR directory of .deb files (default: dist)
# SOURCE_TARBALL source tarball (.tar.gz) to publish next to the packages;
# also accepted as the first argument. Required when
# PUBLISH=1: it is copied beside the pool and checksummed.
#
# With PUBLISH=1 a SHA256SUMS file is also written beside the packages, so the
# source tarball and every .deb carry a verifiable checksum ( / GPL-47).
# Set DRY_RUN=1 to skip gpg signing and apt-ftparchive (dry-run tree only).
#
# Output is meant to be served at:
# https://sentry.wildknightsquadron.com/repo/apt/
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GPG_BIN="${GPG_BIN:-gpg}"
GPG_KEY_ID="${GPG_KEY_ID:-${GPG_KEY:-}}"
REPO_OUT="${REPO_OUT:-$ROOT/dist/repo/apt}"
DEB_DIR="${DEB_DIR:-$ROOT/dist}"
SOURCE_TARBALL="${1:-${SOURCE_TARBALL:-}}"
PUBLISH="${PUBLISH:-0}"
DRY_RUN="${DRY_RUN:-0}"
SUITE="${SUITE:-stable}"
COMPONENT="${COMPONENT:-main}"
ARCH="${ARCH:-amd64}"
ORIGIN="${ORIGIN:-SENTRY Overlay}"
LABEL="${LABEL:-SENTRY Overlay}"
CODENAME="$SUITE"

if [[ -z "$GPG_KEY_ID" ]]; then
  echo "GPG_KEY_ID is required (signing key id or fingerprint)." >&2
  exit 1
fi

if ! command -v "$GPG_BIN" >/dev/null 2>&1; then
  echo "gpg is required to sign Release/InRelease." >&2
  exit 1
fi

mapfile -t DEBS < <(find "$DEB_DIR" -maxdepth 1 -type f -name 'sentry-overlay*.deb' | sort)
if [[ ${#DEBS[@]} -eq 0 ]]; then
  echo "No sentry-overlay*.deb files in $DEB_DIR" >&2
  exit 1
fi

if [[ "$PUBLISH" == "1" && -z "$SOURCE_TARBALL" ]]; then
  echo "PUBLISH=1 requires SOURCE_TARBALL (or the tarball path as the first argument)." >&2
  echo "Build it with scripts/make-source-tarball.sh <tag> first." >&2
  exit 1
fi
if [[ -n "$SOURCE_TARBALL" && ! -f "$SOURCE_TARBALL" ]]; then
  echo "SOURCE_TARBALL not found: $SOURCE_TARBALL" >&2
  exit 1
fi

rm -rf "$REPO_OUT"
mkdir -p "$REPO_OUT"

if ! command -v apt-ftparchive >/dev/null 2>&1; then
  if ! command -v reprepro >/dev/null 2>&1; then
    echo "Need apt-ftparchive (apt-utils) or reprepro to build the apt repo." >&2
    exit 1
  fi
  # reprepro fallback: keep conf/ and db/ out of the published tree.
  STATE="$(mktemp -d)"
  trap 'rm -rf "$STATE"' EXIT
  mkdir -p "$STATE/conf"
  cat > "$STATE/conf/distributions" <<EOF
Origin: $ORIGIN
Label: $LABEL
Codename: $CODENAME
Suite: $SUITE
Architectures: $ARCH
Components: $COMPONENT
SignWith: $GPG_KEY_ID
Description: SENTRY Overlay apt repository
EOF
  for deb in "${DEBS[@]}"; do
    reprepro --confdir "$STATE/conf" --dbdir "$STATE/db" --outdir "$REPO_OUT" includedeb "$CODENAME" "$deb"
  done
  echo "Wrote reprepro apt repo to $REPO_OUT"
  exit 0
fi

POOL="$REPO_OUT/pool/$COMPONENT/s/sentry-overlay"
DISTS="$REPO_OUT/dists/$SUITE/$COMPONENT/binary-$ARCH"
mkdir -p "$POOL" "$DISTS"
for deb in "${DEBS[@]}"; do
  cp -a "$deb" "$POOL/"
done

# The source tarball sits next to the packages users install ().
if [[ -n "$SOURCE_TARBALL" ]]; then
  cp -a "$SOURCE_TARBALL" "$REPO_OUT/"
fi

pushd "$REPO_OUT" >/dev/null
apt-ftparchive packages "pool/$COMPONENT" > "dists/$SUITE/$COMPONENT/binary-$ARCH/Packages"
gzip -9c "dists/$SUITE/$COMPONENT/binary-$ARCH/Packages" > "dists/$SUITE/$COMPONENT/binary-$ARCH/Packages.gz"
popd >/dev/null

RELEASE="$REPO_OUT/dists/$SUITE/Release"
# Acquire-By-Hash: index files are also fetched by content hash, so a CDN that
# caches Packages.gz cannot serve a stale index against a fresh InRelease.
apt-ftparchive -o "APT::FTPArchive::DoByHash=true" \
  -o "APT::FTPArchive::Release::Origin=$ORIGIN" \
  -o "APT::FTPArchive::Release::Label=$LABEL" \
  -o "APT::FTPArchive::Release::Suite=$SUITE" \
  -o "APT::FTPArchive::Release::Codename=$CODENAME" \
  -o "APT::FTPArchive::Release::Architectures=$ARCH" \
  -o "APT::FTPArchive::Release::Components=$COMPONENT" \
  -o "APT::FTPArchive::Release::Description=SENTRY Overlay apt repository" \
  release "$REPO_OUT/dists/$SUITE" > "$RELEASE.tmp"
# Write via a temp file so Release never lists itself.
mv "$RELEASE.tmp" "$RELEASE"

if [[ "$DRY_RUN" != "1" ]]; then
  rm -f "$RELEASE.gpg" "$REPO_OUT/dists/$SUITE/InRelease"
  "$GPG_BIN" --batch --yes --digest-algo SHA512 --local-user "$GPG_KEY_ID" --armor --detach-sign -o "$RELEASE.gpg" "$RELEASE"
  "$GPG_BIN" --batch --yes --digest-algo SHA512 --local-user "$GPG_KEY_ID" --clearsign -o "$REPO_OUT/dists/$SUITE/InRelease" "$RELEASE"
fi

if [[ "$PUBLISH" == "1" ]]; then
  pushd "$REPO_OUT" >/dev/null
  find . -type f ! -name SHA256SUMS ! -path './dists/*' -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
  popd >/dev/null
  echo "Wrote SHA256SUMS (packages + source tarball)"
fi

echo "Wrote apt-ftparchive apt repo to $REPO_OUT"
