"""Build loadable Chromium and Firefox extension directories."""
import json
from pathlib import Path
from shutil import copyfile

root = Path(__file__).resolve().parent
for browser in ("chromium", "firefox"):
    target = root / "dist" / browser
    target.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((root / "manifest.json").read_text())
    if browser == "firefox":
        manifest["background"] = {"scripts": ["background.js"]}
        manifest["browser_specific_settings"] = {"gecko": {
            "id": "immersion@polyglotta.local", "strict_min_version": "140.0",
            "data_collection_permissions": {"required": ["browsingActivity", "authenticationInfo"]}}}
    (target / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    copyfile(root.parent / "static" / "atlas.css", target / "atlas.css")
    for name in ("background.js", "tracker.js", "study.js", "popup.html", "popup.js", "popup.css"):
        copyfile(root / name, target / name)
