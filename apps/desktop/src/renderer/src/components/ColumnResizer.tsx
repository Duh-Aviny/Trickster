import { useRef, useState } from 'react';
import { t } from '../i18n/pt-BR';
import { RIGHT_LIMITS, SIDE_LIMITS, useAppStore, type ColumnWidths } from '../store';

/**
 * Alça para arrastar a borda de uma coluna (0.4.7). Clique duplo volta ao tamanho padrão.
 * Teclado: setas mudam 16 px. `edge` = de que lado da coluna a alça fica.
 */
export function ColumnResizer({ which }: { which: keyof ColumnWidths }) {
  const setColumn = useAppStore((s) => s.setColumn);
  const width = useAppStore((s) => s.columns[which]);
  const lim = which === 'side' ? SIDE_LIMITS : RIGHT_LIMITS;
  const start = useRef<{ id: number; x: number; w: number } | null>(null);
  const [active, setActive] = useState(false);
  // A coluna da esquerda cresce arrastando para a direita; a da direita, para a esquerda.
  const dir = which === 'side' ? 1 : -1;
  const label = which === 'side' ? t.layout.bordaEsquerda : t.layout.bordaDireita;

  const currentWidth = (el: HTMLElement) =>
    width ?? el.parentElement?.getBoundingClientRect().width ?? lim.min;

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={lim.min}
      aria-valuemax={lim.max}
      aria-valuenow={width ?? undefined}
      tabIndex={0}
      title={t.layout.dica}
      className={`col-resizer ${which}${active ? ' active' : ''}`}
      data-testid={`resizer-${which}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        start.current = { id: e.pointerId, x: e.clientX, w: currentWidth(e.currentTarget) };
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setActive(true);
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s || s.id !== e.pointerId) return;
        setColumn(which, s.w + (e.clientX - s.x) * dir);
      }}
      onPointerUp={(e) => {
        if (start.current?.id !== e.pointerId) return;
        start.current = null;
        setActive(false);
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }}
      onPointerCancel={() => {
        start.current = null;
        setActive(false);
      }}
      onDoubleClick={() => setColumn(which, null)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const step = (e.key === 'ArrowRight' ? 16 : -16) * dir;
        setColumn(which, currentWidth(e.currentTarget) + step);
      }}
    />
  );
}
