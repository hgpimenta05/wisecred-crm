// Base de conhecimento do simulador a partir do plugin do Claude (arquivos .md das skills).
import { unzipSync, strFromU8 } from "npm:fflate@0.8.2";
export type Plugin = { enviadoEm: string; por: string; nome: string; arquivos: Record<string, string> };
// Quais arquivos do plugin entram na base (os mesmos que o simulador usava; o resto do plugin é longo demais para cada consulta)
export const ESCOLHA: Record<string, RegExp[]> = {
  REGRAS_INSS: [/convenio-inss\/SKILL\.md$/i, /convenio-inss\/references\/[^/]*(informativos|limite-idade|resumo-portabilidade)[^/]*\.md$/i],
  REGRAS_SIAPE: [/convenio-siape\/SKILL\.md$/i, /convenio-siape\/references\/[^/]*(introducao|regra-idade|informativos|material-pratico)[^/]*\.md$/i],
  REGRAS_GERAIS: [/simulacao-consignado\/SKILL\.md$/i, /simulacao-consignado\/references\/[^/]*\.md$/i, /atendimento-whatsapp-consignado\/SKILL\.md$/i],
};
export const semCabecalho = (t: string) => t.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
export function montarBase(p: Plugin) {
  const caminhos = Object.keys(p.arquivos).sort();
  const out: Record<string, string> = {}; const usados: Record<string, string[]> = {};
  for (const [sec, res] of Object.entries(ESCOLHA)) {
    const sel = caminhos.filter((c) => res.some((r) => r.test(c)));
    usados[sec] = sel; out[sec] = sel.map((c) => `<!-- ${c} -->\n${semCabecalho(p.arquivos[c])}`).join("\n\n");
  }
  out.BASE_DATA = `plugin "${p.nome}" enviado em ${new Date(p.enviadoEm).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`;
  return { out, usados };
}

// Abre o que o master mandou (zip do plugin ou lista de .md) e junta com o que já havia: cada plugin fica na pasta com o nome dele
// e subir de novo substitui só aquele plugin.
export function juntarPlugin(atual: Plugin | null, b: Record<string, any>, por: string): Plugin | string {
  const novos: Record<string, string> = {}; let nome = "";
  const add = (caminho: string, texto: string) => {
    const c = caminho.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!/\.(md|txt|json)$/i.test(c) || /(^|\/)(\.|__MACOSX)/.test(c.replace(/\.claude-plugin\//, "x/"))) return;
    novos[c] = texto;
  };
  if (b.zip?.base64) {
    const bin = Uint8Array.from(atob(String(b.zip.base64).replace(/^data:[^,]*,/, "")), (c) => c.charCodeAt(0));
    if (bin.length > 40 * 1024 * 1024) return "Arquivo grande demais (máx. 40 MB).";
    let z: Record<string, Uint8Array>;
    try { z = unzipSync(bin, { filter: (f) => /\.(md|txt|json)$/i.test(f.name) }); }
    catch { return "Não consegui abrir o arquivo. Mande o .plugin ou .zip do plugin."; }
    for (const [c, u] of Object.entries(z)) add(c, strFromU8(u));
    nome = String(b.zip.nome || "plugin");
  } else if (Array.isArray(b.arquivos)) {
    for (const a of b.arquivos.slice(0, 2000)) add(String(a?.caminho || a?.nome || ""), String(a?.texto ?? ""));
    nome = String(b.nome || "arquivos .md");
  }
  if (!Object.keys(novos).length) return "Não achei arquivos .md no que foi enviado.";
  const manifesto = Object.entries(novos).find(([c]) => /\.claude-plugin\/plugin\.json$/i.test(c));
  let raiz = "";
  if (manifesto) { try { raiz = String(JSON.parse(manifesto[1]).name || ""); } catch { /* sem nome */ } }
  const antes = manifesto ? manifesto[0].replace(/\.claude-plugin\/plugin\.json$/i, "") : "";
  if (!raiz) raiz = nome.replace(/\.(plugin|zip)$/i, "").replace(/[^\p{L}\p{N}._~-]+/gu, "-") || "plugin";
  const arquivos: Record<string, string> = {};
  for (const [c, t] of Object.entries(atual?.arquivos ?? {})) if (!c.startsWith(raiz + "/")) arquivos[c] = t;
  for (const [c, t] of Object.entries(novos)) arquivos[`${raiz}/${antes && c.startsWith(antes) ? c.slice(antes.length) : c}`] = t;
  const nomes = (atual?.nome ? atual.nome.split(" + ") : []).filter((n) => n !== raiz).concat(raiz);
  return { enviadoEm: new Date().toISOString(), por, nome: nomes.join(" + "), arquivos };
}
