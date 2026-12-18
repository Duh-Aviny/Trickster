import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '../errors';
import { t } from '../i18n/pt-BR';

interface Props {
  children: ReactNode;
}
interface State {
  failed: boolean;
}

/** Mostra uma mensagem amigável quando uma tela quebra, em vez de deixar tudo em branco. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    const withStack = new Error(error.message);
    withStack.stack = `${error.stack ?? ''}\n${info.componentStack ?? ''}`;
    reportError(withStack, 'react');
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="error-screen" role="alert">
        <h2>{t.erro.titulo}</h2>
        <p>{t.erro.texto}</p>
        <button type="button" className="btn gold" onClick={() => this.setState({ failed: false })}>
          {t.erro.tentar}
        </button>
      </div>
    );
  }
}
