import { describe, expect, it } from 'vitest';
import {
  IPC_CHANNELS,
  MAX_ROOM_PARTICIPANTS,
  MAX_SIGNALING_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  RECONNECT_WINDOW_MS,
  OWNER_PRIORITY_PAUSE_MS,
  ipcContract,
  isCompatibleProtocol,
  isIpcChannel,
  parseClientMessage,
  parseServerMessage,
} from './index.js';

describe('constantes das decisões', () => {
  it('batem com docs/DECISIONS.md', () => {
    expect(MAX_ROOM_PARTICIPANTS).toBe(5); // D-017
    expect(RECONNECT_WINDOW_MS).toBe(15_000); // D-048
    expect(OWNER_PRIORITY_PAUSE_MS).toBe(1_500); // D-037
  });
});

describe('parseClientMessage', () => {
  it('aceita hello válido', () => {
    const r = parseClientMessage(
      JSON.stringify({
        type: 'hello',
        protocolVersion: 1,
        appVersion: '0.1.0',
        displayName: 'Alice',
      }),
    );
    expect(r.ok).toBe(true);
  });

  it('aceita ping válido', () => {
    expect(parseClientMessage('{"type":"ping","t":1}').ok).toBe(true);
  });

  it('recusa JSON inválido', () => {
    const r = parseClientMessage('{oi');
    expect(r).toMatchObject({ ok: false, code: 'invalid_message' });
  });

  it('recusa tipo desconhecido', () => {
    expect(parseClientMessage('{"type":"exec","cmd":"rm"}').ok).toBe(false);
  });

  it('recusa campos extras (strict)', () => {
    const r = parseClientMessage('{"type":"ping","t":1,"extra":true}');
    expect(r.ok).toBe(false);
  });

  it('recusa nome vazio, só espaços ou longo demais', () => {
    for (const displayName of ['', '   ', 'x'.repeat(33)]) {
      const r = parseClientMessage(
        JSON.stringify({ type: 'hello', protocolVersion: 1, appVersion: '0.1.0', displayName }),
      );
      expect(r.ok).toBe(false);
    }
  });

  it('recusa nome com caracteres de controle', () => {
    const r = parseClientMessage(
      JSON.stringify({
        type: 'hello',
        protocolVersion: 1,
        appVersion: '0.1.0',
        displayName: 'a\u0007b',
      }),
    );
    expect(r.ok).toBe(false);
  });

  it('recusa mensagem grande demais', () => {
    const big = JSON.stringify({
      type: 'ping',
      t: 1,
      pad: 'x'.repeat(MAX_SIGNALING_MESSAGE_BYTES),
    });
    expect(parseClientMessage(big)).toMatchObject({ ok: false, code: 'message_too_large' });
  });
});

describe('parseServerMessage', () => {
  it('aceita welcome e error', () => {
    expect(
      parseServerMessage(
        JSON.stringify({
          type: 'welcome',
          protocolVersion: 1,
          serverVersion: '0.1.0',
          sessionId: 'abc',
          room: { name: 'Sala do Alice', ownerName: 'Alice', count: 1, max: 5 },
        }),
      ).ok,
    ).toBe(true);
    expect(
      parseServerMessage(JSON.stringify({ type: 'error', code: 'server_error', message: 'x' })).ok,
    ).toBe(true);
  });

  it('recusa código de erro desconhecido', () => {
    expect(
      parseServerMessage(JSON.stringify({ type: 'error', code: 'nope', message: 'x' })).ok,
    ).toBe(false);
  });
});

describe('versão do protocolo', () => {
  it('só aceita a mesma versão', () => {
    expect(isCompatibleProtocol(PROTOCOL_VERSION)).toBe(true);
    expect(isCompatibleProtocol(PROTOCOL_VERSION + 1)).toBe(false);
  });
});

describe('contrato IPC', () => {
  it('lista de canais é fechada', () => {
    expect([...IPC_CHANNELS].sort()).toEqual(
      [
        'app:get-info',
        'log:renderer-error',
        'log:renderer-info',
        'net:get-snapshot',
        'profile:set-avatar',
        'profile:set-crop',
        'profile:clear-avatar',
        'room:answer-knock',
        'room:cancel-knock',
        'room:create',
        'room:knock',
        'room:knock-address',
        'room:leave',
        'room:rename',
        'settings:get',
        'settings:set-name',
        'share:list-sources',
        'share:choose',
        'share:set-state',
        'control:grant',
        'control:end',
        'control:input',
        'control:overlay',
        'control:local',
        'rtc:send',
        'settings:set-audio',
        'room:set-mic',
        'audio:set-enabled',
        'audio:set-app',
        'audio:get-state',
        'audio:set-preview',
        'app:uninstall',
        'room:remove-member',
        'app:attention',
        'update:get-state',
        'update:start',
        'update:check',
        'update:notes-seen',
        'float:move-by',
        'float:resize-by',
        'float:set-opacity',
        'float:set-aspect',
        'profile:use-photo',
        'profile:forget-photo',
        'settings:set-room-name',
        'chat:get',
        'chat:send',
        'chat:edit',
        'chat:delete',
        'chat:react',
        'chat:typing',
        'chat:upload-begin',
        'chat:upload-chunk',
        'chat:upload-end',
        'chat:upload-cancel',
        'chat:media',
        'chat:save',
        'app:open-link',
      ].sort(),
    );
    expect(isIpcChannel('app:get-info')).toBe(true);
    expect(isIpcChannel('fs:read')).toBe(false);
    expect(isIpcChannel('__proto__')).toBe(false);
    expect(isIpcChannel('toString')).toBe(false);
  });

  it('valida erros do renderer', () => {
    const schema = ipcContract['log:renderer-error'].request;
    expect(schema.safeParse({ message: 'x', source: 'react' }).success).toBe(true);
    expect(schema.safeParse({ message: 'x', source: 'outro' }).success).toBe(false);
    expect(schema.safeParse({ message: 'x'.repeat(3000), source: 'react' }).success).toBe(false);
  });
});

describe('ajustes de som (Etapa 5)', () => {
  it('arquivo de configurações antigo (só o nome) ganha os ajustes de som padrão', async () => {
    const { settingsSchema } = await import('./index.js');
    const s = settingsSchema.parse({ displayName: 'Alice' });
    expect(s.audio).toEqual({
      micDeviceId: null,
      micSensitivity: -50,
      noiseReduction: false,
      uiSounds: true,
      uiVolume: 0.5,
      appAudio: {},
    });
  });

  it('recusa valores fora do lugar', async () => {
    const { audioSettingsPatchSchema } = await import('./index.js');
    expect(audioSettingsPatchSchema.safeParse({ uiVolume: 2 }).success).toBe(false);
    expect(audioSettingsPatchSchema.safeParse({ micSensitivity: 0 }).success).toBe(false);
    expect(audioSettingsPatchSchema.safeParse({ appAudio: {} }).success).toBe(false);
    expect(audioSettingsPatchSchema.safeParse({ noiseReduction: true }).success).toBe(true);
  });

  it('pedaço de som do computador: só bytes, tamanho certo', async () => {
    const { ipcEvents } = await import('./index.js');
    const pcm = ipcEvents['audio:pcm'];
    expect(pcm.safeParse(new Uint8Array(3_840)).success).toBe(true);
    expect(pcm.safeParse(new Uint8Array(3)).success).toBe(false);
    expect(pcm.safeParse(new Uint8Array(100_000)).success).toBe(false);
    expect(pcm.safeParse('texto').success).toBe(false);
  });
});

describe('0.5.0: chat (Etapa 5.14)', () => {
  it('emoji de reação: aceita emoji de verdade (com tom de pele, bandeira, família), recusa texto', async () => {
    const { emojiSchema } = await import('./index.js');
    for (const ok of ['👍', '😂', '❤️', '👍🏽', '🇧🇷', '👨‍👩‍👧', '🔥', '1️⃣', '♥️']) {
      expect(emojiSchema.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ['', 'oi', 'a👍', '👍 ', '<b>', 'x'.repeat(40), '\n']) {
      expect(emojiSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('texto: até 4.000 caracteres, quebra de linha pode, caractere de controle não', async () => {
    const { chatTextSchema } = await import('./index.js');
    expect(chatTextSchema.safeParse('linha 1\nlinha 2\tcom tab').success).toBe(true);
    expect(chatTextSchema.safeParse('x'.repeat(4_000)).success).toBe(true);
    expect(chatTextSchema.safeParse('x'.repeat(4_001)).success).toBe(false);
    expect(chatTextSchema.safeParse('a\u0000b').success).toBe(false);
    expect(chatTextSchema.safeParse('a\u001bb').success).toBe(false);
  });

  it('pedido do chat só com campos conhecidos; citação cortada sem quebrar emoji', async () => {
    const { parseClientMessage, quoteText } = await import('./index.js');
    const ok = {
      type: 'chat-send',
      cid: 'abcdef0123456789',
      text: 'oi',
      files: [],
      mentions: [],
    };
    expect(parseClientMessage(JSON.stringify(ok)).ok).toBe(true);
    expect(parseClientMessage(JSON.stringify({ ...ok, html: '<b>' })).ok).toBe(false);
    expect(parseClientMessage(JSON.stringify({ ...ok, files: ['../x'] })).ok).toBe(false);
    const q = quoteText('😀'.repeat(200));
    expect([...q].length).toBe(141);
    expect(q.endsWith('…')).toBe(true);
    expect(quoteText('  a\n\n b  ')).toBe('a b');
  });

  it('sinal de conexão em 3 faixas', async () => {
    const { rttLevel } = await import('./index.js');
    expect([rttLevel(10), rttLevel(79), rttLevel(80), rttLevel(199), rttLevel(200)]).toEqual([
      3, 3, 2, 2, 1,
    ]);
  });
});
