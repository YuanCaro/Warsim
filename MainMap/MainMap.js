// =====================================================
// MainMap.js
// The map, the camera, and the main game loop.
// =====================================================

import { getSelected, getSpawnCount, getCurrentTab, getBrushSize, getSelectedTier, getBuildingCap } from "./Menu.js";
import { spawnUnit, units, eraseInCircle } from "../UnitStuff/Units.js";
import { TEAMS } from "../UnitStuff/Teams.js";
import { updateUnits } from "../UnitStuff/UnitBehavior.js";
import {
  TILE_SIZE, MAP_WIDTH, MAP_HEIGHT,
  drawTerrain, isPassable, paintLine, saveMapToBrowser,
  ejectFromImpassable, onMapChanged,
} from "./Terrain.js";
import { spawnBuilding } from "../UnitStuff/Buildings.js";


// ===== CONFIG: change numbers here, not in the code below =====
const CONFIG = {
  TILE_SIZE: TILE_SIZE,     // size of one square tile, in pixels (at zoom 1). Set in Terrain.js
  MAP_WIDTH: MAP_WIDTH,     // map width, in tiles. Set in Terrain.js
  MAP_HEIGHT: MAP_HEIGHT,   // map height, in tiles. Set in Terrain.js

  CAMERA_SPEED: 600,        // WASD speed, in screen pixels per second

  START_ZOOM: 1,            // 1 = normal size, 2 = twice as big
  MIN_ZOOM: 0.12,           // how far you can zoom out
  MAX_ZOOM: 3,              // how far you can zoom in
  ZOOM_STEP: 1.1,           // how much each scroll notch zooms (1.1 = 10%)

  // (Ground colors now live in TERRAIN_TYPES in Terrain.js)
  OUTSIDE_COLOR: "#1c2420", // what you see past the edge of the map

  HIT_FLASH_COLOR: "#ff0000", // what color a unit flashes when it gets hit
  OUTLINE_COLOR: "#000000",   // color of the border around every unit
  OUTLINE_WIDTH: 0.1,         // border thickness in map pixels (0 = no outline)

  SWING_TIME: 0.25,           // seconds a sword stays in its "swung" pose after an attack
  PROJECTILE_FLASH_TIME: 0.12, // seconds an arrow streak stays visible after an archer shoots

  SHOW_GRID: true,          // faint tile lines (so you can tell you are moving)
  GRID_COLOR: "rgba(0, 0, 0, 0.08)",
  GRID_MIN_TILE_PIXELS: 8,  // hides the grid when tiles get smaller than this on screen

  TIME_SCALES: [0.5, 1, 2, 5, 10],  // the speed buttons in the top bar. Edit this list to add or remove speeds.
  MAX_STEP_TIME: 0.05,      // biggest chunk of game time simulated in one step. Fast speeds are split
                            // into several steps of this size so units don't skip through each other.
  MAX_STEPS_PER_FRAME: 20,  // safety cap on those steps, so a slow computer can't freeze itself

  ERASER_COLOR: "#ff3030",  // color of the circle that shows where the eraser hits
};


// ===== SETUP =====
const canvas = document.getElementById("mainMap");
const ctx = canvas.getContext("2d");

// Total map size in pixels (at zoom 1)
const WORLD_WIDTH = CONFIG.MAP_WIDTH * CONFIG.TILE_SIZE;
const WORLD_HEIGHT = CONFIG.MAP_HEIGHT * CONFIG.TILE_SIZE;

// Camera = the top-left corner of what you are looking at, in MAP pixels
// (not screen pixels). Zoom = how many screen pixels one map pixel takes up.
const camera = { x: 0, y: 0 };
let zoom = CONFIG.START_ZOOM;

// Make the canvas match the window size
function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  clampCamera(); // re-check bounds, since the screen size changed
}

// Stops the camera from leaving the map.
// When zoomed in, less of the map fits on screen, so the visible area is
// canvas size divided by zoom.
function clampCamera() {
  const visibleWidth = canvas.width / zoom;
  const visibleHeight = canvas.height / zoom;
  camera.x = Math.max(0, Math.min(camera.x, WORLD_WIDTH - visibleWidth));
  camera.y = Math.max(0, Math.min(camera.y, WORLD_HEIGHT - visibleHeight));
}

window.addEventListener("resize", resizeCanvas);
resizeCanvas();

// Put the camera in the middle of the map at the start
camera.x = (WORLD_WIDTH - canvas.width / zoom) / 2;
camera.y = (WORLD_HEIGHT - canvas.height / zoom) / 2;
clampCamera();


// ===== INPUT: KEYBOARD (WASD) =====
// "keys" remembers which keys are currently held down.
// We use e.code (physical key position) so WASD works on any keyboard layout.
const keys = {};

window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;   // typing in a box, not playing
  keys[e.code] = true;
});

window.addEventListener("keyup", (e) => {
  keys[e.code] = false;
});

// If you alt-tab while holding a key, the "keyup" never fires and the camera
// would drift forever. Clearing everything when the window loses focus fixes that.
window.addEventListener("blur", () => {
  for (const k in keys) keys[k] = false;
});


// ===== PAUSE + CLOCK =====
let paused = false;      // true = game logic is frozen
let gameTime = 0;        // seconds of GAME time. Only counts while not paused.
let shownSecond = -1;    // last second written to the screen (avoids rewriting text every frame)

const pauseButton = document.getElementById("pauseButton");
const clockElement = document.getElementById("clock");

function togglePause() {
  paused = !paused;
  pauseButton.textContent = paused ? "Resume" : "Pause";
}

// Clicking the button
pauseButton.addEventListener("click", () => {
  togglePause();
  pauseButton.blur(); // otherwise pressing Space later would "click" the button AND toggle again
});

// Space bar hotkey
window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;   // typing in a box, not playing
  if (e.code === "Space" && !e.repeat) {              // !e.repeat = holding Space doesn't spam toggle
    e.preventDefault();                               // stops Space from scrolling the page
    togglePause();
  }
});

// Shows the clock as minutes:seconds, e.g. 2:05
function updateClock() {
  const totalSeconds = Math.floor(gameTime);
  if (totalSeconds === shownSecond) return; // same second as last time, nothing to do
  shownSecond = totalSeconds;

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  clockElement.textContent = minutes + ":" + seconds;
}


// ===== TIME SCALE (game speed) =====
// 1 = normal, 2 = twice as fast, 0.5 = slow motion.
// The buttons are made here and added to the top bar, so the HTML doesn't need to change.
let timeScale = 1;
const speedButtons = [];

for (const scale of CONFIG.TIME_SCALES) {
  const button = document.createElement("button");
  button.textContent = scale + "x";
  button.addEventListener("click", () => {
    setTimeScale(scale);
    button.blur();   // so pressing Space later doesn't re-click this button
  });
  document.getElementById("topBar").appendChild(button);
  speedButtons.push({ scale: scale, button: button });
}

function setTimeScale(scale) {
  timeScale = scale;
  for (const entry of speedButtons) {
    entry.button.classList.toggle("active", entry.scale === scale);   // outline the current speed
  }
}

setTimeScale(1);


// ===== INPUT: MOUSE =====
// What a click does depends on the open menu tab:
//   Units tab     -> places units
//   Buildings tab -> places a building
//   Map tab       -> paints terrain (hold and drag)
//   Erase tab     -> deletes units/buildings under the circle (hold and drag)
//   others        -> nothing

// Screen position -> map position (the reverse of what draw() does)
function screenToMap(screenX, screenY) {
  return { x: camera.x + screenX / zoom, y: camera.y + screenY / zoom };
}

// Where the mouse is right now, so the eraser circle can follow it
const mouse = { x: 0, y: 0, inside: false };

canvas.addEventListener("pointerleave", () => { mouse.inside = false; });

// --- Units and Buildings tabs: a left click places the selected thing ---
canvas.addEventListener("click", (e) => {
  if (document.activeElement) document.activeElement.blur();   // hands the keyboard back to the game
  const tab = getCurrentTab();
  if (tab === "Units" || tab === "Buildings") placeSelectedUnit(e.clientX, e.clientY);
});

// --- Map tab and Erase tab: press, drag, release ---
let painting = false;                    // true while the mouse button is held on the map (Map tab)
let erasing = false;                     // true while the mouse button is held on the map (Erase tab)
let lastPaint = { x: 0, y: 0 };          // where the last brush stamp went, in map pixels
let lastErase = { x: 0, y: 0 };          // where the last eraser stamp went, in map pixels

canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;            // left button only

  const tab = getCurrentTab();

  if (tab === "Map") {
    if (!getSelected("Map")) return;     // no terrain picked

    if (document.activeElement) document.activeElement.blur();
    canvas.setPointerCapture(e.pointerId); // keep getting mouse events even if you drag off the canvas

    painting = true;
    lastPaint = screenToMap(e.clientX, e.clientY);
    paintTo(lastPaint);                  // paints the spot you pressed on
  }

  if (tab === "Erase") {
    if (!getSelected("Erase")) return;   // no eraser mode picked

    if (document.activeElement) document.activeElement.blur();
    canvas.setPointerCapture(e.pointerId);

    erasing = true;
    lastErase = screenToMap(e.clientX, e.clientY);
    eraseTo(lastErase);                  // erases the spot you pressed on
  }
});

canvas.addEventListener("pointermove", (e) => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  mouse.inside = true;

  if (painting) paintTo(screenToMap(e.clientX, e.clientY));
  if (erasing)  eraseTo(screenToMap(e.clientX, e.clientY));
});

// Letting go ends the stroke. For painting, this is when the map gets auto-saved
// (once per stroke, not once per tile).
function endStroke() {
  if (painting) {
    painting = false;
    saveMapToBrowser();
  }
  erasing = false;
}
canvas.addEventListener("pointerup", endStroke);
canvas.addEventListener("pointercancel", endStroke);

// Paints a line from the last stamp to here, so fast drags don't leave gaps
function paintTo(point) {
  const terrain = getSelected("Map");
  if (!terrain) return;
  paintLine(lastPaint.x, lastPaint.y, point.x, point.y, terrain.id, getBrushSize());
  lastPaint = point;
}

// How big the eraser circle is, in map pixels (the size box counts tiles ACROSS, so half is the radius)
function eraserRadius() {
  return getBrushSize() * CONFIG.TILE_SIZE / 2;
}

// Erases along a line from the last stamp to here, so fast drags don't skip over units
function eraseTo(point) {
  const mode = getSelected("Erase");
  if (!mode) return;

  const radius = eraserRadius();
  const dx = point.x - lastErase.x;
  const dy = point.y - lastErase.y;
  const distance = Math.hypot(dx, dy);

  // One stamp every half-radius along the line (and at least every 4px)
  const stepSize = Math.max(radius / 2, 4);
  const steps = Math.max(1, Math.ceil(distance / stepSize));

  for (let i = 1; i <= steps; i++) {
    eraseInCircle(
      lastErase.x + dx * (i / steps),
      lastErase.y + dy * (i / steps),
      radius,
      mode.id
    );
  }

  lastErase = point;
}

// Whenever the map changes (painting, import, reset), shove units out of any
// mountain that just appeared under them.
onMapChanged(() => {
  for (const unit of units) ejectFromImpassable(unit);
});


// ===== PLACING THINGS =====
// What a click places depends on the open tab: Units places units, Buildings places a building.
// Needs a team selected on the left. Mountains are off limits.
function placeSelectedUnit(screenX, screenY) {
  const team = getSelected("Teams");
  if (!team) return;

  const { x: mapX, y: mapY } = screenToMap(screenX, screenY);

  // Ignore clicks outside the map
  if (mapX < 0 || mapY < 0 || mapX > WORLD_WIDTH || mapY > WORLD_HEIGHT) return;

  const tab = getCurrentTab();

  // --- Buildings tab: one building per click ---
  if (tab === "Buildings") {
    const buildingType = getSelected("Buildings");
    if (!buildingType) return;
    if (!isPassable(mapX, mapY)) return;   // can't build on a mountain

    spawnBuilding(buildingType.id, getSelectedTier(), team.id, mapX, mapY, getBuildingCap());
    return;
  }

  // --- Units tab: as many as the Spawn amount box says ---
  if (tab === "Units") {
    const unitType = getSelected("Units");
    if (!unitType) return;

    const count = getSpawnCount();

    // One unit goes exactly where you clicked
    if (count === 1) {
      if (!isPassable(mapX, mapY)) return;   // can't place on a mountain
      spawnUnit(unitType.id, team.id, mapX, mapY);
      return;
    }

    // Many units: scatter them evenly inside a circle around the click.
    // Radius grows with the count so big groups don't start as one stack.
    const spacing = unitType.size * 1.5;
    const radius = spacing * Math.sqrt(count / Math.PI);

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const distance = radius * Math.sqrt(Math.random());   // sqrt = even spread, not bunched in the middle

      // Keep every unit inside the map
      const x = Math.max(0, Math.min(mapX + Math.cos(angle) * distance, WORLD_WIDTH));
      const y = Math.max(0, Math.min(mapY + Math.sin(angle) * distance, WORLD_HEIGHT));

      if (!isPassable(x, y)) continue;   // this one landed on a mountain, skip it

      spawnUnit(unitType.id, team.id, x, y);
    }
  }
}


// ===== INPUT: SCROLL WHEEL ZOOM =====
// Zooms toward the mouse cursor, so the spot you are pointing at stays put.
canvas.addEventListener("wheel", (e) => {
  e.preventDefault(); // stops the page from scrolling/zooming like a normal webpage

  // Which map position is under the mouse BEFORE zooming
  const mapX = camera.x + e.clientX / zoom;
  const mapY = camera.y + e.clientY / zoom;

  // Scroll up = zoom in, scroll down = zoom out
  if (e.deltaY < 0) zoom *= CONFIG.ZOOM_STEP;
  else              zoom /= CONFIG.ZOOM_STEP;

  // Keep zoom between the min and max
  zoom = Math.max(CONFIG.MIN_ZOOM, Math.min(zoom, CONFIG.MAX_ZOOM));

  // Move the camera so that same map position is still under the mouse AFTER zooming
  camera.x = mapX - e.clientX / zoom;
  camera.y = mapY - e.clientY / zoom;
  clampCamera();
}, { passive: false }); // passive:false is required, otherwise preventDefault is ignored


// ===== DEBUG: press T to draw a line from every unit to its target =====
let showTargetLines = false;
window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.code === "KeyT") showTargetLines = !showTargetLines;
});


// ===== UPDATE: runs every frame, handles movement and logic =====
// dt = seconds since last frame. Multiplying speed by dt keeps movement the
// same speed on a 60 Hz screen and a 144 Hz screen.
function update(dt) {
  // --- Camera: always works, even while paused or sped up ---
  // Divide by zoom so WASD feels the same speed on screen at any zoom level
  const distance = (CONFIG.CAMERA_SPEED * dt) / zoom;

  if (keys["KeyW"]) camera.y -= distance;
  if (keys["KeyS"]) camera.y += distance;
  if (keys["KeyA"]) camera.x -= distance;
  if (keys["KeyD"]) camera.x += distance;

  clampCamera();

  // --- Game logic: frozen while paused, scaled by the speed buttons ---
  if (!paused) runGame(dt * timeScale);
}

// Runs the game for "gameDt" seconds of GAME time. A big chunk (fast speeds, or a
// laggy frame) is split into several small steps, because one huge step would let
// units teleport through each other.
function runGame(gameDt) {
  const steps = Math.min(
    CONFIG.MAX_STEPS_PER_FRAME,
    Math.max(1, Math.ceil(gameDt / CONFIG.MAX_STEP_TIME))
  );
  const stepTime = gameDt / steps;

  for (let i = 0; i < steps; i++) updateGame(stepTime);
}

// Everything that should stop when you pause goes in here.
function updateGame(dt) {
  gameTime += dt;
  updateClock();
  updateUnits(dt);
  keepUnitsOnMap();
}

// Stops units from walking off the edge of the map, or ending up inside a
// mountain (crowd pushing can shove a unit into one).
function keepUnitsOnMap() {
  for (const unit of units) {
    unit.x = Math.max(0, Math.min(unit.x, WORLD_WIDTH));
    unit.y = Math.max(0, Math.min(unit.y, WORLD_HEIGHT));
    ejectFromImpassable(unit);   // does nothing unless the unit is stuck in a mountain
  }
}


// ===== DRAW WEAPON =====
// Draws a tiny weapon on a unit, using plain rectangles. Which weapon comes from
// the unit's "weapon" stat in Units.js. No weapon = nothing drawn.
// Two poses, like keyframes: idle, and "just attacked".
function drawWeapon(unit, half) {
  const weapon = unit.type.weapon;
  if (!weapon) return;

  // Face the target. With no target, keep facing the same way as before.
  if (unit.target) unit.facing = unit.target.x >= unit.x ? 1 : -1;
  const face = unit.facing || 1;   // 1 = facing right, -1 = facing left

  // How long ago this unit last attacked (a unit that never attacked counts as "long ago")
  const sinceAttack = unit.type.attackTime - unit.attackTimer;

  // The weapon is held just outside the unit's side
  const holdX = unit.x + face * (half + 1);

  if (weapon === "sword") {
    if (sinceAttack < CONFIG.SWING_TIME) {
      // SWUNG pose: the sword points sideways at the enemy.
      // (A negative width draws leftward, which is how one line handles both directions.)
      ctx.fillStyle = "#4a2e0f";                                  // handle
      ctx.fillRect(holdX, unit.y - 1, face * 3, 2);
      ctx.fillStyle = "#c8ccd0";                                  // blade
      ctx.fillRect(holdX + face * 3, unit.y - 1, face * 8, 2);
    } else {
      // IDLE pose: the sword stands upright at the unit's side
      ctx.fillStyle = "#c8ccd0";                                  // blade
      ctx.fillRect(holdX - 1, unit.y - 8, 2, 8);
      ctx.fillStyle = "#4a2e0f";                                  // handle
      ctx.fillRect(holdX - 1, unit.y, 2, 3);
    }
  }

  if (weapon === "bow") {
    // The bow: a brown stick, with a thin light string behind it
    ctx.fillStyle = "#e8e0c8";                                    // string
    ctx.fillRect(holdX - face * 2 - 0.5, unit.y - 5, 1, 10);
    ctx.fillStyle = "#6b4a1f";                                    // wood
    ctx.fillRect(holdX - 1, unit.y - 5, 2, 10);

    // Just shot: a quick arrow streak from the archer to the target
    if (unit.target && sinceAttack < CONFIG.PROJECTILE_FLASH_TIME) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(unit.x, unit.y);
      ctx.lineTo(unit.target.x, unit.target.y);
      ctx.stroke();
    }
  }
}


// ===== DRAW BUILDING =====
// Buildings are plain rectangles with a few details: a team-colored roof,
// tier pips, a door (spawners), corner bows (towers), and a health bar once damaged.
function drawBuilding(unit, half, outline) {
  const size = unit.type.size;
  const left = unit.x - half;
  const top = unit.y - half;

  // 1. Outline: full-size dark square
  ctx.fillStyle = CONFIG.OUTLINE_COLOR;
  ctx.fillRect(left, top, size, size);

  // 2. Body (flashes when hit)
  ctx.fillStyle = unit.flashTimer > 0 ? CONFIG.HIT_FLASH_COLOR : unit.type.color;
  ctx.fillRect(left + outline, top + outline, size - outline * 2, size - outline * 2);

  // 3. Roof in the team color
  ctx.fillStyle = TEAMS[unit.team].color;
  ctx.fillRect(left + outline, top + outline, size - outline * 2, size * 0.3);

  // 4. Tier pips on the roof: one white dot per tier
  ctx.fillStyle = "#ffffff";
  for (let i = 0; i < unit.type.tier; i++) {
    ctx.fillRect(left + outline + 3 + i * 5, top + outline + 3, 3, 3);
  }

  // 5. Door on buildings that spawn units
  if (unit.type.spawns) {
    ctx.fillStyle = "#3a2a18";
    ctx.fillRect(unit.x - 4, top + size - outline - 10, 8, 10);
  }

  // 6. Bows at the four corners of buildings that shoot
  if (unit.type.weapons > 0) {
    ctx.fillStyle = "#6b4a1f";
    for (const cornerX of [-1, 1]) {
      for (const cornerY of [-1, 1]) {
        ctx.fillRect(unit.x + cornerX * half - 3, unit.y + cornerY * half - 3, 6, 6);
      }
    }
  }

  // 7. Arrow lines from a tower to whoever it just shot
  if (unit.shotTimer > 0) {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const target of unit.shotTargets) {
      ctx.moveTo(unit.x, unit.y);
      ctx.lineTo(target.x, target.y);
    }
    ctx.stroke();
  }

  // 8. Health bar above the building, only once it has taken damage
  if (unit.hp < unit.type.hp) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(left, top - 6, size, 4);
    ctx.fillStyle = "#5cb85c";
    ctx.fillRect(left + 1, top - 5, (size - 2) * (unit.hp / unit.type.hp), 2);
  }
}


// ===== DRAW UNITS =====
// camX/camY = the camera position draw() already worked out.
// Units are squares in their team color with a dark outline. Buildings go to drawBuilding.
function drawUnits(camX, camY) {
  // Edges of what is currently on screen, in map pixels
  const viewRight = camX + canvas.width / zoom;
  const viewBottom = camY + canvas.height / zoom;

  for (const unit of units) {
    const size = unit.type.size;
    const half = size / 2;

    // Skip units that are completely off screen
    if (unit.x + half < camX || unit.x - half > viewRight) continue;
    if (unit.y + half < camY || unit.y - half > viewBottom) continue;

    // The outline is drawn INSIDE the unit's size, so collision and attack
    // reach don't change. Capped so tiny units can't become all outline.
    const outline = Math.min(CONFIG.OUTLINE_WIDTH, half - 1);

    // Buildings have their own look
    if (unit.type.static) {
      drawBuilding(unit, half, outline);
      continue;
    }

    // 1. Full-size square in the outline color
    ctx.fillStyle = CONFIG.OUTLINE_COLOR;
    ctx.fillRect(unit.x - half, unit.y - half, size, size);

    // 2. Slightly smaller square on top in the team color (or the hit flash)
    ctx.fillStyle = unit.flashTimer > 0 ? CONFIG.HIT_FLASH_COLOR : TEAMS[unit.team].color;
    ctx.fillRect(unit.x - half + outline, unit.y - half + outline, size - outline * 2, size - outline * 2);

    drawWeapon(unit, half);
  }

  // Debug: lines from every unit to its target (toggle with T)
  if (showTargetLines) {
    ctx.lineWidth = 1 / zoom;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.5)";
    ctx.beginPath();
    for (const unit of units) {
      if (!unit.target) continue;
      ctx.moveTo(unit.x, unit.y);
      ctx.lineTo(unit.target.x, unit.target.y);
    }
    ctx.stroke();
  }
}


// ===== DRAW ERASER CIRCLE =====
// While the Erase tab is open, a red circle follows the mouse and shows what the eraser will hit.
function drawEraserCircle() {
  if (getCurrentTab() !== "Erase" || !mouse.inside) return;

  const point = screenToMap(mouse.x, mouse.y);

  ctx.strokeStyle = CONFIG.ERASER_COLOR;
  ctx.lineWidth = 2 / zoom;   // stays 2 screen pixels thick at any zoom
  ctx.beginPath();
  ctx.arc(point.x, point.y, eraserRadius(), 0, Math.PI * 2);
  ctx.stroke();
}


// ===== DRAW: runs every frame, paints everything on screen =====
function draw() {
  // Snap the camera to whole SCREEN pixels so lines stay sharp instead of blurry
  const camX = Math.round(camera.x * zoom) / zoom;
  const camY = Math.round(camera.y * zoom) / zoom;

  // 1. Fill the whole screen with the "outside the map" color (no zoom applied yet)
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = CONFIG.OUTSIDE_COLOR;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 2. From here on we draw in MAP coordinates. This one line handles all the
  //    zooming and scrolling: scale by zoom, shift by the camera position.
  ctx.setTransform(zoom, 0, 0, zoom, -camX * zoom, -camY * zoom);

  // 3. Draw the terrain (tile colors first, then the little decorations)
  drawTerrain(ctx, camX, camY, zoom, canvas.width, canvas.height);

  // 4. Draw the tile grid lines (only the ones currently on screen)
  const tile = CONFIG.TILE_SIZE;
  const tileOnScreen = tile * zoom;

  if (CONFIG.SHOW_GRID && tileOnScreen >= CONFIG.GRID_MIN_TILE_PIXELS) {
    // Which tile column/row is at the left/top edge of the screen
    const firstCol = Math.floor(camX / tile);
    const firstRow = Math.floor(camY / tile);

    // How many columns/rows fit on screen (+2 so there are no gaps at the edges)
    const colsOnScreen = Math.ceil(canvas.width / zoom / tile) + 2;
    const rowsOnScreen = Math.ceil(canvas.height / zoom / tile) + 2;

    // Only draw lines inside the map
    const lastCol = Math.min(firstCol + colsOnScreen, CONFIG.MAP_WIDTH);
    const lastRow = Math.min(firstRow + rowsOnScreen, CONFIG.MAP_HEIGHT);

    ctx.strokeStyle = CONFIG.GRID_COLOR;
    ctx.lineWidth = 1 / zoom; // keeps lines 1 screen pixel thick at any zoom
    ctx.beginPath();

    // Vertical lines
    for (let col = Math.max(firstCol, 0); col <= lastCol; col++) {
      ctx.moveTo(col * tile, 0);
      ctx.lineTo(col * tile, WORLD_HEIGHT);
    }

    // Horizontal lines
    for (let row = Math.max(firstRow, 0); row <= lastRow; row++) {
      ctx.moveTo(0, row * tile);
      ctx.lineTo(WORLD_WIDTH, row * tile);
    }

    ctx.stroke(); // one stroke for all lines is much faster than one per line
  }

  // 5. Draw the units on top
  drawUnits(camX, camY);

  // 6. Draw the eraser circle on top of everything (only while the Erase tab is open)
  drawEraserCircle();
}


// ===== MAIN LOOP =====
let lastTime = performance.now();

function gameLoop(now) {
  // Time since last frame, in seconds. Capped so that switching tabs and coming
  // back doesn't make the camera teleport.
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  update(dt);
  draw();

  requestAnimationFrame(gameLoop); // ask the browser to call us again next frame
}

requestAnimationFrame(gameLoop);