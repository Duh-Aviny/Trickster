import { useEffect, type CSSProperties } from 'react';
import { playUiSound } from './audio/ui-sounds';
import { ControlAskDialog, ControlOverlay } from './components/Control';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  JoinToasts,
  NameDialog,
  NoticeToast,
  NovidadesDialog,
  SmallToast,
} from './components/Dialogs';
import { RightPanel } from './components/RightPanel';
import { RoomAudio } from './components/RoomAudio';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';
import { MainArea } from './pages/Pages';
import { useAppStore } from './store';

/**
 * Estrutura da janela no estilo Discord (D-021): salas e perfil à esquerda, Início ou sala no
 * meio, quem está na rede à direita; Ajustes numa janela por cima (0.4.12). Visual inspirado em um baralho.
 */
export function App() {
  const init = useAppStore((s) => s.init);
  const settings = useAppStore((s) => s.settings);
  const loadAppInfo = useAppStore((s) => s.loadAppInfo);
  const columns = useAppStore((s) => s.columns);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const notesVersion = useAppStore((s) => s.update?.notes ?? null);

  useEffect(() => init(), [init]);
  useEffect(() => {
    void loadAppInfo();
  }, [loadAppInfo]);
  // Som de clique em qualquer botão (D-105; nada ao passar o mouse).
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const btn = (e.target as Element | null)?.closest?.('button');
      if (btn && !(btn as HTMLButtonElement).disabled) playUiSound('clique');
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  const needsName = settings.status === 'ready' && settings.data.displayName === null;

  const shellStyle = {
    ...(columns.side !== null ? { '--side-w': `${columns.side}px` } : {}),
    ...(columns.right !== null ? { '--right-w': `${columns.right}px` } : {}),
  } as CSSProperties;

  return (
    <div className="window">
      <TitleBar />
      <div className="app-shell" style={shellStyle}>
        <Sidebar />
        <main className="main-area">
          <ErrorBoundary>
            <MainArea />
          </ErrorBoundary>
        </main>
        <RightPanel />
      </div>
      {needsName && <NameDialog />}
      {settingsOpen && !needsName && (
        <ErrorBoundary>
          <SettingsDialog section={settingsOpen} />
        </ErrorBoundary>
      )}
      {notesVersion && !needsName && <NovidadesDialog version={notesVersion} />}
      <NoticeToast />
      <JoinToasts />
      <SmallToast />
      <ControlAskDialog />
      <ControlOverlay />
      <RoomAudio />
    </div>
  );
}
