#!/bin/sh
# Build the website edition (for GitHub Pages) into ./docs:
# the friends edition, with online tables that connect browsers directly,
# plus what only a website needs (web/): install details, icons, link preview.
set -e
cd "$(dirname "$0")/.."
rm -rf docs
mkdir -p docs
cp -r css js vendor art docs/
cp -r web/img web/manifest.webmanifest docs/
sed '/<meta name="tulip-edition" content="release">/r web/head.html' release/index.html > docs/index.html
grep -q 'tulip-online' docs/index.html
touch docs/.nojekyll
echo "Built docs/"
