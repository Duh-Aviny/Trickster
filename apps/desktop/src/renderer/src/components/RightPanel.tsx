import { useEffect, useRef, useState } from 'react';
import type { RoomMemberView } from '@tf/protocol';
import { t } from '../i18n/pt-BR';
import { useAppStore, type RightTab } from '../store';
import { Avatar } from './Avatar';
import { IconChat, IconChevron, IconHeadphonesOff, IconMicOff, IconUsers } from './Icons';
import { ColumnResizer } from './ColumnResizer';
import { ChatPanel } from './Chat';

/** Janela estreita (≤ 1180 px): o painel aberto flutua por cima da sala (ver refined.css). */
function useNarrow(): boolean {
  const query = '(max-width: 1180px)';
  const [narrow, setNarrow] = useState(
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return narrow;
}

/** Ícone do microfone de alguém (mudo / ensurdecido), ou nada se está ligado. */
export function MicBadge({ mic }: { mic: RoomMemberView['mic'] }) {
  if (mic === 'on') return null;
  const label = mic === 'deaf' ? t.som.surdo : t.som.mudo;
  return (
    <span className="mic-badge" title={label} aria-label={label} role="img">
      {mic === 'deaf' ? <IconHeadphonesOff size={14} /> : <IconMicOff size={14} />}
    </span>
  );
}

/** Aba Rede: quem está com o app aberto na rede do Radmin (eu primeiro). */
function NetworkList() {
  const people = useAppStore((s) => s.net.people);
  const hasNet = useAppStore((s) => s.net.network.ip !== null);
  if (!hasNet) return <p className="rp-empty">{t.painel.redeSemRadmin}</p>;
  const others = people.filter((p) => !p.me);
  return (
    <div className="rp-people" data-testid="network-list">
      <ul>
        {people.map((p) => (
          <li key={p.id} className={`person${p.me ? ' me' : ''}`} data-testid={`person-${p.name}`}>
            <Avatar name={p.name} avatar={p.avatar} small />
            <div className="person-text">
              <b>
                {p.name}
                {p.me && <span className="you"> ({t.sala.voceTag})</span>}
                {!p.me && p.outdated && (
                  <span
                    className="version-tag old"
                    data-testid={`version-old-${p.name}`}
                    title={p.version ? t.atualizar.versao(p.version) : undefined}
                  >
                    {t.atualizar.versaoAntiga}
                    {p.version ? ` · ${p.version}` : ''}
                  </span>
                )}
              </b>
              <span>{p.roomName ? t.painel.naSala(p.roomName) : t.painel.noInicio}</span>
            </div>
            <span className={`presence${p.roomName ? ' in-room' : ''}`} aria-hidden="true" />
          </li>
        ))}
      </ul>
      {others.length === 0 && <p className="rp-empty">{t.painel.redeVazia}</p>}
      <p className="rp-hint">{t.painel.redeDica}</p>
    </div>
  );
}

/**
 * Painel da direita (0.4.6): abas Chat (0.5.0, só dentro de uma sala) e Rede (quem está
 * online); pode ser recolhido numa faixa fina (com o número de mensagens novas).
 */
export function RightPanel() {
  const panel = useAppStore((s) => s.rightPanel);
  const setPanel = useAppStore((s) => s.setRightPanel);
  const onlineCount = useAppStore((s) => s.net.people.length);
  const inRoom = useAppStore((s) => s.net.room !== null);
  const unread = useAppStore((s) => s.chat.unread);
  const mentioned = useAppStore((s) => s.chat.mentioned);
  const narrow = useNarrow();
  // 0.5.0: o Chat só existe dentro de uma sala; fora dela, a aba Rede.
  const tab: RightTab = panel.tab === 'chat' && !inRoom ? 'rede' : panel.tab;
  const unreadBadge =
    unread > 0 ? (
      <span
        className={`tab-count unread${mentioned ? ' mention' : ''}`}
        data-testid="chat-unread"
        aria-label={t.painel.naoLidas(unread)}
        title={t.painel.naoLidas(unread)}
      >
        {mentioned ? '@' : unread > 99 ? '99+' : unread}
      </span>
    ) : null;
  const panelRef = useRef<HTMLElement | null>(null);

  // Janela estreita: começa recolhido e fecha ao clicar fora dele.
  useEffect(() => {
    if (narrow) setPanel({ open: false });
  }, [narrow, setPanel]);
  useEffect(() => {
    if (!narrow || !panel.open) return;
    const onDown = (e: MouseEvent) => {
      const el = panelRef.current;
      const target = e.target as Element | null;
      if (!el || el.contains(target)) return;
      // Os botões da faixa e o da mesa de som abrem/fecham o painel sozinhos.
      if (target?.closest?.('[data-testid="btn-open-mixer"]')) return;
      // Seletor de emojis, imagem aberta e janelinhas do chat ficam fora do painel.
      if (target?.closest?.('.emoji-picker, .chat-viewer, .overlay')) return;
      setPanel({ open: false });
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [narrow, panel.open, setPanel]);

  const openTab = (tab: RightTab) => setPanel({ open: true, tab });

  if (!panel.open) {
    return (
      <aside className="right-rail" aria-label={t.painel.titulo} data-testid="right-panel">
        {inRoom && (
          <button
            type="button"
            className="rail-btn"
            title={t.painel.abrirChat}
            aria-label={t.painel.abrirChat}
            data-testid="rail-chat"
            onClick={() => openTab('chat')}
          >
            <IconChat size={20} />
            {unread > 0 && (
              <span className={`rail-count unread${mentioned ? ' mention' : ''}`}>
                {mentioned ? '@' : unread > 99 ? '99+' : unread}
              </span>
            )}
          </button>
        )}
        <button
          type="button"
          className="rail-btn"
          title={t.painel.abrirRede}
          aria-label={t.painel.abrirRede}
          data-testid="rail-rede"
          onClick={() => openTab('rede')}
        >
          <IconUsers size={20} />
          {onlineCount > 0 && <span className="rail-count">{onlineCount}</span>}
        </button>
      </aside>
    );
  }

  return (
    <aside
      ref={panelRef}
      className="right-panel"
      aria-label={t.painel.titulo}
      data-testid="right-panel"
    >
      <ColumnResizer which="right" />
      <div className="rp-top">
        <div className="tabs" role="tablist" aria-label={t.painel.titulo}>
          {inRoom && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'chat'}
              className={tab === 'chat' ? 'on' : ''}
              data-testid="tab-chat"
              onClick={() => openTab('chat')}
            >
              <IconChat size={16} />
              {t.painel.chat}
              {tab !== 'chat' && unreadBadge}
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'rede'}
            className={tab === 'rede' ? 'on' : ''}
            data-testid="tab-rede"
            onClick={() => openTab('rede')}
          >
            <IconUsers size={16} />
            {t.painel.rede}
            {onlineCount > 0 && <span className="tab-count">{onlineCount}</span>}
          </button>
        </div>
        <button
          type="button"
          className="icon-square"
          title={t.painel.recolher}
          aria-label={t.painel.recolher}
          data-testid="rp-collapse"
          onClick={() => setPanel({ open: false })}
        >
          <IconChevron dir="right" size={16} />
        </button>
      </div>
      <div className={`rp-body${tab === 'chat' ? ' chat' : ''}`} role="tabpanel">
        {/* 0.4.13: a mesa de som foi para o painel da minha transmissão. */}
        {tab === 'chat' ? <ChatPanel /> : <NetworkList />}
      </div>
    </aside>
  );
}
