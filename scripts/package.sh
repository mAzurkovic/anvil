#!/bin/sh
# Builds dist/Anvil.zip on a Mac or on Linux.
set -eu

electron=node_modules/electron/dist
app=dist/Anvil.app
resources=$app/Contents/Resources

rm -rf dist
mkdir dist
cp -R "$electron/Electron.app" "$app"
mv "$app/Contents/MacOS/Electron" "$app/Contents/MacOS/Anvil"
rm "$resources/default_app.asar" "$resources/electron.icns"

mkdir "$resources/app"
cp -R out package.json "$resources/app"
cp resources/icon.icns "$electron/LICENSE" "$electron/LICENSES.chromium.html" "$resources"

python3 - "$app/Contents" <<'END'
import json, pathlib, plistlib, sys

def change(plist, **values):
    info = plistlib.loads(plist.read_bytes())
    info.pop('ElectronAsarIntegrity', None)
    info.update(values)
    plist.write_bytes(plistlib.dumps(info))

contents = pathlib.Path(sys.argv[1])
version = json.loads(pathlib.Path('package.json').read_text())['version']
change(
    contents / 'Info.plist',
    CFBundleName='Anvil',
    CFBundleDisplayName='Anvil',
    CFBundleExecutable='Anvil',
    CFBundleIconFile='icon.icns',
    CFBundleIdentifier='io.github.mazurkovic.anvil',
    CFBundleShortVersionString=version,
    CFBundleVersion=version,
)
# Electron does not name the program of its helper apps, and rcodesign needs the name.
for helper in contents.glob('Frameworks/*.app'):
    change(helper / 'Contents/Info.plist', CFBundleExecutable=helper.stem)
END

# A Mac with Apple silicon opens only an app with a signature. This one names no developer.
if [ "$(uname)" = Darwin ]; then
  codesign --force --deep --sign - "$app"
else
  rcodesign sign "$app"
fi
(cd dist && zip -qry Anvil.zip Anvil.app)
