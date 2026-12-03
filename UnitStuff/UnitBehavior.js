// =====================================================
// UnitBehavior.js
// What every unit does each frame: pick a target, walk to its own spot
// around that target, hit it, push away from other units, and die at 0 HP.
// Works for ALL unit types. The differences come from the stats in Units.js.
// =====================================================

import { units } from "./Units.js";
import { areEnemies } from "./Teams.js";
import { playSound } from "../MainMap/Sound.js";


// ===== SETTINGS: tweak these =====
const BEHAVIOR = {
  RETARGET_TIME: 0.3,    // seconds between "who is the nearest enemy?" checks
  RANGE_PIXELS: 2,       // 1 point of "range" = this many pixels of gap between square edges
  ATTACK_TOLERANCE: 3,   // extra pixels of forgiveness on attack reach (fixes rounding stalls)
  FLASH_TIME: 0.1,       // seconds a unit flashes after getting hit

  COLLISION_CELL: 40,    // grid cell size for collision. Keep it >= your biggest unit's size.
  SEPARATION: 0.5,       // how much of an overlap gets fixed each frame (1 = instant, jittery)

  // --- Surround settings ---
  ASSIGN_TIME: 0.2,      // seconds between "who gets which spot" updates
  SLOT_PADDING: 2,       // extra pixels of breathing room between neighbors on the ring
  ALIGN_ANGLE: 0.5,      // within this many radians of its spot, a unit walks straight in
  ORBIT_LEAD: 0.6,       // while circling around, how far ahead (radians) the unit aims
  ORBIT_MARGIN: 14,      // how far outside the ring (pixels) a unit circles, so it never clips the target
  QUEUE_DISTANCE: 16,    // how far behind the ring (pixels) units wait when all spots are taken

  MAX_SWITCH_EXTRA: 60,  // a unit only leaves a crowded enemy for one with free spots if that
                         // one is at most this many pixels farther away. Otherwise it queues.

  DEFEND_RANGE: 120,     // an enemy coming for us within this many pixels makes us turn and fight it

  PROGRESS_TIME: 1,      // seconds between "am I actually catching my target?" checks
  PROGRESS_MIN: 0.25,    // must close at least this fraction of the distance its speed allows,
                         // or it gives up on this target and picks another one
};


// ===== MAIN FUNCTION: MainMap.js calls this every frame (when not paused) =====
let assignTimer = 0;

export function updateUnits(dt) {
  // Every so often, hand out spots around each target
  assignTimer -= dt;
  if (assignTimer <= 0) {
    assignSlots();
    assignTimer = BEHAVIOR.ASSIGN_TIME;
  }

  for (const unit of units) {
    if (unit.hp <= 0) continue;   // already killed earlier this frame
    updateOneUnit(unit, dt);
  }

  separateUnits();      // push overlapping units apart
  removeDeadUnits();
}


// ===== ONE UNIT'S TURN =====
function updateOneUnit(unit, dt) {
  // Count the timers down
  unit.attackTimer = Math.max(0, unit.attackTimer - dt);
  unit.flashTimer = Math.max(0, unit.flashTimer - dt);
  unit.retargetTimer -= dt;
  unit.progressTimer += dt;

  // Forget the target if it died, and look for a new one right away
  if (unit.target && unit.target.hp <= 0) {
    unit.target = null;
    unit.hasSlot = false;
    unit.retargetTimer = 0;
  }

  if (unit.retargetTimer <= 0) {
    const reachWithTolerance = unit.type.range * BEHAVIOR.RANGE_PIXELS + BEHAVIOR.ATTACK_TOLERANCE;
    let switched = false;

    // New target since the last check? Start the "am I catching it?" check fresh.
    if (unit.progressTarget !== unit.target) startProgressCheck(unit);

    // OPPORTUNISTIC HIT: if our target is out of reach but some other enemy is already
    // in reach, fight that one.
    const targetInReach = unit.target && gapBetween(unit, unit.target) <= reachWithTolerance;
    if (!targetInReach) {
      const inReach = findEnemyInReach(unit);
      if (inReach) {
        unit.target = inReach;
        unit.hasSlot = false;
        switched = true;
      }
    }

    // DEFEND YOURSELF: someone is coming for us, and our own target is still out of reach?
    // Turn and fight them.
    if (!switched && unit.target && unit.threat && unit.threat !== unit.target && unit.threat.hp > 0) {
      const targetOutOfReach = gapBetween(unit, unit.target) > reachWithTolerance;
      const threatIsClose = gapBetween(unit, unit.threat) <= BEHAVIOR.DEFEND_RANGE;

      if (targetOutOfReach && threatIsClose) {
        unit.target = unit.threat;
        unit.hasSlot = false;
        switched = true;
      }
    }

    // GIVE UP A LOST CHASE: we walked the whole time but the gap didn't shrink,
    // so the target is running away as fast as we run. Pick a different enemy.
    if (!switched && unit.target && !targetInReach && unit.progressTimer >= BEHAVIOR.PROGRESS_TIME) {
      const gapNow = gapBetween(unit, unit.target);
      const possible = unit.type.speed * unit.progressTimer;                        // how far we could have walked
      const moved = Math.hypot(unit.x - unit.progressX, unit.y - unit.progressY);   // how far we actually moved
      const closed = unit.progressGap - gapNow;                                     // how much closer we got

      const wasWalking = moved >= possible * BEHAVIOR.PROGRESS_MIN;   // a unit waiting in a queue is not "chasing"
      const gotCloser = closed >= possible * BEHAVIOR.PROGRESS_MIN;

      if (wasWalking && !gotCloser) {
        const other = findNearestEnemy(unit, unit.target);
        if (other) {
          unit.target = other;
          unit.hasSlot = false;
          switched = true;
        }
      }
      startProgressCheck(unit);
    }

    // Look for a target when we have none, or when we are still waiting for a spot.
    // A unit that already HAS a spot, or is fighting its attacker, sticks with its target.
    if (!switched && (!unit.target || (!unit.hasSlot && unit.target !== unit.threat))) {
      const newTarget = findNearestEnemy(unit);
      if (newTarget !== unit.target) unit.hasSlot = false;   // new target = needs a new spot
      unit.target = newTarget;
    }

    unit.retargetTimer = BEHAVIOR.RETARGET_TIME * (0.7 + Math.random() * 0.6);   // randomized so a crowd doesn't all re-pick on the same frame
  }

  if (!unit.target) return;   // no enemies anywhere, nothing to do

  const target = unit.target;

  // Distance between the two squares' EDGES (not their centers)
  const dx = target.x - unit.x;
  const dy = target.y - unit.y;
  const centerDistance = Math.hypot(dx, dy);
  if (centerDistance < 0.0001) return;   // exactly on top of the target, collision will separate us
  const gap = centerDistance - (unit.type.size + target.type.size) / 2;

  // How close we need to be to attack
  const reach = unit.type.range * BEHAVIOR.RANGE_PIXELS;

  // In reach: attack, wherever we happen to be standing
  if (gap <= reach + BEHAVIOR.ATTACK_TOLERANCE) {
    attack(unit, target);
    return;
  }

  // Not in reach: walk to our spot, or wait in line if we don't have one
  const ringDistance = ringDistanceFor(unit, target);
  if (unit.hasSlot) moveToSlot(unit, target, ringDistance, dt);
  else              waitInQueue(unit, target, ringDistance, dt);
}

// Starts the "am I catching my target?" check over from now
function startProgressCheck(unit) {
  unit.progressTarget = unit.target;
  unit.progressTimer = 0;
  unit.progressX = unit.x;
  unit.progressY = unit.y;
  unit.progressGap = unit.target ? gapBetween(unit, unit.target) : 0;
}


// ===== MOVEMENT =====

// Walks in a straight line toward a point, without overshooting it
function walkToward(unit, x, y, dt) {
  const dx = x - unit.x;
  const dy = y - unit.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 0.0001) return;

  const step = Math.min(unit.type.speed * dt, distance);
  unit.x += (dx / distance) * step;
  unit.y += (dy / distance) * step;
}

// Goes to this unit's assigned spot on the ring around its target.
// Close to the spot's side: walk straight in.
// Far from the spot's side: circle around the OUTSIDE instead of cutting through the target.
function moveToSlot(unit, target, ringDistance, dt) {
  const currentAngle = Math.atan2(unit.y - target.y, unit.x - target.x);
  const diff = angleDiff(currentAngle, unit.slotAngle);   // how far around we still need to go

  let aimAngle, aimRadius;
  if (Math.abs(diff) <= BEHAVIOR.ALIGN_ANGLE) {
    aimAngle = unit.slotAngle;                                          // aim at the spot itself
    aimRadius = ringDistance;
  } else {
    aimAngle = currentAngle + Math.sign(diff) * BEHAVIOR.ORBIT_LEAD;   // aim a bit ahead, going around
    aimRadius = ringDistance + BEHAVIOR.ORBIT_MARGIN;                  // ...outside the ring
  }

  walkToward(
    unit,
    target.x + Math.cos(aimAngle) * aimRadius,
    target.y + Math.sin(aimAngle) * aimRadius,
    dt
  );
}

// No spot available: walk in until just behind the ring, then stand and wait
function waitInQueue(unit, target, ringDistance, dt) {
  const queueRadius = ringDistance + BEHAVIOR.QUEUE_DISTANCE;
  const distance = Math.hypot(unit.x - target.x, unit.y - target.y);
  if (distance <= queueRadius) return;   // close enough, just wait

  const angle = Math.atan2(unit.y - target.y, unit.x - target.x);
  walkToward(
    unit,
    target.x + Math.cos(angle) * queueRadius,
    target.y + Math.sin(angle) * queueRadius,
    dt
  );
}


// ===== ATTACKING =====
function attack(unit, target) {
  if (unit.attackTimer > 0) return;   // still on cooldown

  // Armor: 10 armor = 10% less damage. Clamped so armor above 100 can't heal.
  const damageMultiplier = Math.max(0, 1 - target.type.armor / 100);
  target.hp -= unit.type.damage * damageMultiplier;
  playSound("attack");

  target.flashTimer = BEHAVIOR.FLASH_TIME;   // makes the target flash (drawn in MainMap.js)
  unit.attackTimer = unit.type.attackTime;   // start the cooldown
}


// ===== FINDING ENEMIES =====

// Prefers enemies that still have free spots around them. If every enemy is
// full, falls back to the nearest one (and the unit queues).
// "skip" (optional) = an enemy to ignore, used to ask for "the nearest one that isn't this one".
function findNearestEnemy(unit, skip) {
  let nearestFree = null;
  let freeDistSquared = Infinity;
  let nearestAny = null;
  let anyDistSquared = Infinity;

  for (const other of units) {
    if (other === skip) continue;
    if (other.hp <= 0) continue;
    if (!areEnemies(unit.team, other.team)) continue;

    const distSquared = distSquaredBetween(unit, other);   // skipping the square root is faster

    if (distSquared < anyDistSquared) {
      anyDistSquared = distSquared;
      nearestAny = other;
    }
    if (!other.full && distSquared < freeDistSquared) {
      freeDistSquared = distSquared;
      nearestFree = other;
    }
  }

  // The free enemy is much farther than the nearest one? Don't run across the map
  // for it. Stay with the nearest enemy and queue behind its ring.
  if (nearestFree && nearestAny && nearestFree !== nearestAny) {
    const extra = Math.sqrt(freeDistSquared) - Math.sqrt(anyDistSquared);
    if (extra > BEHAVIOR.MAX_SWITCH_EXTRA) return nearestAny;
  }

  return nearestFree || nearestAny;
}

// Is any enemy already close enough to hit? Returns the first one found, or null.
function findEnemyInReach(unit) {
  const reach = unit.type.range * BEHAVIOR.RANGE_PIXELS + BEHAVIOR.ATTACK_TOLERANCE;

  for (const other of units) {
    if (other.hp <= 0) continue;
    if (!areEnemies(unit.team, other.team)) continue;
    if (gapBetween(unit, other) <= reach) return other;
  }
  return null;
}


// ===== SURROUND: HANDING OUT SPOTS =====
// Every few frames: group units by their target, then give each attacker a spot
// on the ring around that target.

function assignSlots() {
  // Reset the "full" and "threat" info on everyone, it gets set again below
  for (const unit of units) {
    unit.full = false;
    unit.threat = null;
  }

  // Group attackers by target: Map of target -> list of units attacking it
  const groups = new Map();
  for (const unit of units) {
    if (unit.hp <= 0) continue;

    const target = unit.target;
    if (!target || target.hp <= 0) {
      unit.hasSlot = false;
      continue;
    }

    let list = groups.get(target);
    if (!list) {
      list = [];
      groups.set(target, list);
    }
    list.push(unit);

    // Remember the closest enemy that is coming for each target
    if (!target.threat || distSquaredBetween(unit, target) < distSquaredBetween(target.threat, target)) {
      target.threat = unit;
    }
  }

  for (const [target, attackers] of groups) assignForTarget(target, attackers);
}

function assignForTarget(target, attackers) {
  const taken = [];       // spots already claimed: { angle, half } (half = half the spot's width, in radians)
  const newcomers = [];   // attackers that still need a spot

  // Pass 1: units that already have a spot keep it (this stops spots from shuffling around)
  for (const attacker of attackers) {
    if (attacker.hasSlot) {
      const half = slotHalfWidth(attacker, target);
      if (isFree(taken, attacker.slotAngle, half)) {
        taken.push({ angle: attacker.slotAngle, half: half });
        continue;
      }
      attacker.hasSlot = false;   // its spot clashes with someone else's, so it starts over
    }
    newcomers.push(attacker);
  }

  // Pass 2: closest newcomers choose first. Each takes the free spot nearest to
  // the side it is already on, so nobody has to walk around to the far side.
  newcomers.sort((a, b) => distSquaredBetween(a, target) - distSquaredBetween(b, target));

  for (const attacker of newcomers) {
    const half = slotHalfWidth(attacker, target);
    const currentAngle = Math.atan2(attacker.y - target.y, attacker.x - target.x);
    const angle = findFreeAngle(taken, currentAngle, half);

    if (angle === null) {
      attacker.hasSlot = false;   // ring is full, this unit has to queue or find another enemy
      target.full = true;
    } else {
      attacker.slotAngle = angle;
      attacker.hasSlot = true;
      taken.push({ angle: angle, half: half });
    }
  }

  // Mark the target as full as soon as its ring has no room left, even if nobody
  // was turned away yet. Otherwise one more wave of units walks over, then gets bounced.
  if (!target.full && attackers.length > 0) {
    const half = slotHalfWidth(attackers[0], target);
    if (findFreeAngle(taken, 0, half) === null) target.full = true;
  }
}

// Looks for a free spot as close to "desired" as possible: tries it, then one step to
// each side, then two steps, and so on. Returns null if the whole ring is taken.
function findFreeAngle(taken, desired, half) {
  const step = Math.max(half * 2, 0.05);   // one spot's width
  const maxSteps = Math.ceil(Math.PI / step);

  for (let k = 0; k <= maxSteps; k++) {
    if (isFree(taken, desired + k * step, half)) return desired + k * step;
    if (k > 0 && isFree(taken, desired - k * step, half)) return desired - k * step;
  }
  return null;
}

// Does a spot at this angle fit without overlapping any claimed spot?
function isFree(taken, angle, half) {
  for (const other of taken) {
    if (Math.abs(angleDiff(angle, other.angle)) < half + other.half) return false;
  }
  return true;
}

// How wide one attacker's spot is, as half an angle on the ring
function slotHalfWidth(attacker, target) {
  const width = attacker.type.size + BEHAVIOR.SLOT_PADDING;   // pixels of ring this unit needs
  return (width / 2) / ringDistanceFor(attacker, target);
}

// How far from the target's center an attacker stands when it is just in reach
function ringDistanceFor(attacker, target) {
  return (attacker.type.size + target.type.size) / 2 + attacker.type.range * BEHAVIOR.RANGE_PIXELS;
}


// ===== SMALL MATH HELPERS =====

// Shortest turn from angle a to angle b, in radians (between -PI and PI)
function angleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI)  d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function distSquaredBetween(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return dx * dx + dy * dy;
}

// Distance between two units' EDGES, in pixels (can go below 0 if they overlap)
function gapBetween(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y) - (a.type.size + b.type.size) / 2;
}


// ===== COLLISION: PUSHING UNITS APART =====
// Sorts units into a grid of cells and only compares units that share a cell
// or touch a neighboring cell, instead of every unit against every unit.
const grid = new Map();   // cell -> list of units standing in that cell

// Turns a cell's column/row into one unique number we can use as a lookup key
function cellKey(col, row) {
  return col * 100000 + row;
}

function separateUnits() {
  const cell = BEHAVIOR.COLLISION_CELL;

  // Step 1: file every living unit into its cell
  grid.clear();
  for (const unit of units) {
    if (unit.hp <= 0) continue;

    const key = cellKey(Math.floor(unit.x / cell), Math.floor(unit.y / cell));
    let list = grid.get(key);
    if (!list) {
      list = [];
      grid.set(key, list);
    }
    list.push(unit);
  }

  // Step 2: for each unit, check the 3x3 block of cells around it
  for (const unit of units) {
    if (unit.hp <= 0) continue;

    const col = Math.floor(unit.x / cell);
    const row = Math.floor(unit.y / cell);

    for (let offsetCol = -1; offsetCol <= 1; offsetCol++) {
      for (let offsetRow = -1; offsetRow <= 1; offsetRow++) {
        const list = grid.get(cellKey(col + offsetCol, row + offsetRow));
        if (!list) continue;

        for (const other of list) {
          // Only handle each pair once (lower id handles the pair)
          if (other.id <= unit.id) continue;
          pushApart(unit, other);
        }
      }
    }
  }
}

// If two units overlap, move each one half of the overlap away from the other.
// Units are SQUARES, so we check overlap on each axis separately, then push along
// whichever axis has the smaller overlap (the shortest way out).
function pushApart(a, b) {
  const minDistance = (a.type.size + b.type.size) / 2;   // center-to-center gap needed on one axis

  const dx = b.x - a.x;
  const dy = b.y - a.y;

  const overlapX = minDistance - Math.abs(dx);   // how deep they overlap sideways
  const overlapY = minDistance - Math.abs(dy);   // how deep they overlap up/down

  if (overlapX <= 0 || overlapY <= 0) return;    // no overlap on one axis = not touching, done

  if (overlapX < overlapY) {
    // Push sideways. On the exact same x, pick a random direction so they separate.
    const dir = Math.abs(dx) < 0.0001 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(dx);
    const push = (overlapX * BEHAVIOR.SEPARATION) / 2;      // each unit moves half
    a.x -= dir * push;
    b.x += dir * push;
  } else {
    // Push up/down
    const dir = Math.abs(dy) < 0.0001 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(dy);
    const push = (overlapY * BEHAVIOR.SEPARATION) / 2;
    a.y -= dir * push;
    b.y += dir * push;
  }
}


// ===== CLEANING UP THE DEAD =====
// Edits the list in place. Don't swap it for a new array,
// because other files are holding onto this exact one.
function removeDeadUnits() {
  let writeIndex = 0;
  for (const unit of units) {
    if (unit.hp > 0) units[writeIndex++] = unit;
  }
  units.length = writeIndex;
}