// =====================================================
// Teams.js
// The list of teams, and the rule for who is an enemy of who.
// Other files import from here: the menu, units, and AI.
// =====================================================


// ===== TEAMS: add a new team by adding one line =====
// The key (red, blue...) is the team's ID. Units store this ID.
export const TEAMS = {
  red:    { id: "red",    name: "Red",    color: "#d9534f" },
  blue:   { id: "blue",   name: "Blue",   color: "#4f8fd9" },
  green:  { id: "green",  name: "Green",  color: "#5cb85c" },
  yellow: { id: "yellow", name: "Yellow", color: "#e0c341" },
};


// ===== ALLIANCES: pairs of teams that do NOT fight each other =====
// Empty = everyone hates everyone. To make red and blue friends, add:
//   ["red", "blue"],
const ALLIANCES = [
];


// ===== THE ONE RULE: are these two teams enemies? =====
// Every unit asks this same question, so changing the rules here
// changes the whole game. Nothing else needs touching.
export function areEnemies(teamA, teamB) {
  if (teamA === teamB) return false;   // same team = friends

  for (const [a, b] of ALLIANCES) {
    // Order doesn't matter: ["red","blue"] also covers blue vs red
    if ((a === teamA && b === teamB) || (a === teamB && b === teamA)) {
      return false;                    // allied = not enemies
    }
  }

  return true;                         // different teams, not allied = enemies
}