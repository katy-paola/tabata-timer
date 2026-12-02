import { beforeEach, describe, expect, it } from 'vitest';
import { clampVolume, DEFAULT_VOLUME, loadPrefs, setPrefs, volumeGain } from './alerts';

/** Sustituto de localStorage para el entorno de tests. */
class FakeStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new FakeStorage();
  // El módulo recuerda el último valor: se vuelve al estado por defecto.
  setPrefs({ sound: true, vibration: true, volume: DEFAULT_VOLUME });
});

describe('volumen de las alertas', () => {
  it('50 % es exactamente el volumen actual (1)', () => {
    expect(volumeGain(50)).toBe(1);
  });

  it('sube hasta 1,5 veces al máximo y baja hasta 0,15 al mínimo', () => {
    expect(volumeGain(100)).toBeCloseTo(1.5, 10);
    expect(volumeGain(0)).toBeCloseTo(0.15, 10);
    expect(volumeGain(75)).toBeCloseTo(1.25, 10);
    expect(volumeGain(25)).toBeCloseTo(0.575, 10);
  });

  it('es creciente entre 0 y 100', () => {
    let previous = -Infinity;
    for (let v = 0; v <= 100; v += 5) {
      const gain = volumeGain(v);
      expect(gain).toBeGreaterThan(previous);
      previous = gain;
    }
  });

  it('clampVolume limita a 0–100 y redondea', () => {
    expect(clampVolume(-10)).toBe(0);
    expect(clampVolume(250)).toBe(100);
    expect(clampVolume(33.6)).toBe(34);
    expect(clampVolume(Number.NaN)).toBe(DEFAULT_VOLUME);
  });

  it('sin volumen guardado se usa 50 (el de siempre)', () => {
    localStorage.setItem('tabata.prefs.v1', JSON.stringify({ sound: true, vibration: false }));
    expect(loadPrefs()).toEqual({ sound: true, vibration: false, volume: 50 });
  });

  it('guarda y recupera el volumen', () => {
    setPrefs({ sound: true, vibration: true, volume: 85 });
    expect(loadPrefs().volume).toBe(85);
    expect(JSON.parse(localStorage.getItem('tabata.prefs.v1')!)).toEqual({
      sound: true,
      vibration: true,
      volume: 85,
    });
  });

  it('una preferencia corrupta vuelve a los valores por defecto', () => {
    localStorage.setItem('tabata.prefs.v1', '{esto no es json');
    expect(loadPrefs()).toEqual({ sound: true, vibration: true, volume: 50 });
  });
});
