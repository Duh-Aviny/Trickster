import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createFileLogger, formatExtra } from './logger';

describe('logger', () => {
  it('grava linhas no arquivo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tf-log-'));
    const log = createFileLogger(dir, false);
    log.info('olá');
    log.error('falhou', new Error('boom'));
    const text = readFileSync(join(dir, 'trickster.log'), 'utf8');
    expect(text).toMatch(/\[INFO\] olá/);
    expect(text).toMatch(/\[ERROR\] falhou \| Error: boom/);
  });

  it('nunca quebra com valores estranhos', () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    expect(formatExtra(circular)).toContain('não serializável');
    expect(formatExtra(undefined)).toBe('');
  });

  it('pasta inválida não derruba o programa', () => {
    const log = createFileLogger('\0invalido', false);
    expect(() => log.info('x')).not.toThrow();
  });
});
