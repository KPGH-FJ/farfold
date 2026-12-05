#!/bin/bash
set -euo pipefail
umask 077

if [[ $# != 2 || ! $1 =~ ^[a-f0-9]{40}$ || ! $2 =~ ^[1-9][0-9]*$ ]]; then
  printf '%s\n' 'Use delivery-review-preflight-macos.sh VERIFIED_MAIN PR_NUMBER.' >&2
  exit 1
fi

source_dir=$(cd -- "$(/usr/bin/dirname -- "${BASH_SOURCE[0]}")" && /bin/pwd -P)
profile="$source_dir/delivery-review-preflight-macos.sb"
node=/usr/local/libexec/farfold-delivery-review/node
if [[ ! -x /usr/bin/sandbox-exec || ! -x $node || ! -f $profile || -L $profile ]]; then
  printf '%s\n' 'The registered Mac preflight requires the trusted sandbox profile and installed Node.' >&2
  exit 1
fi

scratch=$(/usr/bin/mktemp -d /private/tmp/farfold-preflight.XXXXXXXX)
trap '/bin/rm -rf -- "$scratch"' EXIT
cd -- "$scratch"
git_program=$(/usr/bin/env -i PATH=/usr/bin:/bin HOME="$scratch" /usr/bin/xcrun --find git)
if [[ $git_program != /* || ! -x $git_program ]]; then
  printf '%s\n' 'Could not resolve the registered Mac Git executable.' >&2
  exit 1
fi

# Candidate Git objects, the GitHub diff and every child process stay inside
# this boundary. The caller supplies these launcher files from verified main.
/usr/bin/env -i PATH=/usr/bin:/bin HOME="$scratch" TMPDIR="$scratch" \
  /usr/bin/sandbox-exec -D "RUNROOT=$scratch" -f "$profile" \
  /bin/bash -euo pipefail -s -- "$scratch" "$1" "$2" "$node" "$git_program" <<'PREFLIGHT'
scratch=$1
verified_main=$2
pr_number=$3
node=$4
git_program=$5

review_git() {
  GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 \
    "$git_program" --no-replace-objects -c credential.helper= "$@"
}

review_git init --bare --quiet --template= "$scratch/objects.git"
cd "$scratch/objects.git"
review_git fetch --quiet --depth=1 --no-tags --no-recurse-submodules https://github.com/KPGH-FJ/farfold.git \
  refs/heads/main:refs/heads/main "refs/pull/$pr_number/head:refs/heads/candidate"
if [[ "$(review_git rev-parse refs/heads/main)" != "$verified_main" ]]; then
  printf '%s\n' 'Protected main moved. Verify its new commit before continuing.' >&2
  exit 1
fi
review_git cat-file blob "${verified_main}:scripts/delivery-review-preflight.mjs" > "$scratch/preflight.mjs"
exec "$node" "$scratch/preflight.mjs" "$pr_number" "$verified_main"
PREFLIGHT
