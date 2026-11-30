// ============================================================================
// game.js: input, the fixed-timestep game loop, combat, hazards, rendering
// ============================================================================

class Input {
  constructor() {
    this.down = new Set();
    this.pressedThisFrame = new Set();
    const gameKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space']);
    const typing = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA');

    window.addEventListener('keydown', (e) => {
      if (typing(e.target)) return;
      if (gameKeys.has(e.code)) e.preventDefault(); // stop page scrolling
      if (!this.down.has(e.code)) this.pressedThisFrame.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  isDown(...codes) { return codes.some((c) => this.down.has(c)); }
  pressed(...codes) { return codes.some((c) => this.pressedThisFrame.has(c)); }
  endFrame() { this.pressedThisFrame.clear(); }
}

function formatTime(t) {
  const cs = Math.floor(t * 100);
  const m = Math.floor(cs / 6000);
  const s = Math.floor(cs / 100) % 60;
  return { main: `${m}:${String(s).padStart(2, '0')}`, frac: `.${String(cs % 100).padStart(2, '0')}` };
}

// Same font as the page (css/style.css --sans), so the game reads as one thing.
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
// HUD colours match the page (css/style.css): same panel, border and accents.
const HUD = {
  panel: 'rgba(5, 18, 20, 0.82)', line: '#2b4144', track: 'rgba(255, 255, 255, 0.1)',
  text: '#eef5f3', muted: '#8ea5a6', good: '#8cff5a', warn: '#ffd23f', bad: '#ff4b4b', ice: '#3ddcff',
};

// ---------------------------------------------------------------------------

class Game {
  constructor(canvas, sound) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sound = sound;
    this.input = new Input();
    this.cam = { x: 0, y: 0 };
    this.shakeAmount = 0;
    this.toasts = [];
    this.time = 0;
    this.accumulator = 0;
    this.state = 'idle';   // 'title' | 'playing' | 'paused' | 'cleared' | 'dead'
    this.score = 0;
    this.statsTimer = 0;
    this.onStats = null;   // UI callbacks, set in main.js
    this.onState = null;
    this.onDebugToggle = null;
    this.onNewSeed = null;
    this.onMuteToggle = null;

    // The game always shows a 960 × 540 view of the world. The canvas itself
    // is sized to the screen and everything is scaled up, so it stays sharp
    // at any window size.
    this.viewW = 960;
    this.viewH = 540;
    this.scale = 1;
    this.resize();
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this.resize()).observe(canvas);
    window.addEventListener('resize', () => this.resize());

    this.lastFrame = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(this.viewW / 4, Math.round(rect.width * dpr));
    if (this.canvas.width !== w) {
      this.canvas.width = w;
      this.canvas.height = Math.round((w * this.viewH) / this.viewW);
    }
    this.scale = this.canvas.width / this.viewW;
  }

  // --------------------------------------------------------------------------
  // Run / level lifecycle
  // --------------------------------------------------------------------------
  start(settings, showTitle = false) {
    this.settings = { ...settings, enemyTypes: [...settings.enemyTypes] };
    this.tuning = DIFFICULTY[this.settings.difficulty] || DIFFICULTY.normal;
    this.newPlayer();
    this.score = 0;
    this.state = showTitle ? 'title' : 'playing'; // set first so loadLevel knows whether to announce
    this.loadLevel(1);
    this.setState(this.state);
  }

  newPlayer() {
    this.status = new StatusManager();
    this.player = new Player(this.status, this.settings.playerHealth, this.settings.playerStrength);
  }

  setState(state, info = {}) {
    this.state = state;
    this.skipInput = true; // the key that changed state shouldn't also jump/swing
    if (this.onState) this.onState(state, info);
  }

  play() { if (this.state === 'title') { this.setState('playing'); this.toast(`Level ${this.level.number}`, 2.2, true); } }

  togglePause() {
    if (this.state === 'playing') this.setState('paused');
    else if (this.state === 'paused') this.setState('playing');
  }

  restartLevel() {
    if (!this.level) return;
    const n = this.level.number;
    this.newPlayer();
    this.score = this.levelStartScore || 0;
    this.loadLevel(n);
    this.setState('playing');
  }

  nextLevel() {
    if (this.state !== 'cleared') return;
    const st = this.status.get('player');
    this.status.heal('player', Math.ceil(st.maxHealth * 0.25));
    this.loadLevel(this.level.number + 1);
    this.setState('playing');
  }

  loadLevel(n) {
    const T = TILE_SIZE;
    this.level = new Level(this.settings, this.settings.seed, n);
    this.status.clearExcept('player');
    this.enemies = [];
    this.projectiles = [];
    this.pickups = [];
    this.particles = [];
    this.counts = new Map(this.settings.enemyTypes.map((t) => [t, { total: 0, left: 0 }]));

    for (const room of this.level.rooms) {
      for (const sp of room.spawns) {
        const e = Enemy.create(sp.type, this.status, this.tuning);
        if (!e) continue;
        e.placeAtFeet((room.offsetX + sp.x + 0.5) * T, (room.offsetY + sp.y + 1) * T);
        this.enemies.push(e);
        const c = this.counts.get(sp.type);
        if (c) { c.total++; c.left++; }
      }
      for (const pk of room.pickups) {
        this.pickups.push(new Pickup(pk.kind, (room.offsetX + pk.x + 0.5) * T, (room.offsetY + pk.y + 1) * T));
      }
    }

    const p = this.player;
    p.placeAtFeet(this.level.spawn.x, this.level.spawn.y);
    p.vx = 0; p.vy = 0; p.dashTime = 0; p.trail = []; p.attack = null; p.slashFx = null;
    this.lastSafe = { ...this.level.spawn };
    this.safeTimer = 0;
    this.levelTime = 0;
    this.kills = 0;
    this.visited = new Set([this.level.startRoom.col + ',' + this.level.startRoom.row]);
    this.levelStartScore = this.score;
    this.updateCamera(0, true);
    this.toasts = [];
    if (this.state !== 'title') this.toast(`Level ${n}`, 2.2, true);
    this.pushStats();
  }

  // --------------------------------------------------------------------------
  // Main loop
  // --------------------------------------------------------------------------
  frame(now) {
    const dt = clamp((now - this.lastFrame) / 1000, 0, 0.1); // first rAF stamp can predate lastFrame
    this.lastFrame = now;

    if (this.state !== 'idle') {
      this.handleMetaKeys();
      if (this.state === 'playing') {
        if (!this.skipInput) this.player.handleInput(this.input);
        this.skipInput = false;
        const STEP = 1 / 120;
        this.accumulator += dt;
        while (this.accumulator >= STEP) {
          this.step(STEP);
          this.accumulator -= STEP;
          if (this.state !== 'playing') { this.accumulator = 0; break; }
        }
        this.updateCamera(dt, false);
      } else if (this.state === 'title') {
        this.time += dt;
        this.titleCamera(dt);
      }
      for (const t of this.toasts) t.life -= dt;
      this.toasts = this.toasts.filter((t) => t.life > 0);
      this.shakeAmount *= Math.pow(0.002, dt);
      this.render();

      this.statsTimer -= dt;
      if (this.statsTimer <= 0) { this.statsTimer = 0.25; this.pushStats(); }
    }

    this.input.endFrame();
    requestAnimationFrame((t) => this.frame(t));
  }

  handleMetaKeys() {
    const inp = this.input;
    if (inp.pressed('Escape')) this.togglePause();
    if (inp.pressed('KeyR') && this.state !== 'title') this.restartLevel();
    if (inp.pressed('KeyB')) {
      this.settings.debug = !this.settings.debug;
      if (this.onDebugToggle) this.onDebugToggle(this.settings.debug);
    }
    if (inp.pressed('KeyN') && this.onNewSeed) this.onNewSeed();
    if (inp.pressed('KeyM') && this.onMuteToggle) this.onMuteToggle();
    if (inp.pressed('Space', 'Enter')) {
      if (this.state === 'title') this.play();
      else if (this.state === 'cleared') this.nextLevel();
      else if (this.state === 'dead') this.restartLevel();
    }
  }

  step(dt) {
    this.time += dt;
    this.levelTime += dt;
    this.status.update(dt);
    this.player.update(dt, this);
    for (const e of this.enemies) e.update(dt, this);
    for (const pr of this.projectiles) pr.update(dt, this);
    for (const pk of this.pickups) pk.update(dt, this.time);
    for (const pt of this.particles) pt.update(dt);

    this.resolveSword();
    this.resolveContacts();
    this.checkHazards(dt);
    this.cleanup();
    this.trackRooms();
    this.checkExit();

    if (this.state === 'playing' && !this.status.isAlive('player')) {
      this.burst(this.player.cx, this.player.cy, '#f5f1e6', 30, 260);
      this.sfx('hurt', 0.6);
      this.setState('dead', { level: this.level.number, score: this.score, time: this.levelTime });
    }
  }

  // --------------------------------------------------------------------------
  // Combat
  // --------------------------------------------------------------------------
  resolveSword() {
    const p = this.player;
    const atk = p.attack;
    if (!atk) return;
    const box = p.attackBox();
    let landed = false;

    for (const e of this.enemies) {
      if (e.removed || atk.hit.has(e.id) || !rectsOverlap(box, e)) continue;
      atk.hit.add(e.id);
      landed = true;
      if (e.takeHit(this, p.strength, p.cx)) {
        this.burst(e.cx, e.cy, '#ffe27a', 9, 170);
        this.shake(3);
        this.sfx('hit', 0.4);
      } else {
        this.burst((box.x + box.w / 2 + e.cx) / 2, (box.y + box.h / 2 + e.cy) / 2, '#cfe8ff', 5, 120); // clink
      }
    }

    for (const pr of this.projectiles) {
      if (pr.removed || !rectsOverlap(box, pr)) continue;
      pr.removed = true;
      landed = true;
      this.burst(pr.cx, pr.cy, '#ff7bf0', 8, 150);
    }

    // The down-slash also bounces off spikes, like stepping stones.
    if (atk.dir === 'down' && !landed) {
      const T = TILE_SIZE;
      for (let ty = Math.floor(box.y / T); ty <= Math.floor((box.y + box.h) / T) && !landed; ty++) {
        for (let tx = Math.floor(box.x / T); tx <= Math.floor((box.x + box.w) / T); tx++) {
          if (this.level.tileAt(tx, ty) === Tile.SPIKE) { landed = true; break; }
        }
      }
    }

    if (landed && atk.dir === 'down' && !atk.pogoed) {
      atk.pogoed = true;
      p.vy = -PHYSICS.pogoBounce;
      this.status.resetCharges('player', 'airJump');
    } else if (landed && atk.dir === 'side' && !atk.recoiled) {
      atk.recoiled = true;
      p.vx -= atk.facing * 140;
    }
  }

  resolveContacts() {
    const p = this.player;
    const st = this.status;

    for (const e of this.enemies) {
      if (e.removed || !e.isHarmful() || !p.intersects(e)) continue;
      if (p.dashing || st.hasModifier(e.id, 'stunned')) continue;
      p.hurt(this, e.contactDamage, e.cx);
    }

    for (const pr of this.projectiles) {
      if (pr.removed || !p.intersects(pr)) continue;
      pr.removed = true;
      if (p.dashing) this.burst(pr.cx, pr.cy, '#9fd3ff', 6, 120); // dashing passes through bolts
      else p.hurt(this, pr.damage, pr.cx);
    }

    for (const pk of this.pickups) {
      if (!pk.removed && p.intersects(pk)) pk.apply(this);
    }
  }

  checkHazards(dt) {
    const p = this.player;
    const T = TILE_SIZE;
    const lvl = this.level;

    // Spikes: a slightly smaller hitbox so grazes feel fair.
    const bx0 = p.x + 4, bx1 = p.x + p.w - 4, by0 = p.y + p.h * 0.4, by1 = p.y + p.h - 1;
    let plasma = false;
    for (let ty = Math.floor(by0 / T); ty <= Math.floor(by1 / T); ty++) {
      for (let tx = Math.floor(bx0 / T); tx <= Math.floor(bx1 / T); tx++) {
        const t = lvl.tileAt(tx, ty);
        if (t === Tile.PLASMA && by1 > ty * T + 10) plasma = true;
        if (t === Tile.SPIKE && by1 > ty * T + T * 0.45) {
          if (p.hurt(this, Math.round(15 * this.tuning.damage), (tx + 0.5) * T)) p.vy = -560;
        }
      }
    }

    // Plasma trenches cost health and send you back to the last safe ground.
    if (plasma) {
      this.status.removeModifier('player', 'invulnerable');
      if (this.status.damage('player', Math.round(20 * this.tuning.damage))) this.sfx('hurt', 0.45);
      this.burst(p.cx, p.y + p.h, '#ff5ad8', 18, 220);
      if (this.status.isAlive('player')) {
        p.placeAtFeet(this.lastSafe.x, this.lastSafe.y);
        p.vx = 0; p.vy = 0; p.dashTime = 0;
        this.status.addModifier('player', 'invulnerable', 1.0);
        this.shake(6);
      }
      return;
    }

    // Remember safe ground: solid rock underfoot, no hazards right beside it.
    this.safeTimer -= dt;
    if (p.onGround && !p.dashing && this.safeTimer <= 0) {
      this.safeTimer = 0.2;
      const fx = Math.floor(p.cx / T);
      const fy = Math.floor((p.y + p.h + 2) / T);
      let safe = isSolidTile(lvl.tileAt(fx, fy));
      for (let dx = -1; dx <= 1 && safe; dx++) {
        const above = lvl.tileAt(fx + dx, fy - 1);
        const below = lvl.tileAt(fx + dx, fy);
        if (above === Tile.SPIKE || below === Tile.PLASMA || !isSolidTile(below)) safe = false;
      }
      if (safe) this.lastSafe = { x: (fx + 0.5) * T, y: fy * T };
    }
  }

  cleanup() {
    for (const e of this.enemies) {
      if (!e.removed && !this.status.isAlive(e.id)) e.removed = true;
      if (e.removed && this.status.has(e.id)) {
        this.score += e.score;
        this.kills++;
        const c = this.counts.get(e.type);
        if (c) c.left = Math.max(0, c.left - 1);
        this.burst(e.cx, e.cy, '#ffffff', 16, 220);
        this.sfx(e.constructor.deathSound, 0.45);
        this.status.remove(e.id);
      }
    }
    this.enemies = this.enemies.filter((e) => !e.removed);
    this.projectiles = this.projectiles.filter((p) => !p.removed);
    this.pickups = this.pickups.filter((p) => !p.removed);
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  trackRooms() {
    const cell = this.level.cellAt(this.player.cx, this.player.cy);
    const key = cell.col + ',' + cell.row;
    if (!this.visited.has(key)) {
      this.visited.add(key);
      if (cell.kind === 'bonus') this.toast('Bonus room');
    }
  }

  checkExit() {
    const z = this.level.exitZone;
    if (this.state !== 'playing' || !rectsOverlap(this.player, z)) return;
    const time = this.levelTime;
    const timeBonus = Math.max(0, Math.round(1500 - time * 15));
    this.score += 500 + timeBonus;
    const best = this.readBest();
    const newBest = best === null || time < best;
    if (newBest) this.writeBest(time);
    this.burst(this.level.exit.x, this.level.exit.y - 30, '#66ff00', 30, 260);
    this.sfx('clear', 0.5);
    const total = [...this.counts.values()].reduce((s, c) => s + c.total, 0);
    this.setState('cleared', {
      level: this.level.number, time, best: newBest ? time : best, newBest, previousBest: best,
      kills: this.kills, total, score: this.score, timeBonus,
    });
  }

  lineOfSight(x1, y1, x2, y2) {
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.ceil(dist / 12);
    for (let i = 1; i < steps; i++) {
      const x = x1 + ((x2 - x1) * i) / steps;
      const y = y1 + ((y2 - y1) * i) / steps;
      if (isSolidTile(this.level.tileAt(Math.floor(x / TILE_SIZE), Math.floor(y / TILE_SIZE)))) return false;
    }
    return true;
  }

  // Best time per level, per seed and generation settings (a different map
  // is a different race). Stored in localStorage when it's available.
  bestKey() {
    const s = this.settings;
    const gen = [s.seed, s.mapCols, s.mapRows, s.roomWidth, s.roomHeight, s.roughness, s.trenchFrequency,
      s.platformDensity, s.spikeFrequency, s.bonusRooms, s.enemyDensity, s.difficulty, s.enemyTypes.join(','),
      s.postProcess, s.playerHealth, s.playerStrength].join('|');
    return `vg-best:${RNG.hashString(gen)}:${this.level.number}`;
  }
  readBest() {
    try { const v = localStorage.getItem(this.bestKey()); return v === null ? null : Number(v); } catch (e) { return null; }
  }
  writeBest(t) {
    try { localStorage.setItem(this.bestKey(), String(t)); } catch (e) { /* storage blocked: skip */ }
  }

  // --------------------------------------------------------------------------
  // Effects
  // --------------------------------------------------------------------------
  burst(x, y, color, count, speed) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.particles.push(new Particle(x, y, Math.cos(a) * s, Math.sin(a) * s - speed * 0.3,
        color, 0.3 + Math.random() * 0.4, 2 + Math.random() * 3));
    }
  }

  shake(amount) { this.shakeAmount = Math.max(this.shakeAmount, amount); }
  sfx(name, volume) { if (this.sound) this.sound.play(name, volume); }

  toast(text, life = 1.6, big = false) {
    this.toasts.push({ text, life, maxLife: life, big });
  }

  clampCamera(tx, ty) {
    const vw = this.viewW, vh = this.viewH, lvl = this.level;
    tx = lvl.pixelWidth <= vw ? (lvl.pixelWidth - vw) / 2 : clamp(tx, 0, lvl.pixelWidth - vw);
    ty = lvl.pixelHeight <= vh ? (lvl.pixelHeight - vh) / 2 : clamp(ty, 0, lvl.pixelHeight - vh);
    return { tx, ty };
  }

  updateCamera(dt, snap) {
    const p = this.player;
    const look = p.onGround && Math.abs(p.vx) < 20 ? (p.aimDown ? 110 : p.aimUp ? -90 : 0) : 0;
    const { tx, ty } = this.clampCamera(
      p.cx - this.viewW / 2 + p.facing * 60,
      p.cy - this.viewH / 2 + (p.vy > 300 ? 60 : 0) + look);
    if (snap) { this.cam.x = tx; this.cam.y = ty; return; }
    const k = 1 - Math.pow(0.004, dt);
    this.cam.x += (tx - this.cam.x) * k;
    this.cam.y += (ty - this.cam.y) * k;
  }

  // Behind the title screen: fly along the generated path, start to exit.
  titleCamera(dt) {
    const lvl = this.level;
    const pts = lvl.path.map((p) => ({ x: (p.c + 0.5) * lvl.roomWidth * TILE_SIZE, y: (p.r + 0.5) * lvl.roomHeight * TILE_SIZE }));
    const u = (this.time * 0.22) % pts.length;
    const i = Math.floor(u);
    const a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)];
    const f = u - i;
    const e = f * f * (3 - 2 * f);
    const { tx, ty } = this.clampCamera(lerp(a.x, b.x, e) - this.viewW / 2, lerp(a.y, b.y, e) - this.viewH / 2);
    const k = 1 - Math.pow(0.05, dt);
    this.cam.x += (tx - this.cam.x) * k;
    this.cam.y += (ty - this.cam.y) * k;
  }

  // --------------------------------------------------------------------------
  // Rendering
  // --------------------------------------------------------------------------
  render() {
    const ctx = this.ctx;
    const vw = this.viewW;
    const vh = this.viewH;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.imageSmoothingEnabled = false; // keep the pixel-art Viking crisp

    this.drawSpace(ctx, vw, vh);

    const sx = (Math.random() - 0.5) * this.shakeAmount;
    const sy = (Math.random() - 0.5) * this.shakeAmount;
    ctx.save();
    ctx.translate(Math.round(-this.cam.x + sx), Math.round(-this.cam.y + sy));

    this.drawTiles(ctx, vw, vh);
    this.drawPortal(ctx);
    for (const pk of this.pickups) pk.draw(ctx, this.time);
    for (const e of this.enemies) e.draw(ctx, this.time, this);
    for (const pr of this.projectiles) pr.draw(ctx, this.time);
    if (this.state !== 'dead' && this.state !== 'title') this.player.draw(ctx, this.time);
    for (const pt of this.particles) pt.draw(ctx);
    if (this.settings.debug) this.drawDebug(ctx, vw, vh);

    ctx.restore();
    if (this.state !== 'title') this.drawHud(ctx, vw, vh);
  }

  drawSpace(ctx, vw, vh) {
    const pal = this.level.palette;
    const sky = ctx.createLinearGradient(0, 0, 0, vh);
    sky.addColorStop(0, pal.spaceTop);
    sky.addColorStop(1, pal.spaceBottom);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, vw, vh);

    for (const n of this.level.stars.nebulae) {
      const x = n.x - this.cam.x * 0.12, y = n.y - this.cam.y * 0.12;
      if (x < -n.r || x > vw + n.r || y < -n.r || y > vh + n.r) continue;
      const g = ctx.createRadialGradient(x, y, 0, x, y, n.r);
      g.addColorStop(0, n.alt ? pal.nebula2 : pal.nebula);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - n.r, y - n.r, n.r * 2, n.r * 2);
    }

    for (const layer of this.level.stars.layers) {
      const ox = this.cam.x * layer.depth, oy = this.cam.y * layer.depth;
      for (const s of layer.stars) {
        const x = s.x - ox, y = s.y - oy;
        if (x < -10 || x > vw + 10 || y < -10 || y > vh + 10) continue;
        const tw = 0.55 + 0.45 * Math.sin(this.time * 2.2 + s.phase);
        ctx.globalAlpha = tw;
        ctx.fillStyle = '#ffffff';
        if (s.sparkle) drawSparkle(ctx, x, y, 5 + s.r * 4);
        else ctx.fillRect(x, y, s.r, s.r);
      }
    }
    ctx.globalAlpha = 1;
  }

  // Solid rock is filled with the level's fill colour and outlined with its
  // stroke colour wherever it touches open space.
  drawTiles(ctx, vw, vh) {
    const T = TILE_SIZE;
    const lvl = this.level;
    const pal = lvl.palette;
    const x0 = Math.max(0, Math.floor(this.cam.x / T) - 1);
    const x1 = Math.min(lvl.width - 1, Math.floor((this.cam.x + vw) / T) + 1);
    const y0 = Math.max(0, Math.floor(this.cam.y / T) - 1);
    const y1 = Math.min(lvl.height - 1, Math.floor((this.cam.y + vh) / T) + 1);
    const air = (x, y) => !isSolidTile(lvl.tileAt(x, y));

    ctx.fillStyle = pal.fill;
    for (let y = y0; y <= y1; y++) {
      // +0.75 overlap: at non-integer screen scales, edge-to-edge tiles leave
      // hairline seams.
      for (let x = x0; x <= x1; x++) if (lvl.tiles[y][x] === Tile.SOLID) ctx.fillRect(x * T, y * T, T + 0.75, T + 0.75);
    }
    // Outline: a 6px band just inside every edge that faces open space. Bands
    // are rectangles in one path, filled once, so where they meet (along a
    // wall, or at an outside corner) they merge with no seams or bumps. Inside
    // corners get a small square so the outline turns the corner unbroken.
    const B = 6;
    ctx.fillStyle = pal.stroke;
    ctx.beginPath();
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (lvl.tiles[y][x] !== Tile.SOLID) continue;
        const px = x * T, py = y * T;
        if (air(x, y - 1)) ctx.rect(px, py, T, B);
        if (air(x, y + 1)) ctx.rect(px, py + T - B, T, B);
        if (air(x - 1, y)) ctx.rect(px, py, B, T);
        if (air(x + 1, y)) ctx.rect(px + T - B, py, B, T);
        for (const dy of [-1, 1]) {
          for (const dx of [-1, 1]) {
            if (air(x + dx, y + dy) && !air(x + dx, y) && !air(x, y + dy)) {
              ctx.rect(dx < 0 ? px : px + T - B, dy < 0 ? py : py + T - B, B, B);
            }
          }
        }
      }
    }
    ctx.fill();

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const t = lvl.tiles[y][x];
        const px = x * T, py = y * T;
        if (t === Tile.PLATFORM) {
          ctx.fillStyle = pal.stroke;
          ctx.fillRect(px, py, T, 8);
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          ctx.fillRect(px, py + 8, T, 3);
        } else if (t === Tile.SPIKE) {
          ctx.fillStyle = '#f4f6ff';
          for (let i = 0; i < 3; i++) {
            ctx.beginPath();
            ctx.moveTo(px + i * 10.67, py + T);
            ctx.lineTo(px + i * 10.67 + 5.33, py + T * 0.4);
            ctx.lineTo(px + (i + 1) * 10.67, py + T);
            ctx.fill();
          }
        } else if (t === Tile.PLASMA) {
          const g = ctx.createLinearGradient(0, py, 0, py + T);
          g.addColorStop(0, 'rgba(255, 70, 220, 0.95)');
          g.addColorStop(1, 'rgba(90, 0, 120, 0.95)');
          ctx.fillStyle = g;
          const wave = Math.sin(this.time * 4 + x * 1.3) * 3;
          ctx.fillRect(px, py + 8 + wave, T, T - 8 - wave);
          ctx.fillStyle = 'rgba(255, 200, 250, 0.9)';
          ctx.fillRect(px, py + 8 + wave, T, 3);
          ctx.fillStyle = 'rgba(255, 70, 220, 0.12)';
          ctx.fillRect(px, py - 24, T, 32 + wave);
        }
      }
    }
  }

  drawPortal(ctx) {
    const { x, y } = this.level.exit;
    const cy = y - 34;
    const t = this.time;
    const glow = ctx.createRadialGradient(x, cy, 4, x, cy, 60);
    glow.addColorStop(0, 'rgba(102, 255, 0, 0.45)');
    glow.addColorStop(1, 'rgba(102, 255, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - 60, cy - 60, 120, 120);
    ctx.lineWidth = 4;
    for (let i = 0; i < 3; i++) {
      ctx.strokeStyle = i === 1 ? this.level.palette.stroke : '#66ff00';
      ctx.beginPath();
      ctx.ellipse(x, cy, 18 - i * 4, 30 - i * 6, 0, t * (2 + i) + i, t * (2 + i) + i + Math.PI * 1.4);
      ctx.stroke();
    }
    ctx.fillStyle = '#eaffd8';
    drawSparkle(ctx, x, cy, 7 + Math.sin(t * 5) * 2);
  }

  drawDebug(ctx, vw, vh) {
    const T = TILE_SIZE;
    const lvl = this.level;
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const x0 = Math.floor(this.cam.x / T), y0 = Math.floor(this.cam.y / T);
    for (let x = x0; x * T < this.cam.x + vw; x++) { ctx.moveTo(x * T + 0.5, this.cam.y); ctx.lineTo(x * T + 0.5, this.cam.y + vh); }
    for (let y = y0; y * T < this.cam.y + vh; y++) { ctx.moveTo(this.cam.x, y * T + 0.5); ctx.lineTo(this.cam.x + vw, y * T + 0.5); }
    ctx.stroke();

    ctx.font = `600 12px ${FONT}`;
    for (const row of lvl.cells) {
      for (const cell of row) {
        const rx = cell.col * lvl.roomWidth * T, ry = cell.row * lvl.roomHeight * T;
        ctx.strokeStyle = 'rgba(102, 255, 0, 0.7)';
        ctx.setLineDash([6, 6]);
        ctx.strokeRect(rx + 0.5, ry + 0.5, lvl.roomWidth * T, lvl.roomHeight * T);
        ctx.setLineDash([]);
        const room = cell.room;
        if (!room) continue;
        const o = room.openings;
        const doors = ['left', 'right', 'top', 'bottom'].filter((k) => o[k]).map((k) => k[0].toUpperCase()).join('');
        const f = room.fixes;
        ctx.fillStyle = 'rgba(8, 6, 20, 0.82)';
        ctx.fillRect(rx + 40, ry + 40, 300, 54);
        ctx.fillStyle = '#66ff00';
        ctx.fillText(`Room ${cell.col},${cell.row}: ${cell.kind}  doors ${doors || '-'}`, rx + 48, ry + 56);
        ctx.fillStyle = '#e8eef6';
        ctx.fillText(`steps ${f.steps}  trenches ${f.bridges}  ceiling ${f.headroom}  platforms ${f.platforms}`, rx + 48, ry + 72);
        ctx.fillText(`spikes ${f.spikes}  doors ${f.doors}  landing ${f.landing}  orphans ${f.orphans}`, rx + 48, ry + 88);
      }
    }

    const p = this.player;
    ctx.strokeStyle = '#7fd6ff';
    ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w, p.h);
    const box = p.attackBox();
    if (box) { ctx.strokeStyle = '#ffd84a'; ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w, box.h); }
    ctx.strokeStyle = '#ff6b5b';
    for (const e of this.enemies) ctx.strokeRect(e.x + 0.5, e.y + 0.5, e.w, e.h);
    ctx.fillStyle = '#66ff00';
    ctx.fillRect(this.lastSafe.x - 3, this.lastSafe.y - 6, 6, 6);
  }

  drawHud(ctx, vw, vh) {
    const st = this.status.get('player');
    if (!st) return;
    const pal = this.level.palette;
    ctx.textBaseline = 'middle';

    // --- Health and abilities (top left) ---
    this.hudBox(ctx, 12, 12, 300, 48);
    const frac = st.health / st.maxHealth;
    ctx.fillStyle = HUD.track;
    ctx.fillRect(22, 21, 200, 12);
    ctx.fillStyle = frac > 0.5 ? HUD.good : frac > 0.25 ? HUD.warn : HUD.bad;
    ctx.fillRect(22, 21, 200 * frac, 12);
    ctx.font = `700 13px ${FONT}`;
    ctx.fillStyle = HUD.text;
    ctx.textAlign = 'left';
    ctx.fillText(`${st.health}/${st.maxHealth}`, 232, 27.5);

    const dashFrac = this.status.cooldownFraction('player', 'dash');
    ctx.fillStyle = HUD.track;
    ctx.fillRect(22, 41, 84, 8);
    ctx.fillStyle = dashFrac > 0 ? '#3b5a6b' : HUD.ice;
    ctx.fillRect(22, 41, 84 * (1 - dashFrac), 8);
    ctx.font = `600 12px ${FONT}`;
    ctx.fillStyle = HUD.muted;
    ctx.fillText('dash', 114, 45);
    const aj = st.abilities.get('airJump');
    ctx.fillStyle = aj.charges > 0 ? HUD.ice : HUD.track;
    ctx.fillRect(160, 41, 8, 8);
    ctx.fillStyle = HUD.muted;
    ctx.fillText('air jump', 174, 45);

    let my = 76;
    for (const [name, m] of st.modifiers) {
      if (name === 'dashing') continue;
      ctx.fillStyle = name === 'haste' ? HUD.warn : name === 'shield' ? HUD.ice : HUD.text;
      ctx.fillText(`${name} ${m.remaining.toFixed(1)}s`, 16, my);
      my += 16;
    }

    // --- Timer (top right) ---
    const tm = formatTime(this.levelTime);
    const pw = 140, px = vw - pw - 12;
    this.hudBox(ctx, px, 12, pw, 48);
    ctx.fillStyle = pal.stroke;
    ctx.textAlign = 'right';
    ctx.font = `700 28px ${FONT}`;
    ctx.fillText(tm.main, px + pw - 46, 37);
    ctx.font = `700 15px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(tm.frac, px + pw - 44, 40);

    // --- Enemies left per type, in a box under the timer ---
    const types = this.settings.enemyTypes.filter((t) => this.counts.get(t) && EnemyRegistry.get(t));
    if (types.length) {
      const bw = types.length * 38 + 10;
      this.hudBox(ctx, vw - 12 - bw, 66, bw, 46);
      let cx = vw - 12 - bw + 5 + 19;
      ctx.font = `600 12px ${FONT}`;
      ctx.textAlign = 'center';
      for (const type of types) {
        const c = this.counts.get(type);
        ctx.globalAlpha = c.left === 0 ? 0.35 : 1;
        EnemyRegistry.get(type).drawIcon(ctx, cx, 80);
        ctx.fillStyle = HUD.text;
        ctx.fillText(`${c.left}/${c.total}`, cx, 101);
        cx += 38;
      }
      ctx.globalAlpha = 1;
    }

    // --- Level label (top centre) ---
    ctx.font = `600 12px ${FONT}`;
    ctx.textAlign = 'center';
    const label = `level ${this.level.number}   ${this.score} pts`;
    const lw = ctx.measureText(label).width + 24;
    this.hudBox(ctx, vw / 2 - lw / 2, 12, lw, 28);
    ctx.fillStyle = HUD.text;
    ctx.fillText(label, vw / 2, 26);

    this.drawMinimap(ctx, vw, vh);

    // --- Toasts ---
    let ty = 120;
    for (const t of this.toasts) {
      const a = Math.min(1, t.life / 0.4, (t.maxLife - t.life) / 0.2 + 0.2);
      ctx.globalAlpha = Math.max(0, a);
      ctx.font = t.big ? `800 30px ${FONT}` : `600 15px ${FONT}`;
      ctx.fillStyle = HUD.text;
      ctx.fillText(t.text, vw / 2, ty);
      ty += t.big ? 34 : 22;
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  // Every HUD panel: same fill, 2px border and 6px corners as the page.
  hudBox(ctx, x, y, w, h) {
    ctx.fillStyle = HUD.panel;
    roundRect(ctx, x, y, w, h, 6);
    ctx.fill();
    ctx.strokeStyle = HUD.line;
    ctx.lineWidth = 2;
    roundRect(ctx, x + 1, y + 1, w - 2, h - 2, 5);
    ctx.stroke();
  }

  // Rooms you have seen, where you are, and where the exit is.
  drawMinimap(ctx, vw, vh) {
    const lvl = this.level;
    const cw = 18, ch = 12, gap = 2;
    const w = lvl.cols * (cw + gap) + gap, h = lvl.rows * (ch + gap) + gap;
    const ox = 14, oy = vh - h - 14;
    this.hudBox(ctx, ox - 6, oy - 6, w + 12, h + 12);
    const here = lvl.cellAt(this.player.cx, this.player.cy);
    for (const row of lvl.cells) {
      for (const cell of row) {
        const x = ox + gap + cell.col * (cw + gap), y = oy + gap + cell.row * (ch + gap);
        const seen = this.visited.has(cell.col + ',' + cell.row);
        if (seen) {
          ctx.fillStyle = cell.kind === 'bonus' ? HUD.warn : lvl.palette.fill;
          ctx.fillRect(x, y, cw, ch);
        } else {
          ctx.fillStyle = 'rgba(255,255,255,0.06)';
          ctx.fillRect(x, y, cw, ch);
        }
        if (cell.kind === 'end') {
          ctx.fillStyle = HUD.good;
          ctx.fillRect(x + cw / 2 - 3, y + ch / 2 - 3, 6, 6);
        }
        if (cell === here) {
          ctx.strokeStyle = HUD.text;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x - 1, y - 1, cw + 2, ch + 2);
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Data for the side panel
  // --------------------------------------------------------------------------
  pushStats() {
    if (!this.onStats || !this.level) return;
    const p = this.player;
    const rows = [];
    for (const [id, s] of this.status.table) {
      let dist = 0;
      if (id !== 'player') {
        const e = this.enemies.find((en) => en.id === id);
        dist = e ? Math.hypot(e.cx - p.cx, e.cy - p.cy) : Infinity;
      }
      rows.push({
        id, dist,
        health: s.health, maxHealth: s.maxHealth,
        abilities: [...s.abilities].map(([n, a]) => ({
          name: n, ready: a.remaining <= 0 && (a.charges === null || a.charges > 0), remaining: a.remaining,
        })),
        modifiers: [...s.modifiers].map(([n, m]) => ({ name: n, remaining: m.remaining })),
      });
    }
    rows.sort((a, b) => a.dist - b.dist);
    const lvl = this.level;
    this.onStats({
      rows,
      tableSize: this.status.table.size,
      fixes: lvl.totalFixes(),
      level: lvl.number,
      mapCols: lvl.cols,
      mapRows: lvl.rows,
      pathLength: lvl.path.length,
      bonus: lvl.rooms.filter((r) => r.type === 'bonus').length,
      width: lvl.width,
      height: lvl.height,
      enemies: this.enemies.length,
    });
  }
}
