'use strict';
/**
 * YT Player
 *  - pagina 0: stare parcare/mers (imaginea va fi permisa doar parcat; kit/parked: peste 3 km/h = in mers)
 *  - paginile 1..N: diagnostic video/audio al unitatii (media_check.js), salvat si in data/diag.txt
 */
var fs = require('fs');
var path = require('path');
var mgu = require('./kit/mgu');
var Car = require('./kit/car');
var parkedMod = require('./kit/parked');
var mediaCheck = require('./media_check');
var rec = require('./kit/record');
var audioTest = require('./audio_test');

// the test picture of the ytp-player tool (mgu-render draws it; the software path draws a black box)
var VIDEO_ID = 1, VIDEO_PATH = '/dev/shm/mgu-video-ytplayer';
rec.setVideo(VIDEO_ID, VIDEO_PATH);
function playerStatus() {
  try { return JSON.parse(fs.readFileSync('/run/ytp-player/status.json', 'utf8')); } catch (e) { return null; }
}

var W = 1600, H = 520;
var LINE_H = 34, LINE_SIZE = 27, TOP = 112;
var PER_PAGE = Math.floor((H - TOP - 10) / LINE_H);

function fit(c, s, maxW, size) {
  s = String(s);
  if (c.textWidth(s, size, { literal: true }) <= maxW) return s;
  while (s.length > 4 && c.textWidth(s + '...', size, { literal: true }) > maxW) s = s.slice(0, -1);
  return s + '...';
}

mgu.run({
  start: function (ctx) {
    var car = null, parked = null;
    try {
      parked = parkedMod.watch(ctx, ctx.log);
      car = new Car(ctx, ['speed', 'gear']);
    } catch (e) {
      ctx.log.error('init failed: ' + (e && e.stack || e));
    }

    var lines = null;          // diagnosticul, cand e gata
    var page = 0;              // 0 = stare, 1.. = diagnostic
    function pages() { return 1 + Math.max(1, Math.ceil(allLines().length / PER_PAGE)); }
    // diagnostic pages: first the live audio lines (player + audio manager connections), then the report
    function wrap(t, n) { var out = []; t = String(t); while (t.length > n) { out.push(t.slice(0, n)); t = '  ' + t.slice(n); } out.push(t); return out; }
    function allLines() {
      var live = ['## AUDIO LIVE (Test sunet / CarPlay)'];
      if (audio) audio.lines().forEach(function (x) { live = live.concat(wrap(x, 105)); });
      var yst = ytReq ? playerStatus() : null, yf = yst && yst.fetch;
      if (yf) {
        live.push('## YOUTUBE (' + yf.state + ')');
        ['q', 'uid', 'ca', 'error', 'file', 'title', 'acodec', 'abr', 'asr', 'size', 'cmd'].forEach(function (k) { if (yf[k]) live = live.concat(wrap(k + ': ' + yf[k], 105)); });
        (yf.tools || []).forEach(function (x) { live = live.concat(wrap('unealta: ' + x, 105)); });
        (yf.log || []).forEach(function (x) { live = live.concat(wrap(x, 105)); });
      }
      return live.concat(lines || ['Diagnostic in lucru...']);
    }

    function runChecks() {
      lines = null;
      try {
        mediaCheck.collect(function (L) {
        lines = L;
        ctx.log.info('diagnostic: ' + L.length + ' linii');
        try { fs.writeFileSync(path.join(ctx.dataDir, 'diag.txt'), L.join('\n') + '\n'); } catch (e) { ctx.log.warn('diag.txt: ' + e.message); }
        L.forEach(function (x) { ctx.log.info('DIAG ' + x); });
        }, { dataDir: ctx.dataDir });
      } catch (e) {
        lines = ['diagnostic esuat: ' + e.message];
        ctx.log.error('diagnostic: ' + (e && e.stack || e));
      }
    }
    runChecks();

    ctx.ui.onClick('BTN_NEXT', function () { page = (page + 1) % pages(); });
    var audio = audioTest.create(ctx);
    ctx.ui.onClick('BTN_SOUND', function () { page = 0; audio.play(); });
    ctx.ui.onClick('BTN_RERUN', function () { page = 1; runChecks(); });
    // YouTube test: ytp-player fetches the audio (yt-dlp) into the media engine's tmpfs; we play it when ready
    var YT_QUERY = 'ytsearch1:Daft Punk Giorgio by Moroder official audio';
    var ytReq = 0, ytPlayed = 0, ytLine = '', ytLast = 0;
    ctx.ui.onClick('BTN_YT', function () {
      page = 0;
      ytReq = Date.now();
      try { fs.writeFileSync(require('path').join(ctx.dataDir, 'yt-request.json'), JSON.stringify({ q: YT_QUERY, t: ytReq })); ytLine = 'YouTube: cerere trimisa...'; }
      catch (e) { ytLine = 'YouTube: nu pot scrie cererea: ' + e.message; }
    });
    function ytWatch(st) {
      var f = st && st.fetch;
      if (!ytReq) return;
      if (!f || f.t !== ytReq) { ytLine = 'YouTube: astept componenta YT Player video (0.6.0+)...'; return; }
      var info = f.title ? f.title + ' | ' + (f.acodec || '?') + ' ' + (f.abr ? Math.round(f.abr) + ' kbps' : '') + ' ' + (f.asr ? f.asr + ' Hz' : '') : '';
      if (f.state === 'descarc' || f.state === 'caut') ytLine = 'YouTube: descarc... ' + ((f.log || []).slice(-1)[0] || '');
      else if (f.state === 'eroare') ytLine = 'YouTube eroare: ' + (f.error || '') + ' ' + ((f.log || []).slice(-1)[0] || '');
      else if (f.state === 'gata') {
        ytLine = 'YouTube: ' + info;
        if (ytPlayed !== ytReq) { ytPlayed = ytReq; audio.playPath(f.file, f.title); }
      }
    }

    var last = null;
    var ps = null;

    ctx.loop('MAIN', 10, function () {
      var d = car ? car.data() : {};
      var moving = parked ? parked.moving() : true;   // fara verificare = blocat
      // imaginea doar in P: oprit la semafor in D nu e parcat
      var ok = !moving && d.stage === 'P';
      if (ok !== last) { ctx.log.info(ok ? 'PARCAT - video permis' : 'IN MERS - video blocat'); last = ok; }

      var c = ctx.canvas(W, H);
      c.clear('#000000');
      if (page >= pages()) page = 0;
      // the YouTube fetch is watched on every page
      if (ytReq && (!ytLast || Date.now() - ytLast > 1000)) { ytLast = Date.now(); ytWatch(playerStatus()); }

      if (page === 0) {
        c.text('YT Player', 60, 80, 52, '#ffffff', { literal: true });
        var color = ok ? '#2ecc71' : '#f39c12';
        var label = ok ? 'PARCAT (P) - video permis' : (moving ? 'IN MERS - doar audio' : 'Pune in P pentru video');
        c.roundRect(60, 120, 780, 130, 24, color);
        c.text(label, 450, 205, 48, '#000000', { literal: true, align: 'center' });
        var spd = (typeof d.speed === 'number') ? Math.round(d.speed) + ' km/h' : '-- km/h';
        c.text('Viteza: ' + spd + '    Treapta: ' + (d.stage || '?') + (d.demo ? '   (DEMO)' : ''),
               60, 320, 38, '#bbbbbb', { literal: true });
        if (!ps || Date.now() - ps.lastRead > 1000) ps = { st: playerStatus(), lastRead: Date.now() };
        var st = ps.st;
        var pl = !st ? 'ytp-player: nu ruleaza (Store > Outils)' :
          (st.ok ? 'ytp-player ' + st.version + ': ' + st.w + 'x' + st.h + ' @ ' + st.fps + ' fps, cadre ' + st.frames : 'ytp-player: eroare ' + (st.error || '?'));
        c.text(pl, 60, 390, 30, st && st.ok ? '#2ecc71' : '#f39c12', { literal: true });
        var al = audio.lines();
        for (var ai = 0; ai < al.length && ai < 3; ai++) c.text(fit(c, al[ai], 800, 22), 60, 432 + ai * 28, 22, '#5dade2', { literal: true });
        var ev = al.slice(4);
        if (ytLine) c.text(fit(c, ytLine, 800, 22), 60, 515, 22, '#ff5555', { literal: true });
        else if (ev.length) c.text(fit(c, ev[ev.length - 1], 800, 22), 60, 515, 22, '#f5b041', { literal: true });
        // the picture: only while parked
        c.roundRect(900, 120, 640, 360, 16, '#111111');
        if (ok && st && st.ok) {
          c.video(VIDEO_ID, 900, 120, 640, 360, 16);
        } else {
          c.text(ok ? 'Fara semnal video' : 'Imagine oprita in mers', 1220, 310, 36, '#777777', { literal: true, align: 'center' });
        }
      } else {
        var total = pages() - 1;
        c.text('Diagnostic ' + page + '/' + total, 60, 70, 44, '#ffffff', { literal: true });
        c.text('v0.10.3', W - 60, 70, 30, '#666666', { literal: true, align: 'right' });
        var from = (page - 1) * PER_PAGE;
        var chunk = allLines().slice(from, from + PER_PAGE);
        chunk.forEach(function (s, i) {
          var head = s.charAt(0) === '#';
          var sub = s.indexOf('## ') === 0;
          var col = sub ? '#f5b041' : head ? '#5dade2' : (s.indexOf('[DA]') === 0 ? '#2ecc71' : '#dddddd');
          c.text(fit(c, sub ? s.slice(3) : head ? s.slice(2) : s, W - 120, LINE_SIZE), 60, TOP + i * LINE_H + LINE_SIZE, LINE_SIZE, col, { literal: true });
        });
      }
      return ctx.ui.image('MAIN_GFX', c);
    });
  }
});
