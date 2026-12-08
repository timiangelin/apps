'use strict';
/**
 * audio_test.js - plays the ytp-player test sound through the BMW media player
 * (de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer, instance OapGenericMedia):
 * playFile(path, languageCode). Reports every step, the player state and errors as lines for the screen.
 */
var IFACE = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
var INSTANCE = 'OapGenericMedia';
var AM = 'org.genivi.am.commandinterface.CommandControl';

function short(v) {
  var t;
  try { t = JSON.stringify(v); } catch (e) { t = String(v); }
  return t && t.length > 400 ? t.slice(0, 400) + '..' : t;
}

function create(ctx) {
  var px = null, lines = [], files = ['/dev/shm/ytp-test.mp3', '/dev/shm/ytp-test.flac'], next = 0, busy = false;
  var state = '-', path = '-', err = '-', conns = '-';
  // the audio manager's main connections (source -> sink): shows which source plays now, e.g. CarPlay's
  if (ctx.signals && ctx.signals.proxy) {
    ctx.signals.proxy(AM, '1').then(function (p) {
      try { ctx.signals.on(p, 'listOfMainConnections', function (v) { conns = short(v); add('conexiuni: ' + conns); }, ctx.log); }
      catch (e) { conns = 'eroare ' + e.message; }
    }).catch(function (e) { conns = 'indisponibil: ' + (e && e.message || e); });
  }
  function add(s) { lines.push(new Date().toISOString().slice(11, 19) + ' ' + s); if (lines.length > 12) lines.shift(); ctx.log.info('AUDIO ' + s); }

  function getProxy() {
    if (px) return Promise.resolve(px);
    if (!ctx.signals || !ctx.signals.proxy) return Promise.reject(new Error('signals.proxy lipsa'));
    add('proxy ' + INSTANCE + '...');
    return ctx.signals.proxy(IFACE, INSTANCE).then(function (p) {
      px = p;
      add('proxy OK');
      try { ctx.signals.on(p, 'playerState', function (v) { state = short(v); }, ctx.log); } catch (e) { add('playerState: ' + e.message); }
      try { ctx.signals.on(p, 'currentItemPath', function (v) { path = short(v); }, ctx.log); } catch (e) { /* */ }
      try { ctx.signals.on(p, 'playbackErrorEvent', function (v) { err = short(v); add('playbackError ' + err); }, ctx.log); } catch (e) { /* */ }
      try { ctx.signals.onAvailable(p, function (a) { add('player ' + (a ? 'disponibil' : 'indisponibil')); }); } catch (e) { /* */ }
      return p;
    });
  }

  function play() {
    if (busy) return;
    busy = true;
    var f = files[next % files.length]; next++;
    getProxy().then(function (p) {
      add('playFile ' + f);
      // languageCode: the type's first value is tried as a number, then as a struct
      return ctx.signals.call(p, 'playFile', { path: f, languageCode: 0 }, 6000).catch(function (e) {
        add('incercare 1: ' + (e && e.message || e));
        return ctx.signals.call(p, 'playFile', { path: f, languageCode: { languageCode: 0 } }, 6000);
      });
    }).then(function (r) {
      add('raspuns: ' + short(r));
    }).catch(function (e) {
      add('eroare: ' + (e && e.message || e));
    }).then(function () { busy = false; });
  }

  return {
    play: play,
    lines: function () {
      return ['Stare player: ' + state, 'Fisier curent: ' + path, 'Ultima eroare player: ' + err, 'Conexiuni audio: ' + conns].concat(lines);
    }
  };
}

module.exports = { create: create };
