// ============================================================================
// rng.js: seeded pseudo-random number generator (mulberry32)
// The same seed string always produces the same sequence, so a seed fully
// describes a level. Levels use "<seed>#<levelNumber>" so each one differs.
// ============================================================================

class RNG {
  constructor(seed) {
    this.state = RNG.hashString(String(seed));
  }

  // Turns any string into a 32-bit integer seed.
  static hashString(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }

  // Float in [0, 1).
  next() {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min, max) {
    return min + (max - min) * this.next();
  }

  // Integer in [min, max] (inclusive).
  int(min, max) {
    return Math.floor(this.range(min, max + 1));
  }

  chance(p) {
    return this.next() < p;
  }

  pick(arr) {
    return arr[Math.floor(this.next() * arr.length)];
  }

  // entries: [[item, weight], ...]
  weighted(entries) {
    const total = entries.reduce((sum, e) => sum + e[1], 0);
    let r = this.next() * total;
    for (const [item, weight] of entries) {
      r -= weight;
      if (r < 0) return item;
    }
    return entries[entries.length - 1][0];
  }
}

function randomSeedString() {
  const words = ['asgard', 'bifrost', 'comet', 'drakkar', 'ember', 'fjord', 'galaxy', 'helm',
    'ion', 'jotun', 'kraken', 'loki', 'meteor', 'nebula', 'odin', 'pulsar', 'quasar', 'rune',
    'saga', 'thor', 'ullr', 'valhalla', 'warp', 'ymir'];
  const w = words[Math.floor(Math.random() * words.length)];
  return `${w}-${Math.floor(Math.random() * 9000 + 1000)}`;
}
