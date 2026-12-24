#!/bin/sh
# builds tools/ytp-player/pot/pot-server.mjs from bgutil-ytdlp-pot-provider's server (after npm ci and the css-tree patch)
set -e
cd "$1"
npx esbuild src/main.ts --bundle --platform=node --format=esm --target=node22 --external:canvas --minify --legal-comments=none \
  --banner:js="$(cat /home/claude/potbuild/banner.js)" --outfile=/home/claude/potbuild/pot-server.mjs
python3 /home/claude/potbuild/post.py "$1"
