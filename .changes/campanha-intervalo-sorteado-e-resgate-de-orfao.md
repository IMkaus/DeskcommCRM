---
impacto: capacidade_nova
secao: adicionado
titulo: Campanha gradual espera um tempo sorteado entre as mensagens e não trava mais o número
---

Na velocidade gradual, o intervalo entre mensagens passa a ser escrito em minutos, com um "de" e um "até": cada espera é sorteada entre os dois valores, para o envio não ter ritmo de robô. Campanha nova já vem com 2 a 5 minutos. Sem o "até", o intervalo é fixo, como antes. As velocidades rápida e transmissão não mudam.

Quando um envio é interrompido no meio (o servidor reinicia, um deploy acontece), o destinatário que ficou preso em "enviando" volta para a fila depois de 10 minutos, ou falha se a mensagem já tinha saído. Antes, ele prendia a campanha e o número até alguém mexer. A transmissão oficial não entra nesse resgate, porque lá a espera pelo relatório da Meta é normal.

Nada para fazer.
