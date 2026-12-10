'use strict';
/**
 * catalog.js - reads the unit's SOME/IP interface catalog (/etc/oap/someip/someip-interfaces.json) to build
 * method arguments whose exact shape this firmware decides: a MediaPlayer playlist item (createPlaylist) and
 * a button event (sendButtonEvent: pause / play / next). Tolerant of the catalog's layout; every guess is
 * reported in notes() so the diagnostic page shows what was used.
 */
var fs = require('fs');
var FILE = '/etc/oap/someip/someip-interfaces.json';
var MP = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';

var db = null, err = null, notes = [];
function load() {
  if (db || err) return db;
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { err = e.message; notes.push('catalog: ' + e.message); }
  return db;
}

function list(x) { return Array.isArray(x) ? x : Object.keys(x || {}).map(function (k) { return Object.assign({ name: k }, x[k]); }); }

function dtype(name) {
  var T = (load() || {}).datatypes || {};
  if (!name) return null;
  if (T[name]) return T[name];
  var last = name.split('.').pop();
  var k = Object.keys(T).filter(function (x) { return x.split('.').pop() === last; })[0];
  return k ? T[k] : null;
}

// the struct's members: the first array (or map) of entries that have a name
function members(t) {
  if (!t || typeof t !== 'object' || t.type === 'enum') return [];
  var keys = ['members', 'fields', 'elements', 'struct', 'items'];
  for (var i = 0; i < keys.length; i++) if (t[keys[i]]) { var l = list(t[keys[i]]); if (l.length && l[0].name) return l; }
  for (var k in t) if (Array.isArray(t[k]) && t[k].length && t[k][0] && t[k][0].name && (t[k][0].dataRef || t[k][0].type)) return t[k];
  return [];
}

// an enumeration's value names
function enumNames(t) {
  if (!t || typeof t !== 'object') return [];
  if (t.type === 'enum' && t.items && typeof t.items === 'object' && !Array.isArray(t.items)) return Object.keys(t.items);
  var keys = ['enumerators', 'values', 'enumeration', 'enum', 'literals'];
  for (var i = 0; i < keys.length; i++) {
    var v = t[keys[i]];
    if (Array.isArray(v)) return v.map(function (e) { return typeof e === 'string' ? e : (e.name || e.key); }).filter(Boolean);
    if (v && typeof v === 'object') return Object.keys(v);
  }
  return [];
}

function method(iface, name) {
  var I = ((load() || {}).interfaces || {})[iface];
  return I ? list(I.methods).filter(function (m) { return m.name === name; })[0] : null;
}

function short(o) { try { return JSON.stringify(o).replace(/de\.bmw\.[a-z.]*\./g, '').slice(0, 300); } catch (e) { return String(o); } }

/** A default value for a catalog type (numbers 0, strings '', structs member by member). */
function defaults(ref, depth) {
  depth = depth || 0;
  if (!ref || depth > 4) return 0;
  if (/^U?Int\d+$|^Float|^Double/.test(ref)) return 0;
  if (/^Bool/.test(ref)) return false;
  if (/^Utf|String/.test(ref)) return '';
  if (/ByteBuffer/.test(ref)) return Buffer.alloc(0);
  var t = dtype(ref);
  if (t && t.type === 'typedef' && t.dataRef) return defaults(t.dataRef, depth + 1);
  var en = enumNames(t);
  if (en.length) return en[0];
  var ms = members(t);
  if (ms.length) { var o = {}; ms.forEach(function (m) { o[m.name] = defaults(m.dataRef || m.type, depth + 1); }); return o; }
  if (t && (t.type === 'array' || t.elementType || t.arrayOf)) return [];
  return 0;
}

/** One createPlaylist item for (position, video id, title, artist), shaped from MediaBrowserTypes.MediaItem. */
function playlistItem(pos, id, title, artist) {
  var m = method(MP, 'createPlaylist');
  var listRef = m && m.inputs && m.inputs[0] && (m.inputs[0].dataRef || m.inputs[0].type);
  var lt = dtype(listRef);
  var itemRef = lt && (lt.elementType || lt.arrayOf || lt.element || (lt.type === 'array' && lt.dataRef) || (lt.array && lt.array.dataRef));
  if (!itemRef && lt) { var ms0 = members(lt); if (ms0.length === 1) itemRef = ms0[0].dataRef; }
  var it = dtype(itemRef);
  var meta = [{ key: 'TITLE', value: { stringValue: title || id } }, { key: 'ARTIST', value: { stringValue: artist || 'YouTube' } }];
  var out = {};
  var ms = members(it);
  if (!ms.length) { notes.push('MediaItem necunoscut: list ' + short(lt) + ' item ' + short(it)); return { position: pos, metadata: meta }; }
  ms.forEach(function (mb) {
    var r = String(mb.dataRef || mb.type || ''), n = mb.name, td = dtype(r);
    if (td && td.type === 'typedef' && td.dataRef) r = String(td.dataRef);
    if (/meta/i.test(n) || /Metadata/.test(r)) out[n] = meta;
    else if (/ByteBuffer/.test(r)) out[n] = Buffer.from(String(id || ''));
    else if (/^U?Int/.test(r)) out[n] = pos;
    else if (/^Utf|String/.test(r)) out[n] = /path|url|uri|file/i.test(n) ? '' : String(id || '');
    else out[n] = defaults(r);
  });
  if (notes.length < 6) notes.push('MediaItem: ' + ms.map(function (x) { return x.name + ':' + String(x.dataRef || x.type).split('.').pop(); }).join(', '));
  return out;
}

/** sendButtonEvent arguments for a wanted action ('PAUSE', 'PLAY', 'NEXT', 'PREV'), or null if unknown. */
function buttonEvent(action, phase) {
  var m = method(MP, 'sendButtonEvent');
  if (!m) { notes.push('sendButtonEvent lipseste din catalog'); return null; }
  var want = { PAUSE: ['PAUSE', 'PLAY_PAUSE', 'PLAYPAUSE', 'TOGGLE_PLAY_PAUSE'], PLAY: ['PLAY', 'PLAY_PAUSE', 'PLAYPAUSE', 'TOGGLE_PLAY_PAUSE', 'RESUME'],
               NEXT: ['ITEM_NEXT', 'NEXT'], PREV: ['ITEM_PREV', 'PREV'] }[action] || [action];
  var args = {}, found = false;
  (m.inputs || []).forEach(function (inp) {
    var r = inp.dataRef || inp.type, t = dtype(r), en = enumNames(t);
    if (en.length) {
      var isState = /STATE|PRESS|ACTION|EVENT_?TYPE/i.test(inp.name) || /State|Press|Action/.test(r);
      var pick;
      if (isState) {
        // a real key: PRESS, then RELEASE (some players act only on the pair)
        if (phase === 'press') pick = en.filter(function (e) { return /^(PRESS|PRESSED|DOWN|PUSH|KEY_DOWN|SHORT_PRESS)$/.test(e); })[0] || en.filter(function (e) { return /PRESS/.test(e) && !/RELEASE|LONG/.test(e); })[0];
        else pick = en.filter(function (e) { return /RELEASE|^UP$|KEY_UP/.test(e); })[0];
        pick = pick || en[0];
        if (notes.length < 12 && phase === 'press') notes.push('actiuni buton: ' + en.join(' '));
      }
      else {
        want.some(function (w) { if (en.indexOf(w) >= 0) { pick = w; return true; } return false; });
        if (pick) found = true;
        else if (notes.length < 10) notes.push('butoane: ' + en.filter(function (e) { return /PLAY|PAUSE|STOP|RESUME/.test(e); }).join(' '));
      }
      args[inp.name] = pick || en[0];
    } else args[inp.name] = defaults(r);
  });
  if (notes.length < 10) notes.push('sendButtonEvent(' + action + ',' + (phase || '') + '): ' + short(args));
  return found ? args : null;
}

/** setPlaybackSpeed argument meaning "paused" (speed 0) or "normal", from the catalog's PlaybackSpeed type. */
function playbackSpeed(paused) {
  var m = method(MP, 'setPlaybackSpeed');
  if (!m || !m.inputs || !m.inputs[0]) return null;
  var inp = m.inputs[0], r = inp.dataRef || inp.type, t = dtype(r), en = enumNames(t), v;
  if (t && t.type === 'typedef' && t.dataRef) { r = t.dataRef; t = dtype(r); en = enumNames(t); }
  if (en.length) {
    v = paused ? en.filter(function (e) { return /PAUSE|STOP|ZERO|_0$|^S0$/.test(e); })[0]
               : en.filter(function (e) { return /NORMAL|_1$|X1|ONE|100/.test(e); })[0];
    if (notes.length < 14) notes.push('viteza: ' + en.join(' '));
    if (!v) return null;
  } else v = paused ? 0 : (/Float|Double/.test(String(r)) ? 1 : 100);
  var o = {}; o[inp.name] = v; return o;
}

/** setTime argument for a position in ms (Time: a number, or a struct whose number member is filled). */
function timeArg(ms) {
  var m = method(MP, 'setTime');
  if (!m || !m.inputs || !m.inputs[0]) return null;
  var inp = m.inputs[0], r = inp.dataRef || inp.type, t = dtype(r);
  if (t && t.type === 'typedef' && t.dataRef) { r = t.dataRef; t = dtype(r); }
  var o = {};
  var ms2 = members(t);
  if (ms2.length) { var v = {}; ms2.forEach(function (x) { v[x.name] = /sec/i.test(x.name) ? Math.floor(ms / 1000) : ms; }); o[inp.name] = v; }
  else o[inp.name] = /sec/i.test(inp.name) ? Math.floor(ms / 1000) : ms;
  if (notes.length < 16) notes.push('setTime: ' + short(o));
  return o;
}

/**
 * For an equalizer that works on every car: where the unit's catalog has tone / sound settings (any interface whose
 * name, or a method's, attribute's or broadcast's, speaks of sound, tone, bass, treble, equalizer...), and the sound
 * property types the audio manager knows. Lines for the diagnostic; nothing is called.
 */
var SOUND_IF = /sound|audio|tone|equali|amplif|acoust|loudness/i;
var SOUND_M = /bass|treble|middle|mid[A-Z_]|tone|equali|\beq|loud|soundprop|balance|fader|surround|preset|sound(mode|setting)/i;
function soundSurvey() {
  var out = [], db = load();
  if (!db) return ['catalog: ' + (err || 'lipsa')];
  var I = db.interfaces || {}, n = 0;
  Object.keys(I).forEach(function (name) {
    var it = I[name] || {}, hits = [];
    ['methods', 'attributes', 'broadcasts', 'events'].forEach(function (k) {
      list(it[k]).forEach(function (m) { if (m && m.name && (SOUND_M.test(m.name) || (SOUND_IF.test(name) && /set|get/i.test(m.name)))) hits.push(k.charAt(0) + ':' + m.name); });
    });
    if (!hits.length && !SOUND_IF.test(name)) return;
    if (n++ > 25) return;
    out.push(name.replace(/^de\.bmw\./, '') + ' [' + list(it.methods).length + ' metode]' + (hits.length ? ': ' + hits.slice(0, 18).join(' ') : ''));
  });
  var T = db.datatypes || {};
  Object.keys(T).filter(function (k) { return /sound.?propert|soundmode|tone|equali|bass|treble/i.test(k.split('.').pop()); }).slice(0, 12).forEach(function (k) {
    var t = T[k], e = t && t.items && typeof t.items === 'object' && !Array.isArray(t.items) ? Object.keys(t.items).map(function (x) { var v = t.items[x]; return x + (v != null && typeof v !== 'object' ? '=' + v : (v && v.value != null ? '=' + v.value : '')); }) : enumNames(t);
    out.push('tip ' + k.split('.').pop() + (e.length ? ': ' + e.slice(0, 40).join(' ') : ' ' + short(t).slice(0, 160)));
  });
  return out.length ? out : ['nicio interfata de sunet / ton in catalog'];
}

/** setMainSinkSoundProperty arguments (GENIVI CommandControl) for sound property type = value on sink, from the catalog. */
var CCI = 'org.genivi.am.commandinterface.CommandControl';
function soundPropArgs(sink, type, value) {
  var m = method(CCI, 'setMainSinkSoundProperty');
  if (!m || !m.inputs) return { sinkID: sink, soundProperty: { type: type, value: value } };
  var args = {};
  m.inputs.forEach(function (inp) {
    var t = dtype(inp.dataRef || inp.type), ms = members(t);
    if (/sink/i.test(inp.name) && !ms.length) { args[inp.name] = sink; return; }
    var o = {};
    ms.forEach(function (x) { o[x.name] = /type/i.test(x.name) ? type : /value/i.test(x.name) ? value : 0; });
    args[inp.name] = ms.length ? o : { type: type, value: value };
  });
  return args;
}

module.exports = { soundPropArgs: soundPropArgs, soundSurvey: soundSurvey, timeArg: timeArg, playbackSpeed: playbackSpeed, playlistItem: playlistItem, buttonEvent: buttonEvent, notes: function () { return notes.slice(); }, error: function () { return err; } };
