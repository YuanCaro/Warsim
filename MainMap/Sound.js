// =====================================================
// Sound.js
// Loads sounds once, then plays them on request.
// Other files just call: playSound("attack")
// =====================================================


// ===== SETTINGS: tweak these =====
const SOUND_CONFIG = {
  VOLUME: 0.5,            // 0 = silent, 1 = full volume
  MAX_AT_ONCE: 8,         // most sounds allowed to play at the same moment.
                          // Without a limit, a huge battle turns into white noise.
  MIN_GAP: 0.05,          // seconds before the SAME sound can play again
  PITCH_VARIATION: 0.1,   // random pitch wobble (0.1 = +/-10%) so hits don't sound identical
};


// ===== SOUND FILES: add a new sound by adding one line =====
// Paths are relative to the game page (MainMap.html), so "../" climbs out of the MainMap folder.
const SOUND_FILES = {
  attack: "../Assets/Sounds/Attack1.m4a",
};


// ===== SETUP =====
const audioContext = new AudioContext();
const buffers = {};       // decoded sounds, ready to play: { attack: <audio data> }
const lastPlayed = {};    // when each sound last played: { attack: 12.34 }
let activeSounds = 0;     // how many sounds are playing right now


// ===== LOADING =====
// Runs once at startup. Fetches each file and decodes it into memory,
// so playing a sound later is instant.
async function loadSounds() {
  for (const name in SOUND_FILES) {
    try {
      const response = await fetch(SOUND_FILES[name]);
      if (!response.ok) throw new Error("file not found (HTTP " + response.status + ")");

      const fileData = await response.arrayBuffer();
      buffers[name] = await audioContext.decodeAudioData(fileData);
    } catch (error) {
      console.error("Could not load sound '" + name + "' from " + SOUND_FILES[name] + ": " + error.message);
    }
  }
}

loadSounds();


// ===== BROWSER AUDIO UNLOCK =====
// Browsers keep audio silent until the player clicks or presses a key.
// The first click on the map or menu unlocks it, nothing else needed.
function unlockAudio() {
  if (audioContext.state === "suspended") audioContext.resume();
}
window.addEventListener("pointerdown", unlockAudio);
window.addEventListener("keydown", unlockAudio);


// ===== PLAYING A SOUND =====
export function playSound(name) {
  const buffer = buffers[name];
  if (!buffer) return;                                // not loaded (yet, or it failed)
  if (audioContext.state !== "running") return;       // still locked, skip instead of queueing a burst

  // Spam limits
  if (activeSounds >= SOUND_CONFIG.MAX_AT_ONCE) return;
  const now = audioContext.currentTime;
  if (lastPlayed[name] !== undefined && now - lastPlayed[name] < SOUND_CONFIG.MIN_GAP) return;
  lastPlayed[name] = now;

  // Build the sound: source -> volume control -> speakers
  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = 1 + (Math.random() * 2 - 1) * SOUND_CONFIG.PITCH_VARIATION;

  const volume = audioContext.createGain();
  volume.gain.value = SOUND_CONFIG.VOLUME;

  source.connect(volume);
  volume.connect(audioContext.destination);

  activeSounds++;
  source.onended = () => { activeSounds--; };
  source.start();
}