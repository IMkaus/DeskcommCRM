---
impacto: nada_mudou
secao: corrigido
titulo: Com a janela de 24 horas fechada, o servidor também recusa o texto de quem digita e a mensagem agendada
---

No número oficial do WhatsApp (e no parceiro que espelha a API oficial), texto livre só sai enquanto o cliente escreveu nas últimas 24 horas. A tela já trocava a caixa de texto por um aviso, mas o servidor só conferia isso para quem integra por token. Uma aba aberta há horas, uma conversa reaberta ou o reenvio de uma mensagem que falhou deixavam o texto sair, e a Meta o recusava depois, com o código 131047.

Agora o servidor recusa na hora, com a mesma regra da tela, também para quem digita, encaminha ou reenvia, e para a mensagem agendada. A agendada que cai nessa recusa aparece na lista como "a janela de 24 horas estava fechada; use um modelo aprovado". Mensagem por modelo aprovado continua saindo normalmente, e a conexão por QR não tem janela e não muda.
