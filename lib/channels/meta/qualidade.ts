/**
 * F3.2 — o vocabulário da qualidade do número oficial, sem dependência de
 * servidor: a tela importa daqui, o módulo de leitura (`qualidade-do-numero.ts`)
 * reexporta.
 */
export type Qualidade = "GREEN" | "YELLOW" | "RED" | "desconhecida";

/** Limite de 24 h que vale enquanto a Meta não informa o do número. */
export const LIMITE_PRESUMIDO = 250;
