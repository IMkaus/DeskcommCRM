import "@/app/visual-grafite.css";

/**
 * Leva o visual de /app a uma tela de fora dele (erro, primeiro acesso, termos).
 *
 * Login, cadastro e convite NÃO usam isto: o caminho de entrada tem visual
 * próprio. `contents` para não criar caixa nem mudar o leiaute da tela.
 */
export function CascaDaCasa({ children }: { children: React.ReactNode }) {
  return (
    <div data-visual="grafite" className="contents">
      {children}
    </div>
  );
}
