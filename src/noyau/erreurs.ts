/** Erreur attendue : le message s'adresse à Claude et dit quoi corriger. */
export class ErreurRude extends Error {
  readonly aide: string | undefined;
  constructor(message: string, aide?: string) {
    super(message);
    this.name = 'ErreurRude';
    this.aide = aide;
  }
}

export const messageDe = (e: unknown) => (e instanceof Error ? e.message : String(e));
