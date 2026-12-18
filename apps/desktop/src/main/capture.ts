import type { DesktopCapturerSource } from 'electron';
import type { ShareSource } from '@tf/protocol';
import { hwndOfSourceId, type WindowsApi } from './win-windows';

/**
 * Janelinha "o que você quer transmitir?": lista telas e janelas com miniaturas e guarda a
 * escolha. Quando a interface pede a captura (getDisplayMedia), o processo principal entrega
 * EXATAMENTE a fonte escolhida — nada é capturado sem a pessoa escolher antes.
 *
 * 0.5.5: janelas minimizadas também aparecem (id `min:<hwnd>`, ícone do programa no lugar da
 * miniatura). Escolher uma = desminimizar atrás do Trickster e esperar o capturador vê-la.
 */

export interface CaptureDeps {
  /** `thumbnails: false` = mais rápido (só para achar uma janela pelo id). */
  getSources: (opts?: { thumbnails?: boolean }) => Promise<DesktopCapturerSource[]>;
  /** Ids das janelas do próprio Trickster (não aparecem na lista: daria "espelho infinito"). */
  ownWindowIds: () => string[];
  /** Janelas do Windows (com as minimizadas). Ausente fora do Windows. */
  windows?: () => WindowsApi | null;
  /** Ícone do programa (data URL) para a janela minimizada. */
  iconFor?: (exe: string) => Promise<string>;
  /** Desminimiza atrás do Trickster. */
  restore?: (hwnd: number) => boolean;
  /** Espera entre tentativas de achar a janela recém-desminimizada (testes trocam). */
  sleep?: (ms: number) => Promise<void>;
  /** Etapa 6: uma captura nova começou (o controle remoto da anterior acaba). */
  onTake?: () => void;
}

export type ChooseResult = 'ok' | 'gone' | 'restore-failed';

const MAX_SOURCES = 60;
const FIND_TRIES = 12;
const FIND_GAP_MS = 250;

export class CaptureChooser {
  private last = new Map<string, DesktopCapturerSource>();
  private pending: DesktopCapturerSource | null = null;
  private pendingAt = 0;
  private shared: { hwnd: number; name: string } | null = null;
  /** Etapa 6: tela inteira transmitida agora (id do monitor; '' = não informado). */
  private sharedDisplay: string | null = null;

  constructor(private readonly deps: CaptureDeps) {}

  async list(): Promise<ShareSource[]> {
    const own = new Set(this.deps.ownWindowIds());
    const sources = (await this.deps.getSources()).filter((s) => !own.has(s.id));
    this.last = new Map(sources.map((s) => [s.id, s]));
    let screenNo = 0;
    const out: ShareSource[] = sources.slice(0, MAX_SOURCES).map((s) => {
      const isScreen = s.id.startsWith('screen:');
      if (isScreen) screenNo += 1;
      const thumb = s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL();
      return {
        id: s.id,
        name: (isScreen ? `Tela ${screenNo}` : s.name || 'Janela').slice(0, 300),
        kind: isScreen ? 'screen' : 'window',
        thumbnail: thumb.length <= 600_000 ? thumb : '',
      };
    });
    // Minimizadas: o capturador não as vê; o Windows sim. Vêm depois das abertas.
    let api: WindowsApi | null;
    try {
      api = this.deps.windows?.() ?? null;
    } catch {
      api = null;
    }
    if (api) {
      const seen = new Set(sources.map((s) => hwndOfSourceId(s.id)));
      let wins: ReturnType<WindowsApi['list']>;
      try {
        wins = api.list();
      } catch {
        wins = [];
      }
      for (const w of wins) {
        if (out.length >= MAX_SOURCES) break;
        if (!w.minimized || seen.has(w.hwnd)) continue;
        let icon: string;
        try {
          icon = (w.exe && (await this.deps.iconFor?.(w.exe))) || '';
        } catch {
          icon = '';
        }
        out.push({
          id: `min:${w.hwnd}`,
          name: w.title.slice(0, 300) || 'Janela',
          kind: 'window',
          thumbnail: icon.length <= 600_000 ? icon : '',
          minimized: true,
        });
      }
    }
    return out;
  }

  /** Marca a fonte que o próximo pedido de captura vai receber (vale por 30 s). */
  async choose(id: string): Promise<ChooseResult> {
    const min = /^min:(\d+)$/.exec(id);
    if (!min) {
      const src = this.last.get(id);
      if (!src) return 'gone';
      this.mark(src);
      return 'ok';
    }
    const hwnd = Number(min[1]);
    if (!this.deps.restore || !this.deps.restore(hwnd)) return 'restore-failed';
    // A janela acabou de voltar: espera o capturador enxergá-la.
    const want = `window:${hwnd}:0`;
    const sleep = this.deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
    for (let i = 0; i < FIND_TRIES; i += 1) {
      const found = (await this.deps.getSources({ thumbnails: false })).find((s) => s.id === want);
      if (found) {
        this.last.set(found.id, found);
        this.mark(found);
        return 'ok';
      }
      await sleep(FIND_GAP_MS);
    }
    return 'gone';
  }

  private mark(src: DesktopCapturerSource): void {
    this.pending = src;
    this.pendingAt = Date.now();
  }

  /** Entrega (e consome) a escolha; null = recusar a captura. */
  take(now = Date.now()): DesktopCapturerSource | null {
    const src = this.pending;
    this.pending = null;
    if (!src || now - this.pendingAt > 30_000) return null;
    const hwnd = hwndOfSourceId(src.id);
    this.shared = hwnd ? { hwnd, name: src.name.slice(0, 300) } : null;
    this.sharedDisplay = src.id.startsWith('screen:') ? (src.display_id ?? '') : null;
    this.deps.onTake?.();
    return src;
  }

  /** Monitor transmitido (só quando é a tela inteira); null = janela ou nada. */
  sharedScreen(): string | null {
    return this.sharedDisplay;
  }

  /** Janela sendo transmitida agora (null = tela ou nada). */
  sharedWindow(): { hwnd: number; name: string } | null {
    return this.shared;
  }

  stopShared(): void {
    this.shared = null;
    this.sharedDisplay = null;
  }
}

/** Mensagem para a pessoa quando a escolha não deu certo. */
export function chooseMessage(r: ChooseResult): string | undefined {
  if (r === 'restore-failed')
    return 'Não consegui abrir esse programa. Abra ele você mesmo e tente de novo.';
  if (r === 'gone') return 'Essa tela ou janela não existe mais.';
  return undefined;
}
