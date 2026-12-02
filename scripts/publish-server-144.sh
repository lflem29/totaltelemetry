set -euo pipefail
stage=$(mktemp -d /dev/shm/tt-servers-144.XXXXXX)
trap 'rm -rf "$stage"' EXIT
src="$GITHUB_WORKSPACE/community-server"
for file in main.cjs app.js github-updates.cjs; do node --check "$src/$file"; done

build() {
  local repo=$1 tag=$2 product=$3 checksum=$4
  local old="Total-Telemetry-Community-Server${product}-1.4.3-win-x64.zip"
  local asset="Total-Telemetry-Community-Server${product}-1.4.4-win-x64.zip"
  local dir="$stage/${repo##*/}"
  mkdir -p "$dir/resources/app"
  cd "$dir"
  gh release download "$tag" -R "$repo" -p "$old" -O "$asset"
  echo "$checksum  $asset" | sha256sum -c
  unzip -p "$asset" resources/app/package.json > resources/app/package.json
  node - "$product" "$src" <<'NODE'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const [product, src] = process.argv.slice(2);
const tpr = product === '-TPR-Edition';
const path = 'resources/app/package.json';
const manifest = JSON.parse(fs.readFileSync(path,'utf8'));
assert.equal(manifest.version, '1.4.3');
assert.equal(manifest.productName, 'Total Telemetry Community Server' + (tpr ? ' TPR Edition' : ''));
assert.equal(Boolean(manifest.communityDefaults?.key), tpr);
if (!tpr) {
  assert.ok(['', '127.0.0.1'].includes(manifest.communityDefaults.host));
  assert.ok(!manifest.defaultDiscordWebhook && !manifest.defaultTrophyDiscordWebhook);
  const local = JSON.parse(fs.readFileSync(src+'/package.json','utf8'));
  for (const file of ['main.cjs','server.cjs','preload.cjs','app.js','index.html','style.css','github-updates.cjs']) {
    const contents = fs.readFileSync(src+'/'+file,'utf8');
    for (const value of [local.communityDefaults?.key,local.defaultDiscordWebhook,local.defaultTrophyDiscordWebhook]) {
      assert.ok(!value || !contents.includes(value), file+' contains a private preset');
    }
  }
}
manifest.version = '1.4.4';
fs.writeFileSync(path, JSON.stringify(manifest,null,2)+'\n');
NODE
  local files=(main.cjs server.cjs preload.cjs app.js index.html style.css github-updates.cjs)
  for file in "${files[@]}"; do cp "$src/$file" resources/app/; done
  touch resources/app/{main.cjs,server.cjs,preload.cjs,app.js,index.html,style.css,github-updates.cjs,package.json}
  zip -q "$asset" resources/app/{main.cjs,server.cjs,preload.cjs,app.js,index.html,style.css,github-updates.cjs,package.json}
  unzip -tq "$asset"
  for file in "${files[@]}" package.json; do
    unzip -p "$asset" "resources/app/$file" | cmp - "resources/app/$file"
  done
  local executable='Total Telemetry Community Server'
  [[ -z "$product" ]] || executable+=' TPR Edition'
  unzip -Z1 "$asset" | grep -Fx "$executable.exe" >/dev/null
  unzip -Z1 "$asset" | grep -Fx resources/caddy/caddy.exe >/dev/null
  cat > notes.md <<'NOTES'
- The server window grows within the usable display area when startup and update messages need more room.
- Added spacing between the token and download buttons in TPR Updates.
- Discord trophy posts describe a drop from the provisional Gold position as a move when trophies unlock.
NOTES
  printf '\nSHA-256: `%s`\n' "$(sha256sum "$asset" | cut -d ' ' -f 1)" >> notes.md
}
[[ "$GITHUB_REPOSITORY" == 'lflem29/totaltelemetry' ]]
build 'lflem29/totaltelemetry' 'community-server-v1.4.3' '' '18228377061505fc9ef21dcccc08e314e9e64c85ac1c514bcca69bb3cac1ec75'
for edition in "${GITHUB_REPOSITORY##*/}"; do
  cd "$stage/$edition"
  tag=community-server-v1.4.4
  prior=community-server-v1.4.3
  title='Total Telemetry Community Server 1.4.4'
  if [[ "$edition" == totaltelemetrytpr ]]; then
    tag=community-server-tpr-v1.4.4
    prior=community-server-tpr-v1.4.3
    title='Total Telemetry Community Server TPR Edition 1.4.4'
  fi
  repo="lflem29/$edition"
  target=$GITHUB_SHA
  gh release create "$tag" ./*-1.4.4-win-x64.zip -R "$repo" --target "$target" --latest=false --title "$title" --notes-file notes.md
  gh release view "$tag" -R "$repo" --json url,assets --jq '{url,assets:[.assets[]|{name,size,state}]}'
done
