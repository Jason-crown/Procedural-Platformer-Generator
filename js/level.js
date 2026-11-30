// ============================================================================
// level.js: a level is a grid of rooms with a path snaking through it.
//
// The path starts in a random room on the top row, wanders left/right, drops
// down, repeats, and
// put the exit portal wherever the path ends on the bottom row. Rooms beside
// the path may become optional bonus rooms; every other cell stays solid rock.
//
// Level N uses the seed "<seed>#N", which makes the game effectively infinite
// and every level fully reproducible.
// ============================================================================

class Level {
  constructor(settings, seed, number) {
    this.settings = settings;
    this.seed = seed;
    this.number = number;
    this.cols = settings.mapCols;
    this.rows = settings.mapRows;
    this.roomWidth = settings.roomWidth;
    this.roomHeight = settings.roomHeight;

    const rng = new RNG(`${seed}#${number}`);

    // --- 1. Plan the room grid: the main path, then bonus rooms ---
    this.cells = Array.from({ length: this.rows }, (_, r) =>
      Array.from({ length: this.cols }, (_, c) => ({ col: c, row: r, kind: 'rock', openings: {}, room: null })));
    this.path = Level.makePath(rng, this.cols, this.rows);
    this.path.forEach((p, i) => {
      const cell = this.cells[p.r][p.c];
      cell.kind = i === 0 ? 'start' : i === this.path.length - 1 ? 'end' : 'path';
      cell.pathIndex = i;
      if (i > 0) this.link(this.path[i - 1], p);
    });
    if (settings.bonusRooms) this.addBonusRooms(rng);

    // --- 2. Generate every room's 2D tile array ---
    const gen = new RoomGenerator(rng, settings, number);
    this.rooms = [];
    const order = [...this.path.map((p) => this.cells[p.r][p.c]),
      ...this.cells.flat().filter((c) => c.kind === 'bonus')];
    for (const cell of order) {
      cell.room = gen.generate(cell.kind, cell.col, cell.row, cell.openings);
      this.rooms.push(cell.room);
    }

    // --- 3. Stitch the rooms into one level grid (rock everywhere else) ---
    this.width = this.cols * this.roomWidth;
    this.height = this.rows * this.roomHeight;
    this.pixelWidth = this.width * TILE_SIZE;
    this.pixelHeight = this.height * TILE_SIZE;
    this.tiles = Array.from({ length: this.height }, () => new Uint8Array(this.width).fill(Tile.SOLID));
    for (const room of this.rooms) {
      for (let y = 0; y < room.height; y++) {
        for (let x = 0; x < room.width; x++) this.tiles[room.offsetY + y][room.offsetX + x] = room.tiles[y][x];
      }
    }

    // --- 4. Spawn, exit and looks ---
    const start = this.cells[this.path[0].r][this.path[0].c].room;
    const end = this.cells[this.path[this.path.length - 1].r][this.path[this.path.length - 1].c].room;
    this.startRoom = start;
    this.endRoom = end;
    this.spawn = {
      x: (start.offsetX + start.spawnPoint.x + 0.5) * TILE_SIZE,
      y: (start.offsetY + start.spawnPoint.y) * TILE_SIZE,
    };
    const ex = (end.offsetX + end.exit.x + 0.5) * TILE_SIZE;
    const ey = (end.offsetY + end.exit.y + 1) * TILE_SIZE; // portal's base
    this.exit = { x: ex, y: ey };
    this.exitZone = { x: ex - 14, y: ey - 60, w: 28, h: 60 };

    this.palette = Level.makePalette(rng, settings);
    this.stars = Level.makeStars(rng, this.pixelWidth, this.pixelHeight);
  }

  // Spelunky-style walk. Within a row the walk keeps one direction, so it never
  // revisits a room; it ends when it tries to go down from the bottom row.
  static makePath(rng, cols, rows) {
    let c = rng.int(0, cols - 1);
    let r = 0;
    const path = [{ c, r }];
    const pickDir = () => (c === 0 ? 1 : c === cols - 1 ? -1 : rng.chance(0.5) ? 1 : -1);
    let dir = pickDir();
    while (path.length < cols * rows) {
      const nc = c + dir;
      const canSide = cols > 1 && nc >= 0 && nc < cols;
      let down = !canSide || rng.chance(0.3);
      if (down && r === rows - 1) {
        if (canSide && path.length < Math.min(3, cols * rows)) down = false; // too short: keep going
        else break;
      }
      if (down) { r++; dir = pickDir(); } else { c = nc; }
      path.push({ c, r });
    }
    return path;
  }

  link(a, b) {
    const A = this.cells[a.r][a.c].openings;
    const B = this.cells[b.r][b.c].openings;
    if (b.c === a.c + 1) { A.right = true; B.left = true; }
    if (b.c === a.c - 1) { A.left = true; B.right = true; }
    if (b.r === a.r + 1) { A.bottom = true; B.top = true; }
    if (b.r === a.r - 1) { A.top = true; B.bottom = true; }
  }

  // Optional side rooms: a door off the path into a dead-end room with loot.
  addBonusRooms(rng) {
    const max = Math.max(1, Math.floor(this.path.length / 3));
    let count = 0;
    for (const p of this.path) {
      for (const side of rng.chance(0.5) ? [-1, 1] : [1, -1]) {
        const c = p.c + side;
        if (count >= max || c < 0 || c >= this.cols) continue;
        const cell = this.cells[p.r][c];
        if (cell.kind !== 'rock' || !rng.chance(0.35)) continue;
        cell.kind = 'bonus';
        this.link(p, { c, r: p.r });
        count++;
      }
    }
  }

  // Outside the level is solid rock in every direction.
  tileAt(tx, ty) {
    if (tx < 0 || tx >= this.width || ty < 0 || ty >= this.height) return Tile.SOLID;
    return this.tiles[ty][tx];
  }

  cellAt(px, py) {
    const c = clamp(Math.floor(px / TILE_SIZE / this.roomWidth), 0, this.cols - 1);
    const r = clamp(Math.floor(py / TILE_SIZE / this.roomHeight), 0, this.rows - 1);
    return this.cells[r][c];
  }

  totalFixes() {
    const sum = { steps: 0, bridges: 0, headroom: 0, platforms: 0, spikes: 0, orphans: 0, doors: 0, landing: 0, spawns: 0 };
    for (const r of this.rooms) for (const k in sum) sum[k] += r.fixes[k];
    return sum;
  }

  // Each level gets a random fill + stroke colour pair for its rock. Custom
  // colours from the settings panel override it. Purple hues (250-320) are
  // skipped everywhere, rock and space alike.
  static makePalette(rng, settings) {
    const noPurple = (h) => { h = ((h % 360) + 360) % 360; return h >= 250 && h < 320 ? h + 70 : h; };
    const hue = noPurple(rng.int(0, 359));
    const hsl = (h, s, l, a = 1) => `hsl(${noPurple(h) % 360} ${s}% ${l}% / ${a})`;
    const random = settings.colorMode !== 'custom';
    const strokeHue = hue + rng.pick([150, 180, 210]);
    return {
      fill: random ? hsl(hue, 38, 68) : settings.fillColor,
      stroke: random ? hsl(strokeHue, 42, 82) : settings.strokeColor,
      spaceTop: hsl(hue + 180, 45, 4),
      spaceBottom: hsl(hue + 200, 40, 10),
      nebula: hsl(hue + 120, 65, 42, 0.14),
      nebula2: hsl(hue + 160, 65, 42, 0.1),
    };
  }

  // Three parallax layers of stars; a few are drawn as four-point sparkles.
  static makeStars(rng, w, h) {
    const layers = [];
    for (const depth of [0.08, 0.2, 0.38]) {
      const lw = w * depth + 1100;
      const lh = h * depth + 700;
      const n = Math.min(420, Math.round((lw * lh) / 9000));
      const stars = [];
      for (let i = 0; i < n; i++) {
        stars.push({
          x: rng.range(0, lw), y: rng.range(0, lh),
          r: rng.range(0.6, 1.6) * (0.6 + depth),
          sparkle: rng.chance(0.035 + depth * 0.04),
          phase: rng.range(0, 6.28),
        });
      }
      layers.push({ depth, stars });
    }
    const nebulae = [];
    for (let i = 0; i < 4; i++) nebulae.push({ x: rng.range(0, w * 0.12 + 1100), y: rng.range(0, h * 0.12 + 700), r: rng.range(180, 380), alt: i % 2 === 1 });
    return { layers, nebulae };
  }
}
