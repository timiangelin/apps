'use strict';
/*
 * Volume level for the screen: the car's audio manager (GENIVI CommandControl, instance 1) reports every change of
 * the cabin volume. Two scales exist: the car's own 0..100 level (sound property 44 of the main sink, also sent
 * as sink notifications 1 and 91) and the raw main-sink volume (volumeChanged). The 0..100 level is used as soon
 * as it is seen; until then the raw value, against the highest one seen.
 *
 *   var vol = volume.create(ctx, log);   vol.current() -> null, or { v, max, muted, dir } for ~2 s after a change
 */
var CC = 'org.genivi.am.commandinterface.CommandControl';
var PROP_LEVEL = 44, NOTE_LEVEL = [1, 91], SHOW_MS = 2000;

function create(ctx, log) {
  var props = null, sinkList = null, pmap = {}, proxy = null, setLog = [];
  var sink = 1, level = null, levelSeen = false, raw = null, rawMax = 60, muted = false, shown = null;

  function show(v, max, before) {
    if (typeof v !== 'number') return;
    var dir = typeof before === 'number' ? (v > before ? 1 : v < before ? -1 : 0) : 0;
    shown = { v: v, max: max, muted: muted, dir: dir || (shown && shown.dir) || 0, until: Date.now() + SHOW_MS };
  }
  function onLevel(s, v) {
    if (s !== sink || typeof v !== 'number' || v < 0 || v > 100) return;
    var before = level; level = v; levelSeen = true;
    if (before !== null && before !== v) show(v, 100, before);
  }
  function onRaw(s, v) {
    if (s !== sink || typeof v !== 'number' || v < 0) return;
    var before = raw; raw = v; if (v > rawMax) rawMax = v;
    if (!levelSeen && before !== null && before !== v) show(v, rawMax, before);
  }
  function isMuted(m) { return m === 'MS_MUTED' || m === 1; }

  if (ctx.signals && ctx.signals.proxy) {
    Promise.resolve().then(function () { return ctx.signals.proxy(CC, '1'); }).then(function (p) {
      proxy = p;
      ctx.signals.call(p, 'getListMainSinks', {}, 4000).then(function (r) {
        var l = (r && r.listMainSinks) || [];
        sinkList = l.map(function (k) { return (k && k.sinkID) + ':' + (k && k.name); });
        var main = l.filter(function (k) { return k && /^mainsink$/i.test(String(k.name || '')); })[0] || l.filter(function (k) { return k && k.sinkID === 1; })[0];
        if (main) {
          if (typeof main.sinkID === 'number') sink = main.sinkID;
          if (typeof main.volume === 'number' && main.volume >= 0) { raw = main.volume; if (raw > rawMax) rawMax = raw; }
          muted = isMuted(main.muteState);
        }
        return ctx.signals.call(p, 'getListMainSinkSoundProperties', { sinkID: sink }, 4000).then(function (sp) {
          props = ((sp && sp.listSoundProperties) || []).map(function (k) { if (k) pmap[k.type] = k.value; return k && (k.type + '=' + k.value); });
          ((sp && sp.listSoundProperties) || []).forEach(function (k) { if (k && k.type === PROP_LEVEL && level === null && k.value >= 0 && k.value <= 100) level = k.value; });
        }, function () { /* the raw scale then */ });
      }, function (e) { log('volum: ' + (e && e.message || e)); });
      try { ctx.signals.on(p, 'mainSinkSoundPropertyChanged', function (m) { if (m && m.soundProperty && m.sinkID === sink) { pmap[m.soundProperty.type] = m.soundProperty.value; if (setLog.length < 30) setLog.unshift(new Date().toTimeString().slice(0, 8) + ' masina: ' + m.soundProperty.type + '=' + m.soundProperty.value); } if (m && m.soundProperty && m.soundProperty.type === PROP_LEVEL) onLevel(m.sinkID, m.soundProperty.value); }, ctx.log); } catch (e) { /* */ }
      try { ctx.signals.on(p, 'sinkNotification', function (m) { var n = m && m.notification; if (n && NOTE_LEVEL.indexOf(n.type) >= 0) onLevel(m.sinkID, n.value); }, ctx.log); } catch (e) { /* */ }
      try { ctx.signals.on(p, 'volumeChanged', function (m) { if (m) onRaw(m.sinkID, m.volume); }, ctx.log); } catch (e) { /* */ }
      try {
        ctx.signals.on(p, 'sinkMuteStateChanged', function (m) {
          if (!m || m.sinkID !== sink) return;
          muted = isMuted(m.muteState);
          var cur = levelSeen ? level : raw;
          show(cur, levelSeen ? 100 : rawMax, cur);
        }, ctx.log);
      } catch (e) { /* */ }
    }).catch(function (e) { log('volum: ' + (e && e.message || e)); });
  }

  return {
    // the main sink's sound properties (type=value), for the diagnostic
    info: function () { return { sink: sink, sinks: sinkList, props: props }; },
    // the equalizer: a sound property's value now (undefined: not reported), and setting one (the car answers with
    // mainSinkSoundPropertyChanged when it took it)
    prop: function (t) { return pmap[t]; },
    log: function () { return setLog.slice(0, 6); },
    setProp: function (t, v, args) {
      if (!proxy) return Promise.reject(new Error('fara legatura cu managerul audio'));
      return ctx.signals.call(proxy, 'setMainSinkSoundProperty', args, 4000).then(function (r) {
        setLog.unshift(new Date().toTimeString().slice(0, 8) + ' setez ' + t + '=' + v + ': ' + JSON.stringify(r)); setLog.length = Math.min(setLog.length, 30);
        return r;
      }, function (e) { setLog.unshift('setez ' + t + '=' + v + ': ' + (e && e.message || e)); throw e; });
    },
    current: function () { return shown && Date.now() <= shown.until ? shown : null; }
  };
}

// a pill at the top middle of the page: a speaker, the level as a bar and a number, an arrow up or down
function draw(c, W, vol) {
  if (!vol) return;
  var w = 520, h = 90, x = W / 2 - w / 2, y = 16, my = y + h / 2, sx = x + 52;
  c.roundRect(x, y, w, h, h / 2, '#141824f0');
  c.fillRect(sx - 20, my - 10, 12, 20, '#ffffff');
  c.quad([[sx - 9, my - 10], [sx + 8, my - 24], [sx + 8, my + 24], [sx - 9, my + 10]], '#ffffff');
  if (vol.muted) {
    c.line(sx + 18, my - 11, sx + 38, my + 11, 4, '#e1001a');
    c.line(sx + 38, my - 11, sx + 18, my + 11, 4, '#e1001a');
  } else {
    if (vol.v > 0) c.arc(sx + 9, my, 15, 19, 40, 140, '#ffffff');
    if (vol.v > vol.max / 2) c.arc(sx + 9, my, 26, 30, 40, 140, '#ffffff');
  }
  var bx = x + 120, bw = 250, k = vol.muted || !vol.max ? 0 : Math.max(0, Math.min(1, vol.v / vol.max));
  c.roundRect(bx, my - 7, bw, 14, 7, '#ffffff38');
  if (k > 0) c.roundRect(bx, my - 7, Math.max(14, bw * k), 14, 7, '#e1001a');
  c.text(vol.muted ? '-' : String(vol.v), x + w - 84, my + 13, 38, '#ffffff', { literal: true, align: 'center' });
  if (vol.dir) {
    var ax = x + w - 32, d = vol.dir > 0 ? -1 : 1;
    c.quad([[ax - 12, my - 8 * d], [ax + 12, my - 8 * d], [ax, my + 11 * d], [ax, my + 11 * d]], vol.dir > 0 ? '#7ddc8a' : '#ffb35c');
  }
}

module.exports = { create: create, draw: draw };
