import { useEffect, useId } from 'react';
import type { AudioApp } from '@tf/protocol';
import { t } from '../i18n/pt-BR';
import { useAppStore } from '../store';

/** Cor estável por programa para o quadradinho com a letra (quando não há ícone). */
const TILE_COLORS = ['#3d6fd6', '#5a62d6', '#2f8f6a', '#b0612c', '#8a4fc0', '#2a8aa6', '#b23f63'];
function tileColor(key: string): string {
  let h = 0;
  for (const ch of key) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length] ?? '#3d6fd6';
}

/** Nome para mostrar: o das propriedades do programa, ou o nome do arquivo. */
export function appTitle(a: AudioApp): string {
  return a.label || a.name;
}

/**
 * Volume do Windows (0–1, linear) → largura da barrinha. A raiz quadrada aproxima como o
 * ouvido percebe: som baixo ainda aparece.
 */
export function meterWidth(level: number): number {
  return Math.round(Math.min(1, Math.sqrt(Math.max(0, level))) * 100);
}

function AppIcon({ app }: { app: AudioApp }) {
  if (app.icon) return <img className="mx-icon" src={app.icon} alt="" draggable={false} />;
  const letter = [...appTitle(app).trim()][0]?.toUpperCase() ?? '?';
  return (
    <span className="mx-icon letter" style={{ background: tileColor(app.exe) }}>
      {letter}
    </span>
  );
}

/**
 * Mesa de som (0.4.6): cada programa com som, com ícone, nome, barrinha de volume ao vivo e
 * o botão "Vai junto / Só você". `holder` = quem está mostrando (mantém a lista atualizada
 * mesmo sem transmitir).
 */
export function Mixer({ holder, compact }: { holder: string; compact?: boolean }) {
  const state = useAppStore((s) => s.appAudio);
  const sharing = useAppStore((s) => s.rtc.share !== null);
  const setApp = useAppStore((s) => s.setAppAudio);
  const setEnabled = useAppStore((s) => s.setAppAudioEnabled);
  const holdMixer = useAppStore((s) => s.holdMixer);
  const switchId = useId();

  useEffect(() => {
    holdMixer(holder, true);
    return () => holdMixer(holder, false);
  }, [holder, holdMixer]);

  if (!state.available) {
    return (
      <div className="mixer" data-testid="app-audio">
        <p className="mx-empty">{t.som.indisponivel}</p>
      </div>
    );
  }

  return (
    <div className={`mixer${compact ? ' compact' : ''}`} data-testid="app-audio">
      {!compact && (
        <div className="mx-head">
          <div>
            <h4>{t.painel.mesaTitulo}</h4>
            <p>{sharing ? t.painel.mesaSub : t.painel.mesaSubFora}</p>
          </div>
        </div>
      )}
      <label className="mx-master" htmlFor={switchId}>
        <span>{t.painel.mandar}</span>
        <button
          id={switchId}
          type="button"
          role="switch"
          className={`switch${state.enabled ? ' on' : ''}`}
          aria-checked={state.enabled}
          data-testid="mixer-master"
          onClick={() => void setEnabled(!state.enabled)}
        >
          <span />
        </button>
      </label>
      {state.problem && <p className="mx-problem">{state.problem}</p>}
      {!state.enabled && <p className="mx-off">{t.painel.somDesligado}</p>}
      {state.apps.length === 0 ? (
        <p className="mx-empty">{t.som.nenhumPrograma}</p>
      ) : (
        <ul className={`mx-list${state.enabled ? '' : ' disabled'}`}>
          {state.apps.map((a) => {
            const title = appTitle(a);
            return (
              <li key={a.exe} className={`mx-row${a.sending ? ' on' : ''}`} data-testid="mixer-row">
                <AppIcon app={a} />
                <div className="mx-main">
                  <div className="mx-name">
                    <span className="mx-title" title={title}>
                      {title}
                    </span>
                    {a.voiceApp ? (
                      <span className="mx-sub">{t.som.programaVoz}</span>
                    ) : (
                      a.label &&
                      a.label.toLowerCase() !== a.name.toLowerCase() && (
                        <span className="mx-sub">{a.name}</span>
                      )
                    )}
                  </div>
                  <div className="mx-meter" aria-hidden="true">
                    <i style={{ width: `${meterWidth(a.level)}%` }} />
                  </div>
                </div>
                <button
                  type="button"
                  className={`mx-toggle${a.sending ? ' on' : ''}`}
                  aria-pressed={a.sending}
                  disabled={!state.enabled}
                  title={a.sending ? t.painel.vaiJuntoDica(title) : t.painel.soVoceDica(title)}
                  onClick={() => void setApp(a.exe, !a.sending)}
                >
                  <span className="knob" />
                  {a.sending ? t.painel.vaiJunto : t.painel.soVoce}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!compact && <p className="mx-hint">{t.painel.mesaDica}</p>}
    </div>
  );
}
