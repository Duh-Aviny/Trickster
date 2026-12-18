import { createPortal } from 'react-dom';
import type { RoomMemberView } from '@tf/protocol';
import { SEPARATE_ROOT_ID } from '../float';
import { t } from '../i18n/pt-BR';
import type { WatchView } from '../rtc';
import { useAppStore } from '../store';
import { Avatar } from './Avatar';
import { useStreamControl } from './Control';
import { StreamView } from './Share';

/**
 * Tela separada (0.5.3, D-200): a transmissão numa janela comum do Windows (encaixe, Win + setas,
 * layouts do Windows 11, maximizar, barra de tarefas — tudo do sistema). Aqui só o conteúdo:
 * a barra de cima no tema do app (por onde se arrasta; os 3 botões são do Windows) e a mesma
 * tela da mesa, com rodinha = zoom, clique duplo = tela cheia e botão direito = opções.
 */
export function SeparateWindow({ person, watch }: { person: RoomMemberView; watch: WatchView }) {
  const win = useAppStore((s) => s.separateWins[person.id]);
  const target = win && !win.closed ? win.document.getElementById(SEPARATE_ROOT_ID) : null;
  if (!win || !target) return null;
  return createPortal(<SeparateContent person={person} watch={watch} />, target);
}

function SeparateContent({ person, watch }: { person: RoomMemberView; watch: WatchView }) {
  const watchFn = useAppStore((s) => s.watch);
  const unwatch = useAppStore((s) => s.unwatch);
  const openFloat = useAppStore((s) => s.openFloat);
  const closeSeparate = useAppStore((s) => s.closeSeparate);
  const setFullscreen = useAppStore((s) => s.setFullscreen);
  const fullId = useAppStore((s) => s.fullId);
  const ctl = useStreamControl(person.id);
  return (
    <div className="sep-shell" data-testid="separate-window">
      <header className="sep-bar">
        <Avatar name={person.name} avatar={person.avatar} small />
        <span className="sep-name">{person.name}</span>
        <span className="sep-app">Trickster</span>
      </header>
      <div className="sep-body">
        <StreamView
          compact
          noWho
          title={t.assistir.telaDe(person.name)}
          person={person.name}
          stream={watch.stream}
          status={watch.status}
          reason={watch.reason}
          stats={watch.stats}
          paused={fullId !== null && fullId !== person.id}
          onClose={() => unwatch(person.id)}
          onRetry={() => watchFn(person.id)}
          onFloat={() => openFloat(person.id)}
          onBack={() => closeSeparate(person.id)}
          onFullscreenChange={(on) => setFullscreen(person.id, on)}
          control={ctl}
        />
      </div>
    </div>
  );
}
