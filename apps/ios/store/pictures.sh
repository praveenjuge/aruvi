#!/bin/bash
# Takes the App Store's pictures again: store/pictures.sh [iphone|ipad|mac], or all three.
# The library in them is the demo's: run `node tooling/scripts/sample.ts` first.
# IPHONE and IPAD name the simulators, which have to be ones Apple takes: https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/
set -e
cd "$(dirname "$0")/.."
iphone=${IPHONE:-iPhone 18 Pro} ipad=${IPAD:-iPad Pro 13-inch (M5)}
export PORT=${PORT:-4180}
address="http://localhost:$PORT"
[ -n "$BUILT" ] || ./generate.sh >/dev/null
keep() { mkdir -p "store/$1"; for picture in "$2"/[1-6]-*.png; do sips -s format jpeg -s formatOptions 30 "$picture" --out "store/$1/$(basename "$picture" .png).jpg" >/dev/null; done
  # sips turns a picture and leaves the mark that says to turn it.
  perl -0777 -pi -e 's/\x01\x12\0\x03\0\0\0\x01\0\K./\x01/s' "store/$1"/*.jpg
}
account() { sed -n "s/^export const $1 = \"\(.*\)\"$/\1/p" ../../tooling/scripts/local.ts; }
export TEST_RUNNER_ARUVI_ADDRESS=$address TEST_RUNNER_ARUVI_EMAIL=$(account localAdminEmail) TEST_RUNNER_ARUVI_PASSWORD=$(account localPassword)
for kind in ${1:-iphone ipad mac}; do
  export TEST_RUNNER_ARUVI_PICTURES=$PWD/build/store/$kind
  mkdir -p "$TEST_RUNNER_ARUVI_PICTURES"
  if [ "$kind" = mac ]; then
    TEST_RUNNER_ARUVI_STORE=1 TEST_RUNNER_ARUVI_HOME=$PWD/build/mac-home xcodebuild test -quiet -project Aruvi.xcodeproj -scheme AruviMac -destination platform=macOS -derivedDataPath build/mactests \
      -only-testing:AruviMacTests/StoreTests APP_ID=com.praveenjuge.aruvi.test CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual CODE_SIGN_ENTITLEMENTS= DEVELOPMENT_TEAM= MACOSX_DEPLOYMENT_TARGET=26.0
  else
    device=$([ "$kind" = ipad ] && echo "$ipad" || echo "$iphone")
    xcrun simctl status_bar "$device" override --time 9:41 --batteryState discharging --batteryLevel 100 --wifiBars 3 --cellularMode active --cellularBars 4
    xcodebuild "test${BUILT:+-without-building}" -quiet -project Aruvi.xcodeproj -scheme Aruvi -destination "platform=iOS Simulator,name=$device" -derivedDataPath build -collect-test-diagnostics never -only-testing:AruviUITests/StoreTests
    xcrun simctl status_bar "$device" clear
  fi
  # A simulator on its side still gives its pictures upright.
  if [ "$kind" = ipad ]; then for picture in "$TEST_RUNNER_ARUVI_PICTURES"/*.png; do [ "$(sips -g pixelWidth "$picture" | awk 'END { print $2 }')" = 2752 ] || sips -r 270 "$picture" >/dev/null; done; fi
  keep "$kind" "$TEST_RUNNER_ARUVI_PICTURES"
done
