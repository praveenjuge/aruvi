#!/bin/sh
# Draws the app's symbols from the web app's icon package, and the app icon from the logo.
# Run it after changing the list or the logo: brew install swiftdraw, then apps/ios/scripts/icons.sh
set -eu
cd "$(dirname "$0")/.."
icons=../web/node_modules/vadivam/dist/icons
out=Shared/Assets.xcassets/Icons
work=$(mktemp -d)
mkdir -p "$out"
printf '{"info":{"author":"xcode","version":1}}' > "$out/Contents.json"

# Vadivam draws in a box with room around it. What's inside the inset becomes as tall as a capital letter, which makes the
# drawing as large as Apple's symbols, with lines as thick as theirs. Every icon gets the same.
# The small ones are what the system makes every other size and weight from: with any other, it draws nothing at some sizes.
draw() {
  mkdir -p "$out/$1.symbolset"
  swiftdraw "$work/$1.svg" --format sfsymbol --insets "$2,$2,$2,$2" --size small --quiet --output "$out/$1.symbolset/$1.svg"
  # And the box is as wide as the drawing again, with a little room for what's beside it.
  sed -i '' -E 's/(left-margin-[A-Za-z]+-S" d="M[0-9])30,/\120,/; s/(right-margin-[A-Za-z]+-S" d="M[0-9])00,/\110,/' "$out/$1.symbolset/$1.svg"
  printf '{"info":{"author":"xcode","version":1},"symbols":[{"filename":"%s.svg","idiom":"universal"}]}' "$1" > "$out/$1.symbolset/Contents.json"
}

while read -r name source; do
  sed 's/currentColor/black/g' "$icons/$source.svg" > "$work/$name.svg"
  # A little smaller, for everywhere but menus: the same drawing with more room around it.
  sed 's/width="24" height="24" viewBox="0 0 24 24"/width="30" height="30" viewBox="-3 -3 30 30"/' "$work/$name.svg" > "$work/$name.small.svg"
  draw "$name" 2
  draw "$name.small" 2.18
done < scripts/icons.txt
mkdir -p App/AppIcon.icon/Assets
sed 's/#339147/#ffffff/g' ../web/src/favicon.svg > App/AppIcon.icon/Assets/logo.svg
# The icon as the system draws it, for the first screen.
ictool="$(xcode-select -p)/../Applications/Icon Composer.app/Contents/Executables/ictool"
icon=Shared/Assets.xcassets/Icon.imageset
mkdir -p "$icon"
for look in Default Dark; do
  "$ictool" App/AppIcon.icon --export-image --output-file "$icon/$look.png" --platform iOS --rendition $look --width 72 --height 72 --scale 3 > /dev/null
done
# A Mac leaves out a picture that's only there three times as large, and says nothing about it.
printf '{"images":[{"filename":"Default.png","idiom":"universal","scale":"3x"},{"appearances":[{"appearance":"luminosity","value":"dark"}],"filename":"Dark.png","idiom":"universal","scale":"3x"},{"filename":"Default.png","idiom":"mac","scale":"2x"},{"appearances":[{"appearance":"luminosity","value":"dark"}],"filename":"Dark.png","idiom":"mac","scale":"2x"}],"info":{"author":"xcode","version":1}}' > "$icon/Contents.json"
