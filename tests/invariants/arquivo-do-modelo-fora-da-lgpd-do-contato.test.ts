/**
 * F2.2 — O ARQUIVO DO MODELO NÃO É DADO DO CONTATO.
 *
 * Desde a F2.2 a mensagem de modelo com imagem no cabeçalho guarda QUAL arquivo
 * saiu em `metadata.template_media = { path, mime }` — e nunca em
 * `media_storage_path`. O arquivo (`<org>/templates/…`) é a peça de marketing
 * do próprio modelo, que segue sendo usada por toda conversa depois desta.
 *
 * Duas garras de LGPD apagam arquivo, e nenhuma pode alcançá-lo:
 *   - a cascata de redação do contato enfileira só `media_storage_path` das
 *     mensagens dele — e zera o `metadata`, levando o ponteiro embora;
 *   - a varredura de órfãos só olha `<org>/<conversa>/…` e `<org>/avatars/…`.
 *
 * Se um dia alguém passar a ler `metadata.template_media` na cascata, ou a
 * varredura passar a ver `templates/`, a imagem do modelo some para todos os
 * contatos por causa do pedido de um só.
 */
import { beforeEach, describe, expect, it } from "vitest";

import { GOV_CONTACT_1, GOV_CONV_UNASSIGNED, GOV_ORG, GOV_SESSION, lastLine, seedGov, sql } from "./gov-helpers";

const ORG = GOV_ORG;
const CONTATO = GOV_CONTACT_1;
const CONVERSA = GOV_CONV_UNASSIGNED;
const PEDIDO = "f2200000-0000-4000-8000-00000000000f";
const MENSAGEM = "f2200000-0000-4000-8000-000000000001";
const ARQUIVO = `${ORG}/templates/oferta-da-semana.jpg`;

const conta = (q: string) => Number(lastLine(sql(q)));
const naFila = () =>
  conta(`select count(*) from storage_redaction_queue where bucket = 'whatsapp-media' and object_path = '${ARQUIVO}'`);

beforeEach(() => {
  seedGov();
  sql(`
    insert into storage.buckets (id, name) values ('whatsapp-media', 'whatsapp-media')
      on conflict (id) do nothing;
    delete from storage_redaction_queue where organization_id = '${ORG}';
    delete from storage.objects where name like '${ORG}/%';
    delete from messages where id = '${MENSAGEM}';
    insert into lgpd_requests (id, organization_id, request_type, source, scope, due_at)
      values ('${PEDIDO}', '${ORG}', 'redact', 'manual', 'contact', now() + interval '15 days')
      on conflict (id) do nothing;
    update contacts set is_anonymized = false, anonymized_at = null
      where id = '${CONTATO}' and organization_id = '${ORG}';
    -- O arquivo existe há dias (passa a carência de um dia da varredura).
    insert into storage.objects (bucket_id, name, metadata, created_at)
      values ('whatsapp-media', '${ARQUIVO}', '{"size": 1000}'::jsonb, now() - interval '5 days');
    -- A mensagem de modelo, como o handler grava: ponteiro no metadata, coluna nula.
    insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                          type, direction, status, body, sent_via, sent_at, media_storage_path, metadata)
      values ('${MENSAGEM}', '${ORG}', '${CONVERSA}', '${GOV_SESSION}', '${CONTATO}',
              'template', 'outbound', 'sent', 'Olá Maria! A oferta da semana chegou.', 'crm', now() - interval '5 days',
              null, '{"template_media": {"path": "${ARQUIVO}", "mime": "image/jpeg"}}'::jsonb);
  `);
});

describe("F2.2 — o arquivo do modelo fora da LGPD do contato", () => {
  it("⭐ anonimizar o contato zera o ponteiro e NÃO enfileira o arquivo do modelo", () => {
    const saida = JSON.parse(
      lastLine(sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${CONTATO}', '${PEDIDO}');`)),
    );
    expect(saida.already_anonymized).toBe(false);

    expect(naFila(), "o arquivo é do modelo, não do contato").toBe(0);
    expect(
      lastLine(sql(`select coalesce(metadata->'template_media', 'null'::jsonb)::text from messages where id = '${MENSAGEM}';`)),
      "o ponteiro na mensagem do contato some com o metadata",
    ).toBe("null");
    expect(conta(`select count(*) from storage.objects where bucket_id = 'whatsapp-media' and name = '${ARQUIVO}'`)).toBe(1);
  });

  it("a varredura de órfãos não toma o arquivo do modelo por órfão", () => {
    // Nenhuma mensagem aponta o caminho em `media_storage_path` — se a pasta
    // `templates/` entrasse na varredura, seria o primeiro da fila.
    sql(`select public.fn_enfileirar_midia_vencida(500);`);
    expect(naFila()).toBe(0);
  });
});
