#!/usr/bin/env bash
# Uploads a commit from origin/main to the web server and checks the live site.
# It never runs sudo: "upload" prints the commands that switch the release.
# Setup and steps: "Deploying" in docs/HOSTING-SEO.md.
set -euo pipefail

SITE=https://open-earth.info
PARTS=(index.html robots.txt sitemap.xml manifest.webmanifest assets data src vendor)
STAGE=.local/share/open-earth-deploy # below the home directory on the server

die() {
  echo "deploy: $*" >&2
  exit 1
}

usage() {
  echo "Usage: scripts/deploy.sh upload [commit]   upload a commit (default: origin/main)"
  echo "       scripts/deploy.sh verify            check the live release, remove its upload"
}

# shellcheck disable=SC2029 # the command is meant to be expanded on this side
remote() { ssh -o BatchMode=yes -o ConnectTimeout=10 "$host" "$1"; }

archive() { git -c tar.umask=022 archive --format=tar "$1" "${PARTS[@]}"; }

checksums() {
  local dir
  dir=$(mktemp -d)
  archive "$1" | tar -x -C "$dir"
  (cd "$dir" && find . -type f -print0 | sort -z | xargs -0 sha256sum)
  rm -rf "$dir"
}

# Succeeds if the directory $1 on the server has exactly the files of commit $2.
matches() {
  local sums
  sums=$(checksums "$2")
  remote "cd '$1' && sha256sum -c --quiet - && test \$(find . ! -type d | wc -l) -eq $(wc -l <<<"$sums")" <<<"$sums"
}

switch_command() { # $1: release id, $2: command to run first
  echo "  ssh -t $host 'sudo sh -c \"set -e; $2ln -sfn $root/releases/$1 $root/current.new; mv -T $root/current.new $root/current; readlink $root/current\"'"
}

upload() {
  local commit id home staged live
  git fetch -q origin main
  commit=$(git rev-parse --verify --quiet "${1:-origin/main}^{commit}") || die "unknown commit: $1"
  git merge-base --is-ancestor "$commit" origin/main || die "$commit is not part of origin/main"
  id=$(git rev-parse --short=7 "$commit")
  live=$(basename "$(remote "readlink '$root/current'")")
  [[ $live != "$id" ]] || die "$id is already live"
  if remote "test -e '$root/releases/$id'"; then
    matches "$root/releases/$id" "$commit" || die "release $id on the server differs from the commit"
    echo "Release $id is already on the server. To make it live:"
    switch_command "$id" ""
    return
  fi

  home=$(remote "echo \"\$HOME\"")
  staged=$home/$STAGE/$id
  if ! remote "test -e '$staged'"; then
    echo "Uploading $id ..."
    archive "$commit" | gzip | remote "umask 022; mkdir -p '$home/$STAGE' && mkdir '$staged' && tar -xzf - -C '$staged'"
  fi
  matches "$staged" "$commit" || die "the upload differs from the commit, delete $staged on the server and try again"

  echo "Uploaded and verified. To make $id live, run:"
  switch_command "$id" "test ! -e $root/releases/$id; cp -aT $staged $root/releases/$id; "
  echo "Then run: scripts/deploy.sh verify"
  echo
  echo "Only if something is wrong, go back to $live:"
  switch_command "$live" ""
}

verify() {
  local id commit path type
  id=$(basename "$(remote "readlink '$root/current'")")
  [[ $id =~ ^[0-9a-f]{7,40}$ ]] || die "unexpected release name: $id"
  commit=$(git rev-parse --verify --quiet "$id^{commit}") || die "commit $id is not in this clone, run git fetch"
  matches "$root/current" "$commit" || die "the live release differs from commit $id"
  cmp -s <(curl -fsS "$SITE/") <(git show "$commit:index.html") || die "$SITE/ does not serve index.html of $id"
  # Browsers refuse to run modules with another content type.
  while read -r path; do
    type=$(curl -fsS -o /dev/null -w '%{content_type}' "$SITE/$path") || die "$SITE/$path does not load"
    [[ $type == text/javascript* ]] || die "$path has the content type '$type'"
  done < <(git ls-tree -r --name-only "$commit" -- src vendor | grep -E '\.m?js$')
  remote "rm -rf -- \"\$HOME/$STAGE/$id\""
  echo "$id is live and matches the commit. Please also open $SITE in a browser."
}

cd "$(dirname "$0")/.."
command=${1:-}
[[ $command == upload || $command == verify ]] || { usage; exit 2; }
host=$(git config deploy.host) || die "not configured, run: git config deploy.host <ssh host>"
root=$(git config deploy.root) || die "not configured, run: git config deploy.root <directory with releases/ and current>"
[[ $host =~ ^[A-Za-z0-9][A-Za-z0-9.@_-]*$ ]] || die "invalid deploy.host"
[[ $root =~ ^/[A-Za-z0-9._/-]+$ ]] || die "invalid deploy.root"
"$@"
