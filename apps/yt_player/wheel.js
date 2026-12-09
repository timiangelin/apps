'use strict';
/**
 * wheel.js - the car's hard keys as the head unit's own control-elements services report them:
 *  - CenterStack.statusPushButtonSkip: the |<< >>| keys on the console
 *  - SteeringWheelPushButton.*: the steering wheel keys (the skip rocker, favourites, special function)
 * Every change is logged (so the diagnostic shows what each key sends); a press that names a direction
 * (NEXT/FORWARD/RIGHT/UP vs PREV/BACK/LEFT/DOWN) calls onKey('NEXT' | 'PREV').
 */
var SOURCES = [
  { iface: 'de.bmw.infotainment.controlelements.CenterStack', fields: ['statusPushButtonSkip', 'statusPushButtonMode', 'statusPushButtonAudio'] },
  { iface: 'de.bmw.infotainment.controlelements.SteeringWheelPushButton',
    fields: ['operationSteerWheelFAV', 'operationSteerWheelFC', 'statusAudioVolumeButton', 'statusSpecialFunctionButton', 'statusSpecialFunctionButton2', 'statusPTTButton1', 'statusTelephoneButton'] }
];

function short(v) { var t; try { t = JSON.stringify(v); } catch (e) { t = String(v); } return t && t.length > 200 ? t.slice(0, 200) + '..' : t; }

function create(ctx, log) {
  var onKey = null, last = {}, lastFire = 0;
  function direction(txt) {
    var u = txt.toUpperCase();
    // BMW German enums: TASTE_SKIP_<PLUS|MINUS>_<RECHTS|LINKS>_BETAETIGT = right / left key pressed, KEINE_AKTION = released.
    // The physical side decides: the right key (>>|) is next, the left key (|<<) previous.
    if (/KEINE_AKTION|NICHT_BETAETIGT|UNGUELTIG|SIGNALUNGUELTIG/.test(u)) return null;
    if (/BETAETIGT|GEDRUECKT/.test(u)) {
      if (/RECHTS/.test(u)) return 'NEXT';
      if (/LINKS/.test(u)) return 'PREV';
      if (/PLUS|VOR/.test(u)) return 'NEXT';
      if (/MINUS|ZURUECK/.test(u)) return 'PREV';
    }
    if (/RELEASE|IDLE|NOT_?PRESSED|NO_?ACTION|INACTIVE|\bOFF\b|"NONE"|INVALID/.test(u) && !/PRESS(ED)?_?(SHORT|LONG)?"/.test(u.replace(/NOT_?PRESSED/g, ''))) return null;
    if (/NEXT|FORWARD|FWD|RIGHT|\bUP\b|_UP|PLUS|INCREASE/.test(u)) return 'NEXT';
    if (/PREV|BACK|BWD|REW|LEFT|\bDOWN\b|_DOWN|MINUS|DECREASE/.test(u)) return 'PREV';
    return null;
  }
  SOURCES.forEach(function (s) {
    if (!ctx.signals || !ctx.signals.proxy) return;
    ctx.signals.proxy(s.iface, '1').then(function (p) {
      log('taste: ' + s.iface.split('.').pop() + ' conectat');
      s.fields.forEach(function (f) {
        try {
          ctx.signals.on(p, f, function (v) {
            var key = s.iface + f, txt = short(v);
            if (last[key] === txt) return;
            var first = !(key in last);
            last[key] = txt;
            log('tasta ' + f + ': ' + txt);
            if (first) return;                                  // the initial value is not a press
            var d = direction(txt);
            if (d && onKey && Date.now() - lastFire > 700) { lastFire = Date.now(); onKey(d, f); }
          }, ctx.log);
        } catch (e) { log('tasta ' + f + ': ' + e.message); }
      });
    }).catch(function (e) { log('taste ' + s.iface.split('.').pop() + ': ' + (e && e.message || e)); });
  });
  return { onKey: function (fn) { onKey = fn; } };
}

module.exports = { create: create, SOURCES: SOURCES };
