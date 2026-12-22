#!/bin/bash
set -eu
mkdir -p public/static
cp node_modules/@misty-step/manaburn/src/{primitives,feedback}.css public/static/
cp node_modules/@misty-step/manaburn/LICENSE public/static/Manaburn-LICENSE.txt
rm -f public/static/field.js
cp -R ../internal/web/static/{fonts,app.css,favicon.svg,dither.svg,grid.svg} public/static/
node_modules/.bin/esbuild client.ts --bundle --format=esm --minify --outfile=public/passkey.js
cp ../LICENSE public/static/LICENSE.txt
# Pages simply open; theme.js alone opts Study and Topics in to a page turn.
sed -i '/^ *@view-transition {.*}$/d' public/static/app.css
