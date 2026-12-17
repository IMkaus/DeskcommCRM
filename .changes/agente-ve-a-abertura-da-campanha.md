---
impacto: nada_mudou
secao: corrigido
titulo: O agente passa a ver a mensagem da campanha que abriu o atendimento
---
As mensagens de saída (enviadas pela tela, pela API, pela campanha e pelo agente) passam a levar o horário do banco, e não o do servidor do aplicativo. Com o relógio do aplicativo alguns segundos atrás do banco, a abertura de uma campanha ficava registrada antes do começo do atendimento que ela mesma abriu, e o agente respondia ao cliente sem ver a oferta que ele estava respondendo.
