'use strict';
/**
 * yt_ui.js - the YouTube pages drawn on the canvas and tapped on the touchscreen:
 *  - keyboard: type a search (letters, digits, space, delete), "CAUTA" sends it
 *  - results: up to 10 videos, tap one to play it; the list is also the queue for "Urmatoarea"
 * Coordinates are the app's drawing px (ctx.onTap gives them so).
 */
var ROWS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
var W = 1600;

function fit(c, s, maxW, size) {
  s = String(s || '');
  if (c.textWidth(s, size, { literal: true }) <= maxW) return s;
  while (s.length > 4 && c.textWidth(s + '...', size, { literal: true }) > maxW) s = s.slice(0, -1);
  return s + '...';
}

function dur(d) {
  d = Math.round(+d || 0);
  if (!d) return '';
  return Math.floor(d / 60) + ':' + ('0' + d % 60).slice(-2);
}

// the kit's font has ASCII only (+ a few symbols): letters with diacritics become their base letter, the rest
// (emoji, other scripts) goes away; runs of spaces / separators are tidied
var MAP = { 'ș': 's', 'ş': 's', 'ț': 't', 'ţ': 't', 'Ș': 'S', 'Ş': 'S', 'Ț': 'T', 'Ţ': 'T', 'ă': 'a', 'â': 'a', 'î': 'i', 'Ă': 'A', 'Â': 'A', 'Î': 'I',
            'ß': 'ss', 'æ': 'ae', 'Æ': 'AE', 'ø': 'o', 'Ø': 'O', 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', '‘': "'", '’': "'", '“': '"', '”': '"', '„': '"' };
function clean(str) {
  var t = String(str == null ? '' : str).replace(/[\s\S]/g, function (c) { return MAP[c] || c; });
  try { t = t.normalize('NFD'); } catch (e) { /* no ICU: MAP covered Romanian */ }
  t = t.replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e–—…·×°]/g, ' ');
  return t.replace(/\s{2,}/g, ' ').replace(/^[\s|\-–—]+|[\s|\-–—]+$/g, '').trim();
}

function create() {
  var text = '', keys = [], rows = [], pressed = null, pressedAt = 0;

  // key layout: 4 rows of characters, then SPATIU / STERGE / CAUTA / INAPOI
  function layout() {
    keys = [];
    var top = 110, kh = 72, gap = 8;
    ROWS.forEach(function (r, ri) {
      // the last row also holds the backspace key (one letter, like a phone's), two keys wide
      var extra = ri === 3 ? 2 * 140 + gap : 0;
      var kw = 140, total = r.length * kw + (r.length - 1) * gap + (extra ? gap + extra : 0), x0 = (W - total) / 2;
      for (var i = 0; i < r.length; i++) keys.push({ k: r[i], label: r[i], x: x0 + i * (kw + gap), y: top + ri * (kh + gap), w: kw, h: kh });
      if (extra) keys.push({ k: 'del', label: '', icon: 'bksp', x: x0 + r.length * (kw + gap), y: top + ri * (kh + gap), w: extra, h: kh });
    });
    var y = top + 4 * (kh + gap), specials = [['space', 'SPATIU', 520], ['clr', 'STERGE TOT', 250], ['go', 'CAUTA', 320], ['back', 'INAPOI', 250]];
    var tw = specials.reduce(function (a, s) { return a + s[2]; }, 0) + gap * 3, x = (W - tw) / 2;
    specials.forEach(function (s) { keys.push({ k: s[0], label: s[1], x: x, y: y, w: s[2], h: kh }); x += s[2] + gap; });
  }
  layout();

  // the phone's backspace sign: a white tag pointing left with an X cut in it
  function backspace(c, cx, cy, bg) {
    var w = 74, h = 46, l = cx - w / 2, r = cx + w / 2, t = cy - h / 2, b = cy + h / 2, tip = 20;
    c.roundRect(l + tip - 1, t, w - tip + 1, h, 7, '#ffffff');
    c.quad([[l, cy], [l + tip, t], [l + tip, b], [l, cy]], '#ffffff');
    var xc = cx + tip / 2, d = 11;
    c.line(xc - d, cy - d, xc + d, cy + d, 6, bg);
    c.line(xc - d, cy + d, xc + d, cy - d, 6, bg);
  }

  function drawKeys(c, status) {
    c.roundRect(60, 20, W - 120, 70, 14, '#1e2a38');
    c.text((text || 'Scrie ce cauti...') + (Date.now() % 1000 < 500 ? '|' : ''), 90, 70, 38, text ? '#ffffff' : '#7f8c8d', { literal: true });
    if (status) c.text(fit(c, status, 600, 24), W - 90, 64, 24, '#f5b041', { literal: true, align: 'right' });
    keys.forEach(function (k) {
      var on = pressed === k && Date.now() - pressedAt < 180;
      var col = k.k === 'go' ? '#1f8b4c' : k.k === 'clr' ? '#922b21' : (k.k.length > 1 ? '#34495e' : '#2c3e50');
      c.roundRect(k.x, k.y, k.w, k.h, 12, on ? '#5dade2' : col);
      if (k.icon === 'bksp') { backspace(c, k.x + k.w / 2, k.y + k.h / 2, on ? '#5dade2' : col); return; }
      c.text(k.label, k.x + k.w / 2, k.y + k.h / 2 + 13, k.label.length > 1 ? 28 : 38, '#ffffff', { literal: true, align: 'center' });
    });
  }

  // returns 'search' | 'back' | null
  function tapKeys(x, y) {
    var k = keys.filter(function (o) { return x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h; })[0];
    if (!k) return null;
    pressed = k; pressedAt = Date.now();
    if (k.k === 'space') { if (text.length < 80 && text && text.slice(-1) !== ' ') text += ' '; return null; }
    if (k.k === 'del') { text = text.slice(0, -1); return null; }
    if (k.k === 'clr') { text = ''; return null; }
    if (k.k === 'go') return text.trim() ? 'search' : null;
    if (k.k === 'back') return 'back';
    if (text.length < 80) text += k.k.toLowerCase();
    return null;
  }

  // results: 2 columns x 5 rows
  function drawResults(c, results, playing, status) {
    rows = [];
    c.text(fit(c, 'Rezultate pentru: ' + text, 640, 34), 60, 60, 34, '#ffffff', { literal: true });
    if (status) c.text(fit(c, status, 330, 24), 1080, 56, 24, '#f5b041', { literal: true, align: 'right' });
    var cw = 730, rh = 80, gap = 10;
    (results || []).slice(0, 10).forEach(function (r, i) {
      var col = i % 2, row = Math.floor(i / 2), x = 60 + col * (cw + 20), y = 90 + row * (rh + gap);
      var on = playing && playing === r.id;
      c.roundRect(x, y, cw, rh, 12, on ? '#1f8b4c' : '#1e2a38');
      c.text(fit(c, (i + 1) + '. ' + r.title, cw - 40, 28), x + 20, y + 36, 28, '#ffffff', { literal: true });
      c.text(fit(c, (r.channel || '') + (dur(r.duration) ? '  ·  ' + dur(r.duration) : ''), cw - 40, 22), x + 20, y + 66, 22, '#aab7c4', { literal: true });
      rows.push({ i: i, x: x, y: y, w: cw, h: rh });
    });
    if (!results || !results.length) c.text('Caut...', W / 2, 300, 40, '#7f8c8d', { literal: true, align: 'center' });
  }

  function tapResults(x, y) {
    var r = rows.filter(function (o) { return x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h; })[0];
    return r ? r.i : -1;
  }

  return {
    drawKeys: drawKeys, tapKeys: tapKeys, drawResults: drawResults, tapResults: tapResults,
    text: function () { return text; },
    // where the keys and the result rows are (for the iDrive controller)
    keyRects: function () { return keys; }, resultRects: function () { return rows; }
  };
}

module.exports = { create: create, dur: dur, clean: clean };
