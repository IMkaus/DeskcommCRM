/**
 * O ENVIO RÁPIDO DE UMA CAMPANHA: a rodada manda em RAJADA (migration 0711;
 * ritmo por campanha e janela deslizante na F3.1, migration 9805).
 *
 * ═══ O que muda em relação ao gradual ═══
 *
 * O gradual manda UMA mensagem por número a cada rodada do cron — uma por
 * minuto. Na rápida, a mesma rodada começa um envio a cada `60/ritmo` segundos
 * (`ritmo_por_minuto` da campanha; 20 na campanha nova, até 600) enquanto durar
 * o prazo dela. Cada envio continua sendo o envio de sempre (`rodarUmaCampanha`
 * com o destinatário escolhido): os vetos por pessoa, a lista de exclusão, a
 * janela e os tetos da campanha, a reserva em compare-and-set, o texto na
 * conversa e o ack valem um por um.
 *
 * ═══ Janela deslizante, não lotes fechados ═══
 *
 * Um envio começa assim que chega a vez dele e há vaga (`Semaforo`, dividido
 * por todas as rajadas da rodada), sem esperar os outros terminarem. A vez é
 * uma `Porta`: a da campanha (o ritmo dela, que continua de uma rodada para a
 * outra pelo último `last_attempt_at`) e, no número do parceiro, a da rodada
 * (o teto de requisições dele). Um destinatário em voo nunca é escolhido de
 * novo: a fila local só é reabastecida quando esvazia, sem quem está em voo.
 *
 * ═══ O prazo ═══
 *
 * A rajada para de COMEÇAR envios no prazo da rodada (`prazoDaRodadaMs`); os em
 * voo terminam. Um envio que não responde em `prazoDeUmEnvioMs` devolve a vaga
 * e fica sem desfecho (`sem_desfecho`): o destinatário continua reservado, e
 * quem fecha é o próprio envio quando responder, ou o resgate dos órfãos
 * (`resgate.ts`) — nunca um reenvio. E a rajada para ali: nenhum início novo
 * enquanto a plataforma não responde.
 *
 * ═══ Quando a rajada para antes ═══
 *
 * No primeiro desfecho que vale para todos os envios seguintes: a campanha
 * pausou por falha da plataforma (`pausada:`), a janela fechou ou o teto da
 * campanha chegou (`ritmo:`), o número saiu do ar (`canal:`), o provedor pediu
 * para desacelerar (`limite:` — o destinatário volta para a fila) ou a reserva
 * deu erro de banco, ou a organização parou, ou vieram falhas demais em
 * seguida (`falhasSeguidas`, que pausa a campanha). Insistir nesses casos só repetiria
 * o veto a cada envio. Também para quando alguém pausa ou cancela a campanha
 * pela tela: a pergunta é refeita antes de cada início.
 */

/**
 * O ritmo com que uma campanha rápida NOVA nasce (F3.1, decisão do dono): 20
 * por minuto. O dono sobe pela tela, até 600. Linha antiga, com o ritmo nulo,
 * segue em `RAJADA.ritmoPadraoPorMinuto`, o ritmo que ela já tinha.
 */
export const RITMO_DA_CAMPANHA_NOVA = 20;

/** O ritmo gravado ao criar: o pedido, ou 20 na rápida; fora dela, nulo. */
export function ritmoAoCriar(velocidade: string, pedido: number | null | undefined): number | null {
  return pedido ?? (velocidade === "rapida" ? RITMO_DA_CAMPANHA_NOVA : null);
}

export const RAJADA = {
  /** Ritmo de quem não escolheu (`ritmo_por_minuto` nulo): 6 por segundo, 360 por minuto. */
  ritmoPadraoPorMinuto: 360,
  /** Envios em voo no PROCESSO, somando todas as rajadas da rodada (o pool do banco tem 10). */
  emVooNoProcesso: 24,
  /** Destinatários buscados por vez; a fila local só é reabastecida quando esvazia. */
  tamanhoDoLote: 24,
  /**
   * A rodada para de COMEÇAR envios aos 53 s contados do início da ROTA (o
   * agendador corta a chamada desta rota em 58 s). Os em voo terminam: cada um
   * tem teto de `prazoDeUmEnvioMs`, e 53 + 15 cabe na trava de 90 s.
   */
  prazoDaRodadaMs: 53_000,
  /**
   * Falhas SEGUIDAS, sem nenhum envio bom no meio, que param a rajada e pausam a
   * campanha: com a plataforma fora do ar, a lista inteira viraria falha — e
   * destinatário falho não volta para a fila.
   */
  falhasSeguidasQueParam: 5,
  /** Envio sem resposta neste tempo devolve a vaga e fica sem desfecho (não é reenviado). */
  prazoDeUmEnvioMs: 15_000,
} as const;

const SEM_DESFECHO: DesfechoDeUm = { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "sem_desfecho" };

/** O envio, ou `SEM_DESFECHO` se ele não responder no prazo; o relógio é limpo quando ele termina. */
function comPrazo(envio: Promise<DesfechoDeUm>, ms: number): Promise<DesfechoDeUm> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<DesfechoDeUm>((ok) => {
    relogio = setTimeout(() => ok(SEM_DESFECHO), ms);
  });
  return Promise.race([envio, prazo]).finally(() => clearTimeout(relogio));
}

/** `60/ritmo` s entre inícios. Nulo ou fora de 1..600 = o padrão. */
export function intervaloDoRitmo(ritmoPorMinuto: number | null | undefined): number {
  const r =
    typeof ritmoPorMinuto === "number" && ritmoPorMinuto >= 1 && ritmoPorMinuto <= 600
      ? ritmoPorMinuto
      : RAJADA.ritmoPadraoPorMinuto;
  return 60_000 / r;
}

/** Vagas de envio em voo, divididas por todas as rajadas que o recebem. */
export interface Semaforo {
  tomar(): Promise<void>;
  devolver(): void;
}

export function criarSemaforo(vagas: number): Semaforo {
  let livres = vagas;
  const espera: Array<() => void> = [];
  return {
    async tomar() {
      if (livres > 0) {
        livres -= 1;
        return;
      }
      await new Promise<void>((ok) => espera.push(ok));
    },
    devolver() {
      const proximo = espera.shift();
      if (proximo) proximo();
      else livres += 1;
    },
  };
}

/**
 * Espaçamento mínimo entre INÍCIOS de quem passa por ela. Uma por campanha (o
 * ritmo dela) e, para o parceiro, uma da rodada inteira (o teto dele). Quem
 * chega é atendido em ordem; a espera conta do início anterior, não do fim.
 */
export interface Porta {
  vez(agora: () => number, esperar: (ms: number) => Promise<void>): Promise<void>;
  /** O início anterior, vindo de outra rodada: o primeiro daqui espera a partir dele. */
  comecarDepoisDe(instante: number): void;
}

export function criarPorta(intervaloMs: number): Porta {
  let ultimo = -Infinity;
  let fila: Promise<void> = Promise.resolve();
  return {
    vez(agora, esperar) {
      const minha = fila.then(async () => {
        const falta = ultimo + intervaloMs - agora();
        if (falta > 0) await esperar(falta);
        ultimo = agora();
      });
      fila = minha;
      return minha;
    },
    comecarDepoisDe(instante) {
      if (instante > ultimo) ultimo = instante;
    },
  };
}

export interface DesfechoDeUm {
  enviadas: number;
  pulados: number;
  concluidas: number;
  detalhe: string;
  /** Por onde o envio saiu, quando chegou a sair (o rodízio pode não usar o principal). */
  numero?: string;
}

/** O desfecho da rajada inteira: a soma dos envios e todos os números por onde ela falou. */
export interface DesfechoDaRajada extends DesfechoDeUm {
  numeros: string[];
  /** Parou por `RAJADA.falhasSeguidasQueParam`: quem chama pausa a campanha. */
  falhasSeguidas: boolean;
  /** Algum envio falhou ou ficou sem resposta: quem chama confere a sequência entre rodadas. */
  houveFalha: boolean;
}

export interface DependenciasDaRajada<T> {
  /** Os próximos pendentes, na ordem da fila. Vazio = não há mais ninguém agora. */
  buscarLote: (quantos: number) => Promise<T[]>;
  /** O envio de sempre, para este destinatário. */
  enviarUm: (alvo: T) => Promise<DesfechoDeUm>;
  /** A campanha continua `running`? Pausa e cancelamento pela tela param a rajada. */
  aindaEmAndamento: () => Promise<boolean>;
  /** Sem pendentes: a rodada de sempre decide se conclui ou espera os em voo. */
  concluirSeAcabou: () => Promise<DesfechoDeUm>;
  agora: () => number;
  esperar: (ms: number) => Promise<void>;
  /** O último início desta campanha, de qualquer rodada (`max(last_attempt_at)`), em ms. */
  ultimoInicioAnterior?: () => Promise<number | null>;
  /** Quem é quem, para não começar duas vezes o mesmo destinatário. Padrão: `id`, ou o próprio valor. */
  chave?: (alvo: T) => string;
}

export interface ConfigDaRajada {
  /** `60/ritmo` s, de `intervaloDoRitmo`. */
  intervaloEntreIniciosMs: number;
  tamanhoDoLote: number;
  /** Instante absoluto (ms) em que a rajada para de começar envios. */
  prazoAte: number;
  emVoo: Semaforo;
  /** Portas da RODADA além da da campanha (o teto do parceiro). */
  portas?: Porta[];
}

const chavePadrao = (alvo: unknown): string =>
  alvo && typeof alvo === "object" && "id" in alvo ? String((alvo as { id: unknown }).id) : String(alvo);

// `org_nao_operante` devolve o destinatário a `pending`: sem parar aqui, o lote
// seguinte o escolheria de novo até o prazo acabar. `sem_desfecho` é a Graph
// sem responder: seguir começando envios numa queda deixaria cada destinatário
// sem confirmação, e o resgate os encerra sem reenviar — a queda gastaria a lista.
const PARA_A_RAJADA = /^(pausada:|ritmo:|canal:|limite:|erro_na_reserva|org_nao_operante|sem_desfecho)/;

/** O envio saiu daqui e não deu certo, ou não teve resposta. Veto e espera não contam. */
const FALHOU = /^(enviado:failed|falhou|sem_desfecho)/;

export function envioFalhou(detalhe: string): boolean {
  return FALHOU.test(detalhe);
}

/** O desfecho vale para os envios seguintes também — a rajada não insiste. */
export function desfechoParaARajada(detalhe: string): boolean {
  return PARA_A_RAJADA.test(detalhe);
}

export async function rodarEmRajada<T>(
  dep: DependenciasDaRajada<T>,
  config: ConfigDaRajada,
): Promise<DesfechoDaRajada> {
  const total: DesfechoDaRajada = { enviadas: 0, pulados: 0, concluidas: 0, detalhe: "", numeros: [], falhasSeguidas: false, houveFalha: false };
  const numeros = new Set<string>();
  const motivos = new Map<string, number>();
  const chave = dep.chave ?? chavePadrao;
  let ultimoDetalhe: string | null = null;
  let parada: string | null = null;
  let seguidas = 0;
  const noPrazo = () => dep.agora() < config.prazoAte;

  const somar = (r: DesfechoDeUm) => {
    total.enviadas += r.enviadas;
    total.pulados += r.pulados;
    total.concluidas += r.concluidas;
    const k = r.detalhe.split(":")[0] ?? r.detalhe;
    motivos.set(k, (motivos.get(k) ?? 0) + 1);
    ultimoDetalhe = r.detalhe;
    if (r.numero) numeros.add(r.numero);
    if (r.enviadas > 0) seguidas = 0;
    else if (envioFalhou(r.detalhe)) {
      seguidas += 1;
      total.houveFalha = true;
    }
    if (seguidas >= RAJADA.falhasSeguidasQueParam) {
      total.falhasSeguidas = true;
      parada ??= "falhas_seguidas";
    }
  };

  // O ritmo da campanha é uma porta só dela; entre rodadas, o primeiro início
  // espera o último da rodada anterior + 60/ritmo — sem isto, cada tique
  // começaria com um envio "de graça" e a janela móvel de 60 s passaria do ritmo.
  const daCampanha = criarPorta(config.intervaloEntreIniciosMs);
  const anterior = dep.ultimoInicioAnterior ? await dep.ultimoInicioAnterior() : null;
  if (anterior !== null) daCampanha.comecarDepoisDe(anterior);
  const portas = [daCampanha, ...(config.portas ?? [])];
  const aVez = async () => {
    for (const p of portas) await p.vez(dep.agora, dep.esperar);
  };

  const fila: T[] = [];
  const emVoo = new Map<string, Promise<void>>();
  let erroDoEnvio: { err: unknown } | null = null;

  while (parada === null && noPrazo()) {
    if (fila.length === 0) {
      // Reabastece só quando esvazia, sem quem está em voo: um destinatário
      // buscado de novo antes de a reserva dele gravar gastaria uma vaga com
      // `ja_reservado`.
      // Pede também quantos estão em voo: os ainda não reservados voltam na
      // busca e saem pelo filtro, sem encolher o lote.
      let lote: T[];
      try {
        lote = (await dep.buscarLote(config.tamanhoDoLote + emVoo.size)).filter((a) => !emVoo.has(chave(a)));
      } catch (err) {
        // Sobe como a exceção de um envio: só depois dos em voo.
        erroDoEnvio ??= { err };
        break;
      }
      if (lote.length === 0) {
        if (emVoo.size > 0) {
          await Promise.race(emVoo.values());
          continue;
        }
        somar(await dep.concluirSeAcabou());
        parada = "sem_pendentes";
        break;
      }
      fila.push(...lote);
    }

    // A vaga ANTES da vez: a porta carimba o início quando abre, e com as vagas
    // lotadas por outra campanha o início real atrasaria em relação ao carimbo —
    // o seguinte sairia colado nele, e a janela de 60 s passaria do ritmo.
    await config.emVoo.tomar();
    // A pergunta "ainda em andamento?" corre JUNTO com a espera da vez: pausar
    // pela tela para antes do próximo início sem atrasar o ritmo.
    const [vivo] = await Promise.all([dep.aindaEmAndamento(), aVez()]);
    if (!vivo || parada !== null || !noPrazo()) {
      config.emVoo.devolver();
      if (!vivo) parada = "fora_de_andamento";
      break;
    }

    const alvo = fila.shift()!;
    const k = chave(alvo);
    // A Graph que não responde seguraria a vaga até o teto do fetch (minutos).
    // Passado o prazo, a vaga volta e o envio segue sozinho: o desfecho dele,
    // quando chegar, grava a mensagem e o destinatário como sempre.
    const envio = comPrazo(dep.enviarUm(alvo), RAJADA.prazoDeUmEnvioMs)
      .then((r) => {
        somar(r);
        if (desfechoParaARajada(r.detalhe) && parada === null) parada = r.detalhe;
      })
      .catch((err: unknown) => {
        // Como antes da janela deslizante: a exceção do envio sobe para a
        // rodada (que registra `erro` na campanha) — mas só depois dos em voo.
        erroDoEnvio ??= { err };
        parada ??= "erro";
      })
      .finally(() => {
        config.emVoo.devolver();
        emVoo.delete(k);
      });
    emVoo.set(k, envio);
  }

  // Os em voo terminam antes do desfecho: o número continua ocupado até lá.
  await Promise.allSettled(emVoo.values());
  if (erroDoEnvio) throw (erroDoEnvio as { err: unknown }).err;

  // Nada saiu e ninguém foi pulado: a rajada não usou o número. O desfecho volta
  // CRU (`ritmo:*`, `aguardando`…), para a rodada decidir se o número fica ocupado
  // pela mesma régua da gradual (`ocupaONumero`, #3102) — embrulhado em
  // `rajada:0:…`, a campanha rápida parada no próprio teto seguraria a vez das
  // outras do mesmo número.
  total.numeros = [...numeros];
  if (total.enviadas === 0 && total.pulados === 0 && ultimoDetalhe !== null) {
    total.detalhe = ultimoDetalhe;
    return total;
  }

  const resumo = [...motivos].map(([k, n]) => `${k}×${n}`).join(",");
  total.detalhe = `rajada:${total.enviadas}${resumo ? `(${resumo})` : ""}${parada ? `:${parada}` : ":prazo"}`;
  return total;
}
