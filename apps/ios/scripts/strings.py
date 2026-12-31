#!/usr/bin/env python3
"""Checks that Shared/Localizable.xcstrings has every string the last build found in the code, and none that's gone. Usage: strings.py <build folder>"""
import glob, json, os, sys

os.chdir(os.path.join(os.path.dirname(__file__), ".."))
newest = {}
for path in glob.glob(f"{sys.argv[1]}/Build/Intermediates.noindex/**/*.stringsdata", recursive=True):
    source = json.load(open(path)).get("source", "")
    # A file that's gone leaves its strings in the build folder.
    if "UITests" in path or not os.path.exists(source): continue
    if source not in newest or os.path.getmtime(path) > os.path.getmtime(newest[source]): newest[source] = path
used = {entry["key"] for path in newest.values() for entries in json.load(open(path)).get("tables", {}).values() for entry in entries}
known = set(json.load(open("Shared/Localizable.xcstrings"))["strings"])
for key in sorted(used - known): print(f"error: “{key}” isn't in Shared/Localizable.xcstrings. Add it in all seven languages.")
for key in sorted(known - used): print(f"error: “{key}” in Shared/Localizable.xcstrings isn't used anymore. Remove it.")
sys.exit(1 if used != known else 0)
