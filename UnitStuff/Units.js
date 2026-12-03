// =====================================================
// Units.js
// Two things live here:
//   1. UNIT_TYPES: the stats table (what each kind of unit IS)
//   2. spawnUnit(): makes a real unit on the map from one of those types
// How units move and fight goes in UnitBehavior.js, not here.
// =====================================================

import { TEAMS } from "./Teams.js";


// ===== UNIT TYPES: add a new unit by adding one entry =====
// hp          = health before dying
// damage      = damage dealt per hit
// armor       = % of damage blocked (10 armor = 10% less damage taken)
// attackTime  = seconds between attacks (1 = one hit per second)
// speed       = movement in pixels per second (a tile is 32px, so 60 = ~2 tiles/sec)
// range       = attack distance in TILES, measured center to center (melee = 1)
// size        = how big the square is drawn, in pixels
// color       = grayscale body color (team color gets applied separately later)
export const UNIT_TYPES = {
  unarmed: {
    id: "unarmed",
    name: "Unarmed",
    hp: 5,
    damage: 1,
    armor: 0,
    attackTime: 1,
    speed: 60,      // "moderate"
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
    weapon: "sword",   // what gets drawn on the unit (see drawWeapon in MainMap.js)
  },

  archer: {
    id: "archer",
    name: "Archer",
    hp: 5,
    damage: 2,
    armor: 0,
    attackTime: 1,
    speed: 60,
    range: 60,      // ranged
    size: 12,
    color: "#dddddd",
    weapon: "bow",
  },
};


// ===== ALL LIVING UNITS =====
// Every unit on the map sits in this one list. Other files import it
// and loop over it (movement, drawing, targeting).
export const units = [];

let nextUnitId = 1;   // every unit gets a unique number


// ===== SPAWN A UNIT =====
// typeId = key from UNIT_TYPES (like "unarmed")
// teamId = key from TEAMS (like "red")
// x, y   = position on the map, in map pixels
export function spawnUnit(typeId, teamId, x, y) {
  const type = UNIT_TYPES[typeId];
  if (!type) throw new Error("spawnUnit: unknown unit type '" + typeId + "'");
  if (!TEAMS[teamId]) throw new Error("spawnUnit: unknown team '" + teamId + "'");

    const unit = {
    id: nextUnitId++,
    type: type,            // points at the stats table, so stat changes apply to everyone
    team: teamId,

    x: x,
    y: y,

    hp: type.hp,           // current health (starts full)

    // --- Timers ---
    attackTimer: 0,        // counts down to the next attack (behavior uses this)
    flashTimer: 0,         // counts down while the unit flashes after being hit
    retargetTimer: Math.random() * 0.3,   // counts down to the next "find enemy" check (random so units don't all think on the same frame)

    // --- Targeting ---
    target: null,          // who this unit is chasing/attacking (behavior fills this in)
    threat: null,          // the closest enemy currently coming for this unit (set by behavior)

    // --- Surround spot ---
    slotAngle: 0,          // angle around its target where this unit stands (radians)
    hasSlot: false,        // true once the unit has been given a spot around its target
    full: false,           // true if this unit, as a target, has no free attack spots left

    // --- "Am I catching my target?" check ---
    progressTarget: null,  // the target the check is tracking
    progressTimer: 0,      // seconds since the last check
    progressGap: 0,        // gap to the target at the last check
    progressX: x,          // where the unit was at the last check
    progressY: y,
  };

  units.push(unit);
  return unit;
}