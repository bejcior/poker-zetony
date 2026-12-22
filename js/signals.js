// Dźwięk, wibracja i niegasnący ekran.

const SOUND_KEY = 'poker-zetony:dzwiek';
let audio = null;
let wakeLock = null;
let wantAwake = false;

export function isSoundOn() {
  try { return localStorage.getItem(SOUND_KEY) !== 'nie'; } catch { return true; }
}

export function toggleSound() {
  try { localStorage.setItem(SOUND_KEY, isSoundOn() ? 'nie' : 'tak'); } catch { /* tryb prywatny */ }
}

// Przeglądarki pozwalają na dźwięk dopiero po pierwszym dotknięciu strony.
export function unlockSound() {
  audio ??= window.AudioContext ? new AudioContext() : null;
  if (audio?.state === 'suspended') audio.resume();
}

export function signalYourTurn() {
  if (!isSoundOn()) return;
  navigator.vibrate?.([120, 80, 120]);
  if (audio?.state !== 'running') return;
  // Dwa krótkie stuknięcia, jak żeton o stół.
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
  } catch { /* np. tryb oszczędzania baterii */ }
}

document.addEventListener('visibilitychange', () => { if (wantAwake) keepAwake(true); });
