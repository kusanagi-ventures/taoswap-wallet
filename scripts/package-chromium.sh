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