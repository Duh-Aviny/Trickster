import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { DISPLAY_NAME_MAX } from '@tf/protocol';
import { playUiSound } from '../audio/ui-sounds';
import { t } from '../i18n/pt-BR';
import { useAppStore } from '../store';
import { novidadesDe } from '../novidades';
import { Avatar } from './Avatar';
import { DiamondSeal, IconClose } from './Icons';
import { closeAnimated } from './mesaMotion';

/** Som de abrir e fechar janelinha (D-105). */
export function useDialogSound(): void {
  useEffect(() => {
    playUiSound('janela');
    return () => playUiSound('fechar-janela');
  }, []);
}

/**
 * Janelinha padrão (0.4.12, D-171): mesmo estilo das janelas novas (selo, título, X), no lugar
 * da moldura antiga de enfeites. Sem X quando a pergunta precisa de resposta (ex.: o nome).
 */
export function Modal({
  title,
  children,
  labelId,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  labelId: string;
  onClose?: (() => void) | undefined;
  wide?: boolean;
}) {
  useDialogSound();
  const overlay = useRef<HTMLDivElement | null>(null);
  // 0.5.4: fecha encolhendo de leve (sem animações, na hora).
  const animatedClose = useCallback(() => {
    if (onClose) closeAnimated(overlay.current, onClose);
  }, [onClose]);
  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') animatedClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, animatedClose]);
  return (
    <div className="overlay" ref={overlay}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelId}
        className={`dialog tf-modal${wide ? ' wide' : ''}`}
      >
        <div className="picker-card">
          <header className="picker-head">
            <DiamondSeal size={20} id={`seal-${labelId}`} />
            <h2 id={labelId}>{title}</h2>
            {onClose && (
              <button
                type="button"
                className="icon-square"
                aria-label={t.fecharAviso}
                title={t.fecharAviso}
                onClick={animatedClose}
              >
                <IconClose size={16} />
              </button>
            )}
          </header>
          <div className="tf-modal-body">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** Primeira vez: pergunta o nome que os amigos vão ver. */
export function NameDialog() {
  const saveName = useAppStore((s) => s.saveName);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    await saveName(name.trim());
    setBusy(false);
  };

  return (
    <Modal title={t.nome.pergunta} labelId="name-q">
      <form className="name-form" onSubmit={(e) => void submit(e)}>
        <div className="name-card" aria-hidden="true">
          <span className="home-rank">
            A<br />♠
          </span>
          <Avatar name={name.trim() || '?'} large />
          <b className="home-name">{name.trim() || '…'}</b>
        </div>
        <div className="grow">
          <p className="muted">{t.nome.dica}</p>
          <label className="field">
            <span>{t.nome.campo}</span>
            <input
              ref={input}
              value={name}
              maxLength={DISPLAY_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
            />
          </label>
          <div className="row end">
            <button type="submit" className="btn gold" disabled={!name.trim() || busy}>
              {t.nome.continuar}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

/** Plano B: entrar digitando o IP do Radmin do amigo. */
export function AddressDialog({ onClose }: { onClose: () => void }) {
  const act = useAppStore((s) => s.act);
  const [address, setAddress] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!address.trim()) return;
    if (await act(() => window.tf.knockAddress(address.trim()))) onClose();
  };

  return (
    <Modal title={t.ip.titulo} labelId="ip-q" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)}>
        <p className="muted">{t.ip.texto}</p>
        <label className="field">
          <span>{t.ip.campo}</span>
          <input
            ref={input}
            value={address}
            maxLength={64}
            placeholder="26.123.45.67"
            onChange={(e) => setAddress(e.target.value)}
            autoComplete="off"
          />
        </label>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            {t.ip.cancelar}
          </button>
          <button type="submit" className="btn gold" disabled={!address.trim()}>
            {t.ip.bater}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** "Fulano entrou na sala": aviso pequeno no canto, some sozinho em 4 s (D-127). */
export function JoinToasts() {
  const toasts = useAppStore((s) => s.joinToasts);
  const people = useAppStore((s) => s.net.people);
  if (toasts.length === 0) return null;
  return (
    <div className="toast-stack joins" role="status" aria-live="polite">
      {toasts.map((j) => (
        <div key={j.key} className="tf-toast small" data-testid="join-toast">
          <Avatar
            name={j.name}
            avatar={people.find((p) => p.name === j.name)?.avatar ?? null}
            small
          />
          <span>{t.entrou(j.name)}</span>
        </div>
      ))}
    </div>
  );
}

/** 0.5.0: aviso pequeno no canto (ex.: "Salvo em Downloads: foto.png"). */
export function SmallToast() {
  const toast = useAppStore((s) => s.toast);
  if (!toast) return null;
  return (
    <div className="toast-stack joins" role="status" aria-live="polite">
      <div key={toast.key} className="tf-toast small" data-testid="small-toast">
        <span>{toast.text}</span>
      </div>
    </div>
  );
}

/** Confirmação de "Desinstalar" (uma pergunta só; D-123). */
export function UninstallDialog({ onClose }: { onClose: () => void }) {
  const act = useAppStore((s) => s.act);
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await act(async () => {
      const r = await window.tf.uninstall();
      if (!r.ok) return r;
      return {
        ok: true as const,
        data: r.data.ok ? { ok: true } : { ok: false, message: t.desinstalar.erro },
      };
    });
    if (!ok) setBusy(false);
  };
  return (
    <Modal
      title={t.desinstalar.pergunta}
      labelId="uninstall-q"
      onClose={busy ? undefined : onClose}
    >
      <p>{t.desinstalar.apaga}</p>
      <ul className="uninstall-list">
        {t.desinstalar.itens.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
      <p className="muted">{t.desinstalar.salaAberta}</p>
      <p className="muted">{t.desinstalar.naoVolta}</p>
      <div className="row end">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          {t.desinstalar.cancelar}
        </button>
        <button
          type="button"
          className="btn danger"
          data-testid="confirm-uninstall"
          disabled={busy}
          onClick={() => void confirm()}
        >
          {t.desinstalar.confirmar}
        </button>
      </div>
    </Modal>
  );
}

/** Aviso no meio da tela, em moldura do tema; some sozinho depois de 10 s ou no "Ok". */
export function NoticeToast() {
  const notice = useAppStore((s) => s.notice);
  const dismiss = useAppStore((s) => s.dismissNotice);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(dismiss, 10_000);
    return () => clearTimeout(id);
  }, [notice, dismiss]);
  if (!notice) return null;
  const isError = notice.kind === 'error';
  return (
    <>
      {/* Escurece o fundo para o aviso chamar atenção; clicar fora também fecha. */}
      <div className="notice-backdrop" aria-hidden="true" onClick={dismiss} />
      <div className={`notice ${notice.kind}`} role={isError ? 'alert' : 'status'} key={notice.key}>
        <div className={`picker-card notice-card${isError ? ' danger' : ''}`}>
          <header className="picker-head">
            <DiamondSeal size={20} id="seal-aviso" />
            <h2>{isError ? t.aviso.atencao : t.aviso.titulo}</h2>
          </header>
          <div className="notice-body">
            <p>{notice.text}</p>
            <button type="button" className="btn gold" aria-label={t.fecharAviso} onClick={dismiss}>
              {t.aviso.ok}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

/** 0.4.10: atualizar estando numa sala (vai sair por uns segundos). */
export function UpdateRoomDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal title={t.atualizar.salaTitulo} labelId="update-room-q" onClose={onClose}>
      <p>{t.atualizar.salaTexto}</p>
      <div className="row end">
        <button type="button" className="btn" onClick={onClose}>
          {t.atualizar.depois}
        </button>
        <button
          type="button"
          className="btn gold"
          data-testid="confirm-update-room"
          onClick={onConfirm}
        >
          {t.atualizar.salaSim}
        </button>
      </div>
    </Modal>
  );
}

/** 0.4.10: "Novidades da versão X" — uma vez, quando o app abre numa versão mais nova. */
export function NovidadesDialog({ version }: { version: string }) {
  const seen = useAppStore((s) => s.updateNotesSeen);
  return (
    <Modal title={t.atualizar.novidadesTitulo(version)} labelId="novidades-t" onClose={seen} wide>
      <ul className="novidades-list" data-testid="novidades">
        {novidadesDe(version).map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      <div className="row end">
        <button type="button" className="btn gold" data-testid="novidades-ok" onClick={seen}>
          {t.atualizar.entendi}
        </button>
      </div>
    </Modal>
  );
}
