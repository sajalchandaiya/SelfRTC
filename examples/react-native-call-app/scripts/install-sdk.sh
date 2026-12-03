#!/bin/sh
# Builds the SelfRTC packages from this repo and installs them here as tarballs (the packages
# aren't on npm yet). Run it again after changing the SDK.
set -e
cd "$(dirname "$0")/.."
ROOT=../..
(cd "$ROOT" && npm ci --silent && npx tsc -b protocol sdks/web)
(cd "$ROOT/sdks/react-native" && npm install --silent --no-audit --no-fund && npm run build --silent)
rm -rf vendor && mkdir vendor
(cd "$ROOT" && npm pack --silent -w protocol -w sdks/web --pack-destination examples/react-native-call-app/vendor >/dev/null)
(cd "$ROOT/sdks/react-native" && npm pack --silent --pack-destination ../../examples/react-native-call-app/vendor >/dev/null)
npm install --no-audit --no-fund ./vendor/selfrtc-protocol-0.1.0.tgz ./vendor/selfrtc-client-0.1.0.tgz ./vendor/selfrtc-react-native-0.1.0.tgz
