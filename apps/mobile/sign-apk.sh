#!/bin/bash
# Signs an APK with our own key, in place of the one of Expo's template that everybody has.
# Usage: sign-apk.sh <apk>, with the two GitHub secrets of docs/setup.md, step 11, in the environment.
# Does nothing until both are there.
set -euo pipefail
apk=$1

if [ -z "${ANDROID_SIGNING_KEY:-}" ] && [ -z "${ANDROID_SIGNING_PASSWORD:-}" ]; then
  echo "::notice::This APK has the key of Expo's template, as before. docs/setup.md, step 11, says how to use your own."
  exit 0
fi
if [ -z "${ANDROID_SIGNING_KEY:-}" ] || [ -z "${ANDROID_SIGNING_PASSWORD:-}" ]; then
  echo "::error::Only one of ANDROID_SIGNING_KEY and ANDROID_SIGNING_PASSWORD is set. Add the other one (docs/setup.md, step 11)."
  exit 1
fi

umask 077
folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
if ! printf %s "$ANDROID_SIGNING_KEY" | tr -d '[:space:]' | base64 -d > "$folder/key.p12" 2> /dev/null; then
  echo "::error::ANDROID_SIGNING_KEY isn't the text that step 11 of docs/setup.md puts on the clipboard."
  exit 1
fi
tool="$(ls -d "$ANDROID_HOME"/build-tools/*/ | sort -V | tail -1)apksigner"
"$tool" sign --ks "$folder/key.p12" --ks-type PKCS12 --ks-pass env:ANDROID_SIGNING_PASSWORD "$apk"
echo "Signed with your own key. Its certificate, which is public:"
"$tool" verify --print-certs "$apk" | grep 'SHA-256'
