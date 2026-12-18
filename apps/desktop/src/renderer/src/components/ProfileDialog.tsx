import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AVATAR_MAX_BYTES,
  AVATAR_STATIC_MAX_SIDE,
  DISPLAY_NAME_MAX,
  MY_PHOTOS_MAX,
  ROOM_NAME_MAX,
  type AvatarCrop,
  type AvatarView,
  type Settings,
} from '@tf/protocol';
import { t } from '../i18n/pt-BR';
import { useAppStore } from '../store';
import { Avatar, colorFor, cropStyle } from './Avatar';
import { IconClose } from './Icons';

const NO_CROP: AvatarCrop = { x: 0, y: 0, zoom: 1 };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Minha foto guardada → como mostrar (endereço local servido pelo app). */
export function myAvatarView(s: Settings | null): AvatarView | null {
  const a = s?.avatar;
  return a
    ? { src: `app://twisted-fate/avatar/${a.hash}`, crop: a.crop, gif: a.ext === 'gif' }
    : null;
}

function isGif(bytes: Uint8Array): boolean {
  return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
}

/**
 * Foto parada → no máximo 512 px de lado, em WebP (mantém transparência). GIF não passa
 * por aqui: vai como está, para continuar animado.
 */
async function shrinkStatic(file: Blob): Promise<Uint8Array> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, AVATAR_STATIC_MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k));
  const h = Math.max(1, Math.round(bmp.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('sem canvas');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.92));
  if (!blob) throw new Error('não deu para converter');
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Janela "Seu perfil" (0.4.8): nome, foto ou GIF e o recorte (arrastar + zoom). O arquivo
 * original não é cortado — o recorte vai junto e cada app mostra igual.
 */
export function ProfileEditor() {
  const settings = useAppStore((s) => (s.settings.status === 'ready' ? s.settings.data : null));
  const saveName = useAppStore((s) => s.saveName);
  const saveAvatar = useAppStore((s) => s.saveAvatar);
  const saveCrop = useAppStore((s) => s.saveCrop);
  const clearAvatar = useAppStore((s) => s.clearAvatar);
  const choosePhoto = useAppStore((s) => s.choosePhoto);
  const forgetPhoto = useAppStore((s) => s.forgetPhoto);
  const saveRoomName = useAppStore((s) => s.saveRoomName);
  const current = myAvatarView(settings);
  const photos = settings?.myPhotos ?? [];
  const full = photos.length >= MY_PHOTOS_MAX;
  /** 0.5.0: "Guardar também em Minhas fotos" (marcado por padrão). */
  const [keep, setKeep] = useState(true);
  const [roomName, setRoomName] = useState(settings?.roomName ?? '');

  const [name, setName] = useState(settings?.displayName ?? '');
  const [crop, setCrop] = useState<AvatarCrop>(current?.crop ?? NO_CROP);
  /** Foto nova escolhida agora (ainda não salva). */
  const [picked, setPicked] = useState<{ bytes: Uint8Array; url: string; gif: boolean } | null>(
    null,
  );
  const [removed, setRemoved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const circle = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  const preview: AvatarView | null = picked
    ? { src: picked.url, crop, gif: picked.gif }
    : removed || !current
      ? null
      : { ...current, crop };

  useEffect(
    () => () => {
      if (picked) URL.revokeObjectURL(picked.url);
    },
    [picked],
  );

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const raw = new Uint8Array(await file.arrayBuffer());
      let bytes: Uint8Array;
      let gif = false;
      if (isGif(raw)) {
        if (raw.byteLength > AVATAR_MAX_BYTES) {
          setError(t.perfil.grandeDemais);
          return;
        }
        bytes = raw;
        gif = true;
      } else {
        bytes = await shrinkStatic(file);
      }
      const url = URL.createObjectURL(
        new Blob([bytes as Uint8Array<ArrayBuffer>], { type: gif ? 'image/gif' : 'image/webp' }),
      );
      setPicked({ bytes, url, gif });
      setRemoved(false);
      setCrop(NO_CROP);
      setKeep(true);
    } catch {
      setError(t.perfil.formatoInvalido);
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!preview || e.button !== 0) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = circle.current;
    if (!d || d.id !== e.pointerId || !el) return;
    const size = el.getBoundingClientRect().width || 1;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    setCrop((c) => {
      const slack = ((c.zoom - 1) / 2) * size;
      if (slack <= 0) return c;
      return { ...c, x: clamp(c.x - dx / slack, -1, 1), y: clamp(c.y - dy / slack, -1, 1) };
    });
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    let ok = true;
    if (trimmed !== settings?.displayName) ok = (await saveName(trimmed)) && ok;
    const room = roomName.trim();
    if (room !== (settings?.roomName ?? '')) ok = (await saveRoomName(room || null)) && ok;
    if (picked) ok = (await saveAvatar(picked.bytes, crop, keep && !full)) && ok;
    else if (removed && current) ok = (await clearAvatar()) && ok;
    else if (current && JSON.stringify(crop) !== JSON.stringify(current.crop)) {
      ok = (await saveCrop(crop)) && ok;
    }
    setBusy(false);
    if (ok) {
      // A foto nova vira a "atual" quando o app confirmar; aqui só limpa a escolha.
      setPicked(null);
      setRemoved(false);
      setSaved(true);
    }
  };
  const dirty =
    name.trim() !== (settings?.displayName ?? '') ||
    roomName.trim() !== (settings?.roomName ?? '') ||
    picked !== null ||
    (removed && current !== null) ||
    (current !== null && JSON.stringify(crop) !== JSON.stringify(current.crop));

  return (
    <form
      className="profile-editor"
      data-testid="profile-editor"
      onSubmit={(e) => void submit(e)}
      onChange={() => setSaved(false)}
    >
      <div className="profile-cols">
        <section className="profile-photo">
          <div
            ref={circle}
            className={`crop-circle${preview ? ' has-photo' : ''}`}
            data-testid="crop-circle"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onWheel={(e) => {
              if (!preview) return;
              const k = Math.exp(-e.deltaY * 0.0015);
              setCrop((c) => ({ ...c, zoom: clamp(c.zoom * k, 1, 4) }));
              setSaved(false);
            }}
            style={preview ? undefined : { background: colorFor(name || '?') }}
          >
            {preview ? (
              <img src={preview.src} alt="" draggable={false} style={cropStyle(crop)} />
            ) : (
              <span className="crop-initial">{[...(name.trim() || '?')][0]?.toUpperCase()}</span>
            )}
            <span className="crop-ring" aria-hidden="true" />
          </div>
          {preview && (
            <label className="zoom-row">
              <span>{t.perfil.zoom}</span>
              <input
                type="range"
                min={100}
                max={400}
                value={Math.round(crop.zoom * 100)}
                aria-label={t.perfil.zoom}
                onChange={(e) =>
                  setCrop((c) => ({ ...c, zoom: clamp(Number(e.target.value) / 100, 1, 4) }))
                }
              />
            </label>
          )}
          <p className="picker-tip">{preview ? t.perfil.dicaRecorte : t.perfil.dicaSemFoto}</p>
          <div className="row">
            <button
              type="button"
              className="btn gold small"
              onClick={() => fileInput.current?.click()}
            >
              {t.perfil.escolher}
            </button>
            {preview && (
              <button
                type="button"
                className="btn small ghost"
                onClick={() => {
                  setPicked(null);
                  setRemoved(true);
                  setCrop(NO_CROP);
                  setSaved(false);
                }}
              >
                {t.perfil.tirar}
              </button>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            data-testid="avatar-file"
            onChange={(e) => {
              void choose(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          {picked && (
            <label className="keep-row" data-testid="keep-photo">
              <input
                type="checkbox"
                checked={keep && !full}
                disabled={full}
                onChange={(e) => {
                  setKeep(e.target.checked);
                  setSaved(false);
                }}
              />
              <span>{t.perfil.guardar}</span>
            </label>
          )}
          {picked && full && <p className="picker-tip warn">{t.perfil.cheia(MY_PHOTOS_MAX)}</p>}
          {error && <p className="mx-problem">{error}</p>}
        </section>
        <section className="profile-info">
          <label className="field">
            <span>{t.nome.campo}</span>
            <input
              value={name}
              maxLength={DISPLAY_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span>{t.perfil.nomeSala}</span>
            <input
              value={roomName}
              maxLength={ROOM_NAME_MAX}
              placeholder={`Sala do ${name.trim() || '…'}`}
              data-testid="room-name-default"
              onChange={(e) => setRoomName(e.target.value)}
              autoComplete="off"
            />
            <small className="field-tip">{t.perfil.nomeSalaDica}</small>
          </label>
          <h3 className="step">{t.perfil.assim}</h3>
          <div className="profile-preview">
            <Avatar name={name || '?'} avatar={preview ? { ...preview, crop } : null} large />
            <div className="pp-row">
              <Avatar name={name || '?'} avatar={preview ? { ...preview, crop } : null} />
              <b>{name || '?'}</b>
            </div>
            <div className="pp-row">
              <Avatar name={name || '?'} avatar={preview ? { ...preview, crop } : null} small />
              <span>{name || '?'}</span>
            </div>
          </div>
        </section>
      </div>
      <section className="my-photos" data-testid="my-photos">
        <h3 className="step">
          {t.perfil.minhasFotos}
          <small>
            {photos.length}/{MY_PHOTOS_MAX}
          </small>
        </h3>
        {photos.length === 0 ? (
          <p className="picker-tip">{t.perfil.minhasFotosVazia}</p>
        ) : (
          <>
            <ul className="photo-grid">
              {photos.map((p) => {
                const inUse = settings?.avatar?.hash === p.hash && !picked && !removed;
                return (
                  <li key={p.hash} className={inUse ? 'in-use' : ''}>
                    <button
                      type="button"
                      className="photo-pick"
                      title={inUse ? t.perfil.emUso : t.perfil.usar}
                      aria-label={inUse ? t.perfil.emUso : t.perfil.usar}
                      aria-pressed={inUse}
                      data-testid="my-photo"
                      onClick={() => {
                        if (inUse) return;
                        void choosePhoto(p.hash).then((ok) => {
                          if (!ok) return;
                          setPicked(null);
                          setRemoved(false);
                          setCrop(p.crop);
                          setSaved(true);
                        });
                      }}
                    >
                      <Avatar
                        name={name || '?'}
                        avatar={{
                          src: `app://twisted-fate/avatar/${p.hash}`,
                          crop: p.crop,
                          gif: p.ext === 'gif',
                        }}
                        large
                      />
                      {inUse && <span className="in-use-tag">{t.perfil.emUso}</span>}
                    </button>
                    <button
                      type="button"
                      className="photo-forget"
                      title={t.perfil.esquecer}
                      aria-label={t.perfil.esquecer}
                      data-testid="my-photo-forget"
                      onClick={() => void forgetPhoto(p.hash)}
                    >
                      <IconClose size={11} />
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="picker-tip">{t.perfil.minhasFotosDica}</p>
          </>
        )}
      </section>
      <footer className="settings-foot">
        {saved && (
          <span className="muted" role="status">
            {t.perfil.salvo}
          </span>
        )}
        <button type="submit" className="btn gold" disabled={!name.trim() || busy || !dirty}>
          {t.perfil.salvar}
        </button>
      </footer>
    </form>
  );
}
