import { registerSW } from 'virtual:pwa-register';
import { initConfigScreen } from './configScreen';
import { initBackupScreen } from './backupScreen';
import { initHistoryScreen, renderProgreso } from './historyScreen';
import { checkInterruptedSession, initTrainingScreen, isTrainingActive, startWorkout } from './trainingScreen';
import { show } from './screens';

const hadController = !!navigator.serviceWorker?.controller;
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  // Una versión nueva tomó el control: se recarga para mostrarla, salvo durante un entrenamiento.
  if (hadController && !isTrainingActive()) window.location.reload();
});

registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') registration.update();
    });
  },
});

initTrainingScreen();
initHistoryScreen();
initConfigScreen((config) => startWorkout(config));
initBackupScreen();

/**
 * Con el teclado virtual abierto el menú fijo abajo no tiene sentido
 * (taparía el teclado): se oculta hasta que el teclado desaparece.
 */
function initKeyboardNav(): void {
  const nav = document.getElementById('bottom-nav');
  if (!nav) return;

  const isKeyboardInput = (el: Element | null): el is HTMLInputElement =>
    el instanceof HTMLInputElement &&
    !el.disabled &&
    !el.readOnly &&
    ['number', 'text', 'search', 'email', 'url', 'tel', 'decimal'].includes(el.type);

  /** El viewport visual encoge cuando el teclado cubre la pantalla. */
  const keyboardCoversViewport = (): boolean => {
    const vv = window.visualViewport;
    return !!vv && window.innerHeight - vv.height > 120;
  };

  const update = (): void => {
    document.body.classList.toggle('keyboard-open', keyboardCoversViewport() || isKeyboardInput(document.activeElement));
  };

  document.addEventListener('focusin', update);
  // Al salir del campo el foco aún no cambió: se comprueba en el siguiente tick.
  document.addEventListener('focusout', () => window.setTimeout(update, 0));
  window.visualViewport?.addEventListener('resize', update);
  window.visualViewport?.addEventListener('scroll', update);
}

initKeyboardNav();

document.querySelectorAll<HTMLButtonElement>('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab as 'entrenar' | 'progreso' | 'ajustes' | undefined;
    if (!tab) return;
    if (tab === 'progreso') renderProgreso();
    show(tab);
  });
});

renderProgreso();
show('entrenar');
checkInterruptedSession();