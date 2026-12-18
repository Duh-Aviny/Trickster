import { useState } from 'react';
import { rttLevel } from '@tf/protocol';
import { t } from '../i18n/pt-BR';
import { useAppStore } from '../store';
import { Avatar } from './Avatar';
import { ColumnResizer } from './ColumnResizer';
import { MicBadge } from './RightPanel';
import { CardMenu } from './Room';
import {
  AppEye,
  HeartMark,
  IconChevron,
  IconCrown,
  IconPlus,
  IconSpeaker,
  SignalBars,
} from './Icons';
import { AddressDialog } from './Dialogs';
import { UserPanel } from './UserPanel';

/** 0.5.0: sinal de conexão de cada pessoa (atraso até o dono da sala). */
export function ConnSignal({ rtt, name }: { rtt: number | null; name: string }) {
  const level = rtt === null ? 0 : rttLevel(rtt);
  const label =
    rtt === null
      ? t.conexao.medindo
      : t.conexao.dica(
          level === 3 ? t.conexao.boa : level === 2 ? t.conexao.media : t.conexao.ruim,
          rtt,
        );
  return (
    <span
      className="conn-signal"
      role="img"
      aria-label={`${name}: ${label}`}
      title={label}
      data-testid={`signal-${name}`}
      data-level={level}
    >
      <SignalBars level={level} />
    </span>
  );
}

/** Coluna da esquerda, no estilo Discord (D-021): salas na rede + perfil. */
export function Sidebar() {
  const net = useAppStore((s) => s.net);
  const act = useAppStore((s) => s.act);
  const [askIp, setAskIp] = useState(false);
  // 0.4.11: clique direito em alguém da sala = mesmo menu da carta.
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  const voice = useAppStore((s) => s.voice);
  const watching = useAppStore((s) => s.rtc.watching);
  const iShare = useAppStore((s) => s.rtc.share !== null);
  const watch = useAppStore((s) => s.watch);
  const unwatch = useAppStore((s) => s.unwatch);
  const speakingIds = new Set(voice.peers.filter((p) => p.speaking).map((p) => p.id));
  const idle = net.mode === 'idle';
  const current = net.room;

  return (
    <aside className="sidebar">
      <ColumnResizer which="side" />
      <section className="rooms" aria-label={t.sidebar.salasTitulo}>
        <h3 className="eyebrow">{t.sidebar.salasTitulo}</h3>

        {!net.network.ip && <p className="side-note warn">{t.sidebar.semRadmin}</p>}
        {net.network.ip && net.discovered.length === 0 && (
          <p className="side-note">{t.sidebar.salasVazio}</p>
        )}

        <ul className="room-list">
          {net.discovered.map((r) => {
            const here =
              r.mine || (current !== null && current.host === r.host && current.port === r.port);
            const full = r.count >= r.max;
            if (here && current) {
              return (
                <li key={r.key}>
                  <div className="room-card current" title={current.name}>
                    <div className="room-title">
                      <IconSpeaker size={15} />
                      <span className="room-name">{current.name}</span>
                      <small>
                        {current.members.length}/{r.max}
                      </small>
                    </div>
                    <span className="room-tag">
                      {r.mine ? t.sidebar.suaSala : t.sidebar.voceEsta}
                    </span>
                    <div className="room-members">
                      {current.members.map((m) => (
                        <div
                          key={m.id}
                          className={`member${speakingIds.has(m.id) || (m.isMe && voice.speaking) ? ' speaking' : ''}${menu?.id === m.id ? ' menu-open' : ''}`}
                          data-testid={`side-member-${m.name}`}
                          title={t.carta.dica}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            // Ao lado do clique, sem sair da janela.
                            const W = 272;
                            const H = m.isMe ? 70 : 230;
                            setMenu({
                              id: m.id,
                              x: Math.max(6, Math.min(e.clientX, window.innerWidth - W - 6)),
                              y: Math.max(6, Math.min(e.clientY, window.innerHeight - H - 6)),
                            });
                          }}
                        >
                          <Avatar
                            name={m.name}
                            avatar={m.avatar}
                            small
                            speaking={speakingIds.has(m.id) || (m.isMe && voice.speaking)}
                          />
                          <span className="member-name">{m.name}</span>
                          {m.isOwner && <IconCrown size={12} title="dono" />}
                          {!m.isOwner && <ConnSignal rtt={m.rtt ?? null} name={m.name} />}
                          {(m.isMe ? iShare : m.sharing) && (
                            <span
                              className="live-tag"
                              data-testid={`live-${m.name}`}
                              title={t.sidebar.liveDica(m.name)}
                            >
                              <HeartMark />
                              {t.sidebar.live}
                            </span>
                          )}
                          <MicBadge mic={m.isMe ? voice.mic : m.mic} />
                          {!m.isMe &&
                            m.sharing &&
                            (() => {
                              const on = watching.some((w) => w.sharerId === m.id);
                              const label = on
                                ? t.sidebar.pararDe(m.name)
                                : t.sidebar.assistirDe(m.name);
                              return (
                                <button
                                  type="button"
                                  className={`side-watch${on ? ' on' : ''}`}
                                  aria-label={label}
                                  aria-pressed={on}
                                  title={label}
                                  data-testid={`side-watch-${m.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (on) unwatch(m.id);
                                    else watch(m.id);
                                  }}
                                >
                                  <AppEye size={13} />
                                </button>
                              );
                            })()}
                          {menu?.id === m.id && (
                            <CardMenu
                              m={m}
                              pos={{ x: menu.x, y: menu.y }}
                              canRemove={current.isOwner}
                              fixed
                              onClose={() => setMenu(null)}
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </li>
              );
            }
            return (
              <li key={r.key}>
                <button
                  type="button"
                  className="room-card plain"
                  disabled={!idle || full}
                  title={full ? t.sidebar.cheia : t.sidebar.bater}
                  aria-label={`${r.name} · ${r.ownerName} · ${full ? t.sidebar.cheia : `${r.count}/${r.max}`}`}
                  onClick={() => void act(() => window.tf.knock(r.key))}
                >
                  <span className="room-title">
                    <IconSpeaker size={15} />
                    <span className="room-name">{r.name}</span>
                    <small>{full ? t.sidebar.cheia : `${r.count}/${r.max}`}</small>
                  </span>
                  <span className="member">
                    <Avatar
                      name={r.ownerName}
                      avatar={
                        net.people.find((p) => p.name === r.ownerName && p.roomName === r.name)
                          ?.avatar ?? null
                      }
                      small
                    />
                    <span className="member-name">{r.ownerName}</span>
                    <IconCrown size={12} title="dono" />
                  </span>
                  {idle && !full && (
                    <span className="knock-hint">
                      {t.sidebar.bater}
                      <IconChevron dir="right" size={13} />
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        {/* 0.4.12: criar/entrar só fora de sala. */}
        {idle && (
          <div className="create">
            <button
              type="button"
              className="btn gold wide"
              disabled={!net.network.ip}
              aria-label={t.sidebar.criarSala}
              title={t.sidebar.criarSala}
              onClick={() => void act(() => window.tf.createRoom())}
            >
              <IconPlus size={16} />
              <span className="lbl">{t.sidebar.criarSala}</span>
            </button>
            <button type="button" className="link-btn" onClick={() => setAskIp(true)}>
              {t.sidebar.entrarIp}
            </button>
          </div>
        )}
      </section>

      <UserPanel />
      {askIp && <AddressDialog onClose={() => setAskIp(false)} />}
    </aside>
  );
}
