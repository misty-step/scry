#!/bin/bash
set -eu
mkdir -p public/static
rm -f public/static/field.js
cp -R ../internal/web/static/{fonts,app.css,favicon.svg,dither.svg,grid.svg,Manaburn-LICENSE.txt} public/static/
node_modules/.bin/esbuild client.ts --bundle --format=esm --minify --outfile=public/passkey.js
cp ../LICENSE public/static/LICENSE.txt
