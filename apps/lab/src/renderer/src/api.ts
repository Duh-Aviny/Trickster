import type { IpcResult } from '@tf/protocol';
import type { LabChannel, LabEvent, TestId, TestStatus } from '../../main/contract';

declare global {
  interface Window {
    lab: {
      call(channel: LabChannel, payload?: unknown): Promise<IpcResult<unknown>>;
      onEvent(cb: (e: LabEvent) => void): () => void;
    };
  }
}

/** Chama o processo principal; lança erro legível se falhar. */
export async function call<T = unknown>(channel: LabChannel, payload?: unknown): Promise<T> {
  const res = await window.lab.call(channel, payload);
  if (!res.ok) throw new Error(res.error);
  return res.data as T;
}

/** Ferramenta nativa (tf-audio) devolve { ok, data } ou { ok:false, error }. */
export type Tool<T> = { ok: true; data: T } | { ok: false; error: string; raw?: string };

export async function saveResult(test: TestId, status: TestStatus, summary: string, data: unknown) {
  try {
    await call('lab:save-result', {
      test,
      status,
      summary,
      data: JSON.parse(JSON.stringify(data ?? null)),
    });
  } catch (err) {
    console.error('falha ao salvar resultado', err);
  }
}

export async function saveBlob(file: string, blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return call('lab:save-file', { file, bytes });
}

export async function fileUrl(file: string, type: string): Promise<string> {
  const bytes = await call<Uint8Array>('lab:read-file', { file });
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
