import { useState, type ReactNode } from 'react';
import type { TestStatus } from '../../main/contract';

export const STATUS_TEXT: Record<TestStatus, string> = {
  ok: '✅ Funcionou',
  parcial: '🟡 Funcionou em parte',
  falhou: '❌ Não funcionou',
  info: 'ℹ️ Informação registrada',
  indisponivel: '⛔ Indisponível aqui',
  pulado: '⏭️ Pulado',
};

export function Card(props: {
  id: string;
  title: string;
  what: string;
  status: TestStatus | 'rodando' | null;
  summary?: string;
  details?: unknown;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const statusText =
    props.status === null
      ? 'Ainda não rodou'
      : props.status === 'rodando'
        ? '⏳ Rodando…'
        : STATUS_TEXT[props.status];
  return (
    <section
      className={`card status-${props.status ?? 'none'}`}
      id={props.id}
      aria-label={props.title}
    >
      <header className="card-head">
        <h2>{props.title}</h2>
        <span className="status" data-testid={`${props.id}-status`}>
          {statusText}
        </span>
      </header>
      <p className="what">{props.what}</p>
      {props.summary && <p className="summary">{props.summary}</p>}
      <div className="card-body">{props.children}</div>
      {props.details !== undefined && (
        <div className="details">
          <button type="button" className="link" onClick={() => setOpen((v) => !v)}>
            {open ? 'Esconder detalhes técnicos' : 'Ver detalhes técnicos'}
          </button>
          {open && <pre>{JSON.stringify(props.details, null, 2)}</pre>}
        </div>
      )}
    </section>
  );
}

export function Prompt({ children }: { children: ReactNode }) {
  return (
    <div className="prompt" role="status">
      👉 {children}
    </div>
  );
}
