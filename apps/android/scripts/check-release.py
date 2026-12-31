#!/usr/bin/env python3
"""Reads the release for what a store would turn down, or shouldn't leave this machine: check-release.py <build tools> <files>"""
import json, pathlib, re, subprocess, sys, zipfile

tools, *files = sys.argv[1:]
apk = next(f for f in files if f.endswith(".apk"))
problems = []

def ask(*args): return subprocess.run([f"{tools}/aapt2", "dump", *args], capture_output=True, text=True, check=True).stdout

about, manifest, network = ask("badging", apk), ask("xmltree", apk, "--file", "AndroidManifest.xml"), ""
resource = re.search(r"networkSecurityConfig\([^)]*\)=@(0x[0-9a-f]+)", manifest)
if resource:
    path = re.search(rf"resource {resource[1]} .*?\(file\) (\S+)", ask("resources", apk), re.S)
    network = ask("xmltree", apk, "--file", path[1])
version = json.loads((pathlib.Path(__file__).resolve().parents[3] / "package.json").read_text())["version"]
if f"versionName='{version}'" not in about: problems.append(f"It isn't {version}")
if "debuggable" in about: problems.append("It can be debugged")
if not network or "cleartextTrafficPermitted" not in network or re.search(r"cleartextTrafficPermitted=(true|\(type 0x12\)0xffffffff)", network): problems.append("It allows plain http")
allowed = {"INTERNET", "ACCESS_NETWORK_STATE", "RECEIVE_BOOT_COMPLETED", "WAKE_LOCK", "FOREGROUND_SERVICE"}
asks = {p for p in re.findall(r"uses-permission: name='android\.permission\.(\w+)'", about)}
if asks - allowed: problems.append(f"It asks for {', '.join(sorted(asks - allowed))}")

here = str(pathlib.Path.home())
private = {here: "your home folder", "aruvi.test": "a test sign-in"}
account = pathlib.Path(__file__).resolve().parents[3] / ".dev-account"
if account.exists(): private |= {found: "a test sign-in" for found in re.findall(r"^(?:email|password)=(.+)$", account.read_text(), re.M)}
for file in files:
    with zipfile.ZipFile(file) as inside:
        for name in inside.namelist():
            data = inside.read(name)
            for word, what in private.items():
                if word.encode() in data or word.encode("utf-16-le") in data: problems.append(f"{pathlib.Path(file).name} holds {what} in {name}")
    print(f"{pathlib.Path(file).name}: {pathlib.Path(file).stat().st_size / 1e6:.1f} MB")
print(re.search(r"versionCode='\d+' versionName='[^']+'", about)[0], "asks for", ", ".join(sorted(asks)))
if problems: sys.exit("\n".join(["Not ready:", *sorted(set(problems))]))
print("Nothing in it that shouldn't be.")
