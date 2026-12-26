import type { ModuleApi } from '../shared/vttg';

const RATE = 22_050;
const NOTE_STEP = 0.2;
const DURATION = 1.4;
const HEADER = 44;

/** Частоты нот. Начало перерыва звучит вниз, конец — вверх. */
const MELODIES = {
  start: [783.99, 659.25, 523.25],
  end: [523.25, 659.25, 783.99],
};

const urls = new Map<string, string>();

/** Собирает звон колокольчика в файл WAV: своя запись не нужна. */
function createChime(notes: readonly number[]): string {
  const length = Math.round(RATE * DURATION);
  const view = new DataView(new ArrayBuffer(HEADER + length * 2));
  const write = (offset: number, text: string) =>
    [...text].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));

  write(0, 'RIFF');
  view.setUint32(4, HEADER - 8 + length * 2, true);
  write(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // моно
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, length * 2, true);

  for (let index = 0; index < length; index += 1) {
    const time = index / RATE;
    const sample = notes.reduce((sum, frequency, order) => {
      const age = time - order * NOTE_STEP;
      if (age < 0) return sum;
      const attack = Math.min(1, age / 0.005);
      return sum + Math.sin(2 * Math.PI * frequency * age) * attack * Math.exp(-5 * age);
    }, 0);
    const fade = Math.min(1, (DURATION - time) / 0.05);
    view.setInt16(HEADER + index * 2, sample * fade * 0.25 * 0x7fff, true);
  }

  const bytes = new Uint8Array(view.buffer);
  const text = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  return `data:audio/wav;base64,${btoa(text)}`;
}

export function playChime(api: ModuleApi, melody: keyof typeof MELODIES): void {
  try {
    const url = urls.get(melody) ?? createChime(MELODIES[melody]);
    urls.set(melody, url);
    api.audio.playEffect(url);
  } catch (error) {
    console.error(`[${api.moduleId}] Звук перерыва не проигрался`, error);
  }
}
