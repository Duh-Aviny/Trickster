import { describe, expect, it } from 'vitest';
import {
  APP_ORIGIN,
  buildCsp,
  isAllowedNavigation,
  isPermissionAllowed,
  isPermissionCheckAllowed,
  safeRendererPath,
} from './security';
import { parseProfileArg } from './profile';

describe('CSP', () => {
  it('produção é estrita (sem inline/eval, nada externo)', () => {
    const csp = buildCsp('production');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toMatch(/https?:/);
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('desenvolvimento libera só o necessário para o Vite', () => {
    const csp = buildCsp('development', 'http://localhost:5173');
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain('ws://localhost:5173');
    expect(csp).not.toContain('unsafe-eval');
  });
});

describe('navegação', () => {
  it('permite só a própria origem', () => {
    expect(isAllowedNavigation(`${APP_ORIGIN}/index.html`)).toBe(true);
    expect(isAllowedNavigation('https://example.com')).toBe(false);
    expect(isAllowedNavigation('file:///C:/Windows/system32')).toBe(false);
    expect(isAllowedNavigation('app://outro-host/index.html')).toBe(false);
    expect(isAllowedNavigation('javascript:alert(1)')).toBe(false);
    expect(isAllowedNavigation('não é url')).toBe(false);
  });

  it('em desenvolvimento aceita o servidor do Vite', () => {
    expect(isAllowedNavigation('http://localhost:5173/x', 'http://localhost:5173')).toBe(true);
    expect(isAllowedNavigation('http://localhost:9999/x', 'http://localhost:5173')).toBe(false);
  });
});

describe('permissões', () => {
  it('Etapa 2: nenhuma permissão liberada', () => {
    for (const p of ['media', 'geolocation', 'notifications', 'clipboard-read', 'openExternal']) {
      expect(isPermissionAllowed(p)).toBe(false);
    }
  });
});

describe('consulta de permissão para o vídeo usar a placa do Radmin (D-098)', () => {
  it('consulta "media" diz sim (não liga nada)', () => {
    expect(isPermissionCheckAllowed('media')).toBe(true);
    expect(isPermissionCheckAllowed('geolocation')).toBe(false);
  });
});

describe('permissões da Etapa 4', () => {
  it('só captura de tela e tela cheia', () => {
    expect(isPermissionAllowed('display-capture')).toBe(true);
    expect(isPermissionAllowed('fullscreen')).toBe(true);
  });
});

describe('microfone (Etapa 5)', () => {
  it('só áudio: microfone sim, câmera nunca', () => {
    expect(isPermissionAllowed('media', ['audio'])).toBe(true);
    expect(isPermissionAllowed('media', ['video'])).toBe(false);
    expect(isPermissionAllowed('media', ['audio', 'video'])).toBe(false);
    expect(isPermissionAllowed('media', [])).toBe(false);
    expect(isPermissionAllowed('media')).toBe(false);
  });
});

describe('arquivos da interface (app://)', () => {
  it('resolve caminhos normais', () => {
    expect(safeRendererPath(`${APP_ORIGIN}/`)).toBe('index.html');
    expect(safeRendererPath(`${APP_ORIGIN}/index.html`)).toBe('index.html');
    expect(safeRendererPath(`${APP_ORIGIN}/assets/a.js`)).toBe('assets/a.js');
  });

  it('"../" literal é normalizado pela URL e continua dentro da pasta', () => {
    expect(safeRendererPath(`${APP_ORIGIN}/../secret`)).toBe('secret');
    expect(safeRendererPath(`${APP_ORIGIN}/assets/../../index.html`)).toBe('index.html');
    expect(safeRendererPath(`${APP_ORIGIN}/%2e%2e/secret`)).toBe('secret');
  });

  it('recusa tentativas de sair da pasta', () => {
    for (const bad of [
      `${APP_ORIGIN}/assets/..%2f..%2fsecret`,
      `${APP_ORIGIN}/a%5c..%5csecret`,
      `${APP_ORIGIN}/a%00.js`,
      `${APP_ORIGIN}/%E0%A4%A`,
      'app://outro/index.html',
      'file:///etc/passwd',
    ]) {
      expect(safeRendererPath(bad), bad).toBeNull();
    }
  });
});

describe('perfil (duas cópias no mesmo PC)', () => {
  it('padrão é "principal"', () => {
    expect(parseProfileArg(['exe'])).toBe('principal');
  });
  it('aceita nome simples', () => {
    expect(parseProfileArg(['exe', '--perfil=Teste2'])).toBe('teste2');
  });
  it('ignora nomes perigosos', () => {
    for (const bad of ['../x', 'a/b', 'a\\b', '', 'x'.repeat(40), 'c:']) {
      expect(parseProfileArg(['exe', `--perfil=${bad}`])).toBe('principal');
    }
  });
});
