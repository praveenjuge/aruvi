#!/bin/bash
# Makes the App Store builds and checks them: ./release.sh [ios|mac] [signed|validate|upload]
# Alone it signs nothing and needs no account, which is enough to know a build is fit to send.
# `signed` signs too, into build/release. `validate` also asks Apple if it would take it, and `upload` sends it: Apple takes a build number once.
# Your team is in APPLE_TEAM_ID or Local.xcconfig. The account is Xcode's, or the App Store Connect key in APPLE_KEY_FILE, APPLE_KEY_ID and APPLE_ISSUER_ID.
# ACCOUNT=1 lets Xcode make what's missing in your developer account. With a key it always may.
set -euo pipefail
cd "$(dirname "$0")"
platforms="ios mac" how=
for word in "$@"; do case $word in ios|mac) platforms=$word ;; signed|validate|upload) how=$word ;; *) sed -n 2,6p "$0"; exit 1 ;; esac; done
team=${APPLE_TEAM_ID:-$(sed -n 's/^ *DEVELOPMENT_TEAM *= *\([A-Z0-9]*\).*/\1/p' Local.xcconfig 2>/dev/null || true)}
[ -z "$how" ] || [ -n "$team" ] || { echo "Put DEVELOPMENT_TEAM = <your team id> in apps/ios/Local.xcconfig first." >&2; exit 1; }
account=(${ACCOUNT:+-allowProvisioningUpdates})
[ -z "${APPLE_KEY_FILE:-}" ] || account=(-allowProvisioningUpdates -authenticationKeyPath "$APPLE_KEY_FILE" -authenticationKeyID "$APPLE_KEY_ID" -authenticationKeyIssuerID "$APPLE_ISSUER_ID")
./generate.sh

# Xcode won't archive with an app group unless a certificate and profiles are here. The export signs everything
# again and reads what each part may do from the signature it finds, so any signature will do until then.
sign() {
  local app=$1/Products/Applications/Aruvi.app inside options=() part bundle id allowed
  inside=$app; [ "$2" = ios ] || { inside=$app/Contents options=(--options runtime); }
  codesign -f -s - ${options[@]+"${options[@]}"} "$inside/Frameworks/AruviKit.framework"
  for part in Share Widget App; do
    case $part in App) bundle=$app id= ;; *) bundle=$inside/PlugIns/Aruvi$part.appex id=.$(echo "$part" | tr '[:upper:]' '[:lower:]') ;; esac
    allowed=build/release/$2-$part.entitlements
    cp "$part/$([ "$part" = App ] && echo Aruvi || echo "$part").entitlements" "$allowed"
    # On a Mac the export drops these from the extensions without a word, unless they're there already.
    if [ "$2" = mac ]; then
      /usr/libexec/PlistBuddy -c "Add :com.apple.application-identifier string $team.com.praveenjuge.aruvi$id" \
        -c "Add :com.apple.developer.team-identifier string $team" "$allowed" > /dev/null
    fi
    codesign -f -s - ${options[@]+"${options[@]}"} --entitlements "$allowed" "$bundle"
  done
}

export_as() { # <archive> <method> <destination> <folder>
  local options=build/release/export.plist
  cp scripts/export.plist "$options"
  /usr/libexec/PlistBuddy -c "Set :method $2" -c "Set :destination $3" -c "Add :teamID string $team" "$options"
  xcodebuild -exportArchive -quiet -archivePath "$1" -exportOptionsPlist "$options" -exportPath "$4" ${account[@]+"${account[@]}"}
}

make() {
  local archive=$PWD/build/release/$1.xcarchive store=$PWD/build/release/$1-store
  xcodebuild archive -quiet -project Aruvi.xcodeproj -scheme Aruvi -configuration Release \
    -destination "generic/platform=$([ "$1" = mac ] && echo macOS || echo iOS)" \
    -archivePath "$archive" -derivedDataPath "build/release/$1" CODE_SIGNING_ALLOWED=NO
  ./scripts/check-release.py "$archive"
  [ -n "$how" ] || return 0
  rm -rf "$store"
  sign "$archive" "$1"
  export_as "$archive" app-store-connect export "$store"
  ./scripts/check-signing.py "$store" "$team"
  case $how in
    signed) echo "To upload: apps/ios/build/release/$1-store" ;;
    validate) export_as "$archive" validation upload "$store/sent" && echo "Apple would take it." ;;
    upload) export_as "$archive" app-store-connect upload "$store/sent" && echo "Apple has it." ;;
  esac
}
for platform in $platforms; do make "$platform"; done
