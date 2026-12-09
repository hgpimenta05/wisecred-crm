// Supabase Edge Function: simulador de consignado INSS e SIAPE (Claude ou OpenAI). Chamada pela tela, com o login do usuário.
//   { acao:'ler', convenio:'INSS'|'SIAPE'|'auto', arquivos:[{nome, tipo, base64}] }
//       -> lê extrato de empréstimos / extrato de consignações / contracheque e devolve os dados em JSON (com o convênio reconhecido)
//   { acao:'analisar', convenio, dados, resultados, objetivo?, atendente? }
//       -> confere as regras da base de conhecimento Wisecred e escreve a mensagem para o cliente
// Os cálculos (valor liberado, parcela, portabilidade) são feitos na tela, com as taxas cadastradas: a IA não inventa taxa.
//   { acao:'metas' } -> multiplicadores (meta %) lidos das tabelas do plugin/base
//   { acao:'base_status' } / { acao:'base_enviar', zip?:{nome, base64}, arquivos?:[{caminho, texto}] }   (só master)
//       -> o master sobe o plugin do Claude (.plugin/.zip ou os .md); a base passa a vir dele (bucket privado simulador-base)
// IA: { ia:'claude-sonnet-5-5'|'claude-opus-5-5'|'openai' }. Claude usa ANTHROPIC_API_KEY; OpenAI usa OPENAI_API_KEY.
// Segredos: ANTHROPIC_API_KEY e/ou OPENAI_API_KEY, OPENAI_MODELO (opcional, padrão gpt-4.1-mini),
//   SIMULADOR_CHAVE (opcional; senão usa chave.ts, que não vai para o Git). A base de conhecimento fica cifrada em public/simulador/regras.bin
//   (gzip + AES-GCM, 12 bytes de IV no começo) e só esta função consegue abrir.
import { createClient } from "jsr:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@1.18.0";
import { strFromU8, gzipSync, gunzipSync, strToU8 } from "npm:fflate@0.8.2";
import { montarBase, juntarPlugin, extrairMetas, type Plugin } from "./base.ts";
import { CHAVE } from "./chave.ts"; // fora do Git: gerado junto com public/simulador/regras.bin (scripts/cifrar-regras.mjs)

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const URL_SB = Deno.env.get("SUPABASE_URL")!;
const OPENAI = "https://api.openai.com/v1";
const MODELO = Deno.env.get("OPENAI_MODELO") ?? "gpt-4.1-mini";
const MAX_BYTES = 18 * 1024 * 1024;
const URL_REGRAS = Deno.env.get("SIMULADOR_REGRAS_URL") ?? "https://wisecred-crm.vercel.app/simulador/regras.bin";
let REGRAS: Promise<Record<string, string>> | null = null;
const admin = () => createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const BUCKET = "simulador-base", ARQ = "plugin.json.gz";
async function lerPlugin(): Promise<Plugin | null> {
  const { data, error } = await admin().storage.from(BUCKET).download(ARQ);
  if (error || !data) return null;
  return JSON.parse(strFromU8(gunzipSync(new Uint8Array(await data.arrayBuffer()))));
}
function regras(): Promise<Record<string, string>> {
  if (REGRAS) return REGRAS;
  REGRAS = (async () => {
    // base padrão (cifrada) + o que o master subiu do plugin por cima, seção por seção
    const padrao = await basePadrao();
    const p = await lerPlugin().catch(() => null);
    if (!p) return padrao;
    const { out } = montarBase(p); const r: Record<string, string> = { ...padrao };
    for (const k of ["REGRAS_INSS", "REGRAS_SIAPE", "REGRAS_GERAIS"]) if (out[k]) r[k] = out[k];
    r.BASE_DATA = out.BASE_DATA + (["REGRAS_INSS", "REGRAS_SIAPE", "REGRAS_GERAIS"].some((k) => !out[k]) ? `; demais partes: ${padrao.BASE_DATA}` : "");
    return r;
  })();
  REGRAS.catch(() => { REGRAS = null; });
  return REGRAS;
}
async function basePadrao(): Promise<Record<string, string>> {
  {
    const k = Deno.env.get("SIMULADOR_CHAVE") || CHAVE; if (!k) throw new Error("Falta a chave da base de regras (SIMULADOR_CHAVE).");
    const r = await fetch(URL_REGRAS); if (!r.ok) throw new Error(`Não consegui baixar a base de regras (${r.status}).`);
    const buf = new Uint8Array(await r.arrayBuffer());
    const chave = await crypto.subtle.importKey("raw", Uint8Array.from(atob(k), (c) => c.charCodeAt(0)), "AES-GCM", false, ["decrypt"]);
    const z = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, chave, buf.slice(12));
    const txt = await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
    return JSON.parse(txt);
  }
}
const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return resp({ erro: "Método não permitido" }, 405);
  const usuario = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false },
  });
  // só quem está cadastrado e liberado no CRM
  const { data: eu, error: eErr } = await usuario.rpc("meu_usuario");
  if (eErr || !eu) return resp({ erro: "Acesso não liberado." }, 401);

  let b: Record<string, any>;
  try { b = await req.json(); } catch { return resp({ erro: "Dados inválidos" }, 400); }
  const convenio = b.convenio === "SIAPE" ? "SIAPE" : "INSS";
  try {
    if (b.acao === "base_status" || b.acao === "base_enviar") {
      if (!(eu as any).master) return resp({ erro: "Só o master atualiza a base do plugin." }, 403);
      return b.acao === "base_status" ? await baseStatus() : await baseEnviar(b, eu as any);
    }
    if (b.acao === "metas") {
      // multiplicadores (meta %) das tabelas do plugin/base, para a coluna Meta do simulador
      const r = await regras();
      return resp({ metas: [...extrairMetas("INSS", r.REGRAS_INSS ?? ""), ...extrairMetas("SIAPE", r.REGRAS_SIAPE ?? "")], base: r.BASE_DATA ?? "" });
    }
    const ia = escolherIA(b.ia);
    if (!ia) return resp({ erro: "A IA ainda não foi ligada: falta o segredo ANTHROPIC_API_KEY (Claude) ou OPENAI_API_KEY no Supabase." }, 400);
    if (b.acao === "ler") return await ler(ia, b.convenio === "INSS" || b.convenio === "SIAPE" ? b.convenio : "auto", b.arquivos);
    if (b.acao === "analisar") return await analisar(ia, convenio, b);
    return resp({ erro: "Ação inválida." }, 400);
  } catch (e) {
    return resp({ erro: String((e as Error).message ?? e) }, 502);
  }
});

const CAMPOS = `{
  "convenio": "INSS ou SIAPE, conforme o documento (HISCON/Meu INSS/benefício = INSS; SouGov/SIAPE/contracheque de servidor federal/matrícula SIAPE = SIAPE)",
  "documentos": ["tipo de cada documento lido, ex.: 'Extrato de empréstimos (HISCON)', 'Extrato de consignações SouGov', 'Contracheque'"],
  "nome": "", "cpf": "", "nascimento": "AAAA-MM-DD ou vazio", "idade": null,
  "beneficio": "INSS: número do benefício (NB)", "especie": "INSS: código e nome da espécie, ex.: '41 - Aposentadoria por idade'",
  "situacao_beneficio": "INSS: ex.: 'Ativo', 'Bloqueado para empréstimo'", "uf": "", "banco_pagamento": "banco/agência onde recebe",
  "matricula": "SIAPE", "orgao": "SIAPE: órgão", "upag": "SIAPE: UPAG", "situacao_funcional": "SIAPE: ativo, aposentado, pensionista…",
  "renda_bruta": null, "renda_liquida": null,
  "base_calculo_margem": "INSS: base de cálculo da margem. SIAPE: soma dos rendimentos fixos do mês (sem 13º/gratificação natalina, férias ou atrasados)",
  "liquido_compulsorio": "SIAPE: 'Líquida Compulsória' do extrato de consignações do SouGov",
  "margem_emprestimo": null, "margem_rmc": null, "margem_rcc": null,
  "margem_emprestimo_usada": null,
  "contratos": [{ "tipo": "emprestimo | rmc | rcc", "banco": "", "contrato": "", "parcela": null, "prazo_total": null,
    "parcelas_pagas": null, "parcelas_restantes": null, "taxa_mensal": null, "saldo_devedor": null, "valor_emprestado": null,
    "inicio_desconto": "AAAA-MM", "situacao": "Ativo / Suspenso / Excluído…" }],
  "competencia": "mês/ano do documento", "observacoes": ["o que ficou ilegível, faltando ou chamou atenção"]
}`;

type IA = { tipo: "claude" | "openai"; modelo: string; chave: string };
const CLAUDES = ["claude-opus-5-5", "claude-sonnet-5-5"];
function escolherIA(pedida: unknown): IA | null {
  const ka = Deno.env.get("ANTHROPIC_API_KEY"), ko = Deno.env.get("OPENAI_API_KEY");
  const p = String(pedida ?? "");
  if (p === "openai" && ko) return { tipo: "openai", modelo: MODELO, chave: ko };
  if (ka) return { tipo: "claude", modelo: CLAUDES.includes(p) ? p : "claude-opus-5-5", chave: ka };
  if (ko) return { tipo: "openai", modelo: MODELO, chave: ko };
  return null;
}
type Anexo = { tipo: "pdf" | "imagem"; mime: string; nome: string; b64: string };

// Pede um JSON à IA. sistema = instruções fixas (vai para o cache no Claude); texto = pedido; anexos = documentos do cliente.
async function pedirJSON(ia: IA, sistema: string, texto: string, anexos: Anexo[], esforco: "low" | "medium"): Promise<any> {
  let txt = "";
  if (ia.tipo === "claude") {
    const client = new Anthropic({ apiKey: ia.chave });
    const conteudo: any[] = anexos.map((a) => a.tipo === "pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: a.b64 } }
      : { type: "image", source: { type: "base64", media_type: a.mime === "image/jpg" ? "image/jpeg" : a.mime, data: a.b64 } });
    conteudo.push({ type: "text", text: texto });
    const r: any = await (client.beta.messages.create as any)({
      model: ia.modelo, max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
      output_config: { effort: esforco },
      system: sistema ? [{ type: "text", text: sistema, cache_control: { type: "ephemeral" } }] : undefined,
      messages: [{ role: "user", content: conteudo }],
    }).catch((e: any) => { throw new Error(`Claude: ${e?.error?.error?.message ?? e?.message ?? e}`); });
    if (r.stop_reason === "refusal") throw new Error("A IA recusou este pedido. Revise os documentos e tente de novo.");
    txt = (r.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
  } else {
    const partes: any[] = [{ type: "input_text", text: texto }];
    for (const a of anexos) partes.push(a.tipo === "pdf"
      ? { type: "input_file", filename: a.nome, file_data: `data:application/pdf;base64,${a.b64}` }
      : { type: "input_image", image_url: `data:${a.mime};base64,${a.b64}`, detail: "high" });
    const input: any[] = [];
    if (sistema) input.push({ role: "system", content: sistema });
    input.push({ role: "user", content: partes });
    const r = await fetch(`${OPENAI}/responses`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ia.chave}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: ia.modelo, temperature: 0.1, max_output_tokens: 4000, text: { format: { type: "json_object" } }, input }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message ? `OpenAI: ${j.error.message}` : `OpenAI respondeu ${r.status}`);
    txt = saida(j);
  }
  const m = txt.match(/\{[\s\S]*\}/);
  try { return JSON.parse(m ? m[0] : txt); } catch { throw new Error("A IA não devolveu os dados no formato esperado. Tente de novo."); }
}

async function ler(ia: IA, convenio: string, arquivos: any) {
  if (!Array.isArray(arquivos) || !arquivos.length) return resp({ erro: "Anexe pelo menos um documento." }, 400);
  let total = 0; const anexos: Anexo[] = [];
  for (const a of arquivos.slice(0, 6)) {
    const b64 = String(a?.base64 ?? "").replace(/^data:[^,]*,/, "");
    total += b64.length * 0.75;
    if (total > MAX_BYTES) return resp({ erro: "Os arquivos passam de 18 MB. Mande menos páginas ou fotos menores." }, 400);
    const tipo = String(a?.tipo ?? "");
    if (tipo === "application/pdf") anexos.push({ tipo: "pdf", mime: tipo, nome: String(a.nome || "documento.pdf").slice(0, 80), b64 });
    else if (/^image\/(png|jpeg|jpg|webp|gif)$/.test(tipo)) anexos.push({ tipo: "imagem", mime: tipo, nome: String(a.nome || "imagem"), b64 });
    else return resp({ erro: `Formato não aceito: ${a?.nome || tipo}. Use PDF, JPG ou PNG.` }, 400);
  }
  const texto = `Leia os documentos de um cliente de crédito consignado ${convenio === "INSS" ? "do INSS (aposentado/pensionista)" : convenio === "SIAPE" ? "SIAPE (servidor público federal)" : "do INSS (aposentado/pensionista) ou SIAPE (servidor público federal): identifique qual pelo documento e informe em \"convenio\""}
e devolva SOMENTE um JSON com estes campos (use null ou "" quando o documento não trouxer o dado; nunca invente):
${CAMPOS}
Regras de leitura:
- Valores em reais como número (ex.: 1234.56). Taxas em % ao mês como número (ex.: 1.85).
- Margens: use o valor DISPONÍVEL que o documento mostra (no HISCON/extrato do INSS: "margem consignável disponível" para empréstimo, RMC e RCC; no SouGov: margem disponível de empréstimo 35%, cartão de crédito 5% e cartão benefício 5%). Se só houver contracheque, deixe as margens null e preencha renda_bruta, renda_liquida e base_calculo_margem.
- Extrato de Consignações Vigentes do SouGov (SIAPE): o quadro do topo traz "Bruta/Líquida Compulsória", "Bruta/Líquida Facultativa", "Bruta/Líquida Cartão" e "Bruta/Líquida Cartão Benefício". Use: liquido_compulsorio = Líquida Compulsória; margem_emprestimo = Líquida Facultativa; margem_rmc = Líquida Cartão; margem_rcc = Líquida Cartão Benefício (valores LÍQUIDOS, nunca os brutos nem os "Total").
  Os contratos vêm em três quadros: "Novo Contrato e Renovação" = tipo emprestimo; "Saques com Cartão de Crédito" = rmc; "Cartão Consignado de Benefício" = rcc. Em cada linha: "Número do Contrato" = contrato; banco = o nome depois do traço na Rubrica (ex.: "34116 - EMPREST BCO OFICIAL - BCO BRAS" → "BCO BRAS"); a coluna "Parcela" no formato "003/120" é parcela ATUAL/PRAZO TOTAL (parcelas_pagas = 3, prazo_total = 120, parcelas_restantes = 117), NÃO é valor; o valor é a coluna "Valor da Parcela". Ignore as colunas Sequência e Prioridade.
- Contracheque SIAPE: em DESCONTOS, a coluna PRAZO é o número de parcelas restantes e VALOR é a parcela. Não confunda adiantamento de 13º, IR ou PSS com consignado. Se houver extrato do SouGov, os contratos e margens vêm dele; do contracheque use renda, nome, matrícula, órgão e UPAG.
- "parcela" é o valor MENSAL descontado daquele contrato (coluna "Valor da parcela"/"Parcela"/"Valor" da linha do contrato). Nunca use o valor total do contrato, o valor emprestado, o saldo devedor nem a soma de vários meses. No extrato de consignações do SouGov, cada consignação aparece uma vez com o valor mensal; se o mesmo contrato aparecer em várias competências, use o valor de uma competência só.
- Em "contrato" coloque o número do contrato/ADE/identificador da consignação, exatamente como aparece.
- Liste em "contratos" só os descontos de consignado (empréstimos e cartões), cada um uma vez, com os dados que aparecem. Calcule parcelas_restantes = prazo_total - parcelas_pagas quando der.
- Se houver mais de um documento, junte as informações num só JSON.`;
  const dados = await pedirJSON(ia, "", texto, anexos, "low");
  return resp({ dados, ia: ia.modelo });
}

async function analisar(ia: IA, convenio: string, b: Record<string, any>) {
  const { BASE_DATA, REGRAS_GERAIS, REGRAS_INSS, REGRAS_SIAPE } = await regras();
  const base = convenio === "INSS" ? REGRAS_INSS : REGRAS_SIAPE;
  const sistema = `Você é o analista de crédito consignado da Wisecred Soluções Financeiras (correspondente bancário).
Responda em português do Brasil. Use SOMENTE a base de conhecimento abaixo (${BASE_DATA}) e os números calculados pela tela.
Nunca invente taxa, coeficiente, banco, prazo ou regra que não esteja na base ou nos dados. Se a base não cobre algo, diga "conferir com a promotora".
Não refaça as contas: os valores liberados, parcelas, saldos e trocos já vêm calculados com as taxas cadastradas pela empresa.
Regras fixas da Wisecred: (1) a parcela mínima aceita pelos bancos é R$ 30,00; opção com "abaixo_parcela_minima_30": true não pode ser oferecida. (2) Saque complementar de cartão só no banco onde aquele cartão já está averbado (RMC no banco do RMC, cartão benefício no banco do cartão benefício); veja "avisos_cartao". (3) "meta_pct" é o multiplicador de meta da tabela.

=== BASE DE CONHECIMENTO ${convenio} ===
${base}

=== SIMULAÇÃO E ATENDIMENTO NO WHATSAPP ===
${REGRAS_GERAIS}`;
  const pedido = `Dados do cliente (lidos dos documentos e conferidos pelo atendente):
${JSON.stringify(b.dados ?? {}, null, 1).slice(0, 12000)}

Opções calculadas pela tela (com as tabelas cadastradas):
${JSON.stringify(b.resultados ?? {}, null, 1).slice(0, 12000)}
${b.objetivo ? `\nObjetivo do cliente / observação do atendente: ${String(b.objetivo).slice(0, 500)}` : ""}

Devolva SOMENTE um JSON:
{
 "alertas": [{"nivel": "bloqueio | atencao | ok", "texto": "regra que se aplica a este cliente (idade × prazo do banco, espécie/vínculo atendido, margem, parcelas pagas para portabilidade, anuência, bancos suspensos…)", "fonte": "arquivo/artigo da base ou informativo"}],
 "melhor_opcao": "qual opção calculada indicar e por quê, em até 3 linhas (ou o que falta para simular)",
 "faltando": ["dados ou documentos que faltam para fechar com segurança"],
 "mensagem_cliente": "mensagem pronta para o WhatsApp, no padrão de atendimento da Wisecred: curta, sem markdown, com valor liberado, parcela e prazo da opção indicada (use os números calculados), ligada ao objetivo e com o próximo passo. Se os dados forem estimados, diga que é valor estimado a confirmar."
}
No máximo 8 alertas, só os que valem para este cliente.`;
  const out = await pedirJSON(ia, sistema, pedido, [], "medium");
  return resp({ analise: out, base: BASE_DATA, ia: ia.modelo });
}

// ---- base do plugin (só master) ----
async function baseStatus() {
  const p = await lerPlugin().catch(() => null);
  if (!p) return resp({ fonte: "padrao", texto: "Base padrão (montada em 04/12/2026 a partir do plugin)." });
  const { out, usados } = montarBase(p);
  return resp({ fonte: "plugin", nome: p.nome, enviadoEm: p.enviadoEm, por: p.por, total: Object.keys(p.arquivos).length,
    usados, tamanhos: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length])) });
}
async function baseEnviar(b: Record<string, any>, eu: any) {
  const atual = await lerPlugin().catch(() => null);
  const p = juntarPlugin(atual, b, String(eu.nome || eu.login || ""));
  if (typeof p === "string") return resp({ erro: p }, 400);
  const { out, usados } = montarBase(p);
  if (!out.REGRAS_INSS && !out.REGRAS_SIAPE && !out.REGRAS_GERAIS) return resp({ erro: "Não achei as skills do simulador (convenio-inss, convenio-siape, simulacao-consignado) no arquivo. Confira se é o plugin certo." }, 400);
  const { error } = await admin().storage.from(BUCKET).upload(ARQ, gzipSync(strToU8(JSON.stringify(p))), { upsert: true, contentType: "application/gzip" });
  if (error) throw new Error(`Não consegui guardar a base: ${error.message}`);
  REGRAS = null;
  return resp({ ok: true, nome: p.nome, enviadoEm: p.enviadoEm, por: p.por, total: Object.keys(p.arquivos).length, usados,
    tamanhos: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length])) });
}

function saida(j: any): string {
  if (typeof j?.output_text === "string" && j.output_text) return j.output_text;
  for (const o of j?.output ?? []) for (const c of o?.content ?? []) if (c?.type === "output_text" && c.text) return c.text;
  return "";
}
