#!/usr/bin/env bash

# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
# This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
# No warranty is provided.
# See the LICENSE file for the full license text.
# Build a static rpm repo tree for SENTRY Overlay.
#
# Env:
# GPG_KEY_ID signing key id / fingerprint (required)
# GPG_BIN gpg binary (default: gpg)
# REPO_OUT output directory (default: dist/repo/rpm)
# RPM_DIR directory of .rpm files (default: dist)
# SOURCE_TARBALL source tarball (.tar.gz) to publish next to the packages;
# also accepted as the first argument. Required when
# PUBLISH=1: it is copied beside the rpms and checksummed.
#
# With PUBLISH=1 a SHA256SUMS file is also written beside the packages, so the
# source tarball and every .rpm carry a verifiable checksum ( / GPL-47).
# Set DRY_RUN=1 to skip gpg signing and rpm --addsign (dry-run tree only).
#
# Signs packages with `rpm --addsign` when available, then
# `createrepo_c` (or `createrepo`) and `gpg --detach-sign` on repomd.xml.
#
# Output is meant to be served at:
# https://sentry.wildknightsquadron.com/repo/rpm/
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GPG_BIN="${GPG_BIN:-gpg}"
GPG_KEY_ID="${GPG_KEY_ID:-${GPG_KEY:-}}"
REPO_OUT="${REPO_OUT:-$ROOT/dist/repo/rpm}"
RPM_DIR="${RPM_DIR:-$ROOT/dist}"
SOURCE_TARBALL="${1:-${SOURCE_TARBALL:-}}"
PUBLISH="${PUBLISH:-0}"
DRY_RUN="${DRY_RUN:-0}"

if [[ -z "$GPG_KEY_ID" ]]; then
  echo "GPG_KEY_ID is required (signing key id or fingerprint)." >&2
  exit 1
fi

if ! command -v "$GPG_BIN" >/dev/null 2>&1; then
  echo "gpg is required to sign repomd.xml." >&2
  exit 1
fi

CREATEREPO=""
if command -v createrepo_c >/dev/null 2>&1; then
  CREATEREPO="createrepo_c"
elif command -v createrepo >/dev/null 2>&1; then
  CREATEREPO="createrepo"
else
  echo "createrepo_c (or createrepo) is required to build the rpm repo." >&2
  exit 1
fi

mapfile -t RPMS < <(find "$RPM_DIR" -maxdepth 1 -type f -name 'sentry-overlay*.rpm' | sort)
if [[ ${#RPMS[@]} -eq 0 ]]; then
  echo "No sentry-overlay*.rpm files in $RPM_DIR" >&2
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
mkdir -p "$REPO_OUT/x86_64"
for rpm in "${RPMS[@]}"; do
  cp -a "$rpm" "$REPO_OUT/x86_64/"
done

# The source tarball sits next to the packages users install ().
if [[ -n "$SOURCE_TARBALL" ]]; then
  cp -a "$SOURCE_TARBALL" "$REPO_OUT/"
fi

SIGN_ARGS=(--define "_gpg_name $GPG_KEY_ID" --define "__gpg $(command -v "$GPG_BIN")")
if [[ -n "${GNUPGHOME:-}" ]]; then
  SIGN_ARGS+=(--define "_gpg_path $GNUPGHOME")
fi
if [[ "$DRY_RUN" == "1" ]]; then
  echo "DRY_RUN=1: skipping rpm --addsign"
elif command -v rpm >/dev/null 2>&1 && rpm "${SIGN_ARGS[@]}" --addsign "$REPO_OUT"/x86_64/*.rpm; then
  echo "Signed rpms with rpm --addsign"
elif [[ "${ALLOW_UNSIGNED_RPM:-0}" == "1" ]]; then
  echo "warning: rpm --addsign unavailable/failed; continuing with unsigned packages (ALLOW_UNSIGNED_RPM=1)" >&2
else
  echo "rpm --addsign failed (gpgcheck=1 clients would reject the packages). Set ALLOW_UNSIGNED_RPM=1 to override." >&2
  exit 1
fi

"$CREATEREPO" "$REPO_OUT"
REPOMD="$REPO_OUT/repodata/repomd.xml"
if [[ ! -f "$REPOMD" ]]; then
  echo "createrepo did not produce $REPOMD" >&2
  exit 1
fi

if [[ "$DRY_RUN" != "1" ]]; then
  rm -f "$REPOMD.asc" "$REPOMD.gpg"
  "$GPG_BIN" --batch --yes --digest-algo SHA512 --local-user "$GPG_KEY_ID" --armor --detach-sign -o "$REPOMD.asc" "$REPOMD"
  # zypper looks for repomd.xml.key next to repomd.xml.
  "$GPG_BIN" --batch --yes --armor --export "$GPG_KEY_ID" > "$REPOMD.key"
fi

if [[ "$PUBLISH" == "1" ]]; then
  pushd "$REPO_OUT" >/dev/null
  find . -type f ! -name SHA256SUMS ! -path './repodata/*' -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
  popd >/dev/null
  echo "Wrote SHA256SUMS (packages + source tarball)"
fi

cp "$ROOT/packaging/repo/sentry-overlay.repo" "$REPO_OUT/sentry-overlay.repo" 2>/dev/null || true
echo "Wrote rpm repo to $REPO_OUT"
