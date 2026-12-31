#!/bin/bash
# Makes the App Store builds and checks them: ./release.sh [ios|mac] [signed]
# Without `signed` nothing is signed and no account is needed, which is enough to know a build is fit to send.
# `signed` makes the files to upload, in build/release. It needs your team in Local.xcconfig and the store's profiles on this Mac.
# ACCOUNT=1 lets Xcode make what's missing in your developer account. Nothing here uploads anything.
set -euo pipefail
cd "$(dirname "$0")"
platforms="ios mac" signed=
for word in "$@"; do case $word in ios|mac) platforms=$word ;; signed) signed=1 ;; *) sed -n 2,5p "$0"; exit 1 ;; esac; done
[ -z "$signed" ] || [ -f Local.xcconfig ] || { echo "Put DEVELOPMENT_TEAM = <your team id> in apps/ios/Local.xcconfig first." >&2; exit 1; }
./generate.sh
make() {
  local archive=$PWD/build/release/$1.xcarchive signing=(CODE_SIGNING_ALLOWED=NO)
  local destination="generic/platform=$([ "$1" = mac ] && echo macOS || echo iOS)"
  [ -z "$signed" ] || signing=(${ACCOUNT:+-allowProvisioningUpdates})
  xcodebuild archive -quiet -project Aruvi.xcodeproj -scheme Aruvi -configuration Release -destination "$destination" \
    -archivePath "$archive" -derivedDataPath "build/release/$1" ${signing[@]+"${signing[@]}"}
  ./scripts/check-release.py "$archive"
  [ -n "$signed" ] || return 0
  xcodebuild -exportArchive -quiet -archivePath "$archive" -exportOptionsPlist scripts/export.plist -exportPath "build/release/$1-store" ${ACCOUNT:+-allowProvisioningUpdates}
  echo "To upload: apps/ios/build/release/$1-store"
}
for platform in $platforms; do make "$platform"; done
