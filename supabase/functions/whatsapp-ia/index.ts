// Supabase Edge Function: IA no atendimento (OpenAI). Chamada pela tela, com o login do usuário.
//   { acao:'sugerir', conversa_id, pedido? }  -> sugestão de resposta para o atendente revisar
//   { acao:'resumir', conversa_id }           -> resumo da conversa (para nota interna / transferência)
//   { acao:'transcrever', mensagem_id }       -> transcreve um áudio e guarda em midia.transcricao
// Segredos: OPENAI_API_KEY (obrigatório), OPENAI_MODELO e OPENAI_TRANSCRICAO (opcionais).
import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors } from "../_shared/meta.ts";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const OPENAI = "https://api.openai.com/v1";
const MODELO = Deno.env.get("OPENAI_MODELO") ?? "gpt-4.1-mini";
const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SISTEMA = `Você ajuda os atendentes da Wisecred Soluções Financeiras, correspondente bancário de crédito consignado
(INSS, SIAPE, servidores, FGTS, portabilidade, refinanciamento, cartão consignado), no WhatsApp.
Escreva em português do Brasil, tom cordial, simples e direto, como uma pessoa no WhatsApp (frases curtas, sem markdown).
Nunca invente taxas, valores, prazos, margens ou aprovação: se faltar informação, peça ao cliente o que falta
(ex.: contracheque, extrato do INSS, documento com foto) ou diga que vai verificar. Nunca peça senha do cliente.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return resp({ erro: "Método não permitido" }, 405);
  const chave = Deno.env.get("OPENAI_API_KEY");
  if (!chave) return resp({ erro: "A IA ainda não foi ligada: falta o segredo OPENAI_API_KEY no Supabase." }, 400);
  const usuario = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false },
  });
  let b: Record<string, any>;
  try { b = await req.json(); } catch { return resp({ erro: "Dados inválidos" }, 400); }

  try {
    if (b.acao === "transcrever") return await transcrever(usuario, chave, b.mensagem_id);
    if (b.acao === "sugerir" || b.acao === "resumir") return await texto(usuario, chave, b);
    return resp({ erro: "Ação inválida." }, 400);
  } catch (e) {
    return resp({ erro: String((e as Error).message ?? e) }, 502);
  }
});

// Lê a conversa com o login do usuário (as regras de acesso valem aqui também)
async function historico(usuario: any, conversaId: string, comNotas: boolean) {
  const { data: c } = await usuario.from("wa_conversas").select("id,nome_contato,wa_id,cliente_id,etiquetas").eq("id", conversaId).maybeSingle();
  if (!c) throw new Error("Conversa não encontrada.");
  const { data: ms } = await usuario.from("wa_mensagens").select("direcao,tipo,texto,midia,enviado_por,criado_em")
    .eq("conversa_id", conversaId).order("criado_em", { ascending: false }).limit(40);
  const itens = (ms ?? []).reverse().map((m: any) => {
    let t = m.texto ?? "";
    if (m.midia?.transcricao) t = `[áudio] ${m.midia.transcricao}`;
    else if (m.tipo === "audio") t = "[áudio sem transcrição]";
    else if (m.tipo === "image" || m.tipo === "document") t = `[${m.tipo === "image" ? "imagem" : "documento"}${m.midia?.nome ? " " + m.midia.nome : ""}] ${t}`;
    return { t: m.criado_em, l: `${m.direcao === "entrada" ? "Cliente" : "Atendente"}: ${t}`.slice(0, 1500) };
  });
  if (comNotas) {
    const { data: ns } = await usuario.from("wa_notas").select("tipo,texto,criado_em").eq("conversa_id", conversaId).order("criado_em", { ascending: false }).limit(20);
    for (const n of ns ?? []) itens.push({ t: n.criado_em, l: `(${n.tipo === "evento" ? "evento" : "nota interna"}) ${n.texto}`.slice(0, 600) });
    itens.sort((a, x) => String(a.t).localeCompare(String(x.t)));
  }
  return { c, linhas: itens.map((i) => i.l).join("\n") };
}

async function texto(usuario: any, chave: string, b: Record<string, any>) {
  const { c, linhas } = await historico(usuario, b.conversa_id, b.acao === "resumir");
  if (!linhas.trim()) return resp({ erro: "A conversa ainda não tem mensagens." }, 400);
  const nome = String(c.nome_contato ?? "").trim().split(/\s+/)[0] ?? "";
  const pedido = b.acao === "sugerir"
    ? `Conversa (mais antiga primeiro):\n${linhas}\n\nEscreva a PRÓXIMA mensagem do atendente para o cliente${nome ? ` (nome no WhatsApp: ${nome})` : ""}.
Responda só com o texto da mensagem, pronto para enviar, em até 3 parágrafos curtos.${b.pedido ? `\nOrientação do atendente: ${String(b.pedido).slice(0, 300)}` : ""}`
    : `Conversa (mais antiga primeiro):\n${linhas}\n\nFaça um resumo para outro atendente assumir a conversa, em tópicos curtos com "- ":
- o que o cliente quer (produto/convênio)
- o que já foi feito e documentos recebidos
- o que está pendente e o próximo passo
Máximo de 8 linhas. Só fatos da conversa.`;
  const r = await fetch(`${OPENAI}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODELO, temperature: b.acao === "sugerir" ? 0.5 : 0.2, max_tokens: 500,
      messages: [{ role: "system", content: SISTEMA }, { role: "user", content: pedido }] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return resp({ erro: erroOpenAI(r.status, j) }, 502);
  const saida = String(j?.choices?.[0]?.message?.content ?? "").trim();
  if (!saida) return resp({ erro: "A IA não devolveu texto. Tente de novo." }, 502);
  return resp({ ok: true, texto: saida });
}

async function transcrever(usuario: any, chave: string, mensagemId: string) {
  const { data: m } = await usuario.from("wa_mensagens").select("id,tipo,midia").eq("id", mensagemId).maybeSingle();
  if (!m) return resp({ erro: "Mensagem não encontrada." }, 404);
  if (m.midia?.transcricao) return resp({ ok: true, texto: m.midia.transcricao });
  if (!m.midia?.caminho || !/^audio\//.test(m.midia?.mime ?? "")) return resp({ erro: "Esta mensagem não é um áudio (ou ainda está baixando)." }, 400);
  const { data: arq, error } = await admin.storage.from("whatsapp").download(m.midia.caminho);
  if (error || !arq) return resp({ erro: "Não consegui abrir o áudio." }, 500);
  if (arq.size > 24 * 1048576) return resp({ erro: "Áudio grande demais para transcrever (máx. 24 MB)." }, 400);
  const ext = (m.midia.caminho.split(".").pop() ?? "ogg").toLowerCase();
  const nomeArq = `audio.${ext === "opus" ? "ogg" : ext}`;

  let texto = "", ultimoErro = "";
  for (const modelo of [Deno.env.get("OPENAI_TRANSCRICAO") ?? "gpt-4o-mini-transcribe", "whisper-1"]) {
    const fd = new FormData();
    fd.append("file", new File([arq], nomeArq, { type: m.midia.mime }));
    fd.append("model", modelo);
    fd.append("language", "pt");
    const r = await fetch(`${OPENAI}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${chave}` }, body: fd });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { texto = String(j?.text ?? "").trim(); break; }
    ultimoErro = erroOpenAI(r.status, j);
    if (![400, 404].includes(r.status)) break;   // modelo indisponível: tenta o próximo
  }
  if (!texto && ultimoErro) return resp({ erro: ultimoErro }, 502);
  texto = texto || "(áudio sem fala)";
  const { data: atual } = await admin.from("wa_mensagens").select("midia").eq("id", m.id).single();
  await admin.from("wa_mensagens").update({ midia: { ...(atual?.midia ?? {}), transcricao: texto } }).eq("id", m.id);
  return resp({ ok: true, texto });
}

function erroOpenAI(status: number, j: any) {
  const msg = String(j?.error?.message ?? "");
  if (status === 401) return "A chave da OpenAI é inválida. Confira o segredo OPENAI_API_KEY.";
  if (status === 429 && /quota|billing|credit/i.test(msg)) return "Acabou o crédito da OpenAI. Coloque crédito em platform.openai.com › Billing.";
  if (status === 429) return "A OpenAI pediu para esperar um pouco. Tente de novo em instantes.";
  return msg || `A OpenAI respondeu HTTP ${status}`;
}
