// ============================================================================
// status.js: central status table (JavaScript's Map is a hash map)
//
//   table: Map< entityId, {
//     health, maxHealth,
//     abilities: Map< name, { cooldown, remaining, charges, maxCharges } >,
//     modifiers: Map< name, { remaining, duration } >
//   }>
//
// The player and every enemy register here. Entities never store their own
// health; they ask the table. That keeps damage, cooldowns and timed effects
// (invulnerable, stunned, haste, shield...) in one place with one update().
// ============================================================================

class StatusManager {
  constructor() {
    this.table = new Map();
  }

  register(id, { maxHealth, abilities = {} }) {
    const entry = { id, health: maxHealth, maxHealth, abilities: new Map(), modifiers: new Map() };
    for (const [name, cfg] of Object.entries(abilities)) {
      const charges = cfg.charges ?? null;
      entry.abilities.set(name, { cooldown: cfg.cooldown, remaining: 0, charges, maxCharges: charges });
    }
    this.table.set(id, entry);
    return entry;
  }

  get(id) { return this.table.get(id); }
  has(id) { return this.table.has(id); }
  remove(id) { this.table.delete(id); }

  clearExcept(keepId) {
    for (const id of [...this.table.keys()]) if (id !== keepId) this.table.delete(id);
  }

  // ---- health ----
  isAlive(id) {
    const s = this.table.get(id);
    return !!s && s.health > 0;
  }

  // Returns true if damage was actually applied.
  damage(id, amount) {
    const s = this.table.get(id);
    if (!s || s.health <= 0) return false;
    if (s.modifiers.has('invulnerable')) return false;
    if (s.modifiers.has('shield')) {       // a shield absorbs one hit
      s.modifiers.delete('shield');
      this.addModifier(id, 'invulnerable', 0.8);
      return false;
    }
    s.health = Math.max(0, s.health - amount);
    return true;
  }

  heal(id, amount) {
    const s = this.table.get(id);
    if (s) s.health = Math.min(s.maxHealth, s.health + amount);
  }

  // ---- abilities ----
  canUse(id, ability) {
    const a = this.table.get(id)?.abilities.get(ability);
    return !!a && a.remaining <= 0 && (a.charges === null || a.charges > 0);
  }

  use(id, ability) {
    if (!this.canUse(id, ability)) return false;
    const a = this.table.get(id).abilities.get(ability);
    a.remaining = a.cooldown;
    if (a.charges !== null) a.charges--;
    return true;
  }

  // Put an ability on cooldown without spending a charge (e.g. after an animation).
  startCooldown(id, ability) {
    const a = this.table.get(id)?.abilities.get(ability);
    if (a) a.remaining = a.cooldown;
  }

  resetCharges(id, ability) {
    const a = this.table.get(id)?.abilities.get(ability);
    if (a && a.charges !== null) a.charges = a.maxCharges;
  }

  // 0 = ready, 1 = just used.
  cooldownFraction(id, ability) {
    const a = this.table.get(id)?.abilities.get(ability);
    if (!a || a.cooldown <= 0) return 0;
    return a.remaining / a.cooldown;
  }

  // ---- modifiers ----
  addModifier(id, name, duration) {
    const s = this.table.get(id);
    if (!s) return;
    const existing = s.modifiers.get(name);
    if (existing && existing.remaining > duration) return; // keep the longer one
    s.modifiers.set(name, { remaining: duration, duration });
  }

  hasModifier(id, name) {
    return !!this.table.get(id)?.modifiers.has(name);
  }

  removeModifier(id, name) {
    this.table.get(id)?.modifiers.delete(name);
  }

  speedMultiplier(id) {
    let m = 1;
    if (this.hasModifier(id, 'haste')) m *= 1.45;
    if (this.hasModifier(id, 'slowed')) m *= 0.6;
    return m;
  }

  // Tick every cooldown and timed modifier in the table.
  update(dt) {
    for (const s of this.table.values()) {
      for (const a of s.abilities.values()) {
        if (a.remaining > 0) a.remaining = Math.max(0, a.remaining - dt);
      }
      for (const [name, m] of s.modifiers) {
        m.remaining -= dt;
        if (m.remaining <= 0) s.modifiers.delete(name);
      }
    }
  }
}
