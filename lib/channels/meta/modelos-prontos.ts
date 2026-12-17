/**
 * OS CINCO PONTOS DE PARTIDA do passo a passo (D14). Texto de conteúdo, não de
 * tela: vai para o WhatsApp do cliente, então fica em português.
 *
 * Utilidade fala de algo que o cliente já combinou; Marketing chama de volta.
 * Misturar os dois num texto só é o que faz a Meta trocar a categoria.
 */
export type CategoriaDoPasso = "UTILITY" | "MARKETING";

export interface ModeloPronto {
  id: string;
  /** Também é a sugestão de nome do modelo. */
  titulo: string;
  quando: string;
  categoria: CategoriaDoPasso;
  texto: string;
  botoes: string[];
}

export const MODELOS_PRONTOS: readonly ModeloPronto[] = [
  {
    id: "confirmar",
    titulo: "Confirmar horário",
    quando: "Para confirmar consulta, visita ou reunião já marcada.",
    categoria: "UTILITY",
    texto:
      "Oi, [Nome do cliente]! Seu horário está marcado para [Data], às [Horário]. Você confirma a presença?",
    botoes: ["Confirmo", "Preciso remarcar"],
  },
  {
    id: "lembrete",
    titulo: "Lembrete do dia",
    quando: "Para lembrar no dia do compromisso.",
    categoria: "UTILITY",
    texto:
      "Oi, [Nome do cliente]! Passando para lembrar do seu horário de hoje, às [Horário]. Se tiver algum imprevisto, é só responder por aqui.",
    botoes: ["Estou a caminho", "Preciso remarcar"],
  },
  {
    id: "pos_atendimento",
    titulo: "Depois do atendimento",
    quando: "Para saber se ficou alguma dúvida depois de atender.",
    categoria: "UTILITY",
    texto:
      "Oi, [Nome do cliente]! Sobre o seu atendimento de [Data]: ficou alguma dúvida? Responda por aqui que a gente te ajuda.",
    botoes: ["Está tudo certo", "Tenho uma dúvida"],
  },
  {
    id: "retomar",
    titulo: "Retomar orçamento",
    quando: "Para quem pediu informação ou orçamento e parou de responder.",
    categoria: "MARKETING",
    texto:
      "Oi, [Nome do cliente]! Você conversou com a gente sobre um orçamento e não seguimos adiante. Ainda faz sentido para você? Se quiser, retomamos de onde paramos.",
    botoes: ["Quero retomar", "Agora não"],
  },
  {
    id: "reativar",
    titulo: "Chamar cliente de volta",
    quando: "Para quem já comprou ou foi atendido e sumiu.",
    categoria: "MARKETING",
    texto:
      "Oi, [Nome do cliente]! Faz um tempo que você não aparece por aqui. Quer ver o que temos de novo para você?",
    botoes: ["Quero ver", "Não quero receber"],
  },
];
