#!/usr/bin/env python3
"""Reads an App Store build for what would get it turned down, or shouldn't leave this Mac."""
import json, pathlib, plistlib, re, subprocess, sys

archive = pathlib.Path(sys.argv[1])
app = next((archive / "Products/Applications").glob("*.app"))
problems = []

def info(bundle):
    found = [f for f in (bundle / "Info.plist", bundle / "Contents/Info.plist", bundle / "Resources/Info.plist") if f.exists()]
    return plistlib.loads(found[0].read_bytes()) if found else {}

bundles = [app, *app.rglob("*.appex"), *app.rglob("*.framework")]
for bundle in bundles:
    name, plist = bundle.name, info(bundle)
    privacy = [f for f in bundle.rglob("PrivacyInfo.xcprivacy") if not any(o != bundle and bundle in o.parents and o in f.parents for o in bundles)]
    if not privacy: problems.append(f"{name} has no privacy file")
    elif plistlib.loads(privacy[0].read_bytes())["NSPrivacyTracking"]: problems.append(f"{name} says it tracks people")
    if "NSAppTransportSecurity" in plist: problems.append(f"{name} allows plain http")
    if plist.get("CFBundleVersion") != info(app)["CFBundleVersion"] and bundle.suffix != ".framework": problems.append(f"{name} has another build number than the app")
version = json.loads((pathlib.Path(__file__).resolve().parents[3] / "package.json").read_text())["version"]
if info(app)["CFBundleShortVersionString"] != version: problems.append(f"It isn't {version}")
if info(app).get("ITSAppUsesNonExemptEncryption") is not False: problems.append("It doesn't answer Apple's question on encryption")

# Paths, sign-ins for tests and this Mac's own server have no place in what people download.
here = str(pathlib.Path.home())
private = [here, "aruvi.test", "ARUVI_RESET", "ARUVI_WINDOW", "/DerivedData/"]
account = pathlib.Path(__file__).resolve().parents[3] / ".dev-account"
if account.exists(): private += re.findall(r"^(?:email|password)=(.+)$", account.read_text(), re.M)
for file in app.rglob("*"):
    if not file.is_file() or file.is_symlink(): continue
    data = file.read_bytes()
    for word in private:
        if word.encode() in data: problems.append(f"{file.relative_to(app)} holds “{word if word != here else 'your home folder'}”" if word in private[:5] else f"{file.relative_to(app)} holds a test sign-in")

size = sum(f.stat().st_size for f in app.rglob("*") if f.is_file() and not f.is_symlink())
print(f"{archive.stem}: {info(app)['CFBundleShortVersionString']} ({info(app)['CFBundleVersion']}), {size / 1e6:.1f} MB")
if problems: sys.exit("\n".join(["Not ready:", *sorted(set(problems))]))
print("Nothing in it that shouldn't be.")
