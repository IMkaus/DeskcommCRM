/** Textos da qualidade e do limite do número oficial (F3.2). Mesmo contrato de `dicionario.ts`. */
export const TEXTOS_QUALIDADE_DO_NUMERO = {
  "Qualidade na Meta:": { es: "Calidad en Meta:" },
  "verde": { es: "verde" },
  "amarela": { es: "amarilla" },
  "vermelha": { es: "roja" },
  "ainda não classificada": { es: "aún sin clasificar" },
  "sem limite de contatos por 24 h": { es: "sin límite de contactos por 24 h" },
  "{n} contatos novos por 24 h": { es: "{n} contactos nuevos por 24 h" },
  "A Meta ainda não informou o limite deste número. As campanhas contam {n} contatos por 24 h até o valor real chegar.": {
    es: "Meta aún no informó el límite de este número. Las campañas cuentan {n} contactos por 24 h hasta que llegue el valor real.",
  },
  "Este número sai das campanhas até a qualidade se recuperar.": {
    es: "Este número sale de las campañas hasta que la calidad se recupere.",
  },
  "Todos os números desta campanha estão com qualidade vermelha na Meta. Ela fica parada até a qualidade de um deles se recuperar.": {
    es: "Todos los números de esta campaña tienen calidad roja en Meta. Queda detenida hasta que la calidad de alguno se recupere.",
  },
  "Todos os números desta campanha estão com qualidade vermelha na Meta. Espere a qualidade de um deles se recuperar ou adicione outro número.": {
    es: "Todos los números de esta campaña tienen calidad roja en Meta. Espera a que la calidad de alguno se recupere o agrega otro número.",
  },
  "A qualidade do seu número oficial caiu para amarelo na Meta": {
    es: "La calidad de tu número oficial bajó a amarillo en Meta",
  },
  "A campanha continua enviando, mas a Meta está recebendo bloqueios ou denúncias deste número. Reveja a mensagem e o público da campanha; se cair para vermelho, o número sai das campanhas até se recuperar.": {
    es: "La campaña sigue enviando, pero Meta está recibiendo bloqueos o denuncias de este número. Revisa el mensaje y el público de la campaña; si baja a rojo, el número sale de las campañas hasta recuperarse.",
  },
} as const;
