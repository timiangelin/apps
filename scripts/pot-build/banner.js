// ytp-player: the PO token server (bgutil-ytdlp-pot-provider, GPL-3.0, github.com/Brainicism/bgutil-ytdlp-pot-provider)
// bundled into one file for the car's node. Names are resolved through the uplink's DNS servers (from its lease):
// the unit's resolver does not reach the internet for apps.
import { createRequire as __ytpCR } from 'node:module';
import __ytpDns from 'node:dns';
import __ytpFs from 'node:fs';
const require = __ytpCR(import.meta.url);
(function () {
  var orig = __ytpDns.lookup;
  function leaseDns() {
    try { return (JSON.parse(__ytpFs.readFileSync('/run/mgu-uplink/lease.json', 'utf8')).dns || []).filter(function (x) { return /^\d+\.\d+\.\d+\.\d+$/.test(x); }); }
    catch (e) { return []; }
  }
  function lookup(host, opts, cb) {
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    if (typeof opts === 'number') opts = { family: opts };
    opts = opts || {};
    var s = leaseDns();
    if (!s.length || /^[\d.]+$/.test(host) || host === 'localhost' || host.indexOf(':') >= 0) return orig.call(__ytpDns, host, opts, cb);
    var r = new __ytpDns.Resolver({ timeout: 4000, tries: 2 });
    try { r.setServers(s); } catch (e) { return orig.call(__ytpDns, host, opts, cb); }
    r.resolve4(host, function (e, a) {
      if (e || !a || !a.length) return orig.call(__ytpDns, host, opts, cb);
      if (opts.all) return cb(null, a.map(function (x) { return { address: x, family: 4 }; }));
      cb(null, a[0], 4);
    });
  }
  __ytpDns.lookup = lookup;
})();
