// =====================================================
// Menu.js
// The menu that floats over the map.
// LEFT side: team picker, always visible.
// RIGHT side: tabs (Units, Buildings...) with their items.
// MainMap.js asks what is selected when you click the map.
// =====================================================

import { TEAMS } from "../UnitStuff/Teams.js";
import { UNIT_TYPES } from "../UnitStuff/Units.js";


// ===== SETTINGS =====
const MAX_SPAWN_COUNT = 500;   // most units one click can place (protects your laptop)


// ===== TAB CONTENT: add or remove tabs and items here =====
// Teams are NOT a tab anymore, they live on the left side (see TEAM_LIST below).
// An empty list shows "Nothing here yet".
const MENU = {
  Units: Object.values(UNIT_TYPES),   // built from Units.js
  Buildings: [
    { name: "Barracks" },             // placeholders, not placeable yet
    { name: "Tower" },
    { name: "Wall" },
  ],
  Settings: [],
};

// The team buttons on the left, built from Teams.js
const TEAM_LIST = Object.values(TEAMS);


// ===== STATE: what the menu currently has open / selected =====
const menuElement = document.getElementById("menu");

let currentTab = Object.keys(MENU)[0];  // starts on the first tab

// One selection per tab, plus the team: { Units: <unit type>, Teams: <team> }
// (The team keeps the key "Teams" so MainMap.js can still call getSelected("Teams").)
const selectedByTab = {};
selectedByTab.Teams = TEAM_LIST[0];     // Red is selected by default


// ===== SPAWN COUNT BOX =====
// Created ONCE and reused. render() wipes the menu every time, and if the box
// were rebuilt each time it would lose what you typed (and your cursor).
const countInput = document.createElement("input");
countInput.type = "number";
countInput.min = 1;
countInput.max = MAX_SPAWN_COUNT;
countInput.value = 1;

let infoElement = null;   // the status line, so typing can update it without a full redraw

countInput.addEventListener("input", updateInfo);
countInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") countInput.blur();   // Enter = done typing, hands the keyboard back to the game
});


// ===== OTHER FILES CAN ASK WHAT IS SELECTED =====
// Example: getSelected("Units") gives the selected unit type, or null.
//          getSelected("Teams") gives the selected team.
export function getSelected(tabName) {
  return selectedByTab[tabName] || null;
}

// How many units one click places. Always a whole number from 1 to MAX_SPAWN_COUNT,
// even if the box is empty or has junk in it.
export function getSpawnCount() {
  const typed = parseInt(countInput.value, 10);
  if (isNaN(typed)) return 1;
  return Math.max(1, Math.min(typed, MAX_SPAWN_COUNT));
}


// ===== STATUS LINE: shows what a click on the map will place =====
function updateInfo() {
  if (!infoElement) return;

  const unit = selectedByTab.Units;
  const team = selectedByTab.Teams;

  if (!unit)      infoElement.textContent = "Pick a unit in the Units tab to place it";
  else if (!team) infoElement.textContent = "Pick a team on the left";
  else            infoElement.textContent = "Click the map to place: " + getSpawnCount() + " x " + team.name + " " + unit.name;
}


// ===== DRAWING THE MENU =====
// Rebuilds the menu from scratch. It is tiny, so this is fast enough,
// and it keeps the code simple: change the state, call render(), done.
function render() {
  menuElement.innerHTML = ""; // clear the old menu

  // ---------- LEFT SIDE: team picker ----------
  const teamPanel = document.createElement("div");
  teamPanel.className = "teamPanel";

  const teamTitle = document.createElement("div");
  teamTitle.className = "teamTitle";
  teamTitle.textContent = "Team";
  teamPanel.appendChild(teamTitle);

  for (const team of TEAM_LIST) {
    const button = document.createElement("button");

    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = team.color;
    button.appendChild(swatch);
    button.appendChild(document.createTextNode(team.name));

    if (selectedByTab.Teams === team) button.classList.add("active");

    // Clicking a team selects it. A team is always selected, so no click-to-deselect.
    button.addEventListener("click", () => {
      selectedByTab.Teams = team;
      render();
    });

    teamPanel.appendChild(button);
  }
  menuElement.appendChild(teamPanel);

  // ---------- RIGHT SIDE: tabs, items, status line ----------
  const mainPanel = document.createElement("div");
  mainPanel.className = "mainPanel";

  // --- Tab buttons ---
  const tabRow = document.createElement("div");
  tabRow.className = "tabs";

  for (const tabName of Object.keys(MENU)) {
    const button = document.createElement("button");
    button.textContent = tabName;
    if (tabName === currentTab) button.classList.add("active");

    button.addEventListener("click", () => {
      currentTab = tabName;
      render();
    });

    tabRow.appendChild(button);
  }
  mainPanel.appendChild(tabRow);

    // --- Spawn count box (Units tab only), sits at the right end of the tab row ---
  if (currentTab === "Units") {
    const countRow = document.createElement("div");
    countRow.className = "countRow";
    countRow.appendChild(document.createTextNode("Spawn amount: "));
    countRow.appendChild(countInput);   // the same box every time
    tabRow.appendChild(countRow);
  }

  // --- Items in the current tab ---
  const itemRow = document.createElement("div");
  itemRow.className = "items";

  const items = MENU[currentTab];

  if (items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Nothing here yet";
    itemRow.appendChild(empty);
  }

  for (const item of items) {
    const button = document.createElement("button");
    button.textContent = item.name;

    // Highlight this item if it is the selected one in this tab
    const isSelected = selectedByTab[currentTab] === item;
    if (isSelected) button.classList.add("active");

    button.addEventListener("click", () => {
      // Clicking the selected item again deselects it
      selectedByTab[currentTab] = isSelected ? null : item;
      render();
    });

    itemRow.appendChild(button);
  }
  mainPanel.appendChild(itemRow);

  // --- Status line ---
  infoElement = document.createElement("div");
  infoElement.className = "info";
  mainPanel.appendChild(infoElement);
  updateInfo();

  menuElement.appendChild(mainPanel);
}

render(); // draw the menu once at startup