import { describe, expect, it } from 'vitest';
import { crc32, decodeXlsx, encodeXlsx, unzip, zip, type SheetData } from './xlsx';

function text(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/** Comprime con deflate-raw para probar la lectura de archivos comprimidos. */
async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([new Uint8Array(data).buffer])
    .stream()
    .pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

describe('ZIP', () => {
  it('calcula el CRC32 conocido', () => {
    // CRC32 de "123456789" (vector de prueba estándar).
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('empaqueta y desempaqueta entradas almacenadas', async () => {
    const bytes = zip([
      { name: 'a.txt', data: new TextEncoder().encode('hola') },
      { name: 'carpeta/b.txt', data: new TextEncoder().encode('adiós') },
    ]);
    const entries = await unzip(bytes);
    expect(text(entries.get('a.txt')!)).toBe('hola');
    expect(text(entries.get('carpeta/b.txt')!)).toBe('adiós');
    expect(entries.size).toBe(2);
  });

  it('rechaza archivos que no son un ZIP', async () => {
    await expect(unzip(new TextEncoder().encode('esto no es un zip'))).rejects.toThrow();
  });
});

describe('XLSX', () => {
  const sheets: SheetData[] = [
    { name: 'Sesiones', rows: [['Fecha', 'Estado'], ['2026-12-01 10:00:00', 'Completado'], [null, 42]] },
    { name: 'Configuración', rows: [['Parámetro', 'Valor'], ['Trabajo por ejercicio (s)', 20]] },
  ];

  it('guarda y recupera hojas, textos y números', async () => {
    const decoded = await decodeXlsx(encodeXlsx(sheets));
    expect(decoded.map((s) => s.name)).toEqual(['Sesiones', 'Configuración']);
    expect(decoded[0].rows[0]).toEqual(['Fecha', 'Estado']);
    expect(decoded[0].rows[1]).toEqual(['2026-12-01 10:00:00', 'Completado']);
    expect(decoded[0].rows[2]).toEqual([null, 42]);
    expect(decoded[1].rows[1][1]).toBe(20);
  });

  it('escapa caracteres XML especiales', async () => {
    const decoded = await decodeXlsx(encodeXlsx([{ name: 'Hoja1', rows: [['a<b & "c" \'d\'']] }]));
    expect(decoded[0].rows[0][0]).toBe('a<b & "c" \'d\'');
  });

  it('rechaza nombres de hoja no válidos', () => {
    expect(() => encodeXlsx([{ name: 'mala:nombre', rows: [[]] }])).toThrow();
    expect(() => encodeXlsx([{ name: '', rows: [[]] }])).toThrow();
    expect(() => encodeXlsx([])).toThrow();
  });

  it('rechaza valores no finitos', () => {
    expect(() => encodeXlsx([{ name: 'Hoja1', rows: [[Number.NaN]] }])).toThrow();
  });

  it('rechaza un archivo que no es un XLSX', async () => {
    await expect(decodeXlsx(new TextEncoder().encode('archivo cualquiera'))).rejects.toThrow();
  });

  it('lee un ZIP con entradas comprimidas (deflate)', async () => {
    // Simula un archivo reabierto y guardado en Excel: method 8.
    const payload = new TextEncoder().encode('contenido comprimido '.repeat(10));
    const compressed = await deflateRaw(payload);
    const bytes = zip([{ name: 'xl/workbook.xml', data: compressed, method: 8, size: payload.length }]);
    const entries = await unzip(bytes);
    expect(text(entries.get('xl/workbook.xml')!)).toBe('contenido comprimido '.repeat(10));
  });
});
