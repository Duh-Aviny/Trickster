import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n/pt-BR';

/**
 * Seletor de emojis do chat (0.5.0): as mesmas categorias do painel do Windows (Win + .),
 * busca em português e uma fileira de "Recentes". Os desenhos são os emojis do próprio
 * Windows (fonte do sistema). Abre por cima de tudo, perto do botão que o chamou.
 */

/** [grupo, emoji, palavras para busca] — gerado por build/gen-emoji.mjs. */
type Entry = [number, string, string];

let cache: Entry[] | null = null;
async function loadEmojis(): Promise<Entry[]> {
  if (cache) return cache;
  const mod = (await import('./emoji-data.json')) as unknown as { default: Entry[] };
  cache = mod.default;
  return cache;
}

const RECENT_KEY = 'tf.emojiRecent';
const RECENT_MAX = 24;
/** Começa com estes enquanto a pessoa não usou nenhum. */
const STARTERS = ['👍', '😂', '❤️', '🔥', '😮', '😢', '🎉', '👀'];

export function recentEmojis(): string[] {
  try {
    const raw = window.localStorage?.getItem(RECENT_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(list) && list.every((x) => typeof x === 'string') && list.length > 0) {
      return (list as string[]).slice(0, RECENT_MAX);
    }
  } catch {
    // sem memória
  }
  return STARTERS;
}

export function rememberEmoji(e: string): void {
  try {
    const next = [e, ...recentEmojis().filter((x) => x !== e)].slice(0, RECENT_MAX);
    window.localStorage?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // sem memória desta vez
  }
}

const GROUP_ICON: Record<number, string> = {
  0: '😀',
  1: '👋',
  3: '🐻',
  4: '🍔',
  5: '🚗',
  6: '⚽',
  7: '💡',
  8: '💟',
  9: '🏁',
};
const GROUPS = [0, 1, 3, 4, 5, 6, 7, 8, 9];

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function EmojiPicker({
  anchor,
  onPick,
  onClose,
}: {
  /** Elemento perto do qual abrir. */
  anchor: HTMLElement | null;
  onPick: (emoji: string) => void;
  onClose: () => void;
}) {
  const [all, setAll] = useState<Entry[] | null>(cache);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<number | 'recent'>('recent');
  const box = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const recents = useMemo(() => recentEmojis(), []);

  useEffect(() => {
    if (all) return;
    let alive = true;
    void loadEmojis().then((d) => {
      if (alive) setAll(d);
    });
    return () => {
      alive = false;
    };
  }, [all]);

  // Fecha com Esc ou clicando fora.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const onDown = (e: MouseEvent) => {
      const el = box.current;
      if (el && !el.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown);
    };
  }, [anchor, onClose]);

  // Posição: acima do botão (ou abaixo, se não couber), sem sair da janela.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const r = anchor?.getBoundingClientRect() ?? { left: 20, top: 200, bottom: 200, right: 20 };
    const w = el.offsetWidth || 320;
    const h = el.offsetHeight || 360;
    const left = Math.max(6, Math.min(r.right - w, window.innerWidth - w - 6));
    const above = r.top - h - 6;
    const top = above >= 6 ? above : Math.min(r.bottom + 6, window.innerHeight - h - 6);
    setPos({ left, top: Math.max(6, top) });
  }, [anchor, all]);

  const shown = useMemo(() => {
    if (!all) return [];
    const q = norm(query.trim());
    if (q) {
      const words = q.split(/\s+/);
      return all.filter((e) => words.every((w) => norm(e[2]).includes(w))).map((e) => e[1]);
    }
    if (group === 'recent') return recents;
    return all.filter((e) => e[0] === group).map((e) => e[1]);
  }, [all, query, group, recents]);

  const pick = (e: string) => {
    rememberEmoji(e);
    onPick(e);
  };

  return createPortal(
    <div
      ref={box}
      className="emoji-picker"
      role="dialog"
      aria-label={t.chat.emoji}
      data-testid="emoji-picker"
      style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}
    >
      <input
        className="emoji-search"
        placeholder={t.chat.buscarEmoji}
        aria-label={t.chat.buscarEmoji}
        value={query}
        autoFocus
        onChange={(e) => setQuery(e.target.value)}
      />
      {!query && (
        <div className="emoji-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={group === 'recent'}
            className={group === 'recent' ? 'on' : ''}
            title={t.chat.recentes}
            aria-label={t.chat.recentes}
            onClick={() => setGroup('recent')}
          >
            🕘
          </button>
          {GROUPS.map((g) => (
            <button
              key={g}
              type="button"
              role="tab"
              aria-selected={group === g}
              className={group === g ? 'on' : ''}
              title={t.chat.grupos[g]}
              aria-label={t.chat.grupos[g]}
              onClick={() => setGroup(g)}
            >
              {GROUP_ICON[g]}
            </button>
          ))}
        </div>
      )}
      <div className="emoji-title">
        {query ? t.chat.buscarEmoji : group === 'recent' ? t.chat.recentes : t.chat.grupos[group]}
      </div>
      <div className="emoji-grid" data-testid="emoji-grid">
        {!all && <p className="emoji-empty">{t.chat.carregando}</p>}
        {all && shown.length === 0 && <p className="emoji-empty">{t.chat.semEmoji}</p>}
        {shown.map((e) => (
          <button
            key={e}
            type="button"
            className="emoji-cell"
            aria-label={e}
            title={e}
            onClick={() => pick(e)}
          >
            {e}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
