# Trickster

Aplicativo experimental para **Windows 64 bits**. Até cinco pessoas na mesma rede privada do Radmin VPN podem conversar por voz, compartilhar telas e áudio de programas, trocar mensagens e pedir controle do mouse e do teclado.

**Versão do código · 0.7.0**

**Autor · Aviny**

## Antes de usar

Use uma rede privada só com pessoas de confiança. Quem está na rede pode ver seu nome, foto e sala e, em condições normais, entrar diretamente. O nome exibido não comprova a identidade de ninguém. Feche documentos privados e notificações antes de transmitir. Veja [segurança e limitações](docs/SECURITY.md).

**Controle remoto** exige autorização de quem transmite a tela inteira. Escolha quais dispositivos liberar. Para encerrar, clique em **Retomar** ou pressione **Ctrl + Shift + Pause**. Mover o mouse local apenas pausa o controle. Quem recebeu permissão pode interagir com os programas abertos e executar ações com seus privilégios.

## Instalação

1. Confira [Releases do Trickster](https://github.com/Duh-Aviny/Trickster/releases). Se a lista estiver vazia, ainda não há instalador público. O botão **Code → Download ZIP** baixa o código-fonte.
2. Quando houver uma versão aprovada, baixe `Trickster-Instalador-<versão>.exe` e confira a origem e o hash publicados. O instalador pode aparecer como de editor desconhecido no Windows. Não desative as proteções do sistema.
3. Feche o aplicativo anterior antes de instalar. Quem usava o Twisted Fate 0.6.0 precisa fazer essa primeira instalação manualmente. O instalador tenta copiar preferências do perfil principal e avatares sem apagar os dados antigos. Mantenha o original até conferir seus ajustes.
4. Abra o Radmin VPN e entre na mesma rede privada dos amigos. Abra o Trickster, escolha um nome e clique em **Criar sala**. Os demais participantes escolhem a sala na lista. Usem a mesma versão.

O programa consulta o GitHub ao abrir e a cada duas horas. Você também pode usar **Ajustes → Atualização e Sobre**. Uma nova versão só é baixada para instalação depois do seu clique. A assinatura do projeto, o tamanho e o conteúdo do arquivo são conferidos pelo aplicativo. O Radmin continua sendo usado para as salas.

## Desenvolvimento e distribuição

- [Compilar, testar e gerar o instalador](docs/BUILD.md)
- [Arquitetura e manutenção](docs/MEMORIA_TECNICA.md)
- [Estado atual e testes](docs/PROJECT_STATUS.md)
- [Relatar uma falha de segurança](SECURITY.md)

A [licença própria](LICENSE) permite uso gratuito, inclusive interno em empresas, modificações e redistribuição gratuita com os créditos e termos preservados. A venda do original e de versões modificadas é proibida. [Componentes de terceiros](THIRD_PARTY_NOTICES.txt) mantêm suas licenças.
