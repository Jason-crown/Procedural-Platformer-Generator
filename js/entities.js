// ============================================================================
// entities.js: base Entity (AABB physics vs. the tile grid), the Viking,
// PlasmaBolt, Pickup and Particle.
// ============================================================================

class Entity {
  constructor(x, y, w, h) {
    this.id = '';
    this.x = x; this.y = y; this.w = w; this.h = h;
    this.vx = 0; this.vy = 0;
    this.onGround = false;
    this.hitWallX = 0;
    this.facing = 1;
    this.dropThrough = false;
    this.removed = false;
    this.prevBottom = y + h;
  }

  get cx() { return this.x + this.w / 2; }
  get cy() { return this.y + this.h / 2; }

  // Place so the entity stands centered on (cx, footY).
  placeAtFeet(cx, footY) {
    this.x = cx - this.w / 2;
    this.y = footY - this.h;
    this.prevBottom = footY;
  }

  intersects(o) {
    return this.x < o.x + o.w && this.x + this.w > o.x && this.y < o.y + o.h && this.y + this.h > o.y;
  }

  // Move one axis at a time and push out of solid tiles. Steps are small
  // (fixed 1/120 s timestep) so only the leading edge needs checking.
  moveAndCollide(level, dt) {
    const T = TILE_SIZE;

    this.x += this.vx * dt;
    this.hitWallX = 0;
    const top = Math.floor(this.y / T);
    const bottom = Math.floor((this.y + this.h - 0.01) / T);
    if (this.vx > 0) {
      const col = Math.floor((this.x + this.w - 0.01) / T);
      for (let ty = top; ty <= bottom; ty++) {
        if (isSolidTile(level.tileAt(col, ty))) { this.x = col * T - this.w; this.vx = 0; this.hitWallX = 1; break; }
      }
    } else if (this.vx < 0) {
      const col = Math.floor(this.x / T);
      for (let ty = top; ty <= bottom; ty++) {
        if (isSolidTile(level.tileAt(col, ty))) { this.x = (col + 1) * T; this.vx = 0; this.hitWallX = -1; break; }
      }
    }

    this.prevBottom = this.y + this.h;
    this.y += this.vy * dt;
    this.onGround = false;
    const left = Math.floor(this.x / T);
    const right = Math.floor((this.x + this.w - 0.01) / T);
    if (this.vy > 0) {
      const row = Math.floor((this.y + this.h - 0.01) / T);
      for (let tx = left; tx <= right; tx++) {
        const t = level.tileAt(tx, row);
        const landsOnPlatform = isOneWayTile(t) && !this.dropThrough && this.prevBottom <= row * T + 0.5;
        if (isSolidTile(t) || landsOnPlatform) {
          this.y = row * T - this.h; this.vy = 0; this.onGround = true; break;
        }
      }
    } else if (this.vy < 0) {
      const row = Math.floor(this.y / T);
      for (let tx = left; tx <= right; tx++) {
        if (isSolidTile(level.tileAt(tx, row))) { this.y = (row + 1) * T; this.vy = 0; break; }
      }
    }
  }

  // True if there's no floor just past the entity's front foot.
  ledgeAhead(level, dir) {
    const fx = dir > 0 ? this.x + this.w + 2 : this.x - 2;
    const t = level.tileAt(Math.floor(fx / TILE_SIZE), Math.floor((this.y + this.h + 2) / TILE_SIZE));
    return !isSolidTile(t) && !isOneWayTile(t);
  }
}

const rectsOverlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

// ---------------------------------------------------------------------------
// The Viking sprite, drawn from a pixel map (12 × 16, scaled ×2) so the game
// needs no image files. Faces right; the renderer mirrors it for left.

const VIKING_COLORS = {
  h: '#e6efe8', M: '#4a3c4f', m: '#6b5a6e', e: '#5fd0ff', b: '#2b3352', B: '#3d4873',
  S: '#55618f', T: '#2a2f48', k: '#b8763a', l: '#3a2d3d', o: '#7a6a5a',
};
const VIKING_BODY = [
  '.h........h.',
  '.h........h.',
  '.hh......hh.',
  '..hMMMMMMh..',
  '..MmmmmmmM..',
  '.MmmmmmmeeM.',
  '.MmmmmmmeeM.',
  '..MMmmmmMM..',
  'SS.bbbbbb...',
  'STSbBBBBbb..',
  'STSbBBBBbb..',
  'STSbbbbbb...',
  'SS.kkkkkk...',
];
const VIKING_LEGS = {
  stand: ['...ll..ll...', '...ll..ll...', '..oo...oo...'],
  runA:  ['..ll....ll..', '..l......l..', '.oo......oo.'],
  runB:  ['....llll....', '....l.ll....', '...oo..oo...'],
  air:   ['...ll.ll....', '..ll...ll...', '..o.....o...'],
};

const VikingSprite = {
  frames: null,
  build() {
    this.frames = {};
    for (const [pose, legs] of Object.entries(VIKING_LEGS)) {
      const rows = [...VIKING_BODY, ...legs];
      const c = document.createElement('canvas');
      c.width = 24; c.height = 32;
      const g = c.getContext('2d');
      rows.forEach((row, y) => {
        [...row].forEach((ch, x) => {
          if (ch === '.') return;
          g.fillStyle = VIKING_COLORS[ch];
          g.fillRect(x * 2, y * 2, 2, 2);
        });
      });
      this.frames[pose] = c;
    }
  },
  get(pose) {
    if (!this.frames) this.build();
    return this.frames[pose];
  },
};

// ---------------------------------------------------------------------------

class Player extends Entity {
  constructor(status, maxHealth, strength) {
    super(0, 0, 20, 30);
    this.id = 'player';
    this.status = status;
    this.strength = strength;
    status.register('player', {
      maxHealth,
      abilities: {
        dash: { cooldown: 0.9 },
        airJump: { cooldown: 0, charges: 1 },
        attack: { cooldown: 0.28 },
      },
    });
    this.moveDir = 0;
    this.aimUp = false;
    this.aimDown = false;
    this.jumpHeld = false;
    this.jumpBuffer = 0;
    this.dashRequested = false;
    this.attackRequested = false;
    this.coyote = 0;
    this.dashTime = 0;
    this.dashDir = 1;
    this.wallDir = 0;
    this.wallSliding = false;
    this.wallLock = 0;
    this.attack = null;      // active swing: { dir, time, hit: Set, facing, pogoed }
    this.slashFx = null;     // the visible crescent, outlives the hitbox a little
    this.trail = [];
    this.squash = 0;
    this.runAnim = 0;
  }

  get dashing() { return this.dashTime > 0; }

  // Called once per rendered frame; buffered so no press is lost between
  // fixed physics steps. F/K swings the sword, Q/P dashes.
  handleInput(input) {
    const left = input.isDown('ArrowLeft', 'KeyA');
    const right = input.isDown('ArrowRight', 'KeyD');
    this.moveDir = (right ? 1 : 0) - (left ? 1 : 0);
    this.aimUp = input.isDown('ArrowUp', 'KeyW');
    this.aimDown = input.isDown('ArrowDown', 'KeyS');
    this.dropThrough = this.aimDown;
    this.jumpHeld = input.isDown('Space', 'KeyZ');
    if (input.pressed('Space', 'KeyZ')) this.jumpBuffer = PHYSICS.jumpBuffer;
    if (input.pressed('KeyQ', 'KeyP', 'ShiftLeft', 'ShiftRight', 'KeyL')) this.dashRequested = true;
    if (input.pressed('KeyF', 'KeyK', 'KeyJ', 'KeyX')) this.attackRequested = true;
  }

  // -1 / 1 if a wall is touching the left / right side of the body, else 0.
  touchingWall(level) {
    const T = TILE_SIZE;
    const y0 = Math.floor((this.y + 4) / T);
    const y1 = Math.floor((this.y + this.h - 4) / T);
    for (const dir of [-1, 1]) {
      const px = dir < 0 ? this.x - 1 : this.x + this.w + 1;
      const col = Math.floor(px / T);
      for (let ty = y0; ty <= y1; ty++) if (isSolidTile(level.tileAt(col, ty))) return dir;
    }
    return 0;
  }

  update(dt, game) {
    const st = this.status;
    const P = PHYSICS;
    this.wallLock -= dt;
    if (this.moveDir !== 0 && !this.dashing && this.wallLock <= 0 && !this.attack) this.facing = this.moveDir;

    if (this.onGround) { this.coyote = P.coyoteTime; st.resetCharges('player', 'airJump'); }
    else this.coyote -= dt;
    this.jumpBuffer -= dt;

    // Sword: aim with the direction keys. Down only works in the air (pogo).
    if (this.attackRequested) {
      this.attackRequested = false;
      if (!this.dashing && st.use('player', 'attack')) {
        const dir = this.aimUp ? 'up' : this.aimDown && !this.onGround ? 'down' : 'side';
        this.attack = { dir, time: P.attackTime, hit: new Set(), facing: this.facing, pogoed: false, recoiled: false };
        this.slashFx = { dir, facing: this.facing, life: 0.16 };
        game.sfx('slash', 0.35);
      }
    }
    if (this.attack) { this.attack.time -= dt; if (this.attack.time <= 0) this.attack = null; }
    if (this.slashFx) { this.slashFx.life -= dt; if (this.slashFx.life <= 0) this.slashFx = null; }

    // Dash
    if (this.dashRequested) {
      this.dashRequested = false;
      if (st.use('player', 'dash')) {
        this.dashTime = P.dashTime;
        this.dashDir = this.moveDir || this.facing;
        this.facing = this.dashDir;
        st.addModifier('player', 'dashing', P.dashTime);
        st.addModifier('player', 'invulnerable', P.dashTime + 0.05);
        game.burst(this.cx, this.cy, '#dfe8f5', 8, 120);
        game.sfx('dash', 0.4);
      }
    }

    this.wallDir = this.onGround ? 0 : this.touchingWall(game.level);
    this.wallSliding = false;

    if (this.dashing) {
      this.dashTime -= dt;
      this.vx = this.dashDir * P.dashSpeed;
      this.vy = 0;
    } else {
      if (this.wallLock <= 0) {
        const target = this.moveDir * P.runSpeed * st.speedMultiplier('player');
        const accel = this.onGround ? P.groundAccel : P.airAccel;
        const diff = target - this.vx;
        this.vx += Math.sign(diff) * Math.min(Math.abs(diff), accel * dt);
      }

      this.vy += P.gravity * dt;
      if (!this.jumpHeld && this.vy < 0) this.vy += P.gravity * dt * 1.4; // short hop
      this.vy = Math.min(this.vy, P.maxFall);

      // Wall slide: holding toward a wall while falling slows the fall.
      if (this.wallDir !== 0 && this.moveDir === this.wallDir && this.vy > 0) {
        this.vy = Math.min(this.vy, P.wallSlideSpeed);
        this.wallSliding = true;
      }

      if (this.jumpBuffer > 0) {
        if (this.coyote > 0) {
          this.vy = -P.jumpVelocity; this.coyote = 0; this.jumpBuffer = 0; this.squash = -0.25;
        } else if (this.wallDir !== 0) {
          this.vx = -this.wallDir * P.wallJumpX;
          this.vy = -P.wallJumpY;
          this.facing = -this.wallDir;
          this.wallLock = P.wallJumpLock;
          this.jumpBuffer = 0;
          game.burst(this.wallDir > 0 ? this.x + this.w : this.x, this.cy, '#dfe8f5', 6, 90);
        } else if (st.use('player', 'airJump')) {
          this.vy = -P.airJumpVelocity; this.jumpBuffer = 0;
          game.burst(this.cx, this.y + this.h, '#9fd3ff', 6, 90);
        }
      }
    }

    const wasAirborne = !this.onGround;
    const fallSpeed = this.vy;
    this.moveAndCollide(game.level, dt);
    if (wasAirborne && this.onGround && fallSpeed > 500) this.squash = 0.25;
    this.squash *= Math.pow(0.001, dt);
    this.runAnim += dt * Math.abs(this.vx) / 60;

    if (this.dashing || st.hasModifier('player', 'haste')) this.trail.push({ x: this.x, y: this.y, life: 0.18, facing: this.facing });
    for (const t of this.trail) t.life -= dt;
    this.trail = this.trail.filter((t) => t.life > 0);
  }

  // The sword's hitbox for the current swing.
  attackBox() {
    const a = this.attack;
    if (!a) return null;
    if (a.dir === 'up') return { x: this.cx - 26, y: this.y - 44, w: 52, h: 48 };
    if (a.dir === 'down') return { x: this.cx - 24, y: this.y + this.h - 4, w: 48, h: 46 };
    return a.facing > 0
      ? { x: this.x + this.w - 2, y: this.y - 6, w: 50, h: 40 }
      : { x: this.x - 48, y: this.y - 6, w: 50, h: 40 };
  }

  hurt(game, amount, fromX) {
    if (!this.status.damage('player', amount)) return false;
    this.status.addModifier('player', 'invulnerable', 0.9);
    const dir = Math.sign(this.cx - fromX) || -this.facing;
    this.vx = dir * 320;
    this.vy = -420;
    this.dashTime = 0;
    this.wallLock = 0.15;
    game.shake(8);
    game.burst(this.cx, this.cy, '#ff8a7a', 12, 200);
    game.sfx('hurt', 0.45);
    return true;
  }

  pose() {
    if (!this.onGround) return 'air';
    if (Math.abs(this.vx) > 30) return Math.floor(this.runAnim) % 2 === 0 ? 'runA' : 'runB';
    return 'stand';
  }

  draw(ctx, time) {
    const st = this.status;
    for (const t of this.trail) {
      ctx.globalAlpha = (t.life / 0.18) * 0.3;
      ctx.save();
      ctx.translate(t.x + this.w / 2, 0);
      ctx.scale(t.facing, 1);
      ctx.drawImage(VikingSprite.get('air'), -12, t.y + this.h - 32);
      ctx.restore();
    }
    ctx.globalAlpha = 1;

    const invuln = st.hasModifier('player', 'invulnerable') && !this.dashing;
    const blink = invuln && Math.floor(time * 20) % 2 === 0;

    const sx = 1 + this.squash;
    const sy = 1 - this.squash;
    const facing = this.wallSliding ? -this.wallDir : this.facing;
    const foot = this.y + this.h;

    ctx.save();
    ctx.translate(this.cx, foot);
    ctx.scale(facing * sx, sy);
    if (blink) ctx.globalAlpha = 0.35;

    // Sword: held forward, raised or lowered to aim.
    const swing = this.attack ? this.attack.dir : this.aimUp ? 'up' : this.aimDown && !this.onGround ? 'down' : 'side';
    ctx.fillStyle = '#8a6a3a';
    if (swing === 'up') {
      ctx.fillRect(6, -26, 4, 4);
      ctx.fillStyle = '#c9d6d2';
      ctx.fillRect(7, -46, 3, 20);
    } else if (swing === 'down') {
      ctx.fillRect(6, -14, 4, 4);
      ctx.fillStyle = '#c9d6d2';
      ctx.fillRect(7, -10, 3, 20);
    } else {
      ctx.fillRect(6, -12, 4, 4);
      ctx.fillStyle = '#c9d6d2';
      ctx.fillRect(10, -12, 20, 3);
      ctx.fillRect(28, -11, 2, 2);
    }
    ctx.drawImage(VikingSprite.get(this.pose()), -12, -32);
    ctx.restore();
    ctx.globalAlpha = 1;

    // Slash crescent in the direction of the swing.
    if (this.slashFx) {
      const f = this.slashFx;
      const k = f.life / 0.16;
      ctx.save();
      ctx.globalAlpha = Math.min(1, k * 1.6);
      ctx.strokeStyle = '#dbe7e3';
      ctx.lineCap = 'round';
      ctx.lineWidth = 7 * k + 2;
      ctx.beginPath();
      const r = 34;
      if (f.dir === 'up') ctx.arc(this.cx, this.cy - 4, r, Math.PI * 1.1, Math.PI * 1.9);
      else if (f.dir === 'down') ctx.arc(this.cx, this.cy + 6, r, Math.PI * 0.1, Math.PI * 0.9);
      else if (f.facing > 0) ctx.arc(this.cx + 4, this.cy, r, -Math.PI * 0.4, Math.PI * 0.4);
      else ctx.arc(this.cx - 4, this.cy, r, Math.PI * 0.6, Math.PI * 1.4);
      ctx.stroke();
      ctx.restore();
    }

    if (st.hasModifier('player', 'shield')) {
      ctx.strokeStyle = 'rgba(140, 220, 255, 0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy - 2, 24 + Math.sin(time * 6) * 1.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

// ---------------------------------------------------------------------------

class PlasmaBolt extends Entity {
  constructor(x, y, vx, vy, damage) {
    super(x - 6, y - 6, 12, 12);
    this.vx = vx; this.vy = vy;
    this.damage = damage;
    this.life = 3.5;
  }

  update(dt, game) {
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.life -= dt;
    const t = game.level.tileAt(Math.floor(this.cx / TILE_SIZE), Math.floor(this.cy / TILE_SIZE));
    if (isSolidTile(t) || this.life <= 0) {
      this.removed = true;
      game.burst(this.cx, this.cy, '#ff7bf0', 5, 80);
    }
  }

  draw(ctx, time) {
    ctx.fillStyle = 'rgba(255, 90, 230, 0.35)';
    ctx.beginPath(); ctx.arc(this.cx, this.cy, 9 + Math.sin(time * 30) * 1.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ff7bf0';
    ctx.beginPath(); ctx.arc(this.cx, this.cy, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(this.cx, this.cy, 2, 0, Math.PI * 2); ctx.fill();
  }
}

// ---------------------------------------------------------------------------

class Pickup {
  constructor(kind, cx, footY) {
    this.kind = kind; // 'heart' | 'haste' | 'shield'
    this.w = 18; this.h = 18;
    this.x = cx - this.w / 2;
    this.baseY = footY - this.h - 6;
    this.y = this.baseY;
    this.removed = false;
    this.phase = Math.random() * 6;
  }

  update(dt, time) {
    this.y = this.baseY + Math.sin(time * 3 + this.phase) * 3;
  }

  apply(game) {
    const st = game.status;
    if (this.kind === 'heart') st.heal('player', Math.ceil(st.get('player').maxHealth * 0.25));
    if (this.kind === 'haste') st.addModifier('player', 'haste', 6);
    if (this.kind === 'shield') st.addModifier('player', 'shield', 15);
    this.removed = true;
    game.burst(this.x + 9, this.y + 9, Pickup.colors[this.kind], 12, 140);
    game.toast(Pickup.labels[this.kind]);
  }

  draw(ctx, time) {
    const cx = this.x + this.w / 2;
    const cy = this.y + this.h / 2;
    ctx.fillStyle = Pickup.glow[this.kind];
    ctx.beginPath(); ctx.arc(cx, cy, 13 + Math.sin(time * 4 + this.phase) * 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = Pickup.colors[this.kind];
    if (this.kind === 'heart') drawHeart(ctx, cx, cy, 9);
    else if (this.kind === 'haste') {
      ctx.beginPath();
      ctx.moveTo(cx + 2, cy - 9); ctx.lineTo(cx - 6, cy + 1); ctx.lineTo(cx, cy + 1);
      ctx.lineTo(cx - 2, cy + 9); ctx.lineTo(cx + 6, cy - 1); ctx.lineTo(cx, cy - 1); ctx.closePath(); ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(cx, cy - 9); ctx.lineTo(cx + 8, cy - 5); ctx.lineTo(cx + 6, cy + 5);
      ctx.lineTo(cx, cy + 9); ctx.lineTo(cx - 6, cy + 5); ctx.lineTo(cx - 8, cy - 5); ctx.closePath(); ctx.fill();
    }
  }
}
Pickup.colors = { heart: '#ff5d73', haste: '#ffd84a', shield: '#7fd6ff' };
Pickup.glow = { heart: 'rgba(255,93,115,0.18)', haste: 'rgba(255,216,74,0.18)', shield: 'rgba(127,214,255,0.18)' };
Pickup.labels = { heart: 'Health restored', haste: 'Haste for 6 s', shield: 'Shield blocks the next hit' };

// ---------------------------------------------------------------------------

class Particle {
  constructor(x, y, vx, vy, color, life, size, gravity = 900) {
    Object.assign(this, { x, y, vx, vy, color, life, maxLife: life, size, gravity });
  }
  update(dt) {
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.vy += this.gravity * dt;
    this.life -= dt;
  }
  draw(ctx) {
    ctx.globalAlpha = Math.max(0, this.life / this.maxLife);
    ctx.fillStyle = this.color;
    ctx.fillRect(this.x - this.size / 2, this.y - this.size / 2, this.size, this.size);
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------------------
// Small drawing helpers shared by entities and the HUD.

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawHeart(ctx, cx, cy, s) {
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.9);
  ctx.bezierCurveTo(cx - s * 1.4, cy - s * 0.1, cx - s * 0.6, cy - s * 1.1, cx, cy - s * 0.35);
  ctx.bezierCurveTo(cx + s * 0.6, cy - s * 1.1, cx + s * 1.4, cy - s * 0.1, cx, cy + s * 0.9);
  ctx.fill();
}

// A four-point sparkle, used for big stars and the portal.
function drawSparkle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
}
