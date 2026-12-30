#!/bin/sh
# Writes Aruvi.xcodeproj from project.yml, at the version in the root package.json. Needs xcodegen.
set -eu
cd "$(dirname "$0")"
APP_VERSION=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' ../../package.json)
# 1.2.3 is build 10203, so each release's build number is higher than the last.
APP_BUILD=$(echo "$APP_VERSION" | awk -F. '{ print $1 * 10000 + $2 * 100 + $3 }')
export APP_VERSION APP_BUILD
xcodegen generate --quiet
echo "Aruvi.xcodeproj is ready, at $APP_VERSION."
