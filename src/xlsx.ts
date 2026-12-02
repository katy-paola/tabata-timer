/**
 * Escritor y lector de archivos XLSX (Open XML) sin dependencias.
 *
 * Un .xlsx es un ZIP con XML dentro. Aquí se genera el ZIP con las entradas
 * "almacenadas" (sin comprimir) y se leen también entradas comprimidas con
 * deflate (los archivos que alguien reabre y vuelve a guardar en Excel).
 */

export type Cell = string | number | null;

export interface SheetData {
  /** Nombre de la hoja: máximo 31 caracteres y sin []:*?/\ */
  name: string;
  rows: Cell[][];
}

export interface ZipEntry {
  name: string;
  /** Datos de la entrada. Si method es 8, deben venir ya comprimidos. */
  data: Uint8Array;
  /** 0 = almacenado, 8 = deflate. */
  method?: 0 | 8;
  /** Tamaño original. Requerido si method es 8. */
  size?: number;
}

export const MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NS_CT = 'http://schemas.openxmlformats.org/package/2006/content-types';

const BAD_FILE = 'El archivo no es un XLSX válido.';

/* ---------- CRC32 y ZIP ---------- */

let crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  crcTable = table;
  return table;
}

export function crc32(data: Uint8Array): number {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = table[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(when: Date): { time: number; date: number } {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  return { time, date };
}

/** Crea un ZIP con las entradas dadas (por defecto, almacenadas). */
export function zip(entries: ZipEntry[], when: Date = new Date()): Uint8Array {
  if (entries.length === 0) throw new Error('ZIP: no hay entradas.');
  const encoder = new TextEncoder();
  const { time, date } = dosDateTime(when);
  const prepared = entries.map((e) => ({
    name: encoder.encode(e.name),
    data: e.data,
    method: e.method ?? 0,
    size: e.size ?? e.data.length,
    crc: crc32(e.data),
  }));

  let size = 0;
  for (const e of prepared) size += 30 + e.name.length + e.data.length;
  size += 46 * prepared.length + prepared.reduce((sum, e) => sum + e.name.length, 0);
  size += 22;

  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let offset = 0;
  const central: { nameLen: number; crc: number; csize: number; usize: number; method: number; local: number }[] = [];

  for (const e of prepared) {
    const local = offset;
    view.setUint32(offset, 0x04034b50, true); offset += 4;
    view.setUint16(offset, 20, true); offset += 2; // versión requerida
    view.setUint16(offset, 0x0800, true); offset += 2; // nombres en UTF-8
    view.setUint16(offset, e.method, true); offset += 2;
    view.setUint16(offset, time, true); offset += 2;
    view.setUint16(offset, date, true); offset += 2;
    view.setUint32(offset, e.crc, true); offset += 4;
    view.setUint32(offset, e.data.length, true); offset += 4;
    view.setUint32(offset, e.size, true); offset += 4;
    view.setUint16(offset, e.name.length, true); offset += 2;
    view.setUint16(offset, 0, true); offset += 2;
    out.set(e.name, offset); offset += e.name.length;
    out.set(e.data, offset); offset += e.data.length;
    central.push({ nameLen: e.name.length, crc: e.crc, csize: e.data.length, usize: e.size, method: e.method, local });
  }

  const centralOffset = offset;
  for (const e of prepared) {
    const c = central[central.indexOf(e as never)];
    void c;
    break;
  }

  // El orden de `central` coincide con el de `prepared`.
  for (let i = 0; i < prepared.length; i++) {
    const e = prepared[i];
    const c = central[i];
    view.setUint32(offset, 0x02014b50, true); offset += 4;
    view.setUint16(offset, 20, true); offset += 2; // hecho por
    view.setUint16(offset, 20, true); offset += 2; // requerido
    view.setUint16(offset, 0x0800, true); offset += 2;
    view.setUint16(offset, c.method, true); offset += 2;
    view.setUint16(offset, time, true); offset += 2;
    view.setUint16(offset, date, true); offset += 2;
    view.setUint32(offset, c.crc, true); offset += 4;
    view.setUint32(offset, c.csize, true); offset += 4;
    view.setUint32(offset, c.usize, true); offset += 4;
    view.setUint16(offset, c.nameLen, true); offset += 2;
    view.setUint16(offset, 0, true); offset += 2; // extra
    view.setUint16(offset, 0, true); offset += 2; // comentario
    view.setUint16(offset, 0, true); offset += 2; // disco
    view.setUint16(offset, 0, true); offset += 2; // atributos internos
    view.setUint32(offset, 0, true); offset += 4; // atributos externos
    view.setUint32(offset, c.local, true); offset += 4;
    out.set(e.name, offset); offset += e.name.length;
  }
  const centralSize = offset - centralOffset;

  view.setUint32(offset, 0x06054b50, true); offset += 4;
  view.setUint16(offset, 0, true); offset += 2;
  view.setUint16(offset, 0, true); offset += 2;
  view.setUint16(offset, prepared.length, true); offset += 2;
  view.setUint16(offset, prepared.length, true); offset += 2;
  view.setUint32(offset, centralSize, true); offset += 4;
  view.setUint32(offset, centralOffset, true); offset += 4;
  view.setUint16(offset, 0, true); offset += 2;
  return out;
}

/** Descomprime datos deflate-raw (lo que usan los archivos reabiertos en Excel). */
export async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const make = (globalThis as { DecompressionStream?: new (format: string) => TransformStream }).DecompressionStream;
  if (!make) throw new Error('Este navegador no puede leer archivos comprimidos (requiere iOS 16.4 o superior).');
  const stream = new Blob([new Uint8Array(data).buffer]).stream().pipeThrough(new make('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

/** Lee las entradas de un ZIP (almacenadas o comprimidas con deflate). */
export async function unzip(input: Uint8Array): Promise<Map<string, Uint8Array>> {
  if (input.length < 22) throw new Error(BAD_FILE);
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const decoder = new TextDecoder();

  let eocd = -1;
  const lowest = Math.max(0, input.length - 22 - 65535);
  for (let i = input.length - 22; i >= lowest; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(BAD_FILE);

  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (cdOffset >= input.length) throw new Error(BAD_FILE);

  const result = new Map<string, Uint8Array>();
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > input.length || view.getUint32(p, true) !== 0x02014b50) throw new Error(BAD_FILE);
    const method = view.getUint16(p + 10, true);
    const csize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = decoder.decode(input.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    if (local + 30 > input.length || view.getUint32(local, true) !== 0x04034b50) throw new Error(BAD_FILE);
    const lNameLen = view.getUint16(local + 26, true);
    const lExtraLen = view.getUint16(local + 28, true);
    const start = local + 30 + lNameLen + lExtraLen;
    if (start + csize > input.length) throw new Error(BAD_FILE);
    const raw = input.subarray(start, start + csize);
    const data = method === 0 ? raw.slice() : method === 8 ? await inflateRaw(raw) : null;
    if (data) result.set(name, data);
  }
  return result;
}

/* ---------- XML ---------- */

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (full, code: string) => {
    if (code === 'amp') return '&';
    if (code === 'lt') return '<';
    if (code === 'gt') return '>';
    if (code === 'quot') return '"';
    if (code === 'apos') return "'";
    const n = code[0] === '#' ? (code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)) : NaN;
    return Number.isFinite(n) ? String.fromCodePoint(n) : full;
  });
}

function parseAttrs(raw: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw))) attrs.set(match[1], match[2] ?? match[3] ?? '');
  return attrs;
}

/** Convierte la referencia de celda "B3" a índices base 0. */
function parseCellRef(ref: string): { row: number; col: number } | null {
  const match = /^([A-Za-z]+)(\d+)$/.exec(ref.trim());
  if (!match) return null;
  let col = 0;
  for (const ch of match[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(match[2]) - 1, col: col - 1 };
}

function columnLabel(index: number): string {
  let n = index + 1;
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

/* ---------- Escritura ---------- */

function assertSheetName(name: string): void {
  if (!name || name.length > 31 || /[[\]:*?/\\]/.test(name)) {
    throw new Error(`Nombre de hoja no válido: "${name}".`);
  }
}

function worksheetXml(sheet: SheetData): string {
  const rows = sheet.rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          if (cell === null || cell === undefined || cell === '') return '';
          const ref = `${columnLabel(c)}${r + 1}`;
          if (typeof cell === 'number') {
            if (!Number.isFinite(cell)) throw new Error(`Valor no válido en ${ref}.`);
            return `<c r="${ref}"><v>${cell}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
        })
        .join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="${NS_MAIN}"><sheetData>${rows}</sheetData></worksheet>`
  );
}

function workbookXml(sheets: SheetData[]): string {
  const list = sheets
    .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets>${list}</sheets></workbook>`
  );
}

function workbookRelsXml(sheets: SheetData[]): string {
  const items = sheets
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="${NS_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join('');
  const styles = `<Relationship Id="rIdStyles" Type="${NS_REL}/styles" Target="styles.xml"/>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${NS_PKG_REL}">${items}${styles}</Relationships>`;
}

function contentTypesXml(sheets: SheetData[]): string {
  const overrides = sheets
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="${NS_CT}">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    overrides +
    `</Types>`
  );
}

const ROOT_RELS_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="${NS_PKG_REL}">` +
  `<Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/>` +
  `</Relationships>`;

const STYLES_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="${NS_MAIN}">` +
  `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

/** Genera un archivo XLSX con las hojas dadas. */
export function encodeXlsx(sheets: SheetData[], when: Date = new Date()): Uint8Array {
  if (sheets.length === 0) throw new Error('XLSX: se necesita al menos una hoja.');
  for (const sheet of sheets) assertSheetName(sheet.name);
  const encoder = new TextEncoder();
  const entries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml(sheets)) },
    { name: '_rels/.rels', data: encoder.encode(ROOT_RELS_XML) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml(sheets)) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml(sheets)) },
    { name: 'xl/styles.xml', data: encoder.encode(STYLES_XML) },
    ...sheets.map((sheet, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: encoder.encode(worksheetXml(sheet)),
    })),
  ];
  return zip(entries, when);
}

/* ---------- Lectura ---------- */

function cellValue(type: string | undefined, inner: string, shared: string[]): Cell | null {
  if (type === 'inlineStr') {
    const texts = Array.from(inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g), (m) => unescapeXml(m[1]));
    return texts.length === 0 ? null : texts.join('') || null;
  }
  const match = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
  if (!match) return null;
  const raw = unescapeXml(match[1]);
  if (raw === '') return null;
  if (type === 's') {
    const index = Number(raw);
    return Number.isInteger(index) && index >= 0 && index < shared.length ? shared[index] : null;
  }
  if (type === 'str' || type === 'e') return raw;
  if (type === 'b') return raw === '1' || raw.toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
  const num = Number(raw);
  return Number.isFinite(num) ? num : raw;
}

function parseWorksheet(xml: string, shared: string[]): Cell[][] {
  const cells = new Map<string, Cell>();
  const re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let match: RegExpExecArray | null;
  let autoRow = 0;
  let autoCol = 0;
  while ((match = re.exec(xml))) {
    const attrs = parseAttrs(match[1]);
    const ref = attrs.get('r');
    let row: number;
    let col: number;
    if (ref) {
      const parsed = parseCellRef(ref);
      if (!parsed) continue;
      row = parsed.row;
      col = parsed.col;
      autoRow = row;
      autoCol = col + 1;
    } else {
      row = autoRow;
      col = autoCol++;
    }
    if (row < 0 || col < 0 || row > 100_000 || col > 1000) continue;
    const value = cellValue(attrs.get('t'), match[2] ?? '', shared);
    if (value !== null) cells.set(`${row},${col}`, value);
  }

  let maxRow = -1;
  let maxCol = -1;
  for (const key of cells.keys()) {
    const comma = key.indexOf(',');
    const row = Number(key.slice(0, comma));
    const col = Number(key.slice(comma + 1));
    if (row > maxRow) maxRow = row;
    if (col > maxCol) maxCol = col;
  }
  const rows: Cell[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const row: Cell[] = [];
    for (let c = 0; c <= maxCol; c++) row.push(cells.get(`${r},${c}`) ?? null);
    rows.push(row);
  }
  return rows;
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const re = /<si\b([^>]*)>([\s\S]*?)<\/si>|<si\b([^>]*)\/>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml))) {
    const inner = match[2] ?? '';
    const texts = Array.from(inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g), (m) => unescapeXml(m[1]));
    out.push(texts.join(''));
  }
  return out;
}

function resolvePart(target: string): string {
  const clean = target.replace(/^\//, '');
  return clean.startsWith('xl/') ? clean : `xl/${clean}`;
}

/** Lee un XLSX y devuelve sus hojas en el orden del libro. */
export async function decodeXlsx(input: Uint8Array): Promise<SheetData[]> {
  const files = await unzip(input);
  const workbook = files.get('xl/workbook.xml');
  const rels = files.get('xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) throw new Error(BAD_FILE);

  const relTargets = new Map<string, string>();
  const relRe = /<Relationship\b([^>]*?)\/?>/g;
  let relMatch: RegExpExecArray | null;
  while ((relMatch = relRe.exec(new TextDecoder().decode(rels)))) {
    const attrs = parseAttrs(relMatch[1]);
    const id = attrs.get('Id');
    const target = attrs.get('Target');
    if (id && target) relTargets.set(id, resolvePart(target));
  }

  const decoder = new TextDecoder();
  const sharedFile = files.get('xl/sharedStrings.xml');
  const shared = sharedFile ? parseSharedStrings(decoder.decode(sharedFile)) : [];

  const sheets: SheetData[] = [];
  const sheetRe = /<sheet\b([^>]*?)\/?>/g;
  let sheetMatch: RegExpExecArray | null;
  const workbookXmlText = decoder.decode(workbook);
  while ((sheetMatch = sheetRe.exec(workbookXmlText))) {
    const attrs = parseAttrs(sheetMatch[1]);
    const name = attrs.get('name');
    const rid = attrs.get('r:id') ?? attrs.get('id');
    if (!name || !rid) continue;
    const part = relTargets.get(rid);
    const xml = part ? files.get(part) : null;
    if (!xml) throw new Error(BAD_FILE);
    sheets.push({ name, rows: parseWorksheet(decoder.decode(xml), shared) });
  }
  if (sheets.length === 0) throw new Error(BAD_FILE);
  return sheets;
}
