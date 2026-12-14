/**
 * Supabase fora do ar NÃO é "deslogado".
 *
 * `getUser()` devolve `user: null` tanto para quem não tem sessão quanto para
 * quem não deu para perguntar (Auth do Supabase com 504/522, rede caída). O
 * proxy tratava os dois como "vá para o login"; em 14/12/2026 (12:02–12:08)
 * isso virou tela girando sem fim: login → app → timeout → login.
 *
 * Continua FECHADO — nada é liberado sem usuário confirmado. Só muda o destino:
 * em falha transitória, uma página que diz o que está acontecendo e tenta de
 * novo sozinha. Roda no proxy (Edge): nada de Node aqui. (fork Scalium)
 */

/** 0 = a requisição nem completou (timeout, rede); ≥500 = o Auth falhou. */
export function ehFalhaTransitoria(erro: { name?: string; status?: number } | null | undefined): boolean {
  if (!erro) return false;
  if (erro.name === "AuthRetryableFetchError") return true;
  return typeof erro.status === "number" && erro.status >= 500;
}

const MENSAGEM = "O servidor está lento agora. Tentando de novo em alguns segundos.";

const PAGINA = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="5">
<title>Tentando de novo…</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#fafafa;color:#171717}
  main{max-width:28rem;padding:2rem;text-align:center}
  h1{font-size:1.25rem;margin:0 0 .5rem}
  p{margin:0;color:#525252}
  @media (prefers-color-scheme:dark){body{background:#0a0a0a;color:#fafafa}p{color:#a3a3a3}}
</style>
</head>
<body>
<main>
  <h1>O servidor está lento</h1>
  <p>Seus dados estão seguros. A página vai tentar de novo sozinha em 5 segundos.</p>
</main>
</body>
</html>`;

export function respostaDeServidorLento(pathname: string, requestId: string): Response {
  const headers = { "retry-after": "5", "x-request-id": requestId, "cache-control": "no-store" };
  if (pathname.startsWith("/api/")) {
    return new Response(JSON.stringify({ error: { code: "service_unavailable", message: MENSAGEM } }), {
      status: 503,
      headers: { ...headers, "content-type": "application/json" },
    });
  }
  return new Response(PAGINA, { status: 503, headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
}

/**
 * Teto para a pergunta ao Auth. Sem ele o proxy esperava o 504 do gateway
 * (dezenas de segundos) antes de responder qualquer coisa.
 */
export const TETO_DO_AUTH_MS = 10_000;

/** Põe o teto por cima do fetch que o proxy já usa (o do #1082, endereço interno). */
export const comTetoDoAuth =
  (base: typeof fetch): typeof fetch =>
  (input, init) =>
    base(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(TETO_DO_AUTH_MS) });
