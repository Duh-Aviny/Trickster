import { createReadStream } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CHAT_FILE_MAX_BYTES } from '@tf/protocol';
import type { IncomingMessage } from 'node:http';
import { ChatFileError, type ChatHostFiles } from '../chat/files';
import type { Logger } from '../logger';
import { AVATAR_MIME, type AvatarStore } from '../profile/avatars';

/** 0.5.0: balcão dos arquivos do chat (só enquanto eu sou dono de uma sala). */
export interface ChatCounter {
  /** Senha de volta → pessoa da sala (null = não é da sala). */
  auth: (token: string) => string | null;
  files: ChatHostFiles;
}

/**
 * "Balcãozinho" da foto de perfil (0.4.8): um servidor HTTP mínimo, só na placa do Radmin,
 * que entrega UMA coisa — a minha foto atual, em GET /avatar/<etiqueta>. Qualquer outro
 * pedido recebe 404. Não aceita envio de nada.
 */
export class ProfileServer {
  private server: Server | null = null;
  private active = 0;

  constructor(
    private readonly opts: {
      host: string;
      port: number;
      store: AvatarStore;
      /** Etiqueta da minha foto agora (null = sem foto). */
      currentHash: () => string | null;
      /** 0.5.0: arquivos do chat da minha sala (null = não sou dono de sala agora). */
      chat?: () => ChatCounter | null;
      log: Logger;
    },
  ) {}

  /** Porta em uso (0 = desligado). */
  get port(): number {
    const a = this.server?.address();
    return a && typeof a === 'object' ? (a as AddressInfo).port : 0;
  }

  async start(): Promise<void> {
    const server = createServer((req, res) => {
      if (req.url?.startsWith('/chat/')) {
        void this.serveChat(req, res);
        return;
      }
      const m = /^\/avatar\/([a-f0-9]{32})$/.exec(req.url ?? '');
      const hash = this.opts.currentHash();
      const file = m && hash && m[1] === hash ? this.opts.store.get(hash) : null;
      if (req.method !== 'GET' || !file || this.active >= 8) {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('nada aqui');
        return;
      }
      this.active += 1;
      res.writeHead(200, {
        'Content-Type': AVATAR_MIME[file.ext],
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      const stream = createReadStream(file.path);
      const done = () => {
        this.active = Math.max(0, this.active - 1);
      };
      stream.on('error', () => {
        done();
        res.destroy();
      });
      stream.on('end', done);
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    });
    // 0.5.0: arquivos do chat podem levar minutos pelo Radmin; o que derruba conexão parada é
    // o tempo sem receber nada (timeout), não o tempo total.
    server.requestTimeout = 0;
    server.timeout = 30_000;
    server.headersTimeout = 10_000;
    server.maxConnections = 16;
    const listen = (port: number) =>
      new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, this.opts.host, () => {
          server.off('error', reject);
          resolve();
        });
      });
    try {
      await listen(this.opts.port);
    } catch (err) {
      // Porta ocupada (ex.: duas cópias no mesmo PC): usa outra livre e avisa qual é.
      this.opts.log.warn('[perfil] porta da foto ocupada, usando outra', String(err));
      await listen(0);
    }
    this.server = server;
    this.opts.log.info('[perfil] balcão da foto aberto', { port: this.port });
  }

  private chatBusy = 0;

  /**
   * 0.5.0: POST /chat/upload (quem entrou manda um arquivo) e GET /chat/file/<id> (baixar).
   * Só para pessoas da minha sala (senha de volta no cabeçalho X-TF-Token).
   */
  private async serveChat(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reply = (code: number, body: object) => {
      if (res.headersSent) return;
      res
        .writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify(body));
    };
    const chat = this.opts.chat?.() ?? null;
    const token = String(req.headers['x-tf-token'] ?? '');
    const who = chat ? chat.auth(token) : null;
    if (!chat || !who) {
      req.resume();
      reply(403, { message: 'Só quem está na sala pode usar os arquivos do chat.' });
      return;
    }
    if (this.chatBusy >= 6) {
      req.resume();
      reply(503, { message: 'Muitos arquivos ao mesmo tempo. Tente de novo.' });
      return;
    }
    this.chatBusy += 1;
    try {
      if (req.method === 'POST' && req.url === '/chat/upload') {
        const size = Number(req.headers['content-length'] ?? NaN);
        let name = 'arquivo';
        try {
          name = decodeURIComponent(String(req.headers['x-tf-name'] ?? 'arquivo'));
        } catch {
          // nome estragado: fica "arquivo"
        }
        if (!Number.isInteger(size) || size <= 0 || size > CHAT_FILE_MAX_BYTES) {
          req.resume();
          reply(413, { message: 'Arquivo grande demais (máximo 100 MB).' });
          return;
        }
        try {
          const file = await chat.files.addStream(req, name, size, who);
          reply(200, { file });
        } catch (err) {
          req.resume();
          reply(400, {
            message: err instanceof ChatFileError ? err.message : 'A sala não aceitou o arquivo.',
          });
        }
        return;
      }
      const m = /^\/chat\/file\/([a-f0-9]{16})$/.exec(req.url ?? '');
      const entry = req.method === 'GET' && m?.[1] ? chat.files.get(m[1]) : null;
      if (!entry) {
        reply(404, { message: 'Esse arquivo não está mais na sala.' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(entry.meta.size),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      await new Promise<void>((resolve) => {
        const stream = createReadStream(entry.path);
        stream.on('error', () => {
          res.destroy();
          resolve();
        });
        res.on('close', () => {
          stream.destroy();
          resolve();
        });
        stream.pipe(res);
      });
    } finally {
      this.chatBusy = Math.max(0, this.chatBusy - 1);
    }
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (!s) return;
    s.closeAllConnections?.();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
}
