#!/bin/sh
set -eu
cd "$(dirname "$0")"
: "${ANDROID_HOME:?Set ANDROID_HOME to the Android SDK directory}"
: "${KEYSTORE:?Set KEYSTORE to an absolute keystore path}"
: "${PASS:?Set PASS to the keystore password}"
export PATH="$ANDROID_HOME/build-tools/35.0.0:$PATH"
sdk="$ANDROID_HOME/platforms/android-35/android.jar"
mkdir -p build
tmp=$(mktemp -d "$PWD/build/temp.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/classes" "$tmp/dex"
aapt2 compile --dir res -o "$tmp/resources.zip"
aapt2 link -I "$sdk" --java "$tmp/gen" --manifest AndroidManifest.xml -A assets -o "$tmp/raw.apk" "$tmp/resources.zip"
javac --release 8 -encoding UTF-8 -cp "$sdk" -d "$tmp/classes" Main.java Alerts.java "$tmp/gen/app/doonext/preview/R.java"
d8 --min-api 26 --lib "$sdk" --output "$tmp/dex" "$tmp"/classes/app/doonext/preview/*.class
zip -qj "$tmp/raw.apk" "$tmp/dex/classes.dex"
zipalign -f 4 "$tmp/raw.apk" "$tmp/aligned.apk"
apk=build/Doonext-0.4.apk
apksigner sign --ks "$KEYSTORE" --ks-pass env:PASS --out "$apk" "$tmp/aligned.apk"
apksigner verify --verbose "$apk"
zipalign -c 4 "$apk"
