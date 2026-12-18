/**
 * Telinha "Novidades da versão X" (0.4.10): aparece uma vez, quando o app abre numa versão
 * mais nova. Texto simples, escrito a cada versão.
 */
export const NOVIDADES: Record<string, string[]> = {
  '0.7.0': [
    'O aplicativo agora se chama Trickster.',
    'As próximas atualizações serão buscadas no GitHub. Você escolhe quando instalar.',
    'O controle remoto mostra a tela inteira para manter o ponteiro alinhado.',
  ],
  '0.6.0': [
    'Controle remoto: peça para controlar a tela de quem transmite pelo menu da tela ou na tela cheia.',
    'Quem transmite escolhe liberar mouse, teclado ou os dois; sem resposta, expira em 30 segundos.',
    'Borda dourada e aviso na tela de quem é controlado, com o botão "Retomar".',
    'Mexer no próprio mouse pausa o controle; Ctrl + Shift + Pause corta na hora.',
    'Compatível somente com a versão 0.6.0: todos na sala precisam atualizar.',
  ],
  '0.5.5': [
    'Programas minimizados agora aparecem na lista para transmitir.',
    'Ao transmitir um programa minimizado, ele abre sozinho atrás do app.',
    'A lista de telas e janelas se atualiza sozinha enquanto está aberta.',
    'Aviso quando a janela transmitida é minimizada (imagem parada para os outros).',
  ],
  '0.5.4': [
    'Cartas distribuídas pelo monte ao entrar na sala.',
    'Cartas viram e deslizam quando alguém entra ou sai.',
    'Recolher e mostrar cartas com giro.',
    'Com as cartas recolhidas, a sua carta viaja até a miniatura ao transmitir.',
    'Transições suaves entre telas, janelas, avisos e mensagens.',
    'Nova seção "Visual" nos Ajustes para ligar ou desligar as animações.',
  ],
  '0.5.3': [
    'Nova opção "Tela separada": a transmissão numa janela comum do Windows.',
    'A Tela separada encaixa nas bordas e nos layouts do Windows, maximiza e aparece na barra de tarefas.',
    'Uma Tela separada para cada transmissão assistida, com lugar e tamanho lembrados.',
    'A janela flutuante não encaixa mais nas bordas da tela.',
  ],
  '0.5.2': ['Som de mensagem nova também com o chat aberto.'],
  '0.5.1': ['Textos da tela de novidades revisados.', 'Correções e melhorias gerais.'],
  '0.5.0': [
    'Novo chat de texto dentro das salas.',
    'Marcação de pessoas com @.',
    'Respostas, edição e exclusão de mensagens.',
    'Reações com emoji.',
    'Envio de imagens, GIFs, vídeos e arquivos.',
    'Coleção de fotos de perfil para troca rápida.',
    'Nome padrão para as salas criadas.',
    'Indicador de qualidade da conexão de cada participante.',
    'Esta versão não se conecta com versões anteriores.',
  ],
  '0.4.18': [
    'A janela flutuante encaixa nas bordas da tela: metade da tela nas laterais, tela inteira no topo e um quarto nos cantos.',
    'Uma prévia mostra o encaixe antes de soltar.',
    'Arrastando para fora, a janela volta ao tamanho anterior.',
    'A foto e o nome de quem transmite aparecem ao passar o mouse sobre uma tela na mesa.',
  ],
  '0.4.17': [
    'A barra de baixo saiu: a Mesa usa a altura toda para as telas.',
    '"Transmitir tela" agora fica no Meu cantinho (embaixo à esquerda, acima da sua foto). Transmitindo, ele vira "Parar de transmitir".',
    '"Fechar sala" / "Sair da sala" foi para o topo, ao lado do nome da sala. O microfone fica no Meu cantinho.',
    'Faixa de controles: aparece só quando você transmite (sua tela pequena, painel e "Parar") ou quando assiste uma tela na mesa.',
    'Assistindo, use "Recolher cartas": as outras cartas sobem para a faixa em cartas pequenas (mostram quem fala e quem começou a transmitir; dois cliques assistem). "Mostrar cartas" desfaz.',
  ],
  '0.4.16': [
    'Na Lista de salas, quem está transmitindo ganha a etiqueta "Live" com um coraçãozinho de copas, e um botão com o olho do Trickster para assistir (clique de novo para parar).',
    'As bolinhas vermelhas de "ao vivo" viraram o coração de copas.',
    'Zoom na Tela na mesa: rodinha do mouse em cima da transmissão (até 300%); com zoom, arraste para mover. "Voltar ao tamanho normal" fica no botão direito.',
    'O zoom fica enquanto a tela estiver aberta e volta a 100% ao entrar ou sair da tela cheia.',
  ],
  '0.4.15': [
    'Tela na mesa do tamanho que você quiser: passe o mouse na borda direita ou de baixo da transmissão (a seta muda) e arraste. Dois cliques na borda voltam ao tamanho automático.',
    'O tamanho fica enquanto a tela estiver aberta (inclusive depois da tela cheia); ao parar de assistir, volta ao automático.',
    'Mais nitidez: a qualidade "Automática" agora pede sempre o máximo, mesmo com a tela pequena, e a imagem recebe mais velocidade.',
    'Quando a internet aperta, o app segura a nitidez e baixa os quadros por segundo primeiro (texto continua legível).',
  ],
  '0.4.14': [
    'Giro novo da carta: ao assistir, ela sai do lugar, gira, vira e cresce num movimento só (1 segundo), sem pulo e sem parada no meio. Ao parar, faz o caminho de volta mais rápido.',
    'As outras cartas deslizam para o lugar novo em vez de pular.',
    'Sua transmissão: a sua carta voa girando até a miniatura lá em cima; ao parar, ela volta para a mesa virando carta de novo.',
    'O menu do botão direito da transmissão agora fica por cima do app inteiro (não corta mais dentro da tela pequena).',
    'A imagem aparece suave quando a conexão termina, em vez de "acender" de repente.',
  ],
  '0.4.13': [
    'Mesa viva: clique em "Assistir" (ou dois cliques na carta) e a carta gira, vira e mostra a transmissão ali mesmo — todo mundo continua na mesa.',
    'Dá para assistir até 4 transmissões ao mesmo tempo. A qualidade se ajusta sozinha ao tamanho (em "Automática").',
    'Dois cliques na transmissão = tela cheia (uma por vez; as outras pausam para economizar). Botão direito = tela cheia, janela flutuante, volumes, qualidade e parar.',
    'Quando alguém começa a transmitir, a carta dele brilha, toca o som de carta e aparece o botão dourado "Assistir". Sem janelinha de aviso.',
    'Sua transmissão vira uma miniatura lá em cima. O botãozinho ao lado abre o painel: quem está assistindo, limite, trocar de tela e mesa de som.',
    'Barra de baixo mais simples: Transmitir, Microfone e Sair. A aba "Som" da direita saiu (a mesa de som agora fica no painel da sua transmissão).',
  ],
  '0.4.12': [
    'Navegação nova: as abas Início/Ajustes/Sobre da esquerda sumiram. Fora de sala você vê o Início; dentro, a sala.',
    'Ajustes agora abrem numa janela por cima (engrenagem no seu cantinho, lá embaixo) — dá para mexer sem sair da sala. Fecha no X ou no Esc.',
    'Dentro dos Ajustes: Perfil (nome e foto), Som e voz, Rede, e Atualização e Sobre.',
    'Início novo: seu cartão, botão "Testar microfone", situação do Radmin e da versão, e um "Criar sala" grande.',
    'Avisos novos: quem bate na porta aparece num cartãozinho no canto, com a barrinha do tempo para responder.',
  ],
  '0.4.11': [
    'Clique direito no nome de alguém na lista da esquerda (dentro da sala) abre as mesmas opções da carta: assistir, volume da voz, volume do som do PC e, para o dono, remover da sala.',
    'Bem útil quando você está assistindo uma transmissão em tela grande e as cartas ficam escondidas.',
    'Esta foi a primeira versão entregue pelo botão "Atualizar" — se você está lendo isto, funcionou!',
  ],
  '0.4.10': [
    'Botão de atualizar: quando sair uma versão nova, aparece um ícone piscando lá em cima, ao lado do nome do app. É só clicar e atualizar — sem precisar mandar instalador.',
    'Na aba Rede dá para ver quem está com a versão antiga.',
    'Janela flutuante: clique com o botão direito na transmissão e escolha "Janela flutuante" para assistir por cima dos outros programas.',
  ],
};

export function novidadesDe(version: string): string[] {
  return NOVIDADES[version] ?? ['Melhorias e correções.'];
}
