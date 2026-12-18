import { useCallback, useEffect, useRef, useState } from 'react';
import { configureUiSounds, playUiSound } from '../audio/ui-sounds';
import { t } from '../i18n/pt-BR';
import { useAppStore, type SettingsSection } from '../store';
import { UninstallDialog, UpdateRoomDialog, useDialogSound } from './Dialogs';
import { DiamondSeal, IconCards, IconClose, IconInfo, IconSpeaker, IconUsers } from './Icons';
import { closeAnimated } from './mesaMotion';
import { Avatar } from './Avatar';
import { myAvatarView, ProfileEditor } from './ProfileDialog';

/**
 * Janela de Ajustes (0.4.12, D-169): abre por cima de tudo (sem sair da sala), com seções no
 * lado. Fecha pelo X ou pelo Esc — não fecha clicando fora, para não perder o que estava mexendo.
 */
const SECTIONS: { id: SettingsSection; label: string; icon: React.ReactNode }[] = [
  { id: 'perfil', label: t.ajustes.perfil, icon: null },
  { id: 'som', label: t.ajustes.som, icon: <IconSpeaker size={16} /> },
  { id: 'rede', label: t.ajustes.rede, icon: <IconUsers size={16} /> },
  { id: 'visual', label: t.ajustes.visual, icon: <IconCards size={16} /> },
  { id: 'sobre', label: t.ajustes.sobre, icon: <IconInfo size={16} /> },
];

export function SettingsDialog({ section }: { section: SettingsSection }) {
  useDialogSound();
  const open = useAppStore((s) => s.openSettings);
  const closeNow = useAppStore((s) => s.closeSettings);
  const overlay = useRef<HTMLDivElement | null>(null);
  // 0.5.4: fecha encolhendo de leve (sem animações, na hora).
  const close = useCallback(() => closeAnimated(overlay.current, closeNow), [closeNow]);
  const settingsData = useAppStore((s) => (s.settings.status === 'ready' ? s.settings.data : null));
  const name = settingsData?.displayName ?? '?';
  const hasUpdate = useAppStore((s) => !!s.update?.available);
  const box = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  useEffect(() => {
    box.current?.scrollTo?.({ top: 0 });
  }, [section]);

  const current = SECTIONS.find((x) => x.id === section) ?? SECTIONS[0];
  return (
    <div className="overlay" ref={overlay}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ajustes-t"
        className="dialog settings"
        data-testid="settings-dialog"
      >
        <div className="picker-card settings-card">
          <header className="picker-head">
            <DiamondSeal size={22} id="seal-ajustes" />
            <h2 id="ajustes-t">{t.ajustes.titulo}</h2>
            <button
              type="button"
              className="icon-square"
              aria-label={t.ajustes.fechar}
              title={t.ajustes.fechar}
              data-testid="settings-close"
              onClick={close}
            >
              <IconClose size={16} />
            </button>
          </header>
          <div className="settings-cols">
            <nav className="settings-nav" aria-label={t.ajustes.secoes}>
              {SECTIONS.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  className={`settings-tab${x.id === section ? ' on' : ''}`}
                  aria-current={x.id === section ? 'page' : undefined}
                  data-testid={`settings-tab-${x.id}`}
                  onClick={() => open(x.id)}
                >
                  <span className="settings-ico" aria-hidden="true">
                    {x.id === 'perfil' ? (
                      <Avatar name={name} avatar={myAvatarView(settingsData)} small />
                    ) : (
                      x.icon
                    )}
                  </span>
                  <span>{x.label}</span>
                  {x.id === 'sobre' && hasUpdate && (
                    <span className="settings-dot" aria-label={t.atualizar.icone} />
                  )}
                </button>
              ))}
            </nav>
            <div className="settings-body" ref={box} data-testid={`settings-${section}`}>
              <h3 className="settings-title">{current?.label}</h3>
              {section === 'perfil' && <ProfileEditor />}
              {section === 'som' && <SoundSettings />}
              {section === 'rede' && <NetworkSettings />}
              {section === 'visual' && <VisualSettings />}
              {section === 'sobre' && <AboutSettings />}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function NetworkSettings() {
  const ip = useAppStore((s) => s.net.network.ip);
  const online = useAppStore((s) => s.net.people.filter((p) => !p.me).length);
  return (
    <div className="settings-section">
      <p className="muted">{t.ajustes.redeDica}</p>
      <dl className="info-list">
        <dt>{t.configuracoes.radminIp}</dt>
        <dd data-testid="radmin-ip">{ip ?? t.configuracoes.semRadmin}</dd>
        <dt>{t.inicio.redeTitulo}</dt>
        <dd>{t.inicio.amigos(online)}</dd>
      </dl>
    </div>
  );
}

/** 0.5.4: Visual — por enquanto só o interruptor das animações (os temas virão aqui). */
function VisualSettings() {
  const on = useAppStore((s) => s.animations);
  const setOn = useAppStore((s) => s.setAnimations);
  const windowsReduce =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return (
    <div className="settings-section">
      <div className="cm-row visual-row">
        <span>
          <b>{t.ajustes.animacoes}</b>
        </span>
        <div className="seg" role="group" aria-label={t.ajustes.animacoes}>
          <button
            type="button"
            className={on ? 'on' : ''}
            aria-pressed={on}
            data-testid="anim-on"
            onClick={() => setOn(true)}
          >
            {t.ajustes.ligadas}
          </button>
          <button
            type="button"
            className={!on ? 'on' : ''}
            aria-pressed={!on}
            data-testid="anim-off"
            onClick={() => setOn(false)}
          >
            {t.ajustes.desligadas}
          </button>
        </div>
      </div>
      <p className="muted">{t.ajustes.animacoesDica}</p>
      {windowsReduce && <p className="picker-tip warn">{t.ajustes.reduzirAviso}</p>}
    </div>
  );
}

function AboutSettings() {
  const appInfo = useAppStore((s) => s.appInfo);
  const loadAppInfo = useAppStore((s) => s.loadAppInfo);
  const [askUninstall, setAskUninstall] = useState(false);
  useEffect(() => {
    void loadAppInfo();
  }, [loadAppInfo]);
  return (
    <div className="settings-section">
      <UpdateBox />
      <h2>{t.sobre.titulo}</h2>
      <p className="muted">Trickster · Aviny</p>
      <p>
        Use somente em redes privadas com pessoas de confiança. O controle de mouse e teclado
        permite agir no seu PC. Para interromper, use Retomar ou Ctrl + Shift + Pause.
      </p>
      {appInfo.status === 'ready' && (
        <dl className="info-list">
          <dt>{t.sobre.versao}</dt>
          <dd data-testid="app-version">{appInfo.info.version}</dd>
          <dt>{t.sobre.protocolo}</dt>
          <dd>{appInfo.info.protocolVersion}</dd>
          <dt>{t.sobre.perfil}</dt>
          <dd>{appInfo.info.profile}</dd>
          <dt>{t.sobre.tecnico}</dt>
          <dd className="muted">
            Electron {appInfo.info.electron} · Chromium {appInfo.info.chrome} · Node{' '}
            {appInfo.info.node} · {appInfo.info.platform}/{appInfo.info.arch}
          </dd>
        </dl>
      )}
      {(appInfo.status === 'loading' || appInfo.status === 'idle') && (
        <p className="muted">{t.sobre.carregando}</p>
      )}
      {appInfo.status === 'error' && <p role="alert">{t.sobre.erroInfo}</p>}
      <h2>{t.ajustes.comoFunciona}</h2>
      <ol className="steps">
        {t.inicio.passos.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ol>
      {appInfo.status === 'ready' && appInfo.info.canUninstall && (
        <div className="uninstall-box">
          <h2>{t.sobre.desinstalarTitulo}</h2>
          <p className="muted">{t.sobre.desinstalarTexto}</p>
          <button
            type="button"
            className="btn danger"
            data-testid="btn-uninstall"
            onClick={() => setAskUninstall(true)}
          >
            {t.sobre.desinstalar}
          </button>
        </div>
      )}
      {askUninstall && <UninstallDialog onClose={() => setAskUninstall(false)} />}
    </div>
  );
}

/** Salva um ajuste só quando a pessoa para de arrastar (não grava o arquivo a cada pixel). */
function useDebounced<T>(fn: (v: T) => void, ms = 300): (v: T) => void {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  }, [fn]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return (v: T) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => latest.current(v), ms);
  };
}

/** dB do microfone (-90…-10) → posição na barra (0…100%). */
export const dbToPct = (db: number) => Math.max(0, Math.min(100, ((db + 90) / 80) * 100));

/** Seção "Som e voz": microfone, detecção de voz e sons do programa. */
function SoundSettings() {
  const audio = useAppStore((s) => (s.settings.status === 'ready' ? s.settings.data.audio : null));
  const setAudioSettings = useAppStore((s) => s.setAudioSettings);
  const setMicTesting = useAppStore((s) => s.setMicTesting);
  const micDb = useAppStore((s) => s.voice.micDb);
  const speaking = useAppStore((s) => s.voice.speaking);
  const micError = useAppStore((s) => s.voice.micError);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [sens, setSens] = useState(audio?.micSensitivity ?? -50);
  const [vol, setVol] = useState(audio?.uiVolume ?? 0.5);
  const saveSens = useDebounced((v: number) => void setAudioSettings({ micSensitivity: v }));
  const saveVol = useDebounced((v: number) => void setAudioSettings({ uiVolume: v }));

  // O medidor liga o microfone enquanto esta tela está aberta (mesmo fora de uma sala).
  useEffect(() => {
    setMicTesting(true);
    return () => setMicTesting(false);
  }, [setMicTesting]);

  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.enumerateDevices) return;
    const load = () =>
      void md
        .enumerateDevices()
        .then((list) => setDevices(list.filter((d) => d.kind === 'audioinput' && d.deviceId)))
        .catch(() => {});
    load();
    // Os nomes dos microfones só aparecem depois que o microfone foi ligado uma vez.
    const later = setTimeout(load, 1_200);
    md.addEventListener?.('devicechange', load);
    return () => {
      clearTimeout(later);
      md.removeEventListener?.('devicechange', load);
    };
  }, []);

  if (!audio) return null;
  return (
    <div className="sound-settings settings-section" data-testid="sound-settings">
      <label className="field">
        <span>{t.som.microfone}</span>
        <select
          value={audio.micDeviceId ?? ''}
          onChange={(e) => void setAudioSettings({ micDeviceId: e.target.value || null })}
        >
          <option value="">{t.som.padraoWindows}</option>
          {devices
            .filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications')
            .map((d, i) => (
              <option key={d.deviceId} value={d.deviceId.slice(0, 300)}>
                {d.label || `${t.som.microfone} ${i + 1}`}
              </option>
            ))}
        </select>
      </label>
      {micError && <p className="muted small">{micError}</p>}

      <div className="field">
        <span>{t.som.sensibilidade}</span>
        <div className="meter" aria-label={t.som.medidor} data-testid="mic-meter">
          <div
            className={`meter-fill${speaking ? ' on' : ''}`}
            style={{ width: `${dbToPct(micDb)}%` }}
          />
          <div className="meter-mark" style={{ left: `${dbToPct(sens)}%` }} />
          <input
            type="range"
            min={-90}
            max={-10}
            step={1}
            value={sens}
            aria-label={t.som.sensibilidade}
            onChange={(e) => {
              const v = Number(e.target.value);
              setSens(v);
              saveSens(v);
            }}
          />
        </div>
        <small className="muted">
          {t.som.sensibilidadeDica} {speaking && <b className="speak-tag">● {t.som.falando}</b>}
        </small>
      </div>

      <label className="check">
        <input
          type="checkbox"
          checked={audio.noiseReduction}
          onChange={(e) => void setAudioSettings({ noiseReduction: e.target.checked })}
        />
        <span>
          {t.som.tratamento}
          <small className="muted"> — {t.som.tratamentoDica}</small>
        </span>
      </label>

      <h3>{t.som.sonsPrograma}</h3>
      <div className="row">
        <label className="check">
          <input
            type="checkbox"
            checked={audio.uiSounds}
            onChange={(e) => void setAudioSettings({ uiSounds: e.target.checked })}
          />
          <span>{t.som.ligados}</span>
        </label>
        <label className="check grow">
          <span>{t.som.volume}</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(vol * 100)}
            disabled={!audio.uiSounds}
            aria-label={`${t.som.sonsPrograma}: ${t.som.volume}`}
            onChange={(e) => {
              const v = Number(e.target.value) / 100;
              setVol(v);
              configureUiSounds(audio.uiSounds, v);
              saveVol(v);
            }}
          />
        </label>
        <button
          type="button"
          className="btn small"
          disabled={!audio.uiSounds}
          onClick={() => playUiSound('transmitir', { force: true })}
        >
          {t.som.testar}
        </button>
      </div>
    </div>
  );
}

/** 0.4.10: Sobre → versão nova disponível, de quem vem, "Atualizar agora" e progresso. */
function UpdateBox() {
  const check = useAppStore((s) => s.checkUpdates);
  const update = useAppStore((s) => s.update);
  const inRoom = useAppStore((s) => s.net.room !== null);
  const start = useAppStore((s) => s.startUpdate);
  const [askRoom, setAskRoom] = useState(false);
  const [later, setLater] = useState(false);
  if (!update) return null;
  const a = update.available;
  const busy =
    update.phase === 'downloading' || update.phase === 'verifying' || update.phase === 'installing';
  const go = () => {
    if (inRoom) setAskRoom(true);
    else start();
  };
  return (
    <div className={`update-box${a ? ' has-update' : ''}`} data-testid="update-box">
      <h2>{t.atualizar.titulo}</h2>
      {!a && update.phase === 'idle' && <p className="muted">{t.atualizar.emDia}</p>}
      {!busy && (
        <button
          type="button"
          className="btn small"
          disabled={update.phase === 'checking'}
          data-testid="check-updates"
          onClick={check}
        >
          {update.phase === 'checking'
            ? 'Consultando o GitHub…'
            : 'Verificar atualizações no GitHub'}
        </button>
      )}
      {a && (
        <>
          <p data-testid="update-available">
            <strong>{t.atualizar.disponivel(a.version)}</strong>{' '}
            <span className="muted">
              · {t.atualizar.tamanho((a.size / 1024 / 1024).toFixed(0))}
            </span>
          </p>
          <p className="muted">{t.atualizar.deQuem(a.from)}</p>
        </>
      )}
      {busy && (
        <>
          <div
            className="update-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(update.progress * 100)}
            data-testid="update-progress"
          >
            <div style={{ width: `${Math.round(update.progress * 100)}%` }} />
          </div>
          <p className="muted" data-testid="update-phase">
            {update.phase === 'downloading'
              ? `${t.atualizar.baixando} ${Math.round(update.progress * 100)}%`
              : update.phase === 'verifying'
                ? t.atualizar.conferindo
                : t.atualizar.instalando}
          </p>
        </>
      )}
      {update.phase === 'error' && update.error && (
        <p role="alert" data-testid="update-error">
          {t.atualizar.erro}: {update.error}
        </p>
      )}
      {a && !busy && !later && (
        <div className="row">
          <button type="button" className="btn gold" data-testid="btn-update" onClick={go}>
            {update.phase === 'error' ? t.atualizar.tentar : t.atualizar.agora}
          </button>
          <button type="button" className="btn" onClick={() => setLater(true)}>
            {t.atualizar.depois}
          </button>
        </div>
      )}
      {a && !busy && later && (
        <div className="row">
          <button type="button" className="btn small" onClick={() => setLater(false)}>
            {t.atualizar.agora}
          </button>
        </div>
      )}
      {askRoom && (
        <UpdateRoomDialog
          onClose={() => setAskRoom(false)}
          onConfirm={() => {
            setAskRoom(false);
            start();
          }}
        />
      )}
    </div>
  );
}
