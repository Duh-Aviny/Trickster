import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CONTROL_REQUEST_TIMEOUT_MS, type ControlInput } from '@tf/protocol';
import { CONTROL_OVERLAY_ROOT_ID } from '../float';
import { t } from '../i18n/pt-BR';
import { CONTROL_WARNED_KEY, useAppStore } from '../store';
import { Avatar } from './Avatar';
import { Modal } from './Dialogs';

/**
 * Etapa 6 — controle remoto, a parte que aparece na tela:
 * - no PC de quem TRANSMITE: o pedido (Aceitar/Recusar, mouse/teclado, some em 30 s) e a
 *   camada da borda por cima da tela (borda dourada, "Fulano está controlando · Retomar",
 *   setinha com o nome). A camada não entra na captura: quem controla vê a tela limpa;
 * - no PC de quem CONTROLA: o `useStreamControl`, que a tela da transmissão usa.
 */

/** O que a tela da transmissão precisa saber/fazer sobre o controle daquela pessoa. */
export interface StreamControl {
  state: 'none' | 'requesting' | 'active';
  paused: boolean;
  /** Dá para pedir: tela inteira e ninguém controlando. */
  canRequest: boolean;
  /** Outra pessoa está controlando essa tela (selo para quem só assiste). */
  byName: string | null;
  request: () => void;
  release: () => void;
  send: (ev: ControlInput, lossy: boolean) => void;
}

export function useStreamControl(sharerId: string): StreamControl {
  const out = useAppStore((s) => s.controlOut[sharerId]);
  const sharer = useAppStore((s) => s.net.room?.members.find((m) => m.id === sharerId));
  const byId = sharer?.controlledBy;
  const byName = useAppStore((s) =>
    byId ? (s.net.room?.members.find((m) => m.id === byId && !m.isMe)?.name ?? null) : null,
  );
  const requestControl = useAppStore((s) => s.requestControl);
  const releaseControl = useAppStore((s) => s.releaseControl);
  const sendControlInput = useAppStore((s) => s.sendControlInput);
  const request = useCallback(() => requestControl(sharerId), [requestControl, sharerId]);
  const release = useCallback(() => releaseControl(sharerId), [releaseControl, sharerId]);
  const send = useCallback(
    (ev: ControlInput, lossy: boolean) => sendControlInput(sharerId, ev, lossy),
    [sendControlInput, sharerId],
  );
  return useMemo(
    () => ({
      state: out?.state ?? 'none',
      paused: out?.paused ?? false,
      canRequest: Boolean(sharer?.sharing && sharer.shareScreen && !byId),
      byName,
      request,
      release,
      send,
    }),
    [out, sharer, byId, byName, request, release, send],
  );
}

/** Pedido de controle chegando (no PC de quem transmite). */
export function ControlAskDialog() {
  const ask = useAppStore((s) => s.controlAsk);
  if (!ask) return null;
  return <AskContent key={ask.at} />;
}

function AskContent() {
  const ask = useAppStore((s) => s.controlAsk);
  const answer = useAppStore((s) => s.answerControl);
  const person = useAppStore((s) => s.net.room?.members.find((m) => m.id === ask?.from));
  const [mouse, setMouse] = useState(ask?.mouse ?? true);
  const [keyboard, setKeyboard] = useState(ask?.keyboard ?? true);
  const [warn] = useState(() => {
    try {
      return window.localStorage.getItem(CONTROL_WARNED_KEY) !== '1';
    } catch {
      return true;
    }
  });
  const refuse = useCallback(() => void answer(false, false, false), [answer]);
  // "Aceitar" só funciona depois de 1 s (ninguém aceita sem querer, clicando em outra coisa).
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setArmed(true), 1_000);
    return () => clearTimeout(id);
  }, []);
  if (!ask) return null;
  return (
    <Modal title={t.controle.pedeTitulo(ask.name)} labelId="ctl-ask" onClose={refuse}>
      <div className="ctl-ask" data-testid="control-ask">
        <div className="ctl-ask-who">
          <Avatar name={ask.name} avatar={person?.avatar ?? null} />
          <span>{ask.name}</span>
        </div>
        <label className="ctl-check">
          <input
            type="checkbox"
            checked={mouse}
            data-testid="ctl-mouse"
            onChange={(e) => setMouse(e.target.checked)}
          />
          {t.controle.mouse}
        </label>
        <label className="ctl-check">
          <input
            type="checkbox"
            checked={keyboard}
            data-testid="ctl-keyboard"
            onChange={(e) => setKeyboard(e.target.checked)}
          />
          {t.controle.teclado}
        </label>
        {warn && (
          <p className="ctl-warn" data-testid="ctl-warn">
            {t.controle.avisoJogos}
          </p>
        )}
        <p className="muted small">{t.controle.avisoEmergencia}</p>
        <div className="ctl-timer" aria-hidden="true">
          <span style={{ animationDuration: `${CONTROL_REQUEST_TIMEOUT_MS}ms` }} />
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn ghost" data-testid="ctl-refuse" onClick={refuse}>
            {t.controle.recusar}
          </button>
          <button
            type="button"
            className="btn gold"
            data-testid="ctl-accept"
            disabled={!armed || (!mouse && !keyboard)}
            onClick={() => void answer(true, mouse, keyboard)}
          >
            {t.controle.aceitar}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Camada da borda: desenhada na janela transparente por cima da tela transmitida. */
export function ControlOverlay() {
  const win = useAppStore((s) => s.controlOverlayWin);
  const host = useAppStore((s) => s.controlHost);
  const target = win && !win.closed ? win.document.getElementById(CONTROL_OVERLAY_ROOT_ID) : null;
  if (!host?.active || !target) return null;
  return createPortal(<OverlayContent />, target);
}

function OverlayContent() {
  const host = useAppStore((s) => s.controlHost);
  const cursor = useAppStore((s) => s.controlCursor);
  const takeBack = useAppStore((s) => s.takeBackControl);
  const pill = useRef<HTMLDivElement | null>(null);
  // Diz ao processo principal onde o "Retomar" está (cliques de quem controla ali não valem).
  useLayoutEffect(() => {
    const el = pill.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    void window.tf
      .controlOverlay({ pill: { x: r.left, y: r.top, w: r.width, h: r.height } })
      .catch(() => {});
  }, [host?.mouse, host?.keyboard, host?.name]);
  useEffect(
    () => () => {
      void window.tf.controlOverlay({ hover: false }).catch(() => {});
    },
    [],
  );
  if (!host) return null;
  const what =
    host.mouse && host.keyboard
      ? t.controle.mouseETeclado
      : host.mouse
        ? t.controle.soMouse
        : t.controle.soTeclado;
  return (
    <div className={`ctl-overlay${host.paused ? ' paused' : ''}`} data-testid="control-overlay">
      <div
        ref={pill}
        className="ctl-pill"
        onMouseEnter={() => void window.tf.controlOverlay({ hover: true }).catch(() => {})}
        onMouseLeave={() => void window.tf.controlOverlay({ hover: false }).catch(() => {})}
      >
        <span>{t.controle.faixa(host.name, what)}</span>
        <button type="button" className="ctl-take" data-testid="ctl-take-back" onClick={takeBack}>
          {t.controle.retomar}
        </button>
      </div>
      {cursor && host.mouse && (
        <div
          className="ctl-cursor"
          style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%` }}
          data-testid="control-cursor"
        >
          <span>{host.name}</span>
        </div>
      )}
      <div className="ctl-foot">{t.controle.rodapeEmergencia}</div>
    </div>
  );
}
