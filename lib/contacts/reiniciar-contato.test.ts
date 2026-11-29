import { describe, expect, it } from "vitest";

import { ReinicioBloqueado, reiniciarContato, TABELAS_DO_REINICIO } from "./reiniciar-contato";

type Chamada = { tabela: string; op: string; filtros: Array<[string, unknown]> };

function adminFalso(opts: { falhaEm?: string; rodando?: boolean; entrega?: boolean } = {}) {
  const chamadas: Chamada[] = [];
  const from = (tabela: string) => {
    const c: Chamada = { tabela, op: "select", filtros: [] };
    chamadas.push(c);
    const chain: Record<string, unknown> = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (resolve: (v: unknown) => unknown) => {
              if (opts.falhaEm === tabela && c.op !== "select") {
                return resolve({ data: null, error: { message: "boom" } });
              }
              const entregaPendente = c.filtros.some(([k, v]) => k === "kind" && v === "transactional_delivery");
              const acha = entregaPendente ? opts.entrega : opts.rodando;
              const data = c.op === "select" && acha ? [{ id: "j1" }] : [];
              return resolve({ data, error: null });
            };
          }
          return (...args: unknown[]) => {
            if (prop === "delete" || prop === "update") c.op = String(prop);
            else if (prop === "eq" || prop === "in") c.filtros.push([String(args[0]), args[1]]);
            else if (prop === "neq") c.filtros.push([`neq:${String(args[0])}`, args[1]]);
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { admin: { from } as never, chamadas };
}

const alvo = { orgId: "org-1", contactId: "ct-1" };

describe("reiniciarContato", () => {
  it("todo delete carrega organização e contato", async () => {
    const { admin, chamadas } = adminFalso();
    await reiniciarContato(admin, alvo);
    const deletes = chamadas.filter((c) => c.op === "delete");
    expect(deletes.map((c) => c.tabela)).toEqual([...TABELAS_DO_REINICIO]);
    for (const c of deletes) {
      expect(c.filtros, c.tabela).toContainEqual(["organization_id", "org-1"]);
      expect(c.filtros, c.tabela).toContainEqual(["contact_id", "ct-1"]);
    }
  });

  it("apaga as conversas ANTES das tarefas (rascunho aponta para a tarefa sem on delete)", () => {
    expect(TABELAS_DO_REINICIO.indexOf("conversations")).toBeLessThan(
      TABELAS_DO_REINICIO.indexOf("job_queue"),
    );
  });

  it("só apaga tarefas do agente, nunca a entrega do link do Meet", async () => {
    const { admin, chamadas } = adminFalso();
    await reiniciarContato(admin, alvo);
    const fila = chamadas.find((c) => c.tabela === "job_queue" && c.op === "delete")!;
    const tipos = fila.filtros.find(([k]) => k === "kind")![1] as string[];
    expect(tipos).toContain("followup_turn");
    expect(tipos).not.toContain("transactional_delivery");
  });

  it("nunca apaga agenda nem o contato, e o update do contato é filtrado pela organização", async () => {
    const { admin, chamadas } = adminFalso();
    await reiniciarContato(admin, alvo);
    expect(chamadas.some((c) => c.tabela === "calendar_appointments")).toBe(false);
    expect(chamadas.some((c) => c.tabela === "contacts" && c.op === "delete")).toBe(false);
    const upd = chamadas.find((c) => c.tabela === "contacts" && c.op === "update")!;
    expect(upd.filtros).toContainEqual(["organization_id", "org-1"]);
    expect(upd.filtros).toContainEqual(["id", "ct-1"]);
  });

  it("recusa sem apagar nada quando há turno do agente em execução", async () => {
    const { admin, chamadas } = adminFalso({ rodando: true });
    await expect(reiniciarContato(admin, alvo)).rejects.toBeInstanceOf(ReinicioBloqueado);
    expect(chamadas.some((c) => c.op === "delete")).toBe(false);
  });

  it("recusa, sem apagar nada, quando há entrega de convite pendente", async () => {
    const { admin, chamadas } = adminFalso({ entrega: true });
    await expect(reiniciarContato(admin, alvo)).rejects.toMatchObject({ motivo: "entrega_pendente" });
    expect(chamadas.some((c) => c.op === "delete")).toBe(false);
  });

  it("o delete das tarefas nunca alcança uma tarefa que já está rodando", async () => {
    const { admin, chamadas } = adminFalso();
    await reiniciarContato(admin, alvo);
    const fila = chamadas.find((c) => c.tabela === "job_queue" && c.op === "delete")!;
    expect(fila.filtros).toContainEqual(["neq:status", "running"]);
  });

  it("falha fechado: erro numa tabela lança e as seguintes não são tocadas", async () => {
    const { admin, chamadas } = adminFalso({ falhaEm: "job_queue" });
    await expect(reiniciarContato(admin, alvo)).rejects.toThrow(/job_queue/);
    expect(chamadas.some((c) => c.tabela === "followup_enrollments")).toBe(false);
  });
});
