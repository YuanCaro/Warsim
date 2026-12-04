// =====================================================
// Buildings.js
// The stats table for buildings, and spawnBuilding().
// Buildings live in the same "units" list as units (they are just units that
// never move), so targeting, damage, death, and drawing reuse the unit code.
// =====================================================

import { UNIT_TYPES, addUnit } from "./Units.js";


export const MAX_TIER = 3;   // the tier dropdown shows 1 up to this number


// ===== BUILDING TYPES: add a new building by adding one entry =====
// size   = footprint in pixels (square)
// tiers  = one entry per tier (first = tier 1). Add a 4th entry and raise MAX_TIER for tier 4.
//
// Spawner buildings:  spawns = unit id, and each tier has spawnTime (seconds) + cap (default max alive)
// Shooter buildings:  shooter = unit id (its damage and attack speed are the base),
//                     range, weapons (targets hit per volley), and each tier has damageMult
export const BUILDING_TYPES = {
  archerTower: {
    id: "archerTower",
    name: "Archer Tower",
    size: 40,
    color: "#8a8f98",
    shooter: "archer",
    range: 100,
    weapons: 4,
    tiers: [
      { hp: 100, damageMult: 1 },
      { hp: 200, damageMult: 1.5 },
      { hp: 300, damageMult: 2 },
    ],
  },

  barracks: {
    id: "barracks",
    name: "Barracks",
    size: 40,
    color: "#a9794a",
    spawns: "unarmed",
    tiers: [
      { hp: 100, spawnTime: 10,  cap: 25 },
      { hp: 200, spawnTime: 7.5, cap: 50 },
      { hp: 300, spawnTime: 5,   cap: 75 },
    ],
  },

  swordCamp: {
    id: "swordCamp",
    name: "Sword Camp",
    size: 40,
    color: "#7a8a9a",
    spawns: "swordie",
    tiers: [
      { hp: 200, spawnTime: 20, cap: 10 },
      { hp: 400, spawnTime: 15, cap: 20 },
      { hp: 600, spawnTime: 10, cap: 30 },
    ],
  },

  archeryRange: {
    id: "archeryRange",
    name: "Archery Range",
    size: 40,
    color: "#6f8f5a",
    spawns: "archer",
    tiers: [
      { hp: 200, spawnTime: 20, cap: 5 },
      { hp: 400, spawnTime: 15, cap: 10 },
      { hp: 600, spawnTime: 10, cap: 15 },
    ],
  },
};


// ===== PLACE A BUILDING =====
// buildingId  = key from BUILDING_TYPES (like "barracks")
// tier        = 1, 2 or 3
// teamId      = key from TEAMS
// capOverride = a number to replace the default unit cap, or null for the default
export function spawnBuilding(buildingId, tier, teamId, x, y, capOverride) {
  const base = BUILDING_TYPES[buildingId];
  if (!base) throw new Error("spawnBuilding: unknown building '" + buildingId + "'");

  const tierNumber = Math.max(1, Math.min(tier, base.tiers.length));
  const stats = base.tiers[tierNumber - 1];

  // Shooters borrow damage and attack speed from a unit type (the archer)
  const shooterType = base.shooter ? UNIT_TYPES[base.shooter] : null;

  // Every building gets its OWN type object (tiers differ), shaped like a unit type
  // so all the existing unit code works on it. "static: true" = never moves.
  const type = {
    id: base.id,
    name: base.name + " T" + tierNumber,
    size: base.size,
    color: base.color,
    tier: tierNumber,
    static: true,

    hp: stats.hp,
    armor: 0,
    speed: 0,

    damage: shooterType ? shooterType.damage * stats.damageMult : 0,
    attackTime: shooterType ? shooterType.attackTime : 1,
    range: base.range || 0,
    weapons: base.weapons || 0,

    spawns: base.spawns || null,
    spawnTime: stats.spawnTime || 0,
  };

  const building = addUnit(type, teamId, x, y);

  // Building-only fields
  building.cap = typeof capOverride === "number" ? capOverride : (stats.cap || 0);
  building.spawnedAlive = 0;            // how many of its spawned units are alive right now
  building.spawnTimer = type.spawnTime; // counts down to the next spawn
  building.shotTargets = [];            // who the last volley hit (for drawing arrow lines)
  building.shotTimer = 0;               // how long the arrow lines stay visible

  return building;
}