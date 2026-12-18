# Compilação e publicação

Use Node.js 24 atualizado com npm. Para gerar o componente de áudio para Windows x64, use Linux, Bash e Python em um ambiente virtual. O caminho de compilação completo também está em [.github/workflows/verificar.yml](../.github/workflows/verificar.yml).

```sh
npm ci
npm run verificar
npm run build
xvfb-run -a node tests/smoke-start.mjs
python3 -m pip install ziglang==0.15.2
bash native/tf-audio/build.sh
npm run dist:win -w @tf/desktop
```

No Windows, com `native/tf-audio/dist/tf-audio.exe` compilado e conferido, use `npm run instalador`. O teste de abertura pode ser executado com `node tests/smoke-start.mjs`. Ele usa um perfil temporário e uma sala local. O laboratório é uma ferramenta separada para desenvolvimento.

A pasta `apps/desktop/release` recebe a pasta do programa, o instalador e um ZIP portátil. A versão portátil compartilha os dados locais do usuário. O atualizador abre o instalador normal do Windows.

## Processo de distribuição

1. Atualize as versões do aplicativo e da raiz, o arquivo de dependências e as notas em `apps/desktop/src/renderer/src/novidades.ts`.
2. Confira os testes e a montagem do instalador. O GitHub Actions compila cada envio à branch principal e aceita execução manual. Ele não guarda instaladores públicos nem recebe a chave privada. Em pull requests, roda as verificações sem empacotar.
3. Faça os testes em máquinas de confiança, inclusive atualização, migração de preferências, som e corte do controle remoto. A aprovação para distribuir o instalador é separada da publicação do código.
4. Para uma versão oficial aprovada, assine o arquivo final localmente usando `node apps/desktop/build/sign-update.mjs <instalador> <versão> <caminho-da-chave>`. Sem chave o empacotamento comum gera um executável sem assinatura de atualização. Confira a assinatura com a chave pública do aplicativo e compare o SHA-256.
5. Crie uma release estável com a etiqueta `vX.Y.Z`, o instalador `Trickster-Instalador-X.Y.Z.exe`, o arquivo `Trickster-Instalador-X.Y.Z.exe.sig` e o hash do instalador. Não publique uma versão com arquivos faltando.

Derivações devem identificar suas mudanças, usar um repositório próprio e trocar a chave pública e o destino de atualização antes de distribuir. Preserve os avisos de terceiros e a licença.
