// Sound, vibration and keeping the screen on.

const SOUND_KEY = 'poker-zetony:sound';
let audio = null;
let wakeLock = null;
let wantAwake = false;

export function isSoundOn() {
  try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; }
}

export function toggleSound() {
  try { localStorage.setItem(SOUND_KEY, isSoundOn() ? 'off' : 'on'); } catch { /* private mode */ }
}

// Browsers only allow sound after the first tap on the page.
export function unlockSound() {
  audio ??= window.AudioContext ? new AudioContext() : null;
  if (audio?.state === 'suspended') audio.resume();
}

export function signalYourTurn() {
  if (!isSoundOn()) return;
  navigator.vibrate?.([120, 80, 120]);
  if (audio?.state !== 'running') return;
  // Two short taps, like a chip on the table.
  for (const [delay, pitch] of [[0, 660], [0.14, 880]]) {
    const start = audio.currentTime + delay;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = 'triangle';
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.25, start);
    volume.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.18);
  }
}

export async function keepAwake(on) {
  wantAwake = on;
  if (!on) {
    wakeLock?.release();
    wakeLock = null;
    return;
  }
  if (wakeLock || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { /* e.g. battery saver */ }
}

document.addEventListener('visibilitychange', () => { if (wantAwake) keepAwake(true); });
