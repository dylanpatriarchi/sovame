// Game boot: renderer and scene, staged loading, the modes (title, playing,
// paused), settings and the main loop. What the player does in the world
// lives in interactions.js.
import * as THREE from 'three';
import { Post } from './gfx/post.js';
import { PlanarMirror, markMirrored } from './gfx/reflection.js';
import { installSoftShadows } from './gfx/shadows.js';
import { SnowDust } from './gfx/particles.js';
import { Pacer } from './gfx/pacer.js';
import { Cockpits } from './world/cockpit.js';
import { World } from './world/index.js';
import { Environment } from './environment.js';
import { Player } from './player.js';
import { Sound } from './audio.js';
import { UI } from './ui.js';
import { Smoke } from './smoke.js';
import { Driving } from './driving.js';
import { readSave, writeSave, clearSave } from './save.js';
import { Interactions } from './interactions.js';
import { Errands } from './errands.js';
import { GameMap } from './map.js';
import { loadSettings, saveSettings, resolveQuality, loadPace, savePace } from './settings.js';
import { PLAYER, TIME_PRESETS } from './config.js';
import { clamp } from './util.js';
import { lampUniforms } from './gfx/lamps.js';
import { padDistance, SEA_Y } from './world/land.js';
import { coastX } from './world/routes.js';

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

const GROUND = /^(land-(near|far|ice|water)|streets|yard-lanes|sidewalks|footpaths|ploughed-snow|out-of-town-roads)$/;
/** Pixels per CSS pixel at most: the cost of a frame is almost all pixels. */
const DENSITY = { high: 1.5, medium: 1.2, low: 1 };

async function boot() {
  const canvas = document.getElementById('scene');
  const settings = loadSettings();
  let quality = resolveQuality(settings.quality);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    // the scene is multisampled in its own HDR target, not on the canvas
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, DENSITY[quality]));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = quality !== 'low';
  installSoftShadows(renderer);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.08, 1500);
  camera.position.set(2.4, 1.9, 44);

  // the frame: mirror, scene, occlusion and haze, bloom, grade
  const post = new Post({ renderer, scene, camera });
  const mirror = new PlanarMirror({ renderer, scene });
  // accumulate renderer.info across all composer passes (smoke test reads it)
  renderer.info.autoReset = false;

  const sound = new Sound({ volume: settings.volume });
  const state = { mode: 'loading', elapsed: 0, introT: 0, transitioning: false, smoking: false };

  const ui = new UI({
    settings,
    sound,
    onChange: (key, value) => applySetting(key, value),
    onStart: () => enterWorld(),
    onResume: () => resume(),
    onQuit: () => toTitle(),
  });

  /* --------------------------------------------------- build */

  ui.setProgress(0.04, 'Sky and light');
  await nextFrame();

  const world = new World({ season: settings.season, quality });
  scene.add(world.group);

  await world.build((fraction, label) => ui.setProgress(0.08 + fraction * 0.62, label));

  const env = new Environment({
    scene,
    renderer,
    world,
    time: settings.time,
    season: settings.season,
    snow: settings.snow,
    quality,
  });
  ui.setProgress(0.78, 'Wind, snow and street lamps');
  await nextFrame();

  const player = new Player({ camera, world, domElement: canvas, settings });

  const smoke = new Smoke({ scene, camera, world, env, sound });
  const driving = new Driving({ camera, world, player, sound, env });
  const actions = new Interactions({ world, player, ui, sound, smoke, driving, state, env });
  const errands = new Errands({ scene, camera, world, player, ui, sound, state, driving, actions });
  const map = new GameMap({ world, camera, errands });
  actions.map = map;
  player.setFootprintStyle('snow', settings.season);
  ui.setProgress(0.94, 'Final touches');
  await nextFrame();

  const dust = new SnowDust(scene);
  const cockpits = new Cockpits({ renderer, scene, world });
  player.onStep = (surface, speed) => {
    sound.step(surface, speed);
    if (!world.inside) dust.step(player.position.x, player.position.y, player.position.z, player.yaw, surface, speed);
    player.setFootprintStyle(surface, settings.season);
  };
  player.onJump = () => sound.jump();
  player.onLand = (impact) => {
    sound.land(impact);
    if (!world.inside) dust.land(player.position.x, player.position.y, player.position.z, impact);
  };
  player.onLockChange = (locked) => {
    if (!locked && state.mode === 'playing') pause();
  };

  ui.setProgress(1, 'Ready');
  ui.hideLoading();
  ui.showScreen('start');
  state.mode = 'title';

  /* --------------------------------------------------- state */

  function applySetting(key, value, live) {
    if (key === 'time') {
      env.setTime(value);
    } else if (key === 'snow') {
      env.setSnowAmount(value);
    } else if (key === 'volume') {
      sound.setVolume(value);
    } else if (key === 'sensitivity') {
      player.setSensitivity(value);
    } else if (key === 'invertY') {
      player.invertY = value;
    } else if (key === 'quality') {
      quality = resolveQuality(value);
      applyQuality();
    }
    if (!live) saveSettings({ ...settings });
    updateStatus();
  }

  // only the scene's own target changes size: reallocating the rest as well
  // is a hitch of its own
  const pacer = new Pacer((scale) => {
    post.rescale(scale);
    env.setPointScale(scale);
    savePace(quality, scale);
  });

  function applyQuality() {
    renderer.shadowMap.enabled = quality !== 'low';
    env.setQuality(quality);
    pacer.reset();
    pacer.scale = loadPace(quality);
    post.scale = pacer.scale;
    env.setPointScale(pacer.scale);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, DENSITY[quality]));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    post.dense = renderer.getPixelRatio() > 1;
    resizeTargets();
  }

  function resizeTargets() {
    post.resize(quality);
    const { x, y } = renderer.getDrawingBufferSize(new THREE.Vector2());
    mirror.resize(x, y, quality);
  }

  /** Hands the sun, the headlights and the look of the hour to the frame. */
  function lightFrame() {
    const air = post.airUniforms;
    const look = env.look;
    const outside = 1 - env.indoor;
    air.uSunDir.value.copy(env.sunDir);
    air.uSunLight.value.copy(env.cur.sunColor).multiplyScalar(env.sun.intensity * look.air * outside);
    air.tShadow.value = env.sun.shadow.map?.depthTexture ?? null;
    air.uShadowMat.value.copy(env.sun.shadow.matrix);
    air.uShadowOn.value = air.tShadow.value ? env.sun.shadow.intensity : 0;
    const beam = world.carBeam;
    air.uBeamPos.value.copy(beam.light.position);
    air.uBeamDir.value.copy(beam.target.position).sub(beam.light.position).normalize();
    air.uBeamLight.value.copy(beam.light.color).multiplyScalar(beam.light.intensity * 0.00042 * outside);
    lampUniforms.uLampLight.value.multiplyScalar(0.034);
    post.composite.material.uniforms.uSkyTint.value.copy(env.cur.hemiSky).multiplyScalar(0.8);
    const g = post.grade.material.uniforms;
    g.uShadowTone.value.fromArray(look.grade.shadow);
    g.uLightTone.value.fromArray(look.grade.light);
    g.uLook.value.set(look.grade.contrast, look.grade.saturation, look.grade.vignette);
  }

  /** Which level shines underfoot here: the streets, or the bay. */
  function mirrorLevel() {
    const { x, z } = camera.position;
    const inTown = padDistance(x, z) < 12;
    if (inTown) return 0.02;
    return x > coastX(z) - 90 ? SEA_Y : null;
  }

  /* --------------------------------------------------- the saved game */

  const round = (v) => Math.round(v * 100) / 100;
  const berth = (v) => [round(v.x), round(v.z), round(v.heading)];

  /** Everything needed to put the game back the way it was left. */
  function snapshot() {
    const seat = state.smoking ? smoke.active?.stand : null;
    return {
      player: { x: round(seat?.x ?? player.position.x), z: round(seat?.z ?? player.position.z), yaw: round(player.yaw), pitch: round(player.pitch) },
      room: world.inside ? { id: world.inside.id, door: world.doors.indexOf(actions.lastDoor) } : null,
      driving: driving.active ? { boat: !!driving.car.boat, id: driving.car.id } : null,
      cars: world.cars.map(berth),
      boats: world.boats.map(berth),
      minutes: Math.round(env.minutes),
      radio: { ...actions.radioSets },
      errands: errands.snapshot(),
    };
  }

  function saveGame() {
    if (state.started) writeSave(snapshot());
  }

  function restore(save) {
    save.cars?.forEach(([x, z, heading], i) => {
      const car = world.cars[i];
      if (!car) return;
      Object.assign(car, { x, z, heading, vx: 0, vz: 0, speed: 0, y: world.heightAt(x, z) });
      car.updateCollider();
      car.sync();
    });
    save.boats?.forEach(([x, z, heading], i) => {
      const boat = world.boats[i];
      if (boat?.afloat(x, z, heading)) Object.assign(boat, { x, z, heading, speed: 0 });
    });
    if (save.minutes !== undefined) env.setClock(save.minutes);
    else if (save.time) env.setTime(save.time);
    Object.assign(actions.radioSets, save.radio ?? {});
    errands.restore(save.errands);
    const door = save.room ? world.doors[save.room.door] : null;
    if (door?.inside) actions.enterRoomNow(door);
    const p = save.player;
    player.teleport(p.x, p.z, p.yaw);
    player.pitch = p.pitch ?? 0;
    const vehicle = save.driving ? (save.driving.boat ? world.boats : world.cars)[save.driving.id] : null;
    if (vehicle) driving.enter(vehicle);
  }

  setInterval(() => state.mode === 'playing' && saveGame(), 8000);
  window.addEventListener('pagehide', saveGame);
  window.addEventListener('beforeunload', saveGame);
  document.addEventListener('visibilitychange', () => document.hidden && saveGame());
  // a saved game changes what the title offers
  const startBtn = document.getElementById('btn-start');
  const newBtn = document.getElementById('btn-new');
  const offerSave = () => {
    const has = !!readSave();
    startBtn.textContent = has ? 'Continue' : 'Enter the district';
    newBtn.classList.toggle('hidden', !has);
  };
  newBtn.addEventListener('click', () => {
    state.started = false;
    clearSave();
    location.reload();
  });
  offerSave();

  function enterWorld() {
    actions.leaveCarNow();
    actions.leaveRoomNow();
    state.mode = 'playing';
    sound.init();
    sound.resume();
    const save = readSave();
    player.teleport(PLAYER.spawn.x, PLAYER.spawn.z, PLAYER.spawnYaw);
    if (save) {
      try {
        restore(save);
      } catch (error) {
        console.warn('saved game could not be restored', error);
        clearSave();
      }
    }
    state.started = true;
    player.enabled = true;
    ui.showScreen('none');
    ui.el.hints?.classList.remove('fade');
    setTimeout(() => ui.el.hints?.classList.add('fade'), 18000);
    sound.init();
    sound.resume();
    player.requestLock();
  }

  function pause() {
    state.mode = 'paused';
    map.toggle(false);
    player.enabled = false;
    ui.showScreen('pause');
  }

  function resume() {
    state.mode = 'playing';
    player.enabled = !state.smoking && !state.fishing;
    ui.showScreen('none');
    sound.resume();
    player.requestLock();
  }

  function toTitle() {
    saveGame();
    state.started = false;
    offerSave();
    if (state.smoking) actions.endSmoke(false);
    errands.stopFishing();
    map.toggle(false);
    actions.leaveCarNow();
    actions.leaveRoomNow();
    state.mode = 'title';
    state.introT = 0;
    player.enabled = false;
    player.releaseLock();
    ui.showScreen('start');
    ui.setZone(null);
  }

  /* --------------------------------------------------- HUD */

  let zoneTimer = 0;
  let statusTimer = 0;
  let lastSprint = false;

  function updateStatus() {
    ui.setStatus({
      clock: env.clock,
      temp: env.temperature,
    });
  }

  function updateZone() {
    const zone = world.zoneAt(player.position.x, player.position.z);
    ui.setZone(zone ? zone.name : null, zone ? zone.sub : null);
  }

  /* --------------------------------------------------- events */

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    resizeTargets();
    smoke.onResize();
  });

  window.addEventListener('keydown', (event) => {
    if (state.mode === 'playing') {
      actions.onKey(event);
      if (event.code === 'Escape') {
        // the browser exits pointer lock: the pause comes from onLockChange
        pause();
        player.releaseLock();
      }
    }
    if (event.code === 'Enter' && state.mode === 'title') enterWorld();
  });

  // retry pointer lock if the browser refused it (happens right after Esc)
  let lockRetry = 0;
  document.addEventListener('pointerlockerror', () => {
    if (state.mode !== 'playing' || lockRetry > 2) return;
    lockRetry++;
    setTimeout(() => {
      if (state.mode === 'playing') player.requestLock();
    }, 1300);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.mode === 'playing') {
      pause();
      player.releaseLock();
    }
  });

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    ui.fatal(new Error('WebGL context lost. Reload the page.'));
  });

  // click on the scene: re-acquires pointer lock during play
  canvas.addEventListener('click', () => {
    if (state.mode === 'playing' && !player.locked) player.requestLock();
  });

  markMirrored(world, scene);
  // the ground is costly to shade and mostly hidden: draw what stands on it first
  for (const o of world.group.children) if (GROUND.test(o.name)) o.renderOrder = 10;
  applyQuality();
  updateStatus();

  // handy for inspecting the scene from the browser console
  window.__game = { post, mirror, dust, cockpits, pacer, save: saveGame, renderer, scene, camera, world, env, player, settings, state, sound, smoke, driving, errands, map, actions, radioSets: actions.radioSets };

  /* --------------------------------------------------- loop */

  let last = performance.now();

  function frame(now) {
    requestAnimationFrame(frame);
    renderer.info.reset();
    const dt = Math.min(0.05, (now - last) / 1000);
    if (state.mode === 'playing' && !document.hidden) pacer.frame(now - last);
    last = now;
    state.elapsed += dt;

    if (state.mode === 'title') {
      // slow dolly along the avenue while the menu is open
      state.introT += dt;
      const t = clamp(state.introT, 0, 46);
      const z = 46 - t * 0.62;
      camera.position.set(Math.sin(t * 0.09) * 3.4 - 1.2, 1.86 + Math.sin(t * 0.23) * 0.05, z);
      camera.rotation.set(0, 0, 0);
      camera.rotateY(Math.PI + Math.sin(t * 0.07) * 0.12);
      camera.rotateX(-0.015 + Math.sin(t * 0.11) * 0.012);
      camera.fov = 62;
      camera.updateProjectionMatrix();
    } else if (state.mode === 'playing') {
      if (driving.active) {
        driving.update(dt, player.enabled ? player.keys : {});
        if (!driving.car.boat) dust.wheels(driving.car, world.surfaceAt(driving.car.x, driving.car.z), dt);
      } else {
        player.update(dt);
        if (!world.inside && !state.smoking) dust.breathe(dt, camera, player.sprinting ? 1 : clamp(player.speed / 8, 0, 1));
      }
      if (smoke.update(dt, state.elapsed)) actions.endSmoke();
      errands.update(dt, state.elapsed);
      map.update(dt, state.elapsed);
    } else if (driving.active) {
      // paused behind the wheel: idle the engine
      sound.engineUpdate(0, 0);
    }

    env.running = state.mode === 'playing';
    env.update(dt, state.elapsed, camera);
    world.update(dt, state.elapsed, camera);
    sound.updateWind(env.wind.gust);
    sound.update(dt, state.elapsed, camera.position, actions.updateRadio(camera.position));

    if (state.mode === 'playing') {
      zoneTimer += dt;
      statusTimer += dt;
      if (zoneTimer > 0.4) {
        zoneTimer = 0;
        updateZone();
      }
      if (statusTimer > 0.5) {
        statusTimer = 0;
        updateStatus();
      }
      actions.updatePrompt();
      if (player.sprinting !== lastSprint) {
        lastSprint = player.sprinting;
        ui.setSprinting(lastSprint);
      }
    }

    draw(dt);
  }

  /** Every pass of one frame. */
  function draw(dt) {
    dust.update(dt, { camera, wind: env.wind, tint: env.airTint, height: post.sceneRT.height });
    lightFrame();
    camera.updateMatrixWorld();
    const level = mirrorLevel();
    mirror.render(camera, level ?? 0, level === null || env.indoor > 0.5 ? 0 : 1, env.frame % 2 === 1);
    cockpits.update(dt, driving.car, { env, radioOn: actions.radioSets.car, lamps: world.lamps, snow: env.snowFactor, time: state.elapsed }, quality === 'high' && !driving.chase);
    post.render(dt);
  }

  /** Draws everything there is once, seen or not, while the loading screen is
   * still up: shaders compile and textures upload here, not mid-step. */
  function warmUp() {
    const cabins = cockpits.warm(quality === 'high');
    // a thumbnail compiles the same shaders and costs no pixels
    post.dense = renderer.getPixelRatio() > 1;
    post.scale = 1;
    renderer.setPixelRatio(0.05);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    resizeTargets();
    const was = [];
    scene.traverse((o) => {
      if (!o.isMesh && !o.isPoints && !o.isLine && !o.isSprite && !o.isGroup) return;
      // showing a hidden light would compile everything for the wrong lights
      if (o.isGroup && !o.visible && o.getObjectsByProperty('isLight', true).length) return;
      was.push([o, o.visible, o.frustumCulled]);
      o.visible = true;
      o.frustumCulled = false;
    });
    for (let i = 0; i < 2; i++) {
      env.update(0.016, 0, camera);
      if (i === 0) env.sun.shadow.needsUpdate = true;
      draw(0.016);
    }
    for (const [o, visible, culled] of was) {
      o.visible = visible;
      o.frustumCulled = culled;
    }
    cabins();
    applyQuality();
  }
  warmUp();
  last = performance.now();
  requestAnimationFrame(frame);
}

boot().catch((error) => {
  console.error(error);
  const el = document.getElementById('fatal');
  const loading = document.getElementById('loading');
  loading?.classList.add('hidden');
  if (el) {
    el.classList.remove('hidden');
    el.innerHTML = `<h2 style="letter-spacing:.24em;text-transform:uppercase">Error</h2>
      <p>The district could not be started.</p>
      <pre style="white-space:pre-wrap;color:#8ea3b0">${String(error?.stack ?? error)}</pre>`;
  }
});
