import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_VERSION,
  settingsSchema,
  type AudioAppsState,
  type ChatEvent,
  type ChatMessage,
  type ControlState,
  type NetSnapshot,
  type RoomMemberView,
  type SignalData,
  type UpdateState,
} from '@tf/protocol';
import type { TricksterApi } from '../../preload/api';
import { App } from './App';
import { EMPTY_APP_AUDIO, EMPTY_CHAT, EMPTY_SNAPSHOT, EMPTY_VOICE, useAppStore } from './store';
import { mentionsIn, tokenize } from './components/Chat';
import { keepChoice, StreamView } from './components/Share';
import type { StreamControl } from './components/Control';
import { forwardKey, normalizedPoint, wheelUnits } from './controlInput';
import { ErrorBoundary } from './components/ErrorBoundary';

const ok = { ok: true as const, data: { ok: true } };
const settingsOf = (displayName: string | null) => settingsSchema.parse({ displayName });
let pushApps: (s: AudioAppsState) => void = () => {};
let pushSnapshot: (s: NetSnapshot) => void = () => {};
let pushUpdate: (s: UpdateState) => void = () => {};
let pushChat: (e: ChatEvent) => void = () => {};
let pushShareWin: (e: { minimized: boolean; name: string }) => void = () => {};
let pushCtlState: (s: ControlState) => void = () => {};
let pushCtlCursor: (p: { x: number; y: number }) => void = () => {};
const UPD: UpdateState = {
  current: '0.4.10',
  available: null,
  phase: 'idle',
  progress: 0,
  error: null,
  notes: null,
};

function mockApi(overrides: Partial<TricksterApi> = {}): TricksterApi {
  const api: TricksterApi = {
    getAppInfo: vi.fn().mockResolvedValue({
      ok: true,
      data: {
        name: 'Trickster',
        version: '0.4.5',
        protocolVersion: PROTOCOL_VERSION,
        electron: '45.3.2',
        chrome: '1',
        node: '24',
        platform: 'win32',
        arch: 'x64',
        profile: 'principal',
        canUninstall: false,
      },
    }),
    reportError: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
    logInfo: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
    getSettings: vi.fn().mockResolvedValue({ ok: true, data: settingsOf('Alice') }),
    setDisplayName: vi.fn((name: string) =>
      Promise.resolve({ ok: true as const, data: settingsOf(name) }),
    ),
    getNetSnapshot: vi
      .fn()
      .mockResolvedValue({ ok: true, data: { ...EMPTY_SNAPSHOT, network: { ip: '26.1.2.3' } } }),
    onNetSnapshot: vi.fn((l: (s: NetSnapshot) => void) => {
      pushSnapshot = l;
      return () => {};
    }),
    createRoom: vi.fn().mockResolvedValue(ok),
    renameRoom: vi.fn().mockResolvedValue(ok),
    leaveRoom: vi.fn().mockResolvedValue(ok),
    knock: vi.fn().mockResolvedValue(ok),
    knockAddress: vi.fn().mockResolvedValue(ok),
    cancelKnock: vi.fn().mockResolvedValue(ok),
    answerKnock: vi.fn().mockResolvedValue(ok),
    listShareSources: vi.fn().mockResolvedValue({
      ok: true,
      data: [
        { id: 'screen:0:0', name: 'Tela 1', kind: 'screen', thumbnail: '' },
        { id: 'window:1:0', name: 'Chrome', kind: 'window', thumbnail: '' },
      ],
    }),
    chooseShareSource: vi.fn().mockResolvedValue(ok),
    setShareState: vi.fn().mockResolvedValue(ok),
    sendSignal: vi.fn().mockResolvedValue(ok),
    onSignal: vi.fn(() => () => {}),
    setAudioSettings: vi.fn((patch) =>
      Promise.resolve({
        ok: true as const,
        data: settingsSchema.parse({ displayName: 'Alice', audio: patch }),
      }),
    ),
    setMic: vi.fn().mockResolvedValue(ok),
    setAppAudioEnabled: vi.fn((enabled: boolean) =>
      Promise.resolve({ ok: true as const, data: { ...EMPTY_APP_AUDIO, enabled } }),
    ),
    setAppAudio: vi
      .fn()
      .mockResolvedValue({ ok: true, data: { ...EMPTY_APP_AUDIO, available: true } }),
    getAppAudioState: vi.fn().mockResolvedValue({ ok: true, data: EMPTY_APP_AUDIO }),
    setAppAudioPreview: vi.fn().mockResolvedValue({ ok: true, data: EMPTY_APP_AUDIO }),
    setAvatar: vi.fn().mockResolvedValue({ ok: true, data: settingsOf('Alice') }),
    setAvatarCrop: vi.fn().mockResolvedValue({ ok: true, data: settingsOf('Alice') }),
    clearAvatar: vi.fn().mockResolvedValue({ ok: true, data: settingsOf('Alice') }),
    onAppAudio: vi.fn((l: (s: AudioAppsState) => void) => {
      pushApps = l;
      return () => {};
    }),
    onPcm: vi.fn(() => () => {}),
    uninstall: vi.fn().mockResolvedValue({ ok: true, data: { ok: true } }),
    removeMember: vi.fn().mockResolvedValue(ok),
    requestAttention: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
    getUpdateState: vi.fn().mockResolvedValue({ ok: true, data: UPD }),
    startUpdate: vi.fn().mockResolvedValue({ ok: true, data: UPD }),
    checkUpdates: vi.fn().mockResolvedValue({ ok: true, data: UPD }),
    updateNotesSeen: vi.fn().mockResolvedValue({ ok: true, data: UPD }),
    onUpdateState: vi.fn((l: (s: UpdateState) => void) => {
      pushUpdate = l;
      return () => {};
    }),
    floatMoveBy: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
    floatResizeBy: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
    floatSetOpacity: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
    floatSetAspect: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
    choosePhoto: vi.fn().mockResolvedValue({ ok: true, data: settingsOf('Alice') }),
    forgetPhoto: vi.fn().mockResolvedValue({ ok: true, data: settingsOf('Alice') }),
    setRoomName: vi.fn((name: string | null) =>
      Promise.resolve({
        ok: true as const,
        data: settingsSchema.parse({ displayName: 'Alice', roomName: name }),
      }),
    ),
    chatGet: vi.fn().mockResolvedValue({ ok: true, data: { messages: [] } }),
    chatSend: vi.fn().mockResolvedValue(ok),
    chatEdit: vi.fn().mockResolvedValue(ok),
    chatDelete: vi.fn().mockResolvedValue(ok),
    chatReact: vi.fn().mockResolvedValue(ok),
    chatTyping: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
    chatUploadBegin: vi
      .fn()
      .mockResolvedValue({ ok: true, data: { ok: true, id: 'abcd0000abcd0000' } }),
    chatUploadChunk: vi.fn().mockResolvedValue(ok),
    chatUploadEnd: vi.fn().mockResolvedValue({
      ok: true,
      data: {
        ok: true,
        file: {
          id: 'f1f1f1f1f1f1f1f1',
          name: 'foto.png',
          size: 4,
          kind: 'image',
          mime: 'image/png',
        },
      },
    }),
    chatUploadCancel: vi.fn().mockResolvedValue({ ok: true, data: undefined }),
    chatMedia: vi.fn().mockResolvedValue({
      ok: true,
      data: { ok: true, src: 'app://twisted-fate/chat/f1f1f1f1f1f1f1f1' },
    }),
    chatSave: vi.fn().mockResolvedValue({ ok: true, data: { ok: true, message: 'foto.png' } }),
    openLink: vi.fn().mockResolvedValue(ok),
    onChat: vi.fn((l: (e: ChatEvent) => void) => {
      pushChat = l;
      return () => {};
    }),
    onShareWindow: vi.fn((l: (e: { minimized: boolean; name: string }) => void) => {
      pushShareWin = l;
      return () => {};
    }),
    controlGrant: vi.fn().mockResolvedValue(ok),
    controlEnd: vi.fn().mockResolvedValue(ok),
    controlInput: vi.fn().mockResolvedValue({ ok: true, data: { applied: 1 } }),
    controlOverlay: vi.fn().mockResolvedValue(ok),
    controlLocal: vi.fn().mockResolvedValue(ok),
    onControlState: vi.fn((l: (s: ControlState) => void) => {
      pushCtlState = l;
      return () => {};
    }),
    onControlCursor: vi.fn((l: (p: { x: number; y: number }) => void) => {
      pushCtlCursor = l;
      return () => {};
    }),
    ...overrides,
  };
  window.tf = api;
  return api;
}

const snap = (s: Partial<NetSnapshot>): NetSnapshot => ({
  ...EMPTY_SNAPSHOT,
  network: { ip: '26.1.2.3' },
  ...s,
});

const ownerRoom = snap({
  mode: 'owner',
  room: {
    name: 'Sala do Alice',
    isOwner: true,
    host: '26.1.2.3',
    port: 47800,
    members: [
      {
        id: 'aaaaaaaa',
        name: 'Alice',
        card: { rank: 'A', suit: 's' },
        isOwner: true,
        isMe: true,
        connected: true,
        sharing: false,
        mic: 'on',
        avatar: null,
      },
      {
        id: 'bbbbbbbb',
        name: 'Lucas',
        card: { rank: 'K', suit: 'h' },
        isOwner: false,
        isMe: false,
        connected: true,
        sharing: false,
        mic: 'on',
        avatar: null,
      },
    ],
  },
  knocks: [{ id: 'cccccccc', name: 'Bia' }],
});

beforeEach(() => {
  useAppStore.setState({
    settingsOpen: null,
    appInfo: { status: 'idle' },
    settings: { status: 'loading' },
    net: EMPTY_SNAPSHOT,
    notice: null,
    voice: EMPTY_VOICE,
    appAudio: EMPTY_APP_AUDIO,
    volumes: {},
    shareMinimized: null,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('primeira vez', () => {
  it('pede o nome e salva', async () => {
    const api = mockApi({
      getSettings: vi.fn().mockResolvedValue({ ok: true, data: settingsOf(null) }),
    });
    render(<App />);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Seu nome'), { target: { value: '  Alice ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.setDisplayName).toHaveBeenCalledWith('Alice');
  });

  it('não pede o nome se já existe', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('home');
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/Alice/),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('salas na rede', () => {
  it('sem Radmin: avisa e não deixa criar sala', async () => {
    mockApi({ getNetSnapshot: vi.fn().mockResolvedValue({ ok: true, data: EMPTY_SNAPSHOT }) });
    render(<App />);
    expect((await screen.findAllByText(/Radmin VPN não encontrado/)).length).toBeGreaterThan(0);
    // 0.4.12: o botão da esquerda e o grande do Início.
    const criar = screen.getAllByRole('button', { name: /Criar sala/ });
    expect(criar).toHaveLength(2);
    for (const b of criar) expect(b).toHaveProperty('disabled', true);
    expect(screen.getByTestId('home-net').textContent).toContain('Radmin não encontrado');
  });

  it('lista a sala de um amigo e bate na porta ao clicar', async () => {
    const api = mockApi();
    render(<App />);
    await screen.findByText('Nenhuma sala aberta na rede agora.');
    act(() =>
      pushSnapshot(
        snap({
          discovered: [
            {
              key: 'k1',
              name: 'Sala do Lucas',
              ownerName: 'Lucas',
              count: 2,
              max: 5,
              host: '26.9.9.9',
              port: 47800,
              mine: false,
            },
          ],
        }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: /Sala do Lucas/ }));
    expect(api.knock).toHaveBeenCalledWith('k1');
  });

  it('sala cheia não pode ser clicada', async () => {
    mockApi();
    render(<App />);
    act(() =>
      pushSnapshot(
        snap({
          discovered: [
            {
              key: 'k1',
              name: 'Sala do Lucas',
              ownerName: 'Lucas',
              count: 5,
              max: 5,
              host: '26.9.9.9',
              port: 47800,
              mine: false,
            },
          ],
        }),
      ),
    );
    expect(screen.getByRole('button', { name: /Sala do Lucas/ })).toHaveProperty('disabled', true);
  });

  it('criar sala chama o processo principal', async () => {
    const api = mockApi();
    render(<App />);
    await waitFor(() =>
      expect(screen.getByTestId('home-create')).toHaveProperty('disabled', false),
    );
    fireEvent.click(screen.getByTestId('home-create'));
    expect(api.createRoom).toHaveBeenCalled();
  });

  it('entrar pelo IP', async () => {
    const api = mockApi();
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Entrar pelo IP' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('IP do amigo'), {
      target: { value: '26.5.5.5' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Entrar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.knockAddress).toHaveBeenCalledWith('26.5.5.5');
  });

  it('mostra o erro quando a ação é recusada', async () => {
    mockApi({
      createRoom: vi.fn().mockResolvedValue({
        ok: true,
        data: { ok: false, message: 'Saia da sala atual antes de criar outra.' },
      }),
    });
    render(<App />);
    await waitFor(() =>
      expect(screen.getByTestId('home-create')).toHaveProperty('disabled', false),
    );
    fireEvent.click(screen.getByTestId('home-create'));
    expect(await screen.findByText('Saia da sala atual antes de criar outra.')).toBeTruthy();
  });

  it('batendo na porta: mostra espera e permite cancelar', async () => {
    const api = mockApi();
    render(<App />);
    act(() =>
      pushSnapshot(
        snap({ mode: 'knocking', knocking: { roomName: 'Sala do Lucas', ownerName: 'Lucas' } }),
      ),
    );
    const box = screen.getByTestId('knocking');
    expect(box.textContent).toContain('Esperando Lucas responder');
    fireEvent.click(within(box).getByRole('button', { name: 'Cancelar' }));
    expect(api.cancelKnock).toHaveBeenCalled();
  });

  it('aviso de erro aparece no meio, com título "Atenção" e botão Ok', async () => {
    mockApi();
    render(<App />);
    act(() =>
      pushSnapshot(
        snap({ notice: { id: 7, kind: 'error', text: 'Não foi possível falar com essa sala.' } }),
      ),
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Atenção');
    expect(within(alert).getByRole('button', { name: 'Fechar aviso' }).textContent).toBe('Ok');
  });

  it('aviso vindo do processo principal aparece uma vez', async () => {
    mockApi();
    render(<App />);
    act(() =>
      pushSnapshot(
        snap({ notice: { id: 60, kind: 'info', text: 'O dono da sala recusou seu pedido.' } }),
      ),
    );
    expect(screen.getByRole('status').textContent).toContain('recusou');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar aviso' }));
    act(() =>
      pushSnapshot(
        snap({ notice: { id: 60, kind: 'info', text: 'O dono da sala recusou seu pedido.' } }),
      ),
    );
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('dentro da sala', () => {
  it('cada pessoa é uma carta (dono = Ás) e o lugar livre aparece', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(ownerRoom));
    const cards = screen.getAllByTestId('member-card');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByLabelText('Ás de espadas')).toBeTruthy();
    expect(within(cards[1]!).getByLabelText('Rei de copas')).toBeTruthy();
    expect(screen.getByText('Lugar livre')).toBeTruthy();
    expect(screen.getByText('2 de 5 pessoas')).toBeTruthy();
  });

  it('dono vê quem bateu e aceita', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(ownerRoom));
    const knock = screen.getByTestId('knock');
    expect(knock.textContent).toContain('Bia');
    fireEvent.click(within(knock).getByRole('button', { name: 'Aceitar' }));
    expect(api.answerKnock).toHaveBeenCalledWith('cccccccc', true);
  });

  it('dono renomeia e fecha a sala', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(ownerRoom));
    fireEvent.click(screen.getByRole('button', { name: 'Renomear sala' }));
    fireEvent.change(screen.getByLabelText('Nome da sala'), { target: { value: 'Cinema' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    expect(api.renameRoom).toHaveBeenCalledWith('Cinema');
    fireEvent.click(screen.getByRole('button', { name: 'Fechar sala' }));
    expect(api.leaveRoom).toHaveBeenCalled();
  });

  it('participante vê "Sair da sala" e não pode renomear', async () => {
    mockApi();
    render(<App />);
    act(() =>
      pushSnapshot({
        ...ownerRoom,
        mode: 'member',
        knocks: [],
        room: { ...ownerRoom.room!, isOwner: false },
      }),
    );
    expect(screen.getByRole('button', { name: 'Sair da sala' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Renomear sala' })).toBeNull();
  });

  it('cada pessoa da sala vira uma carta (0.4.6: sem a lista repetida na direita)', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(ownerRoom));
    const cards = screen.getAllByTestId('member-card');
    expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual(['Alice', 'Lucas']);
    expect(screen.queryByRole('complementary', { name: 'Na sala' })).toBeNull();
  });

  it('microfone: botão da sala liga/desliga e avisa a sala; amigo no mudo mostra 🔇', async () => {
    const api = mockApi();
    render(<App />);
    act(() =>
      pushSnapshot({
        ...ownerRoom,
        room: {
          ...ownerRoom.room!,
          members: ownerRoom.room!.members.map((m) =>
            m.name === 'Lucas' ? { ...m, mic: 'muted' as const } : m,
          ),
        },
      }),
    );
    // 0.4.17: o microfone fica só no Meu cantinho (a barra de baixo saiu).
    expect(screen.queryByTestId('bar-mic')).toBeNull();
    const mic = screen.getByTestId('btn-mic');
    expect(mic.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(mic);
    await waitFor(() => expect(api.setMic).toHaveBeenCalledWith('muted'));
    expect(screen.getByTestId('btn-mic').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByLabelText('no mudo').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Transmitir tela/ })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('sala aberta: o dono tira alguém pelo nome; quem entra aparece no aviso pequeno', async () => {
    const api = mockApi();
    render(<App />);
    const alone = {
      ...ownerRoom,
      knocks: [],
      room: { ...ownerRoom.room!, members: [ownerRoom.room!.members[0]!] },
    };
    act(() => pushSnapshot(alone));
    act(() => pushSnapshot({ ...ownerRoom, knocks: [] }));
    expect((await screen.findByTestId('join-toast')).textContent).toContain('Lucas entrou na sala');
    // 0.4.8: clique direito na carta → "Remover da sala" → confirmação.
    fireEvent.contextMenu(
      screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === 'Lucas')!,
    );
    fireEvent.click(screen.getByTestId('menu-remove'));
    expect(screen.getByText('Remover Lucas da sala?')).toBeTruthy();
    expect(api.removeMember).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('btn-remove-member'));
    await waitFor(() => expect(api.removeMember).toHaveBeenCalledWith('bbbbbbbb'));
  });

  it('alguém entrou ou começou a transmitir: pede para o ícone piscar (D-129)', async () => {
    const api = mockApi();
    render(<App />);
    const alone = {
      ...ownerRoom,
      knocks: [],
      room: { ...ownerRoom.room!, members: [ownerRoom.room!.members[0]!] },
    };
    act(() => pushSnapshot(alone));
    expect(api.requestAttention).not.toHaveBeenCalled();
    act(() => pushSnapshot({ ...ownerRoom, knocks: [] }));
    await waitFor(() => expect(api.requestAttention).toHaveBeenCalledTimes(1));
    act(() =>
      pushSnapshot({
        ...ownerRoom,
        knocks: [],
        room: {
          ...ownerRoom.room!,
          members: ownerRoom.room!.members.map((m) =>
            m.name === 'Lucas' ? { ...m, sharing: true } : m,
          ),
        },
      }),
    );
    await waitFor(() => expect(api.requestAttention).toHaveBeenCalledTimes(2));
  });

  it('quem não é dono não vê "Remover da sala"', () => {
    mockApi();
    render(<App />);
    act(() =>
      pushSnapshot({
        ...ownerRoom,
        mode: 'member',
        knocks: [],
        room: {
          ...ownerRoom.room!,
          isOwner: false,
          members: ownerRoom.room!.members.map((m) => ({ ...m, isMe: m.name === 'Lucas' })),
        },
      }),
    );
    fireEvent.contextMenu(
      screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === 'Alice')!,
    );
    expect(screen.getByRole('slider', { name: 'Voz: Alice' })).toBeTruthy();
    expect(screen.queryByTestId('menu-remove')).toBeNull();
    // A carta só tem "Assistir" (quando transmite); o botão Volume saiu.
    expect(screen.queryByTestId('volume-Alice')).toBeNull();
  });

  it('volume de cada amigo: voz e som do PC separados (fica lembrado)', () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(ownerRoom));
    fireEvent.contextMenu(
      screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === 'Lucas')!,
    );
    fireEvent.change(screen.getByRole('slider', { name: 'Voz: Lucas' }), {
      target: { value: '30' },
    });
    fireEvent.change(screen.getByRole('slider', { name: 'Som do PC: Lucas' }), {
      target: { value: '70' },
    });
    expect(useAppStore.getState().volumes['Lucas']).toEqual({ voice: 0.3, system: 0.7 });
    expect(JSON.parse(window.localStorage.getItem('tf.volumes') ?? '{}')['Lucas']).toEqual({
      voice: 0.3,
      system: 0.7,
    });
  });
});

describe('transmitir e assistir (Etapa 4)', () => {
  const withSharing = (sharing: boolean): NetSnapshot => ({
    ...ownerRoom,
    knocks: [],
    room: {
      ...ownerRoom.room!,
      members: ownerRoom.room!.members.map((m) =>
        m.name === 'Lucas' ? { ...m, sharing, ...(sharing ? { shareLabel: 'Tela 1' } : {}) } : m,
      ),
    },
  });

  it('botão abre a janelinha com telas e janelas e escolhe a fonte', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(ownerRoom));
    fireEvent.click(screen.getByRole('button', { name: /Transmitir tela/ }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Telas')).toBeTruthy();
    expect(within(dialog).getByText('Janelas')).toBeTruthy();
    fireEvent.click(await within(dialog).findByRole('button', { name: /Chrome/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Transmitir' }));
    await waitFor(() => expect(api.chooseShareSource).toHaveBeenCalledWith('window:1:0'));
  });

  const lucasCard = () =>
    screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === 'Lucas')!;

  it('quem começa a transmitir: brilho e "Assistir" na carta, sem aviso e sem abrir sozinho', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(withSharing(false)));
    act(() => pushSnapshot(withSharing(true)));
    expect(screen.queryByTestId('share-toast')).toBeNull();
    expect(lucasCard().className).toContain('live');
    expect(screen.queryByTestId('stream-view')).toBeNull();
    fireEvent.click(within(lucasCard()).getByRole('button', { name: 'Assistir' }));
    await waitFor(() =>
      expect(api.sendSignal).toHaveBeenCalledWith(
        'bbbbbbbb',
        expect.objectContaining({ kind: 'watch' }),
      ),
    );
    // A carta vira a tela (mesma carta, sem área grande).
    await waitFor(() => expect(lucasCard().dataset.face).toBe('tela'));
    expect(within(lucasCard()).getByTestId('stream-view')).toBeTruthy();
    expect(within(lucasCard()).getByText('Conectando…')).toBeTruthy();
    expect(screen.getAllByTestId('member-card')).toHaveLength(2);
  });

  it('clique duplo na carta de quem transmite assiste; "Parar de assistir" (clique direito) desvira', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(withSharing(true)));
    fireEvent.doubleClick(lucasCard());
    const video = await within(lucasCard()).findByTestId('stream-video');
    fireEvent.contextMenu(video, { clientX: 40, clientY: 40 });
    fireEvent.click(
      within(screen.getByTestId('stream-menu')).getByRole('menuitem', {
        name: /Parar de assistir/,
      }),
    );
    await waitFor(() => expect(lucasCard().dataset.face).toBe('carta'));
    expect(api.sendSignal).toHaveBeenLastCalledWith(
      'bbbbbbbb',
      expect.objectContaining({ kind: 'bye' }),
    );
  });

  it('se quem transmite para, a carta volta a ficar em pé sozinha', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(withSharing(true)));
    fireEvent.click(within(lucasCard()).getByRole('button', { name: 'Assistir' }));
    await waitFor(() => expect(lucasCard().dataset.face).toBe('tela'));
    act(() => pushSnapshot(withSharing(false)));
    await waitFor(() => expect(lucasCard().dataset.face).toBe('carta'));
    expect(screen.queryByTestId('stream-view')).toBeNull();
  });

  it('clique direito na tela aberta: menu com volumes, tela cheia e flutuante; Esc fecha', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(withSharing(true)));
    fireEvent.click(within(lucasCard()).getByRole('button', { name: 'Assistir' }));
    const video = await screen.findByTestId('stream-video');
    // Sem fileira fixa de botões embaixo da tela.
    expect(screen.queryByRole('button', { name: 'Tela cheia' })).toBeNull();
    fireEvent.contextMenu(video, { clientX: 50, clientY: 50 });
    const menu = screen.getByTestId('stream-menu');
    expect(within(menu).getByRole('menuitem', { name: /Tela cheia/ })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: /Janela flutuante/ })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: /Parar de assistir/ })).toBeTruthy();
    expect(within(menu).queryByTestId('menu-reset-zoom')).toBeNull();
    fireEvent.change(within(menu).getByRole('slider', { name: 'Som do PC: Lucas' }), {
      target: { value: '30' },
    });
    expect(useAppStore.getState().volumes['Lucas']?.system).toBe(0.3);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('stream-menu')).toBeNull();
    // 0.4.16: a rodinha dá zoom também na Tela na mesa; o menu desfaz.
    fireEvent.wheel(video, { deltaY: -100 });
    expect(video.dataset.zoom).toBe('115');
    fireEvent.contextMenu(video, { clientX: 50, clientY: 50 });
    fireEvent.click(screen.getByTestId('menu-reset-zoom'));
    expect(video.dataset.zoom).toBe('100');
  });
});

describe('mesa viva: várias telas (0.4.13)', () => {
  const names = ['Lucas', 'Beto', 'Bia', 'Rafa'];
  const ids = ['bbbbbbbb', 'cccccccc', 'dddddddd', 'eeeeeeee'];
  const fullRoom = (sharing: string[]): NetSnapshot => ({
    ...ownerRoom,
    knocks: [],
    room: {
      ...ownerRoom.room!,
      members: [
        ownerRoom.room!.members[0]!,
        ...names.map((name, i) => ({
          id: ids[i]!,
          name,
          card: { rank: 'K' as const, suit: 'h' as const },
          isOwner: false,
          isMe: false,
          connected: true,
          sharing: sharing.includes(name),
          mic: 'on' as const,
          avatar: null,
        })),
      ],
    },
  });
  const card = (name: string) =>
    screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === name)!;
  const prefsSentTo = (api: ReturnType<typeof mockApi>, id: string) =>
    (api.sendSignal as ReturnType<typeof vi.fn>).mock.calls
      .filter(([to, d]) => to === id && (d.kind === 'prefs' || d.kind === 'watch'))
      .map(([, d]) => d.prefs);

  it('Automática: qualidade máxima (1080p) na mesa com 2, 3 ou 4 telas abertas', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(fullRoom(['Lucas', 'Beto', 'Bia'])));
    fireEvent.click(within(card('Lucas')).getByRole('button', { name: 'Assistir' }));
    fireEvent.click(within(card('Beto')).getByRole('button', { name: 'Assistir' }));
    await waitFor(() => expect(card('Beto').dataset.face).toBe('tela'));
    expect(card('Lucas').dataset.face).toBe('tela');
    expect(screen.getByTestId('mesa').className).toContain('n2');
    expect(prefsSentTo(api, 'bbbbbbbb').at(-1)).toMatchObject({ maxHeight: 1080, fps: 60 });
    fireEvent.click(within(card('Bia')).getByRole('button', { name: 'Assistir' }));
    await waitFor(() => expect(card('Bia').dataset.face).toBe('tela'));
    expect(screen.getByTestId('mesa').className).toContain('n3');
    for (const id of ids.slice(0, 3))
      expect(prefsSentTo(api, id).at(-1)).toMatchObject({ maxHeight: 1080, fps: 60 });
    // Todas as 5 cartas continuam na mesa.
    expect(screen.getAllByTestId('member-card')).toHaveLength(5);
  });

  it('a quinta tela não abre (aviso); tela cheia pausa as outras e a mesa volta igual', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(fullRoom(names)));
    for (const n of names)
      fireEvent.click(within(card(n)).getByRole('button', { name: 'Assistir' }));
    await waitFor(() => expect(screen.getAllByTestId('stream-view')).toHaveLength(4));
    expect(useAppStore.getState().rtc.watching).toHaveLength(4);
    // Tela cheia na do Lucas: as outras pedem a imagem mínima e mostram "pausada".
    act(() => useAppStore.getState().setFullscreen('bbbbbbbb', true));
    expect(prefsSentTo(api, 'cccccccc').at(-1)).toEqual({ maxHeight: 144, fps: 30 });
    expect(prefsSentTo(api, 'bbbbbbbb').at(-1)!.maxHeight).toBe(1080);
    expect(within(card('Beto')).getByTestId('stream-paused')).toBeTruthy();
    act(() => useAppStore.getState().setFullscreen('bbbbbbbb', false));
    expect(prefsSentTo(api, 'cccccccc').at(-1)).toMatchObject({ maxHeight: 1080 });
    expect(within(card('Beto')).queryByTestId('stream-paused')).toBeNull();
    expect(screen.getAllByTestId('stream-view')).toHaveLength(4);
  });

  it('qualidade travada (Média) vale para todas as telas', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(fullRoom(['Lucas'])));
    fireEvent.click(within(card('Lucas')).getByRole('button', { name: 'Assistir' }));
    await waitFor(() => expect(card('Lucas').dataset.face).toBe('tela'));
    act(() => useAppStore.getState().setView(480, 30));
    expect(prefsSentTo(api, 'bbbbbbbb').at(-1)).toEqual({ maxHeight: 480, fps: 30 });
    act(() => useAppStore.getState().setView('auto', 60));
  });
});

describe('minha transmissão: miniatura e painel (0.4.13)', () => {
  it('ao transmitir, minha carta sai da mesa e vira a miniatura; o painel tem os controles', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot({ ...ownerRoom, knocks: [] }));
    expect(screen.getAllByTestId('member-card')).toHaveLength(2);
    const t1 = { addEventListener() {}, contentHint: '', stop: vi.fn(), kind: 'video' };
    const stream = { getVideoTracks: () => [t1], getTracks: () => [t1] };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: vi.fn().mockResolvedValue(stream) },
    });
    await act(async () => {
      await useAppStore.getState().startShare('screen:1:0', 'Tela 1');
    });
    expect(await screen.findByTestId('my-share')).toBeTruthy();
    // Minha carta saiu da mesa; ficou a do Lucas.
    expect(screen.getAllByTestId('member-card').map((c) => c.getAttribute('aria-label'))).toEqual([
      'Lucas',
    ]);
    expect(screen.getByTestId('viewers').textContent).toContain('ninguém assistindo');
    // Barra de baixo: "Transmitir" virou "Parar de transmitir".
    expect(screen.getByTestId('btn-stop-share')).toBeTruthy();
    expect(screen.queryByTestId('btn-share')).toBeNull();
    // Sem a faixa antiga nem a aba Som na direita.
    expect(screen.queryByTestId('share-bar')).toBeNull();
    expect(screen.queryByTestId('tab-som')).toBeNull();
    fireEvent.click(screen.getByTestId('btn-share-panel'));
    const panel = screen.getByTestId('share-panel');
    expect(panel.textContent).toContain('Quem está assistindo');
    expect(panel.textContent).toContain('Ninguém ainda');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Limite' }), {
      target: { value: '720' },
    });
    expect(useAppStore.getState().shareCap).toBe(720);
    fireEvent.click(within(panel).getByTestId('btn-open-mixer'));
    expect(within(panel).getByTestId('app-audio')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('share-panel')).toBeNull();
    // Parar pela barra: a carta volta para a mesa.
    fireEvent.click(screen.getByTestId('btn-stop-share'));
    await waitFor(() => expect(screen.getAllByTestId('member-card')).toHaveLength(2));
    expect(api.setShareState).toHaveBeenLastCalledWith(false, undefined, {
      screen: false,
      controller: null,
    });
  });
});

describe('mesa viva com movimento (0.4.14)', () => {
  interface FakeAnim {
    el: Element;
    opts: KeyframeAnimationOptions;
    onfinish: (() => void) | null;
    cancelled: boolean;
    cancel: () => void;
  }
  let anims: FakeAnim[] = [];
  beforeEach(() => {
    anims = [];
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (q: string) => ({
        matches: false,
        media: q,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
      }),
    });
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      value(this: HTMLElement, _k: Keyframe[], opts: KeyframeAnimationOptions) {
        const a: FakeAnim = {
          el: this,
          opts,
          onfinish: null,
          cancelled: false,
          cancel() {
            a.cancelled = true;
          },
        };
        anims.push(a);
        return a;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
      configurable: true,
      value(this: HTMLElement) {
        return anims.filter((a) => a.el === this && !a.cancelled);
      },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(window, 'matchMedia');
    Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations');
  });
  /** A animação do "rosto" que gira (a última começada e não cancelada). */
  const turn = () => {
    const a = anims.filter((x) => x.el.classList.contains('seat-flip') && !x.cancelled).at(-1);
    if (!a) throw new Error('nenhuma animação de virada');
    return a;
  };
  const finishTurn = () => act(() => turn().onfinish?.());
  const withSharing = (sharing: boolean): NetSnapshot => ({
    ...ownerRoom,
    knocks: [],
    room: {
      ...ownerRoom.room!,
      members: ownerRoom.room!.members.map((m) =>
        m.name === 'Lucas' ? { ...m, sharing, ...(sharing ? { shareLabel: 'Tela 1' } : {}) } : m,
      ),
    },
  });
  const cardOf = (name: string) =>
    screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === name)!;

  it('assistir: um movimento só de 1 s com os dois rostos; parar: volta em 0,75 s mostrando a tela', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(withSharing(true)));
    // 0.5.4: a distribuição das cartas ao entrar fica de fora desta conta.
    anims.length = 0;
    fireEvent.click(within(cardOf('Lucas')).getByRole('button', { name: 'Assistir' }));
    await waitFor(() => expect(cardOf('Lucas').dataset.phase).toBe('to-stream'));
    expect(cardOf('Lucas').dataset.face).toBe('virando');
    // Frente (perfil) e verso (tela) existem juntos: a troca acontece sozinha quando fica de lado.
    expect(cardOf('Lucas').querySelector('.seat-front')).toBeTruthy();
    expect(within(cardOf('Lucas')).getByTestId('stream-view')).toBeTruthy();
    expect(turn().opts).toMatchObject({ duration: 1000, direction: 'normal', fill: 'both' });
    // O rosto todo anda junto (rosto, frente e verso: três animações começadas juntas).
    expect(anims.filter((a) => !a.cancelled && a.opts.duration === 1000)).toHaveLength(3);
    finishTurn();
    expect(cardOf('Lucas').dataset.face).toBe('tela');
    expect(anims.filter((a) => !a.cancelled)).toHaveLength(0);

    act(() => useAppStore.getState().unwatch('bbbbbbbb'));
    expect(cardOf('Lucas').dataset.phase).toBe('to-card');
    expect(turn().opts).toMatchObject({
      duration: 750,
      direction: 'reverse',
      easing: 'cubic-bezier(.8,0,.55,1)',
    });
    // Durante a volta a tela continua aparecendo (some só no fim).
    expect(within(cardOf('Lucas')).getByTestId('stream-view')).toBeTruthy();
    finishTurn();
    expect(cardOf('Lucas').dataset.face).toBe('carta');
    expect(screen.queryByTestId('stream-view')).toBeNull();
  });

  it('"Tela cheia" pelo menu da carta vai direto, sem esperar o giro', async () => {
    mockApi();
    const req = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value: req,
    });
    render(<App />);
    act(() => pushSnapshot(withSharing(true)));
    fireEvent.contextMenu(cardOf('Lucas'), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByTestId('menu-full'));
    await waitFor(() => expect(req).toHaveBeenCalled());
    expect(cardOf('Lucas').dataset.phase).toBe('to-stream');
    Reflect.deleteProperty(HTMLElement.prototype, 'requestFullscreen');
  });

  it('janela flutuante: a tela começa a voltar a ser carta antes da janelinha abrir (giro não congela)', async () => {
    mockApi();
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const w = {
      document: frame.contentDocument!,
      closed: false,
      innerWidth: 480,
      innerHeight: 270,
      close: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const open = vi.spyOn(window, 'open').mockReturnValue(w as unknown as Window);
    render(<App />);
    act(() => pushSnapshot(withSharing(true)));
    fireEvent.click(within(cardOf('Lucas')).getByRole('button', { name: 'Assistir' }));
    finishTurn();
    const video = within(cardOf('Lucas')).getByTestId('stream-video');
    fireEvent.contextMenu(video, { clientX: 50, clientY: 50 });
    fireEvent.click(screen.getByTestId('menu-float'));
    expect(cardOf('Lucas').dataset.phase).toBe('to-card');
    expect(open).not.toHaveBeenCalled();
    await waitFor(() => expect(open).toHaveBeenCalledWith('about:blank', 'tf-float'));
    finishTurn();
    expect(within(cardOf('Lucas')).getByTestId('badge-watching')).toBeTruthy();
    open.mockRestore();
    frame.remove();
  });

  it('sua transmissão: a carta voa até a miniatura (1 s) e volta para a mesa ao parar (0,75 s)', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot({ ...ownerRoom, knocks: [] }));
    const t1 = { addEventListener() {}, contentHint: '', stop: vi.fn(), kind: 'video' };
    const stream = { getVideoTracks: () => [t1], getTracks: () => [t1] };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: vi.fn().mockResolvedValue(stream) },
    });
    await act(async () => {
      await useAppStore.getState().startShare('screen:1:0', 'Tela 1');
    });
    const mini = () => screen.getByTestId('my-share').querySelector('.my-share-mini');
    expect(mini()?.getAttribute('data-phase')).toBe('chegando');
    // Durante o voo a miniatura carrega uma cópia da sua carta na frente.
    expect(mini()?.querySelector('.seat-front')).toBeTruthy();
    expect(screen.getByTestId('my-share').className).toContain('arriving');
    expect(turn().opts).toMatchObject({ duration: 1000 });
    finishTurn();
    expect(mini()?.getAttribute('data-phase')).toBe('pronta');
    expect(mini()?.querySelector('.seat-front')).toBeNull();

    fireEvent.click(screen.getByTestId('btn-stop-share'));
    await waitFor(() => expect(screen.getAllByTestId('member-card')).toHaveLength(2));
    expect(cardOf('Alice').dataset.phase).toBe('from-mini');
    expect(cardOf('Alice').querySelector('.mini-face')).toBeTruthy();
    expect(turn().opts).toMatchObject({
      duration: 750,
      direction: 'reverse',
      easing: 'cubic-bezier(.8,0,.55,1)',
    });
    finishTurn();
    expect(cardOf('Alice').dataset.face).toBe('carta');
    expect(cardOf('Alice').querySelector('.seat-back')).toBeNull();
  });
  it('0.5.4: cartas recolhidas + transmitir: a carta pequena viaja até a miniatura e volta ao parar', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(withSharing(true)));
    fireEvent.click(within(cardOf('Lucas')).getByRole('button', { name: 'Assistir' }));
    await waitFor(() => expect(cardOf('Lucas').dataset.phase).toBe('to-stream'));
    finishTurn();
    fireEvent.click(screen.getByTestId('btn-collapse'));
    const mine = () =>
      screen.getAllByTestId('small-card').find((c) => c.getAttribute('data-name') === 'Alice');
    expect(mine()).toBeTruthy();
    const t1 = { addEventListener() {}, contentHint: '', stop: vi.fn(), kind: 'video' };
    const stream = { getVideoTracks: () => [t1], getTracks: () => [t1] };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: vi.fn().mockResolvedValue(stream) },
    });
    anims.length = 0;
    await act(async () => {
      await useAppStore.getState().startShare('screen:1:0', 'Tela 1');
    });
    // Sem o giro antigo da miniatura: a viagem é a carta de passagem; a miniatura surge no fim.
    const mini = screen.getByTestId('my-share').querySelector<HTMLElement>('.my-share-mini')!;
    expect(mini.getAttribute('data-phase')).toBe('pronta');
    expect(anims.some((x) => x.el === mini && x.opts.duration === 1100)).toBe(true);
    const ghost = screen.getByTestId('ghost-travel');
    const flight = anims.find((x) => x.el === ghost)!;
    expect(flight.opts).toMatchObject({ duration: 1100 });
    act(() => flight.onfinish?.());
    expect(screen.queryByTestId('ghost-travel')).toBeNull();

    // Parou: caminho de volta (miniatura → faixa); a carta pequena surge no fim.
    anims.length = 0;
    fireEvent.click(screen.getByTestId('btn-stop-share'));
    await waitFor(() => expect(mine()).toBeTruthy());
    const back = screen.getByTestId('ghost-travel');
    expect(anims.find((x) => x.el === back)?.opts).toMatchObject({ duration: 1100 });
    expect(anims.some((x) => x.el === mine() && x.opts.duration === 1100)).toBe(true);
  });
});

describe('menu da transmissão por cima do app (0.4.14)', () => {
  const sharingRoom: NetSnapshot = {
    ...ownerRoom,
    knocks: [],
    room: {
      ...ownerRoom.room!,
      members: ownerRoom.room!.members.map((m) =>
        m.name === 'Lucas' ? { ...m, sharing: true, shareLabel: 'Tela 1' } : m,
      ),
    },
  };
  const lucas = () =>
    screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === 'Lucas')!;

  it('na mesa o menu fica fora da caixinha da tela (por cima do app); na tela cheia, dentro da imagem', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(sharingRoom));
    fireEvent.click(within(lucas()).getByRole('button', { name: 'Assistir' }));
    const video = await within(lucas()).findByTestId('stream-video');
    fireEvent.contextMenu(video, { clientX: 50, clientY: 60 });
    const menu = screen.getByTestId('stream-menu');
    expect(menu.parentElement).toBe(document.body);
    expect(menu.className).toContain('fixed');
    expect(video.contains(menu)).toBe(false);
    expect(menu.style.left).toBe('50px');
    expect(menu.style.top).toBe('60px');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('stream-menu')).toBeNull();
    // Clicar fora fecha.
    fireEvent.contextMenu(video, { clientX: 50, clientY: 60 });
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('stream-menu')).toBeNull();

    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => video });
    fireEvent.contextMenu(video, { clientX: 50, clientY: 60 });
    const inside = screen.getByTestId('stream-menu');
    expect(video.contains(inside)).toBe(true);
    expect(inside.className).not.toContain('fixed');
    Reflect.deleteProperty(document, 'fullscreenElement');
  });

  it('ações do menu solto funcionam (Parar de assistir desvira a carta)', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(sharingRoom));
    fireEvent.click(within(lucas()).getByRole('button', { name: 'Assistir' }));
    const video = await within(lucas()).findByTestId('stream-video');
    fireEvent.contextMenu(video, { clientX: 50, clientY: 60 });
    fireEvent.click(
      within(screen.getByTestId('stream-menu')).getByRole('menuitem', {
        name: /Parar de assistir/,
      }),
    );
    await waitFor(() => expect(lucas().dataset.face).toBe('carta'));
    expect(api.sendSignal).toHaveBeenLastCalledWith(
      'bbbbbbbb',
      expect.objectContaining({ kind: 'bye' }),
    );
  });
});

describe('tela na mesa: arrastar a borda muda o tamanho (0.4.15)', () => {
  const sharingRoom: NetSnapshot = {
    ...ownerRoom,
    knocks: [],
    room: {
      ...ownerRoom.room!,
      members: ownerRoom.room!.members.map((m) =>
        m.name === 'Lucas' ? { ...m, sharing: true, shareLabel: 'Tela 1' } : m,
      ),
    },
  };
  const lucas = () =>
    screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === 'Lucas')!;

  it('arrasta a borda (16:9), continua depois da tela cheia, dois cliques voltam ao automático e parar esquece', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(sharingRoom));
    fireEvent.click(within(lucas()).getByRole('button', { name: 'Assistir' }));
    await waitFor(() => expect(lucas().dataset.face).toBe('tela'));
    const seat = lucas();
    seat.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 400, bottom: 225, width: 400, height: 225 }) as DOMRect;
    Object.defineProperty(screen.getByTestId('mesa'), 'clientWidth', { value: 900 });
    // Em cima da borda direita a seta muda (sem botão nenhum).
    fireEvent.pointerMove(seat, { clientX: 396, clientY: 100, pointerId: 1 });
    expect(seat.dataset.resize).toBe('ew');
    fireEvent.pointerDown(seat, { clientX: 396, clientY: 100, pointerId: 1, button: 0 });
    fireEvent.pointerMove(seat, { clientX: 496, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(seat, { clientX: 496, clientY: 100, pointerId: 1 });
    expect(useAppStore.getState().streamSizes['bbbbbbbb']).toBe(500);
    expect(lucas().style.flex).toBe('0 0 500px');
    // Tela cheia e volta: o tamanho continua.
    act(() => useAppStore.getState().setFullscreen('bbbbbbbb', true));
    act(() => useAppStore.getState().setFullscreen('bbbbbbbb', false));
    expect(lucas().style.flex).toBe('0 0 500px');
    // Dois cliques na borda: tamanho automático.
    fireEvent.doubleClick(seat, { clientX: 396, clientY: 100 });
    expect(useAppStore.getState().streamSizes['bbbbbbbb']).toBeUndefined();
    expect(lucas().style.flex).toBe('');
    expect(document.fullscreenElement ?? null).toBeNull();
    // De novo, e parar de assistir esquece.
    fireEvent.pointerDown(seat, { clientX: 396, clientY: 100, pointerId: 2, button: 0 });
    fireEvent.pointerMove(seat, { clientX: 300, clientY: 100, pointerId: 2 });
    fireEvent.pointerUp(seat, { pointerId: 2 });
    expect(useAppStore.getState().streamSizes['bbbbbbbb']).toBe(304);
    act(() => useAppStore.getState().unwatch('bbbbbbbb'));
    expect(useAppStore.getState().streamSizes['bbbbbbbb']).toBeUndefined();
  });
});

describe('Lista de salas: "Live" e olho para assistir; zoom na mesa (0.4.16)', () => {
  const mine = [
    {
      key: 'mine',
      name: 'Sala do Alice',
      ownerName: 'Alice',
      count: 2,
      max: 5,
      host: '26.1.2.3',
      port: 47800,
      mine: true,
    },
  ];
  const sharingRoom: NetSnapshot = {
    ...ownerRoom,
    discovered: mine,
    knocks: [],
    room: {
      ...ownerRoom.room!,
      members: ownerRoom.room!.members.map((m) =>
        m.name === 'Lucas' ? { ...m, sharing: true, shareLabel: 'Tela 1' } : m,
      ),
    },
  };
  const lucas = () =>
    screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === 'Lucas')!;

  it('quem transmite tem "Live" com coração; o olho assiste e para; sem botão para mim', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(sharingRoom));
    const tag = screen.getByTestId('live-Lucas');
    expect(tag.textContent).toBe('Live');
    expect(tag.querySelector('.heart-mark')).toBeTruthy();
    expect(screen.queryByTestId('live-Alice')).toBeNull();
    expect(screen.queryByTestId('side-watch-Alice')).toBeNull();
    const eye = screen.getByTestId('side-watch-Lucas');
    expect(eye.querySelector('.app-eye')).toBeTruthy();
    expect(eye.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(eye);
    await waitFor(() => expect(lucas().dataset.face).toBe('tela'));
    expect(api.sendSignal).toHaveBeenCalledWith(
      'bbbbbbbb',
      expect.objectContaining({ kind: 'watch' }),
    );
    expect(screen.getByTestId('side-watch-Lucas').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('side-watch-Lucas'));
    await waitFor(() => expect(lucas().dataset.face).toBe('carta'));
    expect(screen.getByTestId('side-watch-Lucas').getAttribute('aria-pressed')).toBe('false');
    // O botão dourado da carta também usa o olho do app; nada de bolinha vermelha.
    expect(within(lucas()).getByTestId('btn-watch').querySelector('.app-eye')).toBeTruthy();
    expect(document.querySelector('.live-dot')).toBeNull();
  });

  it('transmitindo, minha linha mostra "Live" e a miniatura usa o coração', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot({ ...ownerRoom, discovered: mine, knocks: [] }));
    const t1 = { addEventListener() {}, contentHint: '', stop: vi.fn(), kind: 'video' };
    const stream = { getVideoTracks: () => [t1], getTracks: () => [t1] };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: vi.fn().mockResolvedValue(stream) },
    });
    await act(async () => {
      await useAppStore.getState().startShare('screen:1:0', 'Tela 1');
    });
    expect(screen.getByTestId('live-Alice').textContent).toBe('Live');
    expect(screen.queryByTestId('side-watch-Alice')).toBeNull();
    expect(screen.getByTestId('viewers').querySelector('.heart-mark')).toBeTruthy();
  });

  it('etiqueta com foto e nome aparece só com o mouse em cima da Tela na mesa (0.4.18)', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(sharingRoom));
    fireEvent.click(within(lucas()).getByRole('button', { name: 'Assistir' }));
    const video = await within(lucas()).findByTestId('stream-video');
    const who = within(video).getByTestId('stream-who');
    expect(who.textContent).toContain('Lucas');
    expect(who.querySelector('.av')).toBeTruthy();
    expect(who.className).not.toContain('show');
    fireEvent.mouseEnter(video);
    expect(within(video).getByTestId('stream-who').className).toContain('show');
    fireEvent.mouseLeave(video);
    expect(within(video).getByTestId('stream-who').className).not.toContain('show');
  });

  it('zoom na mesa: rodinha aproxima, fica com a tela aberta e volta a 100% na tela cheia', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(sharingRoom));
    fireEvent.click(within(lucas()).getByRole('button', { name: 'Assistir' }));
    const video = await within(lucas()).findByTestId('stream-video');
    fireEvent.wheel(video, { deltaY: -100 });
    fireEvent.wheel(video, { deltaY: -100 });
    expect(Number(video.dataset.zoom)).toBeGreaterThan(130);
    // Outra coisa acontecendo na sala (novo retrato): o zoom continua.
    act(() => pushSnapshot({ ...sharingRoom }));
    expect(Number(video.dataset.zoom)).toBeGreaterThan(130);
    // Entrar na tela cheia volta a 100%.
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => video });
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(video.dataset.zoom).toBe('100');
    Reflect.deleteProperty(document, 'fullscreenElement');
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
  });
});

describe('controles no topo, faixa e cartas recolhidas (0.4.17)', () => {
  const room3 = (sharing: string[]): NetSnapshot => ({
    ...ownerRoom,
    knocks: [],
    room: {
      ...ownerRoom.room!,
      members: [
        ...ownerRoom.room!.members.map((m) =>
          sharing.includes(m.name) ? { ...m, sharing: true, shareLabel: 'Tela 1' } : m,
        ),
        {
          ...ownerRoom.room!.members[1]!,
          id: 'cccccccc',
          name: 'Bia',
          card: { rank: 'Q', suit: 'c' },
          ...(sharing.includes('Bia') ? { sharing: true, shareLabel: 'Tela 1' } : {}),
        },
      ],
    },
  });
  const cardOf = (name: string) =>
    screen.queryAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === name);

  it('sem barra de baixo; Fechar sala no topo; Transmitir no Meu cantinho; faixa só com motivo', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(room3([])));
    expect(document.querySelector('.dock')).toBeNull();
    expect(screen.queryByTestId('mesa-strip')).toBeNull();
    const leave = screen.getByTestId('btn-leave');
    expect(leave.textContent).toContain('Fechar sala');
    expect(leave.closest('.head')).toBeTruthy();
    // Transmitir fica no Meu cantinho.
    const share = screen.getByTestId('btn-share');
    expect(share.closest('.user-panel')).toBeTruthy();
    // Transmitindo: faixa com miniatura e "Parar"; o Meu cantinho vira "Parar" também.
    const t1 = { addEventListener() {}, contentHint: '', stop: vi.fn(), kind: 'video' };
    const stream = { getVideoTracks: () => [t1], getTracks: () => [t1] };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: vi.fn().mockResolvedValue(stream) },
    });
    await act(async () => {
      await useAppStore.getState().startShare('screen:1:0', 'Tela 1');
    });
    expect(screen.getByTestId('mesa-strip')).toBeTruthy();
    expect(within(screen.getByTestId('mesa-strip')).getByTestId('my-share')).toBeTruthy();
    expect(screen.getByTestId('btn-stop-share').closest('.user-panel')).toBeTruthy();
    // Só eu transmitindo: nada de "Recolher cartas".
    expect(screen.queryByTestId('btn-collapse')).toBeNull();
    fireEvent.click(screen.getByTestId('btn-stop-share-strip'));
    await waitFor(() => expect(screen.queryByTestId('mesa-strip')).toBeNull());
    expect(screen.getByTestId('btn-share')).toBeTruthy();
    fireEvent.click(leave);
    await waitFor(() => expect(api.leaveRoom).toHaveBeenCalled());
  });

  it('assistindo: Recolher cartas leva as outras para a direita da faixa; dois cliques assistem; fechar a última devolve', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(room3(['Lucas'])));
    expect(screen.queryByTestId('btn-collapse')).toBeNull();
    fireEvent.click(within(cardOf('Lucas')!).getByRole('button', { name: 'Assistir' }));
    await waitFor(() => expect(cardOf('Lucas')!.dataset.face).toBe('tela'));
    const btn = screen.getByTestId('btn-collapse');
    expect(btn.textContent).toContain('Recolher cartas');
    fireEvent.click(btn);
    expect(screen.getByTestId('btn-collapse').textContent).toContain('Mostrar cartas');
    // Na mesa só a tela; as outras viram cartas pequenas na faixa (eu e a Bia).
    expect(screen.getAllByTestId('member-card').map((c) => c.getAttribute('aria-label'))).toEqual([
      'Lucas',
    ]);
    const smalls = () =>
      within(screen.getByTestId('mini-cards'))
        .getAllByTestId('small-card')
        .map((c) => c.getAttribute('data-name'));
    expect(smalls()).toEqual(['Alice', 'Bia']);
    // Bia começa a transmitir: carta pequena ao vivo com o coração; dois cliques assistem.
    act(() => pushSnapshot(room3(['Lucas', 'Bia'])));
    const bia = within(screen.getByTestId('mini-cards'))
      .getAllByTestId('small-card')
      .find((c) => c.getAttribute('data-name') === 'Bia')!;
    expect(bia.className).toContain('live');
    expect(bia.querySelector('.heart-mark')).toBeTruthy();
    fireEvent.doubleClick(bia);
    await waitFor(() => expect(cardOf('Bia')?.dataset.face).toBe('tela'));
    expect(smalls()).toEqual(['Alice']);
    // Botão direito na carta pequena abre o Menu da carta.
    fireEvent.contextMenu(screen.getAllByTestId('small-card')[0]!, { clientX: 40, clientY: 40 });
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    // Fechar as duas telas: as cartas voltam para a mesa e o botão some.
    act(() => useAppStore.getState().unwatch());
    await waitFor(() => expect(screen.queryByTestId('btn-collapse')).toBeNull());
    expect(screen.queryByTestId('mini-cards')).toBeNull();
    expect(screen.getAllByTestId('member-card')).toHaveLength(3);
    // Próxima vez: começa na mesa (não recolhe sozinho).
    fireEvent.click(within(cardOf('Lucas')!).getByRole('button', { name: 'Assistir' }));
    await waitFor(() =>
      expect(screen.getByTestId('btn-collapse').textContent).toContain('Recolher'),
    );
    expect(screen.getAllByTestId('member-card')).toHaveLength(3);
  });

  it('só a janela flutuante (nenhuma Tela na mesa): sem "Recolher cartas"', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(room3(['Lucas'])));
    fireEvent.click(within(cardOf('Lucas')!).getByRole('button', { name: 'Assistir' }));
    await waitFor(() => expect(screen.getByTestId('btn-collapse')).toBeTruthy());
    act(() => useAppStore.setState({ floatId: 'bbbbbbbb' }));
    expect(screen.queryByTestId('btn-collapse')).toBeNull();
    act(() => useAppStore.setState({ floatId: null }));
  });
});

describe('lista da esquerda: clique direito (0.4.11)', () => {
  const inRoom = (sharing: boolean): NetSnapshot => ({
    ...ownerRoom,
    discovered: [
      {
        key: 'mine',
        name: 'Sala do Alice',
        ownerName: 'Alice',
        count: 2,
        max: 5,
        host: '26.1.2.3',
        port: 47800,
        mine: true,
      },
    ],
    room: {
      ...ownerRoom.room!,
      members: ownerRoom.room!.members.map((m) => (m.isMe ? m : { ...m, sharing })),
    },
  });

  it('abre o mesmo menu da carta: volumes, Assistir e Remover (dono)', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(inRoom(true)));
    const lucas = await screen.findByTestId('side-member-Lucas');
    expect(lucas.getAttribute('title')).toBe('Botão direito: opções');
    // Clique esquerdo não faz nada.
    fireEvent.click(lucas);
    expect(screen.queryByTestId('card-menu')).toBeNull();
    fireEvent.contextMenu(lucas, { clientX: 40, clientY: 200 });
    const menu = screen.getByTestId('card-menu');
    expect(menu.style.position).toBe('fixed');
    expect(within(menu).getAllByRole('slider')).toHaveLength(2);
    fireEvent.change(within(menu).getByRole('slider', { name: 'Voz: Lucas' }), {
      target: { value: '30' },
    });
    expect(useAppStore.getState().volumes['Lucas']?.voice).toBe(0.3);
    // Assistir pela lista.
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Assistir/ }));
    expect(screen.queryByTestId('card-menu')).toBeNull();
    expect(await screen.findByTestId('stream-view')).toBeTruthy();
    // Remover (dono), com confirmação, com a transmissão aberta.
    fireEvent.contextMenu(screen.getByTestId('side-member-Lucas'), { clientX: 40, clientY: 200 });
    fireEvent.click(within(screen.getByTestId('card-menu')).getByTestId('menu-remove'));
    expect(screen.getByTestId('card-menu').textContent).toContain('Remover Lucas da sala?');
    fireEvent.click(screen.getByTestId('btn-remove-member'));
    await waitFor(() => expect(api.removeMember).toHaveBeenCalledWith('bbbbbbbb'));
  });

  it('no meu nome: Editar perfil; Esc fecha', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(inRoom(false)));
    fireEvent.contextMenu(await screen.findByTestId('side-member-Alice'), {
      clientX: 40,
      clientY: 200,
    });
    const menu = screen.getByTestId('card-menu');
    expect(within(menu).getByTestId('menu-edit-profile')).toBeTruthy();
    expect(within(menu).queryByRole('slider')).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('card-menu')).toBeNull();
  });
});

describe('botão Atualizar (0.4.10)', () => {
  const available: UpdateState = {
    ...UPD,
    available: { version: '0.4.11', from: 'GitHub', size: 104 * 1024 * 1024 },
  };

  it('sem versão nova: sem ícone no topo e Sobre diz que está em dia', async () => {
    mockApi();
    render(<App />);
    await waitFor(() => expect(useAppStore.getState().update).not.toBeNull());
    expect(screen.queryByTestId('titlebar-update')).toBeNull();
    act(() => useAppStore.getState().openSettings('sobre'));
    expect((await screen.findByTestId('update-box')).textContent).toContain(
      'Você está na versão mais nova.',
    );
  });

  it('versão nova: ícone no topo leva ao Sobre; Atualizar mostra progresso e erro', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushUpdate(available));
    const icon = await screen.findByTestId('titlebar-update');
    expect(icon.getAttribute('aria-label')).toContain('0.4.11');
    fireEvent.click(icon);
    const box = await screen.findByTestId('update-box');
    expect(within(box).getByTestId('update-available').textContent).toContain(
      'Versão 0.4.11 disponível',
    );
    expect(box.textContent).toContain('Fonte oficial · GitHub');
    expect(box.textContent).toContain('104 MB');
    fireEvent.click(within(box).getByTestId('btn-update'));
    expect(api.startUpdate).toHaveBeenCalledTimes(1);
    act(() => pushUpdate({ ...available, phase: 'downloading', progress: 0.42 }));
    expect(screen.getByTestId('update-progress').getAttribute('aria-valuenow')).toBe('42');
    expect(screen.getByTestId('update-phase').textContent).toContain('42%');
    expect(screen.queryByTestId('btn-update')).toBeNull();
    act(() => pushUpdate({ ...available, phase: 'verifying', progress: 1 }));
    expect(screen.getByTestId('update-phase').textContent).toContain('Conferindo o carimbo');
    act(() =>
      pushUpdate({
        ...available,
        phase: 'error',
        error: 'Carimbo falso: este instalador não é do projeto.',
      }),
    );
    expect(screen.getByTestId('update-error').textContent).toContain('Carimbo falso');
    expect(screen.getByTestId('btn-update').textContent).toBe('Tentar de novo');
    // "Depois" esconde os botões, mas o ícone do topo continua.
    fireEvent.click(screen.getByRole('button', { name: 'Depois' }));
    expect(screen.queryByTestId('btn-update')).toBeNull();
    expect(screen.getByTestId('titlebar-update')).toBeTruthy();
  });

  it('numa sala: pergunta antes ("vai sair da sala por uns segundos")', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot(ownerRoom));
    act(() => pushUpdate(available));
    act(() => useAppStore.getState().openSettings('sobre'));
    fireEvent.click(await screen.findByTestId('btn-update'));
    expect(api.startUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Atualizar agora?' }).textContent).toContain(
      'sair da sala por uns segundos',
    );
    fireEvent.click(screen.getByTestId('confirm-update-room'));
    expect(api.startUpdate).toHaveBeenCalledTimes(1);
  });

  it('permite conferir o GitHub e não distribui instaladores pela rede', async () => {
    const api = mockApi();
    render(<App />);
    act(() => useAppStore.getState().openSettings('sobre'));
    act(() => pushUpdate(UPD));
    expect(screen.queryByTestId('distribute-switch')).toBeNull();
    fireEvent.click(await screen.findByTestId('check-updates'));
    expect(api.checkUpdates).toHaveBeenCalledOnce();
  });

  it('abriu numa versão nova: telinha de novidades uma vez', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushUpdate({ ...UPD, notes: '0.4.10' }));
    const dlg = await screen.findByRole('dialog');
    expect(dlg.textContent).toContain('Novidades da versão 0.4.10');
    expect(within(dlg).getByTestId('novidades').textContent).toContain('Botão de atualizar');
    fireEvent.click(screen.getByTestId('novidades-ok'));
    expect(api.updateNotesSeen).toHaveBeenCalled();
    act(() => pushUpdate({ ...UPD, notes: null }));
    expect(screen.queryByTestId('novidades')).toBeNull();
  });
});

describe('janela flutuante (0.4.9)', () => {
  const withSharing = (sharing: boolean): NetSnapshot => ({
    ...ownerRoom,
    knocks: [],
    room: {
      ...ownerRoom.room!,
      members: ownerRoom.room!.members.map((m) =>
        m.name === 'Lucas' ? { ...m, sharing, ...(sharing ? { shareLabel: 'Tela 1' } : {}) } : m,
      ),
    },
  });

  function fakeWindow() {
    // Um iframe faz o papel da janelinha (documento com janela própria, como no app).
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    const w = {
      document: doc,
      closed: false,
      innerWidth: 480,
      innerHeight: 270,
      close: vi.fn(() => {
        w.closed = true;
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    return w;
  }

  const lucasCard = () =>
    screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === 'Lucas')!;
  const watchLucas = async () => {
    act(() => pushSnapshot(withSharing(true)));
    fireEvent.click(within(lucasCard()).getByRole('button', { name: 'Assistir' }));
    return within(lucasCard()).findByTestId('stream-video');
  };

  it('abre pelo menu da tela; a carta fica em pé com "assistindo"; o X traz de volta para a mesa', async () => {
    const api = mockApi();
    const w = fakeWindow();
    const open = vi.spyOn(window, 'open').mockReturnValue(w as unknown as Window);
    render(<App />);
    const video = await watchLucas();
    fireEvent.contextMenu(video, { clientX: 50, clientY: 50 });
    fireEvent.click(screen.getByTestId('menu-float'));
    expect(open).toHaveBeenCalledWith('about:blank', 'tf-float');
    await waitFor(() => expect(lucasCard().dataset.face).toBe('carta'));
    expect(within(lucasCard()).getByTestId('badge-watching').textContent).toContain('assistindo');
    const root = within(w.document.body).getByTestId('float-root');
    expect(root.textContent).toContain('Lucas');
    expect(api.floatSetOpacity).toHaveBeenCalledWith(1);
    // Botão direito na janelinha: transparência e volume.
    fireEvent.contextMenu(root, { clientX: 20, clientY: 20 });
    const menu = within(w.document.body).getByTestId('float-menu');
    fireEvent.change(within(menu).getByRole('slider', { name: 'Transparência' }), {
      target: { value: '60' },
    });
    expect(api.floatSetOpacity).toHaveBeenLastCalledWith(0.6);
    act(() => useAppStore.getState().setFloatOpacity(1));
    // O X traz de volta para a mesa (continua assistindo).
    fireEvent.click(within(w.document.body).getByTestId('float-close'));
    expect(w.close).toHaveBeenCalled();
    await waitFor(() => expect(lucasCard().dataset.face).toBe('tela'));
    open.mockRestore();
  });

  it('clique direito na carta em pé: Janela flutuante direto; depois "Trazer para a mesa" e "Parar"', async () => {
    const api = mockApi();
    let w = fakeWindow();
    const open = vi.spyOn(window, 'open').mockImplementation(() => w as unknown as Window);
    render(<App />);
    act(() => pushSnapshot(withSharing(true)));
    fireEvent.contextMenu(lucasCard(), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByTestId('menu-float-card'));
    await waitFor(() => expect(within(lucasCard()).getByTestId('badge-watching')).toBeTruthy());
    expect(within(w.document.body).getByTestId('float-root')).toBeTruthy();
    fireEvent.contextMenu(lucasCard(), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByTestId('menu-bring-back'));
    await waitFor(() => expect(lucasCard().dataset.face).toBe('tela'));
    // De novo na flutuante e então "Parar de assistir" pela carta.
    w = fakeWindow();
    fireEvent.contextMenu(screen.getByTestId('stream-video'), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByTestId('menu-float'));
    await waitFor(() => expect(within(lucasCard()).getByTestId('badge-watching')).toBeTruthy());
    fireEvent.contextMenu(lucasCard(), { clientX: 30, clientY: 30 });
    fireEvent.click(
      within(screen.getByTestId('card-menu')).getByRole('menuitem', { name: /Parar de assistir/ }),
    );
    await waitFor(() => expect(useAppStore.getState().rtc.watching).toHaveLength(0));
    expect(w.close).toHaveBeenCalled();
    expect(api.sendSignal).toHaveBeenLastCalledWith(
      'bbbbbbbb',
      expect.objectContaining({ kind: 'bye' }),
    );
    open.mockRestore();
  });

  it('se não der para abrir a janela, avisa e a tela continua na mesa', async () => {
    mockApi();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<App />);
    const video = await watchLucas();
    fireEvent.contextMenu(video, { clientX: 50, clientY: 50 });
    fireEvent.click(screen.getByTestId('menu-float'));
    expect(screen.getByText('Não deu para abrir a janela flutuante.')).toBeTruthy();
    expect(lucasCard().dataset.face).toBe('tela');
    open.mockRestore();
  });
});

describe('perfil com foto (0.4.8)', () => {
  it('abre pelo cantinho, escolhe um GIF, ajusta o recorte e salva com o nome novo', async () => {
    const api = mockApi();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:x' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => {} });
    render(<App />);
    fireEvent.click(await screen.findByTestId('open-profile'));
    // 0.4.12: "Editar perfil" = Ajustes na seção Perfil.
    expect(screen.getByRole('dialog', { name: 'Ajustes' })).toBeTruthy();
    const dialog = screen.getByTestId('profile-editor');
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3]);
    const file = new File([gif], 'gato.gif', { type: 'image/gif' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => gif.buffer });
    fireEvent.change(within(dialog).getByTestId('avatar-file'), { target: { files: [file] } });
    const zoom = await within(dialog).findByRole('slider', { name: 'Zoom' });
    fireEvent.change(zoom, { target: { value: '200' } });
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Seu nome' }), {
      target: { value: 'Alice Rei' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(api.setAvatar).toHaveBeenCalledTimes(1));
    const [bytes, crop] = (api.setAvatar as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(Array.from(bytes as Uint8Array)).toEqual(Array.from(gif));
    expect(crop).toEqual({ x: 0, y: 0, zoom: 2 });
    expect(api.setDisplayName).toHaveBeenCalledWith('Alice Rei');
    expect(await within(dialog).findByText('Salvo.')).toBeTruthy();
  });

  it('foto aparece no lugar da inicial; na minha carta o menu tem "Editar perfil"', async () => {
    mockApi();
    render(<App />);
    const photo = {
      src: 'app://twisted-fate/avatar/' + 'a'.repeat(32),
      crop: { x: 0.5, y: 0, zoom: 2 },
      gif: false,
    };
    act(() =>
      pushSnapshot({
        ...ownerRoom,
        knocks: [],
        room: {
          ...ownerRoom.room!,
          members: ownerRoom.room!.members.map((m) =>
            m.name === 'Lucas' ? { ...m, avatar: photo } : m,
          ),
        },
      }),
    );
    const lucas = screen
      .getAllByTestId('member-card')
      .find((c) => c.getAttribute('aria-label') === 'Lucas')!;
    const img = lucas.querySelector('img.av-img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(photo.src);
    // zoom 2 → sobra de 25%; x 0,5 anda metade para a direita (imagem vai para a esquerda).
    expect(img.style.transform).toBe('scale(2) translate(-12.5%, 0%)');
    const me = screen
      .getAllByTestId('member-card')
      .find((c) => c.getAttribute('aria-label') === 'Alice')!;
    fireEvent.contextMenu(me);
    fireEvent.click(screen.getByTestId('menu-edit-profile'));
    expect(screen.getByRole('dialog', { name: 'Ajustes' })).toBeTruthy();
    expect(screen.getByTestId('profile-editor')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Ajustes' })).toBeNull();
  });
});

describe('bordas arrastáveis (0.4.7)', () => {
  it('setas mudam a largura, respeitam o limite e clique duplo volta ao padrão', () => {
    mockApi();
    render(<App />);
    act(() => useAppStore.getState().setColumn('side', 300));
    const handle = screen.getByTestId('resizer-side');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(useAppStore.getState().columns.side).toBe(316);
    act(() => useAppStore.getState().setColumn('side', 5_000));
    expect(useAppStore.getState().columns.side).toBe(460);
    fireEvent.doubleClick(handle);
    expect(useAppStore.getState().columns.side).toBeNull();
  });
});

describe('telas', () => {
  it('barra de título do tema mostra o nome (e o perfil, quando não é o principal)', async () => {
    mockApi({
      getAppInfo: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          name: 'Trickster',
          version: '0.4.5',
          protocolVersion: PROTOCOL_VERSION,
          electron: '45',
          chrome: '1',
          node: '24',
          platform: 'win32',
          arch: 'x64',
          profile: 'amigo',
          canUninstall: false,
        },
      }),
    });
    render(<App />);
    const bar = screen.getByTestId('titlebar');
    expect(bar.textContent).toContain('Trickster');
    await waitFor(() => expect(bar.textContent).toContain('amigo'));
  });

  it('sem abas na esquerda; Ajustes abrem por cima, trocam de seção e fecham (X e Esc)', async () => {
    mockApi();
    render(<App />);
    expect(screen.queryByRole('navigation', { name: 'Navegação' })).toBeNull();
    await screen.findByTestId('home');
    const panel = within(screen.getByRole('contentinfo'));
    fireEvent.click(panel.getByRole('button', { name: 'Ajustes' }));
    const dlg = screen.getByRole('dialog', { name: 'Ajustes' });
    expect(within(dlg).getByTestId('settings-som')).toBeTruthy();
    fireEvent.click(within(dlg).getByTestId('settings-tab-rede'));
    expect(within(dlg).getByTestId('settings-rede')).toBeTruthy();
    // O Início continua lá atrás (não troca de "página").
    expect(screen.getByTestId('home')).toBeTruthy();
    fireEvent.click(within(dlg).getByTestId('settings-close'));
    expect(screen.queryByRole('dialog', { name: 'Ajustes' })).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Ajustes' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Ajustes' })).toBeNull();
  });

  it('dentro da sala, Ajustes não tiram você da sala', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot({ ...ownerRoom, knocks: [] }));
    act(() => useAppStore.getState().openSettings('som'));
    expect(screen.getByRole('dialog', { name: 'Ajustes' })).toBeTruthy();
    expect(screen.getAllByTestId('member-card')).toHaveLength(2);
    // "Criar sala" some dentro da sala.
    expect(screen.queryByRole('button', { name: /Criar sala/ })).toBeNull();
  });

  it('tela Sobre mostra a versão vinda do processo principal', async () => {
    mockApi();
    render(<App />);
    act(() => useAppStore.getState().openSettings('sobre'));
    expect(await screen.findByTestId('app-version')).toHaveProperty('textContent', '0.4.5');
  });

  it('Sobre: sem desinstalador (portátil/testes) o botão "Desinstalar" não aparece', async () => {
    mockApi();
    render(<App />);
    act(() => useAppStore.getState().openSettings('sobre'));
    await screen.findByTestId('app-version');
    expect(screen.queryByTestId('btn-uninstall')).toBeNull();
  });

  it('Sobre: "Desinstalar" pergunta uma vez; Cancelar não faz nada, confirmar desinstala', async () => {
    const info = {
      name: 'Trickster',
      version: '0.4.5',
      protocolVersion: PROTOCOL_VERSION,
      electron: '45',
      chrome: '1',
      node: '24',
      platform: 'win32',
      arch: 'x64',
      profile: 'principal',
      canUninstall: true,
    };
    const api = mockApi({ getAppInfo: vi.fn().mockResolvedValue({ ok: true, data: info }) });
    render(<App />);
    act(() => useAppStore.getState().openSettings('sobre'));
    fireEvent.click(await screen.findByTestId('btn-uninstall'));
    const dialog = await screen.findByRole('dialog', { name: /Desinstalar o Trickster/ });
    expect(dialog.textContent).toContain('seu nome, ajustes de som');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /Desinstalar o Trickster/ })).toBeNull(),
    );
    expect(api.uninstall).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('btn-uninstall'));
    fireEvent.click(await screen.findByTestId('confirm-uninstall'));
    await waitFor(() => expect(api.uninstall).toHaveBeenCalledTimes(1));
  });

  it('Sobre: se o desinstalador não puder rodar, explica o caminho pelo Windows', async () => {
    const api = mockApi({
      getAppInfo: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          name: 'Trickster',
          version: '0.4.5',
          protocolVersion: PROTOCOL_VERSION,
          electron: '45',
          chrome: '1',
          node: '24',
          platform: 'win32',
          arch: 'x64',
          profile: 'principal',
          canUninstall: true,
        },
      }),
      uninstall: vi.fn().mockResolvedValue({ ok: true, data: { ok: false } }),
    });
    render(<App />);
    act(() => useAppStore.getState().openSettings('sobre'));
    fireEvent.click(await screen.findByTestId('btn-uninstall'));
    fireEvent.click(await screen.findByTestId('confirm-uninstall'));
    await waitFor(() => expect(api.uninstall).toHaveBeenCalled());
    expect(await screen.findByText(/Configurações do Windows → Aplicativos/)).toBeTruthy();
  });

  it('tela Sobre mostra erro amigável se a leitura falhar', async () => {
    mockApi({ getAppInfo: vi.fn().mockResolvedValue({ ok: false, error: 'x' }) });
    render(<App />);
    act(() => useAppStore.getState().openSettings('sobre'));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('Ajustes: troca o nome no Perfil e mostra o IP do Radmin em Rede', async () => {
    const api = mockApi();
    render(<App />);
    await screen.findByTestId('home');
    fireEvent.click(screen.getByTestId('home-edit-profile'));
    const editor = await screen.findByTestId('profile-editor');
    await waitFor(() =>
      expect(
        (within(editor).getByRole('textbox', { name: 'Seu nome' }) as HTMLInputElement).value,
      ).toBe('Alice'),
    );
    fireEvent.change(within(editor).getByRole('textbox', { name: 'Seu nome' }), {
      target: { value: 'Avi' },
    });
    fireEvent.click(within(editor).getByRole('button', { name: 'Salvar' }));
    expect(await within(editor).findByText('Salvo.')).toBeTruthy();
    expect(api.setDisplayName).toHaveBeenCalledWith('Avi');
    fireEvent.click(screen.getByTestId('settings-tab-rede'));
    await waitFor(() => expect(screen.getByTestId('radmin-ip').textContent).toBe('26.1.2.3'));
  });

  it('microfone e ensurdecer no painel do usuário (ensurdecer volta ao estado anterior)', async () => {
    const api = mockApi();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Desligar microfone' }));
    await waitFor(() => expect(api.setMic).toHaveBeenLastCalledWith('muted'));
    fireEvent.click(screen.getByRole('button', { name: /Ensurdecer/ }));
    await waitFor(() => expect(api.setMic).toHaveBeenLastCalledWith('deaf'));
    fireEvent.click(screen.getByRole('button', { name: 'Voltar a ouvir' }));
    await waitFor(() => expect(api.setMic).toHaveBeenLastCalledWith('muted'));
    fireEvent.click(screen.getByRole('button', { name: 'Ligar microfone' }));
    await waitFor(() => expect(api.setMic).toHaveBeenLastCalledWith('on'));
  });

  it('mesa de som: janela de transmitir tem os 2 passos; botões "Vai junto / Só você"', async () => {
    const api = mockApi();
    render(<App />);
    act(() => pushSnapshot({ ...ownerRoom, knocks: [] }));
    fireEvent.click(screen.getByRole('button', { name: /Transmitir tela/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('O que mostrar')).toBeTruthy();
    expect(within(dialog).getByText('O que os outros ouvem')).toBeTruthy();
    // A mesa aberta pede a lista de programas mesmo antes de transmitir.
    await waitFor(() => expect(api.setAppAudioPreview).toHaveBeenCalledWith(true));
    fireEvent.click(await within(dialog).findByText('Tela 1'));
    const stream = { getVideoTracks: () => [{ addEventListener() {}, contentHint: '' }] };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: vi.fn().mockResolvedValue(stream) },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Transmitir' }));
    await screen.findByTestId('my-share');
    // 0.4.13: a mesa de som fica no painel da minha transmissão.
    fireEvent.click(screen.getByTestId('btn-share-panel'));
    fireEvent.click(screen.getByTestId('btn-open-mixer'));
    await act(async () => {});
    act(() =>
      pushApps({
        available: true,
        enabled: true,
        active: true,
        problem: null,
        apps: [
          {
            exe: 'chrome.exe',
            name: 'chrome',
            label: 'Google Chrome',
            sending: true,
            playing: true,
            voiceApp: false,
            level: 0.5,
            icon: '',
          },
          {
            exe: 'discord.exe',
            name: 'discord',
            label: '',
            sending: false,
            playing: true,
            voiceApp: true,
            level: 0.1,
            icon: '',
          },
        ],
      }),
    );
    const panel = await screen.findByTestId('app-audio');
    const rows = within(panel).getAllByTestId('mixer-row');
    expect(rows[0]!.textContent).toContain('Google Chrome');
    expect(within(rows[0]!).getByRole('button', { name: 'Vai junto' })).toBeTruthy();
    expect(rows[1]!.textContent).toContain('voz');
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Só você' }));
    await waitFor(() => expect(api.setAppAudio).toHaveBeenCalledWith('discord.exe', true));
    // 0.4.8: o liga/desliga fica só na mesa de som (o botão da barra só abre a mesa).
    fireEvent.click(within(panel).getByTestId('mixer-master'));
    await waitFor(() => expect(api.setAppAudioEnabled).toHaveBeenCalledWith(false));
  });

  it('painel da direita: aba Rede mostra quem está online; recolhe e abre de novo', async () => {
    mockApi();
    render(<App />);
    act(() =>
      pushSnapshot({
        ...EMPTY_SNAPSHOT,
        network: { ip: '26.1.2.3' },
        people: [
          {
            id: 'a1a1a1a1',
            name: 'Alice',
            roomName: null,
            me: true,
            avatar: null,
            version: '0.4.10',
            outdated: false,
          },
          {
            id: 'b2b2b2b2',
            name: 'Beto',
            roomName: 'Sala do Beto',
            me: false,
            avatar: null,
            version: null,
            outdated: true,
          },
        ],
      }),
    );
    act(() => useAppStore.getState().setRightPanel({ open: true, tab: 'rede' }));
    const list = await screen.findByTestId('network-list');
    expect(within(list).getByTestId('person-Beto').textContent).toContain('Na Sala do Beto');
    expect(within(list).getByTestId('person-Alice').textContent).toContain('No início');
    // 0.4.10: quem está com versão antiga aparece marcado (eu nunca).
    expect(within(list).getByTestId('version-old-Beto').textContent).toBe('versão antiga');
    expect(within(list).queryByTestId('version-old-Alice')).toBeNull();
    fireEvent.click(screen.getByTestId('rp-collapse'));
    expect(screen.queryByTestId('network-list')).toBeNull();
    expect(screen.getByTestId('rail-rede').textContent).toContain('2');
    fireEvent.click(screen.getByTestId('rail-rede'));
    expect(await screen.findByTestId('network-list')).toBeTruthy();
  });

  it('Configurações: seção Som salva microfone, tratamento e sons do programa', async () => {
    const api = mockApi();
    render(<App />);
    act(() => useAppStore.getState().openSettings('som'));
    const section = await screen.findByTestId('sound-settings');
    fireEvent.click(within(section).getByRole('checkbox', { name: /Tirar chiado/ }));
    await waitFor(() =>
      expect(api.setAudioSettings).toHaveBeenCalledWith({ noiseReduction: true }),
    );
    fireEvent.click(within(section).getByRole('checkbox', { name: 'Ligados' }));
    await waitFor(() => expect(api.setAudioSettings).toHaveBeenCalledWith({ uiSounds: false }));
  });

  it('erro numa tela mostra mensagem amigável e é reportado', async () => {
    const api = mockApi();
    const Boom = () => {
      throw new Error('quebrou');
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Algo deu errado');
    await act(async () => {});
    expect(api.reportError).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'react', message: 'quebrou' }),
    );
    spy.mockRestore();
  });
});

// ── 0.5.0 (Etapa 5.14): chat, Minhas fotos, nome da sala e sinal de conexão ───

const chatMsg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm0000000000000001',
  from: 'bbbbbbbb',
  name: 'Lucas',
  at: Date.parse('2026-11-18T20:15:00Z'),
  text: 'oi gente',
  files: [],
  mentions: [],
  reply: null,
  reactions: [],
  edited: false,
  deleted: false,
  ...over,
});
const roomNoKnocks = { ...ownerRoom, knocks: [] };

describe('0.5.0: textos do chat (links e marcação)', () => {
  it('separa links (sem a pontuação do fim) e @marcações de nomes da sala', () => {
    expect(tokenize('veja https://x.com/a?b=1. @Lucas foi', ['Lucas', 'Beto'])).toEqual([
      { kind: 'text', value: 'veja ' },
      { kind: 'link', value: 'https://x.com/a?b=1' },
      { kind: 'text', value: '. ' },
      { kind: 'mention', value: '@Lucas' },
      { kind: 'text', value: ' foi' },
    ]);
    expect(tokenize('@Lucasfoi e javascript:alert(1)', ['Lucas'])).toEqual([
      { kind: 'text', value: '@Lucasfoi e javascript:alert(1)' },
    ]);
    expect(tokenize('<b>oi</b>', [])).toEqual([{ kind: 'text', value: '<b>oi</b>' }]);
  });

  it('quem foi marcado: só gente da sala (não eu)', () => {
    const members = ownerRoom.room!.members;
    expect(mentionsIn('@lucas olha @Alice', members)).toEqual(['bbbbbbbb']);
    expect(mentionsIn('email@Lucas.com', members)).toEqual([]);
  });
});

describe('0.5.0: chat da sala', () => {
  beforeEach(() => {
    useAppStore.setState({
      chat: EMPTY_CHAT,
      rightPanel: { open: true, tab: 'rede' },
      toast: null,
    });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:x' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => {} });
  });

  const enterRoom = async () => {
    render(<App />);
    await screen.findByTestId('right-panel');
    act(() => pushSnapshot(roomNoKnocks));
    return screen.findByTestId('chat-panel');
  };

  it('limita o histórico recebido a mil mensagens e preserva a última', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('right-panel');
    act(() => {
      pushChat({
        kind: 'reset',
        messages: Array.from({ length: 1000 }, (_, i) =>
          chatMsg({ id: String(i).padStart(16, '0') }),
        ),
      });
      pushChat({ kind: 'upsert', message: chatMsg({ id: 'ffffffffffffffff' }) });
    });
    const messages = useAppStore.getState().chat.messages;
    expect(messages).toHaveLength(1000);
    expect(messages[0]?.id).toBe('0000000000000001');
    expect(messages.at(-1)?.id).toBe('ffffffffffffffff');
  });

  it('aba Chat só existe dentro da sala e abre sozinha ao entrar', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('tab-rede');
    expect(screen.queryByTestId('tab-chat')).toBeNull();
    act(() => pushSnapshot(roomNoKnocks));
    expect(await screen.findByTestId('chat-panel')).toBeTruthy();
    expect(screen.getByTestId('tab-chat').getAttribute('aria-selected')).toBe('true');
    act(() => pushSnapshot(snap({})));
    await waitFor(() => expect(screen.queryByTestId('tab-chat')).toBeNull());
    expect(screen.getByTestId('network-list')).toBeTruthy();
  });

  it('Enter manda (com quem foi marcado), Shift+Enter não; "enviando…" some quando a sala confirma', async () => {
    const api = mockApi();
    await enterRoom();
    const input = screen.getByTestId('chat-input');
    fireEvent.change(input, { target: { value: '@Lucas bora?' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(api.chatSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(api.chatSend).toHaveBeenCalledTimes(1));
    const sent = (api.chatSend as ReturnType<typeof vi.fn>).mock.calls[0]![0] as {
      cid: string;
      text: string;
      mentions: string[];
    };
    expect(sent).toMatchObject({ text: '@Lucas bora?', mentions: ['bbbbbbbb'], files: [] });
    expect(screen.getByTestId('chat-pending')).toBeTruthy();
    expect((input as HTMLTextAreaElement).value).toBe('');
    act(() =>
      pushChat({
        kind: 'upsert',
        cid: sent.cid,
        message: chatMsg({
          id: 'm0000000000000002',
          from: 'aaaaaaaa',
          name: 'Alice',
          text: '@Lucas bora?',
          mentions: ['bbbbbbbb'],
        }),
      }),
    );
    expect(screen.queryByTestId('chat-pending')).toBeNull();
    expect(screen.getByText('@Lucas')).toBeTruthy();
    expect(api.chatTyping).toHaveBeenCalled();
  });

  it('@ abre a lista de nomes; Enter escolhe', async () => {
    mockApi();
    await enterRoom();
    const input = screen.getByTestId('chat-input') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'oi @Lu', selectionStart: 6 } });
    const list = await screen.findByTestId('chat-mention-list');
    expect(within(list).getByText('Lucas')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('oi @Lucas ');
    // O cursor já está no fim do nome antes da próxima tecla (quem digita rápido).
    expect(input.selectionStart).toBe(10);
    expect(document.activeElement).toBe(input);
  });

  it('mensagem nova sem olhar o chat: número na aba e som; marcação mostra "@" e toca outro som', async () => {
    mockApi();
    const played = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    await enterRoom();
    fireEvent.click(screen.getByTestId('tab-rede'));
    act(() => pushChat({ kind: 'upsert', message: chatMsg() }));
    expect(screen.getByTestId('chat-unread').textContent).toBe('1');
    act(() =>
      pushChat({
        kind: 'upsert',
        message: chatMsg({ id: 'm0000000000000003', mentions: ['aaaaaaaa'] }),
      }),
    );
    expect(screen.getByTestId('chat-unread').textContent).toBe('@');
    const srcs = played.mock.contexts.map((c) => (c as HTMLMediaElement).src);
    expect(srcs.some((s) => s.includes('mensagem'))).toBe(true);
    expect(srcs.some((s) => s.includes('marcado'))).toBe(true);
    fireEvent.click(screen.getByTestId('tab-chat'));
    await waitFor(() => expect(useAppStore.getState().chat.unread).toBe(0));
    played.mockRestore();
  });

  it('reações: pílula com contagem, a minha destacada; clicar tira a minha', async () => {
    const api = mockApi();
    await enterRoom();
    act(() =>
      pushChat({
        kind: 'reset',
        messages: [chatMsg({ reactions: [{ emoji: '😂', by: ['aaaaaaaa', 'bbbbbbbb'] }] })],
      }),
    );
    const pill = screen.getByTestId('chat-reaction');
    expect(pill.textContent).toContain('2');
    expect(pill.getAttribute('aria-pressed')).toBe('true');
    expect(pill.getAttribute('title')).toBe('você, Lucas reagiu com 😂');
    fireEvent.click(pill);
    expect(api.chatReact).toHaveBeenCalledWith('m0000000000000001', '😂', false);
  });

  it('seletor de emojis: busca em português e reage', async () => {
    const api = mockApi();
    await enterRoom();
    act(() => pushChat({ kind: 'reset', messages: [chatMsg()] }));
    fireEvent.click(screen.getByTestId('chat-react-btn'));
    const picker = await screen.findByTestId('emoji-picker');
    fireEvent.change(within(picker).getByRole('textbox'), { target: { value: 'polegar cima' } });
    const thumbs = await within(picker).findByRole('button', { name: '👍' });
    fireEvent.click(thumbs);
    expect(api.chatReact).toHaveBeenCalledWith('m0000000000000001', '👍', true);
    expect(screen.queryByTestId('emoji-picker')).toBeNull();
  });

  it('editar e apagar só nas minhas; apagar pede confirmação', async () => {
    const api = mockApi();
    await enterRoom();
    act(() =>
      pushChat({
        kind: 'reset',
        messages: [
          chatMsg(),
          chatMsg({ id: 'm0000000000000009', from: 'aaaaaaaa', name: 'Alice', text: 'erado' }),
        ],
      }),
    );
    const [theirs, mine] = screen.getAllByTestId('chat-msg');
    expect(within(theirs!).queryByTestId('chat-edit-btn')).toBeNull();
    expect(within(theirs!).queryByTestId('chat-delete-btn')).toBeNull();
    fireEvent.click(within(mine!).getByTestId('chat-edit-btn'));
    const box = within(mine!).getByTestId('chat-edit-box');
    fireEvent.change(box, { target: { value: 'errado' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(api.chatEdit).toHaveBeenCalledWith('m0000000000000009', 'errado', []);
    fireEvent.click(within(mine!).getByTestId('chat-delete-btn'));
    fireEvent.click(within(mine!).getByTestId('chat-delete-yes'));
    expect(api.chatDelete).toHaveBeenCalledWith('m0000000000000009');
  });

  it('responder: barra "Respondendo a…", vai junto e a citação aparece', async () => {
    const api = mockApi();
    await enterRoom();
    act(() => pushChat({ kind: 'reset', messages: [chatMsg()] }));
    fireEvent.click(screen.getByTestId('chat-reply-btn'));
    expect(screen.getByTestId('chat-replying').textContent).toContain('Respondendo a Lucas');
    fireEvent.change(screen.getByTestId('chat-input'), { target: { value: 'sim' } });
    fireEvent.click(screen.getByTestId('chat-send'));
    await waitFor(() => expect(api.chatSend).toHaveBeenCalled());
    expect((api.chatSend as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({
      replyTo: 'm0000000000000001',
    });
    expect(screen.queryByTestId('chat-replying')).toBeNull();
  });

  it('link do chat só abre no navegador depois de confirmar', async () => {
    const api = mockApi();
    await enterRoom();
    act(() =>
      pushChat({ kind: 'reset', messages: [chatMsg({ text: 'olha https://exemplo.com' })] }),
    );
    fireEvent.click(screen.getByText('https://exemplo.com'));
    expect(api.openLink).not.toHaveBeenCalled();
    expect(screen.getByTestId('chat-link-url').textContent).toBe('https://exemplo.com');
    fireEvent.click(screen.getByTestId('chat-link-open'));
    expect(api.openLink).toHaveBeenCalledWith('https://exemplo.com');
  });

  it('arquivo: sobe em pedaços e vai na mensagem; programa é recusado', async () => {
    const api = mockApi();
    await enterRoom();
    const input = screen.getByTestId('chat-file-input');
    const exe = new File([new Uint8Array([0x4d, 0x5a])], 'jogo.exe');
    fireEvent.change(input, { target: { files: [exe] } });
    expect(await screen.findByText(/Programas e scripts não podem/)).toBeTruthy();
    expect(screen.queryByTestId('chat-chip')).toBeNull();
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'foto.png', {
      type: 'image/png',
    });
    fireEvent.change(input, { target: { files: [png] } });
    expect(screen.getByTestId('chat-chip').textContent).toContain('foto.png');
    fireEvent.click(screen.getByTestId('chat-send'));
    await waitFor(() => expect(api.chatSend).toHaveBeenCalled());
    expect(api.chatUploadBegin).toHaveBeenCalledWith('foto.png', 4);
    expect(api.chatUploadChunk).toHaveBeenCalledTimes(1);
    expect(api.chatUploadEnd).toHaveBeenCalledWith('abcd0000abcd0000');
    expect((api.chatSend as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({
      text: '',
      files: ['f1f1f1f1f1f1f1f1'],
    });
  });

  it('falhou: mostra o motivo e deixa tentar de novo', async () => {
    const api = mockApi({
      chatSend: vi
        .fn()
        .mockResolvedValue({ ok: true, data: { ok: false, message: 'Reconectando' } }),
    });
    await enterRoom();
    fireEvent.change(screen.getByTestId('chat-input'), { target: { value: 'oi' } });
    fireEvent.keyDown(screen.getByTestId('chat-input'), { key: 'Enter' });
    expect(await screen.findByText('Reconectando')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(api.chatSend).toHaveBeenCalledTimes(2));
  });

  it('imagem aparece no chat (abre grande) e arquivo comum tem "Salvar"', async () => {
    const api = mockApi();
    await enterRoom();
    act(() =>
      pushChat({
        kind: 'reset',
        messages: [
          chatMsg({
            text: '',
            files: [
              {
                id: 'f1f1f1f1f1f1f1f1',
                name: 'foto.png',
                size: 4,
                kind: 'image',
                mime: 'image/png',
              },
              { id: 'f2f2f2f2f2f2f2f2', name: 'notas.pdf', size: 2048, kind: 'file', mime: '' },
            ],
          }),
        ],
      }),
    );
    const img = await screen.findByTestId('chat-image');
    expect(img.querySelector('img')?.getAttribute('src')).toBe(
      'app://twisted-fate/chat/f1f1f1f1f1f1f1f1',
    );
    fireEvent.click(img);
    expect(screen.getByTestId('chat-viewer-img')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('chat-file').textContent).toContain('2 KB');
    fireEvent.click(screen.getByTestId('chat-file-save'));
    await waitFor(() => expect(api.chatSave).toHaveBeenCalledWith('f2f2f2f2f2f2f2f2'));
    expect((await screen.findByTestId('small-toast')).textContent).toBe(
      'Salvo em Downloads: foto.png',
    );
  });

  it('"digitando…" e mensagem apagada', async () => {
    mockApi();
    await enterRoom();
    act(() => pushChat({ kind: 'typing', from: 'bbbbbbbb' }));
    expect(screen.getByTestId('chat-typing').textContent).toContain('Lucas está digitando…');
    act(() => pushChat({ kind: 'upsert', message: chatMsg({ deleted: true, text: '' }) }));
    expect(screen.getByText('Mensagem apagada')).toBeTruthy();
    expect(screen.getByTestId('chat-typing').textContent).toBe('');
  });

  it('sinal de conexão ao lado de cada pessoa (menos o dono)', async () => {
    mockApi();
    render(<App />);
    await screen.findByTestId('right-panel');
    act(() =>
      pushSnapshot({
        ...roomNoKnocks,
        discovered: [
          {
            key: 'mine',
            name: 'Sala do Alice',
            ownerName: 'Alice',
            count: 2,
            max: 5,
            host: '26.1.2.3',
            port: 47800,
            mine: true,
          },
        ],
        room: {
          ...roomNoKnocks.room!,
          members: roomNoKnocks.room!.members.map((m) => (m.isOwner ? m : { ...m, rtt: 240 })),
        },
      }),
    );
    const sig = await screen.findByTestId('signal-Lucas');
    expect(sig.dataset.level).toBe('1');
    expect(sig.getAttribute('title')).toBe('Conexão ruim · 240 ms até o dono da sala');
    expect(screen.queryByTestId('signal-Alice')).toBeNull();
  });
});

describe('0.5.0: Minhas fotos e nome da minha sala', () => {
  const photo = (i: number) => ({
    hash: String(i).repeat(32).slice(0, 32),
    ext: 'png' as const,
    crop: { x: 0, y: 0, zoom: 1 + i / 10 },
  });

  it('guardar vem marcado ao escolher uma foto; nome da sala salva', async () => {
    const api = mockApi();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:x' });
    render(<App />);
    fireEvent.click(await screen.findByTestId('open-profile'));
    const editor = screen.getByTestId('profile-editor');
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1]);
    const file = new File([gif], 'g.gif', { type: 'image/gif' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => gif.buffer });
    fireEvent.change(within(editor).getByTestId('avatar-file'), { target: { files: [file] } });
    const keep = await within(editor).findByTestId('keep-photo');
    expect((within(keep).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    fireEvent.change(within(editor).getByTestId('room-name-default'), {
      target: { value: 'Cinema do Alice' },
    });
    fireEvent.click(within(editor).getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(api.setAvatar).toHaveBeenCalled());
    expect((api.setAvatar as ReturnType<typeof vi.fn>).mock.calls[0]![2]).toBe(true);
    expect(api.setRoomName).toHaveBeenCalledWith('Cinema do Alice');
  });

  it('coleção: clicar usa (com o recorte guardado), X tira, cheia avisa', async () => {
    const photos = Array.from({ length: 12 }, (_, i) => photo(i + 1));
    const data = settingsSchema.parse({
      displayName: 'Alice',
      avatar: photos[0],
      myPhotos: photos,
    });
    const api = mockApi({
      getSettings: vi.fn().mockResolvedValue({ ok: true, data }),
      choosePhoto: vi.fn().mockResolvedValue({ ok: true, data }),
      forgetPhoto: vi.fn().mockResolvedValue({ ok: true, data }),
    });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:x' });
    render(<App />);
    fireEvent.click(await screen.findByTestId('open-profile'));
    const grid = await screen.findByTestId('my-photos');
    expect(grid.textContent).toContain('12/12');
    const items = within(grid).getAllByTestId('my-photo');
    expect(items[0]!.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(items[2]!);
    expect(api.choosePhoto).toHaveBeenCalledWith(photos[2]!.hash);
    expect(await screen.findByText('Salvo.')).toBeTruthy();
    fireEvent.click(within(grid).getAllByTestId('my-photo-forget')[5]!);
    expect(api.forgetPhoto).toHaveBeenCalledWith(photos[5]!.hash);
    const editor = screen.getByTestId('profile-editor');
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1]);
    const file = new File([gif], 'g.gif', { type: 'image/gif' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => gif.buffer });
    fireEvent.change(within(editor).getByTestId('avatar-file'), { target: { files: [file] } });
    expect(await within(editor).findByText(/Minhas fotos está cheia \(12\)/)).toBeTruthy();
    expect(
      (within(editor).getByTestId('keep-photo').querySelector('input') as HTMLInputElement)
        .disabled,
    ).toBe(true);
  });
});

describe('0.5.1: novidades em estilo curto e impessoal (D-198)', () => {
  it('versões revisadas: frases curtas, sem quem pediu', async () => {
    const { novidadesDe } = await import('./novidades');
    for (const v of ['0.4.18', '0.5.0', '0.5.1', '0.5.2', '0.5.3', '0.5.4', '0.5.5', '0.6.0']) {
      const notes = novidadesDe(v);
      expect(notes.length).toBeGreaterThan(0);
      for (const n of notes) {
        expect(n.length, n).toBeLessThanOrEqual(130);
        expect(n, n).not.toMatch(/Beto|Alice|pedido|ideia d/i);
      }
    }
  });
});

describe('0.5.2: som de mensagem também com o chat aberto', () => {
  beforeEach(() => {
    useAppStore.setState({
      chat: EMPTY_CHAT,
      rightPanel: { open: true, tab: 'rede' },
      toast: null,
    });
  });

  it('chat aberto e app na frente: toca para mensagem dos outros, não para a minha, sem não lida', async () => {
    mockApi();
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const played = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    render(<App />);
    await screen.findByTestId('right-panel');
    act(() => pushSnapshot(roomNoKnocks));
    await screen.findByTestId('chat-panel');
    played.mockClear();
    act(() => pushChat({ kind: 'upsert', message: chatMsg({ id: 'm0000000000000011' }) }));
    const srcs = () => played.mock.contexts.map((c) => (c as HTMLMediaElement).src);
    expect(srcs().some((x) => x.includes('mensagem'))).toBe(true);
    expect(useAppStore.getState().chat.unread).toBe(0);
    played.mockClear();
    act(() =>
      pushChat({
        kind: 'upsert',
        message: chatMsg({ id: 'm0000000000000012', from: 'aaaaaaaa', name: 'Alice' }),
      }),
    );
    expect(srcs().some((x) => x.includes('mensagem'))).toBe(false);
    played.mockRestore();
    focus.mockRestore();
  });
});

describe('0.5.3: Tela separada', () => {
  const withSharing = (): NetSnapshot => ({
    ...ownerRoom,
    knocks: [],
    room: {
      ...ownerRoom.room!,
      members: ownerRoom.room!.members.map((m) =>
        m.name === 'Lucas' ? { ...m, sharing: true, shareLabel: 'Tela 1' } : m,
      ),
    },
  });
  function fakeWindow() {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    const handlers: Record<string, () => void> = {};
    const w = {
      document: doc,
      closed: false,
      focus: vi.fn(),
      close: vi.fn(() => {
        w.closed = true;
      }),
      addEventListener: vi.fn((ev: string, fn: () => void) => {
        handlers[ev] = fn;
      }),
      removeEventListener: vi.fn(),
      fire: (ev: string) => handlers[ev]?.(),
    };
    return w;
  }
  const lucasCard = () =>
    screen.getAllByTestId('member-card').find((c) => c.getAttribute('aria-label') === 'Lucas')!;

  beforeEach(() => {
    useAppStore.setState({ separateIds: [], separateWins: {}, floatId: null, floatWin: null });
  });

  it('abre pelo menu da tela numa janela própria; menu dentro dela; "Voltar para o app" traz para a mesa', async () => {
    mockApi();
    const w = fakeWindow();
    const open = vi.spyOn(window, 'open').mockReturnValue(w as unknown as Window);
    render(<App />);
    act(() => pushSnapshot(withSharing()));
    fireEvent.click(within(lucasCard()).getByRole('button', { name: 'Assistir' }));
    const video = await within(lucasCard()).findByTestId('stream-video');
    fireEvent.contextMenu(video, { clientX: 50, clientY: 50 });
    fireEvent.click(screen.getByTestId('menu-separate'));
    expect(open).toHaveBeenCalledWith('about:blank', 'tf-sep-bbbbbbbb');
    expect(w.document.title).toBe('Lucas — Trickster');
    await waitFor(() => expect(lucasCard().dataset.face).toBe('carta'));
    expect(within(lucasCard()).getByTestId('badge-watching').textContent).toContain('assistindo');
    const sep = await within(w.document.body).findByTestId('separate-window');
    expect(sep.textContent).toContain('Lucas');
    // Botão direito dentro da janela: o menu aparece nela (não na janela principal).
    fireEvent.contextMenu(within(sep).getByTestId('stream-video'), { clientX: 20, clientY: 20 });
    const menu = within(w.document.body).getByTestId('stream-menu');
    expect(within(menu).getByTestId('menu-float')).toBeTruthy();
    expect(within(menu).queryByTestId('menu-separate')).toBeNull();
    fireEvent.click(within(menu).getByTestId('menu-back'));
    expect(w.close).toHaveBeenCalled();
    await waitFor(() => expect(lucasCard().dataset.face).toBe('tela'));
    expect(useAppStore.getState().rtc.watching).toHaveLength(1);
    open.mockRestore();
  });

  it('pela carta em pé (sem assistir); fechar a janela pelo X do Windows volta para a mesa', async () => {
    mockApi();
    const w = fakeWindow();
    const open = vi.spyOn(window, 'open').mockReturnValue(w as unknown as Window);
    render(<App />);
    act(() => pushSnapshot(withSharing()));
    fireEvent.contextMenu(lucasCard(), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByTestId('menu-separate-card'));
    await within(w.document.body).findByTestId('separate-window');
    expect(useAppStore.getState().rtc.watching).toHaveLength(1);
    act(() => w.fire('pagehide'));
    await waitFor(() => expect(lucasCard().dataset.face).toBe('tela'));
    expect(useAppStore.getState().separateIds).toEqual([]);
    open.mockRestore();
  });

  it('uma transmissão fica num lugar só: da separada para a flutuante e de volta', async () => {
    mockApi();
    const sepWin = fakeWindow();
    const floatWin = fakeWindow();
    const open = vi
      .spyOn(window, 'open')
      .mockImplementation(
        (_u, name) => (name === 'tf-float' ? floatWin : sepWin) as unknown as Window,
      );
    render(<App />);
    act(() => pushSnapshot(withSharing()));
    fireEvent.contextMenu(lucasCard(), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByTestId('menu-separate-card'));
    const sep = await within(sepWin.document.body).findByTestId('separate-window');
    fireEvent.contextMenu(within(sep).getByTestId('stream-video'), { clientX: 20, clientY: 20 });
    fireEvent.click(within(sepWin.document.body).getByTestId('menu-float'));
    expect(sepWin.close).toHaveBeenCalled();
    await waitFor(() => expect(useAppStore.getState().floatId).toBe('bbbbbbbb'));
    expect(useAppStore.getState().separateIds).toEqual([]);
    // Pela carta: "Tela separada" tira da flutuante.
    fireEvent.contextMenu(lucasCard(), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByTestId('menu-separate-card'));
    expect(floatWin.close).toHaveBeenCalled();
    expect(useAppStore.getState().floatId).toBeNull();
    expect(useAppStore.getState().separateIds).toEqual(['bbbbbbbb']);
    open.mockRestore();
  });
});

describe('0.5.4: Ajustes → Visual (animações)', () => {
  it('desligar vale na hora, fica guardado neste PC e liga de novo', () => {
    mockApi();
    render(<App />);
    act(() => useAppStore.getState().openSettings('visual'));
    expect(screen.getByTestId('anim-on').className).toContain('on');
    fireEvent.click(screen.getByTestId('anim-off'));
    expect(document.documentElement.classList.contains('no-motion')).toBe(true);
    expect(useAppStore.getState().animations).toBe(false);
    expect(JSON.parse(window.localStorage.getItem('tf.visual')!)).toEqual({ animations: false });
    expect(screen.getByTestId('anim-off').className).toContain('on');
    fireEvent.click(screen.getByTestId('anim-on'));
    expect(document.documentElement.classList.contains('no-motion')).toBe(false);
    expect(JSON.parse(window.localStorage.getItem('tf.visual')!)).toEqual({ animations: true });
  });
  it('cartas pequenas também são lembradas pela mesa (para viajarem com giro)', () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot(ownerRoom));
    for (const c of screen.getAllByTestId('member-card')) {
      expect(c.getAttribute('data-seat-id')).toBeTruthy();
    }
  });
});

describe('0.5.5: lista completa para transmitir', () => {
  const chrome = { id: 'window:1:0', name: 'Chrome', kind: 'window' as const, thumbnail: '' };
  const tela = { id: 'screen:0:0', name: 'Tela 1', kind: 'screen' as const, thumbnail: '' };
  const discordMin = {
    id: 'min:7',
    name: 'Discord',
    kind: 'window' as const,
    thumbnail: '',
    minimized: true,
  };

  it('a lista se atualiza sozinha e a minimizada aparece com o selo; transmitir mostra "Abrindo…"', async () => {
    let calls = 0;
    let release: (v: { ok: true; data: { ok: boolean } }) => void = () => {};
    const api = mockApi({
      listShareSources: vi.fn(() => {
        calls += 1;
        return Promise.resolve({
          ok: true as const,
          data: calls === 1 ? [tela, chrome] : [tela, chrome, discordMin],
        });
      }),
      chooseShareSource: vi.fn(
        () =>
          new Promise<{ ok: true; data: { ok: boolean } }>((r) => {
            release = r;
          }),
      ),
    });
    render(<App />);
    act(() => pushSnapshot({ ...ownerRoom, knocks: [] }));
    fireEvent.click(screen.getByTestId('btn-share'));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Chrome');
    expect(within(dialog).queryByTestId('picker-minimized')).toBeNull();
    expect(dialog.textContent).toContain('Programas minimizados também aparecem');
    const badge = await within(dialog).findByTestId('picker-minimized', {}, { timeout: 3_500 });
    expect(badge.textContent).toBe('minimizada');
    fireEvent.click(badge.closest('button')!);
    fireEvent.click(within(dialog).getByRole('button', { name: /Transmitir/ }));
    await waitFor(() => expect(api.chooseShareSource).toHaveBeenCalledWith('min:7'));
    expect(within(dialog).getByRole('button', { name: /Abrindo/ })).toBeTruthy();
    await act(async () => {
      release({ ok: true, data: { ok: false } });
    });
  });

  it('a escolha continua depois de atualizar (minimizada que abriu troca de id)', () => {
    expect(keepChoice(discordMin, [tela, discordMin])).toBe(discordMin);
    const opened = { ...discordMin, id: 'window:7:0', minimized: undefined };
    expect(keepChoice(discordMin, [tela, opened])).toBe(opened);
    expect(keepChoice(chrome, [tela])).toBeNull();
    expect(keepChoice(null, [tela])).toBeNull();
  });

  it('minimizou a janela que transmito: aviso no canto e na faixa; voltou: some', async () => {
    mockApi();
    render(<App />);
    act(() => pushSnapshot({ ...ownerRoom, knocks: [] }));
    const t1 = { addEventListener() {}, contentHint: '', stop: vi.fn(), kind: 'video' };
    const stream = { getVideoTracks: () => [t1], getTracks: () => [t1] };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: vi.fn().mockResolvedValue(stream) },
    });
    await act(async () => {
      await useAppStore.getState().startShare('window:1:0', 'Chrome');
    });
    act(() => pushShareWin({ minimized: true, name: 'Chrome' }));
    expect(screen.getByTestId('share-minimized').textContent).toContain('imagem parada');
    expect(document.body.textContent).toContain('Você minimizou "Chrome"');
    act(() => pushShareWin({ minimized: false, name: 'Chrome' }));
    expect(screen.queryByTestId('share-minimized')).toBeNull();
    // Sem transmitir, o aviso não aparece.
    fireEvent.click(screen.getByTestId('btn-stop-share-strip'));
    await waitFor(() => expect(screen.queryByTestId('mesa-strip')).toBeNull());
    act(() => pushShareWin({ minimized: true, name: 'Chrome' }));
    expect(useAppStore.getState().shareMinimized).toBeNull();
  });
});

describe('Etapa 6: controle remoto', () => {
  /** Conexão WebRTC de mentira com canais de dados (para quem me assiste). */
  class FakeChannel {
    readyState = 'open';
    sent: string[] = [];
    onmessage: ((e: { data: string }) => void) | null = null;
    constructor(
      readonly label: string,
      readonly opts: RTCDataChannelInit,
    ) {}
    send(d: string) {
      this.sent.push(d);
    }
  }
  const channels: FakeChannel[] = [];
  class FakePc {
    onicecandidate = null;
    ontrack = null;
    onconnectionstatechange = null;
    connectionState = 'new';
    remoteDescription = null;
    addTransceiver() {
      return { setCodecPreferences() {} };
    }
    createDataChannel(label: string, opts: RTCDataChannelInit) {
      const c = new FakeChannel(label, opts);
      channels.push(c);
      return c;
    }
    getSenders() {
      return [];
    }
    async createOffer() {
      return { type: 'offer', sdp: 'OFFER' };
    }
    async createAnswer() {
      return { type: 'answer', sdp: 'ANSWER' };
    }
    async setLocalDescription() {}
    async setRemoteDescription() {}
    async addIceCandidate() {}
    close() {}
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    channels.length = 0;
  });
  const startMyShare = async (id = 'screen:1:0') => {
    const t1 = { addEventListener() {}, contentHint: '', stop: vi.fn(), kind: 'video' };
    const stream = { getVideoTracks: () => [t1], getTracks: () => [t1] };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getDisplayMedia: vi.fn().mockResolvedValue(stream) },
    });
    await act(async () => {
      await useAppStore.getState().startShare(id, 'Tela 1');
    });
  };
  const LUCAS = 'bbbbbbbb';
  const signals = (api: TricksterApi) =>
    (api.sendSignal as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[1] as SignalData);

  it('quem transmite: pedido → aviso de jogos → aceitar libera no processo principal e avisa a sala', async () => {
    vi.stubGlobal('RTCPeerConnection', FakePc);
    window.localStorage.removeItem('tf.controleAviso');
    let pushSignal: (from: string, data: SignalData) => void = () => {};
    const api = mockApi({
      onSignal: vi.fn((l: (from: string, data: SignalData) => void) => {
        pushSignal = l;
        return () => {};
      }),
    });
    render(<App />);
    act(() => pushSnapshot({ ...ownerRoom, knocks: [] }));
    await startMyShare();
    // Lucas começa a assistir (cria a conexão com os canais de controle).
    await act(async () => {
      pushSignal(LUCAS, { kind: 'watch', session: 'abcdef0123456789' });
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(channels.map((c) => [c.label, c.opts.id, c.opts.ordered])).toEqual([
      ['tf-ctl', 0, true],
      ['tf-ptr', 1, false],
    ]);
    act(() => pushSignal(LUCAS, { kind: 'ctl-request', mouse: true, keyboard: true }));
    await screen.findByTestId('control-ask');
    expect(screen.getByRole('dialog').textContent).toContain('Lucas quer controlar sua tela');
    expect(screen.getByTestId('ctl-warn').textContent).toMatch(/anti-cheat/);
    fireEvent.click(screen.getByTestId('ctl-keyboard')); // só o mouse
    // "Aceitar" só vale depois de 1 s (ninguém aceita sem querer).
    expect((screen.getByTestId('ctl-accept') as HTMLButtonElement).disabled).toBe(true);
    await waitFor(
      () => expect((screen.getByTestId('ctl-accept') as HTMLButtonElement).disabled).toBe(false),
      { timeout: 2_000 },
    );
    fireEvent.click(screen.getByTestId('ctl-accept'));
    await waitFor(() =>
      expect(api.controlGrant).toHaveBeenCalledWith({
        controllerId: LUCAS,
        name: 'Lucas',
        mouse: true,
        keyboard: false,
      }),
    );
    await waitFor(() =>
      expect(signals(api)).toContainEqual({
        kind: 'ctl-answer',
        accept: true,
        mouse: true,
        keyboard: false,
      }),
    );
    expect(window.localStorage.getItem('tf.controleAviso')).toBe('1');
    // O processo principal confirma: a sala fica sabendo quem controla.
    act(() =>
      pushCtlState({
        active: true,
        controllerId: LUCAS,
        name: 'Lucas',
        mouse: true,
        keyboard: false,
        paused: false,
      }),
    );
    expect(api.setShareState).toHaveBeenLastCalledWith(true, 'Tela 1', {
      screen: true,
      controller: LUCAS,
    });
    // Entrada que chega pelo canal vai (validada, em lote) para o processo principal.
    act(() => {
      channels[1]!.onmessage?.({ data: JSON.stringify({ t: 'm', x: 0.5, y: 0.25, s: 1 }) });
      channels[0]!.onmessage?.({ data: JSON.stringify({ t: 'k', c: 'Key A', d: true }) }); // inválida
      channels[0]!.onmessage?.({
        data: JSON.stringify({ t: 'b', b: 0, d: true, x: 0.5, y: 0.25 }),
      });
    });
    await waitFor(() =>
      expect(api.controlInput).toHaveBeenCalledWith(LUCAS, [
        { t: 'm', x: 0.5, y: 0.25, s: 1 },
        { t: 'b', b: 0, d: true, x: 0.5, y: 0.25 },
      ]),
    );
    act(() => pushCtlCursor({ x: 0.5, y: 0.25 }));
    expect(useAppStore.getState().controlCursor).toEqual({ x: 0.5, y: 0.25 });
    // Pausa (o dono mexeu) vai para quem controla pelo canal.
    act(() =>
      pushCtlState({
        active: true,
        controllerId: LUCAS,
        name: 'Lucas',
        mouse: true,
        keyboard: false,
        paused: true,
      }),
    );
    expect(channels[0]!.sent.at(-1)).toBe(JSON.stringify({ t: 'st', paused: true }));
    // Emergência: avisa quem controlava, a sala e mostra o aviso.
    act(() =>
      pushCtlState({
        active: false,
        controllerId: null,
        name: '',
        mouse: false,
        keyboard: false,
        paused: false,
        reason: 'emergency',
      }),
    );
    expect(signals(api)).toContainEqual({ kind: 'ctl-end', reason: 'emergency' });
    expect(api.setShareState).toHaveBeenLastCalledWith(true, 'Tela 1', {
      screen: true,
      controller: null,
    });
    expect(document.body.textContent).toContain('atalho de emergência');
  });

  it('quem transmite: recusa, 10 s sem novo pedido, ocupado e janela (não a tela inteira)', async () => {
    vi.stubGlobal('RTCPeerConnection', FakePc);
    let pushSignal: (from: string, data: SignalData) => void = () => {};
    const api = mockApi({
      onSignal: vi.fn((l: (from: string, data: SignalData) => void) => {
        pushSignal = l;
        return () => {};
      }),
    });
    render(<App />);
    act(() => pushSnapshot({ ...ownerRoom, knocks: [] }));
    await startMyShare('window:1:0');
    await act(async () => {
      pushSignal(LUCAS, { kind: 'watch', session: 'abcdef0123456789' });
      await new Promise((r) => setTimeout(r, 10));
    });
    act(() => pushSignal(LUCAS, { kind: 'ctl-request', mouse: true, keyboard: true }));
    expect(screen.queryByTestId('control-ask')).toBeNull();
    expect(signals(api).at(-1)).toMatchObject({
      kind: 'ctl-answer',
      accept: false,
      notScreen: true,
    });
    // Agora a tela inteira.
    await act(async () => {
      await useAppStore.getState().switchShare('screen:1:0', 'Tela 1');
    });
    act(() => pushSignal(LUCAS, { kind: 'ctl-request', mouse: true, keyboard: true }));
    fireEvent.click(await screen.findByTestId('ctl-refuse'));
    expect(signals(api).at(-1)).toMatchObject({ kind: 'ctl-answer', accept: false });
    act(() => pushSignal(LUCAS, { kind: 'ctl-request', mouse: true, keyboard: true }));
    expect(screen.queryByTestId('control-ask')).toBeNull(); // dentro dos 10 s
    expect(api.controlGrant).not.toHaveBeenCalled();
  });

  it('quem controla: pedir pelo Menu da tela → liberado → etiqueta "Controlando"; dono retomou → some', async () => {
    let pushSignal: (from: string, data: SignalData) => void = () => {};
    const api = mockApi({
      onSignal: vi.fn((l: (from: string, data: SignalData) => void) => {
        pushSignal = l;
        return () => {};
      }),
    });
    render(<App />);
    const lucasSharing = (extra: Partial<RoomMemberView>): NetSnapshot => ({
      ...ownerRoom,
      knocks: [],
      room: {
        ...ownerRoom.room!,
        members: ownerRoom.room!.members.map((m) =>
          m.name === 'Lucas' ? { ...m, sharing: true, shareLabel: 'Tela 1', ...extra } : m,
        ),
      },
    });
    act(() => pushSnapshot(lucasSharing({ shareScreen: true })));
    act(() => useAppStore.getState().watch(LUCAS));
    const video = await screen.findByTestId('stream-video');
    fireEvent.wheel(video, { deltaY: -100 });
    expect(video.dataset.zoom).toBe('115');
    fireEvent.contextMenu(video, { clientX: 20, clientY: 20 });
    fireEvent.click(await screen.findByTestId('menu-request-control'));
    await waitFor(() =>
      expect(signals(api)).toContainEqual({ kind: 'ctl-request', mouse: true, keyboard: true }),
    );
    fireEvent.contextMenu(video, { clientX: 20, clientY: 20 });
    expect(screen.getByTestId('menu-request-control').textContent).toContain('Pedido enviado');
    fireEvent.keyDown(window, { key: 'Escape' });
    act(() => pushSignal(LUCAS, { kind: 'ctl-answer', accept: true, mouse: true, keyboard: true }));
    expect((await screen.findByTestId('control-label')).textContent).toContain('Controlando');
    expect(video.dataset.zoom).toBe('100');
    expect(video.querySelector<HTMLElement>('.zoom-layer')?.style.transform).toBe('');
    expect(api.controlLocal).toHaveBeenLastCalledWith(true);
    // Pausado pelo dono (aviso pelo canal de dados não existe aqui: direto no estado).
    act(() =>
      useAppStore.setState({
        controlOut: {
          [LUCAS]: { ...useAppStore.getState().controlOut[LUCAS]!, paused: true },
        },
      }),
    );
    expect(screen.getByTestId('control-label').textContent).toContain('Lucas está usando o PC');
    act(() => pushSignal(LUCAS, { kind: 'ctl-end', reason: 'owner' }));
    expect(screen.queryByTestId('control-label')).toBeNull();
    expect(api.controlLocal).toHaveBeenLastCalledWith(false);
    expect(document.body.textContent).toContain('Lucas retomou o controle');
    // Outra pessoa controlando: selo, e não dá para pedir.
    act(() => pushSnapshot(lucasSharing({ shareScreen: true, controlledBy: 'cccccccc' })));
    expect(screen.queryByTestId('control-by')).toBeNull(); // 'cccccccc' não está na sala
    // Janela (não a tela inteira): sem "Pedir controle".
    act(() => pushSnapshot(lucasSharing({})));
    fireEvent.contextMenu(video, { clientX: 20, clientY: 20 });
    expect(screen.queryByTestId('menu-request-control')).toBeNull();
  });

  it('quem controla: recusado → aviso e espera 10 s para pedir de novo', async () => {
    let pushSignal: (from: string, data: SignalData) => void = () => {};
    const api = mockApi({
      onSignal: vi.fn((l: (from: string, data: SignalData) => void) => {
        pushSignal = l;
        return () => {};
      }),
    });
    render(<App />);
    act(() => useAppStore.getState().requestControl(LUCAS));
    act(() =>
      pushSignal(LUCAS, { kind: 'ctl-answer', accept: false, mouse: false, keyboard: false }),
    );
    expect(useAppStore.getState().controlOut[LUCAS]).toBeUndefined();
    act(() => useAppStore.getState().requestControl(LUCAS));
    expect(useAppStore.getState().controlOut[LUCAS]).toBeUndefined();
    expect(document.body.textContent).toContain('Espere um pouco');
    expect(signals(api).filter((d) => d.kind === 'ctl-request')).toHaveLength(1);
  });

  it('dois controlando um ao outro: cada fim vai para o lado certo', () => {
    let pushSignal: (from: string, data: SignalData) => void = () => {};
    mockApi({
      onSignal: vi.fn((l: (from: string, data: SignalData) => void) => {
        pushSignal = l;
        return () => {};
      }),
    });
    render(<App />);
    act(() => useAppStore.getState().requestControl('dddddddd'));
    act(() =>
      pushSignal('dddddddd', { kind: 'ctl-answer', accept: true, mouse: true, keyboard: true }),
    );
    expect(useAppStore.getState().controlOut.dddddddd?.state).toBe('active');
    // Dois controlando um ao outro: "Soltar" do outro não derruba o MEU controle sobre ele.
    act(() => pushSignal('dddddddd', { kind: 'ctl-end', reason: 'controller' }));
    expect(useAppStore.getState().controlOut.dddddddd?.state).toBe('active');
    act(() => pushSignal('dddddddd', { kind: 'ctl-end', reason: 'owner' }));
    expect(useAppStore.getState().controlOut.dddddddd).toBeUndefined();
  });
});

describe('Etapa 6: a tela da transmissão manda mouse e teclado (quem controla)', () => {
  const makeControl = (state: StreamControl['state']) => ({
    state,
    paused: false,
    canRequest: true,
    byName: null,
    request: vi.fn(),
    release: vi.fn(),
    send: vi.fn(),
  });
  const rect = { left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0 };

  it('clique, tecla, rodinha e movimento viram eventos 0–1; Alt+F4 e Win não vão', async () => {
    mockApi();
    const c = makeControl('active');
    render(
      <StreamView
        title="Tela de Lucas"
        person="Lucas"
        stream={null}
        status="live"
        stats={null}
        compact
        onClose={() => {}}
        control={c}
      />,
    );
    const video = screen.getByTestId('stream-video');
    vi.spyOn(video, 'getBoundingClientRect').mockReturnValue(rect as DOMRect);
    expect(video.getAttribute('data-controlling')).toBe('sim');
    fireEvent.pointerDown(video, { clientX: 50, clientY: 25, button: 0, pointerId: 1 });
    fireEvent.pointerUp(video, { clientX: 50, clientY: 25, button: 0, pointerId: 1 });
    expect(c.send).toHaveBeenNthCalledWith(1, { t: 'b', b: 0, d: true, x: 0.25, y: 0.25 }, false);
    expect(c.send).toHaveBeenNthCalledWith(2, { t: 'b', b: 0, d: false, x: 0.25, y: 0.25 }, false);
    fireEvent.keyDown(video, { code: 'KeyA', key: 'a' });
    fireEvent.keyUp(video, { code: 'KeyA', key: 'a' });
    fireEvent.keyDown(video, { code: 'F4', key: 'F4', altKey: true });
    fireEvent.keyDown(video, { code: 'MetaLeft', key: 'Meta' });
    fireEvent.keyDown(video, { code: 'Escape', key: 'Escape' });
    const keys = c.send.mock.calls.filter(([e]) => e.t === 'k').map(([e]) => [e.c, e.d]);
    expect(keys).toEqual([
      ['KeyA', true],
      ['KeyA', false],
      ['Escape', true],
    ]);
    fireEvent.wheel(video, { deltaY: 100, deltaMode: 0 });
    expect(c.send).toHaveBeenLastCalledWith({ t: 'w', dx: 0, dy: -120 }, false);
    fireEvent.pointerMove(video, { clientX: 200, clientY: 100, pointerId: 1 });
    await waitFor(() =>
      expect(c.send).toHaveBeenLastCalledWith({ t: 'm', x: 1, y: 1, s: 0 }, true),
    );
    // Sem menu e sem tela cheia enquanto controla.
    fireEvent.contextMenu(video, { clientX: 10, clientY: 10 });
    expect(screen.queryByTestId('stream-menu')).toBeNull();
    // Saiu da imagem com a tecla apertada: solta lá também.
    fireEvent.keyDown(video, { code: 'ShiftLeft', key: 'Shift' });
    fireEvent.pointerDown(video, { clientX: 100, clientY: 50, button: 0, pointerId: 2 });
    fireEvent.blur(video);
    expect(c.send).toHaveBeenCalledWith({ t: 'k', c: 'ShiftLeft', d: false }, false);
    // O botão que estava apertado também é solto (no último ponto).
    expect(c.send).toHaveBeenLastCalledWith({ t: 'b', b: 0, d: false, x: 0.5, y: 0.5 }, false);
    fireEvent.click(screen.getByTestId('btn-release-control'));
    expect(c.release).toHaveBeenCalled();
  });
});

describe('Etapa 6: mouse em cima da imagem → 0–1', () => {
  it('imagem com faixas pretas: clique na faixa não vale; movimento gruda na borda', () => {
    const r = { left: 0, top: 0, width: 400, height: 300 };
    // vídeo 16:9 numa caixa 4:3 → faixas em cima e embaixo (imagem com 225 de altura).
    expect(normalizedPoint(200, 150, r, 1920, 1080, false)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalizedPoint(200, 10, r, 1920, 1080, false)).toBeNull();
    expect(normalizedPoint(200, 10, r, 1920, 1080, true)).toEqual({ x: 0.5, y: 0 });
    expect(normalizedPoint(0, 0, { ...r, width: 0 }, 0, 0, true)).toBeNull();
  });
  it('rodinha em unidades do Windows; teclas que não vão', () => {
    expect(wheelUnits(100, 0, 0)).toEqual({ dx: 0, dy: -120 });
    expect(wheelUnits(-3, 0, 1)).toEqual({ dx: 0, dy: 120 });
    expect(wheelUnits(0, 5000, 0)).toEqual({ dx: 1200, dy: 0 });
    expect(forwardKey('KeyA', false)).toBe(true);
    expect(forwardKey('F4', false)).toBe(true);
    expect(forwardKey('F4', true)).toBe(false);
    expect(forwardKey('MetaRight', false)).toBe(false);
    expect(forwardKey('Pause', false)).toBe(false);
    expect(forwardKey('', false)).toBe(false);
  });
});
