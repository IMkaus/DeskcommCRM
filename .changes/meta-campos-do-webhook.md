---
impacto: exige_acao
secao: alterado
titulo: A tela do número oficial lista os dez campos do webhook que o app da Meta precisa assinar
---

A tela de conexão do número oficial mostrava quatro campos do webhook, e o CRM já lia mais do que isso. Agora ela lista os dez campos que o CRM usa: mensagens e status, situação, categoria e qualidade dos modelos, coexistência com o app WhatsApp Business (mensagens, contatos e histórico), saída da coexistência e qualidade e limite do número.

## Requer atenção

Quem administra o app da Meta precisa abrir a configuração de webhook do WhatsApp e assinar os campos que faltam. O passo a passo está em `docs/runbooks/whatsapp-oficial-webhook.md`. Sem isso o número continua enviando e recebendo mensagens, mas o CRM não fica sabendo de troca de categoria, qualidade e limite. Instalação sem número oficial não precisa fazer nada.
