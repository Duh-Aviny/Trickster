import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';

/**
 * Desinstalar pelo botão da tela Sobre (Etapa 5-Desinstalar, D-122/D-123).
 * O desinstalador é o do próprio instalador ("Desinstalar Trickster.exe", ao lado do
 * programa). Ele apaga a pasta instalada, os atalhos, a entrada no Windows e a pasta de dados.
 */

export const UNINSTALLER_NAME = 'Desinstalar Trickster.exe';

export function uninstallerPath(execPath: string): string {
  return join(dirname(execPath), UNINSTALLER_NAME);
}

/** Só existe no programa instalado no Windows (nunca na versão portátil nem em testes). */
export function canUninstall(
  isPackaged: boolean,
  platform: string,
  execPath: string,
  exists: (p: string) => boolean,
): boolean {
  return isPackaged && platform === 'win32' && exists(uninstallerPath(execPath));
}

/**
 * Inicia o desinstalador sozinho (sem esperar por ele), em modo silencioso: a confirmação já
 * foi feita na janelinha do programa e o desinstalador só mostra o aviso final.
 */
export function launchUninstaller(execPath: string): void {
  const child = spawn(uninstallerPath(execPath), ['/S'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
}
