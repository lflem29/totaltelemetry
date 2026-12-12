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
  app=win/resources/app
  files=(evo-car-wireframe.svg app.js index.html main.js preload.js style.css lmu-game-logo.png evo-game-logo.svg visualiser-car-profiles.webp telemetry.py le-mans-2026-car-sprites.json geist-latin.woff2 geist-OFL.txt record-telemetry.png total-telemetry-icon.ico total-telemetry-icon.png)
  for file in "${files[@]}"; do cp "$file" "$app/"; done
  [[ -f "$app/runtime/python.exe" ]]
  cp 'Getting Started.txt' win/
  cp README.md win/
else
  unzip -q baseline -d win
  app=win/resources/app
  for file in app.js main.cjs preload.cjs index.html style.css server.cjs github-updates.cjs caddy-host.cjs service-host.cjs trophy-discord.cjs; do
    cp "community-server/$file" "$app/"
  done
  [[ -f "win/$product.exe" && -f win/resources/caddy/caddy.exe ]]
  mkdir -p win/resources/service
  wrapper=win/resources/service/CommunityService.exe
  curl --fail --silent --show-error --location \
    https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW.NET461.exe --output "$wrapper"
  echo "b5066b7bbdfba1293e5d15cda3caaea88fbeab35bd5b38c41c913d492aadfc4f  $wrapper" | sha256sum -c
  curl --fail --silent --show-error --location \
    https://raw.githubusercontent.com/winsw/winsw/v2.12.0/LICENSE.txt --output win/resources/service/WinSW-LICENSE.txt
  cp community-server/manage-windows-service.ps1 community-server/README.md win/
fi

node - "$app/package.json" "$product" "$APP_KIND" <<'JS'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const [filename, product, kind] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(filename,'utf8'));
assert.equal(manifest.productName, product);
const tpr = product.endsWith(' TPR Edition');
assert.equal(Boolean(manifest.communityDefaults?.key), tpr);
if (!tpr) {
  assert.ok(['', '127.0.0.1'].includes(manifest.communityDefaults.host));
  assert.ok(!manifest.defaultDiscordWebhook && !manifest.defaultTrophyDiscordWebhook);
}
const source = JSON.parse(fs.readFileSync(kind === 'server' ? 'community-server/package.json' : 'package.json','utf8'));
assert.equal(source.version, kind === 'server' ? '1.5.009' : '1.5.0');
manifest.version = source.version;
if (kind === 'desktop') manifest.evoBetaBuild = source.evoBetaBuild === true;
fs.writeFileSync(filename,JSON.stringify(manifest,null,2) + '\n');
JS

if [[ "$APP_KIND" == desktop ]]; then
  makensis -V2 installer.nsi
  built="Total-Telemetry-1.5.0-Setup.exe"
  if [[ "$product" == *'TPR Edition' ]]; then built="Total-Telemetry-TPR-Edition-1.5.0-Setup.exe"; fi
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
