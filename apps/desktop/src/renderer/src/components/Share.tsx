import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AvatarView, ShareSource } from '@tf/protocol';
import { Avatar } from './Avatar';
import { t } from '../i18n/pt-BR';
import { useAppStore } from '../store';
import type { WatchStats } from '../rtc';
import { useDialogSound } from './Dialogs';
import {
  DiamondSeal,
  HeartMark,
  IconBack,
  IconBroadcast,
  IconClose,
  IconExpand,
  IconInfo,
  IconPip,
  IconPointer,
  IconZoomReset,
  IconScreen,
  IconWindow,
} from './Icons';
import { Mixer } from './Mixer';
import type { StreamControl } from './Control';
import { forwardKey, normalizedPoint, wheelUnits } from '../controlInput';
import { clampZoom, panBy, ZOOM_NONE, zoomAt, type ZoomState } from './zoom';

/** Mostra um MediaStream num <video> (sempre mudo: o som toca pelo RoomAudio, com volume). */
export function Video({ stream, className }: { stream: MediaStream | null; className?: string }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (stream) v.play?.()?.catch(() => {});
  }, [stream]);
  // Ao sumir da tela, solta a imagem na hora (libera o decodificador de vídeo).
  useEffect(() => {
    const v = ref.current;
    return () => {
      if (v) v.srcObject = null;
    };
  }, []);
  return <video ref={ref} className={className} autoPlay playsInline muted />;
}

const SOURCES_REFRESH_MS = 2_000;

/**
 * Depois de atualizar a lista, continua com a mesma escolha. Uma minimizada que a pessoa abriu
 * troca de id (`min:<n>` → `window:<n>:0`): segue escolhida. Sumiu = nada escolhido.
 */
export function keepChoice(chosen: ShareSource | null, list: ShareSource[]): ShareSource | null {
  if (!chosen) return null;
  const same = list.find((s) => s.id === chosen.id);
  if (same) return same;
  const n = /^(?:min:|window:)(\d+)/.exec(chosen.id)?.[1];
  if (!n) return null;
  return list.find((s) => s.id === `min:${n}` || s.id === `window:${n}:0`) ?? null;
}

/**
 * Janela "Começar a transmitir" (0.4.6): passo 1, o que mostrar (telas e janelas com
 * miniatura); passo 2, o que os outros ouvem (mesa de som). Decide tudo de uma vez.
 */
export function SharePicker({
  onClose,
  mode = 'start',
}: {
  onClose: () => void;
  /** 0.4.13: 'switch' troca a tela sem derrubar quem assiste. */
  mode?: 'start' | 'switch';
}) {
  useDialogSound();
  const startShare = useAppStore((s) => s.startShare);
  const switchShare = useAppStore((s) => s.switchShare);
  const [sources, setSources] = useState<ShareSource[] | null>(null);
  const [chosen, setChosen] = useState<ShareSource | null>(null);
  const [busy, setBusy] = useState(false);

  // 0.5.5: a lista se atualiza sozinha (abriu um programa → aparece) a cada 2 s.
  useEffect(() => {
    let alive = true;
    let running = false;
    const load = () => {
      if (running) return;
      running = true;
      void window.tf
        .listShareSources()
        .then((r) => {
          if (!alive) return;
          const list = r.ok ? r.data : [];
          setSources(list);
          setChosen((c) => keepChoice(c, list));
        })
        .catch(() => alive && setSources((s) => s ?? []))
        .finally(() => {
          running = false;
        });
    };
    load();
    const timer = setInterval(load, SOURCES_REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const go = async (src?: ShareSource) => {
    const pick = src ?? chosen;
    if (!pick || busy) return;
    setBusy(true);
    const ok = await (mode === 'switch' ? switchShare : startShare)(
      pick.id,
      pick.name.slice(0, 80),
    );
    setBusy(false);
    if (ok) onClose();
  };

  const group = (kind: ShareSource['kind'], title: string) => {
    const list = (sources ?? []).filter((s) => s.kind === kind);
    if (list.length === 0) return null;
    return (
      <>
        <h3 className="picker-group">{title}</h3>
        <div className="picker-grid">
          {list.map((s) => (
            <button
              key={s.id}
              type="button"
              data-id={s.id}
              className={`picker-item${chosen?.id === s.id ? ' chosen' : ''}`}
              onClick={() => setChosen(s)}
              onDoubleClick={() => {
                setChosen(s);
                void go(s);
              }}
              aria-pressed={chosen?.id === s.id}
            >
              <span className={`picker-thumb${s.minimized ? ' minimized' : ''}`}>
                {s.thumbnail ? (
                  <img src={s.thumbnail} alt="" draggable={false} />
                ) : (
                  <IconScreen size={30} />
                )}
                {s.minimized && (
                  <span className="picker-badge" data-testid="picker-minimized">
                    {t.transmitir.minimizada}
                  </span>
                )}
              </span>
              <span className="picker-name">{s.name}</span>
            </button>
          ))}
        </div>
      </>
    );
  };

  return (
    <div className="overlay">
      <div role="dialog" aria-modal="true" aria-labelledby="pick-q" className="dialog picker">
        <div className="picker-card">
          <header className="picker-head">
            <DiamondSeal size={22} id="seal-picker" />
            <h2 id="pick-q">{mode === 'switch' ? t.mesa.trocar : t.transmitir.titulo}</h2>
            <button
              type="button"
              className="icon-square"
              aria-label={t.transmitir.cancelar}
              title={t.transmitir.cancelar}
              onClick={onClose}
            >
              <IconClose size={16} />
            </button>
          </header>
          <div className="picker-cols">
            <section className="picker-col">
              <h3 className="step">
                <span className="step-n">1</span>
                {t.transmitir.passo1}
              </h3>
              {sources === null && <p className="muted">{t.transmitir.carregando}</p>}
              {sources?.length === 0 && <p className="muted">{t.transmitir.nenhuma}</p>}
              <div className="picker-scroll">
                {group('screen', t.transmitir.telas)}
                {group('window', t.transmitir.janelas)}
              </div>
              <p className="picker-tip">{t.transmitir.dicaJanela}</p>
              <p className="picker-tip">{t.transmitir.dicaMinimizada}</p>
            </section>
            <section className="picker-col sound">
              <h3 className="step">
                <span className="step-n">2</span>
                {t.transmitir.passo2}
              </h3>
              <div className="picker-mixer">
                <Mixer holder="janela-transmitir" compact />
              </div>
              <p className="picker-tip">{t.painel.mesaDica}</p>
            </section>
          </div>
          <footer className="picker-foot">
            <button type="button" className="btn ghost" onClick={onClose}>
              {t.transmitir.cancelar}
            </button>
            <button
              type="button"
              className="btn gold"
              disabled={!chosen || busy}
              onClick={() => void go()}
            >
              <IconBroadcast size={16} />
              {busy && chosen?.minimized
                ? t.transmitir.abrindo
                : mode === 'switch'
                  ? t.mesa.trocarBtn
                  : t.transmitir.transmitir}
            </button>
          </footer>
        </div>
      </div>
    </div>
  );
}

const CONNECTION_PT: Record<string, string> = {
  nova: 'nova',
  new: 'nova',
  connecting: 'conectando',
  connected: 'conectada',
  disconnected: 'instável',
  failed: 'falhou',
  closed: 'fechada',
};

/** Tela grande: a de quem estou assistindo, ou a minha (prévia ampliada). */
/** Barrinha de volume do menu (mesmo volume do botão Volume da carta, D-032). */
export function MenuSlider({
  name,
  kind,
  label,
}: {
  name: string;
  kind: 'voice' | 'system';
  label: string;
}) {
  const vol = useAppStore((s) => s.volumes[name]) ?? { voice: 1, system: 1 };
  const setVolume = useAppStore((s) => s.setVolume);
  const v = Math.round(vol[kind] * 100);
  return (
    <label className="cm-slider">
      <span>{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        value={v}
        aria-label={`${label}: ${name}`}
        onChange={(e) => setVolume(name, kind, Number(e.target.value) / 100)}
      />
      <span className="vol-num">{v}%</span>
    </label>
  );
}

/**
 * Tela de uma transmissão (de um amigo, ou a minha prévia).
 * 0.4.7: na tela cheia, a rodinha dá zoom (até 300%) apontando para o mouse e, com zoom, o
 * clique esquerdo arrasta a imagem. O clique direito abre um menuzinho (nas duas telas).
 * `person` = nome de quem transmite (para os volumes do menu).
 * Etapa 6: com o controle remoto ligado, `controlling` desliga zoom, arrasto e menu (o mouse
 * vai para o PC do amigo).
 */
// 0.5.3: a tela pode estar dentro de outra janela (Tela separada): eventos, tela cheia e menu
// usam o documento onde ela está.
const docFor = (box: { current: HTMLElement | null }): Document =>
  box.current?.ownerDocument ?? document;
const winFor = (box: { current: HTMLElement | null }): Window => docFor(box).defaultView ?? window;

export function StreamView({
  title,
  person,
  avatar = null,
  stream,
  status,
  reason,
  stats,
  onClose,
  onRetry,
  onFloat,
  onSeparate,
  onBack,
  noWho = false,
  onFullscreenChange,
  compact = false,
  paused = false,
  controlling: controllingProp = false,
  control,
}: {
  title: string;
  person?: string;
  /** 0.4.18: foto de quem transmite (etiqueta ao passar o mouse na Tela na mesa). */
  avatar?: AvatarView | null;
  stream: MediaStream | null;
  status: 'connecting' | 'live' | 'failed';
  reason?: string | null;
  stats?: WatchStats | null;
  onClose: () => void;
  onRetry?: () => void;
  /** 0.4.9: abre a transmissão numa janela flutuante (só para a tela de um amigo). */
  onFloat?: () => void;
  /** 0.5.3: abre numa Tela separada (janela comum do Windows). */
  onSeparate?: () => void;
  /** 0.5.3: dentro da Tela separada — "Voltar para o app". */
  onBack?: () => void;
  /** 0.5.3: sem a etiqueta com o nome (a Tela separada já mostra na barra de cima). */
  noWho?: boolean;
  /** 0.4.13: avisa quando entra/sai da tela cheia (para pausar as outras telas). */
  onFullscreenChange?: (on: boolean) => void;
  /** 0.4.13: dentro da carta da mesa — sem título nem fileira de botões (tudo no clique direito). */
  compact?: boolean;
  /** 0.4.13: pausada porque outra tela está em tela cheia. */
  paused?: boolean;
  controlling?: boolean;
  /** Etapa 6: pedir/usar o controle remoto desta tela (só na tela de um amigo). */
  control?: StreamControl;
}) {
  const controlling = controllingProp || control?.state === 'active';
  const box = useRef<HTMLDivElement | null>(null);
  const ctlRef = useRef(control);
  const lastPoint = useRef({ x: 0.5, y: 0.5 });
  const pendingMove = useRef<{ x: number; y: number } | null>(null);
  const moveFrame = useRef<number | null>(null);
  const heldKeys = useRef(new Set<string>());
  const heldButtons = useRef(new Set<0 | 1 | 2>());
  const [details, setDetails] = useState(false);
  const viewQuality = useAppStore((s) => s.viewQuality);
  const viewFps = useAppStore((s) => s.viewFps);
  const setView = useAppStore((s) => s.setView);
  const isRemote = stats !== undefined;
  const [hint, setHint] = useState(false);
  const [idle, setIdle] = useState(false);
  // 0.4.18: mouse em cima da Tela na mesa → etiqueta com a foto e o nome.
  const [hover, setHover] = useState(false);
  const [isFull, setIsFull] = useState(false);
  const [zoom, setZoom] = useState<ZoomState>(ZOOM_NONE);
  const [badge, setBadge] = useState(false);
  const [dragging, setDragging] = useState(false);
  // 0.4.14: na mesa o menu fica por cima do app inteiro (`fixed`, fora da caixinha da tela);
  // na tela cheia continua dentro da imagem (lá não existe "fora").
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    fixed: boolean;
    /** 0.5.3: onde desenhar o menu (o corpo da janela onde a tela está). */
    host?: HTMLElement;
  } | null>(null);
  const menuBox = useRef<HTMLDivElement | null>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const badgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const zoomRef = useRef(zoom);
  const fullRef = useRef(isFull);
  const controlRef = useRef(controlling);
  // O ouvinte da rodinha (registrado uma vez) lê o estado atual por estas referências.
  useEffect(() => {
    ctlRef.current = control;
  }, [control]);
  useEffect(() => {
    zoomRef.current = zoom;
    fullRef.current = isFull;
    controlRef.current = controlling;
  }, [zoom, isFull, controlling]);

  // D-106: a dica aparece por 2 s (ao chegar com o mouse e ao entrar/sair da tela cheia) e
  // o mouse some depois de 2 s parado em cima do vídeo (volta ao mexer).
  const flashHint = () => {
    setHint(true);
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setHint(false), 2_000);
  };
  const wake = () => {
    setIdle(false);
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), 2_000);
  };
  const flashBadge = () => {
    setBadge(true);
    if (badgeTimer.current) clearTimeout(badgeTimer.current);
    badgeTimer.current = setTimeout(() => setBadge(false), 1_400);
  };

  const fsCb = useRef(onFullscreenChange);
  useEffect(() => {
    fsCb.current = onFullscreenChange;
  }, [onFullscreenChange]);
  useEffect(() => {
    let was = false;
    const onFs = () => {
      const fullNow = docFor(box).fullscreenElement === box.current;
      if (fullNow !== was) {
        fsCb.current?.(fullNow);
        // 0.4.16: entrar ou sair da tela cheia volta o zoom a 100%.
        setZoom(ZOOM_NONE);
      }
      was = fullNow;
      setIsFull(fullNow);
      setMenu(null);
      flashHint();
      wake();
    };
    docFor(box).addEventListener('fullscreenchange', onFs);
    return () => {
      docFor(box).removeEventListener('fullscreenchange', onFs);
      if (hintTimer.current) clearTimeout(hintTimer.current);
      if (idleTimer.current) clearTimeout(idleTimer.current);
      if (badgeTimer.current) clearTimeout(badgeTimer.current);
    };
  }, []);

  // Rodinha: zoom na tela cheia e, desde a 0.4.16, também na Tela na mesa. Precisa ser "não
  // passiva" para a mesa não rolar junto (com o mouse fora das telas, a mesa rola normalmente).
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (controlRef.current) {
        // Etapa 6: controlando, a rodinha rola no PC do amigo (e não dá zoom aqui).
        const c = ctlRef.current;
        if (c?.state !== 'active') return;
        e.preventDefault();
        const { dx, dy } = wheelUnits(e.deltaY, e.deltaX, e.deltaMode);
        if (dx || dy) c.send({ t: 'w', dx, dy }, false);
        return;
      }
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const next = zoomAt(
        zoomRef.current,
        e.deltaY,
        e.clientX - r.left,
        e.clientY - r.top,
        r.width,
        r.height,
      );
      setZoom(next);
      flashBadge();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // 0.4.16: a tela mudou de tamanho (arrastando a borda na mesa): a imagem com zoom nunca
  // descola das bordas.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setZoom((z) => (z.s > 1 ? clampZoom(z, r.width, r.height) : z));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Esc sai da tela cheia (garantido aqui também; com o menu aberto, Esc só fecha o menu).
  const menuRef = useRef(menu);
  useEffect(() => {
    menuRef.current = menu;
  }, [menu]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || menuRef.current) return;
      if (docFor(box).fullscreenElement && docFor(box).fullscreenElement === box.current) {
        void docFor(box).exitFullscreen?.();
      }
    };
    winFor(box).addEventListener('keydown', onKey);
    return () => winFor(box).removeEventListener('keydown', onKey);
  }, []);

  // Menu: fecha com Esc ou clicando fora dele.
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    const onDown = (e: MouseEvent) => {
      const m = menuBox.current;
      if (m && !m.contains(e.target as Node)) setMenu(null);
    };
    // Menu por cima do app: se a sala rolar ou a janela mudar de tamanho, ele fecha (não fica
    // "solto" longe da tela).
    const onMove = (e: Event) => {
      if (menuBox.current && e.target && menuBox.current.contains(e.target as Node)) return;
      setMenu((cur) => (cur?.fixed ? null : cur));
    };
    winFor(box).addEventListener('keydown', onKey);
    docFor(box).addEventListener('mousedown', onDown, true);
    winFor(box).addEventListener('resize', onMove);
    docFor(box).addEventListener('scroll', onMove, true);
    return () => {
      winFor(box).removeEventListener('keydown', onKey);
      docFor(box).removeEventListener('mousedown', onDown, true);
      winFor(box).removeEventListener('resize', onMove);
      docFor(box).removeEventListener('scroll', onMove, true);
    };
  }, [menu]);

  // Menu por cima do app: abre onde o mouse clicou e vira para o outro lado perto da borda da
  // janela (nunca sai dela).
  useLayoutEffect(() => {
    const el = menuBox.current;
    if (!menu?.fixed || !el) return;
    const r = el.getBoundingClientRect();
    const W = winFor(box).innerWidth;
    const H = winFor(box).innerHeight;
    let x = menu.x;
    let y = menu.y;
    if (x + r.width > W - 8) x = Math.max(8, x - r.width);
    if (y + r.height > H - 8) y = Math.max(8, Math.min(y - r.height, H - 8 - r.height));
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }, [menu]);

  const full = () => {
    const el = box.current;
    if (!el) return;
    if (docFor(box).fullscreenElement) void docFor(box).exitFullscreen?.();
    else void el.requestFullscreen?.().catch(() => {});
  };

  const resetZoom = () => {
    setZoom(ZOOM_NONE);
    flashBadge();
  };

  // ── Etapa 6: controlando — mouse e teclado em cima da imagem vão para o PC do amigo ──
  const ctlPoint = (clientX: number, clientY: number, clamp: boolean) => {
    const el = box.current;
    if (!el) return null;
    const v = el.querySelector('video');
    return normalizedPoint(
      clientX,
      clientY,
      el.getBoundingClientRect(),
      v?.videoWidth ?? 0,
      v?.videoHeight ?? 0,
      clamp,
    );
  };
  const flushMove = () => {
    moveFrame.current = null;
    const p = pendingMove.current;
    pendingMove.current = null;
    if (!p) return;
    // O número de sequência é posto pela loja (um só por pessoa, mesmo trocando de janela).
    ctlRef.current?.send({ t: 'm', x: p.x, y: p.y, s: 0 }, true);
  };
  const ctlMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = ctlPoint(e.clientX, e.clientY, true);
    if (!p) return;
    lastPoint.current = p;
    pendingMove.current = p;
    if (moveFrame.current === null)
      moveFrame.current = winFor(box).requestAnimationFrame(flushMove);
  };
  const ctlButton = (e: React.PointerEvent<HTMLDivElement>, down: boolean) => {
    const b = e.button === 0 ? 0 : e.button === 1 ? 1 : e.button === 2 ? 2 : null;
    if (b === null) return;
    const p = ctlPoint(e.clientX, e.clientY, !down);
    if (!p) return;
    lastPoint.current = p;
    if (down) {
      heldButtons.current.add(b);
      box.current?.focus({ preventScroll: true });
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } else {
      if (!heldButtons.current.delete(b)) return;
      if (heldButtons.current.size === 0) e.currentTarget.releasePointerCapture?.(e.pointerId);
    }
    // O movimento pendente vai antes do clique (o clique cai no lugar certo).
    if (moveFrame.current !== null) {
      winFor(box).cancelAnimationFrame(moveFrame.current);
      moveFrame.current = null;
    }
    pendingMove.current = null;
    ctlRef.current?.send({ t: 'b', b, d: down, x: p.x, y: p.y }, false);
  };
  const ctlKey = (e: React.KeyboardEvent<HTMLDivElement>, down: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    const code = e.code;
    if (!forwardKey(code, e.altKey)) return;
    if (down) heldKeys.current.add(code);
    else if (!heldKeys.current.delete(code)) return;
    ctlRef.current?.send({ t: 'k', c: code, d: down }, false);
  };
  /** Solta o que ficou apertado aqui — teclas E botões (saiu da imagem, parou de controlar). */
  const ctlReleaseHeld = useCallback(() => {
    const c = ctlRef.current;
    const { x, y } = lastPoint.current;
    for (const code of heldKeys.current) c?.send({ t: 'k', c: code, d: false }, false);
    for (const b of heldButtons.current) c?.send({ t: 'b', b, d: false, x, y }, false);
    heldKeys.current.clear();
    heldButtons.current.clear();
  }, []);
  /** Só os botões (o navegador cancelou o arrasto ou perdeu o mouse). */
  const ctlReleaseButtons = useCallback(() => {
    const c = ctlRef.current;
    const { x, y } = lastPoint.current;
    for (const b of heldButtons.current) c?.send({ t: 'b', b, d: false, x, y }, false);
    heldButtons.current.clear();
  }, []);
  useEffect(() => {
    if (!controlling) ctlReleaseHeld();
  }, [controlling, ctlReleaseHeld]);
  // Saiu da tela (fechou, trocou para a Tela separada…): solta tudo também.
  useEffect(() => () => ctlReleaseHeld(), [ctlReleaseHeld]);
  // Tela cheia controlando: o Esc vai para o amigo (segurar o Esc sai da tela cheia).
  useEffect(() => {
    if (!controlling || !isFull) return;
    const kb = (
      winFor(box).navigator as Navigator & {
        keyboard?: { lock?: (keys?: string[]) => Promise<void>; unlock?: () => void };
      }
    ).keyboard;
    void kb?.lock?.(['Escape']).catch(() => {});
    return () => kb?.unlock?.();
  }, [controlling, isFull]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (controlling) {
      if (!(e.target as HTMLElement).closest('.stream-ctl')) ctlButton(e, true);
      return;
    }
    if (e.button !== 0 || zoom.s <= 1 || menu) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    wake();
    if (controlling) {
      ctlMove(e);
      return;
    }
    const d = drag.current;
    const el = box.current;
    if (!d || d.id !== e.pointerId || !el) return;
    const r = el.getBoundingClientRect();
    // Calcula agora: a função passada ao setZoom roda depois, quando d já mudou.
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    setZoom((z) => panBy(z, dx, dy, r.width, r.height));
    d.x = e.clientX;
    d.y = e.clientY;
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (controlling) {
      if (e.type === 'pointerup') ctlButton(e, false);
      else ctlReleaseButtons();
      return;
    }
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const openMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (controlling) return;
    const el = box.current;
    if (!el) return;
    if (docFor(box).fullscreenElement !== el) {
      setMenu({ x: e.clientX, y: e.clientY, fixed: true, host: el.ownerDocument.body });
      return;
    }
    const r = el.getBoundingClientRect();
    // Tela cheia: mantém o menu inteiro dentro da imagem.
    const W = 280;
    const Hm = 380;
    const x = Math.max(8, Math.min(e.clientX - r.left, r.width - W - 8));
    const y = Math.max(8, Math.min(e.clientY - r.top, r.height - Hm - 8));
    setMenu({ x, y, fixed: false });
  };

  const zoomed = !controlling && zoom.s > 1;

  const menuEl = menu ? (
    <div
      ref={menuBox}
      className={`stream-menu${menu?.fixed ? ' fixed' : ''}`}
      role="menu"
      aria-label={t.assistir.menu}
      data-testid="stream-menu"
      style={menu ? { left: menu.x, top: menu.y } : undefined}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {person && (
        <div className="cm-group">
          <MenuSlider name={person} kind="system" label={t.som.somPc} />
          <MenuSlider name={person} kind="voice" label={t.som.voz} />
        </div>
      )}
      {isRemote && (
        <div className="cm-group">
          <label className="cm-row">
            <span>{t.assistir.qualidade}</span>
            <select
              aria-label={t.assistir.qualidade}
              value={String(viewQuality)}
              onChange={(e) =>
                setView(
                  e.target.value === 'auto' ? 'auto' : (Number(e.target.value) as 1080 | 720 | 480),
                  viewFps,
                )
              }
            >
              <option value="auto">{t.assistir.qAuto}</option>
              <option value="1080">{t.assistir.qAlta}</option>
              <option value="720">{t.assistir.qMedia}</option>
              <option value="480">{t.assistir.qLeve}</option>
            </select>
          </label>
          <div className="cm-row">
            <span>{t.assistir.quadros}</span>
            <div className="seg" role="group" aria-label={t.assistir.quadros}>
              {([60, 30] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={viewFps === f ? 'on' : ''}
                  aria-pressed={viewFps === f}
                  onClick={() => setView(viewQuality, f)}
                >
                  {f} {t.assistir.qps}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <div className="cm-group">
        <button
          type="button"
          role="menuitem"
          className="cm-item"
          onClick={() => {
            full();
            setMenu(null);
          }}
        >
          <IconExpand size={15} />
          {isFull ? t.assistir.sairTelaCheia : t.assistir.telaCheia}
        </button>
        {control && control.state !== 'active' && control.canRequest && (
          <button
            type="button"
            role="menuitem"
            className="cm-item"
            data-testid="menu-request-control"
            disabled={control.state === 'requesting'}
            onClick={() => {
              setMenu(null);
              control.request();
            }}
          >
            <IconPointer size={15} />
            {control.state === 'requesting' ? t.controle.pedido : t.controle.pedir}
          </button>
        )}
        {onFloat && (
          <button
            type="button"
            role="menuitem"
            className="cm-item"
            data-testid="menu-float"
            onClick={() => {
              setMenu(null);
              if (docFor(box).fullscreenElement) void docFor(box).exitFullscreen?.();
              onFloat();
            }}
          >
            <IconPip size={15} />
            {t.assistir.janelaFlutuante}
          </button>
        )}
        {onSeparate && (
          <button
            type="button"
            role="menuitem"
            className="cm-item"
            data-testid="menu-separate"
            onClick={() => {
              setMenu(null);
              if (docFor(box).fullscreenElement) void docFor(box).exitFullscreen?.();
              onSeparate();
            }}
          >
            <IconWindow size={15} />
            {t.assistir.telaSeparada}
          </button>
        )}
        {onBack && (
          <button
            type="button"
            role="menuitem"
            className="cm-item"
            data-testid="menu-back"
            onClick={() => {
              setMenu(null);
              if (docFor(box).fullscreenElement) void docFor(box).exitFullscreen?.();
              onBack();
            }}
          >
            <IconBack size={15} />
            {t.flutuante.voltar}
          </button>
        )}
        {zoomed && (
          <button
            type="button"
            role="menuitem"
            className="cm-item"
            data-testid="menu-reset-zoom"
            onClick={() => {
              resetZoom();
              setMenu(null);
            }}
          >
            <IconZoomReset size={15} />
            {t.assistir.voltarZoom}
          </button>
        )}
        {isRemote && (
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={details}
            className="cm-item"
            onClick={() => {
              setDetails((d) => !d);
              setMenu(null);
            }}
          >
            <IconInfo size={15} />
            {t.assistir.detalhes}
            <span className={`cm-check${details ? ' on' : ''}`}>
              {details ? t.assistir.ligado : t.assistir.desligado}
            </span>
          </button>
        )}
        <button
          type="button"
          role="menuitem"
          className="cm-item danger"
          onClick={() => {
            setMenu(null);
            if (docFor(box).fullscreenElement) void docFor(box).exitFullscreen?.();
            onClose();
          }}
        >
          <IconClose size={15} />
          {t.assistir.parar}
        </button>
      </div>
    </div>
  ) : null;

  return (
    <section
      className={`stream${compact ? ' compact' : ''}${paused ? ' paused' : ''}`}
      aria-label={title}
      data-testid="stream-view"
    >
      {!compact && (
        <header className="stream-head">
          <HeartMark />
          <h2>{title}</h2>
        </header>
      )}
      <div className="stream-body">
        <div
          ref={box}
          className={`stream-video${idle && !menu && !dragging ? ' idle' : ''}${zoomed ? ' zoomed' : ''}${dragging ? ' dragging' : ''}`}
          data-testid="stream-video"
          data-zoom={zoomed ? Math.round(zoom.s * 100) : 100}
          onDoubleClick={(e) => {
            if (controlling) return;
            if ((e.target as HTMLElement).closest('.stream-menu, .stream-ctl')) return;
            full();
          }}
          tabIndex={controlling ? 0 : -1}
          onKeyDown={controlling ? (e) => ctlKey(e, true) : undefined}
          onKeyUp={controlling ? (e) => ctlKey(e, false) : undefined}
          onBlur={controlling ? ctlReleaseHeld : undefined}
          data-controlling={controlling ? 'sim' : undefined}
          onMouseEnter={() => {
            flashHint();
            wake();
            setHover(true);
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={controlling ? ctlReleaseButtons : undefined}
          onContextMenu={openMenu}
          onMouseLeave={() => {
            if (idleTimer.current) clearTimeout(idleTimer.current);
            setIdle(false);
            setHover(false);
          }}
        >
          <div
            className="zoom-layer"
            style={
              zoomed
                ? { transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})` }
                : undefined
            }
          >
            <Video stream={stream} />
          </div>
          {compact && person && !isFull && !noWho && (
            <div
              className={`stream-who${hover && !idle && !menu && !dragging ? ' show' : ''}`}
              data-testid="stream-who"
              aria-hidden="true"
            >
              <Avatar name={person} avatar={avatar} small />
              <span>{person}</span>
            </div>
          )}
          <div
            className={`stream-hint${hint && !controlling ? ' show' : ''}`}
            data-testid="stream-hint"
          >
            {isFull ? t.assistir.dicaSairTelaCheia : t.assistir.dicaTelaCheia}
          </div>
          {control?.state === 'active' && (
            <div
              className={`stream-ctl active${control.paused ? ' paused' : ''}`}
              data-testid="control-label"
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <span className="stream-ctl-dot" aria-hidden="true" />
              <span>
                {control.paused && person ? t.controle.pausado(person) : t.controle.controlando}
              </span>
              <button
                type="button"
                className="stream-ctl-btn"
                data-testid="btn-release-control"
                onClick={control.release}
              >
                {t.controle.soltar}
              </button>
              {isFull && <span className="stream-ctl-tip">{t.controle.dicaEsc}</span>}
            </div>
          )}
          {control && control.state !== 'active' && isFull && control.canRequest && (
            <div
              className={`stream-ctl ask${hover && !idle ? ' show' : ''}`}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="stream-ctl-btn"
                data-testid="btn-request-control-full"
                disabled={control.state === 'requesting'}
                onClick={control.request}
              >
                {control.state === 'requesting' ? t.controle.pedido : t.controle.pedir}
              </button>
            </div>
          )}
          {control?.byName && control.state !== 'active' && (
            <div className="stream-ctl by" data-testid="control-by">
              {t.controle.controlandoPor(control.byName)}
            </div>
          )}
          <div
            className={`zoom-badge${badge ? ' show' : ''}`}
            data-testid="zoom-badge"
            aria-live="polite"
          >
            {Math.round(zoom.s * 100)}%
          </div>
          {/* 0.4.14: a camada escura some devagar quando a imagem chega (sem "acender"). */}
          <div className={`stream-status fade${status !== 'live' ? ' show' : ''}`} aria-hidden />
          {status !== 'live' && (
            <div className="stream-status clear" data-testid="stream-status">
              {status === 'connecting' ? (
                <span>{t.assistir.conectando}</span>
              ) : (
                <>
                  <span>{reason ?? t.assistir.falhou}</span>
                  {onRetry && (
                    <button type="button" className="btn gold small" onClick={onRetry}>
                      {t.assistir.tentar}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {paused && (
            <div className="stream-status" data-testid="stream-paused">
              <span>{t.mesa.pausada}</span>
            </div>
          )}
          {details && stats && (
            <dl className="stream-details" data-testid="stream-details">
              <dt>{t.assistir.dConexao}</dt>
              <dd>{CONNECTION_PT[stats.connection] ?? stats.connection}</dd>
              <dt>{t.assistir.dQuadros}</dt>
              <dd>
                {stats.framesDecoded} / {stats.framesReceived}
              </dd>
              <dt>{t.assistir.dResolucao}</dt>
              <dd data-testid="stat-res">
                {stats.width > 0 ? `${stats.width}×${stats.height}` : '—'}
              </dd>
              <dt>{t.assistir.dFps}</dt>
              <dd>{stats.fps}</dd>
              <dt>{t.assistir.dFormato}</dt>
              <dd>{stats.codec}</dd>
              <dt>{t.assistir.dVelocidade}</dt>
              <dd>{stats.kbps} kb/s</dd>
              <dt>{t.assistir.dCaminho}</dt>
              <dd>{stats.route}</dd>
              <dt>{t.assistir.dMeus}</dt>
              <dd>{stats.mine}</dd>
              <dt>{t.assistir.dDele}</dt>
              <dd>{stats.theirs}</dd>
            </dl>
          )}
          {menu && !menu.fixed && menuEl}
        </div>
        {!compact && (
          <div className="stream-actions">
            <button type="button" className="btn small" onClick={full}>
              <IconExpand size={14} />
              {t.assistir.telaCheia}
            </button>
            {isRemote && (
              <>
                <label className="cap">
                  <span>{t.assistir.qualidade}</span>
                  <select
                    aria-label={t.assistir.qualidade}
                    value={String(viewQuality)}
                    onChange={(e) =>
                      setView(
                        e.target.value === 'auto'
                          ? 'auto'
                          : (Number(e.target.value) as 1080 | 720 | 480),
                        viewFps,
                      )
                    }
                  >
                    <option value="auto">{t.assistir.qAuto}</option>
                    <option value="1080">{t.assistir.qAlta}</option>
                    <option value="720">{t.assistir.qMedia}</option>
                    <option value="480">{t.assistir.qLeve}</option>
                  </select>
                </label>
                <div className="seg" role="group" aria-label={t.assistir.quadros}>
                  {([60, 30] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      className={viewFps === f ? 'on' : ''}
                      aria-pressed={viewFps === f}
                      onClick={() => setView(viewQuality, f)}
                    >
                      {f} {t.assistir.qps}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn small"
                  aria-pressed={details}
                  onClick={() => setDetails((d) => !d)}
                >
                  {t.assistir.detalhes}
                </button>
              </>
            )}
            <span className="grow" />
            <button type="button" className="btn small" onClick={onClose}>
              <IconClose size={14} />
              {t.assistir.parar}
            </button>
          </div>
        )}
      </div>
      {menu?.fixed && menuEl && createPortal(menuEl, menu.host ?? document.body)}
    </section>
  );
}
