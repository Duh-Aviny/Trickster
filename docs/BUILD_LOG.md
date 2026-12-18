# Diário de compilação

## 0.7.0 · 16 de dezembro de 2026

- Aplicação do nome Trickster, atualização pelo GitHub, separação do código de diagnóstico e documentação pública em português.
- Corrigidas diferenças de resolução de nomes de arquivo entre Windows e Linux, filtragem do áudio do próprio programa, tratamento de nomes de anexos e montagem do instalador NSIS no Windows.
- Testes usam pastas temporárias para perfis e downloads. O teste de abertura do Electron conferiu o perfil isolado, a tela inicial, a versão, o botão de verificação e a criação de uma sala local no Windows.
- Na execução local, 436 testes passaram em 28 arquivos. A suíte inclui cenários de assinatura inválida, download incorreto, redirecionamento recusado, versão antiga, limite do chat e zoom durante controle.
- O teste físico de dois computadores, a migração real de perfil e a instalação por uma release pública não fazem parte dessa contagem.

## Página pública

- Criado um site separado para apresentar o aplicativo, destacar o download para Windows e explicar os cuidados no uso.
