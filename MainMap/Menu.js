// =====================================================
// Menu.js
// The menu that floats over the map.
// LEFT side: team picker, always visible.
// RIGHT side: tabs (Units, Buildings, Map, Erase...) with their items.
// MainMap.js asks what is selected when you click the map.
// =====================================================

import { TEAMS } from "../UnitStuff/Teams.js";
import { UNIT_TYPES } from "../UnitStuff/Units.js";
import { BUILDING_TYPES, MAX_TIER } from "../UnitStuff/Buildings.js";
import {
  TERRAIN_TYPES,
  getDecorationsVisible, setDecorationsVisible,
  resetMap, exportMapFile, importMapFile, generateNewMap,
} from "./Terrain.js";


// ===== SETTINGS =====
const MAX_SPAWN_COUNT = 500;   // most units one click can place (protects your laptop)
const MAX_BRUSH_SIZE = 25;     // biggest terrain brush / eraser, in tiles across


// ===== ERASER MODES: what the eraser is allowed to delete =====
// "id" is what MainMap.js and Units.js look at, so don't rename the ids.
const ERASE_MODES = [
  { id: "all",       name: "Everything" },
  { id: "units",     name: "Units only" },
  { id: "buildings", name: "Buildings only" },
];


// ===== TAB CONTENT: add or remove tabs and items here =====
// Teams are NOT a tab, they live on the left side (see TEAM_LIST below).
// An empty list shows "Nothing here yet".
const MENU = {
  Units: Object.values(UNIT_TYPES),         // built from Units.js
  Buildings: Object.values(BUILDING_TYPES), // built from Buildings.js
  Map: Object.values(TERRAIN_TYPES),        // built from Terrain.js
  Erase: ERASE_MODES,
  Settings: [],
};

// The team buttons on the left, built from Teams.js
const TEAM_LIST = Object.values(TEAMS);


// ===== STATE: what the menu currently has open / selected =====
const menuElement = document.getElementById("menu");

let currentTab = Object.keys(MENU)[0];  // starts on the first tab

// One selection per tab, plus the team: { Units: <unit type>, Teams: <team>, Map: <terrain>, Erase: <mode> }
// (The team keeps the key "Teams" so MainMap.js can still call getSelected("Teams").)
const selectedByTab = {};
selectedByTab.Teams = TEAM_LIST[0];     // Red is selected by default
selectedByTab.Erase = ERASE_MODES[0];   // "Everything" is selected by default

let toolMessage = "";   // result of the last Export/Import/Reset click, shown in the Map tab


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


// ===== BUILDING OPTIONS (Buildings tab) =====
// Tier dropdown and unit cap box. Also created once and reused.
const tierSelect = document.createElement("select");
for (let t = 1; t <= MAX_TIER; t++) {
  const option = document.createElement("option");
  option.value = t;
  option.textContent = "Tier " + t;
  tierSelect.appendChild(option);
}

// Unit cap override. Empty = use the building's default for its tier.
const capInput = document.createElement("input");
capInput.type = "number";
capInput.min = 0;
capInput.placeholder = "default";

tierSelect.addEventListener("change", () => {
  updateInfo();
  tierSelect.blur();   // hands the keyboard back to the game
});
capInput.addEventListener("input", updateInfo);
capInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") capInput.blur();
});

// Keys typed in the dropdown or cap box should not reach the game (WASD, Space, etc.)
tierSelect.addEventListener("keydown", (e) => e.stopPropagation());
capInput.addEventListener("keydown", (e) => e.stopPropagation());


// ===== BRUSH SIZE BOX (Map tab and Erase tab) =====
// Same box for both: it is the terrain brush size AND the eraser size.
const brushInput = document.createElement("input");
brushInput.type = "number";
brushInput.min = 1;
brushInput.max = MAX_BRUSH_SIZE;
brushInput.value = 3;

brushInput.addEventListener("input", updateInfo);
brushInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") brushInput.blur();
});


// ===== SEED BOX (Map tab) =====
// For the random map generator. Same seed = same map. Leave it empty for a random one.
// Created once and reused, like the other boxes.
const seedInput = document.createElement("input");
seedInput.type = "number";
seedInput.placeholder = "random";
seedInput.style.width = "110px";   // seeds can be long numbers

seedInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") seedInput.blur();
});


// ===== HIDDEN FILE PICKER (for Import map) =====
// The "Import map" button just clicks this.
const fileInput = document.createElement("input");
fileInput.type = "file";
fileInput.accept = ".json,application/json";
fileInput.style.display = "none";
document.body.appendChild(fileInput);

fileInput.addEventListener("change", async () => {
  const file = fileInput.files[0];
  fileInput.value = "";   // so picking the same file twice still counts as a change
  if (!file) return;

  const result = await importMapFile(file);
  toolMessage = result.message;
  render();
});


// ===== OTHER FILES CAN ASK WHAT IS SELECTED =====
// Example: getSelected("Units") gives the selected unit type, or null.
//          getSelected("Teams") gives the selected team.
//          getSelected("Buildings") gives the selected building, or null.
//          getSelected("Map") gives the selected terrain, or null.
//          getSelected("Erase") gives the selected eraser mode, or null.
export function getSelected(tabName) {
  return selectedByTab[tabName] || null;
}

// Which tab is open right now. MainMap.js uses this to decide what a click does.
export function getCurrentTab() {
  return currentTab;
}

// How many units one click places. Always a whole number from 1 to MAX_SPAWN_COUNT,
// even if the box is empty or has junk in it.
export function getSpawnCount() {
  const typed = parseInt(countInput.value, 10);
  if (isNaN(typed)) return 1;
  return Math.max(1, Math.min(typed, MAX_SPAWN_COUNT));
}

// The tier picked in the dropdown (1 up to MAX_TIER)
export function getSelectedTier() {
  return parseInt(tierSelect.value, 10) || 1;
}

// The unit cap typed in the box, or null if it is empty (= use the building's default)
export function getBuildingCap() {
  const text = capInput.value.trim();
  if (text === "") return null;

  const typed = parseInt(text, 10);
  if (isNaN(typed)) return null;
  return Math.max(0, typed);
}

// How wide the terrain brush / eraser is, in tiles. Always a whole number from 1 to MAX_BRUSH_SIZE.
export function getBrushSize() {
  const typed = parseInt(brushInput.value, 10);
  if (isNaN(typed)) return 1;
  return Math.max(1, Math.min(typed, MAX_BRUSH_SIZE));
}


// ===== STATUS LINE: shows what a click on the map will do =====
function updateInfo() {
  if (!infoElement) return;

  const team = selectedByTab.Teams;

  if (currentTab === "Units") {
    const unit = selectedByTab.Units;

    if (!unit)      infoElement.textContent = "Pick a unit above to place it";
    else if (!team) infoElement.textContent = "Pick a team on the left";
    else            infoElement.textContent = "Click the map to place: " + getSpawnCount() + " x " + team.name + " " + unit.name;
  } else if (currentTab === "Buildings") {
    const building = selectedByTab.Buildings;

    if (!building)  infoElement.textContent = "Pick a building above to place it";
    else if (!team) infoElement.textContent = "Pick a team on the left";
    else            infoElement.textContent = "Click the map to place: " + team.name + " " + building.name + " (Tier " + getSelectedTier() + ")";
  } else if (currentTab === "Map") {
    const terrain = selectedByTab.Map;

    if (!terrain) infoElement.textContent = "Pick a terrain above, then click and drag on the map to paint";
    else          infoElement.textContent = "Click and drag on the map to paint: " + terrain.name + " (brush " + getBrushSize() + ")";
  } else if (currentTab === "Erase") {
    const mode = selectedByTab.Erase;

    if (!mode) infoElement.textContent = "Pick what the eraser can delete";
    else       infoElement.textContent = "Click and drag on the map to erase: " + mode.name + " (size " + getBrushSize() + ")";
  } else {
    infoElement.textContent = "Nothing to place from this tab";
  }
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
      toolMessage = "";   // old Export/Import messages don't follow you to other tabs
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

  // --- Tier + unit cap (Buildings tab only), same spot ---
  if (currentTab === "Buildings") {
    const buildingRow = document.createElement("div");
    buildingRow.className = "countRow";   // reuses the spawn box styling
    buildingRow.appendChild(document.createTextNode("Tier: "));
    buildingRow.appendChild(tierSelect);
    buildingRow.appendChild(document.createTextNode(" Unit cap: "));
    buildingRow.appendChild(capInput);
    tabRow.appendChild(buildingRow);
  }

  // --- Brush size box (Map tab) / eraser size box (Erase tab), same spot ---
  if (currentTab === "Map" || currentTab === "Erase") {
    const brushRow = document.createElement("div");
    brushRow.className = "countRow";    // reuses the spawn box styling
    brushRow.appendChild(document.createTextNode(currentTab === "Erase" ? "Eraser size: " : "Brush size: "));
    brushRow.appendChild(brushInput);
    tabRow.appendChild(brushRow);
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

    // Terrain buttons get a little color square, like the team buttons
    if (currentTab === "Map") {
      const swatch = document.createElement("span");
      swatch.className = "swatch";
      swatch.style.background = item.color;
      button.appendChild(swatch);
    }
    button.appendChild(document.createTextNode(item.name));

    if (item.note) button.title = item.note;   // hover tooltip (terrain speed info)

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

  // --- Map tools (Map tab only): generate, decorations toggle, export, import, reset ---
  if (currentTab === "Map") {
    const tools = document.createElement("div");
    tools.className = "mapTools";

    tools.appendChild(document.createTextNode("Seed: "));
    tools.appendChild(seedInput);   // the same box every time

    addToolButton(tools, "Generate map", () => {
      if (!confirm("Replace the current map with a new random one?\n(Export it first if you want to keep it.)")) return;

      const typed = parseInt(seedInput.value, 10);
      const seed = generateNewMap(isNaN(typed) ? undefined : typed);   // empty box = random seed
      seedInput.value = seed;   // shows the seed used, so you can write it down
      toolMessage = "Generated a new map (seed " + seed + ")";
    });

    addToolButton(tools, "Decorations: " + (getDecorationsVisible() ? "ON" : "OFF"), () => {
      setDecorationsVisible(!getDecorationsVisible());
    });

    addToolButton(tools, "Export map", () => {
      exportMapFile();
      toolMessage = "Map exported (check your downloads)";
    });

    addToolButton(tools, "Import map", () => {
      fileInput.click();   // opens the file picker, the "change" handler up top does the rest
    });

    addToolButton(tools, "Reset map", () => {
      if (!confirm("Reset the whole map back to grass?")) return;
      resetMap();
      toolMessage = "Map reset";
    });

    if (toolMessage) {
      const message = document.createElement("span");
      message.className = "toolMessage";
      message.textContent = toolMessage;
      tools.appendChild(message);
    }

    mainPanel.appendChild(tools);
  }

  // --- Status line ---
  infoElement = document.createElement("div");
  infoElement.className = "info";
  mainPanel.appendChild(infoElement);
  updateInfo();

  menuElement.appendChild(mainPanel);
}

// Makes one button for the map tools row: runs "action", then redraws the menu
function addToolButton(parent, label, action) {
  const button = document.createElement("button");
  button.textContent = label;
  button.addEventListener("click", () => {
    action();
    render();
  });
  parent.appendChild(button);
}

render(); // draw the menu once at startup