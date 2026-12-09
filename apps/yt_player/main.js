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
var ytUi = require('./yt_ui');
var wheel = require('./wheel');

// the test picture of the ytp-player tool (mgu-render draws it; the software path draws a black box)
var VIDEO_ID = 1, VIDEO_PATH = '/dev/shm/mgu-video-ytplayer';
rec.setVideo(VIDEO_ID, VIDEO_PATH);
// the YouTube picture: RideTube's ytdec writes it here (ytp-player 0.9+ runs it)
var YT_VIDEO_ID = 2;
// media player only: no video download, no picture (set true to bring the video back)
var VIDEO_ON = false;
rec.setVideo(YT_VIDEO_ID, '/dev/shm/mgu-video-ridetube');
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
      // first: what pause and the title need (catalog shapes, RideTube's own calls from the ytp-probe report)
      // the live log first (newest at the top), the catalog / RideTube details after it
      var live = [];
      // the last YouTube download, with its timeline: what took how long
      var ys0 = playerStatus(), yf0 = ys0 && ys0.fetch;
      if (yf0 && yf0.op !== 'search') {
        live.push('## DESCARCARE (YT Player video ' + (ys0.version || '?') + ', client ' + (yf0.client || '?') + ', ' + (yf0.prefetched ? 'in avans' : (yf0.secs || '?') + ' s') + ')');
        (yf0.tl || []).forEach(function (x) { live = live.concat(wrap(x, 105)); });
        if (yf0.worker) live = live.concat(wrap('  ' + yf0.worker, 105));
      }
      live.push('## AUDIO LIVE (cele mai noi sus)');
      if (audio) { var al2 = audio.lines(); live = live.concat(al2.slice(0, 4)); al2.slice(4).reverse().forEach(function (x) { live = live.concat(wrap(x, 105)); }); }
      // video decoder survey (ytp-probe section VIDEO)
      try {
        var pv = fs.readFileSync('/run/ytp-probe/status.txt', 'utf8').split('\n'), inVid = false;
        live.push('## VIDEO (decodor)');
        pv.forEach(function (x) { if (/^## VIDEO/.test(x)) inVid = true; else if (/^## /.test(x)) inVid = false; else if (inVid) live = live.concat(wrap(x.trim(), 105)); });
      } catch (e) { /* */ }
      var vst = playerStatus(), vv = vst && vst.video;
      if (vst && vst.prefetch) { live.push('## URMATOAREA (descarcata in avans)'); live = live.concat(wrap(JSON.stringify(vst.prefetch), 105)); }
      if (vst && vst.fetch && vst.fetch.prefetched) live.push('piesa curenta: luata din descarcarea in avans');
      if (vv) {
        live.push('## VIDEO (redare)');
        ['state', 'id', 'pos', 'shown', 'meta', 'fetched', 'stats'].forEach(function (k) { if (vv[k] != null) live = live.concat(wrap(k + ': ' + vv[k], 105)); });
        (vv.log || []).forEach(function (x) { live = live.concat(wrap(x, 105)); });
        if (vv.notes) { live.push('-- ytfetch stream:'); vv.notes.forEach(function (x) { live = live.concat(wrap(x, 105)); }); }
      }
      live.push('## VOLAN (interfete din masina)');
      // steering wheel: catalog interfaces with keys / buttons (from the ytp-probe report, section VOLAN)
      try {
        var pr2 = fs.readFileSync('/run/ytp-probe/status.txt', 'utf8').split('\n'), inV = false;
        pr2.forEach(function (x) { if (/^## VOLAN/.test(x)) inV = true; else if (/^## /.test(x)) inV = false; else if (inV) live = live.concat(wrap(x.trim(), 105)); });
      } catch (e) { /* */ }
      try {
        fs.readFileSync('/run/ytp-probe/status.txt', 'utf8').split('\n').filter(function (x) { return /\[ytd\.js (buttonEventForward|mmpRequestFocus|uopRestriction)\]/.test(x); })
          .forEach(function (x) { live = live.concat(wrap(x.trim(), 105)); });
      } catch (e) { /* */ }
      if (audio) audio.catalogNotes().forEach(function (x) { live = live.concat(wrap('catalog: ' + x, 105)); });

      var yst = ytReq ? playerStatus() : null, yf = yst && yst.fetch;
      if (yf) {
        live.push('## YOUTUBE (' + yf.state + ')');
        ['q', 'client', 'secs', 'uid', 'ca', 'df', 'mounted', 'tag', 'error', 'file', 'title', 'acodec', 'abr', 'asr', 'size', 'cmd'].forEach(function (k) { if (yf[k]) live = live.concat(wrap(k + ': ' + yf[k], 105)); });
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

    var audio = audioTest.create(ctx);
    var ui = ytUi.create();
    // view: 'player' (page 0), 'keys' (search keyboard), 'results'; page >= 1 = diagnostic
    var view = 'player';
    ctx.ui.onClick('BTN_NEXT', function () {          // Diagnostic: through the pages, then back to the player
      if (view !== 'player') { view = 'player'; page = 1; return; }
      page = (page + 1) % pages();
    });
    ctx.ui.onClick('BTN_SEARCH', function () { page = 0; view = 'keys'; viewAt = Date.now(); });
    ctx.ui.onClick('BTN_PAUSE', function () {
      var st = audio.state();
      var playing = /STATE_PLAY/.test(st) && !audio.isMuted();
      audio.button(playing ? 'PAUSE' : 'PLAY').then(function (r) { if (r === 'refetch' && qi >= 0) playIndex(qi); });
    });
    ctx.ui.onClick('BTN_SKIP', function () { playIndex(qi + 1); });
    // hard keys (console |<< >>|, steering wheel) from the car's control-elements services
    var keys = wheel.create(ctx, audio.log);
    keys.onKey(function (d, f) { audio.log('-> ' + d + ' (' + f + ')'); if (queue.length) playIndex(qi + (d === 'NEXT' ? 1 : -1)); });
    // steering wheel: next / previous / play-pause, whatever names this firmware forwards
    var lastKey = 0;
    // with the next songs in the player's playlist, the wheel's next/prev make the player switch item itself:
    // its path then names a song id we have not fetched yet -> fetch and play that one
    audio.onItem(function (v) {
      var txt = JSON.stringify(v || ''), id = null;
      queue.forEach(function (x, i) { if (txt.indexOf(x.id) >= 0 && i !== qi && !/\.m4a|\.webm/.test(txt)) id = i; });
      if (id !== null) playIndex(id);
    });
    audio.onKey(function (v) {
      var k = JSON.stringify(v || '').toUpperCase(), t = Date.now();
      if (/RELEASE/.test(k) && /PRESS/.test(k) === false && t - lastKey < 600) return;   // one action per press
      if (/"PRESS"|PRESS_SHORT|SHORT/.test(k) || !/RELEASE|LONG/.test(k)) {
        lastKey = t;
        if (/ITEM_NEXT|NEXT|FORWARD|SKIP_F/.test(k)) playIndex(qi + 1);
        else if (/ITEM_PREV|PREV|BACK|SKIP_B/.test(k)) playIndex(qi - 1);
        else if (/PAUSE|PLAY/.test(k)) {
          var st = audio.state();
          audio.button(/STATE_PLAY/.test(st) && !audio.isMuted() ? 'PAUSE' : 'PLAY').then(function (r) { if (r === 'refetch' && qi >= 0) playIndex(qi); });
        }
      }
    });

    // YouTube: ytp-player runs yt-dlp (search, or fetch the audio into the media engine's tmpfs); we play it
    var ytReq = 0, ytOp = '', ytPlayed = 0, playingId = '', botRetry = 0, ytLine = '', ytLast = 0, ytSkipped = 0, skipRun = 0;
    var results = [], queue = [], qi = -1, now = null, endedAt = 0, wasPlaying = false, playStart = 0, playedMs = 0, lastTick = 0, viewAt = 0;
    function request(op, q) {
      ytReq = Date.now(); ytOp = op;
      try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-request.json'), JSON.stringify({ op: op, q: q, t: ytReq, keep: op === 'search' && now ? now.id : '' })); ytLine = op === 'search' ? 'Caut "' + q + '"...' : 'Descarc...'; }
      catch (e) { ytLine = 'nu pot scrie cererea: ' + e.message; }
    }
    // fromResults: a tap in the list makes that list the queue; otherwise next/auto-next stay in the queue
    function playIndex(i, fromResults) {
      botRetry = 0;
      if (fromResults) queue = results.slice();
      if (!queue.length) { ytLine = 'Cauta intai ceva (butonul Cauta)'; return; }
      qi = (i + queue.length) % queue.length;
      now = queue[qi];
      view = 'player'; page = 0;
      request('play', now.id);
    }
    ctx.onTap(function (x, y) {
      if (page !== 0 || Date.now() - viewAt < 700) return;
      if (view === 'keys') {
        var r = ui.tapKeys(x, y);
        if (r === 'search') { results = []; view = 'results'; viewAt = Date.now(); request('search', ui.text()); }
        else if (r === 'back') view = 'player';
      } else if (view === 'results') {
        var i = ui.tapResults(x, y);
        if (i >= 0) { viewAt = Date.now(); playIndex(i, true); }
      }
    });
    function ytWatch(st) {
      var f = st && st.fetch;
      if (!ytReq) return;
      if (!f || f.t !== ytReq) { ytLine = 'astept componenta YT Player video (0.7.0+)...'; return; }
      if (f.state === 'descarc' || f.state === 'caut') ytLine = (f.op === 'search' ? 'Caut... ' : 'Descarc ' + (now ? now.title : '') + '... ') + ((f.log || []).slice(-1)[0] || '');
      else if (f.state === 'eroare') {
        ytLine = 'eroare: ' + (f.error || '') + ' ' + ((f.log || []).slice(-1)[0] || '');
        // a video YouTube will not give (unavailable, private, age-gated): skip to the next one, at most 5 in a row
        var why = ((f.log || []).join(' ') + ' ' + (f.error || ''));
        // YouTube's "Sign in to confirm you're not a bot" is not the clip's fault: the same clip again, twice at most
        var bot = /not a bot|confirm you.re not|format is not available/i.test(why);
        if (bot && f.op !== 'search' && ytSkipped !== ytReq) {
          ytSkipped = ytReq;
          if (botRetry < 2 && now) { botRetry++; audio.log('YouTube cere verificare (bot), reincerc ' + botRetry + '/2'); var rid = now.id; setTimeout(function () { if (now && now.id === rid) request('play', rid); }, 4000); }
          else ytLine = 'YouTube cere verificare (bot): incearca din nou peste un minut';
        } else if (!bot && f.op !== 'search' && ytSkipped !== ytReq && skipRun < 5 && queue.length > 1 && /not available|unavailable|private|sign in|confirm your age|removed|copyright/i.test(why)) {
          ytSkipped = ytReq; skipRun++;
          audio.log('clip indisponibil, sar la urmatorul');
          playIndex(qi + 1);
        }
      }
      else if (f.state === 'gata' && f.op === 'search') { ytLine = f.results.length + ' rezultate'; if (!results.length) results = f.results.map(function (r) { return { id: r.id, title: ytUi.clean(r.title), channel: ytUi.clean(r.channel), duration: r.duration }; }); }
      else if (f.state === 'gata') {
        ytLine = (f.acodec || '?') + ' ' + (f.abr ? Math.round(f.abr) + ' kbps' : '') + ' ' + (f.asr ? f.asr + ' Hz' : '') + (f.prefetched ? '   ·   descarcata in avans' : (f.secs ? '   ·   descarcata in ' + f.secs + ' s' : ''));
        if (ytPlayed !== ytReq) {
          ytPlayed = ytReq; skipRun = 0; botRetry = 0;
          var meta = { id: f.id || (now && now.id), title: f.title || (now && now.title), artist: f.channel || (now && now.channel) };
          var shown = { title: ytUi.clean(meta.title), channel: ytUi.clean(meta.artist) };
          if (!now) now = { id: meta.id, title: shown.title, channel: shown.channel };
          wasPlaying = false; playedMs = 0; playStart = Date.now();
          meta.next = queue.slice(qi + 1, qi + 6).map(function (x) { return { id: x.id, title: x.title, artist: x.channel }; });
          audio.playPath(f.file, meta); playingId = meta.id;
          // the next song of the queue is downloaded beforehand (ytp-player 0.11.0+), so it starts at once
          var nx = queue.length > 1 ? queue[(qi + 1) % queue.length] : null;
          if (nx && nx.id !== meta.id) {
            try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-prefetch.json'), JSON.stringify({ t: Date.now(), id: nx.id, keep: meta.id })); } catch (e) { /* */ }
          }
        }
      }
    }
    // the song ended (PLAY then STOP, not a pause): the next one in the results
    // the song really ended: it played (counted only while PLAY) close to its full length, then STOP.
    // Never while a new song is being fetched or started (the player stops briefly for each new file).
    function autoNext() {
      var st = audio.state(), t = Date.now();
      var playing = /STATE_PLAY/.test(st);
      if (playing && lastTick) playedMs += t - lastTick;
      lastTick = t;
      if (playing) wasPlaying = true;
      var busy = ytReq && ytPlayed !== ytReq;              // a fetch in flight
      if (busy || t - playStart < 15000) return;
      var dur = (now && +now.duration) || 0;
      var nearEnd = dur ? playedMs >= (dur - 8) * 1000 : playedMs >= 60000;
      if (wasPlaying && nearEnd && /STATE_STOP/.test(st) && queue.length && t - endedAt > 5000) {
        endedAt = t; wasPlaying = false;
        playIndex(qi + 1);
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
      if (!ytLast || Date.now() - ytLast > 1000) {
        ytLast = Date.now(); if (ytReq) ytWatch(playerStatus()); autoNext();
        // video: the song playing, its position and whether the picture may show (parked)
        var vid = VIDEO_ON && now && playingId && now.id === playingId;   // the video only for the song that already plays (never while the next one downloads)
        try {
          fs.writeFileSync(path.join(ctx.dataDir, 'yt-video.json'), JSON.stringify(vid ? {
            id: now.id, pos: audio.position(), at: Date.now(), playing: /STATE_PLAY/.test(audio.state()) && !audio.isMuted(), show: ok && page === 0 && view === 'player'
          } : { at: Date.now() }));
        } catch (e) { /* */ }
      }

      if (page === 0 && view === 'keys') {
        ui.drawKeys(c, ytLine);
      } else if (page === 0 && view === 'results') {
        ui.drawResults(c, results, now && now.id, ytLine);
      } else if (page === 0) {
        c.text('YT Player', 60, 80, 52, '#ffffff', { literal: true });
        var color = VIDEO_ON ? (ok ? '#2ecc71' : '#f39c12') : '#2e86de';
        var label = !VIDEO_ON ? 'Media player' : ok ? 'PARCAT (P) - video permis' : (moving ? 'IN MERS - doar audio' : 'Pune in P pentru video');
        c.roundRect(60, 120, 780, 130, 24, color);
        c.text(label, 450, 205, 48, '#000000', { literal: true, align: 'center' });
        var spd = (typeof d.speed === 'number') ? Math.round(d.speed) + ' km/h' : '-- km/h';
        c.text('Viteza: ' + spd + '    Treapta: ' + (d.stage || '?') + (d.demo ? '   (DEMO)' : ''),
               60, 320, 38, '#bbbbbb', { literal: true });
        if (!ps || Date.now() - ps.lastRead > 1000) ps = { st: playerStatus(), lastRead: Date.now() };
        var st = ps.st;
        if (!st) c.text('Componenta YT Player video nu ruleaza (Store > Outils)', 60, 390, 28, '#f39c12', { literal: true });
        var stt = audio.state().replace(/"|PLAYER_STATE_/g, '');
        if (now) {
          c.text(fit(c, now.title, 800, 34), 60, 395, 34, '#ffffff', { literal: true });
          c.text(fit(c, (now.channel || now.artist || '') + (qi >= 0 ? '   ·   ' + (qi + 1) + '/' + queue.length : '') + '   ·   ' + stt, 800, 26), 60, 435, 26, '#aab7c4', { literal: true });
        } else c.text('Apasa "Cauta" si scrie ce vrei sa asculti', 60, 410, 30, '#aab7c4', { literal: true });
        if (ytLine) c.text(fit(c, ytLine, 800, 22), 60, 490, 22, '#f5b041', { literal: true });
        // the picture: only while parked (and only when the video is on)
        c.roundRect(900, 120, 640, 360, 16, '#111111');
        if (!VIDEO_ON) {
          c.text('YT', 1220, 290, 120, '#e62117', { literal: true, align: 'center' });
          c.text('Doar sunet', 1220, 380, 32, '#777777', { literal: true, align: 'center' });
        } else
        { var vs = st && st.video;
        if (ok && vs && vs.state === 'play') {
          c.video(YT_VIDEO_ID, 900, 120, 640, 360, 16);
        } else if (ok && !now && st && st.ok) {
          c.video(VIDEO_ID, 900, 120, 640, 360, 16);
        } else {
          c.text(!ok ? 'Imagine oprita in mers' : (vs && vs.state !== 'oprit' ? 'Video: ' + vs.state + '...' : 'Fara video'), 1220, 310, 32, '#777777', { literal: true, align: 'center' });
        } }
      } else {
        var total = pages() - 1;
        c.text('Diagnostic ' + page + '/' + total, 60, 70, 44, '#ffffff', { literal: true });
        c.text('v0.18.4', W - 60, 70, 30, '#666666', { literal: true, align: 'right' });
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
