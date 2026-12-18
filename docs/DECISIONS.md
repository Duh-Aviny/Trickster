# Decisões da versão 0.7.0

- O nome público é Trickster, com autoria de Aviny. O código fica em um repositório próprio. A licença personalizada permite uso interno em empresas e impede venda do programa original e modificado.
- A primeira instalação a partir do Twisted Fate é manual. A cópia de configurações evita apagar o perfil anterior. O desinstalador do Trickster trata apenas dos dados do Trickster.
- As atualizações usam GitHub Releases. Retiramos o servidor de instaladores da rede local e a opção de redistribuição. Avisos de versão na rede continuam úteis para indicar incompatibilidades.
- O fluxo de integração testa e gera o instalador com acesso de leitura ao repositório. A aprovação, assinatura local e publicação da versão são etapas separadas.
- O controle remoto exibe a imagem sem ampliação para manter as coordenadas corretas. O chat limita o histórico da interface a mil mensagens, como o servidor.
- O Laboratório fica disponível como código de diagnóstico. Ele não acompanha a instalação normal.

## Página pública

- O GitHub Pages publica somente a pasta do site. O botão consulta a release estável mais recente e usa o instalador correspondente. Se a consulta falhar, ele leva à página da versão estável.
