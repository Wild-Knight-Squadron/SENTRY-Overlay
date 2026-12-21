#!/usr/bin/env python3

# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2025-2026 Wild Knight Squadron and contributors. Portions Copyright (C) Niteb1rd (IRIS), GPL-3.0.
# This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License.
# No warranty is provided.
# See the LICENSE file for the full license text.
"""Browser-check the public overlay page and in-browser search UI."""
from __future__ import annotations

import os

BASE = "https://sentry.wildknightsquadron.com"
HANDLE = (os.environ.get("SENTRY_SMOKE_HANDLE") or "").strip()
EXPECT_ORG = (os.environ.get("SENTRY_SMOKE_ORG") or "").strip()


def main() -> None:
    if not HANDLE:
        print("skip: set SENTRY_SMOKE_HANDLE to run live smoke")
        return
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 800})

        page.goto(f"{BASE}/overlay.html", wait_until="domcontentloaded")
        assert "SENTRY Overlay" in page.title()
        assert page.locator('a[href="/downloads/sentry-overlay-0.1.75-win-x64.zip"]').count() == 1
        assert "0.1.75" in page.content()
        assert "borderless" in page.content().lower()
        print("overlay.html ok")

        page.goto(f"{BASE}/index.html", wait_until="domcontentloaded")
        assert page.locator('a[href="/overlay.html"]').count() >= 1
        print("home nav ok")

        page.goto(f"{BASE}/overlay-app/", wait_until="domcontentloaded")
        assert page.locator("#update-banner").is_hidden()
        assert page.locator("#scope-citizens").get_attribute("class")
        assert page.locator("#settings").count() == 0
        page.fill("#search-input", HANDLE)
        page.click('#search-form button[type="submit"]')
        page.wait_for_selector("#brief h1", timeout=20000)
        brief = page.locator("#brief").inner_text()
        assert HANDLE.lower() in brief.lower()
        if EXPECT_ORG:
            assert EXPECT_ORG in brief
        kinds = page.locator("#results .kind")
        assert kinds.count() > 0, "expected search rows"
        assert all(k.get_attribute("data-kind") == "citizen" for k in kinds.all()), [
            k.get_attribute("data-kind") for k in kinds.all()
        ]
        assert kinds.first.locator("svg.kind-icon").count() == 1
        assert page.locator("#brief [data-org-sid]").count() >= 1
        print("overlay-app citizen-only brief ok:", brief.splitlines()[0])

        with page.expect_popup() as popup_info:
            page.click("#btn-settings")
        settings = popup_info.value
        settings.wait_for_selector("#tab-brief")
        assert settings.locator("#tab-display").get_attribute("aria-selected") == "true"
        assert "Show pending fetches in search results" in settings.content()
        assert "Show pending scrapes in search results" not in settings.content()
        settings.click("#tab-brief")
        settings.wait_for_selector("#citizen-fields .field-row")
        assert settings.locator("#citizen-fields .field-row").count() >= 8
        settings.locator('#citizen-fields [data-toggle="location"]').check()
        settings.wait_for_timeout(400)
        print("settings popup tabs + citizen fields ok")

        page.wait_for_timeout(400)
        brief2 = page.locator("#brief").inner_text()
        assert "Location" in brief2, brief2
        print("brief field toggle applied:", "Location" in brief2)

        settings.click("#tab-contacts")
        settings.wait_for_selector("#contacts-falloff")
        assert "Open Contacts when the name reader starts" in settings.content()
        assert settings.locator("#contact-columns .field-row").count() >= 8
        assert settings.locator("#contacts-scale").count() == 1
        settings.close()

        with page.expect_popup() as contacts_info:
            page.click("#btn-contacts")
        contacts = contacts_info.value
        contacts.wait_for_selector("#players-table thead th")
        assert contacts.locator("#players-table").count() == 1
        assert "Turn on the name reader" not in contacts.content()
        assert contacts.locator("#falloff").count() == 0
        assert contacts.locator("#btn-add-filter").count() == 0
        assert contacts.locator("#btn-search").count() == 1
        assert contacts.locator("#btn-streams").count() == 1
        assert contacts.locator("#btn-feed").count() == 1
        assert contacts.locator("#btn-settings").count() == 1
        assert contacts.locator("#btn-menu").count() == 0
        assert contacts.locator("#ui-drawer").count() == 0
        print("contacts popup compact ok")
        contacts.close()

        page.click("#scope-all")
        page.click('#search-form button[type="submit"]')
        page.wait_for_timeout(1500)
        kinds = [k.get_attribute("data-kind") for k in page.locator("#results .kind").all()]
        print("overlay-app all-scope kinds:", kinds[:8])

        page.set_viewport_size({"width": 900, "height": 420})
        page.wait_for_selector("#brief:not([hidden])")
        orient = page.locator("body").get_attribute("data-orient")
        print("landscape orient:", orient)

        page.set_viewport_size({"width": 390, "height": 844})
        page.goto(f"{BASE}/overlay.html", wait_until="domcontentloaded")
        assert page.locator('a[href="/downloads/sentry-overlay-0.1.75-win-x64.zip"]').is_visible()
        print("overlay.html mobile ok")

        browser.close()
    print("all web checks passed")


if __name__ == "__main__":
    main()
