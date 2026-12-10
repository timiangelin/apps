'use strict';
/**
 * audio_test.js - plays the ytp-player test sound through the BMW media player.
 * Order (as the car's audio stack wants it):
 *   1. audio manager (org.genivi.am.commandinterface.CommandControl, instance 1):
 *      connect(sourceID = the OapGenericMedia player's source, sinkID = the speakers) -> mainConnectionID
 *   2. MediaPlayer (instance OapGenericMedia): playFile(path, languageCode)
 * Source / sink: the constants the ytp-probe report found (RT_CONST SOURCE_ID / SINK_ID), else by name from
 * getListMainSources / getListMainSinks, else the sink of a connection already playing.
 * Every step, the player state and the audio manager's connections are reported as lines for the screen.
 */
var fs = require('fs');
var catalog = require('./catalog');
var IFACE = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
var INSTANCE = 'OapGenericMedia';
var AM = 'org.genivi.am.commandinterface.CommandControl';
var LANG_UND = 0x756E64;

function short(v, n) {
  var t;
  try { t = JSON.stringify(v); } catch (e) { t = String(v); }
  n = n || 400;
  return t && t.length > n ? t.slice(0, n) + '..' : t;
}

function num(s) {
  if (typeof s === 'number') return s;
  var m = /^\s*(0x[0-9a-f]+|\d+)\s*$/i.exec(String(s || ''));
  return m ? parseInt(m[1], m[1].indexOf('x') > 0 ? 16 : 10) : null;
}

// the first array inside a method's answer (listMainSources, listMainSinks, ...)
function arr(r) {
  if (Array.isArray(r)) return r;
  if (r && typeof r === 'object') for (var k in r) if (Array.isArray(r[k])) return r[k];
  return [];
}

// SOURCE_ID / SINK_ID as the ytp-probe report found them in RideTube's code
function probeConsts() {
  var out = {};
  try {
    var t = fs.readFileSync('/run/ytp-probe/status.txt', 'utf8');
    var re = /RT_CONST (SOURCE_ID|SINK_ID)\s*=\s*([^\s;,]+)/g, m;
    while ((m = re.exec(t))) if (out[m[1]] == null && num(m[2]) != null) out[m[1]] = num(m[2]);
  } catch (e) { /* */ }
  return out;
}

function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// resolves once the proxy's provider answers (a fresh proxy is "unavailable" for a moment), at most ms
function waitAvailable(ctx, p, ms) {
  if (p.isAvailable && p.isAvailable()) return Promise.resolve(true);
  return new Promise(function (res) {
    var done = false;
    function fin(a) { if (!done) { done = true; res(a); } }
    try { ctx.signals.onAvailable(p, function (a) { if (a) fin(true); }); } catch (e) { /* */ }
    setTimeout(function () { fin(!!(p.isAvailable && p.isAvailable())); }, ms);
  });
}

function create(ctx) {
  var px = null, am = null, lines = [], files = ['/dev/shm/ytp-test.mp3', '/dev/shm/ytp-test.flac'], next = 0, busy = false;
  var onKey = null, onItem = null;
  var muted = null, cur = null, playedMs = 0, lastT = 0;
  var state = '-', path = '-', err = '-', conns = [], connsTxt = '-', sources = [], sinks = [];
  function add(s) { lines.push(new Date().toISOString().slice(11, 19) + ' ' + s); if (lines.length > 30) lines.shift(); ctx.log.info('AUDIO ' + s); }

  function getAm() {
    if (am) return Promise.resolve(am);
    if (!ctx.signals || !ctx.signals.proxy) return Promise.reject(new Error('signals.proxy lipsa'));
    return ctx.signals.proxy(AM, '1').then(function (p) {
      return waitAvailable(ctx, p, 8000).then(function () { return p; });
    }).then(function (p) {
      am = p;
      try {
        ctx.signals.on(p, 'listOfMainConnections', function (v) {
          conns = Array.isArray(v) ? v : arr(v);
          connsTxt = conns.map(function (c) { return c.mainConnectionID + ': ' + c.sourceID + '->' + c.sinkID + ' ' + String(c.connectionState || '').replace('CS_', ''); }).join(' | ') || '(niciuna)';
        }, ctx.log);
      } catch (e) { connsTxt = 'eroare ' + e.message; }
      return p;
    });
  }

  function loadLists() {
    return getAm().then(function (p) {
      return ctx.signals.call(p, 'getListMainSources', {}, 4000).then(function (r) {
        sources = arr(r);
        add('surse (' + sources.length + '): ' + sources.map(function (s) { return s.sourceID + '=' + s.name; }).join(' ').slice(0, 600));
      }).catch(function (e) { add('getListMainSources: ' + (e && e.message || e)); }).then(function () {
        return ctx.signals.call(p, 'getListMainSinks', {}, 4000);
      }).then(function (r) {
        if (!r) return;
        sinks = arr(r);
        add('difuzoare (' + sinks.length + '): ' + sinks.map(function (s) { return s.sinkID + '=' + s.name; }).join(' ').slice(0, 600));
      }).catch(function (e) { add('getListMainSinks: ' + (e && e.message || e)); });
    });
  }

  // which source / sink to connect
  function pick() {
    var k = probeConsts(), src = k.SOURCE_ID, sink = k.SINK_ID, why = [];
    if (src != null) why.push('sursa din RideTube');
    if (src == null) {
      var s = sources.filter(function (x) { return /OapGenericMedia/i.test(x.name); })[0] ||
              sources.filter(function (x) { return /oap/i.test(x.name) && /media/i.test(x.name); })[0];
      if (s) { src = s.sourceID; why.push('sursa dupa nume ' + s.name); }
    }
    if (sink != null) why.push('difuzoare din RideTube');
    if (sink == null) {
      var d = sinks.filter(function (x) { return /main|speaker|amp|cabin|front/i.test(x.name); })[0];
      if (d) { sink = d.sinkID; why.push('difuzoare dupa nume ' + d.name); }
      else if (conns.length) { sink = conns[0].sinkID; why.push('difuzoare din conexiunea ' + conns[0].mainConnectionID); }
    }
    return { src: src, sink: sink, why: why.join(', ') };
  }

  function getProxy() {
    if (px) return Promise.resolve(px);
    if (!ctx.signals || !ctx.signals.proxy) return Promise.reject(new Error('signals.proxy lipsa'));
    return ctx.signals.proxy(IFACE, INSTANCE).then(function (p) {
      px = p;
      try { ctx.signals.on(p, 'playerState', function (v) { tick(); state = short(v); }, ctx.log); } catch (e) { add('playerState: ' + e.message); }
      try { ctx.signals.on(p, 'currentItemPath', function (v) { var n = short(v); if (n !== path) add('fisier player: ' + n.slice(0, 120)); path = n; if (onItem) onItem(v); }, ctx.log); } catch (e) { /* */ }
      try { ctx.signals.on(p, 'currentItemMetadata', function (v) { add('metadata player: ' + short(v, 300)); }, ctx.log); } catch (e) { /* */ }
      // the steering wheel / iDrive media keys arrive here when our source plays
      try { ctx.signals.on(p, 'buttonEventForward', function (v) { add('buton volan: ' + short(v, 120)); if (onKey) onKey(v); }, ctx.log); } catch (e) { add('buttonEventForward: ' + e.message); }
      try { ctx.signals.on(p, 'playbackErrorEvent', function (v) { err = short(v); add('playbackError ' + err); }, ctx.log); } catch (e) { /* */ }
      try { ctx.signals.onAvailable(p, function (a) { add('player ' + (a ? 'disponibil' : 'INDISPONIBIL')); }); } catch (e) { /* */ }
      return p;
    }).then(function (p) {
      return waitAvailable(ctx, p, 8000).then(function (a) { if (!a) add('player tot indisponibil dupa 8 s'); return p; });
    });
  }

  function connect() {
    var c = pick();
    add('ales: sursa ' + c.src + ' -> difuzoare ' + c.sink + ' (' + (c.why || 'nimic gasit') + ')');
    if (c.src == null || c.sink == null) return Promise.resolve(null);
    var have = conns.filter(function (x) { return x.sourceID === c.src; })[0];
    if (have) { add('deja conectat: conexiunea ' + have.mainConnectionID); return Promise.resolve(have.mainConnectionID); }
    return getAm().then(function (p) {
      add('connect(' + c.src + ', ' + c.sink + ')');
      return ctx.signals.call(p, 'connect', { sourceID: c.src, sinkID: c.sink }, 5000);
    }).then(function (r) {
      add('connect raspuns: ' + short(r, 200));
      return new Promise(function (res) { setTimeout(function () { res(r && r.mainConnectionID); }, 400); });
    }).catch(function (e) { add('connect eroare: ' + (e && e.message || e)); return null; });
  }

  // the places ytp-player copied the test sound to (the BMW player may read only some), mp3 and flac
  function candidates() {
    var c = [];
    try { c = JSON.parse(fs.readFileSync('/run/ytp-player/status.json', 'utf8')).copies || []; } catch (e) { /* */ }
    if (!c.length) c = ['/run/ytp-media/ytp-test.wav', '/run/jap-ridetube-media/ytp-test.wav'];
    // the media engine sees only tmpfs mounts on /run (/run/ytp-media), not /dev/shm: those first
    return c.filter(function (x) { return x.indexOf('/run/') === 0; }).concat(c.filter(function (x) { return x.indexOf('/run/') !== 0; }));
  }


  // one file: playFile, then 3 s to see PLAY or ITEM_UNPLAYABLE
  function tryOne(p, f) {
    var errBefore = err;
    add('playFile ' + f);
    // languageCode: 'und' (undetermined) as 3 ASCII bytes, 0x756E64 = 7695972, as RideTube passes it
    return ctx.signals.call(p, 'playFile', { path: f, languageCode: LANG_UND }, 6000).then(function (r) {
      add('  raspuns ' + short(r, 80));
      // return as soon as the player plays this very file (so a seek right after lands early), at most 3 s
      var name = f.split('/').pop(), t0 = Date.now();
      return new Promise(function (res) {
        (function poll() {
          if ((/STATE_PLAY/.test(state) && path.indexOf(name) >= 0) || err !== errBefore || Date.now() - t0 > 3000) return res();
          setTimeout(poll, 100);
        })();
      });
    }).then(function () {
      var playing = /PLAY(?!ER)|PLAYING|STATE_PLAY/.test(state) && !/STOP|PAUSE/.test(state);
      var unplayable = err !== errBefore && /UNPLAYABLE|ERROR/i.test(err);
      add('  -> ' + state + (unplayable ? ' / ' + err : ''));
      return playing ? 'play' : (unplayable ? 'bad' : 'unknown');
    }).catch(function (e) { add('  eroare: ' + (e && e.message || e)); return 'bad'; });
  }

  // as RideTube does just before playFile: a playlist with the item's title / artist, then COMPLETE_PLAYLIST
  // (the item's shape is a guess until ytp-probe shows RideTube's item(); errors are shown, the test goes on)
  function playlist(p, meta) {
    meta = meta || { id: 'test', title: 'Test sunet', artist: 'YT Player' };
    var list = [catalog.playlistItem(0, meta.id, meta.title, meta.artist)].concat((meta.next || []).map(function (x, i) { return catalog.playlistItem(i + 1, x.id, x.title, x.artist); }));
    return ctx.signals.call(p, 'createPlaylist', { newPlaylist: list }, 4000).then(function (r) {
      add('  createPlaylist ' + short(r, 120));
    }).catch(function (e) { add('  createPlaylist eroare: ' + (e && e.message || e)); }).then(function () {
      return ctx.signals.call(p, 'setCombiListMode', { combiListMode: 'COMPLETE_PLAYLIST' }, 4000);
    }).then(function (r) {
      if (r && r.EntError !== 'OK') add('  setCombiListMode ' + short(r, 120));
    }).catch(function (e) { add('  setCombiListMode eroare: ' + (e && e.message || e)); });
  }

  function play() {
    if (busy) return;
    busy = true;
    err = '-';
    var list = candidates();
    var first = !sources.length && !sinks.length ? loadLists() : Promise.resolve();
    first.then(connect).then(getProxy).then(function (p) {
      return playlist(p).then(function () { return p; });
    }).then(function (p) {
      var i = 0;
      function step() {
        if (i >= list.length) { add('niciun fisier nu a pornit'); return; }
        var f = list[i++];
        return tryOne(p, f).then(function (res) {
          if (res === 'play') { add('MERGE: ' + f + ' - asculta sunetul'); return; }
          if (res === 'unknown') {
            // accepted, no error: give it 6 s more before the next file
            return wait(6000).then(function () {
              add('  dupa 9 s: ' + state + ' / fisier ' + path);
              if (/STATE_PLAY/.test(state)) { add('MERGE: ' + f); return; }
              return step();
            });
          }
          return step();
        });
      }
      return step();
    }).catch(function (e) {
      add('eroare: ' + (e && e.message || e));
    }).then(function () { busy = false; });
  }

  try { catalog.buttonEvent('PAUSE'); catalog.playlistItem(0, 'x', 'x', 'x'); } catch (e) { /* notes only */ }
  // show the connections from the start
  getAm().catch(function (e) { connsTxt = 'indisponibil: ' + (e && e.message || e); });

  // a fetched YouTube file: connect, playlist (title / artist on the car's screens), then playFile
  function tick() { var t = Date.now(); if (/STATE_PLAY/.test(state) && !muted && lastT) playedMs += t - lastT; lastT = t; }
  setInterval(tick, 500);
  function playPath(f, meta, keepTime) {
    if (busy) return Promise.resolve('busy');
    busy = true; err = '-'; muted = null; cur = { f: f, meta: meta }; if (!keepTime) playedMs = 0;
    var first = !sources.length && !sinks.length ? loadLists() : Promise.resolve();
    return first.then(connect).then(getProxy).then(function (p) {
      return playlist(p, meta).then(function () { return p; });
    }).then(function (p) {
      add('YouTube: ' + ((meta && meta.title) || f));
      return tryOne(p, f).then(function (res) {
        add(res === 'bad' ? 'YouTube: playerul nu poate reda fisierul (' + f.split('.').pop() + ')' : 'YouTube: ' + state);
        return res;
      });
    }).catch(function (e) { add('eroare: ' + (e && e.message || e)); return 'bad'; }).then(function (r) { busy = false; return r; });
  }

  // pause / play through the player's button event (its arguments come from the catalog)
  // pause / play: 1) the player's button, 2) playback speed 0 / normal, 3) last resort: cut / restore the audio
  // connection (the sound stops, the player keeps its place). Each step is checked on the player state.
  function sendKey(p, action) {
    var down = catalog.buttonEvent(action, 'press'), up = catalog.buttonEvent(action, 'release');
    if (!up) return Promise.resolve();
    var first = down && JSON.stringify(down) !== JSON.stringify(up) ? ctx.signals.call(p, 'sendButtonEvent', down, 4000) : Promise.resolve();
    return first.then(function () { return wait(120); }).then(function () { return ctx.signals.call(p, 'sendButtonEvent', up, 4000); })
      .catch(function (e) { add(action + ' buton eroare: ' + (e && e.message || e)); });
  }
  function changed(before) { return wait(1200).then(function () { return state !== before; }); }
  function button(action) {
    var pause = action === 'PAUSE', before = state;
    if (pause) {
      return getProxy().then(function (p) { return sendKey(p, action); }).then(function () { return changed(before); }).then(function (ok) {
        if (ok && /PAUSE|STOP/.test(state)) { add('PAUSE: buton OK (' + state + ')'); return 'button'; }
        // the player ignores its key: cut our source's sound (the player keeps running)
        var c = conns.filter(function (x) { return x.sourceID === 1046; })[0] || conns.filter(function (x) { return x.sinkID === 1024; })[0];
        if (!c) { add('PAUSE: nu gasesc conexiunea'); return null; }
        return getAm().then(function (am) { return ctx.signals.call(am, 'disconnect', { mainConnectionID: c.mainConnectionID }, 5000); })
          .then(function (r) { muted = { src: c.sourceID, sink: c.sinkID, at: playedMs }; add('PAUSE: sunet oprit (' + short(r, 40) + ')'); return 'mute'; });
      }).catch(function (e) { add('PAUSE eroare: ' + (e && e.message || e)); return null; });
    }
    // PLAY: cutting the sound stops the player, so play the file again (playPath connects) and seek to where it was
    var at = muted ? muted.at : playedMs;
    muted = null;
    if (!cur) { add('PLAY: nu am ce relua'); return Promise.resolve(null); }
    if (!fs.existsSync(cur.f)) { add('PLAY: fisierul nu mai e, il descarc din nou'); return Promise.resolve('refetch'); }
    return Promise.resolve().then(function () {
      add('PLAY: reiau piesa de la ' + Math.round(at / 1000) + ' s');
      return playPath(cur.f, cur.meta, true).then(function () {
        var ta = catalog.timeArg(at);
        if (!ta || at < 3000) return;
        return getProxy().then(function (p) { return ctx.signals.call(p, 'setTime', ta, 4000); })
          .then(function (r) { add('setTime ' + short(r, 40)); }).catch(function (e) { add('setTime eroare: ' + (e && e.message || e)); });
      });
    }).catch(function (e) { add('PLAY eroare: ' + (e && e.message || e)); return null; });
  }
  // to a place in the song (resume after a restart of the car); the played time follows
  function seek(ms) {
    var ta = catalog.timeArg(ms);
    if (!ta) return Promise.resolve(null);
    return getProxy().then(function (p) { return ctx.signals.call(p, 'setTime', ta, 4000); })
      .then(function (r) { playedMs = ms; add('setTime ' + Math.round(ms / 1000) + ' s ' + short(r, 30)); return r; })
      .catch(function (e) { add('setTime eroare: ' + (e && e.message || e)); return null; });
  }
  function isMuted() { return !!muted; }
  // our song is what the car plays now (our connection to the speakers is up, or we paused it ourselves);
  // false while the radio, a phone or USB has the speakers. Unknown (no list yet): true.
  function ownsAudio() {
    if (muted) return true;
    if (!conns || !conns.length) return true;
    return conns.some(function (c) { return c.sourceID === 1046 && !/DISCONNECT/.test(String(c.connectionState || '')); });
  }

  return {
    log: function (t) { add(t); },
    play: play,
    playPath: playPath,
    seek: seek,
    button: button,
    onItem: function (fn) { onItem = fn; },
    onKey: function (fn) { onKey = fn; getProxy().catch(function () {}); },
    isMuted: isMuted,
    ownsAudio: ownsAudio,
    position: function () { tick(); return muted ? muted.at : playedMs; },   // up to this moment (the beat effect)
    state: function () { return state; },
    catalogNotes: catalog.notes,
    lines: function () {
      return ['Stare player: ' + state, 'Fisier curent: ' + path, 'Ultima eroare player: ' + err, 'Conexiuni audio: ' + connsTxt].concat(lines);
    }
  };
}

module.exports = { create: create };
