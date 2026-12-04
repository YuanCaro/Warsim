// =====================================================
// MapGen.js
// Makes a random "realistic" map. The trick: it builds a HEIGHT MAP first
// (hills, valleys, mountain ranges), then lets water flow downhill over it.
// Rivers, tributaries and lakes fall out of that naturally, so rivers join
// each other instead of crossing, and they start in the high ground.
//
// Steps:
//   1. Height map: broad hills + mountain ranges + a gentle overall slope
//   2. Water flow: every tile drains to a lower neighbor, all the way to the map edge
//   3. Rivers = tiles lots of water flows through (wider downstream). Lakes = bowls that fill up.
//   4. Mountains/hills from the ranges, forests that like being near water, sand on the banks
//
// Same seed = same map, always. generateMap() only RETURNS a grid of numbers,
// it doesn't touch the game. Terrain.js copies the result into the real map.
// =====================================================


// ===== SETTINGS: tweak these =====
const MAPGEN = {
  // --- How much of the map each thing covers (0.07 = about 7%) ---
  MOUNTAIN_COVERAGE: 0.07,
  HILLS_COVERAGE: 0.08,          // EXTRA hills ringing the mountains (on top of the mountain %)
  ROLLING_HILLS_COVERAGE: 0.05,  // gentle hills out in open country, away from the ranges
  FOREST_COVERAGE: 0.25,         // share of the OPEN ground that becomes forest
  DRY_COVERAGE: 0.04,            // share of the OPEN ground that becomes dry sandy flats (the driest spots)
  LAKE_COVERAGE: 0.015,          // most the map can be lake (it may end up with less)
  LAKE_MIN_DEPTH: 0.03,          // a dip has to be at least this deep (0 to 1 height) to become a lake

  // --- How big the features are, in TILES (bigger = longer ranges / bigger blobs) ---
  MOUNTAIN_SCALE: 70,            // width of the ridge pattern
  MOUNTAIN_WARP: 25,             // how far (tiles) the ranges get bent sideways so they snake. 0 = no bending
  MOUNTAIN_WARP_SCALE: 90,       // length of one bend in a range, in tiles
  MOUNTAIN_ZONE_SCALE: 200,      // size of the regions where mountains are allowed at all
  PASS_SCALE: 90,                // size of the gaps cut through ranges so armies can get through
  PASS_STRENGTH: 0.6,            // 0 = no gaps, 1 = gaps cut all the way through
  LAND_SCALE: 170,               // size of the broad hills and valleys that steer the rivers
  ROLLING_HILLS_SCALE: 60,       // size of the gentle hill patches in open country
  FOREST_SCALE: 45,

  TILT: 0.05,                    // overall slope of the land. Higher = rivers all flow the same general way

  // Small bumps in the ground. Without them water on a smooth slope runs in dead-straight
  // diagonal lines. With them, rivers bend gently as they find their way down.
  MEANDER: 0.03,                 // how bumpy (0 = perfectly smooth = straight diagonal rivers, higher = windier)
  MEANDER_SCALE: 12,             // size of one bump, in tiles (smaller = tighter wiggles)

  // --- Rivers ---
  RIVER_SOURCE_AREA: 1500,       // a stream becomes a river once this many tiles drain into it.
                                 // Lower = more and longer rivers, higher = fewer.
  RIVER_MIN_RADIUS: 0.9,         // half-width at the start of a river, in tiles
  RIVER_GROWTH: 0.5,             // how fast it widens as more water joins
  RIVER_MAX_RADIUS: 3.5,         // widest it can get
  RIVER_WIGGLE: 8,               // how far (tiles) the river drawing gets pushed sideways to bend it. 0 = no bends
  RIVER_WIGGLE_SCALE: 28,        // length of one bend, in tiles (bigger = lazier curves)

  // --- Sand on the banks ---
  BANK_MIN: 1,                   // sand reaches at least this many tiles from the water...
  BANK_MAX: 2.5,                 // ...and at most this many (varies along the bank)

  // --- Forests like water ---
  WATER_FOREST_REACH: 10,        // how far (tiles) from water the extra moisture reaches
  WATER_FOREST_BOOST: 0.2,       // how much that matters (0 = forests ignore water)
};


// ===== SEEDED RANDOM NUMBERS =====
// A small random generator: give it a seed, get the same stream of numbers every time.
function makeRandom(seed) {
  let state = seed | 0;
  return function () {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


// ===== NOISE =====
// "Value noise": random numbers on a grid, smoothly blended in between.
// Gives soft, natural-looking blobs instead of static.

// A fixed random number from 0 to 1 for a grid point
function gridValue(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);   // eases 0..1 so blends have no sharp corners
}

function valueNoise(x, y, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);

  const top = gridValue(x0, y0, seed) * (1 - fx) + gridValue(x0 + 1, y0, seed) * fx;
  const bottom = gridValue(x0, y0 + 1, seed) * (1 - fx) + gridValue(x0 + 1, y0 + 1, seed) * fx;
  return top * (1 - fy) + bottom * fy;
}

// Several layers of noise stacked: big shapes plus finer and finer detail. Result is 0 to 1.
// "gain" = how much each finer layer counts (0.5 = normal, lower = smoother result).
function fractalNoise(x, y, seed, octaves, gain = 0.5) {
  let sum = 0, amplitude = 1, frequency = 1, total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(x * frequency, y * frequency, seed + i * 101) * amplitude;
    total += amplitude;
    amplitude *= gain;
    frequency *= 2;
  }
  return sum / total;
}

function smoothstep(low, high, value) {
  const t = Math.max(0, Math.min((value - low) / (high - low), 1));
  return t * t * (3 - 2 * t);
}

// One layer of "ridged" noise: 1 along thin winding lines, falling off to 0 on either side.
// (Flips ordinary noise around its middle value, so the line is wherever the noise is 0.5.)
function ridged(x, y, seed) {
  return 1 - Math.abs(valueNoise(x, y, seed) * 2 - 1);
}

// "The value that this fraction of the list is below."
// Used so we can say "the top 7% of tiles become mountains" without caring
// how the noise happens to be distributed.
function quantile(values, fraction) {
  const sorted = Float32Array.from(values);
  sorted.sort();
  return sorted[Math.max(0, Math.min(Math.floor(fraction * sorted.length), sorted.length - 1))];
}

// Smears a 0/1 mask outward so every tile gets "how much water is nearby" (0 to 1).
// Two passes (sideways, then up/down) of a running average. Fast even on big maps.
function boxBlur(source, width, height, radius) {
  const size = radius * 2 + 1;
  const middle = new Float32Array(width * height);
  const result = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {          // sideways
    const row = y * width;
    let sum = 0;
    for (let x = -radius; x <= radius; x++) sum += source[row + Math.max(0, Math.min(x, width - 1))];
    for (let x = 0; x < width; x++) {
      middle[row + x] = sum / size;
      sum += source[row + Math.min(x + radius + 1, width - 1)] - source[row + Math.max(x - radius, 0)];
    }
  }

  for (let x = 0; x < width; x++) {           // up and down
    let sum = 0;
    for (let y = -radius; y <= radius; y++) sum += middle[Math.max(0, Math.min(y, height - 1)) * width + x];
    for (let y = 0; y < height; y++) {
      result[y * width + x] = sum / size;
      sum += middle[Math.min(y + radius + 1, height - 1) * width + x] - middle[Math.max(y - radius, 0) * width + x];
    }
  }

  return result;
}


// ===== WATER FLOW =====
// "Priority flood": starts at the map edges (where water can leave the map) and
// works inward, always handling the LOWEST unvisited tile next. Each tile remembers
// which tile it was reached from. That is the tile its water flows into.
// Bowls with no way out get filled up to their rim (that's where lakes come from).
//
// Returns:
//   filled     = the height of each tile after bowls were filled to their rim
//   downstream = for each tile, the tile its water flows into (-1 = flows off the map)
//   order      = tiles in the order they were handled (downstream always comes before upstream)
function floodAndFlow(height, width, rows) {
  const count = width * rows;
  const EPSILON = 0.000001;   // tiny slope added to flat lakes so water still knows where to go

  const filled = new Float64Array(count);
  const downstream = new Int32Array(count).fill(-1);
  const visited = new Uint8Array(count);
  const order = new Int32Array(count);
  let orderCount = 0;

  // A "heap": a list that always lets us grab the lowest tile fast
  const heap = new Int32Array(count);
  let heapSize = 0;

  function push(tile) {
    let i = heapSize++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (filled[heap[parent]] <= filled[tile]) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = tile;
  }

  function pop() {
    const top = heap[0];
    const last = heap[--heapSize];
    let i = 0;
    while (true) {
      let child = i * 2 + 1;
      if (child >= heapSize) break;
      if (child + 1 < heapSize && filled[heap[child + 1]] < filled[heap[child]]) child++;
      if (filled[heap[child]] >= filled[last]) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
    return top;
  }

  // Every tile on the map edge is an exit
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < width; x++) {
      if (x === 0 || y === 0 || x === width - 1 || y === rows - 1) {
        const i = y * width + x;
        filled[i] = height[i];
        visited[i] = 1;
        push(i);
      }
    }
  }

  // Work inward, lowest first
  while (heapSize > 0) {
    const current = pop();
    order[orderCount++] = current;

    const cx = current % width;
    const cy = (current - cx) / width;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= rows) continue;

        const n = ny * width + nx;
        if (visited[n]) continue;
        visited[n] = 1;

        filled[n] = Math.max(height[n], filled[current] + EPSILON);   // never lower than its rim
        downstream[n] = current;                                      // its water flows into "current"
        push(n);
      }
    }
  }

  return { filled, downstream, order, orderCount };
}

// How many tiles drain through each tile (itself plus everything upstream of it).
// Big number = lots of water = a river.
function flowAccumulation(downstream, order, orderCount) {
  const water = new Float32Array(downstream.length).fill(1);
  for (let k = orderCount - 1; k >= 0; k--) {   // upstream tiles first
    const tile = order[k];
    const next = downstream[tile];
    if (next >= 0) water[next] += water[tile];
  }
  return water;
}


// ===== THE GENERATOR =====
// width/height = map size in tiles
// seed         = any whole number
// T            = the terrain numbers, like { grass: 0, sand: 1, forest: 2, hills: 3, water: 4, mountain: 5 }
// Returns a Uint8Array with one terrain number per tile (row by row, like the real map).
export function generateMap(width, height, seed, T) {
  const random = makeRandom(seed);
  const count = width * height;
  const grid = new Uint8Array(count).fill(T.grass);

  // Each layer of noise gets its own seed so they don't line up with each other
  const seedLand = Math.floor(random() * 1e9);
  const seedDetail = Math.floor(random() * 1e9);
  const seedRidge = Math.floor(random() * 1e9);
  const seedZone = Math.floor(random() * 1e9);
  const seedPass = Math.floor(random() * 1e9);
  const seedForest = Math.floor(random() * 1e9);
  const seedMeander = Math.floor(random() * 1e9);
  const seedWiggleX = Math.floor(random() * 1e9);
  const seedWiggleY = Math.floor(random() * 1e9);
  const seedWarpX = Math.floor(random() * 1e9);
  const seedWarpY = Math.floor(random() * 1e9);
  const tiltAngle = random() * Math.PI * 2;   // which way the land slopes overall

  // --- 1. HEIGHT MAP ---
  const landNoise = new Float32Array(count);       // patchy noise that decides where gentle hills go
  const mountainScore = new Float32Array(count);   // how "mountain range" each tile is
  const forestNoise = new Float32Array(count);
  const elevation = new Float32Array(count);       // the final height map

  const tiltX = Math.cos(tiltAngle);
  const tiltY = Math.sin(tiltAngle);
  let lowest = Infinity, highest = -Infinity;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;

      // Broad, SMOOTH land shape (low gain = fine detail barely counts, so no zigzag valleys)
      const land = fractalNoise(x / MAPGEN.LAND_SCALE, y / MAPGEN.LAND_SCALE, seedLand, 3, 0.4);
      const detail = fractalNoise(x / 45, y / 45, seedDetail, 2, 0.5);
      landNoise[i] = fractalNoise(x / MAPGEN.ROLLING_HILLS_SCALE, y / MAPGEN.ROLLING_HILLS_SCALE, seedDetail + 5, 3, 0.45);   // (used for rolling hills)

      // Mountains: "ridged" noise. Flip the noise around its middle so the
      // peaks become long thin lines, which is what a mountain range looks like.
      //
      // First bend the coordinates a bit so the ranges snake instead of sitting in plain blobs.
      const bendX = (fractalNoise(x / MAPGEN.MOUNTAIN_WARP_SCALE, y / MAPGEN.MOUNTAIN_WARP_SCALE, seedWarpX, 2) - 0.5) * 2 * MAPGEN.MOUNTAIN_WARP;
      const bendY = (fractalNoise(x / MAPGEN.MOUNTAIN_WARP_SCALE, y / MAPGEN.MOUNTAIN_WARP_SCALE, seedWarpY, 2) - 0.5) * 2 * MAPGEN.MOUNTAIN_WARP;
      const rx = (x + bendX) / MAPGEN.MOUNTAIN_SCALE;
      const ry = (y + bendY) / MAPGEN.MOUNTAIN_SCALE;

      // Three layers of ridges, each finer than the last. The finer ones are multiplied by
      // the layers below them, so the rugged detail only shows up ON the ridges and the
      // land between them stays smooth.
      const ridge0 = ridged(rx, ry, seedRidge);
      const ridge1 = 0.5 * ridged(rx * 2, ry * 2, seedRidge + 101) * ridge0;
      const ridge2 = 0.25 * ridged(rx * 4, ry * 4, seedRidge + 202) * (ridge0 + ridge1);
      const ridge = (ridge0 + ridge1 + ridge2) / 1.75;

      // Only allow ranges in some regions of the map
      const zone = smoothstep(0.35, 0.60,
        fractalNoise(x / MAPGEN.MOUNTAIN_ZONE_SCALE, y / MAPGEN.MOUNTAIN_ZONE_SCALE, seedZone, 2));

      // Cut gaps (passes) through the ranges
      const pass = smoothstep(0.55, 0.75,
        fractalNoise(x / MAPGEN.PASS_SCALE, y / MAPGEN.PASS_SCALE, seedPass, 2));

      mountainScore[i] = Math.pow(ridge, 1.5) * zone * (1 - pass * MAPGEN.PASS_STRENGTH);
      forestNoise[i] = fractalNoise(x / MAPGEN.FOREST_SCALE, y / MAPGEN.FOREST_SCALE, seedForest, 4);

      // Height = broad land + a little detail + the ranges + an overall slope
      const slope = ((x / width - 0.5) * tiltX + (y / height - 0.5) * tiltY) * MAPGEN.TILT;
      const meander = fractalNoise(x / MAPGEN.MEANDER_SCALE, y / MAPGEN.MEANDER_SCALE, seedMeander, 2);
      const h = land * 0.5 + detail * 0.10 + mountainScore[i] * 0.5 + slope + meander * MAPGEN.MEANDER;
      elevation[i] = h;
      if (h < lowest) lowest = h;
      if (h > highest) highest = h;
    }
  }

  // Squash heights into 0..1 so the lake depth setting means the same thing on every map
  for (let i = 0; i < count; i++) elevation[i] = (elevation[i] - lowest) / (highest - lowest);

  // --- 2. WATER FLOW ---
  const flow = floodAndFlow(elevation, width, height);
  const drainage = flowAccumulation(flow.downstream, flow.order, flow.orderCount);

  // --- 3. RELIEF: mountains and hills ---
  // Hills first (the wider area), then mountains on top (the highest part).
  // That's what makes hills ring the mountains.
  const hillsCutoff = quantile(mountainScore, 1 - (MAPGEN.MOUNTAIN_COVERAGE + MAPGEN.HILLS_COVERAGE));
  const mountainCutoff = quantile(mountainScore, 1 - MAPGEN.MOUNTAIN_COVERAGE);
  const rollingCutoff = quantile(landNoise, 1 - MAPGEN.ROLLING_HILLS_COVERAGE);

  for (let i = 0; i < count; i++) {
    if (mountainScore[i] >= mountainCutoff) grid[i] = T.mountain;
    else if (mountainScore[i] >= hillsCutoff) grid[i] = T.hills;
    else if (landNoise[i] >= rollingCutoff) grid[i] = T.hills;   // gentle highlands in open country
  }

  // --- 4. WATER: lakes and rivers ---
  // Lakes: bowls the flood step had to fill up. Only the deepest ones, so no puddles.
  const depth = new Float32Array(count);
  for (let i = 0; i < count; i++) depth[i] = flow.filled[i] - elevation[i];
  const lakeCutoff = Math.max(quantile(depth, 1 - MAPGEN.LAKE_COVERAGE), MAPGEN.LAKE_MIN_DEPTH);

  for (let i = 0; i < count; i++) {
    if (depth[i] > lakeCutoff && grid[i] !== T.mountain) grid[i] = T.water;
  }

  // Rivers: every tile with enough water flowing through it. The more water,
  // the wider the river, so they grow as tributaries join them.
  //
  // The flow paths alone come out as long straight diagonals, so each stamp is pushed
  // sideways by a smooth noise field ("warping"). Neighbors get pushed almost the same
  // amount, so the river stays in one piece and tributaries still join the main river.
  // Near lakes the push fades out, so a river doesn't detach from the lake it leaves.
  const lakeMask = new Float32Array(count);
  for (let i = 0; i < count; i++) lakeMask[i] = grid[i] === T.water ? 1 : 0;
  const nearLake = boxBlur(lakeMask, width, height, 5);

  for (let i = 0; i < count; i++) {
    if (drainage[i] < MAPGEN.RIVER_SOURCE_AREA) continue;

    const growth = Math.log2(drainage[i] / MAPGEN.RIVER_SOURCE_AREA) * MAPGEN.RIVER_GROWTH;
    const radius = Math.min(MAPGEN.RIVER_MIN_RADIUS + growth, MAPGEN.RIVER_MAX_RADIUS);

    const x = i % width;
    const y = (i - x) / width;

    const fade = 1 - Math.min(1, nearLake[i] * 8);   // 1 = full bend, 0 = no bend (right next to a lake)
    const pushX = (fractalNoise(x / MAPGEN.RIVER_WIGGLE_SCALE, y / MAPGEN.RIVER_WIGGLE_SCALE, seedWiggleX, 2) - 0.5) * 2 * MAPGEN.RIVER_WIGGLE * fade;
    const pushY = (fractalNoise(x / MAPGEN.RIVER_WIGGLE_SCALE, y / MAPGEN.RIVER_WIGGLE_SCALE, seedWiggleY, 2) - 0.5) * 2 * MAPGEN.RIVER_WIGGLE * fade;

    stampWater(grid, width, height, T, x + 0.5 + pushX, y + 0.5 + pushY, radius);
  }

  // --- 5. FORESTS: patches of "wetness" noise, boosted near water ---
  const waterMask = new Float32Array(count);
  for (let i = 0; i < count; i++) waterMask[i] = grid[i] === T.water ? 1 : 0;
  const nearWater = boxBlur(waterMask, width, height, MAPGEN.WATER_FOREST_REACH);

  const openGround = [];   // moisture of every plain grass tile, to pick the cutoff from
  const moisture = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    moisture[i] = forestNoise[i] + Math.min(nearWater[i] * 4, 1) * MAPGEN.WATER_FOREST_BOOST;
    if (grid[i] === T.grass) openGround.push(moisture[i]);
  }

  // Wettest open ground becomes forest, driest becomes sandy flats. Because forest and
  // dry flats come from the same moisture map, they naturally end up far from each other.
  if (openGround.length > 0) {
    const forestCutoff = quantile(openGround, 1 - MAPGEN.FOREST_COVERAGE);
    const dryCutoff = quantile(openGround, MAPGEN.DRY_COVERAGE);
    for (let i = 0; i < count; i++) {
      if (grid[i] !== T.grass) continue;
      if (moisture[i] >= forestCutoff) grid[i] = T.forest;
      else if (moisture[i] <= dryCutoff) grid[i] = T.sand;
    }
  }

  // --- 6. SAND on the banks of every river and lake ---
  addSandBanks(grid, width, height, T, seedForest);

  return grid;
}


// Fills a round blob of tiles with water
function stampWater(grid, width, height, T, centerX, centerY, radius) {
  const minX = Math.max(0, Math.floor(centerX - radius));
  const maxX = Math.min(width - 1, Math.ceil(centerX + radius));
  const minY = Math.max(0, Math.floor(centerY - radius));
  const maxY = Math.min(height - 1, Math.ceil(centerY + radius));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - centerX;
      const dy = y + 0.5 - centerY;
      if (dx * dx + dy * dy <= radius * radius) grid[y * width + x] = T.water;
    }
  }
}


// ===== SAND BANKS =====
// Every water tile turns the grass and forest around it into sand. How far it
// reaches changes along the bank (noise), so the beach isn't a perfect stripe.
function addSandBanks(grid, width, height, T, seed) {
  const bank = new Uint8Array(width * height);   // marks tiles that should become sand

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (grid[y * width + x] !== T.water) continue;

      const reach = MAPGEN.BANK_MIN + valueNoise(x / 7, y / 7, seed + 7) * (MAPGEN.BANK_MAX - MAPGEN.BANK_MIN);
      const r = Math.ceil(reach);

      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > reach * reach) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          bank[ny * width + nx] = 1;
        }
      }
    }
  }

  // Only grass and forest turn to sand. Hills, mountains and water stay as they are.
  for (let i = 0; i < grid.length; i++) {
    if (bank[i] && (grid[i] === T.grass || grid[i] === T.forest)) grid[i] = T.sand;
  }
}