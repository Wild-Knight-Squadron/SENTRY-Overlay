#!/bin/bash
# Post-uninstall for the rpm package (GPL-3.0-only).
# License text stays in the package record at /usr/share/licenses/ after erase.

# $1 is the number of package instances left: 0 = erase, >=1 = upgrade.
# Only drop the /usr/bin link on real removal (rpm runs the old %postun after
# the new %post during an upgrade).
if [ "${1:-0}" = "0" ]; then
    if type update-alternatives >/dev/null 2>&1; then
        update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}' || true
    fi
    if [ -L '/usr/bin/${executable}' ] && [ ! -e '/usr/bin/${executable}' ]; then
        rm -f '/usr/bin/${executable}'
    fi
fi
