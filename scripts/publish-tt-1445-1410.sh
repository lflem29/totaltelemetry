#!/usr/bin/env bash
set -euo pipefail
cd packages
sha256sum -c desktop.sha256 server.sha256
for kind in server desktop; do
  IFS=$'\t' read -r baseline previous checksum product asset tag < <(awk -F '\t' -v app="$kind" '$1 == app { sub(/^[^\t]*\t/, ""); print }' ../scripts/release-names.tsv)
  version=${tag##*v}
  expected=$(awk '{print $1}' "$kind.sha256")
  notes="$kind-release-notes.md"
  cp "../$notes" "$notes"
  printf '\nSHA-256: `%s`\n' "$expected" >>"$notes"
  if gh release view "$tag" -R "$GITHUB_REPOSITORY" --json isDraft --jq .isDraft >status; then
    [[ $(cat status) == true ]]
    gh release edit "$tag" -R "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --notes-file "$notes"
    gh release upload "$tag" "$asset" -R "$GITHUB_REPOSITORY"
  else
    gh release create "$tag" "$asset" -R "$GITHUB_REPOSITORY" --target "$GITHUB_SHA" --title "$product $version" --notes-file "$notes" --draft
  fi
  actual=$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=100" --jq ".[] | select(.tag_name == \"$tag\") | .assets[] | select(.name == \"$asset\") | .digest")
  [[ "$actual" == "sha256:$expected" ]]
done
gh release edit community-server-v1.4.10 -R "$GITHUB_REPOSITORY" --draft=false --latest=false
gh release edit v1.4.45 -R "$GITHUB_REPOSITORY" --draft=false --latest
