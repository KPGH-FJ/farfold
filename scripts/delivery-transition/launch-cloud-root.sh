#!/bin/bash
set -euo pipefail
umask 077
[[ $(/usr/bin/id -u) == 0 && $# == 4 && $(/usr/bin/stat -f '%u:%Lp' "$0") == 0:555 ]]
source=$1
manifest=$2
request_sha=$3
mode=$4
[[ $source =~ ^/private/tmp/farfold-cloud-publisher[.][A-Za-z0-9]+$ && $manifest =~ ^[a-f0-9]{64}$ && $request_sha =~ ^[a-f0-9]{64}$ ]]
case "$mode" in --run) publisher=publish-cloud-lease.mjs ;; --scope-test) publisher=cloud-publisher-scope-proof.mjs ;; *) exit 2 ;; esac
service=/usr/local/libexec/farfold-delivery-review
node="$service/node"
files=(cloud-publisher-preflight.mjs launch-cloud-root.sh cloud-publisher-scope-proof.mjs cloud-publisher-issuer.mjs publish-cloud-lease.mjs delivery-app-transport.mjs)
stage=$(/usr/bin/mktemp -d /usr/local/libexec/.farfold-replacement.XXXXXXXX)
cleanup() {
  local file
  for file in "${files[@]}" manifest.sha publisher-lease-request.json gh gh-config/hosts.yml gh-config/config.yml; do
    /bin/rm -f -- "$stage/$file"
  done
  [[ ! -d $stage/gh-config ]] || /bin/rmdir "$stage/gh-config"
  /bin/rmdir "$stage"
}
trap cleanup EXIT
for file in "${files[@]}" manifest.sha publisher-lease-request.json; do
  input="$source/$file"
  [[ $file != launch-cloud-root.sh ]] || input="$0"
  /usr/bin/install -o root -g wheel -m 0444 "$input" "$stage/$file"
done
cd "$stage"
printf '%s  manifest.sha\n%s  publisher-lease-request.json\n' "$manifest" "$request_sha" | /usr/bin/shasum -a 256 -c -s
/usr/bin/shasum -a 256 -c -s manifest.sha
/usr/bin/install -o root -g wheel -m 0555 /Users/tw/.local/bin/gh "$stage/gh"
printf '%s  gh\n' '2216d48b34858d5b4b13daad2c9e9c46f8c8952476646e1fb367e864074608e8' | /usr/bin/shasum -a 256 -c -s
/usr/bin/codesign --verify --strict -R='anchor apple generic and certificate leaf[subject.OU] = "VEKTX9H2N7" and identifier "gh"' "$stage/gh"
/bin/mkdir -m 0700 "$stage/gh-config"
/bin/cat > "$stage/gh-config/hosts.yml" <<'PROFILE'
github.com:
    git_protocol: https
    user: KPGH-FJ
    users:
        KPGH-FJ: {}
PROFILE
printf 'version: "1"\n' > "$stage/gh-config/config.yml"
/bin/chmod 0444 "$stage/gh-config/hosts.yml" "$stage/gh-config/config.yml"
/bin/chmod 0555 "$stage/gh-config"
/bin/chmod 0755 "$stage"
/bin/launchctl asuser 501 /usr/bin/sudo -n -H -u '#501' /usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin \
  HOME=/Users/tw GH_CONFIG_DIR="$stage/gh-config" GH_PROMPT_DISABLED=1 GH_NO_UPDATE_NOTIFIER=1 \
  "$node" "$stage/cloud-publisher-preflight.mjs" "$request_sha" "$stage" "$mode"
/usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin "$node" "$stage/$publisher" "$request_sha"
