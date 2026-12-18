import { describe, expect, it, vi } from 'vitest';
import {
  IPC_CHANNELS,
  PROTOCOL_VERSION,
  settingsSchema,
  type AppInfo,
  type AudioAppsState,
  type NetSnapshot,
} from '@tf/protocol';
import { registerIpcHandlers, type IpcHandlers, type IpcMainLike } from './ipc';
import { APP_ORIGIN } from './security';

type Listener = Parameters<IpcMainLike['handle']>[1];

function fakeIpc() {
  const listeners = new Map<string, Listener>();
  const ipc: IpcMainLike = { handle: (ch, l) => void listeners.set(ch, l) };
  const call = (channel: string, url: string, ...args: unknown[]) => {
    const l = listeners.get(channel);
    if (!l) throw new Error(`sem handler: ${channel}`);
    return l({ senderFrame: { url } }, ...args);
  };
  return { ipc, listeners, call };
}

const info: AppInfo = {
  name: 'Trickster',
  version: '0.1.0',
  protocolVersion: PROTOCOL_VERSION,
  electron: '45',
  chrome: '1',
  node: '24',
  platform: 'win32',
  arch: 'x64',
  profile: 'principal',
  canUninstall: false,
};

const noAudio: AudioAppsState = {
  available: false,
  enabled: true,
  active: false,
  apps: [],
  problem: null,
};
const emptySnap: NetSnapshot = {
  network: { ip: null },
  discovered: [],
  people: [],
  mode: 'idle',
  room: null,
  knocking: null,
  knocks: [],
  notice: null,
};

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const upd = {
  current: '0.4.10',
  available: null,
  phase: 'idle' as const,
  progress: 0,
  error: null,
  notes: null,
};
const trusted = (url: string) => url.startsWith(`${APP_ORIGIN}/`);
const OK_URL = `${APP_ORIGIN}/index.html`;

function setup(overrides: Partial<IpcHandlers> = {}) {
  const f = fakeIpc();
  const handlers: IpcHandlers = {
    'app:get-info': () => info,
    'log:renderer-error': () => undefined,
    'log:renderer-info': () => undefined,
    'settings:get': () => settingsSchema.parse({ displayName: null }),
    'settings:set-name': ({ name }) => settingsSchema.parse({ displayName: name }),
    'profile:set-avatar': () => settingsSchema.parse({ displayName: null }),
    'profile:set-crop': () => settingsSchema.parse({ displayName: null }),
    'profile:clear-avatar': () => settingsSchema.parse({ displayName: null }),
    'net:get-snapshot': () => emptySnap,
    'room:create': () => ({ ok: true }),
    'room:rename': () => ({ ok: true }),
    'room:leave': () => ({ ok: true }),
    'room:knock': () => ({ ok: true }),
    'room:knock-address': () => ({ ok: true }),
    'room:cancel-knock': () => ({ ok: true }),
    'room:answer-knock': () => ({ ok: true }),
    'share:list-sources': () => [],
    'share:choose': () => ({ ok: true }),
    'share:set-state': () => ({ ok: true }),
    'control:grant': () => ({ ok: true }),
    'control:end': () => ({ ok: true }),
    'control:input': () => ({ applied: 0 }),
    'control:overlay': () => ({ ok: true }),
    'control:local': () => ({ ok: true }),
    'rtc:send': () => ({ ok: true }),
    'settings:set-audio': () => settingsSchema.parse({ displayName: null }),
    'room:set-mic': () => ({ ok: true }),
    'audio:set-enabled': () => noAudio,
    'audio:set-app': () => noAudio,
    'audio:get-state': () => noAudio,
    'audio:set-preview': () => noAudio,
    'app:uninstall': () => ({ ok: true }),
    'room:remove-member': () => ({ ok: true }),
    'app:attention': () => undefined,
    'update:get-state': () => upd,
    'update:start': () => upd,
    'update:check': () => upd,
    'update:notes-seen': () => upd,
    'float:move-by': () => undefined,
    'float:resize-by': () => undefined,
    'float:set-opacity': () => undefined,
    'float:set-aspect': () => undefined,
    'profile:use-photo': () => settingsSchema.parse({ displayName: null }),
    'profile:forget-photo': () => settingsSchema.parse({ displayName: null }),
    'settings:set-room-name': () => settingsSchema.parse({ displayName: null }),
    'chat:get': () => ({ messages: [] }),
    'chat:send': () => ({ ok: true }),
    'chat:edit': () => ({ ok: true }),
    'chat:delete': () => ({ ok: true }),
    'chat:react': () => ({ ok: true }),
    'chat:typing': () => undefined,
    'chat:upload-begin': () => ({ ok: true, id: 'abcdef0123456789' }),
    'chat:upload-chunk': () => ({ ok: true }),
    'chat:upload-end': () => ({ ok: false, message: 'x' }),
    'chat:upload-cancel': () => undefined,
    'chat:media': () => ({ ok: false }),
    'chat:save': () => ({ ok: true }),
    'app:open-link': () => ({ ok: true }),
    ...overrides,
  };
  registerIpcHandlers(f.ipc, handlers, trusted, log);
  return f;
}

describe('IPC com lista fechada', () => {
  it('registra exatamente os canais do contrato', () => {
    const f = setup();
    expect([...f.listeners.keys()].sort()).toEqual([...IPC_CHANNELS].sort());
  });

  it('valida mensagens de vídeo (tipo e tamanho)', async () => {
    const f = setup();
    const session = 'abcdef0123456789';
    expect(
      await f.call('rtc:send', OK_URL, { to: 'abcdef01', data: { kind: 'bye', session } }),
    ).toMatchObject({ ok: true });
    expect(
      await f.call('rtc:send', OK_URL, { to: 'abcdef01', data: { kind: 'exec', session } }),
    ).toMatchObject({ ok: false });
    expect(
      await f.call('rtc:send', OK_URL, {
        to: 'abcdef01',
        data: { kind: 'offer', session, sdp: 'x'.repeat(40_000) },
      }),
    ).toMatchObject({ ok: false });
  });

  it('valida pedidos de sala (nome de sala e id de pedido)', async () => {
    const f = setup();
    expect(await f.call('room:rename', OK_URL, { name: '' })).toMatchObject({ ok: false });
    expect(await f.call('room:rename', OK_URL, { name: 'Cinema' })).toMatchObject({ ok: true });
    expect(await f.call('room:answer-knock', OK_URL, { id: '../x', accept: true })).toMatchObject({
      ok: false,
    });
    expect(await f.call('settings:set-name', OK_URL, { name: 'x'.repeat(40) })).toMatchObject({
      ok: false,
    });
  });

  it('responde pedidos válidos da própria interface', async () => {
    const f = setup();
    expect(await f.call('app:get-info', OK_URL)).toEqual({ ok: true, data: info });
  });

  it('recusa origem não confiável', async () => {
    const f = setup();
    for (const url of ['https://example.com/', 'file:///x', '', 'app://outro/']) {
      expect(await f.call('app:get-info', url)).toEqual({
        ok: false,
        error: 'Origem não autorizada',
      });
    }
  });

  it('recusa dados inválidos', async () => {
    const f = setup();
    expect(await f.call('app:get-info', OK_URL, { injetado: true })).toMatchObject({ ok: false });
    expect(await f.call('log:renderer-error', OK_URL, { message: 1 })).toMatchObject({ ok: false });
    expect(
      await f.call('log:renderer-error', OK_URL, { message: 'x', source: 'react' }, 'extra'),
    ).toMatchObject({ ok: false });
  });

  it('erro dentro do handler vira resposta genérica (sem vazar detalhes)', async () => {
    const f = setup({
      'app:get-info': () => {
        throw new Error('segredo interno C:\\Users\\x');
      },
    });
    expect(await f.call('app:get-info', OK_URL)).toEqual({ ok: false, error: 'Erro interno' });
  });

  it('resposta fora do contrato é bloqueada', async () => {
    const f = setup({
      'app:get-info': () => ({ ...info, senha: '123' }) as unknown as AppInfo,
    });
    expect(await f.call('app:get-info', OK_URL)).toEqual({ ok: false, error: 'Erro interno' });
  });

  it('recusa registrar canal fora do contrato', () => {
    const f = fakeIpc();
    const handlers = {
      'app:get-info': () => info,
      'log:renderer-error': () => undefined,
      'log:renderer-info': () => undefined,
      'fs:read': () => 'x',
    } as unknown as IpcHandlers;
    expect(() => registerIpcHandlers(f.ipc, handlers, trusted, log)).toThrow(/fora do contrato/);
  });
});
