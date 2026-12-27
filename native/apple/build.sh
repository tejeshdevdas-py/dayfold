#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
build_dir="${1:-$PWD/DerivedData}"
settings=(-project Dayfold.xcodeproj -scheme Dayfold -configuration Release
  -derivedDataPath "$build_dir" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO)

xcodebuild "${settings[@]}" -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' build
xcodebuild "${settings[@]}" -sdk macosx -destination 'platform=macOS' build

ios="$build_dir/Build/Products/Release-iphonesimulator/Dayfold.app"
mac="$build_dir/Build/Products/Release/Dayfold.app/Contents"
test -x "$ios/Dayfold"
test -x "$mac/MacOS/Dayfold"
test -x "$ios/PlugIns/DayfoldWidgets.appex/DayfoldWidgets"
test -x "$mac/PlugIns/DayfoldWidgets.appex/Contents/MacOS/DayfoldWidgets"
for file in "$ios/PlugIns/DayfoldWidgets.appex/Info.plist" "$mac/PlugIns/DayfoldWidgets.appex/Contents/Info.plist"; do
  test "$(plutil -extract NSExtension.NSExtensionPointIdentifier raw "$file")" = com.apple.widgetkit-extension
done
