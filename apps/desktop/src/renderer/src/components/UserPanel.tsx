import { t } from '../i18n/pt-BR';
import { useAppStore } from '../store';
import { Avatar } from './Avatar';
import { myAvatarView } from './ProfileDialog';
import { useState } from 'react';
import {
  IconBroadcast,
  IconGear,
  IconHeadphones,
  IconHeadphonesOff,
  IconMic,
  IconMicOff,
  IconStop,
} from './Icons';
import { SharePicker } from './Share';

/** Painel do próprio usuário (canto inferior esquerdo, como no Discord). */
export function UserPanel() {
  const openSettings = useAppStore((s) => s.openSettings);
  const settings = useAppStore((s) => s.settings);
  const room = useAppStore((s) => s.net.room);
  const mic = useAppStore((s) => s.voice.mic);
  const speaking = useAppStore((s) => s.voice.speaking);
  const micError = useAppStore((s) => s.voice.micError);
  const micSilent = useAppStore((s) => s.voice.micSilent);
  const toggleMute = useAppStore((s) => s.toggleMute);
  const toggleDeaf = useAppStore((s) => s.toggleDeaf);
  const openProfile = useAppStore((s) => s.openProfile);
  const avatar = myAvatarView(settings.status === 'ready' ? settings.data : null);
  const name =
    settings.status === 'ready' && settings.data.displayName
      ? settings.data.displayName
      : t.userPanel.semNome;
  const sharing = useAppStore((s) => s.rtc.share !== null);
  const stopShare = useAppStore((s) => s.stopShare);
  const [picking, setPicking] = useState(false);
  const micOff = mic !== 'on';
  const deaf = mic === 'deaf';

  return (
    <footer className="user-panel">
      {/* 0.4.17 (D-185): começar/parar a transmissão aqui no Meu cantinho. */}
      {room &&
        (sharing ? (
          <button
            type="button"
            className="btn live user-share"
            data-testid="btn-stop-share"
            title={t.mesa.pararTransmitir}
            onClick={() => void stopShare()}
          >
            <IconStop size={15} />
            <span className="lbl">{t.mesa.pararTransmitir}</span>
          </button>
        ) : (
          <button
            type="button"
            className="btn gold user-share"
            data-testid="btn-share"
            title={t.sala.compartilhar}
            onClick={() => setPicking(true)}
          >
            <IconBroadcast size={15} />
            <span className="lbl">{t.sala.compartilhar}</span>
          </button>
        ))}
      {picking && <SharePicker onClose={() => setPicking(false)} />}
      <div className="user-row">
        <button
          type="button"
          className="user-identity"
          title={t.perfil.abrir}
          aria-label={t.perfil.abrir}
          data-testid="open-profile"
          onClick={() => openProfile(true)}
        >
          <Avatar name={name} avatar={avatar} speaking={speaking && room !== null} />
        </button>
        <span
          className="user-name"
          role="button"
          tabIndex={-1}
          title={t.perfil.abrir}
          onClick={() => openProfile(true)}
        >
          {name}
          {micSilent && room ? (
            <small className="warn-text" data-testid="mic-silent">
              {t.userPanel.micSemSom}
            </small>
          ) : (
            <small>{room ? t.userPanel.naSala(room.name) : t.userPanel.foraDeSala}</small>
          )}
        </span>
        <div className="user-actions">
          <button
            type="button"
            className={`slot${micOff ? ' off' : ''}${(micError || micSilent) && room ? ' warn' : ''}`}
            title={
              micError && room
                ? micError
                : micSilent && room
                  ? t.userPanel.micSemSomDica
                  : micOff
                    ? t.userPanel.desmutar
                    : t.userPanel.mutar
            }
            aria-label={micOff ? t.userPanel.desmutar : t.userPanel.mutar}
            aria-pressed={micOff}
            data-testid="btn-mic"
            onClick={toggleMute}
          >
            {micOff ? <IconMicOff size={17} /> : <IconMic size={17} />}
          </button>
          <button
            type="button"
            className={`slot${deaf ? ' off' : ''}`}
            title={deaf ? t.userPanel.desensurdecer : t.userPanel.ensurdecer}
            aria-label={deaf ? t.userPanel.desensurdecer : t.userPanel.ensurdecer}
            aria-pressed={deaf}
            data-testid="btn-deaf"
            onClick={toggleDeaf}
          >
            {deaf ? <IconHeadphonesOff size={17} /> : <IconHeadphones size={17} />}
          </button>
          <button
            type="button"
            className="slot"
            title={t.userPanel.configuracoes}
            aria-label={t.userPanel.configuracoes}
            onClick={() => openSettings('som')}
          >
            <IconGear size={17} />
          </button>
        </div>
      </div>
    </footer>
  );
}
