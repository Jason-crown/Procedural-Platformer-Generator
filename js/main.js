// ============================================================================
// main.js: connects the page (settings panel, overlays, buttons) to the game
// ============================================================================

(() => {
  const $ = (id) => document.getElementById(id);
  const canvas = $('game');
  const sound = new SoundBoard();
  const game = new Game(canvas, sound);
  window.vikingGame = game; // handy for poking at the status table from the console

  // [element id, settings key, output formatter]
  const RANGES = [
    ['mapCols', 'mapCols', (v) => v],
    ['mapRows', 'mapRows', (v) => v],
    ['roomWidth', 'roomWidth', (v) => v],
    ['roomHeight', 'roomHeight', (v) => v],
    ['roughness', 'roughness', pct],
    ['trenches', 'trenchFrequency', pct],
    ['platforms', 'platformDensity', pct],
    ['spikes', 'spikeFrequency', pct],
    ['playerHealth', 'playerHealth', (v) => v],
    ['playerStrength', 'playerStrength', (v) => v],
    ['enemyDensity', 'enemyDensity', pct],
  ];
  const CHECKS = [['bonusRooms', 'bonusRooms'], ['postProcess', 'postProcess'], ['debug', 'debug']];
  const SELECTS = [['difficulty', 'difficulty'], ['colorMode', 'colorMode']];
  const COLORS = [['fillColor', 'fillColor'], ['strokeColor', 'strokeColor']];
  function pct(v) { return `${Math.round(v * 100)}%`; }

  const enemyBoxes = [...document.querySelectorAll('input[name="enemy"]')];

  function readSettings() {
    const s = { ...DEFAULT_SETTINGS };
    s.seed = $('seed').value.trim() || randomSeedString();
    $('seed').value = s.seed;
    for (const [id, key] of RANGES) s[key] = Number($(id).value);
    for (const [id, key] of CHECKS) s[key] = $(id).checked;
    for (const [id, key] of SELECTS) s[key] = $(id).value;
    for (const [id, key] of COLORS) s[key] = $(id).value;
    s.enemyTypes = enemyBoxes.filter((b) => b.checked).map((b) => b.value);
    return s;
  }

  function writeSettings(s) {
    $('seed').value = s.seed;
    for (const [id, key] of RANGES) $(id).value = s[key];
    for (const [id, key] of CHECKS) $(id).checked = s[key];
    for (const [id, key] of SELECTS) $(id).value = s[key];
    for (const [id, key] of COLORS) $(id).value = s[key];
    for (const b of enemyBoxes) b.checked = s.enemyTypes.includes(b.value);
    updateOutputs();
  }

  function updateOutputs() {
    for (const [id, , fmt] of RANGES) {
      document.querySelector(`output[for="${id}"]`).textContent = fmt(Number($(id).value));
    }
    const custom = $('colorMode').value === 'custom';
    $('fillColor').disabled = !custom;
    $('strokeColor').disabled = !custom;
  }

  // Rebuild from level 1 with the current settings. Stay on the title screen
  // if the player hasn't pressed Play yet.
  function build() {
    game.start(readSettings(), game.state === 'title' || game.state === 'idle');
    if (!panelOpen()) canvas.focus(); // don't yank focus out of the settings panel
  }

  function newSeed() {
    $('seed').value = randomSeedString();
    build();
  }

  function toggleSound() {
    sound.enabled = !sound.enabled;
    const b = $('btn-sound');
    b.setAttribute('aria-pressed', String(sound.enabled));
    b.textContent = sound.enabled ? 'Sound on' : 'Sound off';
    b.title = `Sound ${sound.enabled ? 'on' : 'off'} (M)`;
  }

  for (const [id] of RANGES) {
    $(id).addEventListener('input', updateOutputs);
    $(id).addEventListener('change', build);
  }
  for (const el of [$('difficulty'), $('colorMode'), $('fillColor'), $('strokeColor'), $('bonusRooms'), $('postProcess'), ...enemyBoxes]) {
    el.addEventListener('change', () => { updateOutputs(); build(); });
  }
  $('debug').addEventListener('change', () => { game.settings.debug = $('debug').checked; canvas.focus(); });
  $('seed').addEventListener('keydown', (e) => { if (e.key === 'Enter') build(); });
  $('btn-generate').addEventListener('click', build);
  $('btn-random').addEventListener('click', newSeed);
  $('btn-sound').addEventListener('click', toggleSound);
  canvas.addEventListener('pointerdown', () => canvas.focus());

  // ---------------------------------------------------------------------------
  // Fullscreen. Browsers only allow it in response to a click or key press, so
  // the page fills the window on load and goes truly fullscreen on Play.
  const canFullscreen = !!document.documentElement.requestFullscreen;
  function enterFullscreen() {
    if (canFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
  }
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else enterFullscreen();
    canvas.focus();
  }
  if (!canFullscreen) $('btn-fullscreen').hidden = true;
  $('btn-fullscreen').addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', () => {
    const on = !!document.fullscreenElement;
    $('btn-fullscreen').textContent = on ? 'Exit fullscreen' : 'Fullscreen';
    // Esc leaves fullscreen before the game sees it, so pause here instead.
    if (!on && game.state === 'playing') game.togglePause();
  });
  window.addEventListener('keydown', (e) => {
    if ((e.code === 'Space' || e.code === 'Enter') && game.state === 'title' && e.target.tagName !== 'INPUT') enterFullscreen();
  });

  // Settings panel. Opening it pauses a game in progress.
  function panelOpen() { return document.body.classList.contains('panel-open'); }
  function setPanel(open) {
    document.body.classList.toggle('panel-open', open);
    $('btn-settings').setAttribute('aria-expanded', String(open));
    if (open && game.state === 'playing') game.togglePause();
    if (open) $('btn-close-panel').focus();
    else canvas.focus();
  }
  $('btn-settings').addEventListener('click', () => setPanel(!panelOpen()));
  $('btn-close-panel').addEventListener('click', () => setPanel(false));
  window.addEventListener('keydown', (e) => { if (e.code === 'Escape' && panelOpen()) setPanel(false); });

  // Overlay buttons
  const focusGame = () => canvas.focus();
  $('btn-play').addEventListener('click', () => { enterFullscreen(); game.play(); focusGame(); });
  $('btn-resume').addEventListener('click', () => { game.togglePause(); focusGame(); });
  $('btn-next').addEventListener('click', () => { game.nextLevel(); focusGame(); });
  $('btn-replay').addEventListener('click', () => { game.restartLevel(); focusGame(); });
  $('btn-retry').addEventListener('click', () => { game.restartLevel(); focusGame(); });
  $('btn-newseed').addEventListener('click', () => { newSeed(); });

  const overlays = { title: $('ov-title'), paused: $('ov-pause'), cleared: $('ov-cleared'), dead: $('ov-dead') };
  game.onState = (state, info) => {
    for (const [name, el] of Object.entries(overlays)) el.hidden = name !== state;
    if (state === 'cleared') {
      const t = formatTime(info.time);
      const b = info.best === null ? null : formatTime(info.best);
      $('cleared-sub').textContent = `Level ${info.level} cleared.` + (info.newBest && info.previousBest !== null ? ' New best time!' : '');
      $('res-time').textContent = t.main + t.frac;
      $('res-best').textContent = b ? b.main + b.frac : '—';
      $('res-kills').textContent = `${info.kills} of ${info.total}`;
      $('res-score').textContent = String(info.score);
    }
    if (state === 'dead') {
      $('dead-sub').textContent = `You fell on level ${info.level} with ${info.score} points.`;
    }
  };

  game.onNewSeed = newSeed;
  game.onMuteToggle = toggleSound;
  game.onDebugToggle = (on) => { $('debug').checked = on; };
  game.onStats = renderStats;

  // ---------------------------------------------------------------------------
  // Side panel rendering
  // ---------------------------------------------------------------------------
  const FIX_LABELS = [
    ['steps', 'Steps cut to jump height'],
    ['headroom', 'Ceiling tiles cleared for headroom'],
    ['platforms', 'Unusable platform tiles removed'],
    ['bridges', 'Stepping platforms added to trenches'],
    ['spikes', 'Unfair spikes removed'],
    ['doors', 'Door and shaft tiles cleared'],
    ['landing', 'Landing zones made safe'],
    ['orphans', 'Floating stray blocks removed'],
    ['spawns', 'Enemy spawns rejected'],
  ];

  function renderStats(data) {
    $('map-summary').textContent =
      `Level ${data.level}: ${data.mapCols} × ${data.mapRows} rooms, path of ${data.pathLength}` +
      (data.bonus ? ` plus ${data.bonus} bonus` : '') + `, ${data.width} × ${data.height} tiles.`;

    $('fixes').innerHTML = FIX_LABELS
      .map(([k, label]) => `<div><dt>${label}</dt><dd>${data.fixes[k]}</dd></div>`)
      .join('');

    $('table-summary').textContent =
      `${data.tableSize} entries (Viking + ${data.tableSize - 1} enemies). Nearest shown first.`;

    $('status-rows').innerHTML = data.rows.slice(0, 12).map((r) => {
      const hpPct = (r.health / r.maxHealth) * 100;
      const abilities = r.abilities.length
        ? r.abilities.map((a) => `<span class="${a.ready ? 'ready' : 'cooling'}">${camel(a.name)} ${a.ready ? 'ready' : a.remaining > 0 ? a.remaining.toFixed(1) + 's' : 'used'}</span>`).join('')
        : '<span class="muted">none</span>';
      const mods = r.modifiers.length
        ? r.modifiers.map((m) => `<span class="mod">${m.name} ${m.remaining.toFixed(1)}s</span>`).join('')
        : '<span class="muted">none</span>';
      const kind = r.id.split('-')[0];
      return `<tr class="${r.id === 'player' ? 'is-player' : ''}">
        <td><i class="sw ${kind}"></i>${r.id === 'player' ? 'viking' : r.id}</td>
        <td><div class="hp"><i style="width:${hpPct}%"></i></div>${r.health}/${r.maxHealth}</td>
        <td class="tags">${abilities}</td>
        <td class="tags">${mods}</td>
      </tr>`;
    }).join('');
  }

  function camel(name) {
    return name.replace(/([A-Z])/g, ' $1').toLowerCase();
  }

  // ---------------------------------------------------------------------------
  // Start on the title screen. ?seed=... in the URL overrides the default seed.
  const urlSeed = new URLSearchParams(location.search).get('seed');
  writeSettings({ ...DEFAULT_SETTINGS, seed: urlSeed || DEFAULT_SETTINGS.seed });
  game.start(readSettings(), true);
})();
