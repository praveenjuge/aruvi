#!/bin/sh
# Stops a build whose version isn't the one in the root package.json.
cd "$(dirname "$0")/.."
wanted=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' ../../package.json)
[ "$1" = "$wanted" ] && exit 0
echo "error: this project is at $1 and Aruvi is at $wanted. Run apps/ios/generate.sh."
exit 1
