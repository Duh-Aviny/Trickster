import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  MAX_ROOM_PARTICIPANTS,
  ROOM_NAME_MAX,
  type NetSnapshot,
  type RoomMemberView,
} from '@tf/protocol';
import { t } from '../i18n/pt-BR';
import { useAppStore } from '../store';
import { CardIndex, SuitIcon } from '../theme/CardOrnaments';
import { Avatar } from './Avatar';
import type { WatchView } from '../rtc';
import {
  IconBack,
  IconCards,
  IconClose,
  IconCrown,
  IconExpand,
  IconLeave,
  IconPencil,
  IconPip,
  IconWindow,
  IconSliders,
  IconStop,
} from './Icons';
import { AppEye, HeartMark } from './Icons';
import { MicBadge } from './RightPanel';
import { useStreamControl } from './Control';
import { FloatWindow } from './FloatWindow';
import { SeparateWindow } from './SeparateWindow';
import { Mixer } from './Mixer';
import { MenuSlider, SharePicker, StreamView, Video } from './Share';
import {
  APPEAR_LATE,
  DEAL_GAP,
  DEAL_MS,
  DUR_IN,
  DUR_OUT,
  EASE,
  EASE_BACK,
  FLY_EASE,
  LEAVE_MS,
  MINI_KEY,
  MOVE_MS,
  MesaMotionContext,
  type Box,
  type MotionCue,
  SLIDE_EASE,
  SLIDE_MS,
  TRAVEL_EASE,
  TRAVEL_MS,
  TUCK_GAP,
  TUCK_MS,
  applyCue,
  arcKeyframes,
  canAnimate,
  clearFace,
  createMesaMotion,
  dealKeyframes,
  keepShareFrame,
  layoutBox,
  leaveKeyframes,
  measureMesa,
  reducedMotion,
  resizeEdge,
  resizedWidth,
  setResizing,
  sameBox,
  seatIndex,
  sizeFace,
  slideEmptySeat,
  slideKeyframes,
  stopAnimations,
  travelKeyframes,
  turnKeyframes,
} from './mesaMotion';

type Room = NonNullable<NetSnapshot['room']>;

/**
 * Menu do clique direito na carta (0.4.8): Assistir, volumes da voz e do som do PC (os mesmos
 * do menu da transmissão), Remover da sala (só o dono, com confirmação) e, na minha carta,
 * Editar perfil.
 */
export function CardMenu({
  m,
  pos,
  canRemove,
  onClose,
  fixed = false,
  floating: floatingProp,
}: {
  m: RoomMemberView;
  pos: { x: number; y: number };
  canRemove: boolean;
  onClose: () => void;
  /** 0.4.13: a tela desta pessoa está na janela flutuante. */
  floating?: boolean;
  /** 0.4.11: aberto pela lista da esquerda — posição na tela inteira. */
  fixed?: boolean;
}) {
  const watch = useAppStore((s) => s.watch);
  const unwatch = useAppStore((s) => s.unwatch);
  const openFloat = useAppStore((s) => s.openFloat);
  const closeFloat = useAppStore((s) => s.closeFloat);
  const openSeparate = useAppStore((s) => s.openSeparate);
  const closeSeparate = useAppStore((s) => s.closeSeparate);
  const inSeparate = useAppStore((s) => s.separateIds.includes(m.id));
  const setPendingFull = useAppStore((s) => s.setPendingFull);
  const act = useAppStore((s) => s.act);
  const openProfile = useAppStore((s) => s.openProfile);
  const floatId = useAppStore((s) => s.floatId);
  const isWatched = useAppStore((s) => s.rtc.watching.some((w) => w.sharerId === m.id));
  // "floating" = a tela está fora da mesa (janela flutuante ou Tela separada).
  const floating = floatingProp ?? (floatId === m.id || inSeparate);
  const watched = isWatched && !floating;
  const [confirm, setConfirm] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div
      ref={box}
      className="stream-menu card-menu"
      role="menu"
      aria-label={t.carta.menu(m.name)}
      data-testid="card-menu"
      style={fixed ? { position: 'fixed', left: pos.x, top: pos.y } : { left: pos.x, top: pos.y }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {confirm ? (
        <div className="cm-group confirm-box">
          <p>{t.carta.confirmar(m.name)}</p>
          <div className="row end">
            <button type="button" className="btn small" onClick={() => setConfirm(false)}>
              {t.carta.nao}
            </button>
            <button
              type="button"
              className="btn danger small"
              data-testid="btn-remove-member"
              onClick={() => {
                void act(() => window.tf.removeMember(m.id)).then(() => onClose());
              }}
            >
              {t.carta.sim}
            </button>
          </div>
        </div>
      ) : (
        <>
          {!m.isMe && m.sharing && floating && (
            <div className="cm-group">
              <button
                type="button"
                role="menuitem"
                className="cm-item"
                data-testid="menu-bring-back"
                onClick={() => {
                  if (inSeparate) closeSeparate(m.id);
                  else closeFloat();
                  onClose();
                }}
              >
                <IconBack size={15} />
                {t.mesa.trazer}
              </button>
              <button
                type="button"
                role="menuitem"
                className="cm-item"
                data-testid={inSeparate ? 'menu-float-card' : 'menu-separate-card'}
                onClick={() => {
                  if (inSeparate) openFloat(m.id);
                  else openSeparate(m.id);
                  onClose();
                }}
              >
                {inSeparate ? <IconPip size={15} /> : <IconWindow size={15} />}
                {inSeparate ? t.mesa.flutuante : t.mesa.separada}
              </button>
              <button
                type="button"
                role="menuitem"
                className="cm-item danger"
                onClick={() => {
                  unwatch(m.id);
                  onClose();
                }}
              >
                <IconClose size={15} />
                {t.mesa.parar}
              </button>
            </div>
          )}
          {!m.isMe && m.sharing && watched && (
            <div className="cm-group">
              <button
                type="button"
                role="menuitem"
                className="cm-item"
                onClick={() => {
                  openFloat(m.id);
                  onClose();
                }}
              >
                <IconPip size={15} />
                {t.mesa.flutuante}
              </button>
              <button
                type="button"
                role="menuitem"
                className="cm-item"
                data-testid="menu-separate-card"
                onClick={() => {
                  openSeparate(m.id);
                  onClose();
                }}
              >
                <IconWindow size={15} />
                {t.mesa.separada}
              </button>
              <button
                type="button"
                role="menuitem"
                className="cm-item danger"
                onClick={() => {
                  unwatch(m.id);
                  onClose();
                }}
              >
                <IconClose size={15} />
                {t.mesa.parar}
              </button>
            </div>
          )}
          {!m.isMe && m.sharing && !floating && !watched && (
            <div className="cm-group">
              <button
                type="button"
                role="menuitem"
                className="cm-item"
                data-testid="menu-watch"
                onClick={() => {
                  watch(m.id);
                  onClose();
                }}
              >
                <AppEye size={13} />
                {t.assistir.assistir}
              </button>
              <button
                type="button"
                role="menuitem"
                className="cm-item"
                data-testid="menu-full"
                onClick={() => {
                  setPendingFull(m.id);
                  watch(m.id);
                  onClose();
                }}
              >
                <IconExpand size={15} />
                {t.mesa.telaCheia}
              </button>
              <button
                type="button"
                role="menuitem"
                className="cm-item"
                data-testid="menu-float-card"
                onClick={() => {
                  watch(m.id);
                  openFloat(m.id);
                  onClose();
                }}
              >
                <IconPip size={15} />
                {t.mesa.flutuante}
              </button>
              <button
                type="button"
                role="menuitem"
                className="cm-item"
                data-testid="menu-separate-card"
                onClick={() => {
                  watch(m.id);
                  openSeparate(m.id);
                  onClose();
                }}
              >
                <IconWindow size={15} />
                {t.mesa.separada}
              </button>
            </div>
          )}
          {!m.isMe && (
            <div className="cm-group">
              <MenuSlider name={m.name} kind="voice" label={t.som.voz} />
              <MenuSlider name={m.name} kind="system" label={t.som.somPc} />
            </div>
          )}
          {(m.isMe || canRemove) && (
            <div className="cm-group">
              {m.isMe && (
                <button
                  type="button"
                  role="menuitem"
                  className="cm-item"
                  data-testid="menu-edit-profile"
                  onClick={() => {
                    openProfile(true);
                    onClose();
                  }}
                >
                  <IconPencil size={15} />
                  {t.perfil.abrir}
                </button>
              )}
              {!m.isMe && canRemove && (
                <button
                  type="button"
                  role="menuitem"
                  className="cm-item danger"
                  data-testid="menu-remove"
                  onClick={() => setConfirm(true)}
                >
                  <IconLeave size={15} />
                  {t.carta.remover}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

type Phase = 'card' | 'to-stream' | 'stream' | 'to-card' | 'from-mini';

/** O rosto de perfil da carta (frente). Também vai no voo da sua carta até a miniatura. */
function CardFace({
  m,
  speaking,
  floating = false,
  live = false,
  onWatch,
  clone = false,
}: {
  m: RoomMemberView;
  speaking: boolean;
  floating?: boolean;
  live?: boolean;
  onWatch?: () => void;
  /** Cópia só para a animação (sem marcações de teste nem botões). */
  clone?: boolean;
}) {
  const sub = m.isOwner ? t.sala.dono : m.connected ? t.sala.conectadoSub : t.sala.caiu;
  return (
    <>
      <span className="seat-frame" aria-hidden="true" />
      <CardIndex card={m.card} />
      <div className="seat-body">
        <Avatar name={m.name} avatar={m.avatar} large speaking={speaking} />
        <div className="seat-name">
          <span data-testid={clone ? undefined : `member-${m.name}`}>{m.name}</span>
          {m.isOwner && <IconCrown size={15} title={t.sala.dono} />}
        </div>
        <div className="seat-sub">
          {sub}
          {m.isMe && <span className="you-chip">{t.sala.voceTag}</span>}
          {!clone && <MicBadge mic={m.mic} />}
        </div>
        {floating && (
          <div className="seat-live">
            <span className="badge-watching" data-testid="badge-watching">
              <IconPip size={13} />
              {t.mesa.assistindo}
            </span>
          </div>
        )}
        {live && onWatch && (
          <div className="seat-actions">
            <button
              type="button"
              className="btn gold small"
              data-testid="btn-watch"
              onClick={onWatch}
            >
              <AppEye size={13} />
              {t.assistir.assistir}
            </button>
          </div>
        )}
      </div>
      {!clone && (
        <span className="seat-hint" aria-hidden="true">
          {t.carta.dica}
        </span>
      )}
    </>
  );
}

/** Desenha o último quadro guardado da sua tela (a carta volta para a mesa mostrando ele). */
function paintFrame(canvas: HTMLCanvasElement | null, src: HTMLCanvasElement | null): void {
  if (!canvas || !src || src.width === 0) return;
  canvas.width = src.width;
  canvas.height = src.height;
  try {
    canvas.getContext('2d')?.drawImage(src, 0, 0);
  } catch {
    // sem quadro: o verso fica só escuro
  }
}

/**
 * Uma pessoa da sala = uma carta do baralho (0.4.13, D-172; movimento novo na 0.4.14, D-176).
 * Ao assistir, a carta sai do lugar dela, gira 90° anti-horário, vira de lado como página de
 * livro e cresce mostrando a transmissão — um movimento só (1,0 s). Ao parar, o caminho de
 * volta (0,75 s). A caixa da carta já vai para o lugar novo no primeiro instante; quem anda é o
 * "rosto" (`.seat-flip`), saindo de onde a carta estava.
 */
function MesaCard({
  m,
  speaking,
  isOwnerView,
  menuAt,
  onMenu,
  watchView,
  floating,
  arriving = false,
}: {
  m: RoomMemberView;
  speaking: boolean;
  isOwnerView: boolean;
  menuAt: { x: number; y: number } | null;
  onMenu: (pos: { x: number; y: number } | null) => void;
  /** Estou assistindo esta pessoa (na mesa). */
  watchView: WatchView | null;
  /** A tela dela está na janela flutuante. */
  floating: boolean;
  /** Minha carta voltando da miniatura (parei de transmitir). */
  arriving?: boolean;
}) {
  const motion = useContext(MesaMotionContext);
  const ctl = useStreamControl(m.id);
  const watch = useAppStore((s) => s.watch);
  const unwatch = useAppStore((s) => s.unwatch);
  const openFloat = useAppStore((s) => s.openFloat);
  const openSeparate = useAppStore((s) => s.openSeparate);
  const setFullscreen = useAppStore((s) => s.setFullscreen);
  const pendingFull = useAppStore((s) => s.pendingFull);
  const setPendingFull = useAppStore((s) => s.setPendingFull);
  const fullId = useAppStore((s) => s.fullId);
  const streamW = useAppStore((s) => s.streamSizes[m.id]);
  const setStreamSize = useAppStore((s) => s.setStreamSize);
  const resize = useRef<{
    id: number;
    x: number;
    y: number;
    w: number;
    max: number;
    mode: 'ew' | 'ns' | 'nwse';
  } | null>(null);

  const target: 'card' | 'stream' = watchView ? 'stream' : 'card';
  const [seen, setSeen] = useState(target);
  const [phase, setPhase] = useState<Phase>(() =>
    arriving && target === 'card' && !reducedMotion() && motion.rects.has(MINI_KEY)
      ? 'from-mini'
      : target,
  );
  if (target !== seen) {
    setSeen(target);
    setPhase(reducedMotion() ? target : target === 'stream' ? 'to-stream' : 'to-card');
  }
  // A tela continua aparecendo durante a volta, mesmo depois de parar de assistir.
  const [kept, setKept] = useState<WatchView | null>(watchView);
  if (
    watchView &&
    (!kept ||
      kept.stream !== watchView.stream ||
      kept.status !== watchView.status ||
      kept.reason !== watchView.reason)
  ) {
    setKept(watchView);
  }
  const shown = watchView ?? kept;
  const turning = phase === 'to-stream' || phase === 'to-card' || phase === 'from-mini';
  const hasBack = phase !== 'card';
  const live = !m.isMe && m.sharing && !watchView && !floating;

  const seatRef = useRef<HTMLElement | null>(null);
  const flipRef = useRef<HTMLDivElement | null>(null);
  const frontRef = useRef<HTMLDivElement | null>(null);
  const backRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLCanvasElement | null>(null);

  // A virada: só `transform`, pela placa de vídeo. Cada fase nova começa limpa.
  useLayoutEffect(() => {
    const seat = seatRef.current;
    const flip = flipRef.current;
    const front = frontRef.current;
    const back = backRef.current;
    stopAnimations(flip, front, back);
    clearFace(front);
    clearFace(back);
    if (!turning || !seat || !flip || !front || !back) return;
    const forward = phase === 'to-stream';
    const done: Phase = forward ? 'stream' : 'card';
    if (typeof flip.animate !== 'function') {
      const id = setTimeout(() => setPhase(done), 0);
      return () => clearTimeout(id);
    }
    if (phase === 'from-mini') paintFrame(frameRef.current, motion.shareFrame);
    const box = layoutBox(seat, seat.closest('.room-scroll'));
    const before = motion.rects.get(phase === 'from-mini' ? MINI_KEY : m.id) ?? box;
    const card = forward ? before : box;
    const stream = forward ? box : before;
    sizeFace(front, card.w, card.h, box);
    sizeFace(back, stream.w, stream.h, box);
    const k = turnKeyframes(card, stream, box, phase === 'from-mini');
    const opt: KeyframeAnimationOptions = {
      duration: forward ? DUR_IN : DUR_OUT,
      easing: forward ? EASE : EASE_BACK,
      fill: 'both',
      direction: forward ? 'normal' : 'reverse',
      delay: phase === 'from-mini' ? 60 : 0,
    };
    const a = flip.animate(k.flip, opt);
    front.animate(k.front, opt);
    back.animate(k.back, opt);
    a.onfinish = () => setPhase(done);
    return () => {
      a.onfinish = null;
    };
  }, [phase, turning, m.id, motion]);

  // As outras cartas: quando a mesa muda (abriu/fechou uma tela, alguém entrou ou saiu), a
  // carta desliza do lugar antigo para o novo em vez de pular.
  useLayoutEffect(() => {
    const seat = seatRef.current;
    if (!seat || turning || motion.resizing) return;
    const root = seat.closest('.room-scroll');
    const before = motion.rects.get(m.id);
    const now = layoutBox(seat, root);
    if (!before) {
      // 0.5.4: carta nova — sai do monte (centro da mesa) e vira de frente. Acabei de entrar na
      // sala = distribuir todas, uma depois da outra; alguém entrou = só a dela, depois que as
      // outras abrem espaço.
      if (!canAnimate(seat)) return;
      if (motion.cue !== 'deal' && motion.rects.size === 0) return;
      const stage = seat.closest<HTMLElement>('.stage');
      const sb = stage ? layoutBox(stage, root) : now;
      const deck = { x: sb.x + sb.w / 2, y: sb.y + Math.min(sb.h, 420) / 2 };
      const delay = motion.cue === 'deal' ? seatIndex(seat) * DEAL_GAP : 320;
      spinning(seat, () =>
        seat.animate(dealKeyframes(deck, now), {
          duration: DEAL_MS,
          delay,
          easing: FLY_EASE,
          fill: 'backwards',
        }),
      );
      return;
    }
    if (sameBox(before, now) || !canAnimate(seat)) return;
    // Voltando da faixa (mostrar cartas): volta inteira; alguém entrou/saiu: meio giro.
    if (motion.cue === 'tuck' && motion.small.has(m.id)) {
      spinning(seat, () =>
        seat.animate(travelKeyframes(before, now, 'full'), {
          duration: TUCK_MS,
          delay: Math.max(0, seatIndex(seat)) * TUCK_GAP,
          easing: FLY_EASE,
          fill: 'backwards',
        }),
      );
      return;
    }
    if (motion.cue === 'members') {
      seat.animate(travelKeyframes(before, now, 'half'), { duration: MOVE_MS, easing: FLY_EASE });
      return;
    }
    seat.animate(slideKeyframes(before, now), { duration: SLIDE_MS, easing: SLIDE_EASE });
  });

  // "Tela cheia" pelo menu da carta: vai direto, sem esperar o giro.
  useEffect(() => {
    if (!hasBack || phase === 'from-mini' || pendingFull !== m.id) return;
    setPendingFull(null);
    const box = backRef.current?.querySelector<HTMLElement>('[data-testid="stream-video"]');
    void box?.requestFullscreen?.().catch(() => {});
  }, [hasBack, phase, pendingFull, m.id, setPendingFull]);

  // 0.4.15: arrastar a borda direita/de baixo (ou o canto) da tela na mesa muda o tamanho.
  // Nada aparece: só a seta do mouse muda em cima da borda. Dois cliques na borda: automático.
  const edgeAt = (e: React.PointerEvent | React.MouseEvent) => {
    const seat = seatRef.current;
    if (!seat || phase !== 'stream') return '';
    return resizeEdge(seat.getBoundingClientRect(), e.clientX, e.clientY);
  };
  const onResizeMove = (e: React.PointerEvent<HTMLElement>) => {
    const seat = seatRef.current;
    if (!seat) return;
    const r = resize.current;
    if (r && r.id === e.pointerId) {
      e.stopPropagation();
      setStreamSize(m.id, resizedWidth(r.mode, r.w, e.clientX - r.x, e.clientY - r.y, r.max));
      return;
    }
    const edge = edgeAt(e);
    if (edge) seat.dataset.resize = edge;
    else delete seat.dataset.resize;
  };
  const onResizeDown = (e: React.PointerEvent<HTMLElement>) => {
    const seat = seatRef.current;
    const edge = edgeAt(e);
    if (!seat || !edge || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const stage = seat.closest('.stage');
    resize.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      w: seat.getBoundingClientRect().width,
      max: stage instanceof HTMLElement ? stage.clientWidth : window.innerWidth,
      mode: edge,
    };
    setResizing(motion, true);
    seat.setPointerCapture?.(e.pointerId);
  };
  const onResizeEnd = (e: React.PointerEvent<HTMLElement>) => {
    if (resize.current?.id !== e.pointerId) return;
    resize.current = null;
    setResizing(motion, false);
    seatRef.current?.releasePointerCapture?.(e.pointerId);
  };

  return (
    <article
      ref={seatRef}
      style={target === 'stream' && streamW ? { flex: `0 0 ${streamW}px` } : undefined}
      onPointerMoveCapture={onResizeMove}
      onPointerDownCapture={onResizeDown}
      onPointerUpCapture={onResizeEnd}
      onPointerCancelCapture={onResizeEnd}
      onPointerLeave={() => {
        if (!resize.current && seatRef.current) delete seatRef.current.dataset.resize;
      }}
      onDoubleClickCapture={(e) => {
        if (!edgeAt(e)) return;
        e.stopPropagation();
        e.preventDefault();
        setStreamSize(m.id, null);
      }}
      className={`seat${m.connected ? '' : ' lost'}${speaking ? ' speaking' : ''}${m.isMe ? ' me' : ''}${target === 'stream' ? ' watched' : ''}${live ? ' live' : ''}${floating ? ' floating' : ''}`}
      aria-label={m.name}
      data-testid="member-card"
      data-seat-id={m.id}
      data-phase={phase}
      data-face={phase === 'stream' ? 'tela' : phase === 'card' ? 'carta' : 'virando'}
      data-speaking={speaking ? 'sim' : 'nao'}
      onDoubleClick={(e) => {
        if (live && !(e.target as HTMLElement).closest('button')) watch(m.id);
      }}
      onContextMenu={(e) => {
        if (phase !== 'card') return; // a tela aberta tem o próprio menu
        e.preventDefault();
        // Abre onde o mouse clicou; só não deixa sair da área da sala.
        const r = e.currentTarget.getBoundingClientRect();
        const area = (
          e.currentTarget.closest('.room-scroll') ?? document.body
        ).getBoundingClientRect();
        const W = 272;
        const H = m.isMe ? 70 : 280;
        const x = Math.max(area.left + 6, Math.min(e.clientX, area.right - W - 6));
        const y = Math.max(area.top + 6, Math.min(e.clientY, area.bottom - H - 6));
        onMenu({ x: x - r.left, y: y - r.top });
      }}
    >
      <div className="seat-flip" ref={flipRef}>
        <div className="seat-face seat-front" ref={frontRef}>
          <CardFace
            m={m}
            speaking={speaking}
            floating={floating}
            live={live}
            onWatch={() => watch(m.id)}
          />
        </div>
        {hasBack && (
          <div
            className={`seat-face seat-back${phase === 'from-mini' ? ' mini-face' : ' stream-face'}`}
            ref={backRef}
          >
            {phase === 'from-mini' ? (
              <>
                <canvas ref={frameRef} className="mini-frame" aria-hidden="true" />
                <span className="my-share-tag">
                  <HeartMark />
                  {t.mesa.suaTela}
                </span>
              </>
            ) : (
              shown && (
                <div className="seat-stream">
                  <StreamView
                    compact
                    title={t.assistir.telaDe(m.name)}
                    person={m.name}
                    avatar={m.avatar}
                    stream={shown.stream}
                    status={shown.status}
                    reason={shown.reason}
                    stats={shown.stats}
                    paused={fullId !== null && fullId !== m.id}
                    onClose={() => unwatch(m.id)}
                    onRetry={() => watch(m.id)}
                    onFloat={() => openFloat(m.id)}
                    onSeparate={() => openSeparate(m.id)}
                    onFullscreenChange={(on) => setFullscreen(m.id, on)}
                    control={ctl}
                  />
                </div>
              )
            )}
          </div>
        )}
      </div>
      {menuAt && (
        <CardMenu
          m={m}
          pos={menuAt}
          canRemove={isOwnerView}
          floating={floating}
          onClose={() => onMenu(null)}
        />
      )}
    </article>
  );
}

/**
 * Minha transmissão (0.4.13, D-174): miniatura no topo + botãozinho do painel de controle.
 * 0.4.14 (D-177): ao começar, a sua carta sai da mesa girando, vira mostrando a sua tela e
 * voa encolhendo até aqui (1,0 s); o botãozinho aparece depois.
 */
function MyShare({ room }: { room: Room }) {
  const motion = useContext(MesaMotionContext);
  const share = useAppStore((s) => s.rtc.share);
  const viewers = useAppStore((s) => s.rtc.viewers);
  const cap = useAppStore((s) => s.shareCap);
  const setShareCap = useAppStore((s) => s.setShareCap);
  const stopShare = useAppStore((s) => s.stopShare);
  const me = room.members.find((x) => x.isMe);
  const myId = me?.id ?? null;
  // De uma carta da mesa: a carta vira a miniatura. De uma carta pequena (recolhida): a viagem
  // é desenhada por cima (MesaGhost) e a miniatura só aparece no fim.
  const [arriving, setArriving] = useState(
    () => !reducedMotion() && myId !== null && motion.rects.has(myId) && !motion.small.has(myId),
  );
  const [late] = useState(() => !reducedMotion() && myId !== null && motion.small.has(myId));
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [mixer, setMixer] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const miniRef = useRef<HTMLButtonElement | null>(null);
  const flipRef = useRef<HTMLDivElement | null>(null);
  const frontRef = useRef<HTMLDivElement | null>(null);
  const backRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const mini = miniRef.current;
    const flip = flipRef.current;
    const front = frontRef.current;
    const back = backRef.current;
    stopAnimations(flip, front, back);
    clearFace(front);
    clearFace(back);
    if (late && mini && typeof mini.animate === 'function') {
      mini.animate(APPEAR_LATE, { duration: TRAVEL_MS, fill: 'backwards' });
    }
    if (!arriving || !mini || !flip || !front || !back || myId === null) return;
    if (typeof flip.animate !== 'function') {
      const id = setTimeout(() => setArriving(false), 0);
      return () => clearTimeout(id);
    }
    const end = layoutBox(mini, mini.closest('.room-scroll'));
    const card = motion.rects.get(myId) ?? end;
    sizeFace(front, card.w, card.h, end);
    const k = turnKeyframes(card, end, end, true);
    const opt: KeyframeAnimationOptions = { duration: DUR_IN, easing: EASE, fill: 'both' };
    const a = flip.animate(k.flip, opt);
    front.animate(k.front, opt);
    back.animate(k.back, opt);
    a.onfinish = () => setArriving(false);
    return () => {
      a.onfinish = null;
    };
  }, [arriving, late, myId, motion]);

  // Guarda o último quadro da sua tela (a carta volta para a mesa mostrando ele).
  useEffect(() => {
    const grab = () => keepShareFrame(motion, miniRef.current?.querySelector('video') ?? null);
    const first = setTimeout(grab, 300);
    const id = setInterval(grab, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      grab();
    };
  }, [motion]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (box.current && !box.current.contains(target) && !target?.closest?.('.overlay')) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown, true);
    };
  }, [open]);

  if (!share) return null;
  const names = viewers
    .map((id) => room.members.find((m) => m.id === id)?.name)
    .filter((n): n is string => !!n);

  return (
    <div className={`my-share${arriving ? ' arriving' : ''}`} ref={box} data-testid="my-share">
      <button
        type="button"
        ref={miniRef}
        className="my-share-mini"
        data-phase={arriving ? 'chegando' : 'pronta'}
        aria-label={`${t.mesa.suaTela} · ${t.mesa.assistindoN(names.length)}`}
        title={t.mesa.painel}
        onClick={() => setOpen((o) => !o)}
      >
        <div className="seat-flip" ref={flipRef}>
          {arriving && me && (
            <div className="seat-face seat-front" ref={frontRef}>
              <CardFace m={me} speaking={false} clone />
            </div>
          )}
          <div className="seat-face seat-back mini-face" ref={backRef}>
            <Video stream={share.stream} />
            <span className="my-share-tag" data-testid="viewers">
              <HeartMark />
              {t.mesa.suaTela} · {t.mesa.assistindoN(names.length)}
            </span>
          </div>
        </div>
      </button>
      <button
        type="button"
        className={`icon-square my-share-btn${open ? ' on' : ''}`}
        aria-label={t.mesa.painel}
        aria-expanded={open}
        title={t.mesa.painel}
        data-testid="btn-share-panel"
        onClick={() => setOpen((o) => !o)}
      >
        <IconSliders size={16} />
      </button>
      <button
        type="button"
        className="btn live small strip-stop"
        data-testid="btn-stop-share-strip"
        onClick={() => {
          setOpen(false);
          void stopShare();
        }}
      >
        <IconStop size={14} />
        {t.mesa.pararTransmitir}
      </button>
      {open && (
        <div
          className="share-panel"
          role="dialog"
          aria-label={t.mesa.painel}
          data-testid="share-panel"
        >
          <div className="share-panel-preview">
            <Video stream={share.stream} />
          </div>
          <div className="sp-row">
            <span>{t.mesa.quem}</span>
            <b data-testid="viewers-names">
              {names.length > 0 ? names.join(', ') : t.mesa.ninguem}
            </b>
          </div>
          <label className="sp-row">
            <span>{t.transmitir.limite}</span>
            <select
              value={cap ?? 'none'}
              title={t.transmitir.dicaLimite}
              aria-label={t.transmitir.limite}
              onChange={(e) =>
                setShareCap(e.target.value === 'none' ? null : Number(e.target.value))
              }
            >
              <option value="none">{t.transmitir.semLimite}</option>
              <option value="1080">1080p</option>
              <option value="720">720p</option>
              <option value="480">480p</option>
            </select>
          </label>
          <div className="sp-row">
            <span>{t.mesa.trocar}</span>
            <button
              type="button"
              className="btn small"
              data-testid="btn-switch-share"
              onClick={() => setPicking(true)}
            >
              {t.mesa.escolher}
            </button>
          </div>
          <div className="sp-row">
            <span>{t.mesa.mesaSom}</span>
            <button
              type="button"
              className={`btn small${mixer ? ' on' : ''}`}
              aria-expanded={mixer}
              data-testid="btn-open-mixer"
              onClick={() => setMixer((v) => !v)}
            >
              <IconSliders size={14} />
            </button>
          </div>
          {mixer && (
            <div className="sp-mixer">
              <Mixer holder="painel-transmissao" compact />
            </div>
          )}
          <div className="sp-foot">
            <button
              type="button"
              className="btn danger small"
              data-testid="btn-stop-share-panel"
              onClick={() => {
                setOpen(false);
                void stopShare();
              }}
            >
              <IconStop size={14} />
              {t.mesa.pararTransmitir}
            </button>
          </div>
        </div>
      )}
      {picking && <SharePicker mode="switch" onClose={() => setPicking(false)} />}
    </div>
  );
}

/**
 * 0.4.17 (D-187): carta pequena (cartas recolhidas na faixa). Só a foto/gif; brilho de quem
 * fala; quem transmite ganha o brilho ao vivo e o coração; dois cliques assistem; botão
 * direito = Menu da carta.
 */
/** 0.5.4: enquanto gira de costas, a carta mostra o verso do baralho (não o perfil espelhado). */
function spinning(seat: HTMLElement, start: () => Animation): void {
  seat.classList.add('spinning');
  const a = start();
  const off = () => seat.classList.remove('spinning');
  // `finished` resolve no fim e falha se a animação for cancelada: nos dois casos, tira.
  void a.finished?.then(off, off);
}

/** Aplica no desenho certo o que mudou (antes das cartas lerem; a sala limpa depois). */
function CueSetter({ cue }: { cue: { kind: MotionCue; n: number } }) {
  const motion = useContext(MesaMotionContext);
  useLayoutEffect(() => {
    applyCue(motion, cue.kind);
  }, [cue, motion]);
  return null;
}

/** "Lugar livre" surge depois que as cartas foram distribuídas. */
function dealEmptySeat(root: HTMLElement | null): void {
  const el = root?.querySelector<HTMLElement>('.seat.empty');
  if (!root || !el || !canAnimate(el)) return;
  const n = root.querySelectorAll('.stage > [data-seat-id]').length;
  el.animate(
    [
      { opacity: 0, transform: 'scale(0.94)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 320, delay: n * DEAL_GAP + DEAL_MS * 0.7, easing: SLIDE_EASE, fill: 'backwards' },
  );
}

/** Carta de passagem, desenhada por cima da mesa (quem saiu; viagem faixa ↔ miniatura). */
interface Ghost {
  key: string;
  kind: 'leave' | 'arc';
  m: RoomMemberView;
  from: Box;
  /** Era uma carta pequena (faixa). */
  small: boolean;
  /** Só na viagem: 'mini' (miniatura da sua tela) ou o id da carta pequena de destino. */
  target?: string;
}
/** Tamanho de carta no meio da viagem (cresce até aqui e encolhe no destino). */
const GHOST_CARD = { w: 208, h: 250 };

function MesaGhost({ g, onDone }: { g: Ghost; onDone: (key: string) => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const root = el?.closest<HTMLElement>('.room-scroll') ?? null;
    const finish = () => onDone(g.key);
    const place = (b: Box) => {
      if (!el) return;
      el.style.left = `${b.x}px`;
      el.style.top = `${b.y}px`;
      el.style.width = `${b.w}px`;
      el.style.height = `${b.h}px`;
    };
    let a: Animation | null = null;
    if (el && root && canAnimate(el)) {
      if (g.kind === 'leave') {
        place(g.from);
        a = el.animate(leaveKeyframes(), {
          duration: LEAVE_MS,
          easing: FLY_EASE,
          fill: 'forwards',
        });
      } else {
        const dest =
          g.target === 'mini'
            ? root.querySelector<HTMLElement>('.my-share-mini')
            : root.querySelector<HTMLElement>(`[data-seat-id="${CSS.escape(g.target ?? '')}"]`);
        if (dest) {
          const to = layoutBox(dest, root);
          place({
            x: to.x + to.w / 2 - GHOST_CARD.w / 2,
            y: to.y + to.h / 2 - GHOST_CARD.h / 2,
            ...GHOST_CARD,
          });
          a = el.animate(arcKeyframes(g.from, to, GHOST_CARD), {
            duration: TRAVEL_MS,
            easing: TRAVEL_EASE,
            fill: 'forwards',
          });
        }
      }
    }
    if (!a) {
      queueMicrotask(finish);
      return;
    }
    a.onfinish = finish;
    const anim = a;
    return () => {
      anim.onfinish = null;
    };
  }, [g, onDone]);
  const small = g.kind === 'leave' && g.small;
  return (
    <div
      ref={ref}
      className={`mesa-ghost${small ? ' small' : ''}${g.kind === 'arc' ? ' spin' : ''}`}
      aria-hidden="true"
      data-testid={g.kind === 'arc' ? 'ghost-travel' : 'ghost-leave'}
    >
      {small ? (
        <div className="seat-mini">
          <Avatar name={g.m.name} avatar={g.m.avatar} small speaking={false} />
        </div>
      ) : (
        <>
          <div className="seat-face seat-front">
            <CardFace m={g.m} speaking={false} clone />
          </div>
          {g.kind === 'arc' && <div className="seat-face ghost-back" />}
        </>
      )}
    </div>
  );
}

function SmallCard({
  m,
  speaking,
  live,
  floating,
  arriving = false,
  onMenu,
}: {
  m: RoomMemberView;
  speaking: boolean;
  live: boolean;
  floating: boolean;
  /** 0.5.4: minha carta voltando da miniatura (a viagem é desenhada por cima; ela surge no fim). */
  arriving?: boolean;
  onMenu: (x: number, y: number) => void;
}) {
  const watch = useAppStore((s) => s.watch);
  const motion = useContext(MesaMotionContext);
  const ref = useRef<HTMLDivElement | null>(null);
  const [late] = useState(() => arriving && !reducedMotion() && motion.rects.has(MINI_KEY));
  // 0.5.4: as cartas pequenas também andam — recolher (vem da mesa com uma volta), alguém
  // entrou/saiu (meio giro), resto (desliza).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || motion.resizing || !canAnimate(el)) return;
    const before = motion.rects.get(m.id);
    const now = layoutBox(el, el.closest('.room-scroll'));
    if (late && !before) {
      el.animate(APPEAR_LATE, { duration: TRAVEL_MS, fill: 'backwards' });
      return;
    }
    if (!before) {
      if (motion.cue === 'members') {
        el.animate(
          [
            { opacity: 0, transform: 'perspective(600px) scale(0.6) rotateY(180deg)' },
            { opacity: 1, transform: 'perspective(600px) scale(1) rotateY(0deg)' },
          ],
          { duration: MOVE_MS, delay: 200, easing: FLY_EASE, fill: 'backwards' },
        );
      }
      return;
    }
    if (sameBox(before, now)) return;
    if (motion.cue === 'tuck' && !motion.small.has(m.id)) {
      el.animate(travelKeyframes(before, now, 'full'), {
        duration: TUCK_MS,
        delay: Math.max(0, seatIndex(el)) * TUCK_GAP,
        easing: FLY_EASE,
        fill: 'backwards',
      });
      return;
    }
    if (motion.cue === 'members') {
      el.animate(travelKeyframes(before, now, 'half'), { duration: MOVE_MS, easing: FLY_EASE });
      return;
    }
    el.animate(slideKeyframes(before, now), { duration: SLIDE_MS, easing: SLIDE_EASE });
  });
  return (
    <div
      ref={ref}
      data-seat-id={m.id}
      className={`seat-mini${live ? ' live' : ''}${speaking ? ' speaking' : ''}${m.connected ? '' : ' lost'}${floating ? ' floating' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={m.name}
      title={live ? t.sidebar.liveDica(m.name) : m.name}
      data-testid="small-card"
      data-name={m.name}
      onDoubleClick={() => {
        if (live) watch(m.id);
      }}
      onKeyDown={(e) => {
        if (live && e.key === 'Enter') watch(m.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const W = 272;
        const H = m.isMe ? 70 : 280;
        onMenu(
          Math.max(6, Math.min(e.clientX, window.innerWidth - W - 6)),
          Math.max(6, Math.min(e.clientY, window.innerHeight - H - 6)),
        );
      }}
    >
      <Avatar name={m.name} avatar={m.avatar} small speaking={speaking} />
      {live && (
        <span className="seat-mini-live">
          <HeartMark />
        </span>
      )}
      {floating && (
        <span className="seat-mini-pip" aria-hidden="true">
          <IconPip size={10} />
        </span>
      )}
    </div>
  );
}

/** Tela da sala: cada pessoa é uma carta do baralho. */
export function RoomView({ room, reconnecting }: { room: Room; reconnecting: boolean }) {
  const act = useAppStore((s) => s.act);
  const rtcView = useAppStore((s) => s.rtc);
  const unwatch = useAppStore((s) => s.unwatch);
  const voice = useAppStore((s) => s.voice);
  const shareMinimized = useAppStore((s) => s.shareMinimized);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(room.name);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const free = MAX_ROOM_PARTICIPANTS - room.members.length;
  const floatId = useAppStore((s) => s.floatId);
  const closeFloat = useAppStore((s) => s.closeFloat);
  const separateIds = useAppStore((s) => s.separateIds);
  const closeSeparate = useAppStore((s) => s.closeSeparate);
  const closeAllSeparate = useAppStore((s) => s.closeAllSeparate);
  const sharing = rtcView.share !== null;
  const byId = new Map(rtcView.watching.map((w) => [w.sharerId, w]));
  // 0.5.3: telas fora da mesa (janela flutuante ou Tela separada).
  const awayIds = new Set([...(floatId ? [floatId] : []), ...separateIds]);
  const isAway = (id: string) => awayIds.has(id) && byId.has(id);
  const floatWatch = floatId ? (byId.get(floatId) ?? null) : null;
  const floatPerson = floatId ? room.members.find((m) => m.id === floatId) : undefined;
  // 0.4.13: transmitindo, minha carta sai da mesa (vira a miniatura no topo).
  const onTable = room.members.filter((m) => !(m.isMe && sharing));
  const openOnTable = onTable.filter((m) => byId.has(m.id) && !awayIds.has(m.id)).length;
  const speakingIds = new Set(voice.peers.filter((p) => p.speaking).map((p) => p.id));
  // 0.4.17: "Recolher cartas" — só com Tela na mesa; fechou a última, as cartas voltam e da
  // próxima vez começam na mesa.
  const [collapsed, setCollapsed] = useState(false);
  if (collapsed && openOnTable === 0) setCollapsed(false);
  const tucked = collapsed && openOnTable > 0;
  const strip = onTable.filter((m) => !(byId.has(m.id) && !awayIds.has(m.id)));
  const [smallMenu, setSmallMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  // 0.4.14: memória das posições (para as cartas deslizarem/voarem do lugar antigo).
  const [motion] = useState(createMesaMotion);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Parou de transmitir agora: a minha carta volta para a mesa saindo da miniatura.
  const [wasSharing, setWasSharing] = useState(sharing);
  const [returning, setReturning] = useState(false);
  // 0.5.4: o que mudou neste desenho (as cartas escolhem a animação por isso).
  const [cue, setCue] = useState<{ kind: MotionCue; n: number }>({ kind: 'deal', n: 1 });
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const addGhost = (g: Omit<Ghost, 'key'>) =>
    setGhosts((list) => [...list, { ...g, key: `${g.kind}-${g.m.id}-${cue.n}-${list.length}` }]);
  const removeGhost = useCallback(
    (key: string) => setGhosts((list) => list.filter((g) => g.key !== key)),
    [],
  );
  const me = room.members.find((m) => m.isMe);
  if (wasSharing !== sharing) {
    setWasSharing(sharing);
    setReturning(!sharing);
    // Cartas recolhidas: a minha viaja entre a faixa e a miniatura (desenhada por cima).
    const from = me ? motion.rects.get(sharing ? me.id : MINI_KEY) : undefined;
    if (me && from && !reducedMotion() && (sharing ? motion.small.has(me.id) : tucked)) {
      addGhost({ kind: 'arc', m: me, from, small: false, target: sharing ? 'mini' : me.id });
    }
  }
  const memberKey = room.members.map((m) => m.id).join(',');
  const [seenKey, setSeenKey] = useState(memberKey);
  const [lastMembers, setLastMembers] = useState(room.members);
  if (lastMembers !== room.members) setLastMembers(room.members);
  if (seenKey !== memberKey) {
    setSeenKey(memberKey);
    // Primeira vez com gente na mesa (a sala chegou antes das pessoas) = distribuir.
    setCue((c) => ({ kind: seenKey === '' ? 'deal' : 'members', n: c.n + 1 }));
    // Quem saiu: a carta vira de lado e sai voando do lugar onde estava.
    const still = new Set(room.members.map((m) => m.id));
    if (!reducedMotion()) {
      for (const gone of lastMembers.filter((m) => !still.has(m.id))) {
        const from = motion.rects.get(gone.id);
        if (from) addGhost({ kind: 'leave', m: gone, from, small: motion.small.has(gone.id) });
      }
    }
  }
  const [seenTucked, setSeenTucked] = useState(tucked);
  if (seenTucked !== tucked) {
    setSeenTucked(tucked);
    setCue((c) => ({ kind: 'tuck', n: c.n + 1 }));
  }

  // Depois de cada desenho (os filhos já usaram as posições antigas), guarda as novas.
  useLayoutEffect(() => {
    const root = scrollRef.current;
    if (motion.cue === 'deal') dealEmptySeat(root);
    else slideEmptySeat(root, motion);
    applyCue(motion, null);
    measureMesa(root, motion);
  });
  // Janela/colunas mudando de tamanho: só atualiza as posições (sem animar).
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureMesa(root, motion));
    ro.observe(root);
    const stage = root.querySelector('.stage');
    if (stage) ro.observe(stage);
    return () => ro.disconnect();
  }, [motion]);

  // Janela flutuante: parou de assistir aquela tela ou saiu da sala → ela fecha junto.
  useEffect(() => {
    if (floatId && !floatWatch) closeFloat();
  }, [floatId, floatWatch, closeFloat]);
  useEffect(() => () => closeFloat(), [closeFloat]);
  // Tela separada: idem (cada uma fecha quando a transmissão some; saiu da sala, todas).
  const watchingKey = rtcView.watching.map((w) => w.sharerId).join(',');
  useEffect(() => {
    const live = new Set(watchingKey.split(',').filter(Boolean));
    for (const id of separateIds) if (!live.has(id)) closeSeparate(id);
  }, [separateIds, watchingKey, closeSeparate]);
  useEffect(() => () => closeAllSeparate(), [closeAllSeparate]);

  const saveName = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    if (await act(() => window.tf.renameRoom(draft.trim()))) setEditing(false);
  };

  return (
    <section className="room-view" aria-label={room.name}>
      <MesaMotionContext.Provider value={motion}>
        <CueSetter cue={cue} />
        <div className="room-scroll" ref={scrollRef}>
          <div className="head">
            {editing ? (
              <form className="rename" onSubmit={(e) => void saveName(e)}>
                <input
                  aria-label={t.sala.nomeSala}
                  value={draft}
                  maxLength={ROOM_NAME_MAX}
                  onChange={(e) => setDraft(e.target.value)}
                  autoFocus
                />
                <button type="submit" className="btn small gold">
                  {t.sala.salvar}
                </button>
                <button type="button" className="btn small" onClick={() => setEditing(false)}>
                  {t.sala.cancelar}
                </button>
              </form>
            ) : (
              <>
                <h1>{room.name}</h1>
                {room.isOwner && (
                  <button
                    type="button"
                    className="icon-btn"
                    title={t.sala.renomear}
                    aria-label={t.sala.renomear}
                    onClick={() => {
                      setDraft(room.name);
                      setEditing(true);
                    }}
                  >
                    <IconPencil size={15} />
                  </button>
                )}
              </>
            )}
            <span className={`pill${reconnecting ? ' warn' : ' ok'}`}>
              {reconnecting ? t.sala.reconectando : t.sala.conectado}
            </span>
            <span className="pill">
              {t.sala.pessoas(room.members.length, MAX_ROOM_PARTICIPANTS)}
            </span>
            {/* 0.4.17: sair/fechar a sala sobe para a linha do nome (a barra de baixo saiu). */}
            <button
              type="button"
              className="btn danger small head-leave"
              data-testid="btn-leave"
              onClick={() => void act(() => window.tf.leaveRoom())}
            >
              <IconLeave size={15} />
              {room.isOwner ? t.sala.fechar : t.sala.sair}
            </button>
          </div>
          <div className="hair" aria-hidden="true" />

          {/* 0.4.17 (D-186): faixa de controles — só aparece transmitindo ou assistindo uma
              Tela na mesa. Esquerda: miniatura + painel + parar; depois "Recolher cartas";
              à direita, as cartas pequenas. */}
          {(sharing || openOnTable > 0) && (
            <div className="mesa-strip" data-testid="mesa-strip">
              {sharing && <MyShare room={room} />}
              {sharing && shareMinimized && (
                <p className="share-min-warn" data-testid="share-minimized" role="status">
                  {t.transmitir.minimizadaFaixa}
                </p>
              )}
              {openOnTable > 0 && (
                <button
                  type="button"
                  className={`btn small strip-collapse${tucked ? ' on' : ''}`}
                  aria-pressed={tucked}
                  data-testid="btn-collapse"
                  onClick={() => setCollapsed((v) => !v)}
                >
                  <IconCards size={15} />
                  {tucked ? t.mesa.mostrarCartas : t.mesa.recolherCartas}
                </button>
              )}
              {tucked && (
                <div className="mini-cards" data-testid="mini-cards">
                  {strip.map((m) => (
                    <SmallCard
                      key={m.id}
                      m={m}
                      speaking={m.isMe ? voice.speaking : speakingIds.has(m.id)}
                      live={!m.isMe && m.sharing && !byId.has(m.id)}
                      floating={isAway(m.id)}
                      arriving={m.isMe && returning}
                      onMenu={(x, y) => setSmallMenu({ id: m.id, x, y })}
                    />
                  ))}
                  {smallMenu &&
                    (() => {
                      const who = strip.find((m) => m.id === smallMenu.id);
                      return who ? (
                        <CardMenu
                          m={who}
                          pos={{ x: smallMenu.x, y: smallMenu.y }}
                          canRemove={room.isOwner}
                          floating={isAway(who.id)}
                          fixed
                          onClose={() => setSmallMenu(null)}
                        />
                      ) : null;
                    })()}
                </div>
              )}
            </div>
          )}

          {separateIds.map((id) => {
            const w = byId.get(id);
            const who = room.members.find((x) => x.id === id);
            return w && who ? <SeparateWindow key={id} person={who} watch={w} /> : null;
          })}

          {floatWatch && (
            <FloatWindow
              person={floatPerson?.name ?? '?'}
              avatar={floatPerson?.avatar ?? null}
              stream={floatWatch.stream}
              status={floatWatch.status}
              reason={floatWatch.reason}
              onStop={() => unwatch(floatWatch.sharerId)}
            />
          )}

          <div
            className={`stage mesa${openOnTable > 0 ? ` has-watch n${Math.min(openOnTable, 4)}` : ''}${tucked ? ' tucked' : ''}`}
            data-testid="mesa"
          >
            {(tucked ? onTable.filter((m) => !strip.includes(m)) : onTable).map((m) => (
              <MesaCard
                key={m.id}
                m={m}
                speaking={m.isMe ? voice.speaking : speakingIds.has(m.id)}
                isOwnerView={room.isOwner}
                menuAt={menu?.id === m.id ? menu : null}
                onMenu={(pos) => setMenu(pos ? { id: m.id, ...pos } : null)}
                watchView={!awayIds.has(m.id) ? (byId.get(m.id) ?? null) : null}
                floating={isAway(m.id)}
                arriving={m.isMe && returning}
              />
            ))}
            {free > 0 && openOnTable === 0 && (
              <article className="seat empty" aria-label={t.sala.lugarLivre}>
                <div className="seat-body">
                  <span className="empty-suit" aria-hidden="true">
                    <SuitIcon suit="d" size={22} />
                  </span>
                  <div className="seat-name">{t.sala.lugarLivre}</div>
                  <div className="seat-sub">{t.sala.ate5}</div>
                </div>
              </article>
            )}
          </div>
          {ghosts.map((g) => (
            <MesaGhost key={g.key} g={g} onDone={removeGhost} />
          ))}
        </div>
      </MesaMotionContext.Provider>
    </section>
  );
}

/** Pedidos para entrar na minha sala (só o dono vê). */
export function KnockToasts({ knocks }: { knocks: NetSnapshot['knocks'] }) {
  const act = useAppStore((s) => s.act);
  const people = useAppStore((s) => s.net.people);
  if (knocks.length === 0) return null;
  return (
    <div className="toast-stack knocks" aria-live="polite">
      {knocks.map((k) => (
        <div key={k.id} className="tf-toast knock" data-testid="knock" role="alert">
          <Avatar name={k.name} avatar={people.find((p) => p.name === k.name)?.avatar ?? null} />
          <div className="tf-toast-body">
            <b className="tf-toast-title">{t.porta.titulo}</b>
            <p>
              <b>{k.name}</b> {t.porta.quer}
            </p>
            <div className="row">
              <button
                type="button"
                className="btn gold small"
                onClick={() => void act(() => window.tf.answerKnock(k.id, true))}
              >
                {t.porta.aceitar}
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => void act(() => window.tf.answerKnock(k.id, false))}
              >
                {t.porta.recusar}
              </button>
            </div>
            <span className="tf-toast-timer" aria-hidden="true" />
            <small className="muted">{t.porta.prazo}</small>
          </div>
        </div>
      ))}
    </div>
  );
}
