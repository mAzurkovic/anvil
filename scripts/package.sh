#!/bin/sh
set -eu

electron=node_modules/electron/dist
app=dist/Anvil.app
plist=$app/Contents/Info.plist
resources=$app/Contents/Resources
version=$(node -p 'require("./package.json").version')

rm -rf dist
mkdir dist
ditto "$electron/Electron.app" "$app"
mv "$app/Contents/MacOS/Electron" "$app/Contents/MacOS/Anvil"
rm "$resources/default_app.asar" "$resources/electron.icns"

mkdir "$resources/app"
cp -R out package.json "$resources/app"
cp resources/icon.icns "$electron/LICENSE" "$electron/LICENSES.chromium.html" "$resources"

for key in CFBundleName CFBundleDisplayName CFBundleExecutable; do
  plutil -replace $key -string Anvil "$plist"
done
plutil -replace CFBundleIconFile -string icon.icns "$plist"
plutil -replace CFBundleIdentifier -string io.github.mazurkovic.anvil "$plist"
plutil -replace CFBundleShortVersionString -string "$version" "$plist"
plutil -replace CFBundleVersion -string "$version" "$plist"
plutil -remove ElectronAsarIntegrity "$plist"

codesign --force --deep --sign - "$app"
ditto -c -k --keepParent "$app" dist/Anvil.zip
