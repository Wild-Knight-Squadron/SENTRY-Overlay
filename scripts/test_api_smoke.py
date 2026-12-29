#!/usr/bin/env python3

# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
# This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
# No warranty is provided.
# See the LICENSE file for the full license text.
"""Smoke-check the public SENTRY endpoints the overlay uses."""
from __future__ import annotations

import json
import os
import sys
import urllib.parse
import urllib.request

BASE = "https://sentry.wildknightsquadron.com"
HANDLE = (os.environ.get("SENTRY_SMOKE_HANDLE") or "").strip()


def get(path: str) -> dict:
    req = urllib.request.Request(BASE + path, headers={"User-Agent": "sentry-overlay-smoke/0.1"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        if resp.status != 200:
            raise SystemExit(f"{path} -> {resp.status}")
        return json.load(resp)


def main() -> None:
    if not HANDLE:
        print("skip: set SENTRY_SMOKE_HANDLE to run live smoke")
        return
    q = urllib.parse.quote(HANDLE)
    search = get(f"/api/v1/search?query={q}")
    assert search.get("results"), "search returned no results"
    types = {item.get("type") for item in search["results"]}
    assert "citizen" in types and "organization" in types, "legacy search must still return both types"
    citizens = get(f"/api/v1/search?query={q}&type=citizen")
    assert citizens.get("results"), "citizen-only search returned no results"
    assert all(item.get("type") == "citizen" for item in citizens["results"]), "type=citizen leaked orgs"
    citizen = get(f"/api/v1/citizens/{q}")
    assert citizen.get("profile", {}).get("handle", "").lower() == HANDLE.lower()
    memberships = citizen.get("memberships") or []
    main = next((m for m in memberships if m.get("is_main")), memberships[0] if memberships else None)
    assert main and main.get("organization_sid"), "citizen has no usable main org"
    org = get(f"/api/v1/orgs/{main['organization_sid']}")
    assert org.get("profile", {}).get("sid")
    print("ok search", len(search["results"]), "citizen", "main", main["organization_sid"], "org", org["profile"]["sid"])


if __name__ == "__main__":
    main()
