// =====================================================
// Terrain.js
// Everything about the ground:
//   1. TERRAIN_TYPES: what each kind of terrain IS (color, speed, passable?)
//   2. The tile grid: which terrain every tile has
//   3. Painting, movement rules, drawing (with decorations)
//   4. Saving: auto-save to the browser + export/import to a file
//   (The random map generator itself lives in MapGen.js)
// Other files just import what they need from here.
// =====================================================

import { generateMap } from "./MapGen.js";


// ===== MAP SIZE =====
// These live here (not in MainMap.js) so this file doesn't have to import
// MainMap.js, which would be a circular import. MainMap.js reads them from here.
export const TILE_SIZE = 32;
export const MAP_WIDTH = 500;
export const MAP_HEIGHT = 300;


// ===== SETTINGS: tweak these =====
const TERRAIN_SETTINGS = {
  SAVE_KEY: "warsim.map.v1",
  DECOR_MIN_TILE_PIXELS: 12,
  PAINT_STEP: 0.5,
};


// ===== DECORATION CACHE =====
// Decorations are cached per chunk so their paths are not rebuilt every frame.
const DECOR_CHUNK_SIZE = 32;
const DECOR_CHUNKS_WIDE = Math.ceil(MAP_WIDTH / DECOR_CHUNK_SIZE);
const decorationCache = new Map();

function invalidateDecorationChunk(col, row) {
  const chunkX = Math.floor(col / DECOR_CHUNK_SIZE);
  const chunkY = Math.floor(row / DECOR_CHUNK_SIZE);
  decorationCache.delete(chunkY * DECOR_CHUNKS_WIDE + chunkX);
}

function clearDecorationCache() {
  decorationCache.clear();
}


// ===== TERRAIN TYPES: add a new terrain by adding one entry =====
// color       = what the tile looks like
// speed       = movement multiplier (1 = normal, 0.5 = half speed)
// passable    = false means units can't walk in
// note        = tooltip text in the menu
// decor       = little decorations drawn on top (they are NOT saved, they are
//               worked out from the tile's position, so they never flicker):
//     density = how crowded it is (0.13 = about 1 decoration per 2 tiles).
//               Each tile is split into 4 small cells with at most one decoration
//               per cell, placed at a random spot inside it, so things end up
//               evenly spread instead of piled on top of each other.
//     kinds   = which ones can show up (names from DECOR_DRAWERS below)
//
// KEEP GRASS FIRST. Tiles are stored as numbers (0 = first entry), and a new
// map starts filled with 0, so grass has to be the first one.
export const TERRAIN_TYPES = {
  grass: {
    id: "grass", name: "Grass", color: "#9bd17a",
    speed: 1, passable: true, note: "Normal speed",
    decor: { density: 0.09, kinds: ["tuft", "tuft", "flower"] },
  },
  sand: {
    id: "sand", name: "Sand", color: "#e3d49a",
    speed: 0.85, passable: true, note: "Slows movement by 15%",
    decor: { density: 0.07, kinds: ["pebble"] },
  },
  forest: {
    id: "forest", name: "Forest", color: "#3d7a3a",
    speed: 0.9, passable: true, note: "Slows movement by 10%",
    decor: { density: 0.24, kinds: ["tree"] },
  },
  hills: {
    id: "hills", name: "Hills", color: "#b9bdc2",
    speed: 0.75, passable: true, note: "Slows movement by 25%",
    decor: { density: 0.08, kinds: ["rock"] },
  },
  water: {
    id: "water", name: "Water", color: "#2c6a9e",
    speed: 0.5, passable: true, note: "Slows movement by 50%",
    decor: { density: 0.075, kinds: ["ripple"] },
  },
  mountain: {
    id: "mountain", name: "Mountain", color: "#6b7076",
    speed: 1, passable: false, note: "Impassable",
    decor: { density: 0.05, kinds: ["peak"] },
  },
};

const TERRAIN_LIST = Object.values(TERRAIN_TYPES);
const TERRAIN_INDEX = new Map(TERRAIN_LIST.map((t, i) => [t.id, i]));


// ===== THE TILE GRID =====
// One number per tile (the terrain's index in TERRAIN_LIST). 0 = grass.
// Tile (col, row) lives at tiles[row * MAP_WIDTH + col].
const tiles = new Uint8Array(MAP_WIDTH * MAP_HEIGHT);

// Other files can ask to be told when the map changes (MainMap.js uses this
// to shove units out of a mountain that just got painted under them).
const changeListeners = [];

export function onMapChanged(listener) {
  changeListeners.push(listener);
}

function notifyMapChanged() {
  for (const listener of changeListeners) listener();
}


// ===== LOOKUPS: what is under this spot? =====
// x, y are MAP pixels (same as unit.x / unit.y).
function tileIndexAt(x, y) {
  const col = Math.max(0, Math.min(Math.floor(x / TILE_SIZE), MAP_WIDTH - 1));
  const row = Math.max(0, Math.min(Math.floor(y / TILE_SIZE), MAP_HEIGHT - 1));
  return row * MAP_WIDTH + col;
}

export function getTerrainAt(x, y) {
  return TERRAIN_LIST[tiles[tileIndexAt(x, y)]];
}

export function isPassable(x, y) {
  return getTerrainAt(x, y).passable;
}

export function speedMultiplierAt(x, y) {
  return getTerrainAt(x, y).speed;
}


// ===== MOVING UNITS =====
// Moves a unit by (dx, dy), but never into an impassable tile.
// Blocked head-on? It slides along the wall instead, at full walking speed.
// Sets unit.blocked = true when something got in the way (UnitBehavior uses
// that to know the unit WAS trying to walk, it just couldn't).
export function moveUnitBy(unit, dx, dy) {
  if (isPassable(unit.x + dx, unit.y + dy)) {
    unit.x += dx;
    unit.y += dy;
    return;
  }

  unit.blocked = true;

  // Try sliding along each axis, using the whole step length.
  const length = Math.hypot(dx, dy);
  const canX = Math.abs(dx) > 0.0001 &&
    isPassable(unit.x + Math.sign(dx) * length, unit.y);
  const canY = Math.abs(dy) > 0.0001 &&
    isPassable(unit.x, unit.y + Math.sign(dy) * length);

  // If both work, slide along the axis it was mostly heading in.
  if (canX && (!canY || Math.abs(dx) >= Math.abs(dy))) {
    unit.x += Math.sign(dx) * length;
  } else if (canY) {
    unit.y += Math.sign(dy) * length;
  }
}

// A unit standing inside a mountain (one got painted on it, or collision shoved
// it in) gets moved to the nearest walkable tile. Searches outward ring by ring.
export function ejectFromImpassable(unit) {
  if (isPassable(unit.x, unit.y)) return;

  const col0 = Math.max(0, Math.min(Math.floor(unit.x / TILE_SIZE), MAP_WIDTH - 1));
  const row0 = Math.max(0, Math.min(Math.floor(unit.y / TILE_SIZE), MAP_HEIGHT - 1));
  const biggest = Math.max(MAP_WIDTH, MAP_HEIGHT);

  for (let k = 1; k < biggest; k++) {
    let bestX = null;
    let bestY = null;
    let bestDist = Infinity;

    for (let dr = -k; dr <= k; dr++) {
      // Top and bottom rows of the ring: every tile.
      // Rows in between: just the two ends.
      const step = Math.abs(dr) === k ? 1 : 2 * k;

      for (let dc = -k; dc <= k; dc += step) {
        const col = col0 + dc;
        const row = row0 + dr;

        if (col < 0 || row < 0 || col >= MAP_WIDTH || row >= MAP_HEIGHT) continue;
        if (!TERRAIN_LIST[tiles[row * MAP_WIDTH + col]].passable) continue;

        const cx = (col + 0.5) * TILE_SIZE;
        const cy = (row + 0.5) * TILE_SIZE;
        const dist = (cx - unit.x) * (cx - unit.x) + (cy - unit.y) * (cy - unit.y);

        if (dist < bestDist) {
          bestDist = dist;
          bestX = cx;
          bestY = cy;
        }
      }
    }

    if (bestX !== null) {
      unit.x = bestX;
      unit.y = bestY;
      return;
    }
  }
}


// ===== PAINTING =====
function setTile(col, row, terrainIndex) {
  if (col < 0 || row < 0 || col >= MAP_WIDTH || row >= MAP_HEIGHT) return;

  const index = row * MAP_WIDTH + col;

  // Don't invalidate the cache if the tile hasn't actually changed.
  if (tiles[index] === terrainIndex) return;

  tiles[index] = terrainIndex;
  invalidateDecorationChunk(col, row);
}

// One "stamp" of the brush. px, py are in TILE units (can be fractions).
// Brush size 1 = just the tile under the cursor. Bigger = a circle that wide.
function stampBrush(px, py, terrainIndex, brushSize) {
  if (brushSize <= 1) {
    setTile(Math.floor(px), Math.floor(py), terrainIndex);
    return;
  }

  const radius = brushSize / 2;
  const minCol = Math.floor(px - radius);
  const maxCol = Math.floor(px + radius);
  const minRow = Math.floor(py - radius);
  const maxRow = Math.floor(py + radius);

  for (let row = minRow; row <= maxRow; row++) {
    for (let col = minCol; col <= maxCol; col++) {
      const dx = col + 0.5 - px;
      const dy = row + 0.5 - py;

      if (dx * dx + dy * dy <= radius * radius) {
        setTile(col, row, terrainIndex);
      }
    }
  }
}

// Paints a line of brush stamps from one map position to another, so a fast
// mouse drag doesn't leave gaps. Positions are in MAP pixels.
export function paintLine(x1, y1, x2, y2, terrainId, brushSize) {
  const terrainIndex = TERRAIN_INDEX.get(terrainId);
  if (terrainIndex === undefined) return;

  const startX = x1 / TILE_SIZE;
  const startY = y1 / TILE_SIZE;
  const endX = x2 / TILE_SIZE;
  const endY = y2 / TILE_SIZE;

  const distance = Math.hypot(endX - startX, endY - startY);
  const steps = Math.max(1, Math.ceil(distance / TERRAIN_SETTINGS.PAINT_STEP));

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;

    stampBrush(
      startX + (endX - startX) * t,
      startY + (endY - startY) * t,
      terrainIndex,
      brushSize
    );
  }

  notifyMapChanged();
}

export function resetMap() {
  tiles.fill(0);
  clearDecorationCache();
  saveMapToBrowser();
  notifyMapChanged();
}

// Replaces the whole map with a random one (see MapGen.js).
// No seed given = pick a random one. Returns the seed that was used, so you
// can write it down: the same seed always makes the same map.
export function generateNewMap(seed) {
  if (seed === undefined || !Number.isFinite(seed)) {
    seed = Math.floor(Math.random() * 2147483647);
  }

  seed = seed | 0;

  // MapGen wants to know which number means which terrain:
  // { grass: 0, sand: 1, ... }
  const terrainNumbers = {};
  for (const [id, index] of TERRAIN_INDEX) {
    terrainNumbers[id] = index;
  }

  tiles.set(generateMap(MAP_WIDTH, MAP_HEIGHT, seed, terrainNumbers));

  // The entire map changed, so every cached decoration chunk is stale.
  clearDecorationCache();

  saveMapToBrowser();
  notifyMapChanged();

  return seed;
}


// ===== SAVING =====
// The map is written as a small object:
//   palette = the terrain NAMES used ("grass", "water"...)
//   runs    = [paletteNumber, howMany, paletteNumber, howMany, ...]
// Runs (like "1000 grass in a row") keep the file tiny. Because tiles are stored
// by NAME, adding or reordering terrains later won't scramble old maps.
function mapToData() {
  const runs = [];
  let i = 0;

  while (i < tiles.length) {
    let j = i;

    while (j < tiles.length && tiles[j] === tiles[i]) {
      j++;
    }

    runs.push(tiles[i], j - i);
    i = j;
  }

  return {
    game: "warsim-map",
    version: 1,
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    palette: TERRAIN_LIST.map((t) => t.id),
    runs: runs,
  };
}

// Checks the data and, only if it is fine, loads it into the map.
// Returns null on success, or a short problem description on failure.
// The real map is untouched unless everything checks out.
function applyMapData(data) {
  if (!data || data.game !== "warsim-map") {
    return "this isn't a War Sim map file";
  }

  if (data.width !== MAP_WIDTH || data.height !== MAP_HEIGHT) {
    return "map size is " + data.width + "x" + data.height +
      " but this game needs " + MAP_WIDTH + "x" + MAP_HEIGHT;
  }

  if (
    !Array.isArray(data.palette) ||
    !Array.isArray(data.runs) ||
    data.runs.length % 2 !== 0
  ) {
    return "the file looks damaged";
  }

  const fresh = new Uint8Array(tiles.length);
  let position = 0;

  for (let i = 0; i < data.runs.length; i += 2) {
    const paletteNumber = data.runs[i];
    const count = data.runs[i + 1];

    if (!Number.isInteger(paletteNumber) || !Number.isInteger(count)) {
      return "the file looks damaged";
    }

    if (
      paletteNumber < 0 ||
      paletteNumber >= data.palette.length ||
      count < 0
    ) {
      return "the file looks damaged";
    }

    if (position + count > tiles.length) {
      return "the file has too many tiles";
    }

    // A terrain this game doesn't know (maybe you removed it) becomes grass.
    const index = TERRAIN_INDEX.get(data.palette[paletteNumber]) ?? 0;
    fresh.fill(index, position, position + count);
    position += count;
  }

  if (position !== tiles.length) {
    return "the file has too few tiles";
  }

  tiles.set(fresh);
  clearDecorationCache();

  return null;
}

// --- Browser auto-save ---
export function saveMapToBrowser() {
  try {
    localStorage.setItem(
      TERRAIN_SETTINGS.SAVE_KEY,
      JSON.stringify(mapToData())
    );
  } catch (error) {
    console.warn("Could not auto-save the map: " + error.message);
  }
}

// Loads the saved map. If there isn't one (first visit, or the save can't be used,
// like after changing the map size), a random map is generated and saved instead.
function loadMapFromBrowser() {
  try {
    const text = localStorage.getItem(TERRAIN_SETTINGS.SAVE_KEY);

    if (text) {
      const problem = applyMapData(JSON.parse(text));

      if (!problem) return;

      console.warn("Ignored the saved map: " + problem);
    }
  } catch (error) {
    console.warn("Could not load the saved map: " + error.message);
  }

  generateNewMap();
}

loadMapFromBrowser();

// --- Export / import a file ---
export function exportMapFile() {
  const blob = new Blob(
    [JSON.stringify(mapToData())],
    { type: "application/json" }
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "warsim-map.json";

  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Returns { ok: true/false, message: "..." } so the menu can show what happened.
export async function importMapFile(file) {
  try {
    const data = JSON.parse(await file.text());
    const problem = applyMapData(data);

    if (problem) {
      return { ok: false, message: "Import failed: " + problem };
    }

    saveMapToBrowser();
    notifyMapChanged();

    return { ok: true, message: "Map imported" };
  } catch (error) {
    return {
      ok: false,
      message: "Import failed: couldn't read that file as a map"
    };
  }
}


// ===== DECORATIONS =====
let decorationsVisible = true;

export function getDecorationsVisible() {
  return decorationsVisible;
}

export function setDecorationsVisible(value) {
  decorationsVisible = value;
}

// A fixed "random" number from 0 to 1 for a tile. Same tile + same salt = same
// number every time, so decorations stay put without being saved anywhere.
function hash(col, row, salt) {
  let h =
    Math.imul(col, 374761393) ^
    Math.imul(row, 668265263) ^
    Math.imul(salt, 1274126177);

  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;

  return (h >>> 0) / 4294967296;
}

// Each one adds a tiny thing at (x, y) in map pixels. v = a 0-1 number for variety.
// They don't draw anything themselves. They add shapes to a "batch" with add(layer, color),
// and drawTerrain draws each batch in ONE go. Layer 0 is drawn first and layer 1 on
// top of it, so details like snow caps and flower centers land on their base shape.
const DECOR_DRAWERS = {
  tuft(add, x, y) {
    const p = add(0, "#6fae4f");
    p.rect(x - 1, y - 2, 1, 3);
    p.rect(x, y - 3, 1, 4);
    p.rect(x + 1, y - 2, 1, 3);
  },

  flower(add, x, y, v) {
    add(0, v < 0.33 ? "#ffffff" : v < 0.66 ? "#f7e04b" : "#f08fc0")
      .rect(x - 1.5, y - 1.5, 3, 3);
    add(1, "#d97a00").rect(x - 0.5, y - 0.5, 1, 1);
  },

  pebble(add, x, y, v) {
    add(0, v < 0.5 ? "#b79f66" : "#d6c389").rect(x, y, 2, 1.5);
  },

  rock(add, x, y, v) {
    const size = 3 + v * 2;

    add(0, "#7d838a").rect(
      x - size / 2,
      y - size / 3,
      size,
      size * 0.6
    );

    add(1, "#a3a9b0").rect(
      x - size / 2,
      y - size / 3,
      size,
      1
    );
  },

  tree(add, x, y, v) {
    const height = 9 + v * 4;
    const halfWidth = height * 0.5;

    add(0, "#5a3a1c").rect(x - 0.75, y, 1.5, 2.5);

    const canopy = add(1, "#1b4a22");
    canopy.moveTo(x, y - height);
    canopy.lineTo(x + halfWidth, y);
    canopy.lineTo(x - halfWidth, y);
    canopy.closePath();
  },

  ripple(add, x, y) {
    const p = add(0, "rgba(255, 255, 255, 0.3)");
    p.rect(x - 3, y, 6, 1);
    p.rect(x - 1, y + 2.5, 4, 1);
  },

  peak(add, x, y, v) {
    const height = 8 + v * 6;
    const halfWidth = height * 0.7;

    const rock = add(0, "#454a50");
    rock.moveTo(x, y - height);
    rock.lineTo(x + halfWidth, y);
    rock.lineTo(x - halfWidth, y);
    rock.closePath();

    const snow = add(1, "#e8ecef");
    snow.moveTo(x, y - height);
    snow.lineTo(x + halfWidth * 0.3, y - height * 0.7);
    snow.lineTo(x - halfWidth * 0.3, y - height * 0.7);
    snow.closePath();
  },
};


// ===== DRAWING THE TERRAIN =====
// MainMap.js calls this every frame, AFTER it set up the camera/zoom transform,
// so everything here is drawn in MAP pixels. camX/camY = camera position,
// screenW/screenH = canvas size in screen pixels.
export function drawTerrain(ctx, camX, camY, zoom, screenW, screenH) {
  const size = TILE_SIZE;

  // Only the tiles that are on screen.
  const firstCol = Math.max(0, Math.floor(camX / size));
  const firstRow = Math.max(0, Math.floor(camY / size));
  const lastCol = Math.min(
    MAP_WIDTH - 1,
    Math.floor((camX + screenW / zoom) / size)
  );
  const lastRow = Math.min(
    MAP_HEIGHT - 1,
    Math.floor((camY + screenH / zoom) / size)
  );

  // --- Colors ---
  // Neighbors with the same terrain get merged into one wide rectangle (way fewer
  // draw calls). Each rectangle is also a hair bigger than its tile (1 screen pixel),
  // which hides the thin gaps that otherwise show up between tiles at some zoom levels.
  const bleed = 1 / zoom;
  const worldWidth = MAP_WIDTH * size;
  const worldHeight = MAP_HEIGHT * size;

  for (let row = firstRow; row <= lastRow; row++) {
    let col = firstCol;

    while (col <= lastCol) {
      const index = tiles[row * MAP_WIDTH + col];

      let end = col;
      while (
        end + 1 <= lastCol &&
        tiles[row * MAP_WIDTH + end + 1] === index
      ) {
        end++;
      }

      const x = col * size;
      const y = row * size;

      ctx.fillStyle = TERRAIN_LIST[index].color;
      ctx.fillRect(
        x,
        y,
        Math.min((end - col + 1) * size + bleed, worldWidth - x),
        Math.min(size + bleed, worldHeight - y)
      );

      col = end + 1;
    }
  }

  // --- Decorations ---
  if (!decorationsVisible) return;
  if (size * zoom < TERRAIN_SETTINGS.DECOR_MIN_TILE_PIXELS) return;

  // Build a chunk's decoration paths once, then reuse them on later frames.
  function getDecorationChunk(chunkX, chunkY) {
    const chunkKey = chunkY * DECOR_CHUNKS_WIDE + chunkX;
    const cached = decorationCache.get(chunkKey);

    if (cached) return cached;

    const batches = new Map();

    const add = (layer, color) => {
      const key = `${layer}|${color}`;
      let batch = batches.get(key);

      if (!batch) {
        batch = {
          layer,
          color,
          path: new Path2D(),
        };

        batches.set(key, batch);
      }

      return batch.path;
    };

    const startCol = chunkX * DECOR_CHUNK_SIZE;
    const startRow = chunkY * DECOR_CHUNK_SIZE;
    const endCol = Math.min(startCol + DECOR_CHUNK_SIZE, MAP_WIDTH);
    const endRow = Math.min(startRow + DECOR_CHUNK_SIZE, MAP_HEIGHT);
    const cell = size / 2;

    // Generate decorations for this chunk.
    for (let row = startRow; row < endRow; row++) {
      for (let col = startCol; col < endCol; col++) {
        const decor = TERRAIN_LIST[tiles[row * MAP_WIDTH + col]].decor;
        if (!decor) continue;

        for (let sub = 0; sub < 4; sub++) {
          const salt = 10 + sub * 5;

          if (hash(col, row, salt) >= decor.density) continue;

          // Deterministic placement: decorations never flicker or need saving.
          const x =
            col * size +
            (sub % 2) * cell +
            3 +
            hash(col, row, salt + 1) * (cell - 6);

          const y =
            row * size +
            (sub >> 1) * cell +
            3 +
            hash(col, row, salt + 2) * (cell - 6);

          const kind = decor.kinds[
            Math.floor(hash(col, row, salt + 3) * decor.kinds.length)
          ];

          DECOR_DRAWERS[kind](add, x, y, hash(col, row, salt + 4));
        }
      }
    }

    // Sort batches so base shapes are drawn before their details.
    const ordered = [...batches.values()].sort(
      (a, b) => a.layer - b.layer
    );

    decorationCache.set(chunkKey, ordered);
    return ordered;
  }

  // Draw only cached chunks that intersect the visible map area.
  // Include neighboring chunks because tall trees and peaks can extend past tile edges.
  const firstChunkX = Math.max(
    0,
    Math.floor(firstCol / DECOR_CHUNK_SIZE) - 1
  );

  const firstChunkY = Math.max(
    0,
    Math.floor(firstRow / DECOR_CHUNK_SIZE) - 1
  );

  const lastChunkX = Math.min(
    DECOR_CHUNKS_WIDE - 1,
    Math.floor(lastCol / DECOR_CHUNK_SIZE) + 1
  );

  const lastChunkY = Math.min(
    Math.ceil(MAP_HEIGHT / DECOR_CHUNK_SIZE) - 1,
    Math.floor(lastRow / DECOR_CHUNK_SIZE) + 1
  );

  // Draw cached decoration batches for visible chunks.
  for (let chunkY = firstChunkY; chunkY <= lastChunkY; chunkY++) {
    for (let chunkX = firstChunkX; chunkX <= lastChunkX; chunkX++) {
      const batches = getDecorationChunk(chunkX, chunkY);

      for (const batch of batches) {
        ctx.fillStyle = batch.color;
        ctx.fill(batch.path);
      }
    }
  }
}