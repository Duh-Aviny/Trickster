import iconUrl from '../assets/icon-128.png';
import { t } from '../i18n/pt-BR';
import { useAppStore } from '../store';
import { IconUpdate } from './Icons';

/**
 * Barra de título. A área inteira arrasta a janela (e clique duplo maximiza); os botões
 * minimizar/maximizar/fechar são os do próprio Windows, recoloridos pelo processo principal,
 * e ficam por cima do canto direito. 0.4.6: só uma linha fina embaixo (menos enfeite).
 */
export function TitleBar() {
  const appInfo = useAppStore((s) => s.appInfo);
  const update = useAppStore((s) => s.update);
  const openSettings = useAppStore((s) => s.openSettings);
  const hasUpdate = !!update?.available;
  const profile =
    appInfo.status === 'ready' && appInfo.info.profile !== 'principal'
      ? appInfo.info.profile
      : null;

  return (
    <header className="titlebar" data-testid="titlebar">
      <div className="titlebar-drag">
        <img src={iconUrl} alt="" width={16} height={16} />
        <span className="titlebar-name">{t.appName}</span>
        {profile && <span className="titlebar-profile">— {profile}</span>}
        {/* 0.4.10: versão nova disponível — fica piscando de leve até atualizar. */}
        {hasUpdate && (
          <button
            type="button"
            className="titlebar-update"
            data-testid="titlebar-update"
            aria-label={`${t.atualizar.icone}: ${update.available?.version ?? ''}`}
            title={`${t.atualizar.icone}: ${update.available?.version ?? ''}`}
            onClick={() => openSettings('sobre')}
          >
            <IconUpdate size={14} />
          </button>
        )}
      </div>
    </header>
  );
}
