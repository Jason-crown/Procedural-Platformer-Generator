// ============================================================================
// sound.js: sound effects, played with plain <audio>
// elements so they also work when index.html is opened straight from disk.
// ============================================================================

class SoundBoard {
  constructor(basePath = 'assets/sounds/') {
    this.base = basePath;
    this.files = {
      slash: 'sword-swing.mp3',
      dash: 'dash.mp3',
      hit: 'enemy-hit.mp3',
      hurt: 'player-hurt.mp3',
      clear: 'level-clear.mp3',
      shatter: 'enemy-shatter.mp3',
      grunt: 'enemy-grunt.mp3',
      spikeBreak: 'spike-break.mp3',
    };
    this.enabled = true;
    this.cache = new Map();
    this.lastPlayed = new Map();
  }

  play(name, volume = 0.5) {
    if (!this.enabled || !this.files[name]) return;
    const now = performance.now();
    if (now - (this.lastPlayed.get(name) || 0) < 60) return; // no machine-gun stacking
    this.lastPlayed.set(name, now);
    try {
      let src = this.cache.get(name);
      if (!src) {
        src = new Audio(this.base + this.files[name]);
        src.preload = 'auto';
        this.cache.set(name, src);
      }
      const node = src.cloneNode();
      node.volume = volume;
      const p = node.play();
      if (p && p.catch) p.catch(() => {}); // autoplay blocked before first input: ignore
    } catch (e) {
      /* audio unavailable: the game works silently */
    }
  }
}
