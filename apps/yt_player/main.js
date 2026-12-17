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
var catalog = require('./catalog');
var ambientYt = require('./ambient_yt');
var qr = require('./qr');
var presets = require('./presets');

// the test picture of the ytp-player tool (mgu-render draws it; the software path draws a black box)
var VIDEO_ID = 1, VIDEO_PATH = '/dev/shm/mgu-video-ytplayer';
rec.setVideo(VIDEO_ID, VIDEO_PATH);
// the YouTube picture: RideTube's ytdec writes it here (ytp-player 0.9+ runs it)
var YT_VIDEO_ID = 2;
// the song's picture (YouTube's thumbnail, 320x180 RGBA from ytp-player 0.14.0+)
var THUMB_ID = 3, THUMB_W = 320, THUMB_H = 180, scanAskAt = 0;
// the signature, bottom right of the now-playing screen: handwriting (Allura, SIL OFL) drawn beforehand on the screen's
// own gradient (signature.js, opaque: the car's software path draws images opaque)
var SIG_ID = 11, SIG = { x: 1240, y: 462, w: 350, h: 56 }, sigReady = false;
var CTRL = { prev: 860, play: 1070, next: 1280, y: 400 };
var PHONE_BTN = { x: 60, y: 430, w: 250, h: 62 };
var LIB_BTN = { x: 330, y: 430, w: 230, h: 62 };
var SAVE_X = 670, HEART_X = 1470;
var ANY_BTN = { x: 560, y: 420, w: 420, h: 62 }, NEW_BTN = { x: 1250, y: 420, w: 270, h: 62 };
var DIAG_NEXT = { x: 1160, y: 22, w: 200, h: 58 }, PHONE_BACK = { x: 1010, y: 420, w: 220, h: 62 };
var DIAG_BACK = { x: 1380, y: 22, w: 180, h: 58 }, RES_BTNS = { search: 1100, back: 1360 };
var GEAR = { x: 1515, y: 92 }, SEARCH = { x: 1390, y: 92, r: 50 }, EQ_BTN = { x: 1268, y: 92, r: 44 };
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
      // first, for now: for an equalizer on every car: what the audio manager and the catalog offer
      try { var ai = amb.info(); live.push('lumini ambientale: ' + (settingsYT.ambient ? 'DA' : 'NU') + '   ·   ' + ai.state + (ai.rgb ? '   ·   rgb ' + ai.rgb.join(',') : '') + '   ·   ' + ai.writes + ' scrieri, ' + ai.ms + ' ms una' + (ai.lin2 ? '' : '   ·   fara LIN 2') + '   ·   coperta pe: ' + (zoneNow() === 'doors' ? 'usi (' + ai.doors + ' lumini' + (ai.doors ? '' : ', lista necitita: toata masina') + ')' : 'toata masina') + (ai.err ? '   ·   ' + ai.err : '')); } catch (e) { /* */ }
      try {
        var mst = playerStatus(), mm = mst && mst.mic;
        if (mm && mm.at) {
          live.push('## MICROFON (test)  ·  ' + mm.state + (mm.best ? '  ·  ' + mm.best : ''));
          (mm.info || []).forEach(function (x) { live = live.concat(wrap(x, 105)); });
          (mm.results || []).forEach(function (r) { live = live.concat(wrap(r.dev + ' (' + r.ch + ' canale, ' + r.rate + ' Hz): ' + (r.ok ? r.levels : 'EROARE ' + r.err), 105)); });
        }
      } catch (e) { /* */ }
      // what is installed (ytp-player 0.29.0+ reads it as root: MainApp's registry, /var/opt): asked while the
      // Diagnostic is open, at most once a minute
      try {
        if (Date.now() - scanAskAt > 60000) { scanAskAt = Date.now(); fs.writeFileSync(path.join(ctx.dataDir, 'yt-scan.json'), JSON.stringify({ t: scanAskAt })); }
        var sst = playerStatus(), sc = sst && sst.scan;
        if (!sc || !sc.t) live.push('## CE AI INSTALAT  ·  scanez... (YT Player video 0.29.0+)');
        else {
          live.push('## CE AI INSTALAT  ·  ' + sc.apps.length + ' aplicatii, ' + sc.tools.length + ' unelte  ·  scanat acum ' + Math.round((Date.now() - sc.t) / 1000) + ' s' + (sc.err ? '  ·  ' + sc.err : ''));
          live = live.concat(wrap('aplicatii: ' + sc.apps.map(function (a) { return a.id + ' ' + (a.version || '?') + (a.state ? ' (' + a.state + ')' : ''); }).join('  |  '), 105));
          live = live.concat(wrap('unelte (pornite = procese care ruleaza): ' + sc.tools.map(function (t) { return t.name + ' ' + (t.version || '') + (t.running ? ' [pornita x' + t.running + ']' : ' [oprita]'); }).join('  |  '), 105));
          if (sc.custom) live = live.concat(wrap('aplicatii proprii (custom_apps.json): ' + sc.custom, 105));
        }
      } catch (e) { live.push('## CE AI INSTALAT  ·  ' + e.message); }
      // Waze in the cluster (Cockpit+ / Cluster Themes use robertnisipeanu's waze-on-cluster): its own status file,
      // read only, so a map that stopped showing can be told apart (idle, off, error, frozen, ...)
      try {
        var wz = JSON.parse(fs.readFileSync('/run/waze-on-cluster/status.json', 'utf8')), wst = fs.statSync('/run/waze-on-cluster/status.json');
        live.push('## WAZE IN BORD (Cartes au combine)  ·  ' + (wz.state || '?') + (wz.target ? '  ·  pe ' + wz.target : '') + (wz.hosted ? '  ·  gazduit' : '') + '  ·  scris acum ' + Math.round((Date.now() - wst.mtimeMs) / 1000) + ' s');
        live = live.concat(wrap(JSON.stringify(wz).slice(0, 600), 105));
      } catch (e) { live.push('## WAZE IN BORD  ·  ' + (e.code === 'ENOENT' ? 'serviciul nu ruleaza (nu exista /run/waze-on-cluster/status.json)' : e.message)); }
      live.push('lumini exterioare: ' + (settingsYT.exterior ? 'DA' : 'NU') + (lamps ? '   ·   ' + (lamps.kindName || 'negasite') + (lamps.running ? '   ·   ruleaza' : '') + (lamps.note ? '   ·   ' + lamps.note : '') : '') + '   ·   parcat in P: ' + (parkedOk ? 'da' : 'nu'));
      live.push('## SUNET (pentru egalizator)');
      try {
        var vi = vol && vol.info();
        if (vi) live = live.concat(wrap('iesiri audio: ' + (vi.sinks ? vi.sinks.join(', ') : '?') + '   ·   principala ' + vi.sink, 105), wrap('proprietati sunet (tip=valoare): ' + (vi.props ? vi.props.join(' ') || 'niciuna' : 'necitite'), 105));
        catalog.soundSurvey().forEach(function (x) { live = live.concat(wrap(x, 105)); });
      } catch (e) { live.push('sunet: ' + e.message); }
      // yt-dlp kept up to date by YT Player video (0.22.0+)
      var yst = playerStatus(), yd = yst && yst.ytdlp;
      if (yst && yst.uncaught) live = live.concat(wrap('EROARE in YT Player video: ' + yst.uncaught, 105));
      if (yd) live = live.concat(['## YT-DLP (se actualizeaza singur)'], wrap('folosit: ' + (yd.ver || '?') + '   ·   cel mai nou: ' + (yd.latest || '?') + '   ·   ' + (yd.state || '') + (yd.note ? ': ' + yd.note : '') + (yd.checked ? '   ·   verificat ' + new Date(yd.checked).toTimeString().slice(0, 5) : ''), 105));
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
      if (view !== 'player') { if (view === 'results') writePrefetch(); view = 'player'; page = 1; return; }
      page = (page + 1) % pages();
    });
    ctx.ui.onClick('BTN_SEARCH', function () { page = 0; view = 'keys'; viewAt = Date.now(); });
    // no button bar at the bottom where the kit draws the screen: search is the red magnifier, pause / next
    // the round buttons, the diagnostic a row of SETARI (the HMI's own bar keeps them on other paths)
    if (typeof ctx.hideButton === 'function') ['BTN_SEARCH', 'BTN_PAUSE', 'BTN_SKIP', 'BTN_NEXT'].forEach(function (b) { try { ctx.hideButton(b); } catch (e) { /* older kit */ } });
    function togglePause() {
      if (!playingId && now && qi >= 0) { resume = null; playIndex(qi); return; }   // the last song, after a restart
      var st = audio.state();
      var playing = /STATE_PLAY/.test(st) && !audio.isMuted();
      setTimeout(function () { saveState(!playing); }, 1500);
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
    var settingsYT = { fast: false, radio: true, drc: true, resume: true, searchRadio: true, ambient: false, exterior: false, show: 0 };
    try { settingsYT = Object.assign(settingsYT, JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'yt-settings.json'), 'utf8'))); } catch (e) { /* defaults */ }
    function saveSettings() { try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-settings.json'), JSON.stringify(settingsYT)); } catch (e) { /* */ } }
    // favourites and the songs played lately (written only when they change: the car's flash)
    var lib = { fav: [], recent: [] };
    try { var lj = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'yt-library.json'), 'utf8')); if (lj && Array.isArray(lj.fav)) lib.fav = lj.fav; if (lj && Array.isArray(lj.recent)) lib.recent = lj.recent; } catch (e) { /* first start */ }
    function saveLib() { try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-library.json'), JSON.stringify(lib)); } catch (e) { audio.log('biblioteca: ' + e.message); } }
    function entry(x) { return { id: x.id, title: x.title, channel: x.channel || x.artist || '', duration: x.duration || 0 }; }
    function isFav(id) { return lib.fav.some(function (x) { return x.id === id; }); }
    function toggleFav(x) {
      if (!x || !x.id) return;
      if (isFav(x.id)) lib.fav = lib.fav.filter(function (y) { return y.id !== x.id; });
      else lib.fav.unshift(entry(x));
      lib.fav = lib.fav.slice(0, 300); saveLib();
    }
    function addRecent(x) {
      if (!x || !x.id) return;
      lib.recent = [entry(x)].concat(lib.recent.filter(function (y) { return y.id !== x.id; })).slice(0, 60); saveLib();
    }
    // where the music was: the queue, the song, the second (resume after the car starts again)
    var stateSavedAt = 0;
    function saveState(playing) {
      stateSavedAt = Date.now();
      var off = 0;
      if (now && now.parts && now.part > 1) for (var k = 0; k < now.part - 1; k++) off += (+now.partSecs[k] || 0) * 1000;
      try {
        fs.writeFileSync(path.join(ctx.dataDir, 'yt-state.json'), JSON.stringify({
          queue: queue.slice(0, 80).map(entry), qi: qi, pos: now && now.parts && now.part > 1 ? 0 : (audio.position() || 0), id: now && now.id,
          playing: !!playing, t: Date.now(), partOff: off
        }));
      } catch (e) { /* */ }
    }
    function request(op, q) {
      ytReq = Date.now(); ytOp = op;
      try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-request.json'), JSON.stringify({ op: op, q: q, t: ytReq, fast: false, drc: settingsYT.drc !== false, keep: (op === 'search' || op === 'related') && now ? now.id : '' })); if (op !== 'related') ytLine = op === 'search' ? 'Caut "' + q + '"...' : 'Descarc...'; }
      catch (e) { ytLine = /-122|EDQUOT|ENOSPC/.test(String(e.message)) ? 'memoria aplicatiei e plina: actualizeaza YT Player video (0.22.2+), elibereaza singur locul' : 'nu pot scrie cererea: ' + e.message; }
    }
    // fromResults: a tap in the list makes that list the queue; otherwise next/auto-next stay in the queue
    function playIndex(i, fromResults) {
      botRetry = 0;
      // from a search: the song tapped, then radio (other songs of the kind), not the other versions of that song
      if (fromResults && settingsYT.searchRadio !== false && results[i]) { queue = [results[i]]; i = 0; enqAfter = 0; }
      else if (fromResults) queue = results.slice();
      if (!queue.length) { ytLine = 'Cauta intai ceva (lupa rosie)'; return; }
      qi = (i + queue.length) % queue.length;
      now = queue[qi];
      view = 'player'; page = 0;
      request('play', now.id);
    }
    function handleTap(x, y) {
      if (Date.now() - viewAt < 700) return;
      if (page !== 0) {
        // diagnostic: INAPOI top right, a tap anywhere else the next page (after the last, the song's screen)
        viewAt = Date.now();
        if (x >= DIAG_BACK.x && y <= DIAG_BACK.y + DIAG_BACK.h + 10) page = 0;
        else page = (page + 1) % pages();
        return;
      }
      if (view === 'keys') {
        var r = ui.tapKeys(x, y);
        if (r === 'search') { results = []; view = 'results'; viewAt = Date.now(); request('search', ui.text()); }
        else if (r === 'back') view = 'player';
      } else if (view === 'results' && y <= 80 && x >= RES_BTNS.search) { viewAt = Date.now(); view = x >= RES_BTNS.back ? 'player' : 'keys'; if (view === 'player') writePrefetch(); }
      else if (view === 'results') {
        var i = ui.tapResults(x, y);
        if (i >= 0) { viewAt = Date.now(); playIndex(i, true); }
      }
      else if (view === 'phone' && x >= ANY_BTN.x && x <= ANY_BTN.x + ANY_BTN.w && y >= ANY_BTN.y && y <= ANY_BTN.y + ANY_BTN.h) {
        settingsYT.anywhere = !settingsYT.anywhere; saveSettings(); remoteSwitch(true); viewAt = Date.now();
      }
      else if (view === 'phone' && x >= NEW_BTN.x && x <= NEW_BTN.x + NEW_BTN.w && y >= NEW_BTN.y && y <= NEW_BTN.y + NEW_BTN.h) {
        remoteSwitch(true, true); viewAt = Date.now(); audio.log('telefon: cod nou');
      }
      else if (view === 'phone') { view = 'player'; viewAt = Date.now(); }
      else if (view === 'lib') { viewAt = Date.now(); tapLib(x, y); }
      else if (view === 'eq') { viewAt = Date.now(); tapEq(x, y); }
      else if (view === 'player' && !VIDEO_ON && settingsYT.ambient && now && x >= 60 && x <= 540 && y >= 60 && y <= 330) { viewAt = Date.now(); lightNext(); }
      else if (view === 'player' && !VIDEO_ON && x >= LIB_BTN.x && x <= LIB_BTN.x + LIB_BTN.w && y >= LIB_BTN.y && y <= LIB_BTN.y + LIB_BTN.h) {
        view = 'lib'; libS.tab = 'queue'; libS.sy = queueScroll(); libS.del = false; viewAt = Date.now();
      }
      else if (view === 'player' && !VIDEO_ON && Math.abs(x - SEARCH.x) <= SEARCH.r + 10 && Math.abs(y - SEARCH.y) <= SEARCH.r + 10) {
        view = 'keys'; viewAt = Date.now();
      }
      else if (view === 'player' && !VIDEO_ON && Math.abs(x - EQ_BTN.x) <= EQ_BTN.r + 8 && Math.abs(y - EQ_BTN.y) <= EQ_BTN.r + 8) {
        view = 'eq'; eqFrom = 'player'; eqBase(); viewAt = Date.now();
      }
      else if (view === 'player' && !VIDEO_ON && Math.abs(x - GEAR.x) <= 55 && Math.abs(y - GEAR.y) <= 55) {
        view = 'lib'; libS.tab = 'set'; libS.sy = 0; libS.del = false; viewAt = Date.now();
      }
      else if (view === 'player' && !VIDEO_ON && x >= 50 && x <= 550 && y >= 358 && y <= 418 && queue.length) {
        view = 'lib'; libS.tab = 'queue'; libS.sy = queueScroll(); libS.del = false; viewAt = Date.now();
      }
      else if (view === 'player' && !VIDEO_ON && now && Math.abs(x - HEART_X) <= 60 && Math.abs(y - CTRL.y) <= 60) { viewAt = Date.now(); toggleFav(now); }
      else if (view === 'player' && !VIDEO_ON && now && Math.abs(x - SAVE_X) <= 60 && Math.abs(y - CTRL.y) <= 60) { viewAt = Date.now(); saveSongs([now]); }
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
    }
    ctx.onTap(handleTap);
    function ytWatch(st) {
      var f = st && st.fetch;
      if (!ytReq || resumeWait) return;
      if (!f || f.t !== ytReq) { ytLine = 'astept componenta YT Player video (0.7.0+)...'; return; }
      if ((f.state === 'descarc' || f.state === 'caut') && f.op === 'related') ytLine = lastPlayLine + '   ·   radio: caut piese asemanatoare...';
      else if (f.state === 'descarc' || f.state === 'caut') ytLine = (f.op === 'search' ? 'Caut... ' : 'Descarc ' + (now ? now.title : '') + '... ') + ((f.log || []).slice(-1)[0] || '');
      else if (f.state === 'eroare' && f.op === 'related') {
        if (ytPlayed !== ytReq) {
          ytPlayed = ytReq; ytLine = lastPlayLine; audio.log('radio: nu am gasit piese asemanatoare (' + (f.error || '') + ')');
          // once more, 20 s later (a slow network), while this is still the last song
          var rr = f.q && /v=([A-Za-z0-9_-]{11})/.exec(f.q), rid2 = rr ? rr[1] : (now && now.id);
          if (now && now.id === rid2 && radioTries < 1) { radioTries++; setTimeout(function () { if (now && now.id === rid2 && qi >= queue.length - 1 && ytPlayed === ytReq) request('related', rid2); }, radioThenPlay === rid2 ? 3000 : 20000); }
          else if (radioThenPlay && radioThenPlay === rid2) { radioThenPlay = ''; ytLine = lastPlayLine = 'Lista s-a terminat: radioul nu a gasit piese asemanatoare (cauta altceva)'; }
        }
      }
      else if (f.state === 'eroare') {
        if (f.op === 'search') ytPlayed = ytReq;   // nothing pending: the song may move on by itself
        if (f.op === 'play' && resume && resume.id === (now && now.id)) { retryResume(); return; }
        ytLine = 'eroare: ' + (f.error || '') + ' ' + ((f.log || []).slice(-1)[0] || '');
        // a video YouTube will not give (unavailable, private, age-gated): skip to the next one, at most 5 in a row
        var why = ((f.log || []).join(' ') + ' ' + (f.error || ''));
        // YouTube's "Sign in to confirm you're not a bot" is not the clip's fault: the same clip again, twice at most
        var bot = /not a bot|confirm you.re not|format is not available/i.test(why);
        if (bot && f.op !== 'search' && ytSkipped !== ytReq) {
          ytSkipped = ytReq;
          if (botRetry < 2 && now) { botRetry++; audio.log('YouTube cere verificare (bot), reincerc ' + botRetry + '/2'); var rid = now.id; setTimeout(function () { if (now && now.id === rid) request('play', rid); }, 4000); }
          else ytLine = 'YouTube cere verificare (bot): incearca din nou peste un minut';
        } else if (!bot && f.op !== 'search' && ytSkipped !== ytReq && skipRun < 5 && /not available|unavailable|private|sign in|confirm your age|removed|copyright|niciun fisier|live event|is live|premiere|requested format/i.test(why)) {
          ytSkipped = ytReq; skipRun++;
          if (qi < queue.length - 1) { audio.log('clip care nu se poate asculta, sar la urmatorul'); playIndex(qi + 1); }
          // the last one (a song chosen from a search, radio after it): YouTube's songs like it all the same
          else if (now && settingsYT.radio !== false) { audio.log('clip care nu se poate asculta: radio de la el'); ytLine += '   ·   caut piese asemanatoare...'; var bid = now.id; radioThenPlay = bid; setTimeout(function () { if (now && now.id === bid && qi >= queue.length - 1) request('related', bid); }, 1500); }
        }
      }
      else if (f.state === 'gata' && f.op === 'search') { ytPlayed = ytReq; ytLine = f.results.length + ' rezultate'; if (!results.length) { results = f.results.map(function (r) { return { id: r.id, title: ytUi.clean(r.title), channel: ytUi.clean(r.channel), duration: r.duration }; }); guessFirst(); } }
      else if (f.state === 'gata' && f.op === 'related') {
        // radio: the songs YouTube plays after this one, added after the queue (not those already in it or heard lately)
        if (ytPlayed !== ytReq) {
          ytPlayed = ytReq; ytLine = lastPlayLine;
          var seen = {}, heard = queue.concat(lib.recent.slice(0, 20));
          heard.forEach(function (x) { seen[x.id] = 1; });
          var add = [];
          (f.results || []).forEach(function (r) {
            if (!r || !r.id || seen[r.id] || (r.duration && r.duration >= 1200) || add.length >= 15) return;
            // not another version of a song already there (live, remix, cover of the same title)
            var x = { id: r.id, title: ytUi.clean(r.title), channel: ytUi.clean(r.channel), duration: r.duration, radio: true };
            if (heard.concat(add).some(function (y) { return sameSong(y.title, x.title); })) return;
            seen[r.id] = 1; add.push(x);
          });
          queue = queue.concat(add);
          audio.log('radio: ' + add.length + ' piese asemanatoare adaugate');
          // the song before could not be played: the first of these starts now
          if (radioThenPlay && now && now.id === radioThenPlay && add.length && qi === queue.length - add.length - 1) { radioThenPlay = ''; playIndex(qi + 1); return; }
          if (radioThenPlay && !add.length) ytLine = lastPlayLine = 'Lista s-a terminat: radioul nu a gasit piese noi (cauta altceva)';
          radioThenPlay = '';
          writePrefetch();
        }
      }
      else if (f.state === 'gata') {
        ytLine = (f.acodec || '?') + ' ' + (f.abr ? Math.round(f.abr) + ' kbps' : '') + ' ' + (f.asr ? f.asr + ' Hz' : '') + (/drc/.test(f.fmt || '') ? '   ·   volum egal' : '') + (f.saved ? '   ·   salvata in masina' : f.prefetched ? '   ·   descarcata in avans' : (f.secs ? '   ·   descarcata in ' + f.secs + ' s' : '')) + (f.parts > 1 ? '   ·   mix: partea ' + (f.part || 1) + ' / ' + f.parts : '') + (f.growing ? '   ·   pornire rapida (' + (f.secs || '?') + ' s)' + (f.grown ? ', descarcata toata' : ', se descarca restul...') : '');
        if (ytPlayed !== ytReq) {
          ytPlayed = ytReq; skipRun = 0; botRetry = 0; radioTries = 0;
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
          lastPlayLine = ytLine; enqAfter = 0; startAsk = Date.now(); startHeard = 0;
          // resume after a restart of the car: to the second it was at
          var at = resume && resume.id === meta.id ? resume.pos : 0;
          resume = null;
          audio.playPath(f.file, meta).then(function (r) {
            if (at > 5000 && r !== 'bad' && (!now || !now.parts)) audio.seek(at).then(function () { playedMs = at; });
          });
          playingId = meta.id;
          if (now && now.id === meta.id) { if (!now.duration && f.duration) now.duration = f.duration; addRecent(now); }
          saveState(true);
          // the next song of the queue is downloaded beforehand (ytp-player 0.11.0+), so it starts at once
          writePrefetch();
          // radio: at the last song of the queue, YouTube's related songs are added after it
          if (settingsYT.radio !== false && now && qi >= queue.length - 1 && !(now.parts && now.part < now.parts)) {
            var rid = now.id;
            setTimeout(function () { if (now && now.id === rid && qi >= queue.length - 1 && ytPlayed === ytReq) request('related', rid); }, 4000);
          }
        }
      }
    }
    function drawSearchBtn(c, x, y, r) {
      c.circle(x, y + 3, r, '#00000040');
      c.circle(x, y, r, '#e1001a');
      c.circle(x - 7, y - 7, r * 0.42, '#ffffff');
      c.circle(x - 7, y - 7, r * 0.42 - 8, '#e1001a');
      c.line(x + r * 0.16, y + r * 0.16, x + r * 0.5, y + r * 0.5, 11, '#ffffff');
      c.circle(x + r * 0.5, y + r * 0.5, 5.5, '#ffffff');
    }
    function drawEqBtn(c, x, y, r) {
      c.circle(x, y + 3, r, '#00000040');
      c.circle(x, y, r, '#1abc9c');
      [[-0.42, 0.25], [0, -0.3], [0.42, 0.1]].forEach(function (b) {
        var bx = x + b[0] * r;
        c.roundRect(bx - 2.5, y - r * 0.5, 5, r, 2.5, '#ffffffcc');
        c.circle(bx, y + b[1] * r, r * 0.16, '#ffffff');
      });
    }
    function drawGear(c, x, y, r) {
      c.circle(x, y + 3, r, '#00000040');
      c.circle(x, y, r, '#f39c12');
      for (var k = 0; k < 8; k++) { var a = k * Math.PI / 4; c.circle(x + Math.cos(a) * r * 0.44, y + Math.sin(a) * r * 0.44, r * 0.13, '#ffffff'); }
      c.circle(x, y, r * 0.42, '#ffffff');
      c.circle(x, y, r * 0.17, '#f39c12');
    }
    // ---- the iDrive controller (and touch): the page's buttons as targets; pressing one taps its middle ----
    function addTargets(c) {
      var n = 0;
      function T(key, x, y, w, h, r) { c.target(x, y, w, h, function () { handleTap(x + w / 2, y + h / 2); }, view + ':' + key, r); n++; }
      function C(key, cx, cy, r) { T(key, cx - r, cy - r, 2 * r, 2 * r, r); }
      if (page !== 0) { T('next', DIAG_NEXT.x, DIAG_NEXT.y, DIAG_NEXT.w, DIAG_NEXT.h); T('back', DIAG_BACK.x, DIAG_BACK.y, DIAG_BACK.w, DIAG_BACK.h); return; }
      if (view === 'keys') { ui.keyRects().forEach(function (k, i) { T('k' + i, k.x, k.y, k.w, k.h, 12); }); return; }
      if (view === 'results') {
        T('search', RES_BTNS.search, 16, RES_BTNS.back - RES_BTNS.search - 16, 58); T('back', RES_BTNS.back, 16, W - 40 - RES_BTNS.back, 58);
        ui.resultRects().forEach(function (r) { T('r' + r.i, r.x, r.y, r.w, r.h, 12); });
        return;
      }
      if (view === 'eq') {
        T('back', 1380, 22, 180, 58);
        EQ_ROWS.forEach(function (r, i) { var y = EQ_Y0 + i * EQ_STEP; T('m' + i, 440, y + 6, 90, 58, 29); T('p' + i, 1230, y + 6, 90, 58, 29); });
        EQ_PRESETS.forEach(function (pr, i) { T('pr' + i, 40 + i * 205, 418, 195, 50, 25); });
        T('reset', 1080, 418, 300, 50, 25);
        return;
      }
      if (view === 'phone') { if (remoteState && remoteState.on) { T('any', ANY_BTN.x, ANY_BTN.y, ANY_BTN.w, ANY_BTN.h); T('new', NEW_BTN.x, NEW_BTN.y, NEW_BTN.w, NEW_BTN.h); } T('back', PHONE_BACK.x, PHONE_BACK.y, PHONE_BACK.w, PHONE_BACK.h); return; }
      if (view === 'lib') {
        LIB_TABS.forEach(function (t, i) { T('tab' + i, 40 + i * TAB_STEP, 22, TAB_W, 56); });
        T('back', 1380, 22, 180, 56);
        if (libS.tab === 'set') {
          SETTINGS_ROWS.forEach(function (r, i) {
            var y = LIB_Y0 + i * SET_STEP;
            if (r[0] === 'exterior' && setVal('exterior')) { T('shm', 870, y + 4, 280, 33, 16); T('shp', 1170, y + 4, 200, 33, 16); T('set' + i, 1390, y + 4, 150, 33, 16); }
            // the ambient row: its two buttons, each its own target (a touch lands on a target's middle)
            else if (r[0] === 'ambient') { T('sgl', 1130, y + 4, 240, 33, 16); T('set' + i, 1390, y + 4, 150, 33, 16); }
            else T('set' + i, 40, y, 1520, SET_RH, 14);
          });
          return;
        }
        var list = libList();
        // the rows wholly on screen (the knob on the list itself scrolls it)
        for (var i = Math.floor(libS.sy / LIB_RH); i < list.length; i++) {
          var y = LIB_Y0 + i * LIB_RH - libS.sy;
          if (y < LIB_Y0 - 1) continue;
          if (y + LIB_RH > LIB_Y0 + LIB_VIEW + 1) break;
          T('row' + i, 40, y + 3, 1520, LIB_RH - 6, 12);
        }
        T('up', 40, 452, 100, 58); T('down', 260, 452, 100, 58);
        if ((libS.tab === 'saved' || libS.tab === 'queue') ? (libS.tab !== 'queue' || list.length > 1) : list.length) T('act', 400, 452, 460, 58);
        if (libS.tab === 'queue' && list.length - qi > 2 && !libS.del) T('mix', 880, 452, 260, 58);
        return;
      }
      if (view === 'player' && !VIDEO_ON) {
        C('eq', EQ_BTN.x, EQ_BTN.y, EQ_BTN.r); C('search', SEARCH.x, SEARCH.y, SEARCH.r); C('gear', GEAR.x, GEAR.y, 44);
        if (now) C('save', SAVE_X, CTRL.y, 46);
        C('prev', CTRL.prev, CTRL.y, 52); C('play', CTRL.play, CTRL.y, 66); C('next', CTRL.next, CTRL.y, 52);
        if (now) C('fav', HEART_X, CTRL.y, 46);
        if (queue.length) T('queue', 50, 358, 500, 60, 30);
        T('phone', PHONE_BTN.x, PHONE_BTN.y, PHONE_BTN.w, PHONE_BTN.h); T('lib', LIB_BTN.x, LIB_BTN.y, LIB_BTN.w, LIB_BTN.h);
      }
    }
    // ---- equalizer: the car's own tone settings through the audio manager (GENIVI CommandControl, the same on
    // every iDrive 7 car, whatever the speakers: HiFi, Harman Kardon, Bowers & Wilkins). Main-sink sound properties,
    // found on a 2022 4 Series with B&W: 2 = bass, 3 = treble, 4 = balance (- left), 5 = fader (+ rear), all -10..+10;
    // the car's Sound > Tone page follows them. Rows the car does not report stay greyed out.
    var EQ_ROWS = [[2, 'JOASE (bas)', -10, 10], [3, 'INALTE', -10, 10], [4, 'BALANS  stanga / dreapta', -10, 10], [5, 'FADER  fata / spate', -10, 10]];
    var EQ_PRESETS = [['NORMAL', 0, 0], ['BASS', 6, 1], ['VOCE', -2, 4], ['CLAR', 1, 6], ['BASS+', 10, 3]];
    var EQ_Y0 = 96, EQ_STEP = 78, EQ_BAR = { x: 560, w: 640 }, eqStart = null, eqMsg = '', eqFrom = 'lib';
    function eqBase() { if (!eqStart) { eqStart = {}; EQ_ROWS.forEach(function (r) { var v = vol.prop(r[0]); if (typeof v === 'number') eqStart[r[0]] = v; }); } }
    function eqSet(t, v) {
      eqMsg = 'trimit...';
      vol.setProp(t, v, catalog.soundPropArgs(1, t, v)).then(function (r) { var ok = r && /OK/.test(JSON.stringify(r)); eqMsg = ok ? 'reglat' : 'raspuns: ' + JSON.stringify(r); }, function (e) { eqMsg = 'eroare: ' + (e && e.message || e); });
    }
    function drawEq(c) {
      c.gradientRect(0, 0, W, H, [[0, '#2b1d3b'], [0.55, '#1e2238'], [1, '#14303a']]);
      c.text('EGALIZATOR', 60, 64, 40, '#ffffff', { literal: true });
      c.text('reglajele de ton ale masinii', 340, 62, 22, '#aab7c4', { literal: true });
      c.roundRect(1380, 22, 180, 58, 29, '#ffffff1a');
      c.text('INAPOI', 1470, 61, 28, '#ffffff', { literal: true, align: 'center' });
      EQ_ROWS.forEach(function (r, i) {
        var y = EQ_Y0 + i * EQ_STEP, v = vol.prop(r[0]), has = typeof v === 'number';
        c.roundRect(40, y, 1520, 70, 14, '#ffffff12');
        c.text(r[1], 70, y + 46, 28, has ? '#ffffff' : '#6b7280', { literal: true });
        c.roundRect(440, y + 6, 90, 58, 29, has ? '#ffffff2a' : '#ffffff10'); c.text('-', 485, y + 50, 40, '#ffffff', { literal: true, align: 'center' });
        // the bar: the middle marked, the value as a glassy knob
        var bx = EQ_BAR.x, bw = EQ_BAR.w, my = y + 35, mid = bx + bw / 2;
        c.roundRect(bx, my - 4, bw, 8, 4, '#ffffff22');
        c.fillRect(mid - 1, my - 14, 2, 28, '#ffffff66');
        if (has) {
          var k = (Math.max(r[2], Math.min(r[3], v)) - r[2]) / (r[3] - r[2]), kx = bx + k * bw;
          c.roundRect(Math.min(mid, kx), my - 4, Math.abs(kx - mid), 8, 4, '#e1001a');
          c.circle(kx, my, 17, '#ffffff'); c.circle(kx, my - 4, 9, '#ffffffaa');
        }
        c.roundRect(1230, y + 6, 90, 58, 29, has ? '#ffffff2a' : '#ffffff10'); c.text('+', 1275, y + 50, 40, '#ffffff', { literal: true, align: 'center' });
        c.text(has ? (v > 0 ? '+' + v : String(v)) : 'nu exista', 1420, y + 46, 28, has ? '#ffd23f' : '#6b7280', { literal: true, align: 'center' });
      });
      // presets (bass and treble only)
      var b = vol.prop(2), t = vol.prop(3);
      EQ_PRESETS.forEach(function (pr, i) {
        var x = 40 + i * 205, on = b === pr[1] && t === pr[2];
        c.roundRect(x, 418, 195, 50, 25, on ? '#1f8b4c' : '#ffffff26');
        c.text(pr[0], x + 97, 452, 24, '#ffffff', { literal: true, align: 'center' });
      });
      c.roundRect(1080, 418, 300, 50, 25, '#922b21');
      c.text('CUM ERA', 1230, 452, 24, '#ffffff', { literal: true, align: 'center' });
      c.text(fit(c, eqMsg, 520, 22), 1080, 500, 22, '#f5b041', { literal: true });
    }
    function tapEq(x, y) {
      if (y <= 85 && x >= 1380) { view = eqFrom; return; }
      if (y >= 412 && y <= 474) {
        if (x >= 1080 && x <= 1380) { if (eqStart) Object.keys(eqStart).forEach(function (t) { if (vol.prop(+t) !== eqStart[t]) eqSet(+t, eqStart[t]); }); return; }
        var pi = Math.floor((x - 40) / 205), pr = EQ_PRESETS[pi];
        if (pr && x - 40 - pi * 205 <= 195) { if (typeof vol.prop(2) === 'number' && vol.prop(2) !== pr[1]) eqSet(2, pr[1]); if (typeof vol.prop(3) === 'number' && vol.prop(3) !== pr[2]) setTimeout(function () { eqSet(3, pr[2]); }, 150); }
        return;
      }
      var i = Math.floor((y - EQ_Y0) / EQ_STEP), r = EQ_ROWS[i];
      if (!r || y < EQ_Y0) return;
      var v = vol.prop(r[0]);
      if (typeof v !== 'number') { eqMsg = 'masina nu are acest reglaj'; return; }
      var nv = v;
      if (x >= 430 && x <= 540) nv = v - 1;
      else if (x >= 1220 && x <= 1330) nv = v + 1;
      else if (x >= EQ_BAR.x - 20 && x <= EQ_BAR.x + EQ_BAR.w + 20) nv = Math.round(r[2] + (Math.max(0, Math.min(1, (x - EQ_BAR.x) / EQ_BAR.w))) * (r[3] - r[2]));
      nv = Math.max(r[2], Math.min(r[3], nv));
      if (nv !== v) eqSet(r[0], nv);
    }
    var radioThenPlay = '', radioTries = 0, lastPlayLine = '', enqAfter = 0, startAsk = 0, startHeard = 0;
    // the song's own name, without the artist, the brackets and the noise: "Florin Salam - Esti facuta pe inima mea
    // (Bio Bio la Manele)" -> "esti facuta pe inima mea"
    function songWords(t) {
      t = String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      t = t.replace(/[\(\[\{][^\)\]\}]*[\)\]\}]/g, ' ').replace(/\|.*$/, ' ');
      var k = t.indexOf(' - '); if (k >= 0) t = t.slice(k + 3);
      t = t.replace(/\b(official|oficial|video|audio|videoclip|clip|live|lyrics?|hit|remix|cover|new|nou|nemuritor|\d{4})\b/g, ' ');
      return t.split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 3; });
    }
    function sameSong(a, b) {
      var A = songWords(a), B = songWords(b);
      if (A.length < 2 || B.length < 2) return false;
      var inB = A.filter(function (w) { return B.indexOf(w) >= 0; }).length;
      return inB / Math.min(A.length, B.length) >= 0.6;
    }
    // the guess: the first search result is usually the one chosen, so it is downloaded while the list is read
    // (the same way as the queue's next song); choosing it then plays it at once. Back without choosing: the
    // queue's next song is asked for again.
    function guessFirst() {
      var g = results[0];
      if (!g || (now && g.id === now.id)) return;
      try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-prefetch.json'), JSON.stringify({ t: Date.now(), id: g.id, keep: now ? now.id : '', drc: settingsYT.drc !== false })); audio.log('descarc pe ghicite: ' + g.title); } catch (e) { /* */ }
    }
    function writePrefetch() {
      var nx = queue.length > 1 ? queue[(qi + 1) % queue.length] : null;
      if (nx && now && nx.id !== now.id) {
        try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-prefetch.json'), JSON.stringify({ t: Date.now(), id: nx.id, keep: now.id, drc: settingsYT.drc !== false })); } catch (e) { /* */ }
      }
    }
    // a song added from the phone ("+"): after the current one, after those added before it
    function enqueue(x) {
      var it = entry(x);
      if (!queue.length || qi < 0 || !now) { queue = [it]; playIndex(0); return; }
      var at = Math.min(queue.length, qi + 1 + enqAfter);
      queue.splice(at, 0, it); enqAfter++;
      audio.log('la rand: ' + it.title + ' (pozitia ' + (at + 1) + ')');
      if (at === qi + 1) writePrefetch();
    }
    // resume at start: the last queue, the song and its second, if the music was ours when the car stopped
    var resume = null, resumeTries = 0;
    var resumeWait = false;
    function retryResume() {
      if (resumeWait) return;
      if (!resume || resumeTries >= 12) { resume = null; ytLine = 'Nu am putut relua ultima piesa (fara internet?)'; return; }
      resumeTries++;
      ytLine = 'Astept internet ca sa reiau piesa... (' + resumeTries + ')';
      var id = resume.id;
      resumeWait = true;
      setTimeout(function () { resumeWait = false; if (resume && resume.id === id) request('play', id); }, 15000);
    }
    (function loadState() {
      var st = null;
      try { st = JSON.parse(fs.readFileSync(path.join(ctx.dataDir, 'yt-state.json'), 'utf8')); } catch (e) { return; }
      if (!st || !Array.isArray(st.queue) || !st.queue.length || !(st.qi >= 0) || !st.queue[st.qi]) return;
      queue = st.queue; qi = st.qi; now = queue[qi];
      ytLine = 'Ultima piesa: apasa play sau alege alta';
      if (settingsYT.resume !== false && st.playing && Date.now() - st.t < 12 * 3600 * 1000) {
        resume = { id: now.id, pos: +st.pos || 0 };
        ytLine = 'Reiau ultima piesa...';
        setTimeout(function () { if (resume && now && resume.id === now.id) request('play', now.id); }, 6000);
      }
    })();

    // the song ended (PLAY then STOP, not a pause): the next one in the results
    // the song really ended: it played (counted only while PLAY) close to its full length, then STOP.
    // Never while a new song is being fetched or started (the player stops briefly for each new file).
    function autoNext() {
      var st = audio.state(), t = Date.now();
      var playing = /STATE_PLAY/.test(st);
      // how long the car's player took from the file being ready to playing it (shown under the title)
      if (playing && startAsk && !startHeard) {
        startHeard = t;
        var took = ((t - startAsk) / 1000).toFixed(1);
        audio.log('playerul a pornit piesa dupa ' + took + ' s');
        ytLine = lastPlayLine = lastPlayLine + '   ·   canta dupa ' + took + ' s';
      }
      if (playing && lastTick) playedMs += t - lastTick;
      lastTick = t;
      if (playing) wasPlaying = true;
      if (t < micHold) { wasPlaying = false; return; }        // the microphone test is playing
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
        else if (qi >= queue.length - 1 && settingsYT.radio !== false && now) {
          // the last song ended before the radio's songs came: they start when they come, not this song again
          radioThenPlay = now.id; radioTries = 0;
          audio.log('lista s-a terminat: astept radioul');
          request('related', now.id);
        }
        else playIndex(qi + 1);
      }
    }

    // ---- now-playing screen (like a phone's): picture, title, time bar, three round buttons ----
    var thumbFor = '', thumbTry = 0, coverRgb = null;
    // the interior lights in the cover's colour while our song plays (settings: off by default)
    var amb = ambientYt.create(ctx, ctx.log), ambOffSince = 0;
    // the turn signals and hazards (Light.StatusFunctionsIndicators activeFunctionIndicateDirection, by name or number,
    // Ambient config's own list): the driver's (held or tapped), the driving assistant's, the hazards; lock flashes none
    var TURN = { DAUERBLINKEN_LINKS: 'left', TIPPBLINKEN_LINKS: 'left', DAUERBLINKEN_RECHTS: 'right', TIPPBLINKEN_RECHTS: 'right',
      WARNBLINKEN_MANUELL: 'both', CRASH_BLINKEN: 'both', AUFFAHRWARNBLINKEN: 'both', WARNBLINKEN_NACH_GEFAHRENBREMSUNG: 'both',
      FAS_WARNBLINKEN_AUSPRAEGUNG_1: 'both', FAS_WARNBLINKEN_AUSPRAEGUNG_2: 'both', FAS_WARNBLINKEN_AUSPRAEGUNG_3: 'both',
      FAS_RICHTUNGSBLINKEN_LOWPRIO_LINKS: 'left', FAS_RICHTUNGSBLINKEN_MIDPRIO_LINKS: 'left', FAS_RICHTUNGSBLINKEN_HIGHPRIO_LINKS: 'left',
      FAS_RICHTUNGSBLINKEN_LOWPRIO_RECHTS: 'right', FAS_RICHTUNGSBLINKEN_MIDPRIO_RECHTS: 'right', FAS_RICHTUNGSBLINKEN_HIGHPRIO_RECHTS: 'right' };
    var TURN_NO = { 1: 'both', 6: 'both', 7: 'left', 8: 'right', 9: 'left', 10: 'right', 12: 'both', 13: 'both', 16: 'both', 18: 'left', 19: 'right',
      20: 'left', 21: 'right', 22: 'left', 23: 'right', 24: 'both', 25: 'both' };
    function turnSide(v) {
      var x = v && typeof v === 'object' ? v.activeFunctionIndicateDirection : v;
      return (typeof x === 'number' ? TURN_NO[x] : TURN[x]) || null;
    }
    var turnNow = null;
    var GLOW_ORDER = [false, 'dash', 'doors', 'all'], GLOW_RO = { dash: 'BORD', doors: 'USI', all: 'BORD+USI' };
    function glowWhere() { var g = settingsYT.turnGlow; return g === true ? 'doors' : g || false; }
    function turnApply() {
      if (settingsYT.turnGlow) { amb.yieldTo(false); amb.turnGlow(turnNow, [0, 230, 60], glowWhere()); }
      else { amb.turnGlow(null); amb.yieldTo(!!turnNow); }
    }
    // the light list (which light is which door's line): read once from the body controller, kept in the settings
    if (Array.isArray(settingsYT.lightMap) && settingsYT.lightMap.length) amb.setMap(settingsYT.lightMap);
    // our own turn-signal glow is gone again (0.53.0: not liked); Ambient config's is left the lights while on
    if (settingsYT.turnGlow) { settingsYT.turnGlow = false; }
    // the cover's colour: on the doors' lights only (the dashboard and the rest keep the car's own) or the whole car
    function zoneNow() { return settingsYT.zone === 'all' ? 'all' : 'doors'; }
    amb.zone(zoneNow() === 'doors' ? 'doors' : null);
    function readLightMap() {
      amb.readMap(function (m, e) {
        if (m) { settingsYT.lightMap = m; saveSettings(); audio.log('lumini: ' + m.length + ' gasite'); if (zoneNow() === 'doors') { amb.zone(null); amb.zone('doors'); } }
        else audio.log('lumini: lista necitita' + (e ? ': ' + e : ''));
      });
    }
    if (zoneNow() === 'doors' && !(Array.isArray(settingsYT.lightMap) && settingsYT.lightMap.length)) setTimeout(readLightMap, 8000);
    try {
      var tw = ctx.signals && ctx.signals.watch && ctx.signals.watch('de.bmw.body.Light', '1', { StatusFunctionsIndicators: function (v) { turnNow = turnSide(v); turnApply(); } }, ctx.log);
      if (tw && tw.catch) tw.catch(function (e) { ctx.log.warn('semnalizare: ' + (e && e.message || e)); });
    } catch (e) { ctx.log.warn('semnalizare: ' + e.message); }
    // ---- microphone test (ytp-player 0.25.0+): it records 4 s from every microphone it finds, we play the loudest back
    var micReq = 0, micPlayed = 0, micHold = 0, micBack = null, micMsg = '';
    function micStart() {
      if (micReq && Date.now() - micReq < 25000 && !micPlayed) return;
      micReq = Date.now(); micPlayed = 0; micMsg = 'pornesc...';
      try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-mic.json'), JSON.stringify({ t: micReq })); audio.log('test microfon cerut'); }
      catch (e) { micMsg = 'nu pot scrie cererea: ' + e.message; }
    }
    function micStatus() { var st = playerStatus(), m = st && st.mic; return m && m.at >= micReq - 3000 ? m : null; }
    function micText() {
      if (!micReq || Date.now() - micReq > 120000) return '';
      var m = micStatus();
      if (!m) return Date.now() - micReq > 6000 ? 'serviciul nu raspunde (actualizeaza YT Player video la 0.27.0)' : micMsg;
      if (micPlayed) return micMsg;
      return m.state + (m.best ? '  ·  ' + m.best : '');
    }
    function micTick() {
      if (micBack && Date.now() > micHold) {
        // the song that was playing goes on from where it was
        var b = micBack; micBack = null;
        if (now && now.id === b.id) { var v0 = view; resume = { id: b.id, pos: b.pos }; playIndex(qi); view = v0; }
      }
      if (!micReq || micPlayed || Date.now() - micReq > 60000) return;
      var m = micStatus();
      if (!m || !m.t || m.t < micReq) return;
      micPlayed = Date.now();
      (m.results || []).forEach(function (r) { audio.log('microfon ' + r.dev + ': ' + (r.ok ? r.levels : 'eroare ' + r.err)); });
      if (!m.file) { micMsg = m.state; return; }
      var playing = /STATE_PLAY/.test(audio.state()) && !audio.isMuted() && audio.ownsAudio();
      micBack = playing && now ? { id: now.id, pos: playedMs } : null;
      micHold = Date.now() + 9000;
      micMsg = 'ascult inregistrarea  ·  ' + m.best + (/liniste/.test(m.state) ? '  ·  E LINISTE' : '');
      audio.playPath(m.file, { id: 'mictest', title: 'Test microfon', artist: 'MEDIA YOUTUBE', next: [] });
    }
    // ---- exterior light show (an option, off by default): the body controller's light functions (BDC 2E D542, each
    // flash timed and switched off by the car itself) in a sequence, only while parked in P; stops at once otherwise
    var parkedOk = false, lamps = null, lampsFind = null, showMsg = '', showAt = 0;
    var RO = { 'Welcome': 'Bun venit', 'Left right': 'Stanga-dreapta', 'Pulse': 'Puls', 'Rear only': 'Doar spate', 'Wave': 'Val',
      'Hazard style': 'Avarii', 'Wig-Wag': 'Wig-wag', 'Dual Flash': 'Dublu', 'Chase': 'Urmarire', 'Knight Rider': 'Knight Rider',
      'Front-Rear Wave': 'Fata-spate', 'All Flash': 'Toate odata', 'Alternating': 'Alternativ', 'Heartbeat': 'Bataie de inima', 'Sparkle': 'Sclipiri' };
    var SHOWS = presets.DEFAULTS.map(function (p) { return { ro: RO[p.name] || p.name, beatMs: p.beatMs, beats: p.beats }; })
      .concat(presets.EFFECTS.map(function (e) { var p = { name: '', beats: [] }; presets.fill(p, e[0]); return { ro: RO[p.name] || p.name, beatMs: 300, beats: p.beats }; }));
    function showIdx() { var i = +settingsYT.show || 0; return i >= 0 && i < SHOWS.length ? i : 0; }
    function roNote(n) {
      return String(n || '').replace(/^Sequence not started: /, 'nu a pornit: ').replace(/^Sequence stopped: refused/, 'oprit: masina a refuzat')
        .replace(/^Sequence stopped: /, 'oprit: ').replace(/^Sequence: the body controller refused the diagnostic session/, 'calculatorul de bord a refuzat')
        .replace(/^Sequence done.*/, 'gata').replace(/^Sequence stopped$/, 'oprit').replace(/^Sequence (starting\.\.\.|on)$/, 'porneste...')
        .replace(/the lights rest (\d+) s more/, 'luminile se odihnesc inca $1 s').replace(/no lamp control found yet/, 'nu am gasit comanda luminilor');
    }
    function showText() {
      if (lamps && lamps.running) return 'Spectacol: ' + SHOWS[showIdx()].ro + ' ruleaza';
      if (showMsg && Date.now() - showAt < 60000) return 'Spectacol: ' + showMsg;
      if (lamps && lamps.note && Date.now() - showAt < 60000) return 'Spectacol: ' + roNote(lamps.note);
      return '';
    }
    function say(m) { showMsg = m; showAt = Date.now(); }
    function ensureLamps() {
      if (lamps && lamps.kind) return Promise.resolve(lamps);
      if (lampsFind) return lampsFind;
      say('caut luminile masinii (pana la 30 s)...');
      var L = require('./lamps');
      lampsFind = new (require('./kit/diag').Diag)(ctx.signals, ctx.log).init().then(function (d) {
        d.quiet = true; d.busyLog = false;
        lamps = new L.Lamps({ diag: d, log: ctx.log, allowed: function () { return parkedOk ? null : 'masina nu e parcata in P'; }, hold: function (on) { return amb.hold(on); } });
        lamps.on('change', function () { if (lamps.note) { showMsg = ''; showAt = Date.now(); } });
        return lamps.find();
      }).then(function () {
        lampsFind = null;
        var why = L.playWhy(lamps);
        audio.log('lumini exterioare: ' + (lamps.kindName || 'negasite') + (why ? ' (' + why + ')' : ''));
        if (why) { say(lamps.kind ? 'masina are alt fel de comanda a luminilor (' + lamps.kindName + ')' : 'nu am gasit comanda luminilor'); lamps.kind = lamps.kind || null; return null; }
        showMsg = ''; return lamps;
      }, function (e) { lampsFind = null; say('eroare: ' + (e && e.message || e)); return null; });
      return lampsFind;
    }
    function showToggle() {
      if (lamps && lamps.running) { lamps.stop(); say('opresc...'); return; }
      if (!parkedOk) { say('doar cu masina parcata, in P'); return; }
      var sh = SHOWS[showIdx()];
      ensureLamps().then(function (l) {
        if (!l || !settingsYT.exterior) return;
        if (!parkedOk) { say('doar cu masina parcata, in P'); return; }
        showMsg = ''; showAt = Date.now();
        audio.log('spectacol lumini: ' + sh.ro);
        l.play(sh.beats, { beatMs: sh.beatMs, loops: 10 }).catch(function (e) { say('eroare: ' + (e && e.message || e)); });
      });
    }
    function ambientTick() {
      var st = audio.state(), playing = /STATE_PLAY/.test(st) && !audio.isMuted() && audio.ownsAudio();
      var rgb = coverRgb && now && coverRgb.id === now.id ? coverRgb.rgb : null;
      if (settingsYT.ambient && playing && rgb) { ambOffSince = 0; amb.show(rgb); return; }
      // a moment between two songs, a short pause: the colour stays; longer, or switched off: the car's own colour
      if (!settingsYT.ambient) { amb.release(); return; }
      if (!ambOffSince) ambOffSince = Date.now();
      if (Date.now() - ambOffSince > 8000) amb.release();
    }
    // the lights' colour chosen by hand for a song (tap on the cover): its place in the cover's palette, kept per song
    var lightToast = 0;
    function lightPick(id) { var m = settingsYT.lights || {}; return +m[id] || 0; }
    function lightNext() {
      if (!now || !coverRgb || coverRgb.id !== now.id || !coverRgb.pal) return;
      var pal = coverRgb.pal, pk = (coverRgb.pick + 1) % pal.length;
      coverRgb.pick = pk; coverRgb.rgb = pal[pk];
      var m = settingsYT.lights || {}; if (pk) m[now.id] = pk; else delete m[now.id];
      var ks = Object.keys(m); if (ks.length > 300) delete m[ks[0]];
      settingsYT.lights = m; saveSettings();
      if (!pal[pk]) amb.release();
      lightToast = Date.now();
      audio.log('lumini: culoarea ' + (pk + 1) + '/' + pal.length + ' ' + (pal[pk] ? pal[pk].join(',') : 'masina'));
    }
    function loadThumb() {
      var id = now && now.id;
      if (!id || id === thumbFor || Date.now() - thumbTry < 1000) return;
      thumbTry = Date.now();
      try {
        var b = fs.readFileSync('/run/ytp-media/thumb/' + id + '.rgba');
        if (b.length === THUMB_W * THUMB_H * 4) {
          rec.setImage(THUMB_ID, THUMB_W, THUMB_H, b); thumbFor = id;
          try { var pal = ambientYt.coverPalette(b, THUMB_W, THUMB_H), pk = lightPick(id) % pal.length; coverRgb = { id: id, pal: pal, pick: pk, rgb: pal[pk] }; } catch (e) { coverRgb = null; }
        }
      } catch (e) { /* not yet */ }
    }
    function mmss(ms) { var t = Math.max(0, Math.round(ms / 1000)); return Math.floor(t / 60) + ':' + ('0' + (t % 60)).slice(-2); }
    function triangle(c, x, y, w, h, dir, col) {   // dir 1: pointing right, -1: left
      var tip = x + (dir > 0 ? w : 0), back = x + (dir > 0 ? 0 : w);
      c.quad([[back, y], [tip, y + h / 2], [tip, y + h / 2], [back, y + h]], col);
    }
    function heart(c, x, y, r, col) {
      c.circle(x - r * 0.55, y - r * 0.35, r * 0.62, col); c.circle(x + r * 0.55, y - r * 0.35, r * 0.62, col);
      c.quad([[x - r * 1.12, y - r * 0.15], [x + r * 1.12, y - r * 0.15], [x, y + r * 1.1], [x, y + r * 1.1]], col);
    }
    function triangle2down(c, x, y, w, h, col) { c.quad([[x - w / 2, y - h], [x + w / 2, y - h], [x, y], [x, y]], col); }
    // saved for offline (ytp-player 0.20.0+): 'gata', 'acum' (being saved), 'rand' (waiting) or ''
    function savedState(id) {
      var st = playerStatus();
      if (!st || !id) return '';
      if ((st.saved || []).some(function (x) { return x.id === id; })) return 'gata';
      if (st.saving && st.saving.now && now && now.id === id && st.saving.now === now.title) return 'acum';
      return savedAsk[id] && Date.now() - savedAsk[id] < 600000 ? 'acum' : '';
    }
    var savedAsk = {};
    function saveSongs(list) {
      var add = (list || []).filter(function (x) { return x && x.id; }).map(entry);
      if (!add.length) return;
      add.forEach(function (x) { savedAsk[x.id] = Date.now(); });
      try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-save.json'), JSON.stringify({ t: Date.now(), add: add, drc: settingsYT.drc !== false })); audio.log('salvez in masina: ' + add.length + ' piese'); }
      catch (e) { audio.log('salvare: ' + e.message); }
    }
    function delSaved(id) {
      try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-save.json'), JSON.stringify({ t: Date.now(), del: [id] })); } catch (e) { /* */ }
    }

    // ---- library: FAVORITE / RECENTE / SALVATE / SETARI ----
    var libS = { tab: 'fav', sy: 0, max: 0, del: false };   // sy: how far the list is scrolled (px)
    var LIB_TABS = [['queue', 'URMEAZA'], ['fav', 'FAVORITE'], ['recent', 'RECENTE'], ['saved', 'SALVATE'], ['set', 'SETARI']];
    var TAB_W = 255, TAB_STEP = 265;
    var LIB_ROWS = 5, LIB_Y0 = 90, LIB_RH = 70, LIB_VIEW = 350, SET_RH = 40, SET_STEP = 42;
    function libList() {
      if (libS.tab === 'queue') return queue;
      if (libS.tab === 'fav') return lib.fav;
      if (libS.tab === 'recent') return lib.recent;
      if (libS.tab === 'saved') { var st = playerStatus(); return (st && st.saved) || []; }
      return [];
    }
    var SETTINGS_ROWS = [
      ['radio', 'Radio automat: la finalul listei continua cu piese asemanatoare'],
      ['drc', 'Volum egal intre piese (volumul stabil YouTube)'],
      ['resume', 'Reluare automata a ultimei piese la pornirea masinii'],
      ['searchRadio', 'Din cautare: dupa piesa aleasa, radio (nu alte versiuni ale ei)'],
      ['ambient', 'Lumini ambientale dupa culoarea dominanta a copertei (bordul ramane in culoarea masinii)'],
      ['exterior', 'Spectacol lumini exterioare (doar parcat, in P)'],
      ['eq', 'Egalizator: joase, inalte, balans, fader'],
      ['waze', 'Waze in bord mai fluid (imagine putin mai moale; dupa repornirea masinii)'],
      ['mic', 'Test microfon: inregistreaza 4 s si ti le reda (pentru mesaje vocale)'],
      ['diag', 'Diagnostic (pentru depanare: ce face playerul, descarcarea, sunetul)']
    ];
    function setVal(k) { return k === 'fast' || k === 'ambient' || k === 'exterior' ? !!settingsYT[k] : settingsYT[k] !== false; }
    function mmss2(sec) { sec = Math.round(+sec || 0); return sec ? Math.floor(sec / 60) + ':' + ('0' + sec % 60).slice(-2) : ''; }
    // the queue opens with the song playing second from the top (the one before it shows above)
    function queueScroll() { return Math.max(0, Math.min((qi - 1) * LIB_RH, queue.length * LIB_RH - LIB_VIEW)); }
    // a finger dragged on the list (or the controller turned on it): the list follows
    if (typeof ctx.onScroll === 'function') ctx.onScroll(function (dy) {
      if (view !== 'lib' || libS.tab === 'set' || page !== 0) return false;
      var was = libS.sy;
      libS.sy = Math.max(0, Math.min(libS.max, libS.sy + dy));
      return libS.sy !== was;
    });
    function removeFromQueue(i) {
      if (i === qi || !queue[i]) return;
      queue.splice(i, 1);
      if (i < qi) qi--;
      else if (i === qi + 1) writePrefetch();
      if (enqAfter > 0 && i > qi && i <= qi + enqAfter) enqAfter--;
    }
    // the songs after the current one in another order
    function shuffleRest() {
      var rest = queue.slice(qi + 1);
      for (var i = rest.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = rest[i]; rest[i] = rest[j]; rest[j] = t; }
      queue = queue.slice(0, qi + 1).concat(rest); enqAfter = 0;
      writePrefetch();
      audio.log('lista amestecata');
    }
    function drawLib(c) {
      c.gradientRect(0, 0, W, H, [[0, '#3b1d33'], [0.55, '#1e2238'], [1, '#14303a']]);
      LIB_TABS.forEach(function (t, i) {
        var x = 40 + i * TAB_STEP, on = libS.tab === t[0];
        c.roundRect(x, 22, TAB_W, 56, 28, on ? '#e1001a' : '#ffffff1a');
        c.text(t[1] + (t[0] === 'queue' && queue.length ? ' (' + queue.length + ')' : ''), x + TAB_W / 2, 61, 26, '#ffffff', { literal: true, align: 'center' });
      });
      c.roundRect(1380, 22, 180, 56, 28, '#ffffff1a');
      c.text('INAPOI', 1470, 61, 28, '#ffffff', { literal: true, align: 'center' });
      if (libS.tab === 'set') {
        SETTINGS_ROWS.forEach(function (r, i) {
          var y = LIB_Y0 + i * SET_STEP;
          c.roundRect(40, y, 1520, SET_RH, 14, '#ffffff12');
          if (r[0] === 'mic') {
            var ms = micText(), talk = /vorbeste/i.test(ms);
            c.text(ms ? fit(c, 'Microfon: ' + ms, 1250, 24) : r[1], 70, y + 29, 24, talk ? '#ffd23f' : '#ffffff', { literal: true });
            c.roundRect(1350, y + 4, 190, 33, 16, talk ? '#e1001a' : '#e67e22');
            c.text(talk ? 'VORBESTE!' : 'PORNESTE', 1445, y + 29, 23, '#ffffff', { literal: true, align: 'center' });
            return;
          }
          if (r[0] === 'ambient') {
            c.text(fit(c, r[1], 1050, 24), 70, y + 29, 24, '#ffffff', { literal: true });
            var zd = zoneNow() === 'doors';
            c.roundRect(1130, y + 4, 240, 33, 16, zd ? '#2e86de' : '#5a5f75');
            c.text(zd ? 'DOAR PE USI' : 'TOATA MASINA', 1250, y + 29, 21, '#ffffff', { literal: true, align: 'center' });
            var av = setVal('ambient');
            c.roundRect(1390, y + 4, 150, 33, 16, av ? '#1f8b4c' : '#5a5f75');
            c.text(av ? 'DA' : 'NU', 1465, y + 29, 24, '#ffffff', { literal: true, align: 'center' });
            return;
          }
          if (r[0] === 'exterior' && setVal('exterior')) {
            var run = !!(lamps && lamps.running);
            c.text(fit(c, showText() || r[1], 780, 24), 70, y + 29, 24, run ? '#ffd23f' : '#ffffff', { literal: true });
            c.roundRect(870, y + 4, 280, 33, 16, '#2e86de');
            c.text(fit(c, '< ' + SHOWS[showIdx()].ro + ' >', 260, 22), 1010, y + 29, 22, '#ffffff', { literal: true, align: 'center' });
            c.roundRect(1170, y + 4, 200, 33, 16, run ? '#e1001a' : '#e67e22');
            c.text(run ? 'OPRESTE' : 'PORNESTE', 1270, y + 29, 23, '#ffffff', { literal: true, align: 'center' });
            c.roundRect(1390, y + 4, 150, 33, 16, '#1f8b4c');
            c.text('DA', 1465, y + 29, 24, '#ffffff', { literal: true, align: 'center' });
            return;
          }
          if (r[0] === 'waze') {
            var wz = (playerStatus() || {}).waze;
            c.text(fit(c, wz && wz.note ? 'Waze in bord: ' + wz.note : r[1], 1290, 24), 70, y + 29, 24, '#ffffff', { literal: true });
            var wOn = !!(wz && wz.fluid), wOk = !!(wz && wz.supported);
            c.roundRect(1390, y + 4, 150, 33, 16, !wOk ? '#3a3f55' : wOn ? '#1f8b4c' : '#5a5f75');
            c.text(!wz ? '...' : !wOk ? 'N/A' : wOn ? 'DA' : 'NU', 1465, y + 29, 24, '#ffffff', { literal: true, align: 'center' });
            return;
          }
          c.text(r[1], 70, y + 29, 24, '#ffffff', { literal: true });
          if (r[0] === 'diag' || r[0] === 'eq') {
            c.roundRect(1350, y + 4, 190, 33, 16, r[0] === 'eq' ? '#8e44ad' : '#2e86de');
            c.text('DESCHIDE', 1445, y + 29, 23, '#ffffff', { literal: true, align: 'center' });
            return;
          }
          var v = setVal(r[0]);
          c.roundRect(1390, y + 4, 150, 33, 16, v ? '#1f8b4c' : '#5a5f75');
          c.text(v ? 'DA' : 'NU', 1465, y + 29, 24, '#ffffff', { literal: true, align: 'center' });
        });
        return;
      }
      var list = libList();
      libS.max = Math.max(0, list.length * LIB_RH - LIB_VIEW);
      if (libS.sy > libS.max) libS.sy = libS.max;
      if (libS.sy < 0) libS.sy = 0;
      var from = Math.floor(libS.sy / LIB_RH), to = Math.min(list.length, Math.ceil((libS.sy + LIB_VIEW) / LIB_RH));
      if (!list.length) {
        c.text(libS.tab === 'queue' ? 'Lista e goala: cauta o piesa sau porneste una din Favorite.' : libS.tab === 'fav' ? 'Nicio piesa favorita: apasa inima de pe ecranul piesei.' : libS.tab === 'recent' ? 'Nicio piesa ascultata inca.' :
          'Nicio piesa salvata: apasa sageata de pe ecranul piesei sau SALVEAZA TOATE la Favorite.', 70, 200, 30, '#d5d8e0', { literal: true });
      }
      // the list scrolls under a finger: rows cut at the edges of its area
      c.clip(0, LIB_Y0, W, LIB_VIEW);
      list.slice(from, to).forEach(function (x, k) {
        var idx = from + k, y = LIB_Y0 + idx * LIB_RH - libS.sy;
        var playing = libS.tab === 'queue' ? idx === qi : (now && now.id === x.id);
        var done = libS.tab === 'queue' && idx < qi;
        c.roundRect(40, y + 3, 1520, LIB_RH - 6, 12, playing ? '#e1001a40' : '#ffffff12');
        if (libS.tab === 'queue') c.text(playing ? '>' : String(idx + 1), 58, y + 45, 26, playing ? '#ffffff' : '#8a93ad', { literal: true });
        c.text(fit(c, (x.title || x.id), 1180, 28), libS.tab === 'queue' ? 110 : 70, y + 33, 28, done ? '#8a93ad' : '#ffffff', { literal: true });
        c.text(fit(c, (x.channel || '') + (x.duration ? '   ·   ' + mmss2(x.duration) : '') + (x.size ? '   ·   ' + (x.size / 1048576).toFixed(1) + ' MB' : '') + (x.radio ? '   ·   radio' : '') + (playing && libS.tab === 'queue' ? '   ·   canta acum' : ''), 1180, 22), libS.tab === 'queue' ? 110 : 70, y + 60, 22, '#aab7c4', { literal: true });
        if (libS.tab === 'queue' && libS.del && !playing) { c.roundRect(1380, y + 12, 160, 46, 23, '#922b21'); c.text('SCOATE', 1460, y + 46, 26, '#ffffff', { literal: true, align: 'center' }); }
        else if (libS.tab === 'saved' && libS.del) { c.roundRect(1380, y + 12, 160, 46, 23, '#922b21'); c.text('STERGE', 1460, y + 46, 26, '#ffffff', { literal: true, align: 'center' }); }
        else if (savedState(x.id) === 'gata' && libS.tab !== 'saved') c.text('salvata', 1540, y + 45, 22, '#7ddc8a', { literal: true, align: 'right' });
      });
      c.noclip();
      // scroll bar, right, when the list is longer than its area
      var sbar = null;
      if (libS.max > 0) {
        var bh = Math.max(40, LIB_VIEW * LIB_VIEW / (list.length * LIB_RH));
        sbar = { x: 1568, y: LIB_Y0 + (LIB_VIEW - bh) * libS.sy / libS.max, w: 8, h: bh };
        c.roundRect(1568, LIB_Y0, 8, LIB_VIEW, 4, '#ffffff14');
        c.roundRect(sbar.x, sbar.y, sbar.w, sbar.h, 4, '#ffffffaa');
      }
      c.scroll = { y: LIB_Y0, bar: sbar || { x: 1568, y: LIB_Y0, w: 8, h: LIB_VIEW } };
      // bottom: a screen up / down (the finger scrolls too), one action, the saving state
      var by = 452;
      c.roundRect(40, by, 100, 58, 29, libS.sy > 0 ? '#ffffff2a' : '#ffffff10');
      triangle(c, 76, by + 15, 24, 28, -1, '#ffffff');
      c.text(list.length ? (from + 1) + '-' + to + ' / ' + list.length : '0', 200, by + 40, 24, '#ffffff', { literal: true, align: 'center' });
      c.roundRect(260, by, 100, 58, 29, libS.sy < libS.max ? '#ffffff2a' : '#ffffff10');
      triangle(c, 300, by + 15, 24, 28, 1, '#ffffff');
      var act = libS.tab === 'saved' || libS.tab === 'queue' ? (libS.del ? 'GATA' : libS.tab === 'queue' ? 'SCOATE DIN LISTA' : 'STERGE PIESE') : (list.length ? 'SALVEAZA TOATE IN MASINA' : '');
      if (act && (libS.tab !== 'queue' || list.length > 1)) { c.roundRect(400, by, 460, 58, 29, libS.del ? '#922b21' : '#ffffff2a'); c.text(act, 630, by + 39, 24, '#ffffff', { literal: true, align: 'center' }); }
      if (libS.tab === 'queue' && list.length - qi > 2 && !libS.del) { c.roundRect(880, by, 260, 58, 29, '#ffffff2a'); c.text('AMESTECA', 1010, by + 39, 24, '#ffffff', { literal: true, align: 'center' }); }
      var st = playerStatus(), sv = st && st.saving;
      var info = !sv ? '' : sv.err ? sv.err : sv.now ? 'Se salveaza: ' + sv.now + (sv.left > 1 ? ' (inca ' + (sv.left - 1) + ')' : '') : sv.left ? 'In asteptare: ' + sv.left + ' piese' : (sv.freeMb ? 'Liber in masina: ' + sv.freeMb + ' MB' : '');
      if (info && libS.tab !== 'queue') c.text(fit(c, info, 660, 22), 890, by + 38, 22, sv && sv.err ? '#f39c12' : '#aab7c4', { literal: true });
      if (libS.tab === 'queue' && list.length) c.text(qi >= 0 ? 'Mai urmeaza ' + Math.max(0, list.length - qi - 1) + (settingsYT.radio !== false ? ', apoi radio' : '') : '', 1540, by + 38, 22, '#aab7c4', { literal: true, align: 'right' });
    }
    function tapLib(x, y) {
      if (y >= 14 && y <= 82) {
        if (x >= 1380) { view = 'player'; return; }
        var i = Math.floor((x - 40) / TAB_STEP);
        if (i >= 0 && i < LIB_TABS.length) { libS.tab = LIB_TABS[i][0]; libS.sy = libS.tab === 'queue' ? queueScroll() : 0; libS.del = false; }
        return;
      }
      if (libS.tab === 'set') {
        var r = Math.floor((y - LIB_Y0) / SET_STEP);
        if (r >= 0 && r < SETTINGS_ROWS.length) {
          var k = SETTINGS_ROWS[r][0];
          if (k === 'diag') { view = 'player'; page = 1; return; }
          if (k === 'eq') { view = 'eq'; eqFrom = 'lib'; eqBase(); return; }
          if (k === 'mic') { micStart(); return; }
          if (k === 'waze') {
            var wz2 = (playerStatus() || {}).waze;
            if (wz2 && wz2.supported) {
              try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-waze.json'), JSON.stringify({ fluid: !wz2.fluid, t: Date.now() })); } catch (e) { audio.log('waze: ' + e.message); }
              audio.log('waze in bord fluid: ' + (!wz2.fluid ? 'DA' : 'NU'));
            }
            return;
          }
          if (k === 'ambient' && x >= 1130 && x < 1380) {
            settingsYT.zone = zoneNow() === 'doors' ? 'all' : 'doors'; saveSettings();
            audio.log('lumini coperta: ' + (settingsYT.zone === 'doors' ? 'doar pe usi' : 'toata masina'));
            if (settingsYT.zone === 'doors' && !(Array.isArray(settingsYT.lightMap) && settingsYT.lightMap.length)) readLightMap();
            amb.zone(settingsYT.zone === 'doors' ? 'doors' : null);
            return;
          }
          if (k === 'exterior' && setVal('exterior') && x < 1380) {
            if (x >= 870 && x <= 1150) { settingsYT.show = (showIdx() + 1) % SHOWS.length; saveSettings(); }
            else if (x >= 1170) showToggle();
            return;
          }
          if (k === 'exterior' && setVal('exterior')) { if (lamps) lamps.stop(); }
          settingsYT[k] = !setVal(k); saveSettings();
          audio.log('setare ' + k + ': ' + (settingsYT[k] ? 'DA' : 'NU'));
        }
        return;
      }
      var list = libList();
      if (y >= 452) {
        if (x >= 40 && x <= 140) libS.sy = Math.max(0, libS.sy - (LIB_VIEW - LIB_RH));
        else if (x >= 260 && x <= 360) libS.sy = Math.min(libS.max, libS.sy + (LIB_VIEW - LIB_RH));
        else if (x >= 400 && x <= 860) {
          if (libS.tab === 'saved' || libS.tab === 'queue') libS.del = !libS.del;
          else if (list.length) saveSongs(list);
        }
        else if (x >= 880 && x <= 1140 && libS.tab === 'queue' && !libS.del && queue.length - qi > 2) shuffleRest();
        return;
      }
      if (y < LIB_Y0 || y >= LIB_Y0 + LIB_VIEW) return;
      var i2 = Math.floor((y - LIB_Y0 + libS.sy) / LIB_RH);
      if (!list[i2]) return;
      if (libS.tab === 'saved' && libS.del) { delSaved(list[i2].id); return; }
      if (libS.tab === 'queue') {
        if (libS.del) { removeFromQueue(i2); return; }
        if (i2 !== qi) { resume = null; playIndex(i2); }
        else view = 'player';
        return;
      }
      // the list becomes the queue, from the song tapped
      queue = list.map(entry); resume = null;
      playIndex(i2);
    }
    function drawNowPlaying(c, d) {
      loadThumb();
      c.gradientRect(0, 0, W, H, [[0, '#3b1d33'], [0.55, '#1e2238'], [1, '#14303a']]);
      if (!sigReady) { sigReady = 1; try { var sb = require('./signature').rgba(); if (sb.length === SIG.w * SIG.h * 4) { rec.setImage(SIG_ID, SIG.w, SIG.h, sb); sigReady = 2; } } catch (e) { /* no signature */ } }
      if (sigReady === 2) c.image(SIG_ID, SIG.x, SIG.y, SIG.w, SIG.h);
      // the picture, left
      var px = 60, py = 60, pw = 480, ph = 270;
      if (now && thumbFor === now.id) c.image(THUMB_ID, px, py, pw, ph);
      else {
        c.roundRect(px, py, pw, ph, 18, '#2a2f45');
        c.text('YT', px + pw / 2, py + ph / 2 + 30, 96, '#e62117', { literal: true, align: 'center' });
      }
      if (lightToast && Date.now() - lightToast < 2500 && coverRgb && coverRgb.pal) {
        var lc = coverRgb.rgb, lbl = 'Lumini: ' + (lc ? 'culoarea ' + (coverRgb.pick + 1) + ' din ' + (coverRgb.pal.length - 1) : 'culoarea masinii');
        c.roundRect(px + 20, py + ph - 62, pw - 40, 46, 23, '#000000b8');
        c.roundRect(px + 34, py + ph - 53, 28, 28, 14, lc ? '#' + lc.map(function (v) { return ('0' + v.toString(16)).slice(-2); }).join('') : '#ffffff');
        c.text(lbl, px + 76, py + ph - 30, 24, '#ffffff', { literal: true });
      }
      // title and channel
      var tx = 600, tw = 940;
      if (now) {
        c.text(fit(c, now.title, tw - 350, 46), tx, 112, 46, '#ffffff', { literal: true });
        c.text(fit(c, (now.channel || now.artist || ''), tw - 350, 32), tx, 162, 32, '#d5d8e0', { literal: true });
      } else {
        c.text('Apasa lupa rosie si cauta o melodie', tx, 125, 40, '#ffffff', { literal: true });
      }
      if (ytLine) c.text(fit(c, ytLine, tw, 22), tx, 205, 22, '#f5b041', { literal: true });
      // search: a big red magnifier
      drawSearchBtn(c, SEARCH.x, SEARCH.y, SEARCH.r);
      // settings: the gear, top right, in orange
      drawGear(c, GEAR.x, GEAR.y, 44);
      // the equalizer, beside them (so everyone finds it)
      drawEqBtn(c, EQ_BTN.x, EQ_BTN.y, EQ_BTN.r);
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
      if (qi >= 0 && queue.length) {
        // what comes next: a tap opens URMEAZA (the songs waiting)
        var nxt = queue[qi + 1];
        c.roundRect(px - 10, 362, 500, 52, 26, '#ffffff22');
        c.text(fit(c, 'URMEAZA: ' + (nxt ? nxt.title : (settingsYT.radio !== false ? 'radio (piese asemanatoare)' : 'lista se reia')), 380, 24), px + 10, 396, 24, '#ffffff', { literal: true });
        c.text((qi + 1) + '/' + queue.length + ' >', px + 478, 396, 22, '#ffd23f', { literal: true, align: 'right' });
      }
      void spd;
      // the phone remote's button (green while it is on)
      var ron = remoteState && remoteState.on;
      c.roundRect(PHONE_BTN.x, PHONE_BTN.y, PHONE_BTN.w, PHONE_BTN.h, PHONE_BTN.h / 2, ron ? '#1f8b4c' : '#ffffff1f');
      c.roundRect(PHONE_BTN.x + 24, PHONE_BTN.y + 13, 22, 36, 5, '#ffffff');
      c.roundRect(PHONE_BTN.x + 27, PHONE_BTN.y + 17, 16, 24, 2, ron ? '#1f8b4c' : '#3a3f58');
      c.text('TELEFON', PHONE_BTN.x + 60, PHONE_BTN.y + 42, 28, '#ffffff', { literal: true });
      // library: favourites, recent, saved, settings
      c.roundRect(LIB_BTN.x, LIB_BTN.y, LIB_BTN.w, LIB_BTN.h, LIB_BTN.h / 2, '#ffffff1f');
      c.text('BIBLIOTECA', LIB_BTN.x + LIB_BTN.w / 2, LIB_BTN.y + 42, 28, '#ffffff', { literal: true, align: 'center' });
      if (now) {
        // heart: favourite
        var fav = isFav(now.id);
        c.circle(HEART_X, y, 46, fav ? '#e1001a' : '#ffffff1a');
        heart(c, HEART_X, y + 2, 17, '#ffffff');
        // save for offline: arrow down; a tick once saved, orange while it saves
        var sst = savedState(now.id);
        c.circle(SAVE_X, y, 46, sst === 'gata' ? '#1f8b4c' : sst === 'acum' ? '#b9770e' : '#ffffff1a');
        if (sst === 'gata') { c.line(SAVE_X - 16, y + 2, SAVE_X - 4, y + 14, 6, '#ffffff'); c.line(SAVE_X - 4, y + 14, SAVE_X + 18, y - 12, 6, '#ffffff'); }
        else { c.fillRect(SAVE_X - 4, y - 22, 8, 22, '#ffffff'); triangle2down(c, SAVE_X, y + 12, 32, 16, '#ffffff'); c.fillRect(SAVE_X - 18, y + 18, 36, 5, '#ffffff'); }
      }
      if (!playerStatus()) c.text('Componenta YT Player video nu ruleaza (Store > Outils)', px, 512, 18, '#f39c12', { literal: true });
    }

    var last = null;
    var ps = null;

    // the logic runs every second whether the app is on screen or not (ctx.loop only runs while it is shown):
    // a finished download starts playing, the next song follows, keys work from any screen of the car
    // ---- phone remote (ytp-player 0.17.0+): the switch, what the phone sees, what it asks ----
    var remoteState = null, remoteAct = 0;
    function remoteSwitch(on, fresh) {
      if (on && !settingsYT.remoteAuto) { settingsYT.remoteAuto = true; saveSettings(); }
      remoteAutoAt = Date.now();
      try { fs.writeFileSync(path.join(ctx.dataDir, 'yt-remote-on.json'), JSON.stringify({ on: !!on, anywhere: !!settingsYT.anywhere, fresh: !!fresh, t: Date.now() })); } catch (e) { audio.log('telefon: ' + e.message); }
    }
    // once the phone was used, the remote comes on by itself at every start (same codes: no new scan)
    var remoteAutoAt = 0;
    function remoteAuto() {
      if (!settingsYT.remoteAuto || Date.now() - remoteAutoAt < 30000 || !playerStatus()) return;
      if (remoteState && remoteState.on) return;
      remoteSwitch(true);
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
      else if (a.do === 'enqueue' && results[a.i] && (!a.id || results[a.i].id === a.id)) enqueue(results[a.i]);
      else if (a.do === 'next' && queue.length) playIndex(qi + 1);
      else if (a.do === 'prev' && queue.length) playIndex(qi - 1);
      else if (a.do === 'pause') togglePause();
    }
    function drawPhone(c) {
      c.gradientRect(0, 0, W, H, [[0, '#3b1d33'], [0.55, '#1e2238'], [1, '#14303a']]);
      var r = remoteState, any = !!settingsYT.anywhere && r && r.anywhere && r.relayUrl;
      var url = any ? r.relayUrl : (r && r.on && r.urls && r.urls[0] && r.token ? r.urls[0] + '#' + r.token : null);
      if (url) {
        qr.draw(c, url, 70, 40, url.length > 46 ? 9 : 11);
        c.text('Telefonul ca telecomanda', 560, 100, 46, '#ffffff', { literal: true });
        c.text('Scaneaza codul cu camera telefonului', 560, 155, 32, '#d5d8e0', { literal: true });
        c.text('Cauti pe telefon, alegi piesa sau o pui la rand cu +, canta in masina.', 560, 200, 24, '#aab7c4', { literal: true });
        if (any) {
          c.text('De oriunde: orice telefon cu internet, prin ntfy.sh (gratuit).', 560, 250, 24, '#aab7c4', { literal: true });
          c.text(fit(c, 'Stare: ' + (r.relayStatus || '...'), 960, 24), 560, 290, 24, /^legat/.test(r.relayStatus || '') ? '#7ddc8a' : '#f39c12', { literal: true });
        } else {
          c.text('Merge pe telefonul care da internet masinii (hotspot sau cablu)', 560, 250, 24, '#aab7c4', { literal: true });
          c.text('sau pe un telefon conectat la Wi-Fi-ul masinii.', 560, 282, 24, '#aab7c4', { literal: true });
        }
        c.text(fit(c, url.split('#')[0], 900, 24), 560, 340, 24, '#ffd23f', { literal: true });
        c.text('Codul ramane acelasi: scanezi o data, apoi pui pagina pe ecranul telefonului.', 560, 376, 20, '#7ddc8a', { literal: true });
        c.roundRect(NEW_BTN.x, NEW_BTN.y, NEW_BTN.w, NEW_BTN.h, NEW_BTN.h / 2, '#e67e22');
        c.text('COD NOU', NEW_BTN.x + NEW_BTN.w / 2, NEW_BTN.y + 42, 28, '#ffffff', { literal: true, align: 'center' });
        if (r.error && !any) c.text(fit(c, 'Eroare: ' + r.error, 960, 18), 560, 404, 18, '#f39c12', { literal: true });
        c.roundRect(ANY_BTN.x, ANY_BTN.y, ANY_BTN.w, ANY_BTN.h, ANY_BTN.h / 2, settingsYT.anywhere ? '#1f8b4c' : '#ffffff26');
        c.text('DE ORIUNDE: ' + (settingsYT.anywhere ? 'DA' : 'NU'), ANY_BTN.x + ANY_BTN.w / 2, ANY_BTN.y + 42, 28, '#ffffff', { literal: true, align: 'center' });
        c.roundRect(PHONE_BACK.x, PHONE_BACK.y, PHONE_BACK.w, PHONE_BACK.h, PHONE_BACK.h / 2, '#ffffff26');
        c.text('INAPOI', PHONE_BACK.x + PHONE_BACK.w / 2, PHONE_BACK.y + 42, 28, '#ffffff', { literal: true, align: 'center' });
      } else {
        c.text('Telefonul ca telecomanda', 80, 120, 46, '#ffffff', { literal: true });
        c.text(r && r.error ? 'Eroare: ' + r.error : (r && r.on ? 'Pornesc... (masina are nevoie de internet de la telefon sau Wi-Fi)' : 'Pornesc... (componenta YT Player video 0.17.0+)'), 80, 190, 28, '#d5d8e0', { literal: true });
        c.roundRect(PHONE_BACK.x, PHONE_BACK.y, PHONE_BACK.w, PHONE_BACK.h, PHONE_BACK.h / 2, '#ffffff26');
        c.text('INAPOI', PHONE_BACK.x + PHONE_BACK.w / 2, PHONE_BACK.y + 42, 28, '#ffffff', { literal: true, align: 'center' });
      }
    }

    function logicTick() {
      try {
        var d = car ? car.data() : {};
        var ok = !(parked ? parked.moving() : true) && d.stage === 'P';
        parkedOk = ok;
        var pst = playerStatus();
        if (now && now.growing && pst && pst.fetch && pst.fetch.id === now.id && pst.fetch.grown) { now.growing = false; audio.log('rapid: piesa descarcata toata'); }
        ytLast = Date.now(); if (ytReq) ytWatch(pst); autoNext();
        try { loadThumb(); ambientTick(); } catch (e) { /* lights: never stop the player */ }
        try { micTick(); } catch (e) { audio.log('test microfon: ' + e.message); }
        if (VIDEO_ON) {   // (the car's flash: written only while the video is on)
          var vid = now && playingId && now.id === playingId;
          fs.writeFileSync(path.join(ctx.dataDir, 'yt-video.json'), JSON.stringify(vid ? {
            id: now.id, pos: audio.position(), at: Date.now(), playing: /STATE_PLAY/.test(audio.state()) && !audio.isMuted(), show: ok && page === 0 && view === 'player'
          } : { at: Date.now() }));
        }
        remoteTick(); remoteAuto();
        if (playingId && now && Date.now() - stateSavedAt > 60000) saveState(/STATE_PLAY/.test(audio.state()) && !audio.isMuted() && audio.ownsAudio());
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
        // a new search and back to the song, top right
        c.roundRect(RES_BTNS.search, 16, RES_BTNS.back - RES_BTNS.search - 16, 58, 29, '#e1001a');
        c.text('CAUTA ALTCEVA', (RES_BTNS.search + RES_BTNS.back - 16) / 2, 55, 26, '#ffffff', { literal: true, align: 'center' });
        c.roundRect(RES_BTNS.back, 16, W - 40 - RES_BTNS.back, 58, 29, '#ffffff26');
        c.text('INAPOI', (RES_BTNS.back + W - 40) / 2, 55, 26, '#ffffff', { literal: true, align: 'center' });
      } else if (page === 0 && view === 'phone') {
        drawPhone(c);
      } else if (page === 0 && view === 'lib') {
        drawLib(c);
      } else if (page === 0 && view === 'eq') {
        drawEq(c);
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
        c.text('v0.53.0', 520, 70, 26, '#888888', { literal: true });
        c.roundRect(DIAG_NEXT.x, DIAG_NEXT.y, DIAG_NEXT.w, DIAG_NEXT.h, DIAG_NEXT.h / 2, '#ffffff26');
        c.text('PAGINA >', DIAG_NEXT.x + DIAG_NEXT.w / 2, DIAG_NEXT.y + 40, 28, '#ffffff', { literal: true, align: 'center' });
        c.roundRect(DIAG_BACK.x, DIAG_BACK.y, DIAG_BACK.w, DIAG_BACK.h, DIAG_BACK.h / 2, '#e1001a');
        c.text('INAPOI', DIAG_BACK.x + DIAG_BACK.w / 2, DIAG_BACK.y + 40, 28, '#ffffff', { literal: true, align: 'center' });
        var from = (page - 1) * PER_PAGE;
        var chunk = allLines().slice(from, from + PER_PAGE);
        chunk.forEach(function (s, i) {
          var head = s.charAt(0) === '#';
          var sub = s.indexOf('## ') === 0;
          var col = sub ? '#f5b041' : head ? '#5dade2' : (s.indexOf('[DA]') === 0 ? '#2ecc71' : '#dddddd');
          c.text(fit(c, sub ? s.slice(3) : head ? s.slice(2) : s, W - 120, LINE_SIZE), 60, TOP + i * LINE_H + LINE_SIZE, LINE_SIZE, col, { literal: true });
        });
      }
      // the iDrive controller: every button of the page is a place the knob turns to and presses
      if (typeof c.target === 'function') try { addTargets(c); } catch (e) { ctx.log.warn('targets: ' + e.message); }
      // the volume level over every page, for 2 s after it changes
      volume.draw(c, W, vol.current());
      return ctx.ui.image('MAIN_GFX', c);
    });
  }
});
