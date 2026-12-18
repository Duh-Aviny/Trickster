import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import {
  CHAT_FILE_MAX_BYTES,
  CHAT_FILES_PER_MESSAGE,
  CHAT_TEXT_MAX,
  isBlockedFileName,
  type ChatFile,
  type ChatMessage,
  type RoomMemberView,
} from '@tf/protocol';
import { t } from '../i18n/pt-BR';
import { useAppStore, type PendingChat } from '../store';
import { Avatar } from './Avatar';
import { Modal } from './Dialogs';
import { EmojiPicker, recentEmojis, rememberEmoji } from './EmojiPicker';
import {
  IconClip,
  IconClose,
  IconDownload,
  IconFile,
  IconPencil,
  IconReply,
  IconSend,
  IconSmile,
  IconTrash,
} from './Icons';

/**
 * Chat da sala (0.5.0, Etapa 5.14): aba "Chat" do painel da direita, só dentro de uma sala.
 * Texto com várias linhas, @marcação, responder, editar/apagar as minhas, reações com emoji,
 * "digitando…", imagens/GIFs/vídeos dentro do chat e arquivos com botão "Salvar".
 */

/** Mensagens seguidas da mesma pessoa dentro deste tempo ficam agrupadas. */
const GROUP_MS = 5 * 60_000;
/** Vídeos maiores que isto só carregam quando a pessoa clica. */
const VIDEO_AUTO_BYTES = 30 * 1024 * 1024;

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1).replace('.', ',') : Math.round(mb)} MB`;
}

const timeOf = (at: number) =>
  new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Pedaços do texto: texto comum, link (abre com confirmação) ou @marcação. */
export type Token = { kind: 'text' | 'link' | 'mention'; value: string };

export function tokenize(text: string, names: string[]): Token[] {
  const sorted = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
  const mention =
    sorted.length > 0
      ? `|((?<![\\p{L}\\p{N}_])@(?:${sorted.map(escapeRe).join('|')}))(?![\\p{L}\\p{N}_])`
      : '';
  const re = new RegExp(`(https?:\\/\\/[^\\s<>"']+)${mention}`, 'giu');
  const out: Token[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    let value = m[0];
    let kind: Token['kind'] = m[1] ? 'link' : 'mention';
    if (kind === 'link') {
      // Pontuação no fim ("veja https://x.com.") não faz parte do link.
      const trimmed = value.replace(/[.,;:!?)\]}]+$/, '');
      value = trimmed;
      if (!/^https?:\/\/[^/]/i.test(value)) kind = 'text';
    }
    if (at > last) out.push({ kind: 'text', value: text.slice(last, at) });
    out.push({ kind, value });
    last = at + value.length;
  }
  if (last < text.length) out.push({ kind: 'text', value: text.slice(last) });
  return out;
}

/** Quem foi marcado: nomes da sala que aparecem como "@Nome" no texto. */
export function mentionsIn(text: string, members: RoomMemberView[]): string[] {
  const ids: string[] = [];
  for (const m of members) {
    if (m.isMe) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])@${escapeRe(m.name)}(?![\\p{L}\\p{N}_])`, 'iu');
    if (re.test(text)) ids.push(m.id);
  }
  return ids;
}

function RichText({
  text,
  names,
  myName,
  onLink,
}: {
  text: string;
  names: string[];
  myName: string | null;
  onLink: (url: string) => void;
}) {
  const tokens = useMemo(() => tokenize(text, names), [text, names]);
  return (
    <>
      {tokens.map((tk, i) => {
        if (tk.kind === 'link') {
          return (
            <a
              key={i}
              href={tk.value}
              className="chat-link"
              onClick={(e) => {
                e.preventDefault();
                onLink(tk.value);
              }}
            >
              {tk.value}
            </a>
          );
        }
        if (tk.kind === 'mention') {
          const me = myName !== null && tk.value.slice(1).toLowerCase() === myName.toLowerCase();
          return (
            <span key={i} className={`chat-mention${me ? ' me' : ''}`}>
              {tk.value}
            </span>
          );
        }
        return <Fragment key={i}>{tk.value}</Fragment>;
      })}
    </>
  );
}

// ── Imagens, vídeos e arquivos ───────────────────────────────────────────────

/** Pede ao processo principal o endereço local (baixa do PC do dono se precisar). */
function useMediaSrc(id: string, enabled: boolean): { src: string | null; error: boolean } {
  const [state, setState] = useState<{ src: string | null; error: boolean }>({
    src: null,
    error: false,
  });
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void window.tf
      .chatMedia(id)
      .then((r) => {
        if (!alive) return;
        if (r.ok && r.data.ok && r.data.src) setState({ src: r.data.src, error: false });
        else setState({ src: null, error: true });
      })
      .catch(() => {
        if (alive) setState({ src: null, error: true });
      });
    return () => {
      alive = false;
    };
  }, [id, enabled]);
  return state;
}

function ChatImage({ file, onOpen }: { file: ChatFile; onOpen: (src: string) => void }) {
  const { src, error } = useMediaSrc(file.id, true);
  if (error) return <div className="chat-media-error">{t.chat.erroMidia}</div>;
  if (!src) return <div className="chat-media-loading" aria-label={t.chat.carregando} />;
  return (
    <button
      type="button"
      className="chat-img"
      title={file.name}
      data-testid="chat-image"
      onClick={() => onOpen(src)}
    >
      <img src={src} alt={file.name} draggable={false} />
    </button>
  );
}

function ChatVideo({ file }: { file: ChatFile }) {
  const [want, setWant] = useState(file.size <= VIDEO_AUTO_BYTES);
  const { src, error } = useMediaSrc(file.id, want);
  if (!want) {
    return (
      <button type="button" className="btn small chat-video-load" onClick={() => setWant(true)}>
        {t.chat.carregarVideo(formatSize(file.size))}
      </button>
    );
  }
  if (error) return <div className="chat-media-error">{t.chat.erroMidia}</div>;
  if (!src) return <div className="chat-media-loading video" aria-label={t.chat.carregando} />;
  return (
    <video className="chat-video" src={src} controls preload="metadata" data-testid="chat-video" />
  );
}

function FileCard({ file }: { file: ChatFile }) {
  const showToast = useAppStore((s) => s.showToast);
  const notify = useAppStore((s) => s.notify);
  const [busy, setBusy] = useState(false);
  return (
    <div className="chat-file" data-testid="chat-file">
      <IconFile size={22} />
      <div className="chat-file-text">
        <b title={file.name}>{file.name}</b>
        <span>{formatSize(file.size)}</span>
      </div>
      <button
        type="button"
        className="btn small"
        disabled={busy}
        data-testid="chat-file-save"
        onClick={() => {
          setBusy(true);
          void window.tf
            .chatSave(file.id)
            .then((r) => {
              if (r.ok && r.data.ok) showToast(t.chat.salvoEm(r.data.message ?? file.name));
              else notify('error', (r.ok && r.data.message) || t.erro.acao);
            })
            .catch(() => notify('error', t.erro.acao))
            .finally(() => setBusy(false));
        }}
      >
        <IconDownload size={14} />
        {t.chat.salvar}
      </button>
    </div>
  );
}

function Attachments({ files, onOpen }: { files: ChatFile[]; onOpen: (src: string) => void }) {
  if (files.length === 0) return null;
  return (
    <div className="chat-files">
      {files.map((f) =>
        f.kind === 'image' || f.kind === 'gif' ? (
          <ChatImage key={f.id} file={f} onOpen={onOpen} />
        ) : f.kind === 'video' ? (
          <ChatVideo key={f.id} file={f} />
        ) : (
          <FileCard key={f.id} file={f} />
        ),
      )}
    </div>
  );
}

// ── Uma mensagem ─────────────────────────────────────────────────────────────

interface RowCtx {
  me: RoomMemberView | null;
  byId: Map<string, RoomMemberView>;
  names: string[];
  onLink: (url: string) => void;
  onImage: (src: string) => void;
  onPicker: (anchor: HTMLElement, pick: (emoji: string) => void) => void;
  jumpTo: (id: string) => void;
}

function Reactions({ m, ctx }: { m: ChatMessage; ctx: RowCtx }) {
  const react = useAppStore((s) => s.chatReact);
  if (m.reactions.length === 0) return null;
  const myId = ctx.me?.id ?? '';
  return (
    <div className="chat-reactions">
      {m.reactions.map((r) => {
        const mine = r.by.includes(myId);
        const who = r.by.map((id) => (id === myId ? t.chat.voce : (ctx.byId.get(id)?.name ?? '?')));
        return (
          <button
            key={r.emoji}
            type="button"
            className={`chat-reaction${mine ? ' mine' : ''}`}
            aria-pressed={mine}
            title={t.chat.reagiram(who.join(', '), r.emoji)}
            data-testid="chat-reaction"
            onClick={() => react(m.id, r.emoji, !mine)}
          >
            <span className="re-emoji">{r.emoji}</span>
            <span className="re-count">{r.by.length}</span>
          </button>
        );
      })}
      <button
        type="button"
        className="chat-reaction add"
        aria-label={t.chat.reagir}
        title={t.chat.reagir}
        onClick={(e) =>
          ctx.onPicker(e.currentTarget, (emoji) => {
            const on = !m.reactions.find((x) => x.emoji === emoji)?.by.includes(myId);
            react(m.id, emoji, on);
          })
        }
      >
        <IconSmile size={14} />
      </button>
    </div>
  );
}

function Quote({ q, ctx }: { q: NonNullable<ChatMessage['reply']>; ctx: RowCtx }) {
  const text = q.text || (q.files > 0 ? `📎 ${t.chat.arquivos(q.files)}` : t.chat.apagada);
  return (
    <button type="button" className="chat-quote" onClick={() => ctx.jumpTo(q.id)}>
      <IconReply size={12} />
      <b>{q.name}</b>
      <span>{text}</span>
    </button>
  );
}

function MessageRow({ m, grouped, ctx }: { m: ChatMessage; grouped: boolean; ctx: RowCtx }) {
  const setReply = useAppStore((s) => s.setChatReply);
  const edit = useAppStore((s) => s.chatEdit);
  const del = useAppStore((s) => s.chatDelete);
  const react = useAppStore((s) => s.chatReact);
  const room = useAppStore((s) => s.net.room);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const author = ctx.byId.get(m.from);
  const mine = ctx.me !== null && m.from === ctx.me.id;
  const forMe = ctx.me !== null && m.mentions.includes(ctx.me.id);
  const myId = ctx.me?.id ?? '';

  const saveEdit = () => {
    if (editing === null) return;
    const text = editing.slice(0, CHAT_TEXT_MAX);
    if (text !== m.text && (text.trim() || m.files.length > 0)) {
      edit(m.id, text, mentionsIn(text, room?.members ?? []));
    }
    setEditing(null);
  };

  return (
    <div
      className={`chat-msg${grouped ? ' grouped' : ''}${forMe ? ' for-me' : ''}${mine ? ' mine' : ''}`}
      data-id={m.id}
      data-testid="chat-msg"
    >
      {!grouped ? (
        <Avatar name={m.name} avatar={author?.avatar ?? null} small />
      ) : (
        <span className="chat-gutter-time">{timeOf(m.at)}</span>
      )}
      <div className="chat-body">
        {!grouped && (
          <div className="chat-head">
            <b className="chat-name">{m.name}</b>
            <time className="chat-time">{timeOf(m.at)}</time>
          </div>
        )}
        {m.reply && <Quote q={m.reply} ctx={ctx} />}
        {m.deleted ? (
          <p className="chat-text deleted">{t.chat.apagada}</p>
        ) : editing !== null ? (
          <div className="chat-edit">
            <textarea
              value={editing}
              autoFocus
              maxLength={CHAT_TEXT_MAX}
              rows={Math.min(8, editing.split('\n').length + 1)}
              aria-label={t.chat.editar}
              data-testid="chat-edit-box"
              onChange={(e) => setEditing(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setEditing(null);
                } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  saveEdit();
                }
              }}
            />
            <small>{t.chat.salvarEdicao}</small>
          </div>
        ) : (
          m.text && (
            <p className="chat-text">
              <RichText
                text={m.text}
                names={ctx.names}
                myName={ctx.me?.name ?? null}
                onLink={ctx.onLink}
              />
              {m.edited && <span className="chat-edited"> {t.chat.editada}</span>}
            </p>
          )
        )}
        {!m.deleted && <Attachments files={m.files} onOpen={ctx.onImage} />}
        {!m.deleted && <Reactions m={m} ctx={ctx} />}
        {confirmDel && (
          <div className="chat-confirm" role="alertdialog" aria-label={t.chat.apagarConfirma}>
            <span>{t.chat.apagarConfirma}</span>
            <button
              type="button"
              className="btn small danger"
              data-testid="chat-delete-yes"
              onClick={() => {
                del(m.id);
                setConfirmDel(false);
              }}
            >
              {t.chat.apagarSim}
            </button>
            <button type="button" className="btn small ghost" onClick={() => setConfirmDel(false)}>
              {t.chat.apagarNao}
            </button>
          </div>
        )}
      </div>
      {!m.deleted && editing === null && (
        <div className="chat-actions" role="toolbar">
          {recentEmojis()
            .slice(0, 3)
            .map((e) => (
              <button
                key={e}
                type="button"
                className="quick-react"
                title={`${t.chat.reagir} ${e}`}
                aria-label={`${t.chat.reagir} ${e}`}
                onClick={() => {
                  const on = !m.reactions.find((x) => x.emoji === e)?.by.includes(myId);
                  rememberEmoji(e);
                  react(m.id, e, on);
                }}
              >
                {e}
              </button>
            ))}
          <button
            type="button"
            title={t.chat.reagir}
            aria-label={t.chat.reagir}
            data-testid="chat-react-btn"
            onClick={(e) =>
              ctx.onPicker(e.currentTarget, (emoji) => {
                const on = !m.reactions.find((x) => x.emoji === emoji)?.by.includes(myId);
                react(m.id, emoji, on);
              })
            }
          >
            <IconSmile size={15} />
          </button>
          <button
            type="button"
            title={t.chat.responder}
            aria-label={t.chat.responder}
            data-testid="chat-reply-btn"
            onClick={() => setReply(m)}
          >
            <IconReply size={15} />
          </button>
          {mine && (
            <button
              type="button"
              title={t.chat.editar}
              aria-label={t.chat.editar}
              data-testid="chat-edit-btn"
              onClick={() => setEditing(m.text)}
            >
              <IconPencil size={15} />
            </button>
          )}
          {mine && (
            <button
              type="button"
              className="danger"
              title={t.chat.apagar}
              aria-label={t.chat.apagar}
              data-testid="chat-delete-btn"
              onClick={() => setConfirmDel(true)}
            >
              <IconTrash size={15} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function PendingRow({ p, me }: { p: PendingChat; me: RoomMemberView | null }) {
  const retry = useAppStore((s) => s.chatRetry);
  const discard = useAppStore((s) => s.chatDiscard);
  return (
    <div className={`chat-msg mine pending ${p.status}`} data-testid="chat-pending">
      <Avatar name={me?.name ?? '?'} avatar={me?.avatar ?? null} small />
      <div className="chat-body">
        <div className="chat-head">
          <b className="chat-name">{me?.name ?? ''}</b>
          <time className="chat-time">
            {p.status === 'sending'
              ? `${t.chat.enviando}${p.files.length > 0 ? ` ${Math.round(p.progress * 100)}%` : ''}`
              : timeOf(p.at)}
          </time>
        </div>
        {p.text && <p className="chat-text">{p.text}</p>}
        {p.files.length > 0 && (
          <p className="chat-pending-files">📎 {p.files.map((f) => f.name).join(', ')}</p>
        )}
        {p.status === 'sending' && p.files.length > 0 && (
          <div className="chat-progress">
            <span style={{ width: `${Math.round(p.progress * 100)}%` }} />
          </div>
        )}
        {p.status === 'failed' && (
          <div className="chat-failed" role="alert">
            <span>{p.error ?? t.chat.falhou}</span>
            <button type="button" className="btn small" onClick={() => retry(p.cid)}>
              {t.chat.tentar}
            </button>
            <button type="button" className="btn small ghost" onClick={() => discard(p.cid)}>
              {t.chat.descartar}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Escrever ─────────────────────────────────────────────────────────────────

/** Confere os arquivos escolhidos; devolve os que podem ir e avisa os que não. */
function acceptFiles(current: File[], incoming: File[], notify: (text: string) => void): File[] {
  const out = [...current];
  for (const f of incoming) {
    if (isBlockedFileName(f.name)) {
      notify(t.chat.bloqueado);
      continue;
    }
    if (f.size > CHAT_FILE_MAX_BYTES) {
      notify(t.chat.grandeDemais(f.name));
      continue;
    }
    if (out.length >= CHAT_FILES_PER_MESSAGE) {
      notify(t.chat.muitos(CHAT_FILES_PER_MESSAGE));
      break;
    }
    out.push(f);
  }
  return out;
}

function AttachmentChip({ file, onRemove }: { file: File; onRemove: () => void }) {
  const url = useMemo(
    () => (file.type.startsWith('image/') ? URL.createObjectURL(file) : null),
    [file],
  );
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  return (
    <div className="chat-chip" data-testid="chat-chip">
      {url ? <img src={url} alt="" /> : <IconFile size={18} />}
      <span className="chip-name" title={file.name}>
        {file.name}
      </span>
      <span className="chip-size">{formatSize(file.size)}</span>
      <button
        type="button"
        className="icon-square"
        aria-label={t.chat.tirarAnexo(file.name)}
        onClick={onRemove}
      >
        <IconClose size={12} />
      </button>
    </div>
  );
}

function Composer({
  members,
  me,
  files,
  setFiles,
  onPicker,
}: {
  members: RoomMemberView[];
  me: RoomMemberView | null;
  files: File[];
  setFiles: (f: File[]) => void;
  onPicker: (anchor: HTMLElement, pick: (emoji: string) => void) => void;
}) {
  const send = useAppStore((s) => s.chatSend);
  const typing = useAppStore((s) => s.chatTyping);
  const replyTo = useAppStore((s) => s.chat.replyTo);
  const setReply = useAppStore((s) => s.setChatReply);
  const notify = useAppStore((s) => s.notify);
  const [text, setText] = useState('');
  const [mention, setMention] = useState<{ query: string; start: number; index: number } | null>(
    null,
  );
  const area = useRef<HTMLTextAreaElement | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const emojiBtn = useRef<HTMLButtonElement | null>(null);

  /** Onde o cursor fica depois de escolher um @nome ou um emoji (aplicado logo após desenhar). */
  const caretAfter = useRef<number | null>(null);

  // Altura acompanha o texto (até ~7 linhas). O cursor vai para o lugar certo no mesmo
  // instante (antes da próxima tecla), senão quem digita rápido teria letras fora do lugar.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
    const pos = caretAfter.current;
    if (pos !== null) {
      caretAfter.current = null;
      el.focus();
      el.setSelectionRange(pos, pos);
    }
  }, [text]);

  // Respondendo: o cursor vai para a caixa.
  useEffect(() => {
    if (replyTo) area.current?.focus();
  }, [replyTo]);

  const candidates = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    return members
      .filter((m) => !m.isMe && m.name.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)),
      )
      .slice(0, 6);
  }, [mention, members]);

  const updateMention = (value: string, caret: number) => {
    const before = value.slice(0, caret);
    const m = /(?:^|\s)@([^\s@]{0,32})$/u.exec(before);
    if (m) setMention({ query: m[1] ?? '', start: caret - (m[1]?.length ?? 0) - 1, index: 0 });
    else setMention(null);
  };

  const pickMention = (m: RoomMemberView) => {
    if (!mention) return;
    const el = area.current;
    const caret = el?.selectionStart ?? text.length;
    const next = `${text.slice(0, mention.start)}@${m.name} ${text.slice(caret)}`;
    const pos = mention.start + m.name.length + 2;
    caretAfter.current = pos;
    setText(next);
    setMention(null);
  };

  const insert = (s: string) => {
    const el = area.current;
    const a = el?.selectionStart ?? text.length;
    const b = el?.selectionEnd ?? text.length;
    const next = (text.slice(0, a) + s + text.slice(b)).slice(0, CHAT_TEXT_MAX);
    caretAfter.current = Math.min(a + s.length, next.length);
    setText(next);
  };

  const submit = () => {
    if (!text.trim() && files.length === 0) return;
    send(text, files, mentionsIn(text, members));
    setText('');
    setFiles([]);
    setMention(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention && candidates.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        setMention({
          ...mention,
          index: (mention.index + d + candidates.length) % candidates.length,
        });
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const c = candidates[mention.index];
        if (c) pickMention(c);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMention(null);
        return;
      }
    }
    if (e.key === 'Escape' && replyTo) {
      e.preventDefault();
      setReply(null);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const list = [...e.clipboardData.files];
    if (list.length === 0) return;
    e.preventDefault();
    setFiles(acceptFiles(files, list, (m) => notify('error', m)));
  };

  return (
    <div className="chat-composer">
      {replyTo && (
        <div className="chat-replying" data-testid="chat-replying">
          <IconReply size={13} />
          <span>
            {t.chat.respondendo(replyTo.name)}
            {replyTo.text && <em> — {replyTo.text.slice(0, 80)}</em>}
          </span>
          <button
            type="button"
            className="icon-square"
            aria-label={t.chat.cancelarResposta}
            title={t.chat.cancelarResposta}
            onClick={() => setReply(null)}
          >
            <IconClose size={12} />
          </button>
        </div>
      )}
      {files.length > 0 && (
        <div className="chat-chips">
          {files.map((f, i) => (
            <AttachmentChip
              key={`${f.name}-${i}`}
              file={f}
              onRemove={() => setFiles(files.filter((_, k) => k !== i))}
            />
          ))}
        </div>
      )}
      {mention && candidates.length > 0 && (
        <ul className="chat-mentions" role="listbox" data-testid="chat-mention-list">
          {candidates.map((c, i) => (
            <li key={c.id}>
              <button
                type="button"
                role="option"
                aria-selected={i === mention.index}
                className={i === mention.index ? 'on' : ''}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickMention(c);
                }}
              >
                <Avatar name={c.name} avatar={c.avatar} small />
                <span>{c.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="chat-input-row">
        <button
          type="button"
          className="chat-tool"
          aria-label={t.chat.anexar}
          title={t.chat.anexar}
          data-testid="chat-attach"
          onClick={() => fileInput.current?.click()}
        >
          <IconClip size={18} />
        </button>
        <textarea
          ref={area}
          className="chat-input"
          rows={1}
          value={text}
          maxLength={CHAT_TEXT_MAX}
          placeholder={t.chat.escrever}
          aria-label={t.chat.escrever}
          data-testid="chat-input"
          onChange={(e) => {
            setText(e.target.value);
            updateMention(e.target.value, e.target.selectionStart);
            if (e.target.value.trim()) typing();
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => setMention(null)}
        />
        <button
          ref={emojiBtn}
          type="button"
          className="chat-tool"
          aria-label={t.chat.emoji}
          title={t.chat.emoji}
          data-testid="chat-emoji"
          onClick={() => emojiBtn.current && onPicker(emojiBtn.current, insert)}
        >
          <IconSmile size={18} />
        </button>
        <button
          type="button"
          className="chat-tool send"
          aria-label={t.chat.enviar}
          title={t.chat.enviar}
          data-testid="chat-send"
          disabled={!text.trim() && files.length === 0}
          onClick={submit}
        >
          <IconSend size={18} />
        </button>
      </div>
      <p className="chat-tip">{me ? t.chat.dica : ''}</p>
      <input
        ref={fileInput}
        type="file"
        multiple
        hidden
        data-testid="chat-file-input"
        onChange={(e) => {
          setFiles(acceptFiles(files, [...(e.target.files ?? [])], (m) => notify('error', m)));
          e.target.value = '';
        }}
      />
    </div>
  );
}

function TypingLine({ members }: { members: RoomMemberView[] }) {
  const typing = useAppStore((s) => s.chat.typing);
  // Quem passou do tempo sai da lista sozinho (a memória limpa depois de 5 s).
  const names = members.filter((m) => !m.isMe && typing[m.id] !== undefined).map((m) => m.name);
  const text =
    names.length === 0
      ? ''
      : names.length === 1
        ? t.chat.digitando1(names[0] ?? '')
        : names.length === 2
          ? t.chat.digitando2(names[0] ?? '', names[1] ?? '')
          : t.chat.digitandoN;
  return (
    <div className="chat-typing" aria-live="polite" data-testid="chat-typing">
      {text && (
        <>
          <span className="dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          {text}
        </>
      )}
    </div>
  );
}

function LinkDialog({ url, onClose }: { url: string; onClose: () => void }) {
  const notify = useAppStore((s) => s.notify);
  return (
    <Modal title={t.chat.linkTitulo} labelId="chat-link-title" onClose={onClose}>
      <p className="muted">{t.chat.linkTexto}</p>
      <p className="chat-link-url" data-testid="chat-link-url">
        {url}
      </p>
      <div className="row end">
        <button type="button" className="btn ghost" onClick={onClose}>
          {t.chat.apagarNao}
        </button>
        <button
          type="button"
          className="btn gold"
          data-testid="chat-link-open"
          onClick={() => {
            void window.tf
              .openLink(url)
              .then((r) => {
                if (!r.ok || !r.data.ok) notify('error', (r.ok && r.data.message) || t.erro.acao);
              })
              .catch(() => notify('error', t.erro.acao));
            onClose();
          }}
        >
          {t.chat.linkAbrir}
        </button>
      </div>
    </Modal>
  );
}

function ImageViewer({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="chat-viewer" role="dialog" aria-label={t.chat.fecharImagem} onClick={onClose}>
      <img src={src} alt="" onClick={(e) => e.stopPropagation()} data-testid="chat-viewer-img" />
      <button
        type="button"
        className="icon-square"
        aria-label={t.chat.fecharImagem}
        onClick={onClose}
      >
        <IconClose size={18} />
      </button>
    </div>,
    document.body,
  );
}

// ── Painel ───────────────────────────────────────────────────────────────────

export function ChatPanel() {
  const room = useAppStore((s) => s.net.room);
  const messages = useAppStore((s) => s.chat.messages);
  const pending = useAppStore((s) => s.chat.pending);
  const chatSeen = useAppStore((s) => s.chatSeen);
  const notify = useAppStore((s) => s.notify);
  const [link, setLink] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ anchor: HTMLElement; pick: (e: string) => void } | null>(
    null,
  );
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [newBelow, setNewBelow] = useState(false);
  const list = useRef<HTMLDivElement | null>(null);
  const count = messages.length + pending.length;
  const lastCount = useRef(count);

  const members = useMemo(() => room?.members ?? [], [room]);
  const me = members.find((m) => m.isMe) ?? null;
  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const names = useMemo(() => members.map((m) => m.name), [members]);

  // Olhando o chat: zera as não lidas (e de novo quando a janela volta para a frente).
  useEffect(() => {
    chatSeen();
    const on = () => {
      if (!document.hidden) chatSeen();
    };
    window.addEventListener('focus', on);
    document.addEventListener('visibilitychange', on);
    return () => {
      window.removeEventListener('focus', on);
      document.removeEventListener('visibilitychange', on);
    };
  }, [chatSeen, messages.length]);

  // Mensagem nova: desce sozinho se eu já estava no fim; senão mostra "Mensagens novas".
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const grew = count > lastCount.current;
    lastCount.current = count;
    if (atBottom || !grew) el.scrollTop = el.scrollHeight;
    else setNewBelow(true);
  }, [count, atBottom]);

  // Imagens que terminam de carregar mudam a altura: continua no fim.
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const inner = el.firstElementChild;
    if (!inner) return;
    const ro = new ResizeObserver(() => {
      if (atBottom) el.scrollTop = el.scrollHeight;
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, [atBottom]);

  const onScroll = () => {
    const el = list.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    setAtBottom(bottom);
    if (bottom) setNewBelow(false);
  };

  const jumpTo = useCallback((id: string) => {
    const el = list.current?.querySelector<HTMLElement>(`[data-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }, []);

  const ctx: RowCtx = useMemo(
    () => ({
      me,
      byId,
      names,
      onLink: setLink,
      onImage: setImage,
      onPicker: (anchor, pick) => setPicker({ anchor, pick }),
      jumpTo,
    }),
    [me, byId, names, jumpTo],
  );

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const list2 = [...e.dataTransfer.files];
    if (list2.length > 0) setFiles(acceptFiles(files, list2, (m) => notify('error', m)));
  };

  if (!room) return null;

  const rows: ReactNode[] = [];
  let prev: ChatMessage | null = null;
  for (const m of messages) {
    const grouped =
      prev !== null &&
      prev.from === m.from &&
      !prev.deleted &&
      !m.reply &&
      m.at - prev.at < GROUP_MS;
    rows.push(<MessageRow key={m.id} m={m} grouped={grouped} ctx={ctx} />);
    prev = m;
  }

  return (
    <div
      className={`chat-panel${dragging ? ' dragging' : ''}`}
      data-testid="chat-panel"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <div className="chat-list" ref={list} onScroll={onScroll} data-testid="chat-list">
        <div className="chat-list-inner">
          {messages.length === 0 && pending.length === 0 && (
            <p className="rp-empty chat-empty">{t.chat.vazio}</p>
          )}
          {rows}
          {pending.map((p) => (
            <PendingRow key={p.cid} p={p} me={me} />
          ))}
        </div>
      </div>
      {newBelow && (
        <button
          type="button"
          className="chat-new-below"
          onClick={() => {
            const el = list.current;
            if (el) el.scrollTop = el.scrollHeight;
            setNewBelow(false);
          }}
        >
          <IconDownload size={13} />
          {t.chat.novas}
        </button>
      )}
      <TypingLine members={members} />
      <Composer
        members={members}
        me={me}
        files={files}
        setFiles={setFiles}
        onPicker={(anchor, pick) => setPicker({ anchor, pick })}
      />
      {dragging && (
        <div className="chat-drop" aria-hidden="true">
          <IconClip size={28} />
          {t.chat.soltar}
        </div>
      )}
      {picker && (
        <EmojiPicker
          anchor={picker.anchor}
          onPick={(e) => {
            picker.pick(e);
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}
      {link && <LinkDialog url={link} onClose={() => setLink(null)} />}
      {image && <ImageViewer src={image} onClose={() => setImage(null)} />}
    </div>
  );
}
