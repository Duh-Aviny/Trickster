import { describe, expect, it } from 'vitest';
import { canUninstall, UNINSTALLER_NAME, uninstallerPath } from './uninstall';

describe('desinstalar pelo botão', () => {
  const exe = 'C:/Users/x/AppData/Local/Programs/Trickster/Trickster.exe';
  it('o desinstalador é o do instalador, ao lado do programa', () => {
    expect(uninstallerPath(exe).replaceAll('\\', '/')).toBe(
      `C:/Users/x/AppData/Local/Programs/Trickster/${UNINSTALLER_NAME}`,
    );
    expect(UNINSTALLER_NAME).toBe('Desinstalar Trickster.exe');
  });

  it('só aparece no programa instalado no Windows', () => {
    const has = () => true;
    const none = () => false;
    expect(canUninstall(true, 'win32', exe, has)).toBe(true);
    expect(canUninstall(true, 'win32', exe, none)).toBe(false); // versão portátil
    expect(canUninstall(false, 'win32', exe, has)).toBe(false); // desenvolvimento/testes
    expect(canUninstall(true, 'linux', exe, has)).toBe(false);
  });
});
