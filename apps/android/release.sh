#!/bin/bash
# Makes the files for Google Play (.aab) and for GitHub releases (.apk) in build/release, and checks them.
# They're signed with your upload key when ARUVI_UPLOAD_STORE, _PASSWORD and _ALIAS say where it is, or signing.properties here:
#   store=/a/folder/outside/this/one/aruvi-upload.jks
#   password=…
#   alias=aruvi
# To make that key, once, and keep it and its password somewhere safe:
#   keytool -genkeypair -v -keystore aruvi-upload.jks -alias aruvi -keyalg RSA -keysize 4096 -validity 10000
# Without one the files are made and checked, but no store or phone takes them: `./release.sh signed` fails then. Nothing here uploads anything.
set -euo pipefail
cd "$(dirname "$0")"
sdk=${ANDROID_HOME:-$HOME/Library/Android/sdk}
./gradlew -q :app:bundleRelease :app:assembleRelease
version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' ../../package.json)
mkdir -p build/release
cp app/build/outputs/bundle/release/app-release.aab "build/release/aruvi-$version.aab"
cp app/build/outputs/apk/release/app-release*.apk "build/release/aruvi-$version.apk"
tools=$(ls -d "$sdk"/build-tools/* | sort -V | tail -1)
./scripts/check-release.py "$tools" "build/release/aruvi-$version.apk" "build/release/aruvi-$version.aab"
"$tools/apksigner" verify "build/release/aruvi-$version.apk" >/dev/null 2>&1 && echo "Signed with your upload key." || { echo "Not signed: there's no upload key yet."; [ "${1:-}" != signed ]; }
