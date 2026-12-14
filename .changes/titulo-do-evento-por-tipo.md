---
impacto: capacidade_nova
secao: adicionado
titulo: Cada tipo de atendimento escolhe o título e a descrição do evento
---

Cada tipo de atendimento escolhe o título e a descrição do evento que vai para a Agenda e o Google Agenda.

Em Configurações › Tipos de agendamento, ao editar um tipo, aparece o bloco **Título e descrição do evento**. O **título** tem três modos: **Padrão do sistema** ("Serviço - Cliente", o de sempre), **Meu texto** e **A IA escolhe**. No modo **Meu texto** você escreve o título do jeito que quiser: um texto fixo, igual em todos os compromissos, ou um texto com as variáveis `{{tipo}}`, `{{nome}}`, `{{primeiro_nome}}` e `{{telefone}}`. No modo **A IA escolhe**, o título fica por conta do atendente de IA, que escreve o serviço e quem vai ser atendido (por exemplo, "Corte - Rian (filho do Kayque)" quando um pai marca para o filho). Se a IA não escrever título, vale o padrão do sistema.

A **descrição** também tem três modos: o padrão do sistema, o seu próprio modelo ou deixar a IA resumir o pedido do cliente. Uma prévia com um cliente fictício mostra, antes de salvar, o texto que o Google vai receber.

O telefone do cliente só aparece no evento se você escrever `{{telefone}}` no modelo, e um cliente anonimizado nunca entra com nome nem telefone. Variável que ficou sem valor some junto com o separador que a prendia, então o evento não sai "Corte -" nem com parênteses vazios. O lembrete que vai por WhatsApp ao cliente fala o nome do serviço, sem repetir o título que você escreveu ou que a IA escreveu.

Os tipos que você não configurar continuam com o título de sempre, e os eventos já marcados não são reescritos. Quem já tinha um texto de título guardado continua com ele: o tipo passa a usar o modo **Meu texto**. Uma diferença: a observação que a IA ou uma integração escrevia na descrição do evento agora só vale nos tipos em que você escolhe **A IA resume o pedido**; nos demais, a descrição é a do sistema ou a do seu modelo. O que uma pessoa digitar ao marcar um horário continua valendo sobre tudo isso.
