#!/bin/sh
# Build the website edition (for GitHub Pages) into ./docs:
# the friends edition, with online tables that connect browsers directly.
set -e
cd "$(dirname "$0")/.."
rm -rf docs
mkdir -p docs
cp -r css js vendor docs/
sed 's#<meta name="tulip-edition" content="release">#<meta name="tulip-edition" content="release">\n<meta name="tulip-online" content="direct">#' release/index.html > docs/index.html
grep -q 'tulip-online' docs/index.html
touch docs/.nojekyll
echo "Built docs/"
