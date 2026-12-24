# PO token generator for YT Player video

- `pot-server.mjs`: the HTTP server of [bgutil-ytdlp-pot-provider](https://github.com/Brainicism/bgutil-ytdlp-pot-provider)
  2.0.2 (commit 26475e9), GPL-3.0 (see LICENSE-bgutil-GPL-3.0), bundled with esbuild into one
  file for the car's node 22. Changes: names resolved through mgu-uplink's DNS servers (banner), jsdom's default
  stylesheet inlined, its sync XMLHttpRequest worker left out, css-tree's JSON loaded by import. Build: ../pot-build.
- `yt_dlp_plugins/`: the provider's yt-dlp plugin (HTTP only), token time-out raised to 90 s.

ytp-player starts the server on 127.0.0.1:4416 as the app's uid; the worker finds the plugin on PYTHONPATH.
