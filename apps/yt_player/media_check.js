'use strict';
/**
 * media_check.js - etapa 2: ce poate unitatea pentru video si audio.
 * Doar citeste: fisiere din /dev, /proc, /usr/lib, PATH, si cateva comenzi de listare (cu timeout).
 * Nu scrie nimic in sistem, nu porneste nimic care sa ramana activ.
 */
var fs = require('fs');
var os = require('os');
var path = require('path');

var cp = null;
try { cp = require('child_process'); } catch (e) { cp = null; }

function exists(p) { try { fs.accessSync(p); return true; } catch (e) { return false; } }
function ls(dir) { try { return fs.readdirSync(dir); } catch (e) { return null; } }
function read(p, max) {
  try { var s = fs.readFileSync(p, 'utf8'); return max ? s.slice(0, max) : s; } catch (e) { return null; }
}

function run(cmd, args, cb) {
  if (!cp) return cb('child_process indisponibil');
  try {
    cp.execFile(cmd, args, { timeout: 5000, maxBuffer: 256 * 1024 }, function (err, out, errOut) {
      if (err && !out) return cb('eroare: ' + (err.code || err.message || err));
      cb(null, String(out || '') + String(errOut || ''));
    });
  } catch (e) { cb('eroare: ' + e.message); }
}

var BIN_DIRS = ['/bin', '/usr/bin', '/sbin', '/usr/sbin', '/usr/local/bin'];
var TOOLS = ['gst-launch-1.0', 'gst-inspect-1.0', 'gst-play-1.0', 'ffmpeg', 'ffplay', 'ffprobe', 'mpv',
  'aplay', 'amixer', 'paplay', 'pactl', 'pw-play', 'pw-cli', 'wpctl', 'curl', 'wget', 'python3', 'busybox'];

function which(name) {
  for (var i = 0; i < BIN_DIRS.length; i++) {
    var p = path.join(BIN_DIRS[i], name);
    if (exists(p)) return p;
  }
  return null;
}

function interesting(list, re) { return (list || []).filter(function (n) { return re.test(n); }); }

/** cb(lines) - fiecare linie e un string scurt */
function collect(cb) {
  var L = [];
  function add(s) { L.push(String(s)); }

  // --- sistem
  add('# SISTEM');
  add('Node ' + process.version + ' | ' + os.platform() + ' ' + os.arch() + ' | kernel ' + os.release());
  var cpus = os.cpus() || [];
  add('CPU: ' + cpus.length + 'x ' + ((cpus[0] && cpus[0].model) || '?') + ' | RAM ' + Math.round(os.totalmem() / 1048576) + ' MB');
  var uid = '?';
  try { uid = process.getuid() + ':' + process.getgid(); } catch (e) { /* */ }
  add('Ruleaza ca uid:gid ' + uid);
  var osr = read('/etc/os-release', 400);
  if (osr) {
    var m = /PRETTY_NAME="?([^"\n]+)/.exec(osr);
    if (m) add('OS: ' + m[1]);
  }

  // --- unelte
  add('# UNELTE');
  var found = [], missing = [];
  TOOLS.forEach(function (t) { (which(t) ? found : missing).push(t); });
  add('Gasite: ' + (found.join(', ') || 'niciuna'));
  add('Lipsa: ' + (missing.join(', ') || '-'));

  // --- gstreamer
  add('# GSTREAMER');
  var gstDirs = ['/usr/lib/gstreamer-1.0', '/usr/lib64/gstreamer-1.0', '/usr/lib/aarch64-linux-gnu/gstreamer-1.0'];
  var gstFound = false;
  gstDirs.forEach(function (d) {
    var f = ls(d);
    if (!f) return;
    gstFound = true;
    add(d + ': ' + f.length + ' pluginuri');
    var hot = interesting(f, /omx|v4l2|vpu|imx|h26|avdec|libav|aac|mad|alsa|pulse|wayland|gl|kms|soup|hls|dash|matroska|isomp4|qt|playback|app/i);
    for (var i = 0; i < hot.length; i += 6) add('  ' + hot.slice(i, i + 6).join(' '));
  });
  if (!gstFound) add('Niciun folder de pluginuri GStreamer gasit');

  // --- biblioteci media
  add('# BIBLIOTECI');
  var libs = ls('/usr/lib') || [];
  var media = interesting(libs, /^lib(gst|av(codec|format|util)|swscale|swresample|pulse|asound|pipewire|wayland|EGL|GLESv2|gbm|drm|vpu|omx|OpenMAXAL|OMX|ssl|curl)/);
  var uniq = {};
  media.forEach(function (n) { uniq[n.replace(/\.so.*$/, '')] = true; });
  var names = Object.keys(uniq).sort();
  for (var j = 0; j < names.length; j += 5) add('  ' + names.slice(j, j + 5).join(' '));
  if (!names.length) add('  (nimic relevant in /usr/lib)');

  // --- dispozitive
  add('# DISPOZITIVE');
  var dev = ls('/dev') || [];
  add('video: ' + (interesting(dev, /^video|^media|^v4l/).join(' ') || '-'));
  add('gpu/vpu: ' + (interesting(dev, /^dri$|^galcore|^mali|^kgsl|^vpu|^mxc|^amvdec|^ion|^dma_heap/).join(' ') || '-'));
  var dri = ls('/dev/dri'); if (dri) add('/dev/dri: ' + dri.join(' '));
  var snd = ls('/dev/snd'); add('/dev/snd: ' + (snd ? snd.join(' ') : '-'));
  var cards = read('/proc/asound/cards', 600);
  if (cards) cards.split('\n').filter(function (x) { return x.trim(); }).slice(0, 6).forEach(function (x) { add('  ' + x.trim()); });

  // --- sunet / afisare (servicii)
  add('# SERVICII');
  var sockets = ['/run/pulse/native', '/var/run/pulse/native', '/run/pipewire-0', '/run/user/0/pulse/native',
    '/run/wayland-0', '/run/user/0/wayland-0', '/tmp/wayland-0', '/dev/shm/cluster-render/render.sock',
    '/run/waze-on-cluster/status.json', '/dev/shm/waze-on-cluster/ctl.sock'];
  sockets.forEach(function (s) { add((exists(s) ? '[DA] ' : '[nu] ') + s); });
  var run_ = interesting(ls('/run') || [], /pulse|pipe|wayland|weston|audio|snd|media|render|waze|mgu/i);
  if (run_.length) add('/run: ' + run_.join(' '));
  var shm = ls('/dev/shm'); if (shm) add('/dev/shm: ' + shm.slice(0, 12).join(' '));

  // --- retea
  add('# RETEA');
  var ifs = os.networkInterfaces();
  Object.keys(ifs).forEach(function (n) {
    var v4 = (ifs[n] || []).filter(function (a) { return a.family === 'IPv4' || a.family === 4; }).map(function (a) { return a.address; });
    if (v4.length) add(n + ': ' + v4.join(' '));
  });

  // --- comenzi (asincron, cu timeout)
  var steps = [];
  if (which('gst-inspect-1.0')) steps.push(function (next) {
    run(which('gst-inspect-1.0'), [], function (err, out) {
      add('# GST-INSPECT (decodoare/iesiri)');
      if (err) { add(err); return next(); }
      var hits = out.split('\n').filter(function (x) { return /dec|sink|demux|hls|souphttp/i.test(x); });
      add(hits.length + ' elemente relevante din ' + out.split('\n').length);
      hits.slice(0, 40).forEach(function (x) { add('  ' + x.replace(/\s+/g, ' ').trim()); });
      next();
    });
  });
  if (which('aplay')) steps.push(function (next) {
    run(which('aplay'), ['-L'], function (err, out) {
      add('# APLAY -L');
      if (err) add(err); else out.split('\n').filter(function (x) { return x && !/^\s/.test(x); }).slice(0, 15).forEach(function (x) { add('  ' + x); });
      next();
    });
  });
  steps.push(function (next) {
    add('# INTERNET');
    var done = false;
    function fin(s) { if (done) return; done = true; add(s); next(); }
    try {
      var req = require('https').get({ host: 'www.youtube.com', path: '/', timeout: 6000 }, function (res) {
        fin('youtube.com raspunde: HTTP ' + res.statusCode); res.resume();
      });
      req.on('timeout', function () { req.abort(); fin('youtube.com: timeout'); });
      req.on('error', function (e) { fin('youtube.com: ' + (e.code || e.message)); });
    } catch (e) { fin('youtube.com: ' + e.message); }
  });

  var k = 0;
  (function loop() {
    if (k >= steps.length) return cb(L);
    var s = steps[k++];
    try { s(loop); } catch (e) { add('eroare pas: ' + e.message); loop(); }
  })();
}

module.exports = { collect: collect };
