/**
 * F2.10 — A LISTA DE CAMPOS DO WEBHOOK é uma só: a constante, a tela e o runbook.
 *
 * A tela de conexão listava 4 campos e o CRM já lia 6; quem seguia a tela
 * deixava de receber a troca de categoria e a qualidade dos modelos sem saber.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CAMPOS_DO_WEBHOOK_DA_META } from "@/lib/channels/meta/campos-do-webhook";

const raiz = process.cwd();
const ler = (caminho: string) => readFileSync(join(raiz, caminho), "utf8");

describe("F2.10 — campos do webhook da Meta", () => {
  it("⭐ a constante tem os dez campos da spec, sem repetição", () => {
    expect([...CAMPOS_DO_WEBHOOK_DA_META].sort()).toEqual(
      [
        "messages",
        "message_template_status_update",
        "template_category_update",
        "message_template_quality_update",
        "smb_message_echoes",
        "smb_app_state_sync",
        "history",
        "account_update",
        "phone_number_quality_update",
        "business_capability_update",
      ].sort(),
    );
  });

  it("a rota da tela devolve a constante, sem lista própria", () => {
    const rota = ler("app/api/v1/channels/official/route.ts");
    expect(rota).toContain("fields: [...CAMPOS_DO_WEBHOOK_DA_META]");
    // Nenhum nome de campo escrito à mão na rota: lista copiada envelhece separada.
    expect(rota).not.toMatch(/"(message_template_status_update|smb_message_echoes|smb_app_state_sync)"/);
  });

  it("o runbook lista exatamente os campos da constante", () => {
    const runbook = ler("docs/runbooks/whatsapp-oficial-webhook.md");
    const naTabela = [...runbook.matchAll(/^\| `([a-z_]+)` \|/gm)].map((m) => m[1]);
    expect(naTabela.sort()).toEqual([...CAMPOS_DO_WEBHOOK_DA_META].sort());
  });
});
