import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type { AvatarCrop, AvatarView } from '@tf/protocol';

/** Bolinha com a inicial do nome (ou a foto de perfil, 0.4.8). Cor estável por nome. */
const COLORS = ['#f5b83d', '#e8d7b0', '#d98b4b', '#c9a0dc', '#9fd3c7', '#f0a6a6'];

export function colorFor(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return COLORS[h % COLORS.length] ?? '#f5b83d';
}

/**
 * Recorte → como mostrar a imagem dentro do círculo. A imagem cobre o círculo; o zoom
 * aproxima pelo meio e x/y andam até a borda da sobra (-1 a 1). Mesma conta em todo app.
 */
export function cropStyle(c: AvatarCrop): CSSProperties {
  const z = Math.max(1, c.zoom);
  const room = ((z - 1) / (2 * z)) * 100; // quanto dá para andar (% do círculo, antes do zoom)
  return { transform: `scale(${z}) translate(${-c.x * room}%, ${-c.y * room}%)` };
}

// ── O app está em destaque? (GIFs param quando não está) ────────────────────
function focusedNow(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden' && document.hasFocus();
}
function subscribeFocus(cb: () => void): () => void {
  window.addEventListener('focus', cb);
  window.addEventListener('blur', cb);
  document.addEventListener('visibilitychange', cb);
  return () => {
    window.removeEventListener('focus', cb);
    window.removeEventListener('blur', cb);
    document.removeEventListener('visibilitychange', cb);
  };
}
export function useAppFocused(): boolean {
  return useSyncExternalStore(subscribeFocus, focusedNow, () => true);
}

/** A foto dentro do círculo. GIF: quando o app sai de destaque, congela no quadro atual. */
export function AvatarImage({ view }: { view: AvatarView }) {
  const img = useRef<HTMLImageElement | null>(null);
  const [frozen, setFrozen] = useState<string | null>(null);

  useEffect(() => {
    if (!view.gif) return;
    const onChange = () => {
      if (focusedNow()) {
        setFrozen(null);
        return;
      }
      const el = img.current;
      if (!el || !el.naturalWidth) return;
      try {
        const c = document.createElement('canvas');
        c.width = el.naturalWidth;
        c.height = el.naturalHeight;
        c.getContext('2d')?.drawImage(el, 0, 0);
        setFrozen(c.toDataURL('image/png'));
      } catch {
        // sem congelar desta vez
      }
    };
    return subscribeFocus(onChange);
  }, [view.gif, view.src]);

  return (
    <img
      ref={img}
      className="av-img"
      src={frozen ?? view.src}
      alt=""
      draggable={false}
      style={cropStyle(view.crop)}
      data-paused={frozen ? 'sim' : 'nao'}
    />
  );
}

export function Avatar({
  name,
  avatar,
  small,
  large,
  speaking,
}: {
  name: string;
  avatar?: AvatarView | null;
  small?: boolean;
  large?: boolean;
  speaking?: boolean;
}) {
  const initial = [...name.trim()][0]?.toUpperCase() ?? '?';
  return (
    <span
      className={`av${small ? ' sm' : ''}${large ? ' lg' : ''}${speaking ? ' speaking' : ''}${avatar ? ' photo' : ''}`}
      style={avatar ? undefined : { background: colorFor(name) }}
      aria-hidden="true"
      data-testid={avatar ? 'avatar-photo' : undefined}
    >
      {avatar ? <AvatarImage view={avatar} /> : initial}
    </span>
  );
}
