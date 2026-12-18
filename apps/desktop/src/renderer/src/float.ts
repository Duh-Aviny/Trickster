/**
 * Janela flutuante (0.4.9): abre a janelinha "em branco" e prepara a página dela com os mesmos
 * estilos do app. O conteúdo (vídeo, barrinha, menu) é desenhado pelo React do próprio app
 * dentro dela (`FloatWindow.tsx`), então o vídeo é o mesmo — nada novo pela rede.
 */

export const FLOAT_ROOT_ID = 'float-root';
const OPACITY_KEY = 'tf.float';

/** 0.5.3: raiz da Tela separada (uma janela por transmissão). */
export const SEPARATE_ROOT_ID = 'separate-root';

/** Abre a janelinha. `onGone` avisa se ela for fechada por fora (Alt+F4, por exemplo). */
export function openFloatWindow(onGone: () => void): Window | null {
  return openAppWindow(
    'tf-float',
    'Trickster — janela flutuante',
    'float-body',
    FLOAT_ROOT_ID,
    onGone,
  );
}

/** 0.5.3: abre a Tela separada desta transmissão (janela comum do Windows). */
export function openSeparateWindow(id: string, title: string, onGone: () => void): Window | null {
  return openAppWindow(`tf-sep-${id}`, title, 'separate-body', SEPARATE_ROOT_ID, onGone);
}

/** Etapa 6: raiz da camada da borda (controle remoto) por cima da minha tela. */
export const CONTROL_OVERLAY_ROOT_ID = 'ctl-overlay-root';

/** Etapa 6: camada transparente por cima da tela transmitida (borda, aviso, setinha). */
export function openControlOverlayWindow(onGone: () => void): Window | null {
  const w = openAppWindow(
    'tf-ctl-overlay',
    'Trickster — controle',
    'ctl-overlay-body',
    CONTROL_OVERLAY_ROOT_ID,
    onGone,
  );
  try {
    w?.document.documentElement.classList.add('ctl-overlay-html');
  } catch {
    // sem a classe: a camada continua funcionando
  }
  return w;
}

/**
 * Abre uma janela "em branco" pedida ao processo principal (só os nomes aceitos lá passam) e
 * prepara a página com os mesmos estilos do app.
 */
function openAppWindow(
  frameName: string,
  title: string,
  bodyClass: string,
  rootId: string,
  onGone: () => void,
): Window | null {
  let w: Window | null = null;
  try {
    w = window.open('about:blank', frameName);
  } catch {
    w = null;
  }
  if (!w) return null;
  const doc = w.document;
  doc.title = title;
  doc.documentElement.lang = document.documentElement.lang || 'pt-BR';
  // Mesmos estilos (arquivos do app, permitidos pela política de segurança).
  for (const el of Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))) {
    doc.head.appendChild(doc.importNode(el, true));
  }
  doc.body.className = bodyClass;
  let root = doc.getElementById(rootId);
  if (!root) {
    root = doc.createElement('div');
    root.id = rootId;
    doc.body.appendChild(root);
  }
  let gone = false;
  const done = () => {
    if (gone) return;
    gone = true;
    clearInterval(poll);
    onGone();
  };
  w.addEventListener('pagehide', done);
  w.addEventListener('beforeunload', done);
  // Garantia extra: alguns jeitos de fechar não avisam a página.
  const poll = setInterval(() => {
    if (w?.closed) done();
  }, 1_000);
  return w;
}

export function closeFloatWindow(w: Window | null): void {
  try {
    if (w && !w.closed) w.close();
  } catch {
    // já fechada
  }
}

export function loadFloatOpacity(): number {
  try {
    const raw = window.localStorage?.getItem(OPACITY_KEY);
    const v = raw ? (JSON.parse(raw) as { opacity?: unknown }).opacity : undefined;
    if (typeof v === 'number' && Number.isFinite(v)) return Math.min(1, Math.max(0.4, v));
  } catch {
    // sem memória
  }
  return 1;
}

export function saveFloatOpacity(v: number): void {
  try {
    window.localStorage?.setItem(OPACITY_KEY, JSON.stringify({ opacity: v }));
  } catch {
    // sem memória desta vez
  }
}
