// ============================================================================
// tools/reachability-test.js: generates many levels and checks that the
// portal can be reached from the spawn, with repairs on and off.
//
//   node tools/reachability-test.js          (400 random configurations)
//   N=1500 node tools/reachability-test.js   (more)
//
// Movement model (deliberately conservative): walk, fall, and a single jump
// arc that rises up to 3 tiles and drifts up to 5 sideways. No air jump, no
// wall jump. Spikes and plasma can be jumped over but not landed on.
// ============================================================================
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const dir = process.argv[2] || path.join(__dirname, '..');
const ctx = vm.createContext({ COUNT: Number(process.env.N) || 400, console, Math, Uint8Array, Set, Map, Array, Object, Number, String, JSON });
for (const f of ['config.js', 'rng.js', 'room.js', 'level.js']) {
  vm.runInContext(fs.readFileSync(path.join(dir, 'js', f), 'utf8'), ctx, { filename: f });
}

const test = `
(function () {
  function reachable(lvl) {
    const W = lvl.width, H = lvl.height, T = TILE_SIZE;
    const t = (x, y) => lvl.tileAt(x, y);
    const solid = (x, y) => t(x, y) === Tile.SOLID;
    const standable = (x, y) => {
      const here = t(x, y);
      if (here === Tile.SOLID || here === Tile.PLASMA || here === Tile.SPIKE) return false;
      const below = t(x, y + 1);
      return below === Tile.SOLID || below === Tile.PLATFORM;
    };
    const fall = (x, y) => { // fall from (x,y) down to a standable cell, or null
      for (let yy = y; yy < H; yy++) {
        const here = t(x, yy);
        if (here === Tile.SOLID) return null;
        if (here === Tile.PLASMA || here === Tile.SPIKE) return null;
        if (standable(x, yy)) return [x, yy];
      }
      return null;
    };
    const sx = Math.floor(lvl.spawn.x / T), sy = Math.floor(lvl.spawn.y / T) - 1;
    const ex = Math.floor(lvl.exit.x / T), ey = Math.floor(lvl.exit.y / T) - 1;
    const seen = new Set(); const q = [[sx, sy]];
    const key = (x, y) => x + ',' + y;
    if (!standable(sx, sy)) return 'bad-spawn';
    if (!standable(ex, ey)) return 'bad-exit';
    seen.add(key(sx, sy));
    const push = (p) => { if (p && !seen.has(key(p[0], p[1]))) { seen.add(key(p[0], p[1])); q.push(p); } };
    while (q.length) {
      const [x, y] = q.pop();
      if (x === ex && y === ey) return 'ok';
      for (const d of [-1, 1]) {
        // walk / step down
        if (!solid(x + d, y)) push(fall(x + d, y));
        // single jump arc: rise h tiles (h <= 3, jump height is 4.1), drift up
        // to 5 tiles sideways at that height, then fall to wherever it lands.
        // Spikes and plasma under the arc are flown over, not landed on.
        for (let h = 0; h <= 3; h++) {
          if (h > 0 && solid(x, y - h)) break;
          for (let g = 1; g <= 5; g++) {
            const cx = x + d * g, cy = y - h;
            if (solid(cx, cy)) break;
            push(fall(cx, cy));
          }
        }
      }
      if (t(x, y + 1) === Tile.PLATFORM) push(fall(x, y + 2)); // drop through
    }
    return 'unreachable';
  }

  const results = { repaired: {}, raw: {} };
    let n = 0, errors = [];
  for (let i = 0; i < COUNT; i++) {
    const r = new RNG('cfg' + i);
    const s = { ...DEFAULT_SETTINGS,
      seed: 'test-' + i,
      mapCols: r.int(2, 7), mapRows: r.int(2, 7),
      roomWidth: 18 + 2 * r.int(0, 7), roomHeight: r.int(12, 20),
      roughness: r.next(), trenchFrequency: r.next(), platformDensity: r.next(), spikeFrequency: r.next(),
      bonusRooms: r.chance(0.7), enemyDensity: r.next(),
    };
    for (const mode of ['repaired', 'raw']) {
      s.postProcess = mode === 'repaired';
      try {
        const lvl = new Level(s, s.seed, 1 + (i % 5));
        const res = reachable(lvl);
        results[mode][res] = (results[mode][res] || 0) + 1;
        if (mode === 'repaired' && res !== 'ok' && errors.length < 6) errors.push({ i, res, s: JSON.stringify({c:s.mapCols,r:s.mapRows,w:s.roomWidth,h:s.roomHeight,ro:+s.roughness.toFixed(2),tr:+s.trenchFrequency.toFixed(2),pl:+s.platformDensity.toFixed(2)}), path: lvl.path.map(p=>p.c+','+p.r).join(' ') });
      } catch (e) {
        results[mode]['throw'] = (results[mode]['throw'] || 0) + 1;
        if (errors.length < 6) errors.push({ i, err: String(e.stack).split('\\n').slice(0,3).join(' | ') });
      }
    }
    n++;
  }
  return JSON.stringify({ n, results, errors }, null, 1);
})()
`;
console.log(vm.runInContext(test, ctx));
