/**
 * Perfis: permitem abrir duas cópias do programa no mesmo computador, cada uma com seus
 * próprios dados (útil para testar "duas pessoas" sem um segundo PC).
 *
 *   "Trickster.exe" --perfil=teste2
 */

const PROFILE_RE = /^[a-z0-9_-]{1,32}$/i;
export const DEFAULT_PROFILE = 'principal';

export function parseProfileArg(argv: readonly string[]): string {
  for (const arg of argv) {
    const m = /^--perfil=(.*)$/.exec(arg);
    if (m) {
      const name = m[1] ?? '';
      // Nome inválido é ignorado (evita caminhos estranhos como "../").
      return PROFILE_RE.test(name) ? name.toLowerCase() : DEFAULT_PROFILE;
    }
  }
  return DEFAULT_PROFILE;
}
