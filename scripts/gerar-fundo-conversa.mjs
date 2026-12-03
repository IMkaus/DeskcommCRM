// Gera o fundo da conversa: claro.svg e escuro.svg, ladrilho sem emenda.
// Uso, na raiz do repositório: node scripts/gerar-fundo-conversa.mjs
// Ícones: Phosphor (MIT). Mosquetão, corda e cume são desenho próprio.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
const DEFS = join(AQUI, "../node_modules/@phosphor-icons/react/dist/defs");
const W = 560;
const H = 560;
const SEMENTE = 7;

// os motivos da escalada aparecem poucos e um pouco maiores; o resto é conversa e negócio
const ESCALADA = ["Mountains", "PersonSimpleHike", "FlagPennant", "Compass", "Tent", "Backpack", "Path", "#mosquetao", "#corda", "#cume"];
const CONVERSA = [
  "ChatCircleDots", "ChatText", "PaperPlaneTilt", "Microphone", "Phone", "CalendarCheck", "Clock", "EnvelopeSimple",
  "Camera", "Image", "Paperclip", "Bell", "Star", "Heart", "ThumbsUp", "Smiley", "Handshake", "UserCircle",
  "UsersThree", "Headset", "CurrencyCircleDollar", "Receipt", "Coffee", "Lightbulb", "MagnifyingGlass", "Gift",
  "Key", "MapPin", "NotePencil", "Checks", "Funnel", "ChartBar", "Briefcase", "Storefront", "Laptop",
  "DeviceMobile", "Megaphone", "Target", "Trophy", "Sun", "Cloud", "TreeEvergreen", "Binoculars", "MapTrifold",
];

// desenho próprio, em traço, na mesma caixa de 256 dos ícones
const PROPRIOS = {
  "#mosquetao": ['M96 40h44a52 52 0 0 1 52 52v72a52 52 0 0 1-104 0V96', "M88 96l8-56", "M96 40a32 32 0 0 0-32 32"],
  "#corda": ["M24 208c64 8 56-72 112-72s56 56 24 64-48-48-8-96 56-32 104-80"],
  "#cume": ["M16 216l84-136 36 56 28-40 76 120z", "M100 80V24", "M100 28h44l-12 16 12 16h-44"],
};

let s = SEMENTE;
const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;

async function caminhos(nome) {
  if (PROPRIOS[nome]) return PROPRIOS[nome];
  const mod = await import(pathToFileURL(join(DEFS, `${nome}.es.js`)).href);
  const leve = Object.values(mod).find((v) => v instanceof Map).get("light");
  const ds = [];
  (function anda(el) {
    if (Array.isArray(el)) return el.forEach(anda);
    if (el?.props?.d) ds.push(el.props.d);
    anda(el?.props?.children ?? []);
  })(leve);
  if (!ds.length) throw new Error(`ícone sem desenho: ${nome}`);
  return ds;
}

// distância no toro: o que encosta numa borda encosta na borda oposta
const dist = (a, b) => {
  const dx = Math.min(Math.abs(a.x - b.x), W - Math.abs(a.x - b.x));
  const dy = Math.min(Math.abs(a.y - b.y), H - Math.abs(a.y - b.y));
  return Math.hypot(dx, dy);
};
const postos = [];
function poe(item, r, folga, tentativas = 600) {
  for (let t = 0; t < tentativas; t++) {
    const p = { x: rnd() * W, y: rnd() * H, r, ...item };
    if (postos.every((q) => dist(p, q) >= p.r + q.r + folga && !(item.nome && q.nome === item.nome && dist(p, q) < 130))) {
      postos.push(p);
      return true;
    }
  }
  return false;
}
const icone = (nome, tam) => poe({ tipo: "icone", nome, tam, giro: Math.round(rnd() * 50 - 25) }, tam * 0.46, 4);

for (const n of ESCALADA) icone(n, 40 + Math.round(rnd() * 6));
for (const [faixa, vezes] of [[[32, 38], 1], [[24, 30], 2], [[18, 22], 3]]) {
  for (let v = 0; v < vezes; v++) {
    for (const n of CONVERSA) icone(n, faixa[0] + Math.round(rnd() * (faixa[1] - faixa[0])));
  }
}
// miudezas que fecham os vãos, como no fundo de um mensageiro
for (let i = 0; i < 1400; i++) {
  const forma = ["ponto", "anel", "mais", "traco"][Math.floor(rnd() * 4)];
  poe({ tipo: forma, giro: Math.round(rnd() * 90) }, forma === "ponto" ? 1.5 : 3.5, 4.5, 12);
}

const nomes = [...new Set(postos.filter((p) => p.tipo === "icone").map((p) => p.nome))];
const id = (n) => n.replace("#", "p-");
const defs = [];
for (const n of nomes) {
  const ds = (await caminhos(n)).map((d) => `<path d="${d}"/>`).join("");
  const estilo = PROPRIOS[n] ? ' fill="none" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"' : ' stroke="none"';
  defs.push(`<g id="${id(n)}"${estilo}>${ds}</g>`);
}

const f = (n) => Number(n.toFixed(1));
function desenha(p, x, y) {
  if (p.tipo === "icone") {
    const k = p.tam / 256;
    return `<use href="#${id(p.nome)}" transform="translate(${f(x)} ${f(y)}) rotate(${p.giro}) scale(${Number(k.toFixed(4))}) translate(-128 -128)"/>`;
  }
  if (p.tipo === "ponto") return `<circle cx="${f(x)}" cy="${f(y)}" r="1.4" stroke="none"/>`;
  if (p.tipo === "anel") return `<circle cx="${f(x)}" cy="${f(y)}" r="2.6" fill="none" stroke-width="1"/>`;
  const braco = p.tipo === "mais" ? "M-3 0h6M0-3v6" : "M-3.5 0h7";
  return `<path d="${braco}" fill="none" stroke-width="1.1" stroke-linecap="round" transform="translate(${f(x)} ${f(y)}) rotate(${p.giro})"/>`;
}
const pecas = [];
for (const p of postos) {
  // repete do outro lado o que passa da borda
  for (const dx of [-W, 0, W]) {
    for (const dy of [-H, 0, H]) {
      const x = p.x + dx;
      const y = p.y + dy;
      const m = (p.tam ?? 8) * 0.75;
      if (x > -m && x < W + m && y > -m && y < H + m) pecas.push(desenha(p, x, y));
    }
  }
}

for (const [arquivo, cor, forca] of [["claro", "#5b4a36", 0.11], ["escuro", "#dbe7ee", 0.065]]) {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<!-- Ícones Phosphor, MIT (c) Phosphor Icons. Gerado por scripts/gerar-fundo-conversa.mjs, não editar à mão. -->` +
    `<defs>${defs.join("")}</defs><g fill="${cor}" stroke="${cor}" opacity="${forca}">${pecas.join("")}</g></svg>\n`;
  writeFileSync(join(AQUI, "../public/conversa", `${arquivo}.svg`), svg);
}
console.log(`icones: ${postos.filter((p) => p.tipo === "icone").length}, miudezas: ${postos.filter((p) => p.tipo !== "icone").length}, motivos de escalada: ${postos.filter((p) => ESCALADA.includes(p.nome)).length}/${ESCALADA.length}`);
