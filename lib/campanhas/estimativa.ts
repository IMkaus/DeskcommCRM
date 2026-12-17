/**
 * Quando a campanha termina — F3.4 (spec §4: "tempo estimado antes e durante").
 *
 * Puro e sem frase: devolve o desfecho estruturado, e a tela escreve a frase por
 * `t()`. Simula hora a hora porque tudo o que segura o envio vira em hora cheia:
 * a janela é `inicioHora`–`fimHora`, o teto diário zera à meia-noite local e o
 * teto horário conta por hora. Fusos de meia hora erram a janela em 30 min — é
 * estimativa ("cerca de"), não agenda.
 *
 * Aquecimento e teto do canal entram pelo `tetoDiario` (quem chama passa o menor
 * entre o da campanha e o do número). O limite de 24 h da Meta é janela MÓVEL:
 * o que saiu libera 25 h depois (uma hora de folga, para a estimativa errar para
 * mais, nunca prometer cedo).
 */
import { horaNoFuso } from "./relogio";

export interface EntradaDaEstimativa {
  restantes: number;
  /** Ritmo efetivo, de `ritmoPorMinutoEfetivo`. 0 = desconhecido. */
  porMinuto: number;
  agora: Date;
  fuso: string;
  janela: { inicioHora: number; fimHora: number } | null;
  tetoDiario: number | null;
  enviadasHoje: number;
  tetoHorario: number | null;
  /** Limite de contatos em 24 h da Meta (o menor entre os números). `null` = não se aplica. */
  limiteMeta24h: number | null;
  usadosMeta24h: number;
}

export type Estimativa =
  | { tipo: "nada" }
  | { tipo: "sem_previsao" }
  | { tipo: "aguardando_limite" }
  | {
      tipo: "estimado";
      minutos: number;
      terminaEm: Date;
      foraDaJanelaAgora: boolean;
      esbarraNoLimiteMeta: boolean;
    };

const HORA = 3_600_000;
const HORIZONTE_HORAS = 60 * 24;
const LIBERA_EM_HORAS = 25;

export function estimarTermino(e: EntradaDaEstimativa): Estimativa {
  if (e.restantes <= 0) return { tipo: "nada" };
  if (!(e.porMinuto > 0)) return { tipo: "sem_previsao" };
  if (e.limiteMeta24h !== null && e.usadosMeta24h >= e.limiteMeta24h) return { tipo: "aguardando_limite" };

  const dentro = (h: number) => !e.janela || (h >= e.janela.inicioHora && h < e.janela.fimHora);
  const inicio = e.agora.getTime();
  const enviadosPorHora: number[] = [];
  let faltam = e.restantes;
  let hoje = e.enviadasHoje;
  let esbarra = false;
  let t = inicio;

  for (let i = 0; i < HORIZONTE_HORAS; i++) {
    const fimDaHora = (Math.floor(t / HORA) + 1) * HORA;
    const hora = horaNoFuso(new Date(t), e.fuso);
    if (i > 0 && hora === 0) hoje = 0;

    let cabe = 0;
    if (dentro(hora)) {
      cabe = Math.floor(((fimDaHora - t) / 60_000) * e.porMinuto);
      if (e.tetoHorario !== null) cabe = Math.min(cabe, e.tetoHorario);
      if (e.tetoDiario !== null) cabe = Math.min(cabe, Math.max(0, e.tetoDiario - hoje));
      if (e.limiteMeta24h !== null) {
        const usados =
          (i < LIBERA_EM_HORAS ? e.usadosMeta24h : 0) +
          enviadosPorHora.slice(Math.max(0, i - LIBERA_EM_HORAS + 1)).reduce((a, b) => a + b, 0);
        const sobra = Math.max(0, e.limiteMeta24h - usados);
        if (sobra < Math.min(cabe, faltam)) esbarra = true;
        cabe = Math.min(cabe, sobra);
      }
    }

    const vai = Math.min(cabe, faltam);
    enviadosPorHora.push(vai);
    hoje += vai;
    faltam -= vai;
    if (faltam === 0) {
      const terminaEm = new Date(t + Math.ceil((vai / e.porMinuto) * 60_000));
      return {
        tipo: "estimado",
        minutos: Math.ceil((terminaEm.getTime() - inicio) / 60_000),
        terminaEm,
        foraDaJanelaAgora: !dentro(horaNoFuso(e.agora, e.fuso)),
        esbarraNoLimiteMeta: esbarra,
      };
    }
    t = fimDaHora;
  }
  return { tipo: "sem_previsao" };
}

/**
 * O ritmo que a estimativa usa: o MEDIDO quando há amostra (≥ 20 envios nos
 * últimos 10 min), senão o configurado, senão o derivado do intervalo (faixa
 * aleatória = média de mínimo e máximo, que é o que o sorteio tende a dar).
 */
export function ritmoPorMinutoEfetivo(r: {
  configuradoPorMinuto?: number | null;
  intervaloSegundos?: number | null;
  intervaloMaxSegundos?: number | null;
  enviadosUltimos10Min?: number;
}): number {
  if ((r.enviadosUltimos10Min ?? 0) >= 20) return (r.enviadosUltimos10Min as number) / 10;
  if (r.configuradoPorMinuto && r.configuradoPorMinuto > 0) return r.configuradoPorMinuto;
  if (r.intervaloSegundos && r.intervaloSegundos > 0) {
    const max = r.intervaloMaxSegundos && r.intervaloMaxSegundos > r.intervaloSegundos ? r.intervaloMaxSegundos : r.intervaloSegundos;
    return 60 / ((r.intervaloSegundos + max) / 2);
  }
  return 0;
}
