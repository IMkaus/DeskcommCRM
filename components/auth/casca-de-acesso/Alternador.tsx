import Link from "next/link";

import { cn } from "@/lib/utils";

/**
 * O par "Entrar" / "Criar conta" no topo do painel de formulário (fork
 * Scalium). São LINKS de navegação de verdade, não abas client-side: cada
 * clique troca de rota, e é essa troca de rota que a `CascaDeAcesso` (o
 * layout, que persiste através dela) anima como o painel do formulário
 * cruzando para o outro lado.
 *
 * Quem desenha o alternador é a PÁGINA (`/login` e `/signup`), não a casca:
 * só a página conhece o convite JÁ VERIFICADO (`verifyInviteToken`), e o link
 * do outro lado só leva o convite adiante quando ele é válido — convite
 * vencido ou forjado cai no link simples, como no original. As demais telas
 * do grupo (`/login/forgot`, `/login/mfa`…) são passos de um fluxo em curso e
 * ficam sem ele.
 *
 * Sem hook: os rótulos chegam traduzidos pela página, que já tem o `t` do
 * idioma do visitante.
 */
export function Alternador({
  ativo,
  hrefEntrar,
  hrefCriarConta,
  rotulos,
}: {
  ativo: "entrar" | "criar-conta";
  hrefEntrar: string;
  hrefCriarConta: string;
  rotulos: { navegacao: string; entrar: string; criarConta: string };
}) {
  const base = "flex-1 rounded-full px-4 py-2 text-center text-sm font-medium transition-colors";
  const ligado = "bg-accent text-accent-foreground";
  const desligado = "text-muted-foreground hover:text-foreground";

  return (
    <nav
      aria-label={rotulos.navegacao}
      className="flex gap-1 rounded-full border border-white/[0.09] bg-white/[0.04] p-1"
    >
      <Link
        href={hrefEntrar}
        aria-current={ativo === "entrar" ? "page" : undefined}
        className={cn(base, ativo === "entrar" ? ligado : desligado)}
      >
        {rotulos.entrar}
      </Link>
      <Link
        href={hrefCriarConta}
        aria-current={ativo === "criar-conta" ? "page" : undefined}
        className={cn(base, ativo === "criar-conta" ? ligado : desligado)}
      >
        {rotulos.criarConta}
      </Link>
    </nav>
  );
}
