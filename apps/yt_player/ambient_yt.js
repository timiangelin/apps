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

function frame(bus, rgb, on, bright, hold, nad) {
  var br = bright == null ? BRIGHT : Math.max(0, Math.min(100, Math.round(bright)));
  return BUSES[bus].concat(on ? [nad || 0, 1, br, clampB(rgb[0]), clampB(rgb[1]), clampB(rgb[2]), hold || HOLD_S] : [0, 0, 0, 0, 0, 0, 0]);
}
// every app gets every frame from the body controller: only this write's answer (6E DID) or its refusal counts
function accept(f) { return function (u) { return (u[0] === 0x6e && u[1] === f[0] && u[2] === f[1]) || (u[0] === 0x7f && u[1] === 0x2e); }; }

function create(ctx, log) {
  var diag = null, initing = null;
  var want = null, shown = null, lastWrite = 0, releasing = false, busy = false;
  var fails = 0, pauseUntil = 0, writes = 0, err = '', state = 'oprit', buses = [true, true];
  var pulse = null, pulseQ = [], busMs = 200, beatOn = false, beatBoth = false, beatDoors = false, map = null, mapErr = '', mapping = false, shown2 = null, lastWrite2 = 0;     // the beat's next frame (the latest wins); how long one write takes, averaged

  function init() {
    if (diag) return Promise.resolve(diag);
    if (!initing) initing = new (require('./kit/diag').Diag)(ctx.signals, log).init().then(function (d) { d.quiet = true; d.busyLog = false; diag = d; return d; });
    return initing;
  }
  function write(rgb, on, bright, hold, only, nad) {
    return init().then(function (d) {
      if (!d.p) throw new Error(d.error || 'fara legatura de diagnoza');
      var okN = 0, chain = Promise.resolve();
      [0, 1].forEach(function (bus) {
        if (!buses[bus] || (only != null && only !== bus)) return;
        chain = chain.then(function () {
          var f = frame(bus, rgb, on, bright, hold, nad), t0 = Date.now();
          return d.physical(BDC, 0x2e, f, 1500, accept(f), { retryBaseMs: 20, maxRetries: 10 }).then(function (r) {
            writes++;
            if (r && r[0] === 0x6e) busMs = busMs * 0.8 + (Date.now() - t0) * 0.2;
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
    if (busy || held || Date.now() < pauseUntil) return;
    var job = null;
    // our own turn-signal glow: that side's door lines on, then dark, one light a write (Ambient config's way)
    if (glow) {
      if (!glow.lights.length) job = { rgb: glow.on ? glow.rgb : [0, 0, 0], on: true, bright: glow.on ? 100 : 0, hold: 3, glowAll: true };
      else { var gl = glow.lights[glow.i]; job = { rgb: glow.on ? glow.rgb : [0, 0, 0], on: true, bright: glow.on ? 100 : 0, hold: 3, only: gl.bus, nad: gl.nad, glow: true }; }
    }
    else if (yielded) return;
    else if (glowEnd) { glowEnd = false; shown = null; from = null; fadeK = FADE_STEPS; if (!want) { releasing = true; job = { rgb: [0, 0, 0], on: false }; } }
    if (job) { /* the glow's frame */ }
    else if (releasing) job = { rgb: [0, 0, 0], on: false };
    // beat mode: the beat's frames (one bus, one light, or the whole car: bus 1 then bus 2 from the queue)
    else if (pulse || pulseQ.length) {
      if (!pulse) pulse = pulseQ.shift();
      job = { rgb: pulse.rgb, on: true, bright: pulse.bright, hold: 4, pulse: true, only: pulse.nad ? pulse.only : buses[1] ? pulse.only || 0 : 0, nad: pulse.nad || 0 };
      pulse = null;
    }
    else if (want && beatOn && !beatBoth && buses[1] && (!shown2 || shown2.join() !== want.join() || Date.now() - lastWrite2 > RENEW_MS)) job = { rgb: want, on: true, only: 1, still2: true };
    else if (want && (!beatOn || beatDoors)) {
      var changed = !shown || shown.join() !== want.join();
      var zl = zoneLights();
      if (zl) {
        // only some lights (the doors'): one write a light, no fade; the others keep the car's own colour
        if (changed || zoneI > 0 || Date.now() - lastWrite > RENEW_MS) {
          if (zoneFor !== want.join()) { zoneFor = want.join(); zoneI = 0; }
          var zx = zl[zoneI % zl.length];
          job = { rgb: want, on: true, only: zx.bus, nad: zx.nad, zone: zl.length };
        }
      }
      else if (changed && from && fadeK < FADE_STEPS) {
        // a short fade from the colour before: one step a write (two writes, ~0.4 s)
        var t = (fadeK + 1) / FADE_STEPS;
        job = { rgb: from.map(function (v, i) { return v + (want[i] - v) * t; }), on: true, k: fadeK + 1 };
      } else if (changed || Date.now() - lastWrite > RENEW_MS) job = { rgb: want, on: true, k: FADE_STEPS };
    }
    if (!job) return;
    busy = true;
    var target = want;
    write(job.rgb, job.on, job.bright, job.hold, job.only, job.nad).then(function (okN) {
      busy = false;
      if (job.zone) {
        if (okN > 0) {
          fails = 0;
          if (++zoneI >= job.zone) { zoneI = 0; shown = want ? want.slice() : null; from = null; lastWrite = Date.now(); state = 'aprins (usi)'; err = ''; }
        } else { fails++; state = 'nu raspunde'; if (fails >= 3) { pauseUntil = Date.now() + 20000; fails = 0; } }
        return;
      }
      if (job.glow || job.glowAll) {
        if (glow) { if (job.glowAll || ++glow.i >= glow.lights.length) { glow.i = 0; glow.on = !glow.on; } }
        shown = null; from = null; fadeK = FADE_STEPS;
        return;
      }
      if (okN > 0) {
        fails = 0; lastWrite = Date.now();
        if (!job.on) { releasing = false; shown = null; from = null; state = 'culoarea masinii'; return; }
        // a beat's frame: the still colour is written again once the beats stop (its hold is short)
        if (job.pulse) { if (!job.nad) { shown = null; from = null; } state = 'in ritm'; return; }
        if (job.still2) { shown2 = job.rgb.slice(); lastWrite2 = Date.now(); return; }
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
  var held = false;      // the exterior light show talks to the body controller meanwhile
  // the turn signal or the hazards: Ambient config's glow (its setting) has the lights; once off it gives them back to
  // the car's colour, so ours is written again a moment after (not at the next renewal, up to 40 s later)
  var yielded = false, yieldTimer = null;
  // our own glow (MEDIA YOUTUBE's setting, in place of Ambient config's): { lights: [{bus, nad}], rgb, on, i }
  var glow = null, glowEnd = false;
  // the door lines by the location byte of the body controller's light list (Ambient config's lin.js): line, not
  // its second strip (a G26 has two a door: both would halve the pace); the driver's side is the left one here
  var LINES = { left: [0x05, 0x09], right: [0x0c, 0x10] };
  // the whole dashboard's line (driver, centre, passenger), whichever way the signal goes
  var DASH = [0x13, 0x15, 0x17];
  // the cover's colour on some lights only: 'doors' (every light of the doors: lines and their second strips, decor,
  // handles, pockets) or null (every light, NAD 0: two writes)
  var DOORS = [0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x21, 0x22, 0x62, 0x63, 0x64, 0x65];
  var zone = null, zoneI = 0, zoneFor = '';
  function zoneLights() {
    if (zone !== 'doors' || !map) return null;
    var l = map.filter(function (x) { return DOORS.indexOf(x.loc) >= 0; }).map(function (x) { return { bus: x.bus, nad: x.nad }; });
    return l.length ? l : null;
  }   // 0.50.3: back at 0.25 s and 1.15 s
  var timer = setInterval(step, 30);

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
    // one frame of the beat effect, now (a frame still waiting is replaced: the latest wins)
    // beat mode: only the beat's frames go out (the still colour waits); off: the still colour is written again
    // both: the beat's frames go to both buses (left / right in turn), none keeps the still colour
    beatMode: function (on, kind) {
      if (beatOn && !on) { shown = null; from = null; }
      if (!beatOn && on) shown2 = null;
      beatOn = !!on; beatBoth = kind === 'all'; beatDoors = kind === 'doors';
    },
    beat: function (rgb, bright, only, nad) {
      if (!rgb) return;
      var c = rgb.map(clampB);
      releasing = false;
      // the whole car: both buses, back to back (a frame still waiting is replaced)
      if (only === 'both') { pulse = null; pulseQ = buses[1] ? [{ rgb: c, bright: bright, only: 0 }, { rgb: c, bright: bright, only: 1 }] : [{ rgb: c, bright: bright, only: 0 }]; return; }
      pulseQ = []; pulse = { rgb: c, bright: bright, only: only, nad: nad };
    },
    // which light is where: the body controller's status read of both buses (it asks its modules first: seconds)
    readMap: function (done) {
      if (mapping) return;
      mapping = true; mapErr = '';
      var found = [], chain = init();
      [[0xda, 0x5f], [0xe3, 0xd1]].forEach(function (did, bus) {
        chain = chain.then(function (d) {
          var acc = function (u) { return (u[0] === 0x62 && u[1] === did[0] && u[2] === did[1]) || (u[0] === 0x7f && u[1] === 0x22 && u[2] !== 0x78); };
          return d.physical(BDC, 0x22, did, 15000, acc, { pendingTimeoutMs: 15000 }).then(function (r) {
            if (r && r[0] === 0x62) {
              for (var i = 0; i < 26; i++) { var o = 3 + i * 10; if (o + 10 > r.length) break; if (r[o] !== 0xff) found.push({ bus: bus, nad: i + 1, loc: r[o] }); }
            } else mapErr = r ? 'BDC refuza citirea pe LIN ' + (bus + 1) : 'BDC nu a raspuns pe LIN ' + (bus + 1);
            return d;
          }, function (e) { mapErr = String(e && e.message || e); return d; });
        });
      });
      chain.then(function () { mapping = false; if (found.length) map = found; if (done) done(found.length ? found : null, mapErr); }, function (e) { mapping = false; mapErr = String(e && e.message || e); if (done) done(null, mapErr); });
    },
    setMap: function (m) { map = m; },
    // where the cover's colour goes: 'doors' or null (the whole car). A change gives every light back first.
    zone: function (z) {
      z = z === 'doors' ? 'doors' : null;
      if (z === zone) return;
      zone = z; zoneI = 0; zoneFor = '';
      if (shown || lastWrite) { releasing = !!(shown); shown = null; from = null; }
    },
    map: function () { return map; },
    mapInfo: function () { return { map: map, err: mapErr, busy: mapping }; },
    twoBuses: function () { return buses[1]; },
    // how long a frame takes to reach the lights (one write a bus): the beat's lead
    lead: function () { return busMs; },
    cycle: function () { return busMs; },          // a beat's frame: one write (bus 1)
    info: function () { return { state: state, rgb: want, writes: writes, err: err, lin2: buses[1], ms: Math.round(busMs), glow: glow ? glow.side + ' (' + (glow.lights.length || 'toata masina') + ')' : '', lines: (map || []).filter(function (l) { return [5, 9, 12, 16].indexOf(l.loc) >= 0; }).length, dash: (map || []).filter(function (l) { return DASH.indexOf(l.loc) >= 0; }).length, doors: (zoneLights() || []).length }; },
    // nothing written while held; the promise once the write in flight (if any) has ended
    hold: function (on) {
      held = !!on;
      return new Promise(function (res) { var t0 = Date.now(); (function w() { if (!busy || Date.now() - t0 > 3000) res(); else setTimeout(w, 30); })(); });
    },
    // side: 'left', 'right', 'both' or null; rgb the glow's colour. Without the light list (or no door lines in it):
    // the whole car blinks
    // where: 'dash' (the whole dashboard's line, either side), 'doors' (that side's door lines) or 'all' (both); a car
    // without the dashboard's line in its list takes the doors'
    turnGlow: function (side, rgb, where) {
      if (!side) { if (glow) { glow = null; glowEnd = true; } return; }
      where = where || 'doors';
      if (glow && glow.side === side && glow.where === where) return;
      var sides = side === 'both' ? ['left', 'right'] : [side];
      function pick(tab) { var locs = []; sides.forEach(function (x) { locs = locs.concat(tab[x] || []); }); return (map || []).filter(function (l) { return locs.indexOf(l.loc) >= 0; }).map(function (l) { return { bus: l.bus, nad: l.nad }; }); }
      var dash = (map || []).filter(function (l) { return DASH.indexOf(l.loc) >= 0; }).map(function (l) { return { bus: l.bus, nad: l.nad }; });
      var lights = where === 'dash' ? dash : where === 'all' ? dash.concat(pick(LINES)) : pick(LINES);
      if (!lights.length && where === 'dash') lights = pick(LINES);
      glow = { side: side, where: where, lights: lights, rgb: (rgb || [0, 230, 60]).map(clampB), on: true, i: 0 };
      if (!map && !mapping) this.readMap();
    },
    yieldTo: function (on) {
      clearTimeout(yieldTimer);
      // never longer than 2 minutes on one 'on' (a signal read wrong must not keep the cover's colour off)
      if (on) { yielded = true; yieldTimer = setTimeout(function () { yielded = false; shown = null; from = null; fadeK = FADE_STEPS; }, 120000); return; }
      if (!yielded) return;
      // at once (0.25 s), and once more after Ambient config's own second give-back (it writes again 0.7 s after)
      var again = function () { shown = null; from = null; fadeK = FADE_STEPS; };
      yieldTimer = setTimeout(function () { yielded = false; again(); yieldTimer = setTimeout(again, 900); }, 250);
    },
    stop: function () { clearInterval(timer); clearTimeout(yieldTimer); }
  };
}

/**
 * The cover's strongest colour (rgba w x h): hues counted over the coloured pixels, weighted by how vivid they are;
 * the most counted hue's average, made full and bright for the LEDs. A grey cover: a warm white.
 */
function coverColour(buf, w, h) {
  return dominantColour(buf, w, h);
}
function dominantColour(buf, w, h) {
  // the colour that fills the picture, black, white and grey left out: a hue histogram weighted by area (and
  // saturation), faces and their reddish shadows counting a third.
  // A picture with too little colour (a dim stage, grey streets) gives null: the lights stay the car's own colour.
  var BINS = 24, wsum = new Array(BINS).fill(0), rs = new Array(BINS).fill(0), gs = new Array(BINS).fill(0), bs = new Array(BINS).fill(0);
  var all = 0, coloured = 0;
  for (var y = 0; y < h; y += 2) {
    for (var x = 0; x < w; x += 2) {
      var o = (y * w + x) * 4, r = buf[o], g = buf[o + 1], b = buf[o + 2];
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx < 20) continue;                                     // black bars
      all++;
      var v = mx / 255, s = (mx - mn) / mx;
      if (v < 0.2 || s < 0.3) continue;
      var hh = hueOf([r, g, b]), wt = s * Math.min(1, v / 0.6);
      if ((hh <= 45 || hh >= 345) && s < 0.7) wt *= 0.33;         // skin
      coloured += wt;
      var bin = Math.floor(hh / (360 / BINS)) % BINS;
      wsum[bin] += wt; rs[bin] += r * wt; gs[bin] += g * wt; bs[bin] += b * wt;
    }
  }
  if (!all || coloured / all < 0.12) return null;
  var best = -1, bw = 0;
  for (var i = 0; i < BINS; i++) {
    var t = wsum[i] + 0.5 * (wsum[(i + 1) % BINS] + wsum[(i + BINS - 1) % BINS]);
    if (t > bw) { bw = t; best = i; }
  }
  if (best < 0 || wsum[best] < 1) return null;
  return ledColour(hueOf([rs[best] / wsum[best], gs[best] / wsum[best], bs[best] / wsum[best]]));
}
/** The picture's colours to choose from (tap on the cover): the automatic one first, then the other hues that fill
 *  a real part of it (at least 4 % of the strongest, 30 degrees apart), at most 4; null = the car's colour. */
function coverPalette(buf, w, h) {
  var BINS = 24, wsum = new Array(BINS).fill(0), rs = new Array(BINS).fill(0), gs = new Array(BINS).fill(0), bs = new Array(BINS).fill(0);
  for (var y = 0; y < h; y += 2) {
    for (var x = 0; x < w; x += 2) {
      var o = (y * w + x) * 4, r = buf[o], g = buf[o + 1], b = buf[o + 2];
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx < 51) continue;
      var s = (mx - mn) / mx;
      if (s < 0.25) continue;
      var bin = Math.floor(hueOf([r, g, b]) / (360 / BINS)) % BINS, wt = s * Math.min(1, mx / 153);
      wsum[bin] += wt; rs[bin] += r * wt; gs[bin] += g * wt; bs[bin] += b * wt;
    }
  }
  var tot = wsum.map(function (v, i) { return v + 0.5 * (wsum[(i + 1) % BINS] + wsum[(i + BINS - 1) % BINS]); });
  var order = tot.map(function (v, i) { return i; }).sort(function (a, b) { return tot[b] - tot[a]; });
  var out = [], used = [], first = coverColour(buf, w, h);
  if (first) { out.push(first); used.push(Math.floor(hueOf(first) / 15) % BINS); }
  for (var k = 0; k < order.length && out.length < 4; k++) {
    var i = order[k];
    if (!wsum[i] || tot[i] < 0.04 * tot[order[0]]) break;
    if (used.some(function (u) { var d = Math.abs(u - i); return Math.min(d, BINS - d) < 2; })) continue;
    used.push(i);
    out.push(ledColour(hueOf([rs[i] / wsum[i], gs[i] / wsum[i], bs[i] / wsum[i]])));
  }
  out.push(null);
  return out;
}
var WARM_WHITE = [254, 235, 215];
var LIN = []; for (var li = 0; li < 256; li++) LIN[li] = Math.pow(li / 255, 2.2);
/** A hue (degrees) as a full, bright LED colour: the hue kept (amber stays amber, not red). */
function ledColour(hh) {
  if (hh < 0) return [254, 200, 150];
  var k = function (n) { var q = (n + hh / 60) % 6; return Math.round(254 * (1 - Math.max(0, Math.min(1, q, 4 - q)))); };
  var c = [k(5), k(3), k(1)];
  // the car's LEDs make an orange look red: lift green for the warm hues (amber stays amber)
  if (hh > 10 && hh < 70) c[1] = Math.round(254 * Math.pow(c[1] / 254, 0.6));
  return c;
}

/** The cover's second colour, for the loud parts of the beat effect: the strongest hue at least 60 degrees from the
 * first, else the first's opposite. */
function secondColour(buf, w, h, first) {
  var c = coverColourExcept(buf, w, h, first);
  if (c) return c;
  var f = first || [254, 0, 0];
  return [254 - f[0], 254 - f[1], 254 - f[2]].map(function (v, i, a) { var mx = Math.max(a[0], a[1], a[2]) || 1; return Math.round(v * 254 / mx); });
}
function hueOf(c) {
  var r = c[0], g = c[1], b = c[2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx === mn) return -1;
  var hh = mx === r ? ((g - b) / (mx - mn)) % 6 : mx === g ? (b - r) / (mx - mn) + 2 : (r - g) / (mx - mn) + 4;
  return (hh * 60 + 360) % 360;
}
function coverColourExcept(buf, w, h, first) {
  var fh = first ? hueOf(first) : -1, BINS = 24, ws = new Array(BINS).fill(0), rs = new Array(BINS).fill(0), gs = new Array(BINS).fill(0), bs = new Array(BINS).fill(0);
  for (var y = 0; y < h; y += 3) for (var x = 0; x < w; x += 3) {
    var o = (y * w + x) * 4, c = [buf[o], buf[o + 1], buf[o + 2]], mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]);
    if (mx / 255 < 0.25 || (mx - mn) / (mx || 1) < 0.3) continue;
    var hh = hueOf(c);
    if (fh >= 0 && Math.min(Math.abs(hh - fh), 360 - Math.abs(hh - fh)) < 60) continue;
    var bin = Math.floor(hh / 15) % BINS, wt = (mx - mn) / mx;
    ws[bin] += wt; rs[bin] += c[0] * wt; gs[bin] += c[1] * wt; bs[bin] += c[2] * wt;
  }
  var best = -1, bw = 0;
  for (var i = 0; i < BINS; i++) if (ws[i] > bw) { bw = ws[i]; best = i; }
  if (best < 0 || ws[best] < 3) return null;
  var cc = [rs[best] / ws[best], gs[best] / ws[best], bs[best] / ws[best]], m2 = Math.max(cc[0], cc[1], cc[2]), n2 = Math.min(cc[0], cc[1], cc[2]);
  return cc.map(function (v) { var n = (v - n2) / Math.max(1, m2 - n2); return Math.round(254 * Math.pow(n, 1.4)); });
}

module.exports = { coverPalette: coverPalette, create: create, coverColour: coverColour, secondColour: secondColour };
