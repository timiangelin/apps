'use strict';
/**
 * ambient_yt.js - the car's interior ambient lights in the colour of the song's cover, MEDIA YOUTUBE's own (no other
 * ambient app or service is needed or used).
 *
 * The lights are the body controller's (BDC, 0x40) LIN modules, written through the head unit's own diagnostic link
 * (kit/diag: UDS over TASU). The bytes are the public BDC description's, as Ambient config's lin.js has them
 * (MIT, cauliflowermossgrape/idrive7-apps): 2E DA5E (LIN bus 1) / 2E E3D1 (LIN bus 2), then NAD, on, brightness
 * 0-100, red, green, blue, seconds. NAD 0 reaches every light of a bus at once, so a whole-car colour is two writes;
 * the colour holds HOLD_S and is written again every RENEW_MS while it should stay; all 0 gives the car's own colour
 * back at once (release). One write at a time (the gateway takes one request at a time, ~200 ms each); writes that
 * fail in a row (the car switching off) pause the writing for a while.
 *
 *   var amb = ambient.create(ctx, log);
 *   amb.show([r, g, b])      the lights take this colour (a short fade from the one before)
 *   amb.release()            the car's own colour again
 *   amb.info()               { state, rgb, writes, err } for the diagnostic
 *   ambient.coverColour(rgbaBuffer, w, h) -> [r, g, b]: the cover's strongest colour, made vivid for LEDs
 */

var BDC = 0x40, BUSES = [[0xda, 0x5e], [0xe3, 0xd1]];
var HOLD_S = 60, RENEW_MS = 40000, FADE_STEPS = 3, BRIGHT = 100;

function hex(b) { return ('0' + (b & 255).toString(16)).slice(-2).toUpperCase(); }
function clampB(v) { return Math.max(0, Math.min(0xfe, Math.round(v))); }

function frame(bus, rgb, on) {
  return BUSES[bus].concat(on ? [0, 1, BRIGHT, clampB(rgb[0]), clampB(rgb[1]), clampB(rgb[2]), HOLD_S] : [0, 0, 0, 0, 0, 0, 0]);
}
// every app gets every frame from the body controller: only this write's answer (6E DID) or its refusal counts
function accept(f) { return function (u) { return (u[0] === 0x6e && u[1] === f[0] && u[2] === f[1]) || (u[0] === 0x7f && u[1] === 0x2e); }; }

function create(ctx, log) {
  var diag = null, initing = null;
  var want = null, shown = null, lastWrite = 0, releasing = false, busy = false;
  var fails = 0, pauseUntil = 0, writes = 0, err = '', state = 'oprit', buses = [true, true];

  function init() {
    if (diag) return Promise.resolve(diag);
    if (!initing) initing = new (require('./kit/diag').Diag)(ctx.signals, log).init().then(function (d) { d.quiet = true; d.busyLog = false; diag = d; return d; });
    return initing;
  }
  function write(rgb, on) {
    return init().then(function (d) {
      if (!d.p) throw new Error(d.error || 'fara legatura de diagnoza');
      var okN = 0, chain = Promise.resolve();
      [0, 1].forEach(function (bus) {
        if (!buses[bus]) return;
        chain = chain.then(function () {
          var f = frame(bus, rgb, on);
          return d.physical(BDC, 0x2e, f, 1500, accept(f), { retryBaseMs: 20, maxRetries: 10 }).then(function (r) {
            writes++;
            if (r && r[0] === 0x6e) okN++;
            else if (r && r[0] === 0x7f) { err = 'BDC refuza (' + hex(r[2]) + ') pe LIN ' + (bus + 1); if (bus === 1 && r[2] === 0x31) buses[1] = false; }
            else err = 'fara raspuns de la BDC';
          }, function (e) { err = String(e && e.message || e); });
        });
      });
      return chain.then(function () { return okN; });
    });
  }
  var from = null, fadeK = 0;
  function step() {
    if (busy || Date.now() < pauseUntil) return;
    var job = null;
    if (releasing) job = { rgb: [0, 0, 0], on: false };
    else if (want) {
      var changed = !shown || shown.join() !== want.join();
      if (changed && from && fadeK < FADE_STEPS) {
        // a short fade from the colour before: one step a write (two writes, ~0.4 s)
        var t = (fadeK + 1) / FADE_STEPS;
        job = { rgb: from.map(function (v, i) { return v + (want[i] - v) * t; }), on: true, k: fadeK + 1 };
      } else if (changed || Date.now() - lastWrite > RENEW_MS) job = { rgb: want, on: true, k: FADE_STEPS };
    }
    if (!job) return;
    busy = true;
    var target = want;
    write(job.rgb, job.on).then(function (okN) {
      busy = false;
      if (okN > 0) {
        fails = 0; lastWrite = Date.now();
        if (!job.on) { releasing = false; shown = null; from = null; state = 'culoarea masinii'; return; }
        state = 'aprins';
        if (target !== want) return;              // a newer colour came meanwhile: its own fade goes on
        fadeK = job.k;
        if (fadeK >= FADE_STEPS) { shown = want.slice(); from = null; err = ''; }
      } else {
        fails++; state = 'nu raspunde';
        if (fails >= 3) { pauseUntil = Date.now() + 20000; fails = 0; if (!job.on) releasing = false; }
      }
    }, function (e) { busy = false; err = String(e && e.message || e); fails++; state = 'eroare'; if (fails >= 3) { pauseUntil = Date.now() + 20000; fails = 0; } });
  }
  var timer = setInterval(step, 300);

  return {
    show: function (rgb) {
      if (!rgb) return;
      var c = rgb.map(clampB);
      if (want && want.join() === c.join() && !releasing) return;
      from = shown ? shown.slice() : null; fadeK = 0;
      want = c; releasing = false;
    },
    release: function () {
      if (!want && !shown) return;
      want = null; from = null; fadeK = 0;
      if (shown || lastWrite) releasing = true;
    },
    active: function () { return !!want; },
    info: function () { return { state: state, rgb: want, writes: writes, err: err, lin2: buses[1] }; },
    stop: function () { clearInterval(timer); }
  };
}

/**
 * The cover's strongest colour (rgba w x h): hues counted over the coloured pixels, weighted by how vivid they are;
 * the most counted hue's average, made full and bright for the LEDs. A grey cover: a warm white.
 */
function coverColour(buf, w, h) {
  var BINS = 24, wsum = new Array(BINS).fill(0), rs = new Array(BINS).fill(0), gs = new Array(BINS).fill(0), bs = new Array(BINS).fill(0);
  for (var y = 0; y < h; y += 3) {
    for (var x = 0; x < w; x += 3) {
      var o = (y * w + x) * 4, r = buf[o], g = buf[o + 1], b = buf[o + 2];
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b), v = mx / 255, s = mx ? (mx - mn) / mx : 0;
      if (v < 0.25 || s < 0.3) continue;
      var hh;
      if (mx === r) hh = ((g - b) / (mx - mn)) % 6; else if (mx === g) hh = (b - r) / (mx - mn) + 2; else hh = (r - g) / (mx - mn) + 4;
      hh = (hh * 60 + 360) % 360;
      var bin = Math.floor(hh / (360 / BINS)) % BINS, wt = s * v * s;
      wsum[bin] += wt; rs[bin] += r * wt; gs[bin] += g * wt; bs[bin] += b * wt;
    }
  }
  var best = -1, bw = 0;
  for (var i = 0; i < BINS; i++) {
    // a hue with its neighbours: a colour spread over two bins still wins
    var t = wsum[i] + 0.5 * (wsum[(i + 1) % BINS] + wsum[(i + BINS - 1) % BINS]);
    if (t > bw) { bw = t; best = i; }
  }
  if (best < 0 || wsum[best] < 2) return [254, 200, 150];
  var c = [rs[best] / wsum[best], gs[best] / wsum[best], bs[best] / wsum[best]];
  // vivid for LEDs: the strongest channel full, the weakest pulled down
  var mx2 = Math.max(c[0], c[1], c[2]), mn2 = Math.min(c[0], c[1], c[2]);
  return c.map(function (v) { var n = (v - mn2) / Math.max(1, mx2 - mn2); return Math.round(254 * Math.pow(n, 1.4)); });
}

module.exports = { create: create, coverColour: coverColour };
