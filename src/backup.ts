/**
 * Respaldo de la app en formato XLSX: historial, configuración y preferencias.
 *
 * El archivo se genera sin dependencias (ver xlsx.ts) y se puede restaurar
 * en otro dispositivo o después de desinstalar la app.
 */
import { clampVolume, DEFAULT_VOLUME, loadPrefs, setPrefs, type Prefs } from './alerts';
import {
  loadConfig,
  loadSeriesRestDefault,
  refreshConfigForm,
  saveConfig,
  saveSeriesRestDefault,
} from './configScreen';
import { loadSessions, mergeSessions, type SessionRecord } from './history';
import { formatClock } from './format';
import { decodeXlsx, encodeXlsx, type Cell, type SheetData } from './xlsx';
import type { WorkoutConfig } from './types';

export const SHEET_SESSIONS = 'Sesiones';
export const SHEET_CONFIG = 'Configuración';
export const SHEET_PREFS = 'Preferencias';

const SESSION_HEADERS = [
  'Fecha y hora',
  'Estado',
  'Tiempo activo',
  'Tiempo de trabajo',
  'Ejercicios',
  'Series',
  'ID de sesión',
];
const CONFIG_HEADERS = ['Parámetro', 'Valor'];
const PREF_HEADERS = ['Preferencia', 'Valor'];

const LABEL_PREP = 'Preparación (s)';
const LABEL_WORK = 'Trabajo por ejercicio (s)';
const LABEL_REST = 'Descanso entre ejercicios (s)';
const LABEL_EXERCISES = 'Ejercicios por serie';
const LABEL_SERIES = 'Series';
const LABEL_SERIES_RESTS = 'Descansos entre series (s)';
const LABEL_DEFAULT_REST = 'Descanso por defecto (s)';

const MAX_SECONDS = 86_400;
const MAX_COUNT = 100;

/* ---------- Utilidades ---------- */

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Fecha local "aaaa-mm-dd hh:mm:ss" (ordena bien como texto). */
function formatDate(epochMs: number): string {
  const d = new Date(epochMs);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(
    d.getSeconds()
  )}`;
}

/** Normaliza texto para comparar etiquetas sin importar mayúsculas ni acentos. */
function norm(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function isBlank(cell: Cell | undefined): boolean {
  return cell === null || cell === undefined || cell === '';
}

function requireSheet(sheets: SheetData[], name: string): SheetData {
  const found = sheets.find((s) => norm(s.name) === norm(name));
  if (!found) throw new Error(`El archivo no tiene la hoja "${name}".`);
  return found;
}

function labelOf(cell: Cell): string {
  return norm(String(cell ?? '')).replace(/\s*\(s\)$/, '');
}

/** Segundos desde "m:ss" (o "h:mm:ss"), un número suelto o una fecha Excel. */
function parseDuration(cell: Cell | undefined, label: string): number {
  if (isBlank(cell)) throw new Error(`Falta el valor de "${label}".`);
  if (typeof cell === 'number') {
    if (cell < 0) throw new Error(`"${label}" no puede ser negativo.`);
    // Un valor con decimales es una fecha/hora de Excel (días); un entero son segundos.
    const seconds = Number.isInteger(cell) ? cell : cell * 86400;
    return Math.round(seconds);
  }
  const text = String(cell).trim();
  const clock = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(text);
  if (clock) {
    if (clock[3] !== undefined) return Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
    return Number(clock[1]) * 60 + Number(clock[2]);
  }
  const num = Number(text.replace(',', '.'));
  if (!Number.isFinite(num) || num < 0) throw new Error(`"${label}" no es un tiempo válido: "${text}".`);
  return Math.round(num);
}

function toCount(cell: Cell | undefined, label: string, min: number, max: number): number {
  if (isBlank(cell)) throw new Error(`Falta el valor de "${label}".`);
  const num = typeof cell === 'number' ? cell : Number(String(cell).trim().replace(',', '.'));
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < min || num > max) {
    throw new Error(`"${label}" debe ser un número entero entre ${min} y ${max}.`);
  }
  return num;
}

function toSeconds(cell: Cell | undefined, label: string): number {
  const seconds = parseDuration(cell, label);
  if (seconds < 0 || seconds > MAX_SECONDS) throw new Error(`"${label}" debe estar entre 0 y ${MAX_SECONDS} segundos.`);
  return seconds;
}

function toBool(cell: Cell | undefined, label: string): boolean {
  if (isBlank(cell)) throw new Error(`Falta el valor de "${label}".`);
  const value = norm(String(cell));
  if (['si', 'true', '1', 'verdadero', 'on'].includes(value)) return true;
  if (['no', 'false', '0', 'falso', 'off'].includes(value)) return false;
  throw new Error(`"${label}" debe ser "Sí" o "No".`);
}

/* ---------- Exportación ---------- */

function sessionsSheet(sessions: SessionRecord[]): SheetData {
  return {
    name: SHEET_SESSIONS,
    rows: [
      SESSION_HEADERS,
      ...sessions.map((s) => [
        formatDate(s.finishedAt),
        s.status === 'completed' ? 'Completado' : 'Terminado antes',
        formatClock(Math.round(s.activeMs / 1000)),
        formatClock(Math.round(s.workMs / 1000)),
        s.completedExercises,
        s.completedSeries,
        s.id,
      ]),
    ],
  };
}

function configSheet(config: WorkoutConfig, defaultRest: number): SheetData {
  return {
    name: SHEET_CONFIG,
    rows: [
      CONFIG_HEADERS,
      [LABEL_PREP, config.prep],
      [LABEL_WORK, config.work],
      [LABEL_REST, config.rest],
      [LABEL_EXERCISES, config.exercises],
      [LABEL_SERIES, config.series],
      [LABEL_SERIES_RESTS, config.seriesRests.join(', ')],
      [LABEL_DEFAULT_REST, defaultRest],
    ],
  };
}

function prefsSheet(prefs: Prefs): SheetData {
  return {
    name: SHEET_PREFS,
    rows: [
      PREF_HEADERS,
      ['Sonido', prefs.sound ? 'Sí' : 'No'],
      ['Vibración', prefs.vibration ? 'Sí' : 'No'],
      ['Volumen', prefs.volume],
    ],
  };
}

export interface BackupFile {
  bytes: Uint8Array;
  filename: string;
  sessionCount: number;
}

/** Genera el archivo de respaldo con lo que hay guardado ahora mismo. */
export function createBackup(): BackupFile {
  const sessions = loadSessions();
  const bytes = encodeXlsx([sessionsSheet(sessions), configSheet(loadConfig(), loadSeriesRestDefault()), prefsSheet(loadPrefs())]);
  const now = new Date();
  const filename = `tabata-respaldo-${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}.xlsx`;
  return { bytes, filename, sessionCount: sessions.length };
}

/* ---------- Importación ---------- */

function parseDateCell(cell: Cell): number {
  if (isBlank(cell)) throw new Error('Falta la fecha de una sesión.');
  if (typeof cell === 'number') {
    // Fecha de Excel (días desde 1899-12-30).
    const ms = Math.round((cell - 25569) * 86400 * 1000);
    if (!Number.isFinite(ms) || ms <= 0) throw new Error('Fecha de sesión no válida.');
    return ms;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(cell).trim());
  if (!match) throw new Error(`Fecha de sesión no válida: "${cell}".`);
  const d = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6] ?? 0)
  );
  if (
    d.getFullYear() !== Number(match[1]) ||
    d.getMonth() !== Number(match[2]) - 1 ||
    d.getDate() !== Number(match[3])
  ) {
    throw new Error(`Fecha de sesión no válida: "${cell}".`);
  }
  return d.getTime();
}

function parseStatus(cell: Cell): SessionRecord['status'] {
  const value = norm(String(cell ?? ''));
  if (['completado', 'completada', 'completed', 'completa'].includes(value)) return 'completed';
  if (['terminado antes', 'terminada antes', 'finalizada antes', 'finalizado antes', 'incompleta', 'parcial'].includes(value)) {
    return 'finishedEarly';
  }
  throw new Error(`Estado de sesión no válido: "${cell}".`);
}

function parseSessionsSheet(sheet: SheetData): SessionRecord[] {
  const records: SessionRecord[] = [];
  for (let i = 1; i < sheet.rows.length; i++) {
    const row = sheet.rows[i];
    if (!row || row.every((cell) => isBlank(cell))) continue;
    try {
      const finishedAt = parseDateCell(row[0]);
      const activeMs = toSeconds(row[2], 'Tiempo activo') * 1000;
      const workMs = toSeconds(row[3], 'Tiempo de trabajo') * 1000;
      records.push({
        id: isBlank(row[6]) ? String(finishedAt) : String(row[6]),
        finishedAt,
        status: parseStatus(row[1]),
        activeMs,
        workMs,
        completedExercises: toCount(row[4], 'Ejercicios', 0, 10_000),
        completedSeries: toCount(row[5], 'Series', 0, 10_000),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Fila inválida.';
      throw new Error(`Sesión de la fila ${i + 1}: ${message}`);
    }
  }
  return records;
}

function parseSeriesRests(cell: Cell | undefined, series: number): number[] {
  const expected = Math.max(0, series - 1);
  if (isBlank(cell)) {
    if (expected === 0) return [];
    throw new Error(`Falta el valor de "${LABEL_SERIES_RESTS}".`);
  }
  const parts = String(cell).split(/[,;\s]+/).filter(Boolean);
  const values = parts.map((part) => {
    const num = Number(part.replace(',', '.'));
    if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > MAX_SECONDS) {
      throw new Error(`"${LABEL_SERIES_RESTS}" debe contener segundos válidos.`);
    }
    return num;
  });
  if (values.length === expected) return values;
  // Se reajusta al número de series (lo último que se repite o el valor por defecto).
  const fallback = values.length > 0 ? values[values.length - 1] : 60;
  return Array.from({ length: expected }, (_, i) => values[i] ?? fallback);
}

function parseConfigSheet(sheet: SheetData): { config: WorkoutConfig; defaultRest: number } {
  const values = new Map<string, Cell>();
  for (const row of sheet.rows.slice(1)) {
    if (!row || isBlank(row[0])) continue;
    values.set(labelOf(row[0]), row[1]);
  }
  const get = (label: string): Cell | undefined => values.get(labelOf(label));
  if (values.size === 0) throw new Error(`La hoja "${SHEET_CONFIG}" está vacía.`);

  const series = toCount(get(LABEL_SERIES), LABEL_SERIES, 1, MAX_COUNT);
  const config: WorkoutConfig = {
    prep: toSeconds(get(LABEL_PREP), LABEL_PREP),
    work: toSeconds(get(LABEL_WORK), LABEL_WORK),
    rest: toSeconds(get(LABEL_REST), LABEL_REST),
    exercises: toCount(get(LABEL_EXERCISES), LABEL_EXERCISES, 1, MAX_COUNT),
    series,
    seriesRests: parseSeriesRests(get(LABEL_SERIES_RESTS), series),
  };
  const defaultRest = isBlank(get(LABEL_DEFAULT_REST))
    ? (config.seriesRests[0] ?? 60)
    : toSeconds(get(LABEL_DEFAULT_REST), LABEL_DEFAULT_REST);
  return { config, defaultRest };
}

function parsePrefsSheet(sheet: SheetData): Prefs {
  const values = new Map<string, Cell>();
  for (const row of sheet.rows.slice(1)) {
    if (!row || isBlank(row[0])) continue;
    values.set(norm(String(row[0])), row[1]);
  }
  if (values.size === 0) throw new Error(`La hoja "${SHEET_PREFS}" está vacía.`);
  const volumeCell = values.get('volumen');
  return {
    sound: toBool(values.get('sonido'), 'Sonido'),
    vibration: toBool(values.get('vibracion'), 'Vibración'),
    volume:
      volumeCell === undefined || volumeCell === null || volumeCell === ''
        ? DEFAULT_VOLUME
        : clampVolume(Number(String(volumeCell).replace(',', '.'))),
  };
}

export interface ImportResult {
  addedSessions: number;
  totalSessions: number;
  restoredConfig: boolean;
  restoredPrefs: boolean;
}

/**
 * Lee un XLSX y restaura los datos. Valida todo antes de escribir nada:
 * si algo no cuadra, no se toca el almacenamiento y se lanza el error.
 */
export async function restoreBackup(bytes: Uint8Array): Promise<ImportResult> {
  const sheets = await decodeXlsx(bytes);
  const sessions = parseSessionsSheet(requireSheet(sheets, SHEET_SESSIONS));
  const { config, defaultRest } = parseConfigSheet(requireSheet(sheets, SHEET_CONFIG));
  const prefsSheetFound = sheets.find((s) => norm(s.name) === norm(SHEET_PREFS));
  const prefs = prefsSheetFound ? parsePrefsSheet(prefsSheetFound) : null;

  const addedSessions = mergeSessions(sessions);
  saveConfig(config);
  saveSeriesRestDefault(defaultRest);
  if (prefs) setPrefs(prefs);
  refreshConfigForm();

  return {
    addedSessions,
    totalSessions: loadSessions().length,
    restoredConfig: true,
    restoredPrefs: prefs !== null,
  };
}
