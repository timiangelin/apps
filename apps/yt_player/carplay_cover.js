'use strict';
// The lights from CarPlay's cover. While CarPlay plays (and MEDIA YOUTUBE does not), the cover the car shows for it
// gives the lights' colour, picked as for a YouTube cover (the main colour, black, white and grey left out).
// Where the cover comes from: CarPlay's own player (MediaPlayer "CarPlayMedia": its COVER_FILE, a JPEG the car keeps
// in a RAM folder) or the car's media screen (HmiMediaState "HMI_CID" coverArt: the picture sent in pieces, or a
// file path). Seen working this way in Cockpit+ (media_tracker.js), on this car. JPEG decoded by jpeg-js (Apache-2.0).
var fs = require('fs');
var decodeJpeg = require('./jpeg_decoder');
var MP = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer', HMS = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
var MAX = 3 * 1024 * 1024;

function bytes(v) {
  if (!v) return null;
  if (Buffer.isBuffer(v)) return v;
  if (v instanceof Uint8Array) return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  if (v instanceof ArrayBuffer) return Buffer.from(v);
  if (Array.isArray(v) && v.length && typeof v[0] === 'number') return Buffer.from(v);
  if (typeof v === 'object' && (v.data || v.bytes)) return bytes(v.data || v.bytes);
  return null;
}
function str(v, d) {
  if (typeof v === 'string') return v.replace(/\0/g, '').trim();
  if (!v || typeof v !== 'object' || (d || 0) > 3) return '';
  if (typeof v.stringValue === 'string') return v.stringValue.replace(/\0/g, '').trim();
  for (var k in v) { var s = str(v[k], (d || 0) + 1); if (s) return s; }
  return '';
}
function isJpeg(b) { return b && b.length > 16 && b[0] === 0xff && b[1] === 0xd8; }

function create(ctx, log, palette) {
  var st = { playing: false, since: 0, pal: null, rgb: null, key: '', note: 'astept CarPlay', src: '' };
  var parts = null, filePending = '';

  function useImage(buf, key, src) {
    if (!buf || !key || key === st.key) return;
    if (!isJpeg(buf)) { st.note = 'coperta nu e JPEG (' + src + ')'; return; }
    try {
      var im = decodeJpeg(buf, { useTArray: true, formatAsRGBA: true, tolerantDecoding: true, maxResolutionInMP: 20 });
      if (!im || !im.width || !im.height) return;
      var pal = palette(Buffer.from(im.data.buffer, im.data.byteOffset, im.data.length), im.width, im.height);
      st.key = key; st.pal = pal; st.rgb = pal[0] || null; st.src = src;
      st.note = 'coperta ' + im.width + 'x' + im.height + ' din ' + src + (st.rgb ? ', rgb ' + st.rgb.join(',') : ', fara culoare: culoarea masinii');
    } catch (e) { st.note = 'coperta nu s-a putut citi: ' + e.message; }
  }
  function useFile(path, src) {
    path = String(path || '').replace(/^file:\/\/(?:localhost)?/i, '').trim();
    if (!path || path.indexOf('..') >= 0 || path.charAt(0) !== '/') return;
    filePending = path;
    var tries = 0;
    (function read() {
      if (filePending !== path) return;
      fs.stat(path, function (e, s) {
        if (e || !s.isFile() || !s.size || s.size > MAX) { if (++tries < 4) setTimeout(read, 700); return; }
        // the car writes the same file name for every song: its size and time tell one cover from the next
        fs.readFile(path, function (e2, b) { if (!e2) useImage(b, path + ':' + s.size + ':' + s.mtimeMs, src); });
      });
    })();
  }
  function onArt(v) {
    if (!v || typeof v !== 'object') return;
    if (v.sink === 1 || v.sink === 2 || v.sink === 'FOND_LEFT' || v.sink === 'FOND_RIGHT') return;   // rear screens
    var chunk = bytes(v.coverArt || v.data || v.image || v.bytes || v.imageData || v.binaryData || v.picture);
    var uri = [v.filePath, v.coverArtUri, v.uri, v.path, v.coverPath, v.artworkUri, v.imageUri].filter(function (x) { return typeof x === 'string' && x.trim(); })[0];
    if ((!chunk || !chunk.length) && uri) { if (st.playing) useFile(uri, 'ecranul media'); return; }
    if (!chunk || !chunk.length) return;
    var total = typeof v.totalSize === 'number' && v.totalSize > 0 ? v.totalSize : chunk.length, off = typeof v.offset === 'number' && v.offset > 0 ? v.offset : 0;
    if (total > MAX) return;
    var id = String(v.coverArtId && (v.coverArtId.value || v.coverArtId) || '') + ':' + String(v.trackId && (v.trackId.value || v.trackId) || '') + ':' + total;
    if (!parts || parts.id !== id || off === 0) parts = { id: id, buf: Buffer.alloc(total), got: 0 };
    chunk.copy(parts.buf, off, 0, Math.min(chunk.length, total - off));
    parts.got += chunk.length;
    if (parts.got >= total) { var b = parts.buf; parts = null; hmiImage(b, 'hmi:' + id); }
  }
  // the media screen shows every source's cover (MEDIA YOUTUBE's too): taken while CarPlay plays, or kept a few
  // seconds for CarPlay's start when the picture comes first
  var lastHmi = null;
  function hmiImage(b, key) {
    if (st.playing) return useImage(b, key, 'ecranul media');
    lastHmi = { b: b, key: key, at: Date.now() };
  }
  function onMeta(v) {
    var list = Array.isArray(v) ? v : (v && Array.isArray(v.metadata) ? v.metadata : []);
    for (var i = 0; i < list.length; i++) {
      var e = list[i]; if (!e || e.key === undefined) continue;
      var k = e.key; if (k && typeof k === 'object') k = k.name !== undefined ? k.name : k.value;
      if (k === 16 || k === 17 || k === 18 || /COVER|ARTWORK/i.test(String(k))) {
        var b = bytes(e.value) || (e.value && typeof e.value === 'object' ? bytes(e.value.byteBufferValue || e.value.binaryValue) : null);
        if (b && isJpeg(b)) return useImage(b, 'meta:' + b.length + ':' + b[b.length - 1] + ':' + b[Math.floor(b.length / 2)], 'CarPlay');
        var p = str(e.value); if (p) return useFile(p, 'CarPlay');
      }
    }
  }
  function onState(v) {
    var s = typeof v === 'string' ? v : JSON.stringify(v || '');
    var on = /STATE_PLAY/.test(s);
    var start = on && !st.playing;
    st.playing = on;
    if (start) { st.since = Date.now(); if (lastHmi && Date.now() - lastHmi.at < 6000) useImage(lastHmi.b, lastHmi.key, 'ecranul media'); lastHmi = null; }
  }

  if (ctx.signals && ctx.signals.proxy) {
    var S = ctx.signals;
    Promise.resolve().then(function () { return S.proxy(MP, 'CarPlayMedia'); }).then(function (p) {
      S.on(p, 'playerState', onState, log); S.on(p, 'currentItemMetadata', onMeta, log);
    }).catch(function (e) { st.note = 'CarPlay: ' + e.message; });
    Promise.resolve().then(function () { return S.proxy(HMS, 'HMI_CID'); }).then(function (p) {
      S.on(p, 'coverArt', onArt, log);
    }).catch(function (e) { st.note = 'ecranul media: ' + e.message; });
  }
  return {
    // the colour while CarPlay plays, null otherwise
    rgb: function () { return st.playing ? st.rgb : null; },
    info: function () { return (st.playing ? 'CarPlay canta' : 'CarPlay oprit') + '   ·   ' + st.note; }
  };
}
module.exports = { create: create };
