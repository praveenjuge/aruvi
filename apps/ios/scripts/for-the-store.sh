#!/bin/sh
# A release has no use for plain http: the app only takes https addresses then.
set -eu
[ "$CONFIGURATION" = Release ] || exit 0
/usr/libexec/PlistBuddy -c "Delete :NSAppTransportSecurity" "$TARGET_BUILD_DIR/$INFOPLIST_PATH" 2>/dev/null || true
