---
impacto: nada_mudou
secao: corrigido
titulo: Modelo que não está na conta oficial é recusado na hora, e a campanha pausa em vez de falhar contato por contato
---

No número oficial direto, quem envia um modelo que a lista local ainda não tem (criado na Meta agora há pouco, ou com nome ou idioma errado) não vê mais a mensagem nascer e falhar em vermelho na conversa. O CRM busca os modelos da conta uma vez e, se o modelo continuar ausente, recusa antes de gravar com "Este modelo não está na conta oficial deste número". Se a busca na Meta falhar, o envio segue como antes. Depois de uma busca, o mesmo número espera um minuto antes de buscar de novo.

Na campanha, um modelo que sumiu da conta passa a pausar o envio inteiro, como já acontecia com modelo pausado ou rejeitado, em vez de falhar destinatário por destinatário.
