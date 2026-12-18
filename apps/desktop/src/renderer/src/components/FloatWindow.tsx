import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AvatarView } from '@tf/protocol';
import { t } from '../i18n/pt-BR';
import { FLOAT_ROOT_ID } from '../float';
import { useAppStore } from '../store';
import { Avatar } from './Avatar';
import { IconBack, IconClose, IconSpeaker } from './Icons';
import { MenuSlider } from './Share';

/**
 * Janela flutuante (0.4.9, D-156…D-160): a transmissão numa janelinha sempre por cima.
 * - arrastar com o clique esquerdo move a janela; o cantinho muda o tamanho (sem esticar);
 * - clique duplo ou "voltar" traz a transmissão de volta para o app (continua assistindo);
 * - botão direito: volumes, qualidade, transparência, voltar e parar de assistir.
 * O React do app desenha tudo dentro da janelinha (portal), com o mesmo vídeo.
 */
export function FloatWindow({
  person,
  avatar,
  stream,
  status,
  reason,
  onStop,
}: {
  person: string;
  avatar?: AvatarView | null;
  stream: MediaStream | null;
  status: 'connecting' | 'live' | 'failed';
  reason?: string | null;
  onStop: () => void;
}) {
  const win = useAppStore((s) => s.floatWin);
  const target = win && !win.closed ? win.document.getElementById(FLOAT_ROOT_ID) : null;
  if (!win || !target) return null;
  return createPortal(
    <FloatContent
      win={win}
      person={person}
      avatar={avatar ?? null}
      stream={stream}
      status={status}
      reason={reason ?? null}
      onStop={onStop}
    />,
    target,
  );
}

type Drag = { id: number; x: number; y: number; kind: 'move' | 'size' };

function FloatContent({
  win,
  person,
  avatar,
  stream,
  status,
  reason,
  onStop,
}: {
  win: Window;
  person: string;
  avatar: AvatarView | null;
  stream: MediaStream | null;
  status: 'connecting' | 'live' | 'failed';
  reason: string | null;
  onStop: () => void;
}) {
  const closeFloat = useAppStore((s) => s.closeFloat);
  const opacity = useAppStore((s) => s.floatOpacity);
  const setOpacity = useAppStore((s) => s.setFloatOpacity);
  const viewQuality = useAppStore((s) => s.viewQuality);
  const viewFps = useAppStore((s) => s.viewFps);
  const setView = useAppStore((s) => s.setView);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Vídeo: mesma imagem da conexão do app; avisa o formato para a janela não esticar.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (stream) v.play?.()?.catch(() => {});
  }, [stream]);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const onResize = () => {
      if (v.videoWidth > 0 && v.videoHeight > 0) {
        void window.tf.floatSetAspect(v.videoWidth / v.videoHeight);
      }
    };
    v.addEventListener('resize', onResize);
    v.addEventListener('loadedmetadata', onResize);
    return () => {
      v.removeEventListener('resize', onResize);
      v.removeEventListener('loadedmetadata', onResize);
      v.srcObject = null;
    };
  }, []);

  // Menu: fecha com Esc ou clicando fora.
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null);
    };
    win.addEventListener('keydown', onKey);
    win.document.addEventListener('mousedown', onDown, true);
    return () => {
      win.removeEventListener('keydown', onKey);
      win.document.removeEventListener('mousedown', onDown, true);
    };
  }, [menu, win]);

  const startDrag = (e: React.PointerEvent<HTMLElement>, kind: Drag['kind']) => {
    if (e.button !== 0 || menu) return;
    e.stopPropagation();
    drag.current = { id: e.pointerId, x: e.screenX, y: e.screenY, kind };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const moveDrag = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = Math.round(e.screenX - d.x);
    const dy = Math.round(e.screenY - d.y);
    if (dx === 0 && dy === 0) return;
    d.x += dx;
    d.y += dy;
    if (d.kind === 'move') {
      void window.tf.floatMoveBy(dx, dy);
    } else {
      // O cantinho segue o lado que mais mexeu (a altura acompanha o formato da imagem).
      const v = video.current;
      const ratio = v && v.videoHeight > 0 ? v.videoWidth / v.videoHeight : 16 / 9;
      const byY = Math.round(dy * ratio);
      void window.tf.floatResizeBy(Math.abs(byY) > Math.abs(dx) ? byY : dx);
    }
  };
  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const openMenu = (e: React.MouseEvent<HTMLElement>) => {
    e.preventDefault();
    const W = 272;
    const H = 330;
    const x = Math.max(6, Math.min(e.clientX, win.innerWidth - W - 6));
    const y = Math.max(6, Math.min(e.clientY, win.innerHeight - H - 6));
    setMenu({ x, y });
  };
  const menuAtBar = (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    setMenu({ x: Math.max(6, win.innerWidth - 272 - 6), y: 34 });
  };

  const pct = Math.round(opacity * 100);

  return (
    <div
      className={`float-root${menu ? ' menu-open' : ''}`}
      data-testid="float-root"
      role="region"
      aria-label={t.assistir.telaDe(person)}
      onPointerDown={(e) => startDrag(e, 'move')}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('.stream-menu, .float-bar, .float-grip')) return;
        closeFloat();
      }}
      onContextMenu={openMenu}
    >
      <video ref={video} className="float-video" autoPlay playsInline muted />
      {status !== 'live' && (
        <div className="stream-status" data-testid="float-status">
          <span>
            {status === 'connecting' ? t.assistir.conectando : (reason ?? t.assistir.falhou)}
          </span>
        </div>
      )}
      <div className="float-bar" onPointerDown={(e) => e.stopPropagation()}>
        <Avatar name={person} avatar={avatar} small />
        <span className="float-name">{person}</span>
        <button
          type="button"
          className="float-icon"
          aria-label={t.flutuante.volume}
          title={t.flutuante.volume}
          onClick={menuAtBar}
        >
          <IconSpeaker size={15} />
        </button>
        <button
          type="button"
          className="float-icon"
          aria-label={t.flutuante.voltar}
          title={t.flutuante.voltar}
          data-testid="float-back"
          onClick={() => closeFloat()}
        >
          <IconBack size={15} />
        </button>
        <button
          type="button"
          className="float-icon"
          aria-label={t.flutuante.fechar}
          title={t.flutuante.fechar}
          data-testid="float-close"
          onClick={() => closeFloat()}
        >
          <IconClose size={15} />
        </button>
      </div>
      <div className="float-hint" aria-hidden="true">
        {t.flutuante.dica}
      </div>
      <div
        className="float-grip"
        role="presentation"
        title={t.flutuante.canto}
        data-testid="float-grip"
        onPointerDown={(e) => startDrag(e, 'size')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
      {menu && (
        <div
          ref={menuRef}
          className="stream-menu float-menu"
          role="menu"
          aria-label={t.assistir.menu}
          data-testid="float-menu"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <div className="cm-group">
            <MenuSlider name={person} kind="system" label={t.som.somPc} />
            <MenuSlider name={person} kind="voice" label={t.som.voz} />
            <label className="cm-slider">
              <span>{t.flutuante.transparencia}</span>
              <input
                type="range"
                min={40}
                max={100}
                step={5}
                value={pct}
                aria-label={t.flutuante.transparencia}
                onChange={(e) => setOpacity(Number(e.target.value) / 100)}
              />
              <span className="vol-num">{pct}%</span>
            </label>
          </div>
          <div className="cm-group">
            <label className="cm-row">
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
          <div className="cm-group">
            <button
              type="button"
              role="menuitem"
              className="cm-item"
              onClick={() => {
                setMenu(null);
                closeFloat();
              }}
            >
              <IconBack size={15} />
              {t.flutuante.voltar}
            </button>
            <button
              type="button"
              role="menuitem"
              className="cm-item danger"
              data-testid="float-stop"
              onClick={() => {
                setMenu(null);
                closeFloat();
                onStop();
              }}
            >
              <IconClose size={15} />
              {t.assistir.parar}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
