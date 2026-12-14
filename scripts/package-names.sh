#!/usr/bin/env bash
set -euo pipefail
metadata=scripts/release-names.tsv
IFS=$'\t' read -r baseline previous checksum product asset tag < <(awk -F '\t' -v app="$APP_KIND" '$1 == app { sub(/^[^\t]*\t/, ""); print }' "$metadata")
mkdir -p packages
gh release download "$baseline" -R "$GITHUB_REPOSITORY" -p "$previous" -O baseline
echo "$checksum  baseline" | sha256sum -c
if [[ "$APP_KIND" == desktop ]]; then
  sudo apt-get update -qq
  sudo apt-get install -y nsis p7zip-full
  7z x -y -owin -tNsis baseline >/dev/null
  find win -maxdepth 1 -iname '*uninstall*' -type f -delete
  mv "win/$product.exe" 'win/LMU Lap Workbench.exe'
  icon_tools=$(mktemp -d)
  trap 'rm -rf "$icon_tools"' EXIT
  npm install --prefix "$icon_tools" --no-save --no-audit --no-fund --ignore-scripts --no-package-lock resedit@3.1.1 pe-library@2.0.3
  cp scripts/set-windows-icon.mjs "$icon_tools/"
  node "$icon_tools/set-windows-icon.mjs" 'win/LMU Lap Workbench.exe' total-telemetry-icon.ico
  app=win/resources/app
  files=(racecontrol-icon.png acevo-icon.png ignition-button.webp evo-car-wireframe.svg evo-aero-outline.svg sim-telemetry-monitor.js sim-telemetry-probe.py telemetry-ready.mp3 notification-chime.wav telemetry-tray.png telemetry-tray-driving.png telemetry-driving-overlay.png live-event-catalogue.js app.js index.html main.js preload.js style.css lmu-game-logo.png evo-game-logo.svg visualiser-car-profiles.webp telemetry.py le-mans-2026-car-sprites.json geist-latin.woff2 geist-OFL.txt manrope-latin.woff2 manrope-OFL.txt record-telemetry.png record-telemetry-evo.png total-telemetry-icon.ico total-telemetry-icon.png)
  for file in "${files[@]}"; do cp "$file" "$app/"; done
  if [[ "$asset" == Total-Telemetry-*-Beta-Setup.exe ]]; then
    mkdir -p "$app/xr-viewer"
    cp xr-handoff.cjs "$app/"
    cp xr-viewer/* "$app/xr-viewer/"
  fi
  mkdir -p "$app/live-engineer-audio"
  cp live-engineer-audio/*.mp3 "$app/live-engineer-audio/"
  cp live-voice.js live-voice-worker.py "$app/"
  cp -R live-voice-models "$app/"
  python3 -m pip install --disable-pip-version-check --no-compile --no-deps --only-binary=:all: \
    --platform win_amd64 --python-version 3.12 --implementation cp --abi cp312 \
    --require-hashes --target "$app/voice-runtime" -r scripts/live-voice-win.txt
  [[ -f "$app/runtime/python.exe" ]]
  cp 'Getting Started.txt' win/
  cp README.md win/
else
  unzip -q baseline -d win
  app=win/resources/app
  for file in app.js main.cjs preload.cjs index.html style.css server.cjs github-updates.cjs; do
    cp "community-server/$file" "$app/"
  done
  [[ -f "win/$product.exe" && -f win/resources/caddy/caddy.exe ]]
fi

node - "$app/package.json" "$product" "$APP_KIND" "$asset" <<'JS'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const [filename, product, kind, asset] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(filename,'utf8'));
assert.equal(manifest.productName, product);
const tpr = product.endsWith(' TPR Edition');
assert.equal(Boolean(manifest.communityDefaults?.key), tpr);
if (!tpr) {
  assert.ok(['', '127.0.0.1'].includes(manifest.communityDefaults.host));
  assert.ok(!manifest.defaultDiscordWebhook && !manifest.defaultTrophyDiscordWebhook);
}
const source = JSON.parse(fs.readFileSync(kind === 'server' ? 'community-server/package.json' : 'package.json','utf8'));
assert.equal(source.version, kind === 'server' ? '1.5.0' : '1.5.114');
manifest.version = source.version;
if (kind === 'desktop') {
  manifest.evoBetaBuild = source.evoBetaBuild === true;
  manifest.xrViewerBetaBuild = !tpr && asset.endsWith('-Beta-Setup.exe') && source.xrViewerBetaBuild === true;
}
fs.writeFileSync(filename,JSON.stringify(manifest,null,2) + '\n');
JS

if [[ "$APP_KIND" == desktop ]]; then
  makensis -V2 installer.nsi
  built="Total-Telemetry-1.5.114-Setup.exe"
  if [[ "$product" == *'TPR Edition' ]]; then built="Total-Telemetry-TPR-Edition-1.5.114-Setup.exe"; fi
  mv "$built" "packages/$asset"
  7z t "packages/$asset" >/dev/null
else
  if [[ "$product" == *'TPR Edition' ]]; then
    # Retrieve the existing private Discord preset from the verified Desktop release without logging its value.
    sudo apt-get update -qq
    sudo apt-get install -y p7zip-full
    IFS=$'\t' read -r desktopTag desktopAsset desktopChecksum _ < <(awk -F '\t' '$1 == "desktop" { sub(/^[^\t]*\t/, ""); print }' "$metadata")
    gh release download "$desktopTag" -R "$GITHUB_REPOSITORY" -p "$desktopAsset" -O desktop-baseline.exe
    echo "$desktopChecksum  desktop-baseline.exe" | sha256sum -c
    TPR_TROPHY_DISCORD_WEBHOOK="$(7z x -so desktop-baseline.exe resources/app/package.json | jq -er '.defaultDiscordWebhook')" \
      node community-server/stage-tpr-preset.cjs "$app/package.json"
  fi
  (cd win && zip -q -r -1 "../packages/$asset" .)
  unzip -tq "packages/$asset"
  unzip -p "packages/$asset" resources/app/package.json | cmp - "$app/package.json"
fi
(
  cd packages
  sha256sum "$asset" > "$APP_KIND.sha256"
)
