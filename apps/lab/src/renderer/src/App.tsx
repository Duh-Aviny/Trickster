import { useEffect, useState } from 'react';
import { call, errMsg } from './api';
import { T1SomPorApp } from './tests/T1SomPorApp';
import { T2PlanoB } from './tests/T2PlanoB';
import { T3MouseTeclado } from './tests/T3MouseTeclado';
import { T4QuemMexeu } from './tests/T4QuemMexeu';
import { T5Tela } from './tests/T5Tela';
import { T6Radmin, T7Dispositivos } from './tests/T6T7';
import { T8Microfone } from './tests/T8Microfone';
import { ToolGhosts, ToolLog, ToolMic, ToolNet, ToolSounds } from './tools/Tools';

interface Info {
  appVersion: string;
  platform: string;
  osRelease: string;
  electron: string;
  labDir: string;
  tfAudio: { ok: boolean; data?: { windows?: { build: number } }; error?: string };
  displays: {
    id: number;
    bounds: { width: number; height: number };
    scaleFactor: number;
    primary: boolean;
  }[];
}

export function App() {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call<Info>('lab:info')
      .then(setInfo)
      .catch((e: unknown) => setError(errMsg(e)));
  }, []);

  const build = info?.tfAudio.ok ? info.tfAudio.data?.windows?.build : undefined;

  return (
    <div className="lab">
      <header className="lab-head">
        <div>
          <h1>Trickster — Laboratório</h1>
          <p className="muted">
            Caixa de ferramentas para diagnosticar problemas (só para nós, não vai para os amigos).
            Arquivos ficam em <code>{info?.labDir ?? '…'}</code>
          </p>
        </div>
        <button type="button" onClick={() => void call('lab:open-folder')}>
          Abrir pasta de resultados
        </button>
      </header>
      {info && (
        <p className="env" data-testid="env">
          Windows {info.osRelease}
          {build ? ` (build ${build})` : ''} · Electron {info.electron} · monitores:{' '}
          {info.displays
            .map(
              (d) =>
                `${d.bounds.width}×${d.bounds.height}@${Math.round(d.scaleFactor * 100)}%${d.primary ? ' (principal)' : ''}`,
            )
            .join(', ')}{' '}
          · componente de som:{' '}
          {info.tfAudio.ok ? 'ok' : `indisponível (${info.tfAudio.error ?? ''})`}
        </p>
      )}
      {error && <p className="error">⚠️ {error}</p>}
      <h2 className="section">Ferramentas</h2>
      <main className="grid">
        <ToolLog />
        <ToolMic />
        <ToolSounds />
        <ToolNet />
        <ToolGhosts />
      </main>
      <details className="old-tests">
        <summary>Testes antigos (Etapa 2.5) — mouse, teclado, som, vídeo…</summary>
        <div className="grid">
          <T1SomPorApp />
          <T2PlanoB />
          <T3MouseTeclado />
          <T4QuemMexeu />
          <T5Tela />
          <T6Radmin />
          <T7Dispositivos />
          <T8Microfone />
        </div>
      </details>
    </div>
  );
}
