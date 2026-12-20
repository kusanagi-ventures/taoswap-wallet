#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION="$(node -p "require('./package.json').version")"
ARCHIVE="taoswap-wallet-v${VERSION}-chrome-web-store.zip"

yarn install --frozen-lockfile
yarn lint
yarn test
yarn build:chromium

rm -f "$ARCHIVE"

(
  cd dist/chromium
  zip -r "../../$ARCHIVE" . \
    -x "*.DS_Store" \
    -x "__MACOSX/*" \
    -x "*.map"
)

echo "Created: $ARCHIVE"

# With SIGNING_KEY, the path of a private key, Chrome also packs the signed .crx that verified uploads require.
if [[ -n "${SIGNING_KEY:-}" ]]; then
  CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
  PACKAGE="${ARCHIVE%.zip}.crx"
  PROFILE="$(mktemp -d)"
  trap 'rm -rf "$PROFILE"' EXIT
  rm -f dist/chromium.crx "$PACKAGE"
  "$CHROME" --pack-extension="$ROOT/dist/chromium" --pack-extension-key="$SIGNING_KEY" \
    --user-data-dir="$PROFILE" --no-message-box
  mv dist/chromium.crx "$PACKAGE"
  echo "Created: $PACKAGE"
fi
