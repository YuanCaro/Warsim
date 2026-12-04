// =====================================================
// Units.js
// Three things live here:
//   1. UNIT_TYPES: the stats table (what each kind of unit IS)
//   2. units: the list of everything alive on the map (units AND buildings)
//   3. spawnUnit() / addUnit(): put something on the map
// How units move and fight goes in UnitBehavior.js, not here.
// =====================================================

import { TEAMS } from "./Teams.js";


// ===== UNIT TYPES: add a new unit by adding one entry =====
// hp          = health before dying
// damage      = damage dealt per hit
// armor       = % of damage blocked (10 armor = 10% less damage taken)
// attackTime  = seconds between attacks (1 = one hit per second)
// speed       = movement in pixels per second
// range       = attack distance in range points (1 point = 2px gap, see RANGE_PIXELS in UnitBehavior.js)
// size        = how big the square is drawn, in pixels
// weapon      = what gets drawn on the unit ("sword", "bow", or leave it out)
export const UNIT_TYPES = {
  unarmed: {
    id: "unarmed",
    name: "Unarmed",
    hp: 5,
    damage: 1,
    armor: 0,
    attackTime: 1,
    speed: 60,
    range: 1,       // melee
    size: 12,
    color: "#dddddd",
  },

  swordie: {
    id: "swordie",
    name: "Swordie",
    hp: 10,
    damage: 3,
    armor: 10,
    attackTime: 1,
    speed: 60,
    range: 1.25,    // melee
    size: 12,
    color: "#dddddd",
    weapon: "sword",
  },

  archer: {
    id: "archer",
    name: "Archer",
    hp: 5,
    damage: 2,
    armor: 0,
    attackTime: 1,
    speed: 60,
    range: 35,      // ranged
    size: 12,
    color: "#dddddd",
    weapon: "bow",
  },
};


// ===== EVERYTHING ALIVE ON THE MAP =====
// Units and buildings both sit in this one list. Other files import it
// and loop over it (movement, drawing, targeting).
export const units = [];

let nextUnitId = 1;   // every unit gets a unique number


// ===== SPAWN A UNIT BY TYPE NAME =====
// typeId = key from UNIT_TYPES (like "unarmed")
// teamId = key from TEAMS (like "red")
// x, y   = position on the map, in map pixels
export function spawnUnit(typeId, teamId, x, y) {
  const type = UNIT_TYPES[typeId];
  if (!type) throw new Error("spawnUnit: unknown unit type '" + typeId + "'");
  return addUnit(type, teamId, x, y);
}


// ===== ADD ANYTHING TO THE MAP =====
// Takes a type OBJECT, so buildings (which build their own per-tier type) can use it too.
export function addUnit(type, teamId, x, y) {
  if (!TEAMS[teamId]) throw new Error("addUnit: unknown team '" + teamId + "'");

  const unit = {
    id: nextUnitId++,
    type: type,            // points at the stats, so stat changes apply to everyone
    team: teamId,

    x: x,
    y: y,

    hp: type.hp,           // current health (starts full)

    owner: null,           // the building that spawned this unit (null if you placed it)

    // --- Timers ---
    attackTimer: 0,        // counts down to the next attack
    flashTimer: 0,         // counts down while the unit flashes after being hit
    retargetTimer: Math.random() * 0.3,   // counts down to the next "find enemy" check (random so units don't all think on the same frame)

    // --- Targeting ---
    target: null,          // who this unit is chasing/attacking
    threat: null,          // the closest enemy currently coming for this unit

    // --- Surround spot ---
    slotAngle: 0,          // angle around its target where this unit stands (radians)
    hasSlot: false,        // true once the unit has been given a spot around its target
    full: false,           // true if this unit, as a target, has no free attack spots left

    // --- "Am I catching my target?" check ---
    progressTarget: null,
    progressTimer: 0,
    progressGap: 0,
    progressX: x,
    progressY: y,
    blocked: false,        // true if terrain (a mountain) stopped this unit's last step
  };

  units.push(unit);
  return unit;
}

// ===== ERASER: REMOVE EVERYTHING INSIDE A CIRCLE =====
// x, y, radius = the circle, in map pixels
// mode = "all", "units" (not buildings), or "buildings" (only buildings)
// Removes things immediately, so it works while the game is paused too.
export function eraseInCircle(x, y, radius, mode) {
  let writeIndex = 0;

  for (const unit of units) {
    const isBuilding = unit.type.static === true;
    const modeMatches = mode === "all" ||
                        (mode === "units" && !isBuilding) ||
                        (mode === "buildings" && isBuilding);

    // A unit counts as hit if its center is within the circle, or its edge touches it
    const reach = radius + unit.type.size / 2;
    const dx = unit.x - x;
    const dy = unit.y - y;
    const hit = modeMatches && (dx * dx + dy * dy <= reach * reach);

    if (hit) {
      unit.hp = 0;                                  // anything still pointing at it sees it as dead
      if (unit.owner) unit.owner.spawnedAlive--;    // frees a slot under its building's cap
    } else {
      units[writeIndex++] = unit;                   // keep it
    }
  }

  units.length = writeIndex;   // edit the list in place, other files hold this exact array
}