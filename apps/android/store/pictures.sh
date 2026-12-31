#!/bin/bash
# Takes Google Play's pictures again, on one open emulator that changes its size: SERIAL=emulator-5554 store/pictures.sh [phone|tablet-7|tablet-10]
# The library in them is the demo's: run `node tooling/scripts/sample.ts` first. Sizes: https://support.google.com/googleplay/android-developer/answer/9866151
set -e
cd "$(dirname "$0")/.."
export PORT=${PORT:-4180} PICTURES=$PWD/build/store SKIP_BUILD=
device() { "${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb" ${SERIAL:+-s "$SERIAL"} shell "$@" >/dev/null; }
bar() { device am broadcast -a com.android.systemui.demo -e command "$@"; }
restore() { bar exit; device "wm size reset; wm density reset; cmd uimode night no; settings put global sysui_demo_allowed 0"; }
trap restore EXIT
device settings put global sysui_demo_allowed 1
for kind in ${1:-phone tablet-7 tablet-10}; do
  case $kind in phone) size=1080x1920 density=400 ;; tablet-7) size=1200x2133 density=320 ;; tablet-10) size=2560x1440 density=288 ;; esac
  device "wm size $size; wm density $density"
  sleep 3
  bar enter; bar clock -e hhmm 0941; bar battery -e level 100 -e plugged false; bar network -e wifi show -e level 4 -e fully true -e mobile hide; bar notifications -e visible false
  mkdir -p "$PICTURES" "store/$kind"
  for what in light dark; do
    device cmd uimode night $([ $what = dark ] && echo yes || echo no)
    ONLY=com.praveenjuge.aruvi.StoreTests#$what ./test.sh tour
    SKIP_BUILD=1
  done
  for picture in "$PICTURES"/[1-6]-*.png; do sips -s format jpeg -s formatOptions 60 "$picture" --out "store/$kind/$(basename "$picture" .png).jpg" >/dev/null; done
done
