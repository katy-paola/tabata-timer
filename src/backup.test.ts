import { beforeEach, describe, expect, it } from 'vitest';
import { createBackup, restoreBackup } from './backup';
import { loadPrefs, setPrefs } from './alerts';
import { loadConfig, saveConfig, saveSeriesRestDefault, loadSeriesRestDefault } from './configScreen';
import { addSession, loadSessions, type SessionRecord } from './history';
import { DEFAULT_CONFIG } from './types';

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

function record(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: '1',
    finishedAt: 1_700_000_000_000,
    status: 'completed',
    activeMs: 60_000,
    workMs: 40_000,
    completedExercises: 4,
    completedSeries: 1,
    ...overrides,
  };
}

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = new FakeStorage();
  // El módulo de alertas recuerda el último valor: se resetea en cada test.
  setPrefs({ sound: true, vibration: true, volume: 50 });
});

describe('respaldo XLSX', () => {
  it('exporta y vuelve a importar lo mismo', async () => {
    addSession(record({ id: 'a', finishedAt: 1_700_000_100_000 }));
    addSession(record({ id: 'b', finishedAt: 1_700_000_200_000, status: 'finishedEarly' }));
    saveConfig({ ...DEFAULT_CONFIG, work: 25, series: 4, seriesRests: [30, 45, 60] });
    saveSeriesRestDefault(45);
    setPrefs({ sound: false, vibration: true, volume: 80 });

    const backup = createBackup();
    expect(backup.filename).toMatch(/^tabata-respaldo-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(backup.sessionCount).toBe(2);

    // Se "pierde" todo, como si se instalara la app en otro móvil.
    (globalThis as { localStorage?: unknown }).localStorage = new FakeStorage();

    const result = await restoreBackup(backup.bytes);
    expect(result.addedSessions).toBe(2);
    expect(result.totalSessions).toBe(2);
    expect(result.restoredPrefs).toBe(true);

    const sessions = loadSessions();
    expect(sessions.map((s) => s.id)).toEqual(['b', 'a']);
    expect(sessions[0].status).toBe('finishedEarly');
    expect(sessions[1].status).toBe('completed');
    expect(sessions[0].activeMs).toBe(60_000);
    expect(sessions[0].workMs).toBe(40_000);

    const config = loadConfig();
    expect(config.work).toBe(25);
    expect(config.series).toBe(4);
    expect(config.seriesRests).toEqual([30, 45, 60]);
    expect(loadSeriesRestDefault()).toBe(45);
    expect(loadPrefs()).toEqual({ sound: false, vibration: true, volume: 80 });
  });

  it('no duplica sesiones que ya existen', async () => {
    addSession(record({ id: 'a', finishedAt: 1_700_000_100_000 }));
    const backup = createBackup();

    const result = await restoreBackup(backup.bytes);
    expect(result.addedSessions).toBe(0);
    expect(result.totalSessions).toBe(1);
    expect(loadSessions().length).toBe(1);
  });

  it('acepta un archivo sin hoja de preferencias', async () => {
    addSession(record());
    const backup = createBackup();
    // Reconstruye el archivo solo con Sesiones + Configuración.
    const { decodeXlsx, encodeXlsx } = await import('./xlsx');
    const sheets = await decodeXlsx(backup.bytes);
    const trimmed = encodeXlsx(sheets.filter((s) => s.name !== 'Preferencias'));

    (globalThis as { localStorage?: unknown }).localStorage = new FakeStorage();
    const result = await restoreBackup(trimmed);
    expect(result.restoredPrefs).toBe(false);
    expect(result.addedSessions).toBe(1);
    expect(loadPrefs().volume).toBe(50);
  });

  it('rechaza un archivo inválido sin tocar el almacenamiento', async () => {
    addSession(record({ id: 'local', finishedAt: 1_700_000_900_000 }));
    saveConfig({ ...DEFAULT_CONFIG, work: 99 });
    const before = loadSessions().length;

    await expect(restoreBackup(new TextEncoder().encode('no es un xlsx'))).rejects.toThrow();
    expect(loadSessions().length).toBe(before);
    expect(loadSessions()[0].id).toBe('local');
    expect(loadConfig().work).toBe(99);
  });

  it('rechaza un archivo con una sesión corrupta sin escribir nada', async () => {
    addSession(record({ id: 'local', finishedAt: 1_700_000_900_000 }));
    const backup = createBackup();
    const { decodeXlsx, encodeXlsx } = await import('./xlsx');
    const sheets = await decodeXlsx(backup.bytes);
    const sessions = sheets.find((s) => s.name === 'Sesiones')!;
    // Fecha imposible en la primera fila de datos.
    sessions.rows[1][0] = 'no-una-fecha';
    const broken = encodeXlsx(sheets);

    await expect(restoreBackup(broken)).rejects.toThrow(/fila 2/);
    expect(loadSessions().map((s) => s.id)).toEqual(['local']);
    expect(loadConfig().work).toBe(DEFAULT_CONFIG.work);
  });

  it('rechaza un archivo sin la hoja de configuración', async () => {
    const { encodeXlsx } = await import('./xlsx');
    const broken = encodeXlsx([{ name: 'Sesiones', rows: [['Fecha y hora']] }]);
    await expect(restoreBackup(broken)).rejects.toThrow(/Configuración/);
  });
});
