/**
 * Ícones do programa (0.4.6), desenhados à mão em vetor: ficam nítidos em qualquer tamanho
 * de tela e com qualquer zoom do Windows. Cor = cor do texto (currentColor).
 * Nenhum é cópia de marca ou de outro programa.
 */
import { useId, type ReactNode } from 'react';

type IconProps = { size?: number; className?: string; title?: string };

function Svg({ size = 18, className, title, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={`ic${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title && <title>{title}</title>}
      {children}
    </svg>
  );
}

/** 0.4.17: cartas (recolher/mostrar as cartas da mesa). */
export const IconCards = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="6" width="10" height="14" rx="1.8" transform="rotate(-10 8.5 13)" />
    <rect x="10" y="4" width="10" height="14" rx="1.8" />
    <path d="M15 9.2l1.4 1.8-1.4 1.8-1.4-1.8z" />
  </Svg>
);

export const IconMic = (p: IconProps) => (
  <Svg {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" />
  </Svg>
);

export const IconMicOff = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15 9.5V6a3 3 0 0 0-5.6-1.5M9 9v2a3 3 0 0 0 4.6 2.5" />
    <path d="M5.5 11a6.5 6.5 0 0 0 10.4 5.2M18.4 12.6c.07-.5.1-1 .1-1.6M12 17.5V21M9 21h6" />
    <path d="M4 4l16 16" />
  </Svg>
);

export const IconHeadphones = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 15.5V12a8 8 0 0 1 16 0v3.5" />
    <rect x="3" y="14" width="4.5" height="6.5" rx="1.6" />
    <rect x="16.5" y="14" width="4.5" height="6.5" rx="1.6" />
  </Svg>
);

export const IconHeadphonesOff = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 15.5V12a8 8 0 0 1 12.2-6.8M19.4 9.2c.4.9.6 1.8.6 2.8v3.5" />
    <rect x="3" y="14" width="4.5" height="6.5" rx="1.6" />
    <path d="M16.5 17.5v1.4c0 .9.7 1.6 1.6 1.6h1.3c.9 0 1.6-.7 1.6-1.6V15" />
    <path d="M4 4l16 16" />
  </Svg>
);

export const IconGear = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2.8l1.5 2.3 2.7-.6.6 2.7 2.3 1.5-1.2 2.4 1.2 2.4-2.3 1.5-.6 2.7-2.7-.6L12 21.2l-1.5-2.3-2.7.6-.6-2.7-2.3-1.5L6.1 12.9 4.9 10.5l2.3-1.5.6-2.7 2.7.6z" />
  </Svg>
);

export const IconSpeaker = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />
    <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
  </Svg>
);

export const IconSpeakerOff = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />
    <path d="M16 9.5l5 5M21 9.5l-5 5" />
  </Svg>
);

export const IconStop = (p: IconProps) => (
  <Svg {...p}>
    <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" />
  </Svg>
);

export const IconLeave = (p: IconProps) => (
  <Svg {...p}>
    <path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14" />
    <path d="M10 8l-4 4 4 4M6 12h10" />
  </Svg>
);

export const IconUsers = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="9" cy="8.5" r="3.3" />
    <path d="M3 20a6 6 0 0 1 12 0" />
    <circle cx="17" cy="9.5" r="2.6" />
    <path d="M15.8 14.3A4.8 4.8 0 0 1 21 19" />
  </Svg>
);

export const IconChevron = ({
  dir = 'right',
  ...p
}: IconProps & { dir?: 'left' | 'right' | 'down' | 'up' }) => (
  <Svg {...p}>
    {dir === 'right' && <path d="M9.5 6l6 6-6 6" />}
    {dir === 'left' && <path d="M14.5 6l-6 6 6 6" />}
    {dir === 'down' && <path d="M6 9.5l6 6 6-6" />}
    {dir === 'up' && <path d="M6 14.5l6-6 6 6" />}
  </Svg>
);

export const IconPencil = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-4-4L4 16z" />
    <path d="M14 6l4 4" />
  </Svg>
);

export const IconScreen = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="4.5" width="18" height="12" rx="1.8" />
    <path d="M9 20h6M12 16.5V20" />
  </Svg>
);

export const IconBroadcast = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="2" fill="currentColor" />
    <path d="M8.2 15.8a5.4 5.4 0 0 1 0-7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6" />
    <path d="M5.4 18.6a9.3 9.3 0 0 1 0-13.2M18.6 5.4a9.3 9.3 0 0 1 0 13.2" />
  </Svg>
);

export const IconEye = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="2.8" />
  </Svg>
);

export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

export const IconExpand = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
  </Svg>
);

export const IconClose = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);

export const IconInfo = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5.5M12 7.6v.1" />
  </Svg>
);

export const IconZoomReset = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.5 15.5L20 20M8 10.5h5" />
  </Svg>
);

export const IconHome = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 11.5L12 5l8 6.5" />
    <path d="M6.5 10v9h11v-9" />
  </Svg>
);

/** Atualizar: seta para baixo dentro de um círculo que gira. */
export const IconUpdate = (p: IconProps) => (
  <Svg {...p}>
    <path d="M20 12a8 8 0 1 1-2.34-5.66" />
    <path d="M20 4v4h-4" />
    <path d="M12 8v7" />
    <path d="m9 12 3 3 3-3" />
  </Svg>
);

/** Janela flutuante: tela grande com uma janelinha no canto. */
export const IconPip = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3" y="4.5" width="18" height="14" rx="2" />
    <rect x="12" y="11" width="7" height="5.5" rx="1" />
  </Svg>
);

/** Etapa 6: setinha do mouse (pedir controle). */
export const IconPointer = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 3.5v15l4.2-4.1 2.9 6.1 2.6-1.2-2.9-6h5.7z" />
  </Svg>
);

/** Voltar (seta fazendo a curva). */
export const IconBack = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Svg>
);

export const IconSliders = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 4v16M12 4v16M19 4v16" />
    <rect x="3" y="13" width="4" height="3" rx="1" fill="currentColor" />
    <rect x="10" y="7" width="4" height="3" rx="1" fill="currentColor" />
    <rect x="17" y="11" width="4" height="3" rx="1" fill="currentColor" />
  </Svg>
);

/** Coroa do dono da sala (preenchida, dourada). */
export const IconCrown = ({ size = 14, className, title }: IconProps) => (
  <svg
    className={`ic crown${className ? ` ${className}` : ''}`}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    role={title ? 'img' : undefined}
    aria-hidden={title ? undefined : true}
  >
    {title && <title>{title}</title>}
    <path
      d="M3.5 8.5l4.2 3.6L12 5l4.3 7.1 4.2-3.6-1.7 9.5H5.2z"
      fill="currentColor"
      stroke="rgba(0,0,0,.45)"
      strokeWidth={0.8}
      strokeLinejoin="round"
    />
    <rect x="5.2" y="18.6" width="13.6" height="2.2" rx="0.8" fill="currentColor" />
  </svg>
);

/**
 * Selo do programa: o naipe de ouros dourado com borda escura (o mesmo da barra de tarefas,
 * D-132). `id` diferente por uso evita conflito de gradientes na mesma página.
 */
export function DiamondSeal({ size = 22, id = 'seal' }: { size?: number; id?: string }) {
  return (
    <svg className="seal" width={size * 0.8} height={size} viewBox="0 0 20 25" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff0bf" />
          <stop offset=".5" stopColor="#e2a940" />
          <stop offset="1" stopColor="#94600f" />
        </linearGradient>
      </defs>
      <path
        d="M10 1 19 12.5 10 24 1 12.5z"
        fill={`url(#${id}-g)`}
        stroke="#2e1a04"
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
      <path
        d="M10 4.6 15.4 12.5 10 20.4"
        fill="none"
        stroke="#fff6d6"
        strokeOpacity={0.55}
        strokeWidth={0.9}
      />
    </svg>
  );
}

/**
 * 0.4.16: coração de copas pequeno (do tamanho da antiga bolinha vermelha), vermelho escuro
 * sólido, sem brilho — marca de "ao vivo" no app inteiro.
 */
export function HeartMark({ size = 9, title }: { size?: number; title?: string }) {
  return (
    <svg
      className="heart-mark"
      width={size}
      height={Math.round(size * 0.92)}
      viewBox="0 0 24 22"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <path
        d="M12 21C4 14.5 1 11 1 6.8 1 3.6 3.5 1 6.6 1c2.3 0 4.3 1.3 5.4 3.2C13.1 2.3 15.1 1 17.4 1 20.5 1 23 3.6 23 6.8 23 11 20 14.5 12 21z"
        fill="#a8102a"
      />
    </svg>
  );
}

/** 0.4.16: o olho do ícone do app (contorno dourado, íris de globo) — botões de "Assistir". */
export function AppEye({ size = 18 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      className="app-eye"
      width={Math.round(size * (40 / 24))}
      height={size}
      viewBox="0 0 40 24"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFE7A0" />
          <stop offset=".5" stopColor="#F5B83D" />
          <stop offset="1" stopColor="#C47A16" />
        </linearGradient>
        <radialGradient id={`${id}i`} cx=".42" cy=".38" r=".7">
          <stop offset="0" stopColor="#FFD98A" />
          <stop offset=".45" stopColor="#FF8A1F" />
          <stop offset="1" stopColor="#9E2A08" />
        </radialGradient>
        <clipPath id={`${id}c`}>
          <circle cx="20" cy="12" r="6.6" />
        </clipPath>
      </defs>
      <path
        d="M2.5 12Q20-1.5 37.5 12 20 25.5 2.5 12z"
        fill="#0B0D14"
        stroke={`url(#${id}g)`}
        strokeWidth={3.2}
        strokeLinejoin="round"
      />
      <circle cx="20" cy="12" r="6.6" fill={`url(#${id}i)`} />
      <g
        clipPath={`url(#${id}c)`}
        fill="none"
        stroke="#FFE7B8"
        strokeOpacity={0.7}
        strokeWidth={0.9}
      >
        <ellipse cx="20" cy="12" rx="2.8" ry="6.6" />
        <path d="M13.4 12h13.2" />
      </g>
      <circle cx="20" cy="12" r="2.1" fill="#140A0A" />
      <circle cx="17.8" cy="9.8" r="1.2" fill="#fff" opacity={0.95} />
    </svg>
  );
}

// ── 0.5.0: chat ──────────────────────────────────────────────────────────────

/** Balão de conversa (aba Chat). */
export const IconChat = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 17h-7.5L7 20.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z" />
    <path d="M8 10.2h8M8 13.2h5" />
  </Svg>
);

/** Clipe de papel (mandar arquivo). */
export const IconClip = (p: IconProps) => (
  <Svg {...p}>
    <path d="M16.5 7.5l-7.6 7.6a2 2 0 0 0 2.8 2.8l7.8-7.8a3.6 3.6 0 0 0-5.1-5.1L6.6 12.8a5.2 5.2 0 0 0 7.4 7.4l5.5-5.5" />
  </Svg>
);

/** Carinha (emojis e reagir). */
export const IconSmile = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M8.6 14.2a4.3 4.3 0 0 0 6.8 0" />
    <path d="M9.2 9.6h.01M14.8 9.6h.01" strokeWidth={2.4} />
  </Svg>
);

/** Seta de responder. */
export const IconReply = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10 7.5L5 12l5 4.5" />
    <path d="M5.5 12H14a5 5 0 0 1 5 5v1" />
  </Svg>
);

/** Lixeira (apagar). */
export const IconTrash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l1 12.5h9l1-12.5" />
    <path d="M10.2 10.5v6M13.8 10.5v6" />
  </Svg>
);

/** Seta de enviar. */
export const IconSend = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 12L19.5 5l-4 14-3.3-5.7z" />
    <path d="M12.2 13.3L19.5 5" />
  </Svg>
);

/** Folha de arquivo (cartãozinho de arquivo no chat). */
export const IconFile = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5A.5.5 0 0 1 6.5 20V4a.5.5 0 0 1 .5-.5z" />
    <path d="M14 3.5V8h4" />
  </Svg>
);

/** Seta para baixo (salvar / ir para as mensagens novas). */
export const IconDownload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 4.5v11M7.5 11.5l4.5 4.5 4.5-4.5M5 19.5h14" />
  </Svg>
);

/** Sinal de conexão: 3 tracinhos, acesos conforme o nível (1 a 3; 0 = medindo). */
export function SignalBars({ level, size = 12 }: { level: 0 | 1 | 2 | 3; size?: number }) {
  return (
    <svg
      className={`signal-bars lv${level}`}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      aria-hidden="true"
    >
      <rect x="0.5" y="7.5" width="3" height="4" rx="0.8" className={level >= 1 ? 'on' : ''} />
      <rect x="4.5" y="4.5" width="3" height="7" rx="0.8" className={level >= 2 ? 'on' : ''} />
      <rect x="8.5" y="1" width="3" height="10.5" rx="0.8" className={level >= 3 ? 'on' : ''} />
    </svg>
  );
}

/** 0.5.3: Tela separada (janela comum com barra de título). */
export const IconWindow = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="5" width="17" height="14" rx="1.5" />
    <path d="M3.5 8.8h17M6.2 6.9h.01M8.4 6.9h.01" />
  </Svg>
);
