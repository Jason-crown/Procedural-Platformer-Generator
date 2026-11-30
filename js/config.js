// ============================================================================
// config.js: shared constants
// Plain (non-module) scripts are used on purpose so the game runs by simply
// opening index.html, with or without a local server.
// ============================================================================

const TILE_SIZE = 32;

// Tile IDs stored in every room's 2D array.
const Tile = Object.freeze({
  EMPTY: 0,
  SOLID: 1,
  PLATFORM: 2, // one-way: jump up through it, hold Down to drop through
  SPIKE: 3,
  PLASMA: 4,   // bottom of a trench: hurts and sends you back to safe ground
});

const isSolidTile = (t) => t === Tile.SOLID;
const isOneWayTile = (t) => t === Tile.PLATFORM;

// Player physics (pixels, seconds).
const PHYSICS = {
  gravity: 2200,
  maxFall: 900,
  runSpeed: 250,
  groundAccel: 2600,
  airAccel: 1600,
  jumpVelocity: 760,
  airJumpVelocity: 680,
  wallSlideSpeed: 150,
  wallJumpX: 300,
  wallJumpY: 700,
  wallJumpLock: 0.14,
  dashSpeed: 640,
  dashTime: 0.16,
  coyoteTime: 0.1,
  jumpBuffer: 0.12,
  pogoBounce: 600,
  attackTime: 0.12,
};

// Generation limits are derived from the physics above so every room is
// beatable with a single jump:
//   max jump height = v^2 / 2g = 760^2 / 4400 ≈ 131 px ≈ 4.1 tiles  -> step ≤ 3
//   air time (same height) = 2v / g ≈ 0.69 s; × 250 px/s ≈ 5.4 tiles -> gap ≤ 4
const GEN_LIMITS = {
  maxStep: 3,               // max height difference between walkable columns
  maxGap: 4,                // widest trench allowed without a stepping platform
  headroom: 3,              // empty tiles required above any ground surface
  minPlatformClearance: 3,  // platform must sit at least this far above ground
  maxSpikeRun: 2,           // longest allowed row of consecutive spikes
  doorHeight: 4,            // side doors are this many tiles tall
  shaftWidth: 4,            // drop shafts between stacked rooms
  edgeZone: 3,              // columns next to a side wall stay at door height
};

// Difficulty presets scale the enemies, not the Viking (health and sword
// strength have their own sliders).
const DIFFICULTY = {
  easy:   { enemyCount: 0.7, enemySpeed: 0.85, cooldown: 1.3,  damage: 0.7 },
  normal: { enemyCount: 1.0, enemySpeed: 1.0,  cooldown: 1.0,  damage: 1.0 },
  hard:   { enemyCount: 1.35, enemySpeed: 1.2, cooldown: 0.75, damage: 1.4 },
};

const ENEMY_TYPES = ['pixie', 'wallhugger', 'lightspike', 'sentry', 'ram'];

const DEFAULT_SETTINGS = {
  seed: 'valhalla-1',
  mapCols: 4,
  mapRows: 3,
  roomWidth: 24,
  roomHeight: 16,
  roughness: 0.5,
  trenchFrequency: 0.35,
  platformDensity: 0.5,
  spikeFrequency: 0.3,
  bonusRooms: true,
  playerHealth: 100,
  playerStrength: 10,
  enemyDensity: 0.5,
  difficulty: 'normal',
  enemyTypes: [...ENEMY_TYPES],
  colorMode: 'random',
  fillColor: '#a6a3d9',
  strokeColor: '#d4c4a8',
  postProcess: true,
  debug: false,
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
