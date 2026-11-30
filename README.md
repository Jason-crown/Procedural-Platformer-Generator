# Galactic Viking

A procedurally generated platformer for the browser, written in plain HTML,
CSS and JavaScript. You play a sword-swinging Viking racing through space
caverns to an exit portal. Every map is built from a seed, and the levels
never run out.

- **Procedural maps from settings.** A map is a grid of rooms with a path that
  snakes left, right and down to the portal. Map size, room size, terrain
  roughness, trenches, platforms, spikes, enemies and colours are all
  adjustable. A seed plus a level number fully describes a map.
- **Rooms as 2D tile arrays, repaired after creation.** Each room is generated
  quickly and loosely, then fixed by eight repair passes so every layout is
  consistent and beatable.
- **Inheritance-based enemies and a status hash map.** Five enemy types share
  one `Enemy` base class. A `Map` tracks health, ability cooldowns and timed
  modifiers for every entity, the Viking included.

Also: sword attacks in four directions, a pogo down-strike, dash, air jump and
wall jump, pickups, optional bonus rooms, a minimap, a run timer with best
times per seed, sound effects and a debug view.

No build step, no dependencies, no image files (all art is drawn in code).

## Running it

Pick any one:

1. **Double-click `index.html`.** The scripts are classic (non-module) scripts,
   so the game works straight from disk.
2. **Live Server.** Open this folder in VS Code, accept the recommended
   extension, right-click `index.html`, then *Open with Live Server*.
3. **Debugger.** Press `F5` in VS Code and pick Chrome or Edge.

The game fills the browser window and switches to true fullscreen when you
press Play (browsers only allow fullscreen after a click or key press). The
**Settings** button slides in the controls, generator settings and the live
status table; opening it pauses the game. The canvas renders at the screen's
real resolution, so it stays sharp at any size.

Add `?seed=anything` to the URL to load a specific seed. The game object is
exposed as `vikingGame` in the browser console, so you can inspect it there
(try `vikingGame.status.table`).

## Controls

| Key | Action |
| --- | --- |
| A / D or ← / → | Move |
| Space | Jump. Press again in the air to air-jump, or next to a wall to wall-jump |
| F / K | Sword. Hold W/↑ to strike up, S/↓ in the air to strike down |
| Q / P | Dash (invulnerable while dashing) |
| S / ↓ | Drop through platforms |
| Esc | Pause |
| R | Retry the level |
| N | New random seed |
| M | Mute |
| B | Debug view: room grid, door sides, repair counts, hitboxes |

The down-strike bounces you off enemies, spikes and plasma bolts. Plasma
trenches cost health and send you back to the last safe ground you stood on.
Doors off the main path can lead to bonus rooms with loot.

## How it's built

```
index.html        page, overlays (title, pause, win, RIP) and settings panel
css/style.css     page styling
js/config.js      tile IDs, physics, generation limits, difficulty presets
js/rng.js         seeded random number generator (mulberry32)
js/room.js        Room (2D tile array), RoomGenerator, 8 repair passes
js/level.js       room-grid path, bonus rooms, stitching, palette, stars
js/status.js      StatusManager: the Map-based status table
js/entities.js    Entity physics, the Viking, PlasmaBolt, Pickup, Particle
js/enemies.js     Enemy base class + Pixie, WallHugger, LightSpike, StarSentry, CometRam
js/sound.js       SoundBoard: plays the sound effects
js/game.js        input, fixed-timestep loop, combat, hazards, HUD, rendering
js/main.js        connects the page to the game
assets/sounds/    sword-swing, dash, enemy-hit, player-hurt, level-clear,
                  enemy-shatter, enemy-grunt, spike-break (.mp3)
tools/reachability-test.js   generates levels and checks each one is beatable
```

### Seeds and the room grid

`RNG` turns any string into a deterministic number stream. Level *N* of seed
*S* is generated from `"S#N"`. `Level.makePath` starts in a random room on the
top row and walks: sideways in one direction until it chooses (or is forced)
to go down, then picks a new direction on the next row. It never revisits a
room, and it ends when it tries to go down from the bottom row. That room gets
the exit portal. Rooms beside the path may become optional bonus rooms behind
a side door. Every other cell stays solid rock.

Rooms connect through fixed points so neighbours always line up: side doors
are 4 tiles tall with their floor on row `H - 4`, and a drop shaft in the
middle of a room's floor matches a hole in the ceiling of the room below.

### Rooms as 2D arrays

A `Room` is `tiles[y][x]` holding `EMPTY`, `SOLID`, `PLATFORM` (one-way),
`SPIKE` or `PLASMA`. A room starts as solid rock. The generator builds a
ground heightmap with plasma trenches, carves the room out of the rock, opens
its doors and shafts, then adds stalactites, platforms, spikes, enemy spawn
requests and pickups. All of this is deliberately careless.

### Post-creation modification

`RoomGenerator.postProcess()` then fixes the finished room, in order:

1. **Step heights.** No wall between walkable columns may be taller than a
   jump (3 tiles, or 2 across a gap). Columns next to doors are pinned to door
   height. Everything else only ever gets raised, so the pass converges.
   Raising a column also clears headroom above it, so a column can never be
   sealed shut.
2. **Headroom.** Clears any solid tile within 3 tiles above the ground, and
   more next to a step up (you have to rise above the higher ground first).
   Over a trench it measures from the higher edge, so a jump arc is never
   blocked.
3. **Platforms.** Removes platforms too low to walk under, with no room to
   stand on, or only 1 tile long.
4. **Wide trenches.** Trenches wider than 4 tiles get evenly spaced 2-tile
   stepping platforms. Drop shafts are left open.
5. **Spikes.** Spikes must be supported and sit on flat ground (so they can
   always be jumped over). They're removed from doorways, trench edges,
   landing zones and the spawn and exit, and runs longer than 2 are broken up.
6. **Openings.** Door corridors and drop shafts are cleared of anything that
   would plug them.
7. **Landing zones.** Under a hole in the ceiling there's always solid,
   spike-free ground (unless the room's own shaft continues straight down).
8. **Orphans.** Removes floating single blocks left by earlier passes.

Enemy spawns are resolved last and filtered for fairness. The limits come from
the Viking's physics in `config.js` (jump height = v²/2g ≈ 4.1 tiles).

**Does it work?** A test harness generated 1,500 levels with random seeds, map
sizes, room sizes and terrain settings, then searched each one for a route
from spawn to portal using only single jumps (no air jump, no wall jump).
With repairs on, all 1,500 were beatable. With repairs off, only 510 (34%)
were. Run it yourself with `node tools/reachability-test.js` (set `N=1500`
for more levels).

Untick *Repair rooms after generation* to see raw rooms, and turn on the debug
view (B) to see each room's repair counts.

### Enemies

```
Entity
  └── Enemy              status registration, physics, stun, knockback,
       │                 hit flash, health bar, draw pipeline
       ├── Pixie         flies, hovers, homes in when it sees you
       ├── WallHugger    crawls along floors, walls and ceilings
       ├── LightSpike    buried; erupts when you come close
       ├── StarSentry    turret that fires plasma bolts on sight
       └── CometRam      winds up, charges, stuns itself on walls
```

Subclasses override `think()` (behaviour) and `drawBody()` (looks), plus two
hooks where they differ: `canBeHit()` (Light Spike is immune while buried) and
`isHarmful()` (it's only dangerous while erupted). `EnemyRegistry` (a `Map`
from type name to class) lets the generator work purely with names.

The Wall Hugger moves cell to cell along the tile grid. It keeps `g`, the
direction of the surface it clings to, and `t`, the direction it travels. A
wall ahead is a concave corner, so it climbs: `g' = t, t' = -g`. No floor
ahead is a convex corner, so it wraps around: `g' = -t, t' = g`. Those two
rules are enough for it to circle any shape.

### The status table

`StatusManager.table` is a `Map<entityId, status>`. Each status holds
`health`, `maxHealth`, an `abilities` map (cooldown, remaining time, charges)
and a `modifiers` map (timed effects such as `invulnerable`, `stunned`,
`haste`, `shield`, `windup`, `exposed`, `charging`). Entities never store
their own health. One `update(dt)` ticks every cooldown and effect. The side
panel shows the live table, nearest entities first.

## Ideas for extending it

- Add a sixth enemy: subclass `Enemy`, override `think()` and `drawBody()`,
  add a static `drawIcon()`, register it in `EnemyRegistry`, and add a
  checkbox for it in `index.html`.
- Add a room template (a vertical shaft room, a boss arena) in
  `RoomGenerator.generate`.
- Add a repair pass: write a method that edits `room.tiles`, return how many
  tiles it changed, and call it from `postProcess()`.
- Touch controls for phones (the page fits a phone screen, but you still need
  a keyboard to play).
#   P r o c e d u r a l - P l a t f o r m e r - G e n e r a t o r  
 