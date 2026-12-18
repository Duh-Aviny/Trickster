import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { TestId, TestStatus } from './contract';

/**
 * Relatório do Laboratório: <Área de Trabalho>\Trickster\laboratorio\relatorio.json/.txt
 * (se a pasta do projeto não existir, usa a pasta de dados do app).
 */

export interface ResultEntry {
  status: TestStatus;
  summary: string;
  at: string;
  data: unknown;
}

export interface Report {
  createdAt: string;
  updatedAt: string;
  environment: Record<string, unknown>;
  results: Partial<Record<TestId, ResultEntry>>;
}

export function resolveLabDir(desktop: string, fallback: string): string {
  const project = join(desktop, 'Trickster');
  const dir = existsSync(project) ? join(project, 'laboratorio') : join(fallback, 'laboratorio');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function safeLabFile(dir: string, file: string): string | null {
  if (!/^[a-z0-9][a-z0-9._-]{0,80}\.(wav|webm|txt|json)$/i.test(file)) return null;
  const full = resolve(dir, file);
  return full.startsWith(resolve(dir) + sep) ? full : null;
}

const STATUS_LABEL: Record<TestStatus, string> = {
  ok: '✅ OK',
  parcial: '🟡 PARCIAL',
  falhou: '❌ FALHOU',
  info: 'ℹ️ INFO',
  indisponivel: '⛔ INDISPONÍVEL',
  pulado: '⏭️ PULADO',
};

export const TEST_TITLES: Record<TestId, string> = {
  't1-som-por-app': '1. Som por aplicativo (Process Loopback) + exclusão do próprio app',
  't2-som-plano-b': '2. Plano B do som (loopback do Electron + restrictOwnAudio)',
  't3-mouse-teclado': '3. Mouse e teclado automáticos (SendInput, ABNT2)',
  't4-quem-mexeu': '4. Quem mexeu? (físico × injetado, emergência, prioridade 1,5 s)',
  't5-tela-video': '5. Captura de tela e codificação (H.264 por hardware)',
  't6-radmin': '6. Radmin no seu PC',
  't7-dispositivos': '7. Dispositivos de som (FxSound / Voicemeeter)',
  't8-microfone': '8. Microfone (com e sem tratamento)',
};

export function renderText(r: Report): string {
  const lines = [
    'TRICKSTER — RELATÓRIO DO LABORATÓRIO (Etapa 2.5)',
    `Criado: ${r.createdAt}   Atualizado: ${r.updatedAt}`,
    '',
    'AMBIENTE',
    ...Object.entries(r.environment).map(
      ([k, v]) => `  ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`,
    ),
    '',
    'RESULTADOS',
  ];
  for (const id of Object.keys(TEST_TITLES) as TestId[]) {
    const e = r.results[id];
    lines.push(`  ${TEST_TITLES[id]}`);
    lines.push(
      e ? `    ${STATUS_LABEL[e.status]} — ${e.summary} (${e.at})` : '    (não executado)',
    );
  }
  lines.push('', 'Detalhes completos em relatorio.json.');
  return lines.join('\r\n');
}

export class ReportStore {
  private report: Report;
  constructor(
    private readonly dir: string,
    environment: Record<string, unknown>,
  ) {
    const now = new Date().toISOString();
    let existing: Report | null;
    try {
      existing = JSON.parse(readFileSync(join(dir, 'relatorio.json'), 'utf8')) as Report;
    } catch {
      existing = null;
    }
    this.report = {
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      environment,
      results: existing?.results ?? {},
    };
    this.flush();
  }

  save(test: TestId, status: TestStatus, summary: string, data: unknown): void {
    this.report.results[test] = { status, summary, at: new Date().toISOString(), data };
    this.report.updatedAt = new Date().toISOString();
    this.flush();
  }

  setEnvironment(key: string, value: unknown): void {
    this.report.environment[key] = value;
    this.flush();
  }

  get(): Report {
    return this.report;
  }

  private flush(): void {
    writeFileSync(join(this.dir, 'relatorio.json'), JSON.stringify(this.report, null, 2), 'utf8');
    writeFileSync(join(this.dir, 'relatorio.txt'), renderText(this.report), 'utf8');
  }
}
