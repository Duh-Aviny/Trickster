import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Card, CardSuit } from '@tf/protocol';
import {
  FRAME_PAD,
  RULE_HEIGHT,
  VSEP_WIDTH,
  frameBorderSvg,
  nubSvg,
  ruleSvg,
  suitSvg,
  vsepSvg,
} from './ornaments';

/** Mede o tamanho de um elemento e acompanha mudanças (janela redimensionada etc.). */
function useSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

interface FrameProps {
  children: ReactNode;
  className?: string;
  /** Coroa de bobo no meio da borda de baixo. */
  crown?: boolean;
  /** Plaquinha de título encaixada no topo. */
  title?: string;
  testId?: string;
  /** 'danger' = borda avermelhada (avisos de problema). */
  tone?: 'gold' | 'danger';
}

/** Moldura com a borda decorada do tema (desenho único, sem emendas). */
export function Frame({ children, className, crown, title, testId, tone }: FrameProps) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  return (
    <div ref={ref} className={`frame${className ? ` ${className}` : ''}`} data-testid={testId}>
      {w > 0 && h > 0 && (
        <svg
          className="frame-border"
          aria-hidden="true"
          width={w + FRAME_PAD * 2}
          height={h + FRAME_PAD * 2}
          dangerouslySetInnerHTML={{
            __html: frameBorderSvg(w, h, { centerBottom: crown ?? false, tone: tone ?? 'gold' }),
          }}
        />
      )}
      {title && (
        <div className="frame-title">
          <Plaque>{title}</Plaque>
        </div>
      )}
      {children}
    </div>
  );
}

/** Divisória horizontal decorada. `onBg` = desenhada sobre o fundo (não sobre painel). */
export function Rule({ onBg }: { onBg?: boolean }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  return (
    <div ref={ref} className="rule" aria-hidden="true">
      {w > 0 && (
        <svg
          width={w}
          height={RULE_HEIGHT}
          dangerouslySetInnerHTML={{ __html: ruleSvg(w, onBg ? '#080709' : undefined) }}
        />
      )}
    </div>
  );
}

/** Separador vertical entre colunas. */
export function VSep({ side }: { side: 'left' | 'right' }) {
  const [ref, { h }] = useSize<HTMLDivElement>();
  return (
    <div ref={ref} className={`vsep ${side}`} aria-hidden="true">
      {h > 0 && (
        <svg width={VSEP_WIDTH} height={h} dangerouslySetInnerHTML={{ __html: vsepSvg(h) }} />
      )}
    </div>
  );
}

/** Plaquinha dourada com pontas em seta. */
export function Plaque({ children, small }: { children: ReactNode; small?: boolean }) {
  return (
    <span className={`plaque${small ? ' small' : ''}`}>
      <span>{children}</span>
    </span>
  );
}

const SUIT_NAME: Record<CardSuit, string> = { s: 'espadas', h: 'copas', d: 'ouros', c: 'paus' };
const RANK_NAME: Record<Card['rank'], string> = {
  A: 'Ás',
  K: 'Rei',
  Q: 'Dama',
  J: 'Valete',
  '10': 'Dez',
};

export function cardLabel(card: Card): string {
  return `${RANK_NAME[card.rank]} de ${SUIT_NAME[card.suit]}`;
}

export function SuitIcon({ suit, size = 14 }: { suit: CardSuit; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="-7 -7 14 14"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: suitSvg(suit, 0, 0, 5.5) }}
    />
  );
}

/** Índice de carta (letra + naipe) nos cantos, como num baralho de verdade. */
export function CardIndex({ card }: { card: Card }) {
  return (
    <>
      <span className="card-index tl" aria-label={cardLabel(card)}>
        <b>{card.rank}</b>
        <SuitIcon suit={card.suit} />
      </span>
      <span className="card-index br" aria-hidden="true">
        <b>{card.rank}</b>
        <SuitIcon suit={card.suit} />
      </span>
    </>
  );
}

/** Losangos nas pontas de um botão. */
export function Nubs() {
  return (
    <>
      <svg
        className="nub l"
        width={10}
        height={10}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: nubSvg() }}
      />
      <svg
        className="nub r"
        width={10}
        height={10}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: nubSvg() }}
      />
    </>
  );
}
