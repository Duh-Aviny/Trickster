# Manutenção do Trickster

Versão 0.7.0. A interface é em português do Brasil. O monorepositório usa npm workspaces, TypeScript, Electron, React e Zustand.

| Diretório | Responsabilidade |
| --- | --- |
| `apps/desktop/src/main` | Ciclo de vida do Electron, perfis, salas, captura, arquivos, controle e atualizações |
| `apps/desktop/src/preload` | Ponte de comunicação restrita entre interface e processo principal |
| `apps/desktop/src/renderer/src` | Interface, mídia WebRTC, áudio, chat e estado local |
| `apps/signaling` | Sala hospedada por um participante e troca de sinais via WebSocket |
| `packages/protocol` | Mensagens validadas, constantes e contratos de comunicação |
| `native/tf-audio` | Componente C++ de áudio por processo para Windows |
| `apps/lab` | Ferramentas de diagnóstico e testes separados do aplicativo |
| `apps/desktop/build` | Geração do instalador, ícone, bibliotecas nativas e assinatura |
| `tests` | Verificações com Electron e Playwright |

A sala usa a rede privada para descoberta e comunicação. O GitHub só participa das atualizações. O perfil principal fica em `%APPDATA%\Trickster`. O identificador interno de origem local foi preservado para compatibilidade. As permissões de teste de rede, de entrada e de armazenamento temporário só são consideradas em desenvolvimento.

Leia [estado atual](PROJECT_STATUS.md), [decisões](DECISIONS.md), [segurança](SECURITY.md) e [compilação](BUILD.md) antes de mudar o aplicativo. As referências históricas a etapas e decisões no código são anteriores à publicação. Não envie dados de máquinas reais, relatórios pessoais ou chaves ao Git.

A pasta site contém a página pública. O GitHub Actions publica apenas essa pasta pelo fluxo Página do Trickster. O botão consulta a API pública de Releases.
