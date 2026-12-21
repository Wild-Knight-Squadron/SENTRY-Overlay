#!/bin/bash
# Post-remove for the deb package (GPL-3.0-only).
# License text stays in the package record at /usr/share/licenses/ after removal.

# Only drop the /usr/bin link on real removal; dpkg also runs postrm on upgrade.
case "$1" in
    remove|purge)
        if type update-alternatives >/dev/null 2>&1; then
            update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}' || true
        fi
        if [ -L '/usr/bin/${executable}' ] && [ ! -e '/usr/bin/${executable}' ]; then
            rm -f '/usr/bin/${executable}'
        fi
        ;;
esac
