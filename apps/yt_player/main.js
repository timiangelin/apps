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
var volume = require('./volume');
var qr = require('./qr');

// the test picture of the ytp-player tool (mgu-render draws it; the software path draws a black box)
var VIDEO_ID = 1, VIDEO_PATH = '/dev/shm/mgu-video-ytplayer';
rec.setVideo(VIDEO_ID, VIDEO_PATH);
// the YouTube picture: RideTube's ytdec writes it here (ytp-player 0.9+ runs it)
var YT_VIDEO_ID = 2;
// the song's picture (YouTube's thumbnail, 320x180 RGBA from ytp-player 0.14.0+)
var THUMB_ID = 3, THUMB_W = 320, THUMB_H = 180;
var CTRL = { prev: 860, play: 1070, next: 1280, y: 400 };
var PHONE_BTN = { x: 60, y: 430, w: 250, h: 62 };
var FAST_BTN = { x: 330, y: 430, w: 230, h: 62 };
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
    var vol = volume.create(ctx, function (t) { audio.log(t); });
    // view: 'player' (page 0), 'keys' (search keyboard), 'results'; page >= 1 = diagnostic
    var view = 'player';
    ctx.ui.onClick('BTN_NEXT', function () {          // Diagnostic: through the pages, then back to the player
      if (view !== 'player') { view = 'player'; page = 1; return; }
      page = (page + 1) % pages();
    });
    ctx.ui.onClick('BTN_SEARCH', function () { page = 0; view = 'keys'; viewAt = Date.now(); });
    function togglePause() {
      var st = audio.state();
      var playing = /STATE_PLAY/.test(st) && !audio.isMuted();
      audio.button(playing ? 'PAUSE' : 'PLAY').then(function (r) { if (r === 'refetch' && qi >= 0) playIndex(qi); });
    }
    ctx.ui.onClick('BTN_PAUSE', togglePause);
    ctx.ui.onClick('BTN_SKIP', function () { playIndex(qi + 1); });
    // hard keys (console |<< >>|, steering wheel) from the car's control-elements services
    var keys = wheel.create(ctx, audio.log);
    keys.onKey(function (d, f) {
      audio.log('-> ' + d + ' (' + f + ')' + (audio.ownsAudio() ? '' : ': ignorat, alta sursa canta'));
      if (queue.length && playingId && audio.ownsAudio()) playIndex(qi + (d === 'NEXT' ? 1 : -1));
    });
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
    var stopAt = 0, lastRecover = 0;
    var results = [], queue = [], qi = -1, now = null, endedAt = 0, wasPlaying = false, playStart = 0, playedMs = 0, lastTick = 0, viewAt = 0;
    // settings kept in the app's data folder: fast = quick start (the first seconds, the rest while it plays)
    var settingsYT = { fast: false };
    try { settingsYT = Object.assign(settingsYT, JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'yt-settings.json'), 'utf8'))); } catch (e) { /* defaults */ }
    function saveSettings() { try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-settings.json'), JSON.stringify(settingsYT)); } catch (e) { /* */ } }
    function request(op, q) {
      ytReq = Date.now(); ytOp = op;
      try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-request.json'), JSON.stringify({ op: op, q: q, t: ytReq, fast: op === 'play' && !!settingsYT.fast, keep: op === 'search' && now ? now.id : '' })); ytLine = op === 'search' ? 'Caut "' + q + '"...' : 'Descarc...'; }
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
      else if (view === 'phone') { view = 'player'; viewAt = Date.now(); }
      else if (view === 'player' && !VIDEO_ON && x >= FAST_BTN.x && x <= FAST_BTN.x + FAST_BTN.w && y >= FAST_BTN.y && y <= FAST_BTN.y + FAST_BTN.h) {
        settingsYT.fast = !settingsYT.fast; saveSettings(); viewAt = Date.now();
        audio.log('pornire rapida: ' + (settingsYT.fast ? 'DA' : 'NU'));
      }
      else if (view === 'player' && !VIDEO_ON && x >= PHONE_BTN.x && x <= PHONE_BTN.x + PHONE_BTN.w && y >= PHONE_BTN.y && y <= PHONE_BTN.y + PHONE_BTN.h) {
        view = 'phone'; viewAt = Date.now(); remoteSwitch(true);
      }
      else if (view === 'player' && !VIDEO_ON) {
        // the three round buttons of the now-playing screen
        var bx = [CTRL.prev, CTRL.play, CTRL.next];
        for (var b = 0; b < 3; b++) {
          if (Math.abs(x - bx[b]) <= 80 && Math.abs(y - CTRL.y) <= 80) {
            viewAt = Date.now();
            if (b === 1) togglePause();
            else if (queue.length) playIndex(qi + (b === 0 ? -1 : 1));
            break;
          }
        }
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
        ytLine = (f.acodec || '?') + ' ' + (f.abr ? Math.round(f.abr) + ' kbps' : '') + ' ' + (f.asr ? f.asr + ' Hz' : '') + (f.prefetched ? '   ·   descarcata in avans' : (f.secs ? '   ·   descarcata in ' + f.secs + ' s' : '')) + (f.parts > 1 ? '   ·   mix: partea ' + (f.part || 1) + ' / ' + f.parts : '') + (f.growing ? '   ·   pornire rapida (' + (f.secs || '?') + ' s)' + (f.grown ? ', descarcata toata' : ', se descarca restul...') : '');
        if (ytPlayed !== ytReq) {
          ytPlayed = ytReq; skipRun = 0; botRetry = 0;
          // the car's player and the cluster get the short song name and the artist (ytp-player 0.15.0+), the screen keeps the full title
          var meta = { id: f.id || (now && now.id), title: f.song || f.title || (now && now.title), artist: f.artist || f.channel || (now && now.channel) };
          var shown = { title: ytUi.clean(meta.title), channel: ytUi.clean(meta.artist) };
          if (!now) now = { id: meta.id, title: shown.title, channel: shown.channel };
          wasPlaying = false; playedMs = 0; playStart = Date.now();
          // a long mix in parts (ytp-player 0.16.0+): which part plays, and their lengths
          if (now) { now.fastFile = !!f.growing; now.growing = !!f.growing && !f.grown; now.recovers = 0; }
          if (f.parts > 1 && now && now.id === meta.id) { now.parts = f.parts; now.part = f.part || 1; now.partSecs = f.partSecs || []; }
          else if (now) { now.parts = 0; now.part = 0; }
          // while more parts follow, the car's player gets no next songs (it would move on to them by itself)
          meta.next = now && now.parts && now.part < now.parts ? [] : queue.slice(qi + 1, qi + 6).map(function (x) { return { id: x.id, title: x.title, artist: x.channel }; });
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
      // quick start: if the car's player stopped before the end (it may have read the file while it was still
      // growing), play it again from where it was; logged, so we learn how the player takes a growing file
      if (/STATE_STOP/.test(st)) { if (!stopAt) stopAt = t; } else stopAt = 0;
      if (now && now.fastFile && wasPlaying && stopAt && t - stopAt > 1500 && !audio.isMuted() && t - lastRecover > 4000 && (now.recovers || 0) < 20) {
        var dur0 = ((+now.duration) || 0) * 1000;
        if (dur0 && playedMs < dur0 - 10000) {
          lastRecover = t; now.recovers = (now.recovers || 0) + 1;
          audio.log('rapid: playerul s-a oprit la ' + Math.round(playedMs / 1000) + ' s din ' + Math.round(dur0 / 1000) + (now.growing ? ' (fisierul inca se scrie)' : '') + ': reiau (' + now.recovers + ')');
          audio.button('PLAY');
          return;
        }
      }
      var inParts = now && now.parts && now.part;
      var dur = inParts ? (+now.partSecs[now.part - 1] || 0) : ((now && +now.duration) || 0);
      var nearEnd = dur ? playedMs >= (dur - 8) * 1000 : playedMs >= 60000;
      if (wasPlaying && nearEnd && /STATE_STOP/.test(st) && queue.length && t - endedAt > 5000) {
        endedAt = t; wasPlaying = false;
        if (inParts && now.part < now.parts) request('part', now.id + '#p' + (now.part + 1));   // the mix goes on
        else playIndex(qi + 1);
      }
    }

    // ---- now-playing screen (like a phone's): picture, title, time bar, three round buttons ----
    var thumbFor = '', thumbTry = 0;
    function loadThumb() {
      var id = now && now.id;
      if (!id || id === thumbFor || Date.now() - thumbTry < 1000) return;
      thumbTry = Date.now();
      try {
        var b = fs.readFileSync('/run/ytp-media/thumb/' + id + '.rgba');
        if (b.length === THUMB_W * THUMB_H * 4) { rec.setImage(THUMB_ID, THUMB_W, THUMB_H, b); thumbFor = id; }
      } catch (e) { /* not yet */ }
    }
    function mmss(ms) { var t = Math.max(0, Math.round(ms / 1000)); return Math.floor(t / 60) + ':' + ('0' + (t % 60)).slice(-2); }
    function triangle(c, x, y, w, h, dir, col) {   // dir 1: pointing right, -1: left
      var tip = x + (dir > 0 ? w : 0), back = x + (dir > 0 ? 0 : w);
      c.quad([[back, y], [tip, y + h / 2], [tip, y + h / 2], [back, y + h]], col);
    }
    function drawNowPlaying(c, d) {
      loadThumb();
      c.gradientRect(0, 0, W, H, [[0, '#3b1d33'], [0.55, '#1e2238'], [1, '#14303a']]);
      // the picture, left
      var px = 60, py = 60, pw = 480, ph = 270;
      if (now && thumbFor === now.id) c.image(THUMB_ID, px, py, pw, ph);
      else {
        c.roundRect(px, py, pw, ph, 18, '#2a2f45');
        c.text('YT', px + pw / 2, py + ph / 2 + 30, 96, '#e62117', { literal: true, align: 'center' });
      }
      // title and channel
      var tx = 600, tw = 940;
      if (now) {
        c.text(fit(c, now.title, tw, 46), tx, 112, 46, '#ffffff', { literal: true });
        c.text(fit(c, (now.channel || now.artist || ''), tw, 32), tx, 162, 32, '#d5d8e0', { literal: true });
      } else {
        c.text('Apasa "Cauta" si alege o melodie', tx, 125, 40, '#ffffff', { literal: true });
      }
      if (ytLine) c.text(fit(c, ytLine, tw, 22), tx, 205, 22, '#f5b041', { literal: true });
      // time bar
      var partOff = 0;
      if (now && now.parts && now.part > 1) for (var pk = 0; pk < now.part - 1; pk++) partOff += (+now.partSecs[pk] || 0) * 1000;
      var dur = ((now && +now.duration) || 0) * 1000, pos = Math.min(partOff + (audio.position() || 0), dur || Infinity);
      var bx = tx + 90, bw = tw - 200, by = 262;
      c.text(mmss(pos), tx, by + 10, 28, '#ffffff', { literal: true });
      c.text(dur ? '-' + mmss(dur - pos) : '--:--', tx + tw, by + 10, 28, '#ffffff', { literal: true, align: 'right' });
      c.roundRect(bx, by - 5, bw, 10, 5, '#ffffff40');
      if (dur) {
        var fx = bx + bw * Math.max(0, Math.min(1, pos / dur));
        c.roundRect(bx, by - 5, Math.max(10, fx - bx), 10, 5, '#ffffff');
        c.circle(fx, by, 12, '#ffffff');
      }
      // buttons: previous, play / pause, next
      var playing = /STATE_PLAY/.test(audio.state()) && !audio.isMuted();
      var y = CTRL.y, col = '#ffffff';
      c.circle(CTRL.prev, y, 58, '#ffffff1a');
      triangle(c, CTRL.prev - 34, y - 22, 32, 44, -1, col); triangle(c, CTRL.prev - 2, y - 22, 32, 44, -1, col);
      c.circle(CTRL.play, y, 70, '#ffffff');
      if (playing) { c.roundRect(CTRL.play - 24, y - 30, 16, 60, 4, '#1e2238'); c.roundRect(CTRL.play + 8, y - 30, 16, 60, 4, '#1e2238'); }
      else triangle(c, CTRL.play - 16, y - 32, 50, 64, 1, '#1e2238');
      c.circle(CTRL.next, y, 58, '#ffffff1a');
      triangle(c, CTRL.next - 30, y - 22, 32, 44, 1, col); triangle(c, CTRL.next + 2, y - 22, 32, 44, 1, col);
      // small line: place in the list, gear
      var spd = (typeof d.speed === 'number') ? Math.round(d.speed) + ' km/h' : '-- km/h';
      c.text((qi >= 0 ? (qi + 1) + ' / ' + queue.length + '    ' : '') + spd + '    ' + (d.stage || ''), px, 400, 26, '#aab7c4', { literal: true });
      // the phone remote's button (green while it is on)
      var ron = remoteState && remoteState.on;
      c.roundRect(PHONE_BTN.x, PHONE_BTN.y, PHONE_BTN.w, PHONE_BTN.h, PHONE_BTN.h / 2, ron ? '#1f8b4c' : '#ffffff1f');
      c.roundRect(PHONE_BTN.x + 24, PHONE_BTN.y + 13, 22, 36, 5, '#ffffff');
      c.roundRect(PHONE_BTN.x + 27, PHONE_BTN.y + 17, 16, 24, 2, ron ? '#1f8b4c' : '#3a3f58');
      c.text('TELEFON', PHONE_BTN.x + 60, PHONE_BTN.y + 42, 28, '#ffffff', { literal: true });
      // quick start switch (test)
      c.roundRect(FAST_BTN.x, FAST_BTN.y, FAST_BTN.w, FAST_BTN.h, FAST_BTN.h / 2, settingsYT.fast ? '#1f8b4c' : '#ffffff1f');
      c.text('RAPID: ' + (settingsYT.fast ? 'DA' : 'NU'), FAST_BTN.x + FAST_BTN.w / 2, FAST_BTN.y + 42, 28, '#ffffff', { literal: true, align: 'center' });
      if (!playerStatus()) c.text('Componenta YT Player video nu ruleaza (Store > Outils)', px, 512, 18, '#f39c12', { literal: true });
    }

    var last = null;
    var ps = null;

    // the logic runs every second whether the app is on screen or not (ctx.loop only runs while it is shown):
    // a finished download starts playing, the next song follows, keys work from any screen of the car
    // ---- phone remote (ytp-player 0.17.0+): the switch, what the phone sees, what it asks ----
    var remoteState = null, remoteAct = 0;
    function remoteSwitch(on) {
      try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-remote-on.json'), JSON.stringify({ on: !!on, t: Date.now() })); } catch (e) { audio.log('telefon: ' + e.message); }
    }
    function remoteTick() {
      try { remoteState = JSON.parse(fs.readFileSync('/run/ytp-player/remote.json', 'utf8')); } catch (e) { remoteState = null; }
      if (!remoteState || !remoteState.on) return;
      // what the phone page shows (only while the remote is on: the car's flash)
      var partOff = 0;
      if (now && now.parts && now.part > 1) for (var k = 0; k < now.part - 1; k++) partOff += (+now.partSecs[k] || 0);
      var mine = function (x) { return { id: x.id, title: x.title, channel: x.channel, duration: x.duration }; };
      try {
        fs.writeFileSync(path.join(ctx.dataDir, 'yt-now.json'), JSON.stringify({
          id: now && now.id, title: now && now.title, channel: now && (now.channel || now.artist), pos: partOff + (audio.position() || 0) / 1000,
          dur: (now && +now.duration) || 0, playing: /STATE_PLAY/.test(audio.state()) && !audio.isMuted(), line: ytLine,
          part: now && now.part, parts: now && now.parts, qi: qi, results: results.slice(0, 20).map(mine),
          queue: queue.slice(qi + 1, qi + 11).map(mine), t: Date.now()
        }));
      } catch (e) { /* next second */ }
      // what the phone asked
      var a = null;
      try { a = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'yt-remote.json'), 'utf8')); } catch (e) { return; }
      if (!a || !a.t || a.t <= remoteAct) return;
      if (!remoteAct) { remoteAct = a.t; if (Date.now() - a.t > 5000) return; }   // an old one from before this start
      remoteAct = a.t;
      audio.log('telefon: ' + a.do + (a.q ? ' "' + a.q + '"' : a.i != null ? ' ' + a.i : ''));
      if (a.do === 'search' && typeof a.q === 'string' && a.q) { results = []; request('search', a.q.slice(0, 200)); if (view !== 'phone') { view = 'results'; page = 0; } }
      else if (a.do === 'play' && results[a.i] && (!a.id || results[a.i].id === a.id)) playIndex(a.i, true);
      else if (a.do === 'queue' && queue[a.i] && (!a.id || queue[a.i].id === a.id)) playIndex(a.i);
      else if (a.do === 'next' && queue.length) playIndex(qi + 1);
      else if (a.do === 'prev' && queue.length) playIndex(qi - 1);
      else if (a.do === 'pause') togglePause();
    }
    function drawPhone(c) {
      c.gradientRect(0, 0, W, H, [[0, '#3b1d33'], [0.55, '#1e2238'], [1, '#14303a']]);
      var r = remoteState, url = r && r.on && r.urls && r.urls[0] && r.token ? r.urls[0] + '#' + r.token : null;
      if (url) {
        var side = qr.draw(c, url, 70, 40, 11);
        c.text('Telefonul ca telecomanda', 560, 110, 46, '#ffffff', { literal: true });
        c.text('Scaneaza codul cu camera telefonului', 560, 170, 32, '#d5d8e0', { literal: true });
        c.text('Cauti cu tastatura telefonului, alegi piesa, canta in masina.', 560, 220, 26, '#aab7c4', { literal: true });
        c.text('Merge pe telefonul care da internet masinii (hotspot sau cablu)', 560, 280, 24, '#aab7c4', { literal: true });
        c.text('sau pe un telefon conectat la Wi-Fi-ul masinii.', 560, 312, 24, '#aab7c4', { literal: true });
        c.text(fit(c, url.split('#')[0], 900, 26), 560, 372, 26, '#ffd23f', { literal: true });
        if (r.error) c.text(fit(c, 'Eroare: ' + r.error, 960, 22), 560, 410, 22, '#f39c12', { literal: true });
        c.text('Atinge ecranul ca sa revii. Se opreste singura dupa o ora fara folosire.', 560, 470, 22, '#8a93ad', { literal: true });
        void side;
      } else {
        c.text('Telefonul ca telecomanda', 80, 120, 46, '#ffffff', { literal: true });
        c.text(r && r.error ? 'Eroare: ' + r.error : (r && r.on ? 'Pornesc... (masina are nevoie de internet de la telefon sau Wi-Fi)' : 'Pornesc... (componenta YT Player video 0.17.0+)'), 80, 190, 28, '#d5d8e0', { literal: true });
        c.text('Atinge ecranul ca sa revii.', 80, 470, 22, '#8a93ad', { literal: true });
      }
    }

    function logicTick() {
      try {
        var d = car ? car.data() : {};
        var ok = !(parked ? parked.moving() : true) && d.stage === 'P';
        var pst = playerStatus();
        if (now && now.growing && pst && pst.fetch && pst.fetch.id === now.id && pst.fetch.grown) { now.growing = false; audio.log('rapid: piesa descarcata toata'); }
        ytLast = Date.now(); if (ytReq) ytWatch(pst); autoNext();
        if (VIDEO_ON) {   // (the car's flash: written only while the video is on)
          var vid = now && playingId && now.id === playingId;
          fs.writeFileSync(path.join(ctx.dataDir, 'yt-video.json'), JSON.stringify(vid ? {
            id: now.id, pos: audio.position(), at: Date.now(), playing: /STATE_PLAY/.test(audio.state()) && !audio.isMuted(), show: ok && page === 0 && view === 'player'
          } : { at: Date.now() }));
        }
        remoteTick();
      } catch (e) { /* next second */ }
    }
    setInterval(logicTick, 1000);

    ctx.loop('MAIN', 10, function () {
      var d = car ? car.data() : {};
      var moving = parked ? parked.moving() : true;   // fara verificare = blocat
      // imaginea doar in P: oprit la semafor in D nu e parcat
      var ok = !moving && d.stage === 'P';
      if (ok !== last) { ctx.log.info(ok ? 'PARCAT - video permis' : 'IN MERS - video blocat'); last = ok; }

      var c = ctx.canvas(W, H);
      c.clear('#000000');
      if (page >= pages()) page = 0;
      if (page === 0 && view === 'keys') {
        ui.drawKeys(c, ytLine);
      } else if (page === 0 && view === 'results') {
        ui.drawResults(c, results, now && now.id, ytLine);
      } else if (page === 0 && view === 'phone') {
        drawPhone(c);
      } else if (page === 0 && !VIDEO_ON) {
        drawNowPlaying(c, d);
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
        c.text('v0.24.0', W - 60, 70, 30, '#666666', { literal: true, align: 'right' });
        var from = (page - 1) * PER_PAGE;
        var chunk = allLines().slice(from, from + PER_PAGE);
        chunk.forEach(function (s, i) {
          var head = s.charAt(0) === '#';
          var sub = s.indexOf('## ') === 0;
          var col = sub ? '#f5b041' : head ? '#5dade2' : (s.indexOf('[DA]') === 0 ? '#2ecc71' : '#dddddd');
          c.text(fit(c, sub ? s.slice(3) : head ? s.slice(2) : s, W - 120, LINE_SIZE), 60, TOP + i * LINE_H + LINE_SIZE, LINE_SIZE, col, { literal: true });
        });
      }
      // the volume level over every page, for 2 s after it changes
      volume.draw(c, W, vol.current());
      return ctx.ui.image('MAIN_GFX', c);
    });
  }
});
