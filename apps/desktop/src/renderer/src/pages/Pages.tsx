import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n/pt-BR';
import { useAppStore } from '../store';
import { Avatar } from '../components/Avatar';
import { myAvatarView } from '../components/ProfileDialog';
import { IconMic, IconPlus, IconSpeaker, IconUpdate, IconUsers } from '../components/Icons';
import { KnockToasts, RoomView } from '../components/Room';
import { dbToPct } from '../components/SettingsDialog';

/**
 * O meio da janela (0.4.12, D-170): dentro de uma sala, a mesa; fora, o Início.
 * Não existem mais "páginas" — Ajustes e Sobre abrem numa janela por cima.
 */
export function MainArea() {
  const net = useAppStore((s) => s.net);
  return (
    <>
      {net.room ? (
        <RoomView room={net.room} reconnecting={net.mode === 'reconnecting'} />
      ) : (
        <Inicio />
      )}
      <KnockToasts knocks={net.knocks} />
    </>
  );
}

const MIC_TEST_MS = 15_000;

/** Início (fora de sala): seu cartão, teste do microfone, rede, versão e "Criar sala". */
function Inicio() {
  const net = useAppStore((s) => s.net);
  const act = useAppStore((s) => s.act);
  const settings = useAppStore((s) => (s.settings.status === 'ready' ? s.settings.data : null));
  const openSettings = useAppStore((s) => s.openSettings);
  const update = useAppStore((s) => s.update);
  const appInfo = useAppStore((s) => s.appInfo);
  const [hour] = useState(() => new Date().getHours());
  const name = settings?.displayName ?? '';
  // Sem nome ainda (primeira vez): boas-vindas em vez de "Bom dia, ".
  const greeting = !name
    ? t.inicio.titulo
    : hour < 12
      ? t.inicio.bomDia(name)
      : hour < 18
        ? t.inicio.boaTarde(name)
        : t.inicio.boaNoite(name);
  const ip = net.network.ip;
  const online = net.people.filter((p) => !p.me).length;
  const version =
    update?.current ?? (appInfo.status === 'ready' ? appInfo.info.version : null) ?? '';

  return (
    <section className="page home" data-testid="home">
      <header className="home-head">
        <h1>{greeting}</h1>
        <p className="lead">{t.inicio.lead}</p>
      </header>

      {net.mode === 'knocking' && (
        <div className="home-panel knocking" data-testid="knocking" role="status">
          <span className="spinner" aria-hidden="true" />
          <div className="grow">
            <b>{t.batendo.titulo}</b>
            <p>
              {net.knocking ? t.batendo.esperando(net.knocking.ownerName) : t.batendo.conectando}
            </p>
            {net.knocking && (
              <p className="muted">
                <IconSpeaker size={13} /> {net.knocking.roomName} · {t.batendo.prazo}
              </p>
            )}
          </div>
          <button
            type="button"
            className="btn small"
            onClick={() => void act(() => window.tf.cancelKnock())}
          >
            {t.batendo.cancelar}
          </button>
        </div>
      )}

      <div className="home-grid">
        <article className="home-card" aria-label={t.inicio.seuCartao}>
          <span className="home-rank" aria-hidden="true">
            A<br />♠
          </span>
          <Avatar name={name || '?'} avatar={myAvatarView(settings)} large />
          <b className="home-name">{name}</b>
          <small className="muted">{t.inicio.seuCartao}</small>
          <button
            type="button"
            className="btn small"
            data-testid="home-edit-profile"
            onClick={() => openSettings('perfil')}
          >
            {t.inicio.editar}
          </button>
          <span className="home-rank bottom" aria-hidden="true">
            A<br />♠
          </span>
        </article>

        <div className="home-side">
          <MicTest />

          <section className="home-panel" data-testid="home-net">
            <h2>
              <IconUsers size={15} /> {t.inicio.redeTitulo}
            </h2>
            {ip ? (
              <p>
                <span className="dot ok" aria-hidden="true" /> {t.inicio.radminOk} · {ip}
              </p>
            ) : (
              <>
                <p>
                  <span className="dot bad" aria-hidden="true" /> {t.inicio.radminFalta}
                </p>
                <p className="muted">{t.inicio.radminFaltaDica}</p>
              </>
            )}
            <p className="muted" data-testid="home-online">
              {t.inicio.amigos(online)}
            </p>
          </section>

          <section className="home-panel" data-testid="home-version">
            <h2>
              <IconUpdate size={15} /> {t.inicio.versaoTitulo}
            </h2>
            {update?.available ? (
              <div className="row">
                <p className="grow">
                  <b>{t.inicio.temNova(update.available.version)}</b>
                </p>
                <button
                  type="button"
                  className="btn gold small"
                  onClick={() => openSettings('sobre')}
                >
                  {t.inicio.verAtualizacao}
                </button>
              </div>
            ) : (
              <p className="muted">
                {version && update?.phase === 'idle' ? t.inicio.emDia(version) : version || '—'}
              </p>
            )}
          </section>
        </div>
      </div>

      <div className="home-cta">
        <button
          type="button"
          className="btn gold big"
          data-testid="home-create"
          disabled={!ip || net.mode !== 'idle'}
          onClick={() => void act(() => window.tf.createRoom())}
        >
          <IconPlus size={18} />
          {t.inicio.criar}
        </button>
        <small className="muted">{t.inicio.criarDica}</small>
      </div>
    </section>
  );
}

/** "Testar microfone": liga o medidor por 15 s (ou até clicar de novo). */
function MicTest() {
  const setMicTesting = useAppStore((s) => s.setMicTesting);
  const micDb = useAppStore((s) => s.voice.micDb);
  const speaking = useAppStore((s) => s.voice.speaking);
  const micError = useAppStore((s) => s.voice.micError);
  const sens = useAppStore((s) =>
    s.settings.status === 'ready' ? s.settings.data.audio.micSensitivity : -50,
  );
  const [testing, setTesting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const on = useRef(false);

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (on.current) setMicTesting(false);
    on.current = false;
    setTesting(false);
  };
  const start = () => {
    on.current = true;
    setMicTesting(true);
    setTesting(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(stop, MIC_TEST_MS);
  };
  // Saiu do Início (entrou numa sala, por exemplo): desliga o teste.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (on.current) setMicTesting(false);
    },
    [setMicTesting],
  );

  return (
    <section className="home-panel" data-testid="home-mic">
      <h2>
        <IconMic size={15} /> {t.inicio.micTitulo}
      </h2>
      <div className="row">
        <div className="meter grow" aria-label={t.som.medidor} data-testid="home-mic-meter">
          <div
            className={`meter-fill${testing && speaking ? ' on' : ''}`}
            style={{ width: `${testing ? dbToPct(micDb) : 0}%` }}
          />
          <div className="meter-mark" style={{ left: `${dbToPct(sens)}%` }} />
        </div>
        <button
          type="button"
          className={`btn small${testing ? '' : ' gold'}`}
          data-testid="home-mic-test"
          onClick={testing ? stop : start}
        >
          {testing ? t.inicio.micParar : t.inicio.micTestar}
        </button>
      </div>
      <p className="muted" aria-live="polite">
        {micError
          ? micError
          : !testing
            ? t.inicio.micParado
            : speaking
              ? t.inicio.micOuvindo
              : t.inicio.micDica}
      </p>
    </section>
  );
}
