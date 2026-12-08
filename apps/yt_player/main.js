'use strict';
/**
 * YT Player - etapa 1: ecran de test.
 * Arata viteza si treapta; imaginea e permisa doar cu masina oprita (kit/parked: peste 3 km/h = in mers).
 * Etapele urmatoare: redare video doar in parcare, audio si in mers.
 */
var mgu = require('./kit/mgu');
var Car = require('./kit/car');
var parkedMod = require('./kit/parked');

var W = 1600, H = 520;

mgu.run({
  start: function (ctx) {
    var car = null;
    var parked = null;
    try {
      parked = parkedMod.watch(ctx, ctx.log);
      car = new Car(ctx, ['speed', 'gear']);
    } catch (e) {
      ctx.log.error('init failed: ' + (e && e.stack || e));
      // nu iesim: o iesire conteaza ca un crash in masina
    }

    var last = null;

    ctx.loop('MAIN', 10, function () {
      var d = car ? car.data() : {};
      var moving = parked ? parked.moving() : true;   // fara verificare = blocat
      var ok = !moving;

      if (ok !== last) {
        ctx.log.info(ok ? 'PARCAT - video permis' : 'IN MERS - video blocat');
        last = ok;
      }

      var c = ctx.canvas(W, H);
      c.clear('#000000');
      c.text('YT Player', 60, 90, 56, '#ffffff', { literal: true });

      var color = ok ? '#2ecc71' : '#f39c12';
      var label = ok ? 'PARCAT - video permis' : 'IN MERS - doar audio';
      c.roundRect(60, 150, W - 120, 160, 24, color);
      c.text(label, W / 2, 255, 64, '#000000', { literal: true, align: 'center' });

      var spd = (typeof d.speed === 'number') ? Math.round(d.speed) + ' km/h' : '-- km/h';
      var stg = d.stage || '?';
      c.text('Viteza: ' + spd + '    Treapta: ' + stg + (d.demo ? '   (DEMO)' : ''),
             60, 420, 44, '#bbbbbb', { literal: true });

      return ctx.ui.image('MAIN_GFX', c);
    });
  }
});
