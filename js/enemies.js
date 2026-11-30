// ============================================================================
// enemies.js: inheritance-based enemy system
//
//   Entity
//     └── Enemy              shared: status registration, physics, stun,
//          │                  knockback, hit flash, health bar, draw pipeline
//          ├── Pixie          flies, hovers, homes in on the Viking
//          ├── WallHugger     crawls along floors, walls and ceilings
//          ├── LightSpike     buried; erupts when you come close
//          ├── StarSentry     turret, fires plasma when it can see you
//          └── CometRam       winds up, charges, stuns itself on walls
//
// Subclasses override think() (behaviour) and drawBody() (looks), plus a few
// hooks (canBeHit, isHarmful) where they differ. All health, cooldowns and
// states like "stunned" live in the StatusManager, not on the enemy.
// ============================================================================

let enemyCounter = 0;

class Enemy extends Entity {
  constructor(w, h, status, tuning, cfg) {
    super(0, 0, w, h);
    this.type = this.constructor.typeName;
    this.id = `${this.type}-${++enemyCounter}`;
    this.status = status;
    this.tuning = tuning;
    this.speedScale = tuning.enemySpeed;

    const abilities = {};
    for (const [name, a] of Object.entries(cfg.abilities || {})) {
      abilities[name] = { cooldown: a.cooldown * tuning.cooldown };
    }
    status.register(this.id, { maxHealth: cfg.health, abilities });

    this.baseDamage = Math.round((cfg.contactDamage ?? 10) * tuning.damage);
    this.contactDamage = this.baseDamage;
    this.score = cfg.score ?? 100;
    this.knockback = cfg.knockback ?? true;
    this.usesPhysics = true;
    this.gravity = true;
    this.dir = Math.random() < 0.5 ? -1 : 1;
    this.anim = Math.random() * 10;
    this.hurtFlash = 0;
  }

  static create(type, status, tuning) {
    const Cls = EnemyRegistry.get(type);
    return Cls ? new Cls(status, tuning) : null;
  }

  get flashing() { return this.hurtFlash > 0; }
  // Colour helper: everything turns white for a moment when hit.
  col(c) { return this.flashing ? '#ffffff' : c; }

  canBeHit() { return true; }   // can the sword damage it right now?
  isHarmful() { return true; }  // does touching it hurt right now?

  update(dt, game) {
    this.anim += dt;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt);
    if (!this.status.isAlive(this.id)) { this.removed = true; return; }

    if (this.status.hasModifier(this.id, 'stunned')) {
      this.vx *= Math.pow(0.02, dt);
      if (!this.gravity) this.vy *= Math.pow(0.02, dt);
    } else {
      this.think(dt, game);
    }

    if (!this.usesPhysics) return;
    if (this.gravity) this.vy = Math.min(this.vy + PHYSICS.gravity * dt, PHYSICS.maxFall);
    this.moveAndCollide(game.level, dt);

    // Knocked into a plasma trench: gone (and it counts as your kill).
    const T = TILE_SIZE;
    if (game.level.tileAt(Math.floor(this.cx / T), Math.floor((this.y + this.h - 2) / T)) === Tile.PLASMA) {
      this.status.removeModifier(this.id, 'invulnerable');
      this.status.damage(this.id, 9999);
    }
  }

  // Override in subclasses.
  think(dt, game) {}

  takeHit(game, amount, fromX) {
    if (!this.canBeHit()) return false;
    if (!this.status.damage(this.id, amount)) return false;
    this.hurtFlash = 0.12;
    if (this.knockback) {
      this.vx = Math.sign(this.cx - fromX || 1) * 200;
      if (this.gravity) this.vy = -220;
    }
    this.status.addModifier(this.id, 'stunned', 0.35);
    this.status.addModifier(this.id, 'invulnerable', 0.18);
    return true;
  }

  toward(player) {
    const dx = player.cx - this.cx;
    const dy = player.cy - this.cy;
    return { dx, dy, dist: Math.hypot(dx, dy) || 1 };
  }

  draw(ctx, time, game) {
    this.drawBody(ctx, time, game);

    const s = this.status.get(this.id);
    if (s && s.health < s.maxHealth) {
      const bw = Math.max(this.w + 4, 28);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(this.cx - bw / 2, this.y - 10, bw, 4);
      ctx.fillStyle = '#ff6b5b';
      ctx.fillRect(this.cx - bw / 2, this.y - 10, bw * (s.health / s.maxHealth), 4);
    }
    if (this.status.hasModifier(this.id, 'stunned')) {
      ctx.fillStyle = '#ffe27a';
      for (let i = 0; i < 3; i++) {
        const a = time * 6 + (i * Math.PI * 2) / 3;
        ctx.fillRect(this.cx + Math.cos(a) * 10 - 2, this.y - 16 + Math.sin(a) * 3 - 2, 4, 4);
      }
    }
  }

  drawBody(ctx) {
    ctx.fillStyle = this.col('#c33');
    ctx.fillRect(this.x, this.y, this.w, this.h);
  }
}

// ---------------------------------------------------------------------------
// Pixie: a winged green orb with a magenta ring.

class Pixie extends Enemy {
  constructor(status, tuning) {
    super(22, 22, status, tuning, { health: 20, contactDamage: 10, score: 100 });
    this.gravity = false;
    this.home = null;
  }

  think(dt, game) {
    if (!this.home) this.home = { x: this.cx, y: this.cy };
    const { dx, dy, dist } = this.toward(game.player);
    const speed = 105 * this.speedScale;
    if (dist < 300 && game.lineOfSight(this.cx, this.cy, game.player.cx, game.player.cy)) {
      this.vx = (dx / dist) * speed;
      this.vy = (dy / dist) * speed;
      this.facing = Math.sign(dx) || this.facing;
    } else {
      const tx = this.home.x + Math.cos(this.anim * 1.2) * 46;
      const ty = this.home.y + Math.sin(this.anim * 2.1) * 18;
      this.vx = (tx - this.cx) * 2;
      this.vy = (ty - this.cy) * 2;
    }
  }

  drawBody(ctx, time) {
    const cx = this.cx, cy = this.cy;
    const flap = Math.sin(this.anim * 22) * 0.5 + 0.5;
    ctx.fillStyle = this.flashing ? '#ffffff' : 'rgba(225, 240, 255, 0.7)';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(cx + s * 13, cy - 6, 9, 4 + flap * 4, s * (0.5 + flap * 0.4), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(85, 255, 58, 0.18)';
    ctx.beginPath(); ctx.arc(cx, cy, 16 + Math.sin(time * 5) * 2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = this.col('#ff2bd6');
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(cx, cy, 10, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = this.col('#55ff3a');
    ctx.beginPath(); ctx.arc(cx, cy, 7.5, 0, Math.PI * 2); ctx.fill();
  }

  static drawIcon(ctx, x, y) {
    ctx.strokeStyle = '#ff2bd6'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#55ff3a';
    ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
  }
}
Pixie.typeName = 'pixie';
Pixie.displayName = 'Pixie';
Pixie.color = '#55ff3a';
Pixie.deathSound = 'shatter';

// ---------------------------------------------------------------------------
// Wall Hugger: a spinning white three-point star. It sticks to whatever
// surface it is on and follows it around corners, so it climbs walls and
// crawls across ceilings. Movement is cell to cell on the tile grid:
//   g = direction of the surface it clings to, t = direction it moves.
//   wall ahead      -> concave corner: climb it   (g' = t,  t' = -g)
//   no floor ahead  -> convex corner: wrap around (g' = -t, t' = g)

class WallHugger extends Enemy {
  constructor(status, tuning) {
    super(24, 24, status, tuning, { health: 40, contactDamage: 15, score: 200, knockback: false });
    this.gravity = false;
    this.usesPhysics = false;
    this.cell = null;
    this.from = null;
    this.to = null;
    this.progress = 1;
    this.g = { x: 0, y: 1 };
    this.t = { x: this.dir, y: 0 };
    this.spin = 0;
  }

  solid(level, x, y) { return isSolidTile(level.tileAt(x, y)); }

  think(dt, game) {
    const lvl = game.level;
    const T = TILE_SIZE;
    if (!this.cell) {
      this.cell = { x: Math.floor(this.cx / T), y: Math.floor(this.cy / T) };
      this.from = { ...this.cell };
      this.to = { ...this.cell };
    }
    const speed = 1.7 * this.speedScale; // cells per second
    this.progress += dt * speed;
    let guard = 0;
    while (this.progress >= 1 && guard++ < 4) {
      this.progress -= 1;
      this.cell = { ...this.to };
      this.decide(lvl);
    }
    this.spin += dt * speed * 3 * (this.t.x + this.t.y >= 0 ? 1 : -1);

    const px = (lerp(this.from.x, this.to.x, this.progress) + 0.5) * T;
    const py = (lerp(this.from.y, this.to.y, this.progress) + 0.5) * T;
    const hug = T / 2 - this.w / 2; // press against the surface
    this.x = px - this.w / 2 + this.g.x * hug;
    this.y = py - this.h / 2 + this.g.y * hug;
  }

  decide(lvl) {
    const c = this.cell, g = this.g, t = this.t;
    const ahead = { x: c.x + t.x, y: c.y + t.y };
    this.from = { ...c };
    if (this.solid(lvl, ahead.x, ahead.y)) {             // concave: climb the wall
      this.g = { ...t };
      this.t = { x: -g.x, y: -g.y };
      this.to = { ...c };
    } else if (!this.solid(lvl, ahead.x + g.x, ahead.y + g.y)) { // convex: wrap around
      this.to = { x: ahead.x + g.x, y: ahead.y + g.y };
      this.t = { ...g };
      this.g = { x: -t.x, y: -t.y };
    } else {
      this.to = ahead;
    }
  }

  drawBody(ctx, time) {
    const cx = this.cx, cy = this.cy;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.spin);
    ctx.fillStyle = this.col('#f4f4f4');
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3 - Math.PI / 2;
      const b = a + Math.PI / 3;
      ctx.lineTo(Math.cos(a) * 13, Math.sin(a) * 13);
      ctx.lineTo(Math.cos(b) * 4.5, Math.sin(b) * 4.5);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = this.col('#e0202a');
    ctx.beginPath(); ctx.arc(cx, cy, 2.5, 0, Math.PI * 2); ctx.fill();
  }

  static drawIcon(ctx, x, y) {
    ctx.fillStyle = '#f4f4f4';
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3 - Math.PI / 2;
      const b = a + Math.PI / 3;
      ctx.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9);
      ctx.lineTo(x + Math.cos(b) * 3, y + Math.sin(b) * 3);
    }
    ctx.closePath();
    ctx.fill();
  }
}
WallHugger.typeName = 'wallhugger';
WallHugger.displayName = 'Wall Hugger';
WallHugger.color = '#f4f4f4';
WallHugger.deathSound = 'grunt';

// ---------------------------------------------------------------------------
// Light Spike: a white dome with a red eye. It sits buried and
// harmless until you get close ("threat"), rumbles, then erupts in a crown of
// light spikes. It can only be damaged while erupted.

class LightSpike extends Enemy {
  constructor(status, tuning) {
    super(28, 16, status, tuning, {
      health: 40, contactDamage: 25, score: 250, knockback: false,
      abilities: { erupt: { cooldown: 1.8 } },
    });
    this.state = 'dormant';
    this.stateTime = 0;
  }

  canBeHit() { return this.state !== 'dormant'; }
  isHarmful() { return this.state === 'erupted'; }

  setHeight(h) {
    const foot = this.y + this.h;
    this.h = h;
    this.y = foot - h;
  }

  think(dt, game) {
    this.vx = 0;
    const { dx, dy } = this.toward(game.player);
    if (this.state === 'dormant') {
      if (Math.abs(dx) < 110 && Math.abs(dy) < 110 && this.status.use(this.id, 'erupt')) {
        this.state = 'windup';
        this.stateTime = 0.4;
        this.status.addModifier(this.id, 'windup', 0.4);
      }
    } else if (this.state === 'windup') {
      this.stateTime -= dt;
      if (this.stateTime <= 0) {
        this.state = 'erupted';
        this.stateTime = 1.3;
        this.setHeight(50);
        this.status.addModifier(this.id, 'exposed', 1.3);
        game.shake(3);
      }
    } else if (this.state === 'erupted') {
      this.stateTime -= dt;
      if (this.stateTime <= 0) {
        this.state = 'dormant';
        this.setHeight(16);
        this.status.startCooldown(this.id, 'erupt'); // rest before it can erupt again
      }
    }
  }

  drawBody(ctx, time) {
    const foot = this.y + this.h;
    const shake = this.state === 'windup' ? Math.sin(time * 70) * 1.5 : 0;
    const cx = this.cx + shake;
    if (this.state === 'erupted') {
      const grow = Math.min(1, (1.3 - this.stateTime) / 0.08);
      ctx.fillStyle = 'rgba(160, 230, 255, 0.25)';
      ctx.beginPath(); ctx.ellipse(cx, foot - 20, 22, 32 * grow, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = this.col('#eaf8ff');
      for (const [ox, hgt] of [[-9, 30], [0, 42], [9, 30]]) {
        ctx.beginPath();
        ctx.moveTo(cx + ox - 5, foot - 10);
        ctx.lineTo(cx + ox, foot - 10 - hgt * grow);
        ctx.lineTo(cx + ox + 5, foot - 10);
        ctx.fill();
      }
    }
    if (this.state === 'windup') {
      ctx.fillStyle = 'rgba(255, 60, 60, 0.3)';
      ctx.beginPath(); ctx.arc(cx, foot - 8, 20, Math.PI, 0); ctx.fill();
    }
    const dormant = this.state === 'dormant';
    ctx.fillStyle = this.col(dormant ? '#cfd3da' : '#f4f4f4');
    ctx.beginPath();
    ctx.ellipse(cx, foot, 14, dormant ? 10 : 15, 0, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = this.col('#e0202a');
    const eyeOpen = dormant ? 0.4 + Math.max(0, Math.sin(time * 1.5 + this.anim)) * 0.6 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + 3, foot - 6 - 3 * eyeOpen);
    ctx.lineTo(cx + 9, foot - 6 - 3 * eyeOpen);
    ctx.lineTo(cx + 6, foot - 6 + 2 * eyeOpen);
    ctx.fill();
  }

  static drawIcon(ctx, x, y) {
    ctx.fillStyle = '#f4f4f4';
    ctx.beginPath(); ctx.ellipse(x, y + 6, 9, 13, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#e0202a';
    ctx.beginPath(); ctx.moveTo(x + 2, y); ctx.lineTo(x + 7, y); ctx.lineTo(x + 5, y + 4); ctx.fill();
  }
}
LightSpike.typeName = 'lightspike';
LightSpike.displayName = 'Light Spike';
LightSpike.color = '#e0202a';
LightSpike.deathSound = 'spikeBreak';

// ---------------------------------------------------------------------------
// Star Sentry: a turret that fires plasma bolts when it can see you.
// The sword deflects bolts; dashing passes through them.

class StarSentry extends Enemy {
  constructor(status, tuning) {
    super(26, 26, status, tuning, { health: 30, contactDamage: 10, score: 250, abilities: { shoot: { cooldown: 2.2 } } });
    this.aim = 0;
    this.boltDamage = Math.round(15 * tuning.damage);
  }

  think(dt, game) {
    this.vx = 0;
    const { dx, dy, dist } = this.toward(game.player);
    this.aim = Math.atan2(dy, dx);
    this.facing = Math.sign(dx) || this.facing;
    const muzzleY = this.y + 8;
    if (dist < 460 && game.lineOfSight(this.cx, muzzleY, game.player.cx, game.player.cy) &&
        this.status.use(this.id, 'shoot')) {
      const speed = 250 * this.speedScale;
      game.projectiles.push(new PlasmaBolt(this.cx, muzzleY, (dx / dist) * speed, (dy / dist) * speed, this.boltDamage));
    }
  }

  drawBody(ctx, time) {
    const charge = 1 - this.status.cooldownFraction(this.id, 'shoot');
    ctx.save();
    ctx.translate(this.cx, this.y + 8);
    ctx.rotate(this.aim);
    ctx.fillStyle = this.col('#5b6474');
    ctx.fillRect(0, -4, 20, 8);
    ctx.restore();
    ctx.fillStyle = this.col('#3b4252');
    roundRect(ctx, this.x, this.y + 4, this.w, this.h - 4, 6); ctx.fill();
    ctx.fillStyle = this.col('#8b95a7');
    ctx.beginPath(); ctx.arc(this.cx, this.y + 10, 11, Math.PI, 0); ctx.fill();
    ctx.fillStyle = `rgba(255, ${Math.round(80 + 120 * (1 - charge))}, 230, ${0.4 + charge * 0.6})`;
    drawSparkle(ctx, this.cx, this.y + 17, 4 + charge * 4);
  }

  static drawIcon(ctx, x, y) {
    ctx.fillStyle = '#8b95a7';
    ctx.beginPath(); ctx.arc(x, y + 2, 8, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#3b4252';
    ctx.fillRect(x - 8, y + 2, 16, 7);
    ctx.fillStyle = '#ff7bf0';
    drawSparkle(ctx, x, y + 5, 4);
  }
}
StarSentry.typeName = 'sentry';
StarSentry.displayName = 'Star Sentry';
StarSentry.color = '#ff7bf0';
StarSentry.deathSound = 'shatter';

// ---------------------------------------------------------------------------
// Comet Ram: a horned asteroid. It patrols, winds up when it sees you on
// its level, then charges with a comet tail. Hitting a wall stuns it, which is
// the moment to strike.

class CometRam extends Enemy {
  constructor(status, tuning) {
    super(32, 26, status, tuning, { health: 60, contactDamage: 20, score: 300, abilities: { charge: { cooldown: 2.4 } } });
    this.state = 'patrol';
    this.stateTime = 0;
  }

  think(dt, game) {
    const lvl = game.level;
    const p = game.player;
    this.contactDamage = this.baseDamage;

    if (this.state === 'patrol') {
      if (this.onGround && (this.hitWallX !== 0 || this.ledgeAhead(lvl, this.dir))) this.dir *= -1;
      this.vx = this.dir * 45 * this.speedScale;
      const dx = p.cx - this.cx;
      const sameLevel = Math.abs(p.cy - this.cy) < 48;
      if (sameLevel && Math.abs(dx) < 300 && Math.sign(dx) === this.dir &&
          game.lineOfSight(this.cx, this.cy, p.cx, p.cy) && this.status.use(this.id, 'charge')) {
        this.state = 'windup';
        this.stateTime = 0.45;
        this.status.addModifier(this.id, 'windup', 0.45);
      }
    } else if (this.state === 'windup') {
      this.vx = 0;
      this.stateTime -= dt;
      if (this.stateTime <= 0) {
        this.state = 'charge';
        this.stateTime = 1.3;
        this.status.addModifier(this.id, 'charging', 1.3);
      }
    } else if (this.state === 'charge') {
      this.contactDamage = this.baseDamage + Math.round(10 * this.tuning.damage);
      this.vx = this.dir * 380 * this.speedScale;
      this.stateTime -= dt;
      if (Math.random() < dt * 40) game.particles.push(new Particle(this.dir > 0 ? this.x : this.x + this.w, this.cy + (Math.random() - 0.5) * 16, -this.dir * 60, -20, '#ffb347', 0.35, 4, 0));
      if (this.hitWallX !== 0) {
        this.state = 'patrol';
        this.status.removeModifier(this.id, 'charging');
        this.status.addModifier(this.id, 'stunned', 1.2);
        game.shake(5);
        game.burst(this.dir > 0 ? this.x + this.w : this.x, this.cy, '#c9b8a0', 10, 160);
        this.dir *= -1;
      } else if (this.stateTime <= 0 || (this.onGround && this.ledgeAhead(lvl, this.dir))) {
        this.state = 'patrol';
        this.status.removeModifier(this.id, 'charging');
        this.vx = 0;
      }
    }
    this.facing = this.dir;
  }

  drawBody(ctx, time) {
    const shake = this.state === 'windup' ? Math.sin(time * 60) * 1.5 : 0;
    const x = this.x + shake;
    const cx = x + this.w / 2;
    ctx.fillStyle = this.col('#7d6b5d');
    ctx.beginPath();
    ctx.moveTo(x + 4, this.y + this.h);
    ctx.lineTo(x, this.y + 12); ctx.lineTo(x + 6, this.y + 4); ctx.lineTo(x + 18, this.y + 2);
    ctx.lineTo(x + this.w - 2, this.y + 8); ctx.lineTo(x + this.w, this.y + this.h - 4); ctx.lineTo(x + this.w - 6, this.y + this.h);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = this.col('#5e5046');
    ctx.beginPath(); ctx.arc(cx - 6, this.y + 17, 3, 0, Math.PI * 2); ctx.arc(cx + 7, this.y + 20, 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = this.col('#efe3cf'); // horns
    const hx = this.facing > 0 ? x + this.w - 8 : x + 8;
    ctx.beginPath(); ctx.moveTo(hx - 4, this.y + 6); ctx.lineTo(hx + this.facing * 10, this.y - 4); ctx.lineTo(hx + 4, this.y + 6); ctx.fill();
    const angry = this.state !== 'patrol';
    ctx.fillStyle = this.col(angry ? '#ff4d3d' : '#ffd84a');
    const ex = cx + this.facing * 6;
    ctx.fillRect(ex - 2, this.y + 9, 4, 4);
  }

  static drawIcon(ctx, x, y) {
    ctx.fillStyle = '#7d6b5d';
    ctx.beginPath(); ctx.arc(x, y + 2, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#efe3cf';
    ctx.beginPath(); ctx.moveTo(x + 2, y - 3); ctx.lineTo(x + 10, y - 9); ctx.lineTo(x + 6, y); ctx.fill();
    ctx.fillStyle = '#ffd84a';
    ctx.fillRect(x + 1, y, 3, 3);
  }
}
CometRam.typeName = 'ram';
CometRam.displayName = 'Comet Ram';
CometRam.color = '#ffb347';
CometRam.deathSound = 'grunt';

// Type name -> class. A factory lookup so the generator only deals in names.
const EnemyRegistry = new Map([
  ['pixie', Pixie],
  ['wallhugger', WallHugger],
  ['lightspike', LightSpike],
  ['sentry', StarSentry],
  ['ram', CometRam],
]);
