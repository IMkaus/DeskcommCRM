-- manifest: **Fork Scalium. O modelo da Meta guarda a categoria pedida, a mudança de categoria, os campos do passo a passo e a mídia de exemplo.** `meta_templates` ganha sete colunas anuláveis. `category_requested`/`previous_category`/`category_changed_at`: a Meta muda a categoria sozinha (a cobrança muda junto) e a tela precisa dizer de qual para qual. `status_event_at`: webhook antigo que chega depois do novo não desfaz o estado. `field_map`: qual `{{n}}` é o nome do cliente, a data…, com o corpo a que o mapa se refere. `header_media_path`/`header_media_mime`: o arquivo do cabeçalho no nosso storage, para o envio assinar o link na hora. Nenhum dado existente muda. Baseline INSTALL/UPDATE idempotente.
-- 9800 — categoria, campos e mídia do modelo da Meta.

alter table public.meta_templates
  add column if not exists category_requested text,
  add column if not exists previous_category text,
  add column if not exists category_changed_at timestamptz,
  add column if not exists status_event_at timestamptz,
  add column if not exists field_map jsonb,
  add column if not exists header_media_path text,
  add column if not exists header_media_mime text;

comment on column public.meta_templates.category_requested is
  'A categoria que a empresa pediu ao criar. `category` é a que a Meta aplica, e ela pode mudar sozinha.';
comment on column public.meta_templates.status_event_at is
  'Hora do último evento de status aplicado pelo webhook. Evento mais antigo que este é ignorado.';
comment on column public.meta_templates.field_map is
  '{"corpo": "<texto do BODY>", "campos": {"1": "primeiro_nome"}}. Vale só enquanto o BODY for igual a `corpo`; o sync não toca nela.';
comment on column public.meta_templates.header_media_path is
  'Caminho no bucket whatsapp-media ({org}/templates/…) da mídia do cabeçalho. O envio assina um link curto a partir daqui.';

notify pgrst, 'reload schema';
