#!/usr/bin/env python3
"""Reads a signed App Store build for what each part may do. An extension that lost its team still uploads, then can't reach the library."""
import pathlib, plistlib, subprocess, sys, tempfile

store, team = pathlib.Path(sys.argv[1]), sys.argv[2]
problems = []
with tempfile.TemporaryDirectory() as folder:
    out = pathlib.Path(folder) / "app"
    build = next(f for f in store.iterdir() if f.suffix in (".ipa", ".pkg"))
    mac = build.suffix == ".pkg"
    subprocess.run(["pkgutil", "--expand-full", build, out] if mac else ["ditto", "-x", "-k", build, out], check=True)
    app = next(a for a in out.rglob("Aruvi.app") if a.is_dir())
    parts = [app, *app.rglob("*.appex")]
    if len(parts) != 3: problems.append(f"It has {len(parts) - 1} extensions, not 2")
    for part in parts:
        read = subprocess.run(["codesign", "-d", "--entitlements", "-", "--xml", part], check=True, capture_output=True).stdout
        may = plistlib.loads(read) if read else {}
        plist = plistlib.loads((part / ("Contents/Info.plist" if mac else "Info.plist")).read_bytes())
        wanted = {
            ("com.apple." if mac else "") + "application-identifier": f"{team}.{plist['CFBundleIdentifier']}",
            "com.apple.developer.team-identifier": team,
            "com.apple.security.application-groups": ["group.com.praveenjuge.aruvi"],
        }
        if mac: wanted |= {"com.apple.security.app-sandbox": True, "com.apple.security.network.client": True}
        # Only the names: the team's id stays out of public logs.
        problems += [f"{part.name} is signed without the right {name}" for name, value in wanted.items() if may.get(name) != value]
        if may.get("get-task-allow") or may.get("com.apple.security.get-task-allow"): problems.append(f"{part.name} lets a debugger in")
if problems: sys.exit("\n".join(["Not ready:", *problems]))
print("Signed as it should be.")
