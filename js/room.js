// ============================================================================
// room.js: rooms as 2D tile arrays, the generator, and post-creation passes
//
// A level is a grid of rooms (see level.js). Every room is its own 2D array,
// tiles[y][x], with fixed connection points so neighbours always line up:
//
//   side doors   4 tiles tall, floor on row `doorFloor` (H - 4)
//   drop shaft   4 tiles wide in the middle of the floor (bottom opening),
//                matching a hole in the ceiling of the room below (top opening)
//
// Generation happens in two phases:
//   1. generate():    fast, loosely-constrained random construction. It is
//                     allowed to make mistakes (too-tall steps, trenches too
//                     wide to jump, stalactites in your face, unfair spikes,
//                     platforms plugging a shaft...).
//   2. postProcess(): a series of repair passes that modify the finished room
//                     so layouts stay consistent and every room is playable.
//
// Untick "Repair rooms after generation" in the settings to see raw output.
// ============================================================================

class Room {
  constructor(width, height, type, col, row, openings) {
    this.width = width;
    this.height = height;
    this.type = type;             // 'start' | 'path' | 'end' | 'bonus'
    this.col = col;               // position in the level's room grid
    this.row = row;
    this.openings = { left: false, right: false, top: false, bottom: false, ...openings };
    this.offsetX = col * width;   // in tiles, inside the stitched level grid
    this.offsetY = row * height;
    this.spawns = [];             // { x, y, type }
    this.pickups = [];            // { x, y, kind }
    this.spawnPoint = null;       // start room only: { x, y } tile the Viking stands on
    this.exit = null;             // end room only: { x, y } tile the portal stands on
    this.reserved = new Set();    // columns kept flat and hazard-free (spawn, exit)
    this.fixes = { steps: 0, bridges: 0, headroom: 0, platforms: 0, spikes: 0,
      orphans: 0, doors: 0, landing: 0, spawns: 0 };

    // tiles[y][x]: row-major 2D array. Rooms start as solid rock and get carved.
    this.tiles = Array.from({ length: height }, () => new Array(width).fill(Tile.SOLID));
  }

  get doorFloor() { return this.height - 4; }                       // ground row at side doors
  get shaftX() { return Math.floor(this.width / 2) - GEN_LIMITS.shaftWidth / 2; }
  isShaftCol(x) { return this.openings.bottom && x >= this.shaftX && x < this.shaftX + GEN_LIMITS.shaftWidth; }
  isLandingCol(x) { return this.openings.top && x >= this.shaftX - 1 && x <= this.shaftX + GEN_LIMITS.shaftWidth; }
  isEdgeCol(x) { return x <= GEN_LIMITS.edgeZone || x >= this.width - 1 - GEN_LIMITS.edgeZone; }

  inBounds(x, y) { return x >= 0 && x < this.width && y >= 0 && y < this.height; }
  get(x, y) { return this.inBounds(x, y) ? this.tiles[y][x] : Tile.SOLID; }
  set(x, y, t) { if (this.inBounds(x, y)) this.tiles[y][x] = t; }

  // Top row of the solid column that reaches the floor, or -1 for a trench
  // (plasma at the bottom) or the drop shaft (no floor at all).
  groundAt(x) {
    const H = this.height;
    if (this.get(x, H - 1) !== Tile.SOLID || this.get(x, H - 2) === Tile.PLASMA) return -1;
    let y = H - 1;
    while (y - 1 >= 1 && this.get(x, y - 1) === Tile.SOLID) y--;
    return y;
  }

  // Remove ground from the top of a column down to newTop (exclusive).
  lowerColumn(x, newTop) {
    const g = this.groundAt(x);
    if (g < 0 || newTop <= g) return;
    if (this.get(x, g - 1) === Tile.SPIKE) this.set(x, g - 1, Tile.EMPTY);
    for (let y = g; y < newTop && y < this.height - 1; y++) this.set(x, y, Tile.EMPTY);
  }

  // Fill a column upward so its surface sits at newTop. Anything hanging into
  // the new headroom is cleared, so raising can never seal a column shut.
  raiseColumn(x, newTop) {
    const g = this.groundAt(x);
    if (g < 0 || newTop >= g) return;
    for (let y = newTop; y < g; y++) this.set(x, y, Tile.SOLID);
    for (let y = newTop - 1; y >= Math.max(1, newTop - GEN_LIMITS.headroom); y--) {
      if (this.get(x, y) !== Tile.EMPTY) this.set(x, y, Tile.EMPTY);
    }
  }

  // Turn a trench column back into ground at row `top`.
  fillColumn(x, top) {
    for (let y = 1; y < this.height; y++) {
      if (y >= top) this.set(x, y, Tile.SOLID);
      else if (this.get(x, y) === Tile.PLASMA) this.set(x, y, Tile.EMPTY);
    }
  }
}

class RoomGenerator {
  constructor(rng, settings, levelNumber) {
    this.rng = rng;
    this.s = settings;
    this.level = levelNumber;
    this.diff = DIFFICULTY[settings.difficulty] || DIFFICULTY.normal;
  }

  // --------------------------------------------------------------------------
  // Phase 1: raw generation
  // --------------------------------------------------------------------------
  generate(type, col, row, openings) {
    const { roomWidth: W, roomHeight: H } = this.s;
    const rng = this.rng;
    const room = new Room(W, H, type, col, row, openings);
    const df = room.doorFloor;
    const minG = 5;
    const maxG = H - 3;

    // --- Pick the special columns first so the terrain can respect them ---
    if (type === 'start') {
      const options = [Math.floor(W / 2), 4, W - 5].filter((x) => !room.isShaftCol(x) && !room.isShaftCol(x - 1) && !room.isShaftCol(x + 1));
      const sx = options[0];
      room.spawnPoint = { x: sx, y: df };
      for (let k = -2; k <= 2; k++) room.reserved.add(sx + k);
    }
    if (type === 'end') {
      // Put the portal on the far side from where you probably came in.
      let ex = rng.chance(0.5) ? 4 : W - 5;
      if (openings.left && !openings.right) ex = W - 5;
      if (openings.right && !openings.left) ex = 4;
      room.exit = { x: ex, y: df - 1 };
      for (let k = -2; k <= 2; k++) room.reserved.add(ex + k);
    }

    // --- Ground heightmap for the interior columns (-1 = trench, -2 = shaft) ---
    const ground = new Array(W).fill(df);
    const maxDelta = 1 + Math.round(this.s.roughness * 3); // can exceed maxStep on purpose
    let h = df;
    let lastTrenchEnd = -10;
    for (let x = 1; x < W - 1; x++) {
      if (room.isShaftCol(x)) { ground[x] = -2; continue; }
      const flat = type === 'start' || room.isEdgeCol(x) || room.reserved.has(x);
      if (flat) { h = df; ground[x] = h; continue; }

      const nearShaft = room.isShaftCol(x - 2) || room.isShaftCol(x + 2) || room.isShaftCol(x - 1) || room.isShaftCol(x + 1);
      if (!nearShaft && x - lastTrenchEnd > 2 && rng.chance(this.s.trenchFrequency * 0.22)) {
        const width = rng.int(2, 3 + Math.round(this.s.trenchFrequency * 4)); // may be too wide
        let k = 0;
        while (k < width && x < W - 1 && !room.isEdgeCol(x) && !room.reserved.has(x) &&
               !room.isShaftCol(x + 1) && !room.isShaftCol(x + 2)) {
          ground[x++] = -1;
          k++;
        }
        lastTrenchEnd = x;
        x--;
        continue;
      }
      if (rng.chance(0.15 + this.s.roughness * 0.35)) h = clamp(h + rng.int(-maxDelta, maxDelta), minG, maxG);
      ground[x] = h;
    }

    // --- Carve the room out of solid rock ---
    for (let x = 1; x < W - 1; x++) {
      const g = ground[x];
      if (g === -2) {                         // drop shaft: no floor at all
        for (let y = 1; y < H; y++) room.set(x, y, Tile.EMPTY);
      } else if (g === -1) {                  // trench: plasma on a rock floor
        for (let y = 1; y < H - 2; y++) room.set(x, y, Tile.EMPTY);
        room.set(x, H - 2, Tile.PLASMA);
      } else {
        for (let y = 1; y < g; y++) room.set(x, y, Tile.EMPTY);
      }
    }
    const doorTop = df - GEN_LIMITS.doorHeight;
    for (let y = doorTop; y < df; y++) {
      if (openings.left) room.set(0, y, Tile.EMPTY);
      if (openings.right) room.set(W - 1, y, Tile.EMPTY);
    }
    if (openings.top) {
      for (let x = room.shaftX; x < room.shaftX + GEN_LIMITS.shaftWidth; x++) room.set(x, 0, Tile.EMPTY);
    }

    // --- Stalactites hanging from the ceiling (may intrude on headroom) ---
    if (type !== 'start') {
      const n = rng.int(0, Math.round(this.s.roughness * 4));
      for (let i = 0; i < n; i++) {
        const sw = rng.int(1, 3);
        const sx = rng.int(2, W - 3 - sw);
        let lowestGround = H - 2;
        for (let k = 0; k < sw; k++) if (ground[sx + k] >= 0) lowestGround = Math.min(lowestGround, ground[sx + k]);
        // May hang into the headroom (repaired later) but always leaves a gap
        // row above the ground, so a column is never sealed floor to ceiling.
        const len = Math.min(rng.int(1, 5), lowestGround - 2);
        for (let y = 1; y <= len; y++) {
          for (let k = 0; k < sw; k++) if (room.get(sx + k, y) === Tile.EMPTY) room.set(sx + k, y, Tile.SOLID);
        }
      }
    }

    // --- Floating one-way platforms (some deliberately too low or in a shaft) ---
    if (type !== 'start') {
      const count = Math.round(this.s.platformDensity * W / 6);
      for (let i = 0; i < count; i++) {
        const len = rng.int(2, 6);
        const px = rng.int(2, W - len - 2);
        let ref = H;
        for (let k = 0; k < len; k++) if (ground[px + k] >= 0) ref = Math.min(ref, ground[px + k]);
        if (ref === H) ref = H - 3;
        const py = ref - rng.int(2, 5);
        if (py < 2) continue;
        for (let k = 0; k < len; k++) {
          if (room.get(px + k, py) === Tile.EMPTY) room.set(px + k, py, Tile.PLATFORM);
        }
      }
    }

    // --- Spikes (placed without regard for fairness) ---
    if (type !== 'start') {
      for (let x = 2; x < W - 2; x++) {
        const g = ground[x];
        if (g >= 0 && room.get(x, g - 1) === Tile.EMPTY && rng.chance(this.s.spikeFrequency * 0.25)) {
          room.set(x, g - 1, Tile.SPIKE);
        }
      }
    }

    // --- Enemy spawn requests ---
    const enabled = this.s.enemyTypes;
    if (type !== 'start' && enabled.length) {
      const scale = 1 + (this.level - 1) * 0.12; // more enemies each level
      const extra = type === 'bonus' ? 1 : 0;
      const count = Math.round(this.s.enemyDensity * (W / 7) * this.diff.enemyCount * scale) + extra;
      for (let i = 0; i < count; i++) {
        room.spawns.push({ x: rng.int(2, W - 3), y: 0, type: rng.weighted(this.enemyWeights(enabled)), airOffset: rng.int(3, 5) });
      }
    }

    // --- Pickups (bonus rooms always have loot) ---
    const pickupCount = type === 'bonus' ? rng.int(1, 2) : type === 'path' && rng.chance(0.35) ? 1 : 0;
    for (let i = 0; i < pickupCount; i++) {
      room.pickups.push({ x: rng.int(3, W - 4), y: 0, kind: rng.weighted([['heart', 3], ['haste', 2], ['shield', 1]]) });
    }

    if (this.s.postProcess) this.postProcess(room);
    this.resolveSpawns(room, this.s.postProcess);
    return room;
  }

  enemyWeights(enabled) {
    const L = this.level - 1;
    const base = { pixie: 4, wallhugger: 3, lightspike: 2 + L * 0.3, sentry: 1 + L * 0.4, ram: 1 + L * 0.4 };
    return enabled.map((name) => [name, base[name] ?? 1]);
  }

  // --------------------------------------------------------------------------
  // Phase 2: post-creation modification
  // --------------------------------------------------------------------------
  postProcess(room) {
    const f = room.fixes;
    f.steps = this.limitStepHeights(room);
    f.headroom = this.clearHeadroom(room);
    f.platforms = this.cleanPlatforms(room);
    f.bridges = this.bridgeWideTrenches(room);
    f.spikes = this.cleanSpikes(room);
    f.doors = this.clearOpenings(room);
    f.landing = this.secureLanding(room);
    f.orphans = this.removeOrphans(room);
  }

  // Pass 1: no wall between walkable columns may be taller than a jump.
  // Across a gap the limit is one tile stricter because you arrive mid-air.
  limitStepHeights(room) {
    const W = room.width;
    const E = GEN_LIMITS.edgeZone;
    const isProtected = (x) => room.isEdgeCol(x) || room.reserved.has(x);
    let fixes = 0;

    // (a) Columns next to the side walls are pinned to door height so doors
    //     always line up. Build an envelope that lets terrain rise at most 2
    //     tiles per walkable column away from each side, and cut anything above.
    const env = new Array(W).fill(-Infinity);
    for (const [from, to, dir] of [[E, W - 1 - E, 1], [W - 1 - E, E, -1]]) {
      let allowed = room.groundAt(from);
      for (let x = from + dir; dir > 0 ? x < to : x > to; x += dir) {
        if (room.groundAt(x) < 0) continue;
        allowed -= 2;
        env[x] = Math.max(env[x], allowed);
      }
    }
    for (let x = E + 1; x < W - 1 - E; x++) {
      const g = room.groundAt(x);
      if (g >= 0 && g < env[x] && !isProtected(x)) { room.lowerColumn(x, env[x]); fixes++; }
    }

    // (b) Everywhere else only ever raise the low side of a too-tall step.
    //     Heights only move one way, so this always converges.
    for (let pass = 0; pass < 60; pass++) {
      let changed = false;
      let prev = -1;
      for (let x = 1; x < W - 1; x++) {
        const g = room.groundAt(x);
        if (g < 0) continue;
        if (prev >= 0) {
          const gp = room.groundAt(prev);
          const limit = x - prev > 1 ? GEN_LIMITS.maxStep - 1 : GEN_LIMITS.maxStep;
          if (Math.abs(g - gp) > limit) {
            const hiCol = g < gp ? x : prev;   // smaller y = higher
            const loCol = g < gp ? prev : x;
            const gHi = Math.min(g, gp);
            const gLo = Math.max(g, gp);
            if (!isProtected(loCol)) room.raiseColumn(loCol, gHi + limit);
            else room.lowerColumn(hiCol, gLo - limit);
            fixes++;
            changed = true;
          }
        }
        prev = x;
      }
      if (!changed) break;
    }
    return fixes;
  }

  // Pass 2: clear anything solid within `headroom` tiles above the ground
  // (stalactites that would block running or jumping). Over a trench the
  // jump arc starts from the higher lip, so clear relative to that.
  clearHeadroom(room) {
    const W = room.width;
    let fixes = 0;
    for (let x = 1; x < W - 1; x++) {
      let g = room.groundAt(x);
      let bottom = g - 1;
      let top = g - GEN_LIMITS.headroom;
      if (g >= 0) {
        // Next to a step up you must rise above the higher ground first.
        for (const nx of [x - 1, x + 1]) {
          const gn = room.groundAt(nx);
          if (gn >= 0 && gn < g) top = Math.min(top, gn - 2);
        }
      } else {
        if (room.isShaftCol(x)) continue;
        let gl = -1, gr = -1;
        for (let k = x - 1; k >= 1 && gl < 0; k--) gl = room.groundAt(k);
        for (let k = x + 1; k < W - 1 && gr < 0; k++) gr = room.groundAt(k);
        const lips = [gl, gr].filter((v) => v >= 0);
        g = lips.length ? Math.min(...lips) : room.doorFloor;
        bottom = room.height - 3;
        top = g - GEN_LIMITS.headroom;
      }
      for (let y = bottom; y >= Math.max(1, top); y--) {
        if (room.get(x, y) === Tile.SOLID) { room.set(x, y, Tile.EMPTY); fixes++; }
      }
    }
    return fixes;
  }

  // Pass 3: platforms must be high enough to walk under, have space to stand
  // on, and be longer than a single tile.
  cleanPlatforms(room) {
    let fixes = 0;
    for (let y = 1; y < room.height; y++) {
      for (let x = 1; x < room.width - 1; x++) {
        if (room.get(x, y) !== Tile.PLATFORM) continue;
        const g = room.groundAt(x);
        const tooLow = g >= 0 && g - y < GEN_LIMITS.minPlatformClearance;
        const blocked = room.get(x, y - 1) === Tile.SOLID || room.get(x, y - 2) === Tile.SOLID;
        if (tooLow || blocked) { room.set(x, y, Tile.EMPTY); fixes++; }
      }
    }
    for (let y = 1; y < room.height; y++) {
      for (let x = 1; x < room.width - 1; x++) {
        if (room.get(x, y) === Tile.PLATFORM &&
            room.get(x - 1, y) !== Tile.PLATFORM && room.get(x + 1, y) !== Tile.PLATFORM) {
          room.set(x, y, Tile.EMPTY);
          fixes++;
        }
      }
    }
    return fixes;
  }

  // Pass 4: trenches wider than a jump get evenly spaced 2-tile stepping
  // platforms. The drop shaft is skipped: falling down it is the point.
  bridgeWideTrenches(room) {
    const W = room.width;
    const maxGap = GEN_LIMITS.maxGap;
    let fixes = 0;
    let x = 1;
    while (x < W - 1) {
      if (room.groundAt(x) >= 0 || room.isShaftCol(x)) { x++; continue; }
      const start = x;
      while (x < W - 1 && room.groundAt(x) < 0 && !room.isShaftCol(x)) x++;
      const len = x - start;
      if (len <= maxGap) continue;

      const leftG = room.groundAt(start - 1);
      const rightG = room.groundAt(x);
      const y = Math.max(leftG < 0 ? room.doorFloor : leftG, rightG < 0 ? room.doorFloor : rightG);
      const k = Math.ceil((len - maxGap) / (maxGap + 2)); // platforms needed
      const gap = (len - 2 * k) / (k + 1);
      for (let i = 0; i < k; i++) {
        const px = start + Math.floor((i + 1) * gap) + 2 * i;
        for (const bx of [px, px + 1]) {
          room.set(bx, y, Tile.PLATFORM);
          for (let dy = 1; dy <= 2; dy++) if (room.get(bx, y - dy) === Tile.SOLID) room.set(bx, y - dy, Tile.EMPTY);
        }
      }
      fixes += k;
    }
    return fixes;
  }

  // Pass 5: spikes must be supported, away from doors, trench and shaft edges,
  // landing zones and the spawn/exit, and never in runs longer than maxSpikeRun.
  cleanSpikes(room) {
    const W = room.width;
    let fixes = 0;
    for (let y = 1; y < room.height; y++) {
      let run = 0;
      for (let x = 0; x < W; x++) {
        if (room.get(x, y) !== Tile.SPIKE) { run = 0; continue; }
        const unsupported = room.get(x, y + 1) !== Tile.SOLID;
        const nearGap = room.groundAt(x - 1) < 0 || room.groundAt(x + 1) < 0;
        const unfairSpot = room.isEdgeCol(x) || room.isLandingCol(x) || room.reserved.has(x);
        // Only on flat ground: a spike on a bump or a step can't be jumped over
        // cleanly, so it would force damage.
        const g = y + 1;
        const flat = [x - 1, x + 1].every((nx) => room.get(nx, y) === Tile.SPIKE || room.groundAt(nx) === g);
        run++;
        if (unsupported || nearGap || unfairSpot || !flat || run > GEN_LIMITS.maxSpikeRun) {
          room.set(x, y, Tile.EMPTY);
          fixes++;
          run = 0;
        }
      }
    }
    return fixes;
  }

  // Pass 6: the openings that connect rooms must be passable. Side doors get a
  // clear corridor; the drop shaft and the column under a ceiling hole are
  // cleared of anything that would plug them.
  clearOpenings(room) {
    const W = room.width;
    const df = room.doorFloor;
    let fixes = 0;
    const clear = (x, y, keepPlatforms) => {
      const t = room.get(x, y);
      if (t === Tile.EMPTY || (keepPlatforms && t === Tile.PLATFORM)) return;
      room.set(x, y, Tile.EMPTY);
      fixes++;
    };
    for (let y = df - GEN_LIMITS.doorHeight; y < df; y++) {
      if (room.openings.left) for (let x = 0; x <= 2; x++) clear(x, y, false);
      if (room.openings.right) for (let x = W - 3; x < W; x++) clear(x, y, false);
    }
    for (let x = room.shaftX; x < room.shaftX + GEN_LIMITS.shaftWidth; x++) {
      if (room.openings.bottom) for (let y = 1; y < room.height; y++) clear(x, y, false);
      if (room.openings.top) {
        clear(x, 0, false);
        const g = room.groundAt(x);
        const bottom = g < 0 ? room.height - 2 : g;
        for (let y = 1; y < bottom; y++) if (room.get(x, y) === Tile.SOLID) clear(x, y, true);
      }
    }
    return fixes;
  }

  // Pass 7: when you drop in through the ceiling you must land on safe ground:
  // no trench and no spikes under the hole (unless the room's own shaft is
  // right there, in which case you keep falling to the next room).
  secureLanding(room) {
    if (!room.openings.top) return 0;
    let fixes = 0;
    for (let x = room.shaftX - 1; x <= room.shaftX + GEN_LIMITS.shaftWidth; x++) {
      if (room.isShaftCol(x)) continue;
      if (room.groundAt(x) < 0) { room.fillColumn(x, room.doorFloor); fixes++; }
      const g = room.groundAt(x);
      if (room.get(x, g - 1) === Tile.SPIKE) { room.set(x, g - 1, Tile.EMPTY); fixes++; }
    }
    return fixes;
  }

  // Pass 8: remove floating single solid tiles left over by earlier passes.
  removeOrphans(room) {
    let fixes = 0;
    for (let y = 1; y < room.height - 1; y++) {
      for (let x = 1; x < room.width - 1; x++) {
        if (room.get(x, y) !== Tile.SOLID) continue;
        const n = [room.get(x - 1, y), room.get(x + 1, y), room.get(x, y - 1), room.get(x, y + 1)];
        if (!n.some((t) => t === Tile.SOLID)) { room.set(x, y, Tile.EMPTY); fixes++; }
      }
    }
    return fixes;
  }

  // Turn spawn requests into concrete tile positions. With post-processing on,
  // spawns are also filtered for fairness (not next to spikes, not stacked,
  // not in a doorway, a landing zone or on top of the spawn or exit).
  resolveSpawns(room, strict) {
    const placed = [];
    for (const sp of room.spawns) {
      const g = room.groundAt(sp.x);
      if (g < 0) { room.fixes.spawns++; continue; }
      const y = sp.type === 'pixie' ? Math.max(2, g - sp.airOffset) : g - 1;
      if (room.get(sp.x, y) !== Tile.EMPTY) { room.fixes.spawns++; continue; }
      if (strict) {
        const spikeNear = room.get(sp.x - 1, g - 1) === Tile.SPIKE || room.get(sp.x + 1, g - 1) === Tile.SPIKE;
        const crowded = placed.some((p) => Math.abs(p.x - sp.x) < 3 && Math.abs(p.y - y) < 3);
        const doorway = (room.openings.left && sp.x <= GEN_LIMITS.edgeZone) ||
          (room.openings.right && sp.x >= room.width - 1 - GEN_LIMITS.edgeZone);
        const unfair = room.isLandingCol(sp.x) || room.reserved.has(sp.x);
        if (spikeNear || crowded || doorway || unfair) { room.fixes.spawns++; continue; }
      }
      placed.push({ x: sp.x, y, type: sp.type });
    }
    room.spawns = placed;

    room.pickups = room.pickups.filter((p) => {
      const g = room.groundAt(p.x);
      if (g < 0) return false;
      p.y = g - 1;
      return room.get(p.x, p.y) === Tile.EMPTY;
    });
  }
}
