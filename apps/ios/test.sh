#!/bin/bash
# Runs the app's tests in a simulator: ./test.sh [build|unit|flows|tour|signin] [simulator], or ./test.sh mac
# `./test.sh build` builds once, and BUILT=1 then runs on that, so several simulators can go at the same time.
# The flows and the tour need a local Aruvi (`pnpm dev`, then `pnpm seed`); PORT says where, and PICTURES where the tour keeps its pictures.
set -e
cd "$(dirname "$0")"
what=${1:-unit}
device=${2:-iPhone 18 Pro}
account=../../.dev-account
if [ -f "$account" ]; then
  email=$(sed -n 's/^email=//p' "$account")
  password=$(sed -n 's/^password=//p' "$account")
fi
export TEST_RUNNER_ARUVI_ADDRESS="http://localhost:${PORT:-4100}" TEST_RUNNER_ARUVI_EMAIL="$email" TEST_RUNNER_ARUVI_PASSWORD="$password"
if [ "$what" = mac ]; then
  # An id and a home of its own, so it never touches the app or the library of whoever runs it.
  [ -n "$BUILT" ] || ./generate.sh > /dev/null
  export TEST_RUNNER_ARUVI_HOME="$PWD/build/mac-home"
  [ -n "$PICTURES" ] && mkdir -p "$PICTURES" && export TEST_RUNNER_ARUVI_PICTURES="$PICTURES"
  xcodebuild test -project Aruvi.xcodeproj -scheme AruviMac -destination "platform=macOS" -derivedDataPath build/mactests \
    APP_ID=com.praveenjuge.aruvi.test CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual CODE_SIGN_ENTITLEMENTS= DEVELOPMENT_TEAM= MACOSX_DEPLOYMENT_TARGET=26.0 "${@:2}"
  exec ./scripts/strings.py build/mactests
fi
[ -n "$TEXT_SIZE" ] && export TEST_RUNNER_ARUVI_TEXT="$TEXT_SIZE"
[ -n "$LANGUAGE" ] && export TEST_RUNNER_ARUVI_LANGUAGE="$LANGUAGE"
case $what in
  build) set -- ;;
  unit) set -- -scheme AruviKit ;;
  flows) set -- -scheme Aruvi -only-testing:AruviUITests/FlowTests -only-testing:AruviUITests/WideTests ;;
  tour|signin)
    export TEST_RUNNER_ARUVI_PICTURES="${PICTURES:-$PWD/build/pictures}"
    mkdir -p "$TEST_RUNNER_ARUVI_PICTURES"
    set -- -scheme Aruvi -only-testing:AruviUITests/$([ "$what" = tour ] && echo TourTests || echo SignInTourTests) ;;
esac
# One that hangs fails, and says where. GitHub's machines can stand still for a minute or two.
limits=(-test-timeouts-enabled YES -default-test-execution-time-allowance 480 -maximum-test-execution-time-allowance 600)
[ -n "$BUILT" ] || ./generate.sh > /dev/null
run() { xcodebuild "$1" -project Aruvi.xcodeproj -destination "platform=iOS Simulator,name=$device" -derivedDataPath build -quiet -collect-test-diagnostics never "${limits[@]}" "${@:2}"; }
if [ "$what" = build ]; then run build-for-testing -scheme Aruvi && ./scripts/strings.py build
elif [ -n "$BUILT" ]; then run test-without-building "$@"
else run test "$@"
fi
