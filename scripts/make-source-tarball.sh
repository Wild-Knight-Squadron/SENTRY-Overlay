#!/usr/bin/env bash

# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
# This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
# No warranty is provided.
# See the LICENSE file for the full license text.
# make-source-tarball.sh — create a source tarball from a git tag
# Usage: make-source-tarball.sh <tag>
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 <tag>" >&2
  exit 1
fi

TAG="$1"

# Refuse if the tree is dirty
if [ -n "$(git status --porcelain 2>/dev/null)" ]; then
  echo "ERROR: working tree is dirty. Commit or stash changes first." >&2
  exit 1
fi

# Verify HEAD is at the requested tag
HEAD_REF=$(git rev-parse HEAD)
TAG_REF=$(git rev-parse "$TAG^{commit}" 2>/dev/null)
if [ "$HEAD_REF" != "$TAG_REF" ]; then
  echo "ERROR: HEAD ($HEAD_REF) is not tag $TAG ($TAG_REF)." >&2
  exit 1
fi

# Derive version from tag (strip leading 'v' if present)
VERSION="${TAG#v}"
PREFIX="sentry-overlay-${VERSION}-source/"
OUTPUT="sentry-overlay-${VERSION}-source.tar.gz"

git archive --prefix="$PREFIX" "$TAG" | gzip -9 > "$OUTPUT"

sha256sum "$OUTPUT" > "${OUTPUT}.sha256"
echo "Source tarball created: $OUTPUT ($(wc -c < "$OUTPUT") bytes)"
