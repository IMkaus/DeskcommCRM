import { describe, expect, it } from "vitest";

import { conjuntoDoTipo, resolverPrestador, type Prestador } from "./prestadores";

const kel: Prestador = { id: "11111111-1111-4111-8111-111111111111", nome: "Kel" };
const nata: Prestador = { id: "22222222-2222-4222-8222-222222222222", nome: "Natã" };
const base = { pedido: null, padrao: kel.id, semPedido: "usar_padrao" as const };

describe("resolverPrestador", () => {
  it("1 prestador só: é ele, sem perguntar, mesmo exigindo escolha", () => {
    const r = resolverPrestador({ ...base, elegiveis: [kel], semPedido: "exigir_escolha" });
    expect(r).toMatchObject({ ok: true, ownerUserId: kel.id });
  });

  it("2+ prestadores sem pedido: pessoa usa o padrão", () => {
    const r = resolverPrestador({ ...base, elegiveis: [kel, nata] });
    expect(r).toMatchObject({ ok: true, ownerUserId: kel.id });
  });

  it("2+ prestadores sem pedido: IA tem de escolher — e a recusa leva a lista", () => {
    const r = resolverPrestador({ ...base, elegiveis: [kel, nata], semPedido: "exigir_escolha" });
    expect(r).toMatchObject({ ok: false, codigo: "prestador_obrigatorio", prestadores: [kel, nata] });
  });

  it("pedido de quem faz o serviço vale; de quem não faz é recusado", () => {
    expect(resolverPrestador({ ...base, elegiveis: [kel, nata], pedido: nata.id })).toMatchObject({
      ok: true,
      ownerUserId: nata.id,
    });
    const r = resolverPrestador({ ...base, elegiveis: [kel, nata], pedido: "33333333-3333-4333-8333-333333333333" });
    expect(r).toMatchObject({ ok: false, codigo: "prestador_invalido", prestadores: [kel, nata] });
  });

  it("padrão fora do conjunto (resíduo): cai no primeiro elegível, nunca em quem não faz", () => {
    const r = resolverPrestador({ ...base, elegiveis: [nata], padrao: kel.id });
    expect(r).toMatchObject({ ok: true, ownerUserId: nata.id });
  });

  it("sem vínculo nenhum (instalação antiga / tabela ausente): comportamento de antes", () => {
    expect(resolverPrestador({ ...base, elegiveis: [] })).toMatchObject({ ok: true, ownerUserId: kel.id });
    expect(resolverPrestador({ ...base, elegiveis: [], pedido: nata.id })).toMatchObject({
      ok: true,
      ownerUserId: nata.id,
    });
    expect(resolverPrestador({ ...base, elegiveis: [], padrao: null })).toMatchObject({
      ok: false,
      codigo: "sem_responsavel",
    });
  });

  it("sem vínculo e IA: não há o que escolher, vale o padrão", () => {
    const r = resolverPrestador({ ...base, elegiveis: [], semPedido: "exigir_escolha" });
    expect(r).toMatchObject({ ok: true, ownerUserId: kel.id });
  });
});

describe("conjuntoDoTipo — o padrão pertence sempre ao conjunto", () => {
  const A = "a", B = "b", C = "c";
  it("só o padrão novo: acrescenta, não substitui", () => {
    expect(conjuntoDoTipo({ prestadores: undefined, padraoNoCorpo: B, padraoAtual: A })).toEqual({ ids: [B], substituir: false, padrao: B });
  });
  it("conjunto novo sem o padrão herdado: o padrão vira o primeiro do conjunto", () => {
    expect(conjuntoDoTipo({ prestadores: [B, C], padraoNoCorpo: undefined, padraoAtual: A })).toEqual({ ids: [B, C], substituir: true, padrao: B });
  });
  it("conjunto novo vazio: sem padrão", () => {
    expect(conjuntoDoTipo({ prestadores: [], padraoNoCorpo: undefined, padraoAtual: A })).toEqual({ ids: [], substituir: true, padrao: null });
  });
  it("padrão explícito fora do conjunto entra nele", () => {
    expect(conjuntoDoTipo({ prestadores: [B], padraoNoCorpo: C, padraoAtual: A })).toEqual({ ids: [B, C], substituir: true, padrao: C });
  });
  it("padrão herdado que continua no conjunto não muda", () => {
    expect(conjuntoDoTipo({ prestadores: [A, B, A], padraoNoCorpo: undefined, padraoAtual: A })).toEqual({ ids: [A, B], substituir: true, padrao: undefined });
  });
});
