/**
 * A NOSSA PARTE do modelo: o que o CRM sabe e a Meta não devolve (a categoria
 * pedida, o mapa de campos e o arquivo do cabeçalho, migration 9800; o nome como
 * foi digitado, migration 9807).
 *
 * Grava logo depois do `ok` da Meta e ANTES do sincronizar, por três motivos:
 * se o sincronizar falhar, o modelo já está na lista e a pessoa não cria de
 * novo; o sincronizar vê o arquivo já guardado e não baixa uma cópia dele; e a
 * categoria pedida fica na linha, então a Meta trocando-a na criação aparece
 * como troca, com a anterior registrada.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Json } from "@/lib/database.types";

import { numerosDoCorpo } from "../limites-do-modelo";
import { arquivoDoCabecalho, caminhoNoStorage } from "../arquivo-do-modelo";
import { lerConteudo } from "../template-conteudo";
import { slugDoNome } from "./apresentacao-do-modelo";
import { camposBatemComOCorpo, camposDoModelo, type CamposDoModelo } from "./campos-do-modelo";
import { hashContract } from "./contract-hash";

interface Alvo {
  organizationId: string;
  wabaId: string;
  name: string;
  language: string;
}

const numeros = (corpo: string | null) => numerosDoCorpo(corpo ?? "").join(",");

/**
 * `undefined` = não mexer na coluna. O link da própria Meta volta na edição de
 * um modelo sincronizado, e nesse caso o arquivo guardado continua valendo.
 */
function colunasDaMidia(
  components: unknown,
  organizationId: string,
): { header_media_path?: string | null; header_media_mime?: string | null } {
  const header = lerConteudo(components).header;
  if (!header || header.formato === "TEXT") return { header_media_path: null, header_media_mime: null };
  const caminho = header.midiaUrl ? caminhoNoStorage(header.midiaUrl) : null;
  const arquivo = caminho ? arquivoDoCabecalho(caminho, organizationId) : null;
  return arquivo ? { header_media_path: caminho, header_media_mime: arquivo.mime } : {};
}

const mapa = (components: unknown, campos: CamposDoModelo | null): Json =>
  campos && Object.keys(campos).length > 0 ? { corpo: lerConteudo(components).body ?? "", campos } : null;

export async function gravarModeloCriado(
  admin: SupabaseClient,
  alvo: Alvo,
  m: { category: string; components: unknown[]; campos: CamposDoModelo | null; nome: string | null },
): Promise<void> {
  const agora = new Date().toISOString();
  const { error } = await admin.from("meta_templates").upsert(
    {
      organization_id: alvo.organizationId,
      waba_id: alvo.wabaId,
      name: alvo.name,
      language: alvo.language,
      status: "PENDING",
      category: m.category,
      category_requested: m.category,
      // Só vale o nome de que saiu o identificador: na página única dá para trocar
      // o identificador depois, e a tela mostraria o nome de outro modelo.
      display_name: m.nome && slugDoNome(m.nome) === alvo.name ? m.nome : null,
      // Recriar com o nome de um modelo apagado: nada do anterior vale.
      previous_category: null,
      category_changed_at: null,
      rejected_reason: null,
      quality_score: null,
      components: m.components,
      contract_hash: hashContract(m.components, "POSITIONAL"),
      parameter_format: "POSITIONAL",
      field_map: mapa(m.components, m.campos),
      header_media_path: null,
      header_media_mime: null,
      ...colunasDaMidia(m.components, alvo.organizationId),
      synced_at: agora,
      updated_at: agora,
    },
    { onConflict: "organization_id,waba_id,name,language" },
  );
  if (error) throw new Error(`modelo_criado: ${error.message}`);
}

/** `campos`: `undefined` = quem editou não falou de campos (o formulário de uma página). */
export async function gravarModeloEditado(
  admin: SupabaseClient,
  alvo: Alvo,
  m: { components: unknown[]; campos: CamposDoModelo | null | undefined },
): Promise<void> {
  const { data, error: erroLeitura } = await admin
    .from("meta_templates")
    .select("id, components, field_map, parameter_format")
    .eq("organization_id", alvo.organizationId)
    .eq("waba_id", alvo.wabaId)
    .eq("name", alvo.name)
    .eq("language", alvo.language)
    .is("channel_session_id", null)
    .maybeSingle();
  if (erroLeitura) throw new Error(`modelo_editado_leitura: ${erroLeitura.message}`);
  if (!data) throw new Error("modelo_editado_leitura: linha não encontrada");

  let campos = m.campos ?? null;
  if (m.campos === undefined) {
    const antigos = camposDoModelo(data.components, data.field_map);
    campos = antigos && camposBatemComOCorpo(m.components, antigos) ? antigos : null;
  }

  const { error } = await admin
    .from("meta_templates")
    .update({
      // A edição devolve o modelo para análise: até a Meta responder, não envia.
      status: "PENDING",
      rejected_reason: null,
      components: m.components,
      contract_hash: hashContract(m.components, data.parameter_format),
      field_map: mapa(m.components, campos),
      ...colunasDaMidia(m.components, alvo.organizationId),
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", alvo.organizationId)
    .eq("id", data.id);
  if (error) throw new Error(`modelo_editado: ${error.message}`);
}
