#!/bin/sh

fail() {
  echo "$1" >&2
  exit 1
}

check_closed() {
  if pgrep -a -f "^$app/Contents/MacOS/Anvil" > /dev/null; then
    fail 'Anvil is open. Quit Anvil and run the command again.'
  fi
}

clean_up() {
  if [ -e "$work/old.app" ] && [ ! -e "$app" ]; then
    mv "$work/old.app" "$app" || return
  fi
  rm -rf "$work"
}

main() {
  apps=${ANVIL_APPS_DIR:-/Applications}
  app=$apps/Anvil.app
  url=${ANVIL_ZIP_URL:-https://github.com/mAzurkovic/anvil/releases/latest/download/Anvil.zip}

  [ "$(sysctl -n hw.optional.arm64 2> /dev/null)" = 1 ] || fail 'Anvil needs a Mac with Apple silicon.'
  [ "$(sw_vers -productVersion | cut -d . -f 1)" -ge 13 ] || fail 'Anvil needs macOS 13 or later.'
  check_closed

  work=$(mktemp -d "$apps/.anvil.XXXXXX" 2> /dev/null) || fail "You cannot write to $apps."
  trap clean_up EXIT
  trap 'exit 1' HUP INT TERM

  echo 'Downloading Anvil.'
  status=$(curl -fsSL -w '%{http_code}' -o "$work/Anvil.zip" "$url") || {
    [ "$status" = 404 ] && fail 'There is no release of Anvil.'
    fail 'The download failed.'
  }
  new=$work/new/Anvil.app
  ditto -x -k "$work/Anvil.zip" "$work/new" &&
    version=$(plutil -extract CFBundleShortVersionString raw "$new/Contents/Info.plist") ||
    fail 'The download failed. The file is not complete.'

  check_closed
  if [ -e "$app" ]; then
    mv "$app" "$work/old.app" || fail "You cannot replace $app."
  fi
  mv "$new" "$app" || fail "You cannot write to $apps."
  echo "Installed Anvil $version in $apps."
}

main
