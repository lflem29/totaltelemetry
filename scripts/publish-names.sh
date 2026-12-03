#!/usr/bin/env bash
set -euo pipefail
cd packages
sha256sum -c desktop.sha256
sha256sum -c server.sha256
for kind in server desktop; do
  IFS=$'\t' read -r baseline previous checksum product asset tag < <(awk -F '\t' -v app="$kind" '$1 == app { sub(/^[^\t]*\t/, ""); print }' ../scripts/release-names.tsv)
  version=1.4.6
  [[ "$kind" != desktop ]] || version=1.4.41
  latest=false
  if [[ "$kind" == desktop ]]; then latest=true; fi
  expected="$(awk '{print $1}' "$kind.sha256")"
  notes="$kind-release-notes.md"
  cp "../$notes" "$notes"
  printf '\nSHA-256: `%s`\n' "$expected" >> "$notes"
  if ! gh release view "$tag" -R "$GITHUB_REPOSITORY" --json isDraft --jq .isDraft > status; then
    if [[ "$kind" == server ]]; then product='Total Telemetry Community Server'; fi
    gh release create "$tag" "$asset" -R "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --draft --title "$product $version" --notes-file "$notes"
    echo true > status
  fi
  actual="$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" --jq ".[] | select(.tag_name == \"$tag\") | .assets[] | select(.name == \"$asset\") | .digest")"
  [[ "$actual" == "sha256:$expected" ]]
  if [[ "$(cat status)" == true ]]; then
    gh release edit "$tag" -R "$GITHUB_REPOSITORY" --draft=false --latest="$latest"
  fi
done
