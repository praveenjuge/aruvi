#!/bin/bash
# test.sh flows|offline|outside|tour: the app's tests on the emulator that's open, against the Aruvi `pnpm dev` runs here.
# PORT is that Aruvi's. SERIAL picks one of several emulators. PICTURES is a folder for the tour's pictures.
# outside is links, the tile and the widget. offline signs out, and the others sign in again.
# The app stays installed and signed in, which Gradle's own task for this would undo.
set -e
cd "$(dirname "$0")"
account=../../.dev-account
[ -f "$account" ] || { echo "Run pnpm dev and pnpm seed first." >&2; exit 1; }
email=$(sed -n 's/^email=//p' "$account")
password=$(sed -n 's/^password=//p' "$account")
port=${PORT:-4100}
adb() { "${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb" ${SERIAL:+-s "$SERIAL"} "$@"; }
case "$1" in
  flows) class=com.praveenjuge.aruvi.FlowTests ;;
  offline) class=com.praveenjuge.aruvi.OfflineTests ;;
  outside) class=com.praveenjuge.aruvi.OutsideTests ;;
  tour) class=com.praveenjuge.aruvi.TourTests ;;
  *) sed -n 2,4p "$0"; exit 1 ;;
esac
[ -n "$SKIP_BUILD" ] || ./gradlew -q :app:assembleDebug :app:assembleDebugAndroidTest
adb install -r app/build/outputs/apk/debug/app-debug.apk >/dev/null
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk >/dev/null
adb reverse "tcp:$port" "tcp:$port" >/dev/null
pictures=/sdcard/Android/data/com.praveenjuge.aruvi/files
result=$(adb shell am instrument -w -e class "${ONLY:-$class}" -e address "http://localhost:$port" -e email "$email" -e password "'$password'" \
  -e pictures "$([ -n "$PICTURES" ] && echo yes || echo no)" com.praveenjuge.aruvi.test/androidx.test.runner.AndroidJUnitRunner)
echo "$result"
if [ -n "$PICTURES" ]; then mkdir -p "$PICTURES"; adb pull -q "$pictures/." "$PICTURES" >/dev/null; fi
# Android says 0 even when tests fail.
[[ "$result" == *"OK ("* ]]
