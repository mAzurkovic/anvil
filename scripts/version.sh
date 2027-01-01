#!/bin/sh
# Prints the next version, and whether this commit needs a release.
# With "minor" or "major", each commit that is not released yet needs one.
set -eu

bump=${1:-patch}
latest=$(git tag -l --sort=-v:refname | grep -Ex 'v[0-9]+\.[0-9]+\.[0-9]+' | head -n 1) || true
IFS=. read -r major minor patch <<END
${latest:+${latest#v}}
END
: "${major:=0}" "${minor:=0}" "${patch:=0}"

case $bump in
  major) version=$((major + 1)).0.0 ;;
  minor) version=$major.$((minor + 1)).0 ;;
  patch) version=$major.$minor.$((patch + 1)) ;;
  *) echo "Unknown type of version: $bump" >&2; exit 1 ;;
esac

release=true
if [ -n "$latest" ]; then
  if ! git merge-base --is-ancestor "$latest" HEAD || [ "$(git rev-parse "$latest^{commit}")" = "$(git rev-parse HEAD)" ]; then
    release=false
  elif [ "$bump" = patch ] && git diff --quiet "$latest" HEAD -- \
    src resources scripts/package.sh package.json package-lock.json electron.vite.config.ts; then
    release=false
  fi
fi

echo "version=$version"
echo "release=$release"
