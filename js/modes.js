// Game modes. A mode is a set of starting settings that the host can change.

export const DEFAULT_SETTINGS = {
  variant: 'holdem',
  customName: '',
  stack: 1000,
  buyIn: 20,
  sb: 5,
  bb: 10,
  ante: 0,
  limit: 'none',
  rounds: 4,
  levelMinutes: 0, // minutes between blind increases, 0 turns them off
};

const BOARD_STREETS = [
  { name: 'przed flopem', hint: 'Rozdajcie po dwie karty.' },
  { name: 'flop', hint: 'Wyłóżcie trzy karty.' },
  { name: 'turn', hint: 'Wyłóżcie czwartą kartę.' },
  { name: 'river', hint: 'Wyłóżcie ostatnią kartę.' },
];

const boardStreets = (firstHint) => [{ ...BOARD_STREETS[0], hint: firstHint }, ...BOARD_STREETS.slice(1)];

export const MODES = {
  holdem: {
    name: "Texas Hold'em",
    about: 'Klasyka: dwie karty na rękę, pięć wspólnych, stawiasz, ile chcesz.',
    settings: {},
    streets: BOARD_STREETS,
  },
  tournament: {
    name: 'Turniej',
    about: "Texas Hold'em, w którym blindy same rosną. Gracie, aż jedna osoba zbierze wszystkie żetony.",
    settings: { levelMinutes: 15 },
    streets: BOARD_STREETS,
  },
  omaha: {
    name: 'Omaha',
    about: 'Cztery karty na rękę, z których używasz dokładnie dwóch. Podbić można najwyżej o wielkość puli.',
    settings: { limit: 'pot' },
    streets: boardStreets('Rozdajcie po cztery karty.'),
  },
  shortDeck: {
    name: 'Short deck',
    about: "Hold'em bez kart od 2 do 5. Każdy wrzuca ante, więc od początku jest o co grać.",
    settings: { ante: 5 },
    streets: boardStreets('Usuńcie z talii karty od 2 do 5. Rozdajcie po dwie karty.'),
  },
  fixedLimit: {
    name: "Limit Hold'em",
    about: 'Stawki są stałe, więc trudno dużo przegrać w jednym rozdaniu. Dobre dla początkujących.',
    settings: { limit: 'fixed' },
    streets: BOARD_STREETS,
  },
  draw: {
    name: 'Pięciokartowy dobierany',
    about: 'Pięć kart na rękę, bez wspólnych. Licytacja, wymiana kart i druga licytacja.',
    settings: { rounds: 2, ante: 5 },
    streets: [
      { name: 'przed wymianą', hint: 'Rozdajcie po pięć kart.' },
      { name: 'po wymianie', hint: 'Każdy wymienia karty, zaczynając na lewo od dealera.' },
    ],
  },
  custom: {
    name: 'Własna gra',
    about: 'Ustaw zasady po swojemu: limit, ante, liczbę rund licytacji i rosnące blindy.',
    settings: {},
    streets: null,
  },
};

export const LIMITS = {
  none: 'Bez limitu',
  pot: 'Pot limit',
  fixed: 'Stałe stawki',
};

export const modeSettings = (variant) => ({ ...DEFAULT_SETTINGS, ...MODES[variant].settings, variant });

export function streetInfo({ variant, rounds }, index) {
  const street = MODES[variant].streets?.[index];
  if (street) return street;
  return { name: `runda ${index + 1} z ${rounds}`, hint: index === 0 ? 'Rozdajcie karty.' : '' };
}

export const gameName = ({ variant, customName }) =>
  (variant === 'custom' && customName) || MODES[variant].name;

// ---------- Rising blinds ----------

const LEVELS = [1, 2, 3, 4, 6, 8, 10, 15, 20, 30, 40, 60, 80, 100, 150, 200, 300, 400, 600, 800, 1000];

// Blinds and ante in force at a given moment, and what comes next.
export function currentLevel(settings, clockStart, now) {
  const { sb, bb, ante, levelMinutes } = settings;
  const at = (level) => {
    const times = LEVELS[Math.min(level, LEVELS.length - 1)];
    return { sb: sb * times, bb: bb * times, ante: ante * times };
  };
  if (!levelMinutes || !clockStart) return { ...at(0), next: null };

  const length = levelMinutes * 60_000;
  const elapsed = Math.max(0, now - clockStart);
  const level = Math.floor(elapsed / length);
  const next = level < LEVELS.length - 1
    ? { ...at(level + 1), inMinutes: Math.ceil(((level + 1) * length - elapsed) / 60_000) }
    : null;
  return { ...at(level), next };
}
