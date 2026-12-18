# Segurança e limitações

O Trickster é experimental. Não houve auditoria independente. A licença inclui informações sobre riscos e responsabilidade, respeitando os limites da legislação aplicável.

## Quem pode ver o quê

- O programa anuncia presença, nome, versão, dados da sala e referência à foto pela rede. A descoberta tenta identificar a interface pelo nome Radmin ou pela faixa IPv4 26.x.x.x. Essa faixa sozinha não comprova a origem da rede.
- Participantes da rede podem encontrar e entrar em salas. O dono pode remover alguém. Não há autenticação forte de identidade. Confirme por outro canal quem está pedindo acesso.
- O WebRTC protege o transporte de mídia e dos canais de dados. Descoberta, sinalização e transferência de arquivos usam também UDP, WebSocket e HTTP locais. A proteção da rede privada é importante. Não abra as portas para a internet.
- O chat guarda até mil mensagens no histórico. Anexos têm limite de 100 MB por arquivo e podem ficar temporariamente nos computadores da sala. Downloads salvos manualmente permanecem na pasta Downloads. A filtragem não substitui um antivírus.
- Nome, preferências, fotos, caches e registros locais podem revelar informações pessoais. Evite publicar registros ou imagens sem revisão. Quem vê uma transmissão pode gravá-la.

## Controle

O pedido expira em 30 segundos. Libere apenas os dispositivos necessários e acompanhe a sessão. Movimento do mouse local pausa temporariamente. **Retomar** ou **Ctrl + Shift + Pause** encerram a autorização. Se houver dúvida, encerre a transmissão e saia da sala. Não compartilhe senhas, telas bancárias ou dados sensíveis.

Não há acesso permanente autorizado pelo aplicativo. O controle em uma sessão aceita permite operar o computador, inclusive abrir programas, ler ou alterar arquivos pela interface. UAC, janelas elevadas, jogos protegidos e atalhos do sistema podem bloquear ações. Não tente contornar essas proteções.

## Atualizações

A consulta HTTPS à API pública do GitHub expõe ao serviço dados normais de conexão, como o IP de saída. Não envia o conteúdo da sala. O aplicativo procura a versão estável mais recente no repositório oficial. Uma indisponibilidade do GitHub ou o limite de consultas pode atrasar a verificação.

O instalador deve corresponder ao manifesto assinado com Ed25519, incluindo produto, versão, tamanho e SHA-256. A verificação usa a chave pública embutida. O limite é 400 MiB para o instalador e 4 KiB para o manifesto. A assinatura de atualização é separada da certificação de editor do Windows. O primeiro download manual exige atenção à origem.

A chave privada de distribuição fica fora do repositório, das máquinas de integração e do aplicativo. Em caso de suspeita de comprometimento, suspenda as publicações e faça a troca da chave por um canal confiável.

[Como comunicar um problema](../SECURITY.md)
