'use strict';
/**
 * wheel.js - the car's hard keys as the head unit's own services report them. Listens to every notifiable field
 * and event of the interfaces app.json's "scan" adds (control elements, MFL / steering wheel), read from the
 * unit's catalog at runtime; changes are logged (so the diagnostic shows what each key sends) and a press that
 * names a direction calls onKey('NEXT' | 'PREV').
 * Known: CenterStack.statusPushButtonSkip = TASTE_SKIP_<PLUS|MINUS>_<RECHTS|LINKS>_BETAETIGT / KEINE_AKTION.
 */
var fs = require('fs');
var CATALOG = '/etc/oap/someip/someip-interfaces.json';
var SCAN = [/\.controlelements\./, /mfl|lenkrad|multifunction/i];
// volume keys are the car's own business: seen, never acted on
var IGNORE_FIELD = /Volume|Lautstaerke|LED|requestSteerWheel/i;

function short(v) { var t; try { t = JSON.stringify(v); } catch (e) { t = String(v); } return t && t.length > 200 ? t.slice(0, 200) + '..' : t; }
function list(x) { return Array.isArray(x) ? x.map(function (e) { return e.name; }) : Object.keys(x || {}); }

function direction(txt) {
  var u = txt.toUpperCase();
  if (/KEINE_AKTION|KEINE_BETAETIGUNG|NICHT_BETAETIGT|UNGUELTIG|RELEASE|IDLE|"NONE"|INACTIVE/.test(u) && !/(RECHTS|LINKS|VOR|ZURUECK|NEXT|PREV)[A-Z_]*BETAETIGT/.test(u)) return null;
  if (/RECHTS|NEXT|FORWARD|VORWAERTS|\bVOR\b|_VOR_|SKIP_PLUS|SUCHLAUF_AUF/.test(u)) return 'NEXT';
  if (/LINKS|PREV|BACK|RUECKWAERTS|ZURUECK|SKIP_MINUS|SUCHLAUF_AB/.test(u)) return 'PREV';
  return null;
}

function create(ctx, log) {
  var onKey = null, last = {}, lastFire = 0, db = null;
  try { db = JSON.parse(fs.readFileSync(CATALOG, 'utf8')); } catch (e) { log('taste: catalog ' + e.message); }
  var ifs = (db && db.interfaces) || {}, ids = (db && db.instanceIDs) || {};
  var names = Object.keys(ifs).filter(function (n) { return SCAN.some(function (r) { return r.test(n); }); });
  log('taste: ascult ' + names.length + ' interfete (' + names.map(function (n) { return n.split('.').pop(); }).join(', ').slice(0, 300) + ')');
  names.forEach(function (iface) {
    var I = ifs[iface], im = ids[iface] || {}, inst = (!Object.keys(im).length || im['1']) ? '1' : Object.keys(im).sort()[0];
    var fieldsObj = I.fields && !Array.isArray(I.fields) ? I.fields : {};
    var fields = Object.keys(fieldsObj).filter(function (f) { return fieldsObj[f] && fieldsObj[f].notifier; });
    var events = list(I.events);
    if (!fields.length && !events.length) return;
    ctx.signals.proxy(iface, inst).then(function (p) {
      fields.concat(events).forEach(function (f) {
        try {
          ctx.signals.on(p, f, function (v) {
            var key = iface + '.' + f, txt = short(v);
            if (last[key] === txt) return;
            var first = !(key in last) && events.indexOf(f) < 0;
            last[key] = txt;
            if (first) return;                                 // a field's first value is not a press
            log('tasta ' + iface.split('.').pop() + '.' + f + ': ' + txt);
            if (IGNORE_FIELD.test(f)) return;
            var d = direction(txt);
            if (d && onKey && Date.now() - lastFire > 700) { lastFire = Date.now(); onKey(d, f); }
          }, ctx.log);
        } catch (e) { /* not in this app's manifest */ }
      });
    }).catch(function (e) { log('taste ' + iface.split('.').pop() + ': ' + (e && e.message || e)); });
  });
  return { onKey: function (fn) { onKey = fn; } };
}

module.exports = { create: create, direction: direction };
