---
impacto: nada_mudou
secao: corrigido
titulo: Supabase lento mostra uma página de espera em vez de mandar para o login
---

Quando o Supabase demora ou responde erro de servidor (504, 522), a tela não fica mais girando sem fim entre o login e o app. Aparece "O servidor está lento", e a página tenta de novo sozinha a cada 5 segundos; as chamadas da API recebem 503 com Retry-After. A pergunta ao Supabase sobre quem está logado passou a ter limite de 10 segundos. Nada fica liberado sem usuário confirmado, e quem está de fato sem sessão continua indo para o login.

Nada para fazer.
