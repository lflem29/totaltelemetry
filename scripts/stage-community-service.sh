#!/usr/bin/env bash
set -euo pipefail
destination=$1
app="$destination/resources/app"
for file in app.js main.cjs preload.cjs index.html style.css server.cjs github-updates.cjs caddy-host.cjs service-host.cjs trophy-discord.cjs windows-service.cjs certificate-copy.cjs install-server-update.cjs tpr-updates-folder.cjs server-desktop-shortcut.ps1 desktop-update-service.cjs; do
  cp "community-server/$file" "$app/"
done
mkdir -p "$destination"/resources/service
wrapper="$destination"/resources/service/CommunityService.exe
curl --fail --silent --show-error --location \
  https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW.NET461.exe --output "$wrapper"
echo "b5066b7bbdfba1293e5d15cda3caaea88fbeab35bd5b38c41c913d492aadfc4f  $wrapper" | sha256sum -c
curl --fail --silent --show-error --location \
  https://raw.githubusercontent.com/winsw/winsw/v2.12.0/LICENSE.txt --output "$destination"/resources/service/WinSW-LICENSE.txt
cp community-server/{manage-windows-service.ps1,windows-service-dashboard.ps1,service-recovery.cs,README.md} "$destination"/
