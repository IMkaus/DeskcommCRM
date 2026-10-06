/**
 * "DIGITANDO…" DURANTE O PROCESSAMENTO DO TURNO — provado no turno de verdade.
 *
 * ─── O defeito ──────────────────────────────────────────────────────────────
 *
 * `esperarComoHumano` só acendia o indicador quando AINDA faltava espera. Um turno
 * leva 8–30s de modelo, então a espera sobrava zero e o cliente via silêncio e,
 * de repente, a mensagem. O helper `iniciarDigitando` (testado à parte) resolve a
 * repetição; ESTE arquivo prova a FIAÇÃO no turno, executando o
 * `executarTurnoDoAgente` real por `createInboundTurnHandler` — com o banco, o
 * modelo e o canal dublados. Não é leitura de fonte: se o turno parar de acender
 * (ou deixar de apagar), estes casos reprovam por comportamento.
 *
 * O que está preso:
 *   1. turno ao vivo acende ANTES de o modelo (e portanto ANTES de qualquer envio)
 *      e renova enquanto o modelo trabalha;
 *   2. apaga quando o laço do modelo termina — a chamada de fechamento (checkpoint)
 *      roda DEPOIS da resposta, e renovar ali faria o "digitando" reaparecer
 *      depois da mensagem;
 *   3. apaga em TODA saída, inclusive a que lança (o `finally`);
 *   4. não acende para contato que pediu para parar (STOP/opt-out), nem para
 *      anonimizado, nem em turno que não responde o cliente, nem em canal sem
 *      presença;
 *   5. o envio da resposta também apaga (a mensagem que chega limpa o indicador).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  runModelCall: vi.fn(),
  resolveTurn: vi.fn(),
  handoff: vi.fn(),
}));

vi.mock('@/lib/agent-engine/edge/llm/run-model-call', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runModelCall: mocks.runModelCall,
}));
vi.mock('@/lib/agent-engine/agent/resolve-turn-agent', () => ({
  resolveConversationTurn: mocks.resolveTurn,
}));
vi.mock('@/lib/agent-engine/agent/human-handoff', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isLeadInHandoff: mocks.handoff,
}));
vi.mock('@/lib/atendimento/fronteira-server', () => ({
  currentExecutionBoundary: () => undefined,
  setExecutionAgentOperation: vi.fn(),
  guardServiceEffect: vi.fn(),
}));
vi.mock('@/lib/agent-engine/guardrails/camadas-da-org', () => ({
  lerCamadasDaOrg: vi.fn(async () => ({})),
  camadaLigada: vi.fn(() => false),
}));
vi.mock('@/lib/agent-engine/agent/fuso-da-org', () => ({
  fusoDaOrganizacao: vi.fn(async () => 'UTC'),
}));
vi.mock('@/lib/ai/elegibilidade/consulta-pg', () => ({
  decidirElegibilidadeDaConversa: vi.fn(async () => null),
}));
vi.mock('@/lib/agent-engine/pacing/store', () => ({
  loadChannelKnobs: vi.fn(async () => ({ knobs: {} })),
}));
vi.mock('@/lib/agent-engine/pacing/engine', () => ({
  janelaDeEnvioAberta: () => true,
  proximaAberturaDaJanela: vi.fn(),
}));
vi.mock('@/lib/agent-engine/pacing/aviso-de-janela', () => ({
  resolverAvisoDeJanela: vi.fn(async () => 0),
  avisarJanelaFechada: vi.fn(),
}));
vi.mock('@/lib/agent-engine/agent/playbook', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadPlaybook: vi.fn(async () => ({ prompt: 'Você é a atendente.' })),
}));

import {
  createInboundTurnHandler,
  runAgentPreview,
  type InboundTurnDeps,
} from '@/lib/agent-engine/agent/inbound-turn';
import type { TurnPreview } from '@/lib/agent-engine/agent/preview';
import { DIGITANDO_INTERVALO_PADRAO_MS } from '@/lib/agent-engine/agent/digitando-durante-o-turno';

const ID = {
  org: '11000000-0000-4000-8000-000000000001',
  contact: '11000000-0000-4000-8000-000000000002',
  conversation: '11000000-0000-4000-8000-000000000003',
  channel: '11000000-0000-4000-8000-000000000004',
  job: '11000000-0000-4000-8000-000000000005',
  message: '11000000-0000-4000-8000-000000000006',
  event: '11000000-0000-4000-8000-000000000007',
};

function jobDoTipo(kind: string) {
  return {
    id: ID.job,
    organization_id: ID.org,
    contact_id: ID.contact,
    kind,
    payload: {
      conversation_id: ID.conversation,
      contact_id: ID.contact,
      channel_session_id: ID.channel,
      inbound_message_id: ID.message,
      crm_event_id: ID.event,
    },
  };
}

/** Banco dublado: só o contato e o histórico têm conteúdo; o resto devolve vazio. */
function bancoDublado(contato: Record<string, unknown> = {}) {
  return {
    query: vi.fn(async (sql: string) => {
      if (/from contacts where organization_id = \$1 and id = \$2/.test(sql)) {
        return {
          rows: [
            {
              name: 'Cliente',
              display_name: null,
              email: null,
              phone_number: '5511999990000',
              tags: [],
              is_blocked: false,
              source: 'whatsapp',
              consent: {},
              is_anonymized: false,
              ...contato,
            },
          ],
        };
      }
      if (/direction in \('inbound', 'outbound'\)/.test(sql)) {
        return {
          rows: [
            {
              direction: 'inbound',
              type: 'text',
              body: 'Oi, vocês atendem sábado?',
              media_url: null,
              media_storage_path: null,
              media_mime: null,
              media_derived_text: null,
              sent_at: new Date('2026-10-02T12:00:00.000Z'), // o pg devolve Date
            },
          ],
        };
      }
      return { rows: [] };
    }),
  };
}

const RESPOSTA_DO_MODELO = {
  result: { response: { messages: [] }, text: '' },
  model: 'modelo-de-teste',
  callId: null,
};

function canalDublado(comPresenca = true) {
  const signalTyping = vi.fn(async () => undefined);
  return {
    signalTyping,
    adapter: {
      channel: 'canal-de-teste',
      send: vi.fn(),
      sessionHealth: vi.fn(),
      capabilities: () => ({ freeformAnytime: true, serviceWindowHours: null }),
      costPerMessage: () => ({ perMessageUsdCents: 0, model: 'flat' as const }),
      ...(comPresenca ? { signalTyping } : {}),
    },
  };
}

function depsCom(canal: ReturnType<typeof canalDublado>['adapter']): InboundTurnDeps {
  return {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    llmCfg: {},
    crmCfg: {},
    registry: {},
    channel: () => canal,
    sleep: async () => undefined,
    clock: () => new Date('2026-10-02T15:00:00.000Z'),
    knobs: {
      historyLimit: 20,
      maxContextTokens: 1000,
      notesIndexMaxTokens: 500,
      maxSteps: 5,
      queuedRetryDelayMs: 1000,
      breaker: {
        exactFailureWarn: 2,
        exactFailureBlock: 3,
        sameToolFailureWarn: 3,
        sameToolFailureHalt: 5,
        noProgressWarn: 3,
        noProgressBlock: 5,
      },
    },
  } as unknown as InboundTurnDeps;
}

async function rodarTurno(
  deps: InboundTurnDeps,
  pool: ReturnType<typeof bancoDublado>,
  kind = 'inbound_turn',
) {
  await createInboundTurnHandler(deps)(jobDoTipo(kind) as never, pool as never, {
    workerId: 'worker',
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // Só o intervalo é falso: o resto do turno usa promises e `performance.now`.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  mocks.handoff.mockResolvedValue(false);
  mocks.resolveTurn.mockResolvedValue({
    config: null,
    routerId: null,
    intentName: null,
    confidence: null,
    outcome: 'default',
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('turno ao vivo — "digitando…" enquanto o modelo trabalha', () => {
  it('acende ANTES de o modelo rodar e renova enquanto ele trabalha', async () => {
    const canal = canalDublado();
    const ordem: string[] = [];
    canal.signalTyping.mockImplementation(async () => {
      ordem.push('digitando');
    });
    mocks.runModelCall
      .mockImplementationOnce(async () => {
        ordem.push('modelo');
        // 25s de modelo: o sinal do WhatsApp (~25s) teria expirado se só
        // acendêssemos uma vez.
        await vi.advanceTimersByTimeAsync(2 * DIGITANDO_INTERVALO_PADRAO_MS + 1);
        return RESPOSTA_DO_MODELO;
      })
      .mockRejectedValueOnce(new Error('fim do cenário (fechamento)'));

    await expect(rodarTurno(depsCom(canal.adapter), bancoDublado())).rejects.toThrow(
      'fim do cenário',
    );

    // A resposta ao cliente sai de dentro desta chamada (tool send_message):
    // acender antes dela é acender antes do envio.
    expect(ordem[0]).toBe('digitando');
    expect(ordem.indexOf('digitando')).toBeLessThan(ordem.indexOf('modelo'));
    expect(canal.signalTyping).toHaveBeenCalledTimes(3); // 0s, 10s, 20s
    expect(canal.signalTyping).toHaveBeenCalledWith({
      tenantId: ID.org,
      conversationId: ID.conversation,
    });
  });

  it('apaga quando o laço do modelo termina: o fechamento (checkpoint) não renova', async () => {
    const canal = canalDublado();
    let contagemAoSairDoModelo = -1;
    let contagemNoFechamento = -1;
    mocks.runModelCall
      .mockImplementationOnce(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
        return RESPOSTA_DO_MODELO;
      })
      .mockImplementationOnce(async () => {
        contagemAoSairDoModelo = canal.signalTyping.mock.calls.length;
        // O fechamento roda DEPOIS de a resposta ter saído. Se o laço seguisse
        // vivo aqui, o "digitando…" reapareceria depois da mensagem.
        await vi.advanceTimersByTimeAsync(5 * DIGITANDO_INTERVALO_PADRAO_MS);
        contagemNoFechamento = canal.signalTyping.mock.calls.length;
        throw new Error('fim do cenário (fechamento)');
      });

    await expect(rodarTurno(depsCom(canal.adapter), bancoDublado())).rejects.toThrow(
      'fim do cenário',
    );

    expect(contagemAoSairDoModelo).toBe(1);
    expect(contagemNoFechamento).toBe(contagemAoSairDoModelo);
  });

  it('apaga também quando o turno LANÇA no meio (o finally cobre a saída com erro)', async () => {
    const canal = canalDublado();
    mocks.runModelCall.mockRejectedValueOnce(new Error('modelo fora do ar'));

    await expect(rodarTurno(depsCom(canal.adapter), bancoDublado())).rejects.toThrow(
      'modelo fora do ar',
    );
    expect(canal.signalTyping).toHaveBeenCalledTimes(1);

    // Mais de um minuto depois, nada renovou: o laço morreu junto com o turno.
    await vi.advanceTimersByTimeAsync(6 * DIGITANDO_INTERVALO_PADRAO_MS);
    expect(canal.signalTyping).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('canal sem presença: o turno segue normalmente, sem laço nenhum', async () => {
    const canal = canalDublado(false);
    mocks.runModelCall
      .mockResolvedValueOnce(RESPOSTA_DO_MODELO)
      .mockRejectedValueOnce(new Error('fim do cenário (fechamento)'));

    await expect(rodarTurno(depsCom(canal.adapter), bancoDublado())).rejects.toThrow(
      'fim do cenário',
    );
    expect(mocks.runModelCall).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('presença que FALHA não derruba o turno', async () => {
    const canal = canalDublado();
    canal.signalTyping.mockRejectedValue(new Error('canal_500'));
    mocks.runModelCall
      .mockResolvedValueOnce(RESPOSTA_DO_MODELO)
      .mockRejectedValueOnce(new Error('fim do cenário (fechamento)'));

    // Chega ao fechamento: o erro que sobe é o do cenário, nunca o da presença.
    await expect(rodarTurno(depsCom(canal.adapter), bancoDublado())).rejects.toThrow(
      'fim do cenário',
    );
    expect(canal.signalTyping).toHaveBeenCalledTimes(1);
  });
});

describe('quem NÃO deve ver "digitando…"', () => {
  it('contato bloqueado (STOP/opt-out): nunca sinaliza', async () => {
    const canal = canalDublado();
    mocks.runModelCall
      .mockResolvedValueOnce(RESPOSTA_DO_MODELO)
      .mockRejectedValueOnce(new Error('fim do cenário (fechamento)'));

    await expect(
      rodarTurno(depsCom(canal.adapter), bancoDublado({ is_blocked: true })),
    ).rejects.toThrow('fim do cenário');
    expect(canal.signalTyping).not.toHaveBeenCalled();
  });

  it('contato anonimizado (LGPD): nunca sinaliza', async () => {
    const canal = canalDublado();
    mocks.runModelCall
      .mockResolvedValueOnce(RESPOSTA_DO_MODELO)
      .mockRejectedValueOnce(new Error('fim do cenário (fechamento)'));

    await expect(
      rodarTurno(depsCom(canal.adapter), bancoDublado({ is_anonymized: true })),
    ).rejects.toThrow('fim do cenário');
    expect(canal.signalTyping).not.toHaveBeenCalled();
  });

  it('lead em handoff humano: o turno nem começa, e nada é sinalizado', async () => {
    const canal = canalDublado();
    mocks.handoff.mockResolvedValue(true);

    await rodarTurno(depsCom(canal.adapter), bancoDublado());

    expect(mocks.runModelCall).not.toHaveBeenCalled();
    expect(canal.signalTyping).not.toHaveBeenCalled();
  });

  it('follow-up proativo: o cliente não está esperando resposta, não acende', async () => {
    const canal = canalDublado();
    mocks.runModelCall
      .mockResolvedValueOnce(RESPOSTA_DO_MODELO)
      .mockRejectedValueOnce(new Error('fim do cenário (fechamento)'));
    const deps = depsCom(canal.adapter);

    // `followup_turn` não passa por `createInboundTurnHandler`: vai direto ao
    // `runAgentTurn`, que é o mesmo caminho do turno.
    const { runAgentTurn } = await import('@/lib/agent-engine/agent/inbound-turn');
    await expect(
      runAgentTurn(
        deps,
        jobDoTipo('followup_turn') as never,
        bancoDublado() as never,
        { workerId: 'worker' },
        {
          channelSessionId: ID.channel,
          conversationId: ID.conversation,
          inboundMessageId: ID.message,
          buildOpening: () => 'abertura',
        } as never,
      ),
    ).rejects.toThrow('fim do cenário');
    expect(canal.signalTyping).not.toHaveBeenCalled();
  });
});

describe('prévia (sandbox/assistido): nunca toca o WhatsApp', () => {
  it('nem constrói o canal, nem sinaliza — mesmo com canal injetado e contato sem bloqueio', async () => {
    const canal = canalDublado();
    const fabrica = vi.fn(() => canal.adapter);
    const deps = { ...depsCom(canal.adapter), channel: fabrica } as InboundTurnDeps;
    mocks.runModelCall
      .mockResolvedValueOnce(RESPOSTA_DO_MODELO)
      .mockRejectedValueOnce(new Error('fim do cenário (fechamento)'));

    const preview = {
      kind: 'sandbox',
      organizationId: ID.org,
      runId: ID.job,
      agent: {
        agentId: 'agente',
        versionId: 'versao',
        model: 'modelo-de-teste',
        provider: 'anthropic',
        credentialId: null,
        systemPrompt: 'Você é a atendente.',
        toolIds: [],
        maxSteps: 3,
        historyMessageWindow: 20,
        historyTokenWindow: 1000,
        casesEnabled: false,
        splitMessages: false,
        splitMaxChars: 600,
        operatorEnabled: false,
        operatorToolIds: [],
        knowledgeSourceIds: [],
        handoffKeywords: [],
        janelaDeAtendimento: null,
        multimodalInput: false,
        activeKbVersionId: null,
      },
      context: {
        ok: true,
        tokenCount: 1,
        lgpd: {
          isAnonymized: false,
          isProspecting: false,
          legalBasis: { basis: null, legalBasisRef: null, consentGranted: false, dataOrigin: null },
        },
        context: {
          lead_id: 'cenario',
          conversation_id: null,
          contact: { name: 'Cenário', phone: null, email: null, tags: [], is_blocked: false },
          last_human_decision: null,
          messages: [
            { direction: 'inbound', body: 'Oi, vocês atendem sábado?', sent_at: '2026-10-02T12:00:00.000Z' },
          ],
        },
      },
      contactId: null,
      channelId: null,
      gateContext: {},
      result: {
        candidates: [],
        proposals: [],
        impediments: [],
        restrictions: [],
      },
    } as unknown as TurnPreview;

    await expect(runAgentPreview(deps, bancoDublado() as never, preview)).rejects.toThrow(
      'fim do cenário',
    );

    // Chegou ao modelo (o cenário é válido) e, ainda assim, nada de presença.
    expect(mocks.runModelCall).toHaveBeenCalledTimes(2);
    expect(fabrica).not.toHaveBeenCalled();
    expect(canal.signalTyping).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

/**
 * O ENVIO DA RESPOSTA TAMBÉM APAGA — fiação, porque o corpo do `send_message`
 * roda a cadeia `before_send` inteira (advisory lock do número, ledger, banco) e
 * não cabe num dublê honesto. Depois de a mensagem sair o modelo ainda gasta um
 * passo de texto final; sem esta parada, uma renovação que caísse nessa janela
 * faria o "digitando…" reaparecer DEPOIS da mensagem. Mesmo recorte e mesmo
 * controle negativo de `atraso-humano-nao-afrouxa-o-anti-ban.test.ts`.
 */
describe('fiação — o envio da resposta apaga o "digitando…"', () => {
  const FONTE = readFileSync(join(process.cwd(), 'lib/agent-engine/agent/inbound-turn.ts'), 'utf8');

  function paradaNoEnvio(fonte: string): boolean {
    const i = fonte.indexOf('send: async (finalBody: string) => {');
    if (i === -1) return false;
    const janela = fonte.slice(i, i + 2400);
    return /\} finally \{[^}]*digitando\?\.parar\(\);/.test(janela);
  }

  it('o callback `send` do send_message para o laço num finally', () => {
    expect(paradaNoEnvio(FONTE)).toBe(true);
  });

  it('controle negativo: sem a parada no finally, o detector acusa', () => {
    // Tira só a PRIMEIRA parada depois do `send:` — a do callback.
    const i = FONTE.indexOf('send: async (finalBody: string) => {');
    const sabotado = FONTE.slice(0, i) + FONTE.slice(i).replace('digitando?.parar();', 'void 0;');
    expect(sabotado).not.toBe(FONTE);
    expect(paradaNoEnvio(sabotado)).toBe(false);
  });
});
