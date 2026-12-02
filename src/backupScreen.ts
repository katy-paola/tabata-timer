/**
 * Pantalla de Ajustes: exportar e importar respaldo (.xlsx).
 *
 * El botón de importar pide confirmación con dos toques antes de abrir el
 * selector de archivo, porque la importación sustituye la configuración.
 */
import { createBackup, restoreBackup, type BackupFile } from './backup';
import { MIME_TYPE } from './xlsx';

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function isTouchDevice(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

/** Entrega el archivo: hoja de compartir en móvil, descarga en el resto. */
async function deliver(backup: BackupFile): Promise<void> {
  const blob = new Blob([new Uint8Array(backup.bytes).buffer], { type: MIME_TYPE });
  const file = new File([blob], backup.filename, { type: MIME_TYPE });
  const canShare = typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
  if (isTouchDevice() && canShare && navigator.canShare({ files: [file] })) {
    await navigator.share({ files: [file], title: 'Respaldo de Tabata Timer' });
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = backup.filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function initBackupScreen(): void {
  const exportBtn = el<HTMLButtonElement>('export-backup');
  const importBtn = el<HTMLButtonElement>('import-backup');
  const fileInput = el<HTMLInputElement>('backup-file');
  const status = el<HTMLParagraphElement>('backup-status');

  if (!exportBtn || !importBtn || !fileInput || !status) return;

  function setStatus(text: string, isError = false): void {
    status.textContent = text;
    status.hidden = false;
    status.classList.toggle('error', isError);
  }

  exportBtn.addEventListener('click', () => {
    try {
      const backup = createBackup();
      deliver(backup).then(
        () => setStatus(`Respaldo exportado con ${backup.sessionCount} sesiones: ${backup.filename}`),
        (error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') setStatus('Exportación cancelada.');
          else setStatus(error instanceof Error ? error.message : 'No se pudo exportar el respaldo.', true);
        }
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'No se pudo exportar el respaldo.', true);
    }
  });

  importBtn.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    void (async () => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const result = await restoreBackup(bytes);
        const history =
          result.addedSessions > 0
            ? `${result.addedSessions} sesiones nuevas (total ${result.totalSessions})`
            : `tus ${result.totalSessions} sesiones ya estaban`;
        setStatus(
          `Respaldo importado: ${history}. Configuración restaurada${
            result.restoredPrefs ? ' con preferencias' : ''
          }.`
        );
      } catch (error) {
        setStatus(error instanceof Error ? error.message : 'No se pudo leer el archivo.', true);
      }
    })();
  });
}
