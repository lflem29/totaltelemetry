#!/usr/bin/env bash
set -euo pipefail
cd packages
sha256sum -c desktop.sha256
asset=Total-Telemetry-1.4.48-Setup.exe
tag=v1.4.48
expected=$(awk '{print $1}' desktop.sha256)
notes=desktop-release-notes.md
cp "../$notes" "$notes"
printf '\nSHA-256: `%s`\n' "$expected" >>"$notes"
gh release create "$tag" "$asset" -R "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --title 'Total Telemetry 1.4.48' --notes-file "$notes" --draft
actual=$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" --jq '.[] | select(.tag_name == "v1.4.48") | .assets[] | select(.name == "Total-Telemetry-1.4.48-Setup.exe") | .digest')
[[ "$actual" == "sha256:$expected" ]]
gh release edit "$tag" -R "$GITHUB_REPOSITORY" --draft=false --latest
