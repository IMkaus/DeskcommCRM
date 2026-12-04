import { CascaDaCasa } from "@/components/branding/CascaDaCasa";

/**
 * Tela fora de /app e /admin com o visual da Scalium (fork). Layout e não a
 * própria página: a página tem várias saídas (estados de indisponível), e
 * todas levam o mesmo visual. Vigiado por `tests/unit/visual-casca-fora-do-app.test.ts`.
 */
export default function Layout({ children }: { children: React.ReactNode }) {
  return <CascaDaCasa>{children}</CascaDaCasa>;
}
