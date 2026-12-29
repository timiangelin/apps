# PO token generator for YT Player video

- `pot-server.mjs.txt`: the HTTP server of [bgutil-ytdlp-pot-provider](https://github.com/Brainicism/bgutil-ytdlp-pot-provider)
  2.0.2 (commit 26475e9), GPL-3.0 (see pot-LICENSE-GPL-3.0.txt), bundled with esbuild into one
  file for the car's node 22. Changes: names resolved through mgu-uplink's DNS servers (banner), jsdom's default
  stylesheet inlined, its sync XMLHttpRequest worker left out, css-tree's JSON loaded by import. Build: scripts/pot-build.
- `getpot_bgutil.py.txt`, `getpot_bgutil_http.py.txt`: the provider's yt-dlp plugin (HTTP only), token time-out raised to 90 s.

ytp-player starts the server on 127.0.0.1:4416 as the app's uid; the worker finds the plugin on PYTHONPATH.

The Store copies a tool's top-level files only, hence the .txt names; ytp-player copies them to /run/ytp-player/pot.
