#!/usr/bin/env python3
"""Checks that Shared/Localizable.xcstrings has every string the last build found in the code, and none that's gone. Usage: strings.py <build folder>"""
import glob, json, os, sys

os.chdir(os.path.join(os.path.dirname(__file__), ".."))
newest = {}
for path in glob.glob(f"{sys.argv[1]}/Build/Intermediates.noindex/**/*.stringsdata", recursive=True):
    source = json.load(open(path)).get("source", "")
    # A file that's gone leaves its strings in the build folder.
    if "UITests" in path or not os.path.exists(source): continue
    # Shortcuts' phrases are in a file of their own, with the same source.
    kind = (source, os.path.basename(path))
    if kind not in newest or os.path.getmtime(path) > os.path.getmtime(newest[kind]): newest[kind] = path
used = {entry["key"] for path in newest.values() for table, entries in json.load(open(path)).get("tables", {}).items() if table != "AppShortcuts" for entry in entries}
known = set(json.load(open("Shared/Localizable.xcstrings"))["strings"])
for key in sorted(used - known): print(f"error: “{key}” isn't in Shared/Localizable.xcstrings. Add it in all seven languages.")
# What only the other platform has isn't in this build, but it is in the code.
code = "".join(open(path).read() for folder in ("App", "Shared", "Share", "Widget") for path in glob.glob(f"{folder}/**/*.swift", recursive=True))
gone = {key for key in known - used if json.dumps(key, ensure_ascii=False) not in code}
for key in sorted(gone): print(f"error: “{key}” in Shared/Localizable.xcstrings isn't used anymore. Remove it.")
sys.exit(1 if used - known or gone else 0)
