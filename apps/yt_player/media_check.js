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

/** cb(lines) - fiecare linie e un string scurt; opts.dataDir: folderul de date al aplicatiei */
function collect(cb, opts) {
  opts = opts || {};
  var L = [];
  function add(s) {
    // liniile lungi se impart, ca sa nu fie taiate pe ecran
    s = String(s);
    var first = true;
    while (s.length > 105) {
      var cut = s.lastIndexOf(' ', 105);
      if (cut < 20) cut = 105;
      L.push((first ? '' : '    ') + s.slice(0, cut));
      s = s.slice(cut).replace(/^\s+/, '');
      first = false;
    }
    L.push((first ? '' : '    ') + s);
  }

  add('# COMPONENTA ytp-probe (root)');
  var pr = read('/run/ytp-probe/status.txt', 40000);
  if (pr) pr.split('\n').filter(function (x) { return x.trim(); }).forEach(function (x) { add(x.charAt(0) === '#' ? '## ' + x.slice(2) : x); });
  else add('[nu] nu ruleaza - instaleaz-o din Store (YT Player probe)');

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


  // --- v0.3: detalii pentru calea video
  add('# DREPTURI');
  var groups = '?';
  try { groups = process.getgroups().join(','); } catch (e) { /* */ }
  add('grupuri: ' + groups);
  ['/dev/dri/renderD128', '/dev/dri/card0', '/dev/snd/pcmC0D0p', '/dev/snd/pcmC0D1p', '/dev/snd/controlC0'].forEach(function (d) {
    var r = false, w = false;
    try { fs.accessSync(d, fs.constants.R_OK); r = true; } catch (e) { /* */ }
    try { fs.accessSync(d, fs.constants.W_OK); w = true; } catch (e) { /* */ }
    add((r && w ? '[DA] ' : '[nu] ') + d + ' citire:' + (r ? 'da' : 'nu') + ' scriere:' + (w ? 'da' : 'nu'));
  });

  add('# VA-API / DECODARE HW');
  var vaLibs = interesting(ls('/usr/lib') || [], /^libva|^libmfx|^libigdgmm|^libmedia/);
  add('libva: ' + (vaLibs.join(' ') || '-'));
  ['/usr/lib/dri', '/usr/lib64/dri', '/usr/lib/x86_64-linux-gnu/dri'].forEach(function (d) {
    var f = ls(d); if (f) add(d + ': ' + f.join(' '));
  });
  var av = interesting(ls('/usr/lib') || [], /^lib(avcodec|avformat|avutil|swscale|swresample|avfilter|avdevice)\.so\.\d/);
  add('ffmpeg libs: ' + (av.join(' ') || '-'));
  var libc = interesting((ls('/lib') || []).concat(ls('/lib64') || []), /^libc-|^ld-linux|^libstdc\+\+/);
  add('libc: ' + (libc.join(' ') || '-'));
  add('node ABI ' + process.versions.modules + ' | v8 ' + process.versions.v8 + ' | openssl ' + process.versions.openssl);

  add('# AFISARE');
  ['/run/mgu-renderd', '/run/mgu-render', '/run/cluster-render', '/run/jap-ridetube-media', '/run/user', '/run/weston', '/dev/shm/cluster-render', '/dev/shm/mgu-renderd'].forEach(function (d) {
    var f = ls(d); if (f) add(d + ': ' + (f.slice(0, 10).join(' ') || '(gol)'));
  });
  var runAll = ls('/run') || [];
  add('/run (toate): ' + runAll.join(' '));

  add('# RETEA / DNS');
  var rc = read('/etc/resolv.conf', 300);
  add('resolv.conf: ' + (rc ? rc.replace(/\s+/g, ' ').trim() : 'lipsa'));
  ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY'].forEach(function (k) {
    if (process.env[k]) add(k + '=' + process.env[k]);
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

  function tcp(host, port, label) {
    steps.push(function (next) {
      var done = false;
      function fin(t) { if (done) return; done = true; add(label + ': ' + t); next(); }
      try {
        var sock = require('net').connect({ host: host, port: port });
        sock.setTimeout(5000);
        sock.on('connect', function () { sock.destroy(); fin('conexiune OK'); });
        sock.on('timeout', function () { sock.destroy(); fin('timeout'); });
        sock.on('error', function (e) { fin(e.code || e.message); });
      } catch (e) { fin(e.message); }
    });
  }
  steps.push(function (next) {
    require('dns').lookup('www.google.com', function (err, addr) {
      add('dns.lookup google: ' + (err ? (err.code || err.message) : addr)); next();
    });
  });
  tcp('8.8.8.8', 53, 'TCP 8.8.8.8:53 (internet fara DNS)');
  tcp('172.20.10.1', 53, 'TCP 172.20.10.1:53 (DNS telefon)');
  // internet prin mgu-uplink: lease-ul aplicatiei (data/uplink.json) da serverele DNS de folosit
  var lease = null;
  [opts.dataDir && path.join(opts.dataDir, 'uplink.json'), '/run/mgu-uplink/lease.json'].forEach(function (f) {
    if (lease || !f) return;
    var t = read(f, 2000);
    if (t) { try { lease = JSON.parse(t); lease._file = f; } catch (e) { /* */ } }
  });
  steps.push(function (next) {
    add('# UPLINK (internet pentru aplicatie)');
    if (!lease) { add('[nu] niciun lease (uplink.json lipsa: aplicatia nu are internet sau uplink offline)'); return next(); }
    add('[DA] lease din ' + lease._file + ': ' + (lease.interface || '?') + ' ' + (lease.ip || '?') + ' dns ' + (lease.dns || []).join(','));
    var servers = (lease.dns || []).filter(function (x) { return typeof x === 'string'; });
    if (!servers.length) { add('lease fara servere DNS'); return next(); }
    var R = null;
    try { R = new (require('dns').Resolver)(); R.setServers(servers); } catch (e) { add('dns.Resolver: ' + e.message); return next(); }
    var to = setTimeout(function () { to = null; add('DNS youtube: timeout'); next(); }, 6000);
    R.resolve4('www.youtube.com', function (err, ips) {
      if (!to) return;
      clearTimeout(to);
      if (err || !ips || !ips.length) { add('DNS youtube: ' + (err ? (err.code || err.message) : 'nimic')); return next(); }
      add('[DA] DNS youtube: ' + ips.slice(0, 3).join(' '));
      var done = false;
      function fin(t) { if (done) return; done = true; add(t); next(); }
      try {
        var req = require('https').get({ host: ips[0], servername: 'www.youtube.com', path: '/',
          headers: { Host: 'www.youtube.com' }, timeout: 8000 }, function (res) {
          fin('[DA] HTTPS youtube.com: HTTP ' + res.statusCode); res.resume();
        });
        req.on('timeout', function () { req.abort(); fin('HTTPS youtube.com: timeout'); });
        req.on('error', function (e) { fin('HTTPS youtube.com: ' + (e.code || e.message)); });
      } catch (e) { fin('HTTPS youtube.com: ' + e.message); }
    });
  });
  steps.push(function (next) {
    add('# INTERNET (resolver de sistem)');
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
