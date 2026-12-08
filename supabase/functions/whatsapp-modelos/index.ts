// Supabase Edge Function: busca na Meta os modelos de mensagem (templates) de um número
// e grava em wa_templates. Também liga o app aos avisos da conta (subscribed_apps). Só o master pode chamar.
//   supabase functions deploy whatsapp-modelos
// Corpo: { conta_id }                         -> busca os modelos
//        { conta_id, acao:'criar', nome, categoria, idioma, corpo, exemplos[], rodape } -> manda modelo novo para aprovação
//        { conta_id, acao:'apagar', nome }     -> apaga o modelo na Meta
//        botoes (no criar): [{ tipo:'resposta'|'link', texto, url? }] (até 10; link até 2, sem variável)
//        { conta_id, acao:'custos', de, ate }  -> quanto a Meta cobrou (por dia e por categoria)
//        { conta_id, acao:'saude' }            -> confere se o número está conectado (qualquer usuário logado; religa os avisos se caíram)
import { createClient } from "jsr:@supabase/supabase-js@2";
import { cors, GRAPH } from "../_shared/meta.ts";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return resp({ erro: "Método não permitido" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const usuario = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });

  let b: Record<string, any>;
  try { b = await req.json(); } catch { return resp({ erro: "Dados inválidos" }, 400); }

  const { data: master } = await usuario.rpc("sou_master");
  if (master !== true && b.acao !== "saude") return resp({ erro: "Somente o master pode atualizar os modelos." }, 403);
  // A leitura como usuário garante que a conta é da empresa dele
  const { data: conta } = await usuario.from("wa_contas").select("id,empresa_id,phone_number_id,waba_id").eq("id", b.conta_id).maybeSingle();
  if (!conta) return resp({ erro: "Número não encontrado." }, 404);
  if (!conta.waba_id) return resp({ erro: "Preencha a identificação da conta do WhatsApp Business (WABA) deste número." }, 400);

  const { data: token } = await admin.rpc("wa_token", { p_phone_number_id: conta.phone_number_id });
  const tk = token ?? Deno.env.get("WHATSAPP_TOKEN");
  if (b.acao === "saude") return saude(conta, tk);
  if (!tk) return resp({ erro: "O token do WhatsApp ainda não foi configurado." }, 400);

  if (b.acao === "criar") return criar(conta, tk, b);
  if (b.acao === "apagar") return apagar(conta, tk, b);
  if (b.acao === "custos") return custos(conta, tk, b);

  // Garante que o nosso app recebe os avisos desta conta (equivale a "assinar" a WABA; pode repetir sem problema)
  let webhook_ligado = false;
  try {
    const r = await fetch(`${GRAPH}/${conta.waba_id}/subscribed_apps`, { method: "POST", headers: { Authorization: `Bearer ${tk}` } });
    webhook_ligado = r.ok && (await r.json().catch(() => ({})))?.success === true;
  } catch (_) { /* segue para os modelos */ }

  const modelos: any[] = [];
  let url: string | null = `${GRAPH}/${conta.waba_id}/message_templates?limit=100&fields=name,language,category,status,components`;
  while (url) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${tk}` } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return resp({ erro: j?.error?.message ?? `A Meta respondeu HTTP ${r.status}` }, 502);
    modelos.push(...(j.data ?? []));
    url = j.paging?.next ?? null;
  }

  const linhas = modelos.map((m) => ({
    empresa_id: conta.empresa_id, conta_id: conta.id, nome: m.name, idioma: m.language,
    categoria: m.category, status: m.status, componentes: m.components ?? null,
    corpo: (m.components ?? []).find((c: any) => c.type === "BODY")?.text ?? null,
    atualizado_em: new Date().toISOString(),
  }));
  if (linhas.length) {
    const { error } = await admin.from("wa_templates").upsert(linhas, { onConflict: "conta_id,nome,idioma" });
    if (error) return resp({ erro: error.message }, 500);
  }
  return resp({ ok: true, webhook_ligado, total: linhas.length, aprovados: linhas.filter((l) => l.status === "APPROVED").length });
});

// Modelo novo: só corpo (com {{1}}, {{2}}...) e rodapé opcional. A Meta analisa e devolve PENDING.
async function criar(conta: any, tk: string, b: Record<string, any>) {
  const nome = String(b.nome ?? "").trim().toLowerCase();
  const corpo = String(b.corpo ?? "").trim();
  const categoria = b.categoria === "UTILITY" ? "UTILITY" : "MARKETING";
  const idioma = String(b.idioma ?? "pt_BR");
  const rodape = String(b.rodape ?? "").trim();
  if (!/^[a-z0-9_]{1,512}$/.test(nome)) return resp({ erro: "Nome do modelo: só letras minúsculas, números e _ (sem espaço ou acento)." }, 400);
  if (!corpo || corpo.length > 1024) return resp({ erro: "O texto do modelo precisa ter entre 1 e 1024 caracteres." }, 400);
  const nums = [...new Set([...corpo.matchAll(/\{\{(\d+)\}\}/g)].map((m) => +m[1]))].sort((a, c) => a - c);
  if (nums.some((n, i) => n !== i + 1)) return resp({ erro: "As variáveis precisam ser {{1}}, {{2}}, {{3}}... em sequência." }, 400);
  if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*[.!?]?\s*$/.test(corpo)) return resp({ erro: "A Meta não aceita o texto começando ou terminando com variável. Coloque uma palavra antes/depois." }, 400);
  const exemplos: string[] = (b.exemplos ?? []).map((x: unknown) => String(x ?? "").trim());
  if (nums.length && exemplos.slice(0, nums.length).some((x) => !x)) return resp({ erro: "Preencha um exemplo para cada variável (a Meta pede para analisar)." }, 400);
  if (rodape.length > 60) return resp({ erro: "O rodapé tem no máximo 60 caracteres." }, 400);

  const componentes: any[] = [{ type: "BODY", text: corpo, ...(nums.length ? { example: { body_text: [exemplos.slice(0, nums.length)] } } : {}) }];
  if (rodape) componentes.push({ type: "FOOTER", text: rodape });
  const bts: any[] = Array.isArray(b.botoes) ? b.botoes.filter((x: any) => x && String(x.texto ?? "").trim()) : [];
  if (bts.length > 10) return resp({ erro: "No máximo 10 botões." }, 400);
  if (bts.filter((x) => x.tipo === "link").length > 2) return resp({ erro: "No máximo 2 botões de link." }, 400);
  for (const x of bts) {
    if (String(x.texto).trim().length > 25) return resp({ erro: "O texto do botão tem no máximo 25 caracteres." }, 400);
    if (x.tipo === "link" && !/^https:\/\/\S+$/.test(String(x.url ?? "").trim())) return resp({ erro: "O botão de link precisa de um endereço começando com https://" }, 400);
  }
  if (bts.length) componentes.push({ type: "BUTTONS", buttons: bts.map((x) => x.tipo === "link"
    ? { type: "URL", text: String(x.texto).trim(), url: String(x.url).trim() }
    : { type: "QUICK_REPLY", text: String(x.texto).trim() }) });
  const r = await fetch(`${GRAPH}/${conta.waba_id}/message_templates`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: nome, language: idioma, category: categoria, components: componentes }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = j?.error ?? {};
    const msg = e.error_user_msg || e.error_user_title || e.message || `A Meta respondeu HTTP ${r.status}`;
    return resp({ erro: /already exists|já existe/i.test(String(msg)) ? "Já existe um modelo com esse nome e idioma na Meta. Use outro nome." : msg }, 502);
  }
  const { error } = await admin.from("wa_templates").upsert({
    empresa_id: conta.empresa_id, conta_id: conta.id, nome, idioma, categoria: j.category ?? categoria, status: j.status ?? "PENDING",
    corpo, componentes: componentes, atualizado_em: new Date().toISOString(),
  }, { onConflict: "conta_id,nome,idioma" });
  if (error) return resp({ erro: error.message }, 500);
  return resp({ ok: true, status: j.status ?? "PENDING" });
}

async function apagar(conta: any, tk: string, b: Record<string, any>) {
  const nome = String(b.nome ?? "").trim();
  if (!nome) return resp({ erro: "Modelo não informado." }, 400);
  const r = await fetch(`${GRAPH}/${conta.waba_id}/message_templates?name=${encodeURIComponent(nome)}`, {
    method: "DELETE", headers: { Authorization: `Bearer ${tk}` },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && !/not found|does not exist/i.test(String(j?.error?.message ?? ""))) return resp({ erro: j?.error?.error_user_msg || j?.error?.message || `A Meta respondeu HTTP ${r.status}` }, 502);
  await admin.from("wa_templates").delete().eq("conta_id", conta.id).eq("nome", nome);
  return resp({ ok: true });
}

// Custos cobrados pela Meta no período (pricing_analytics; contas antigas: conversation_analytics)
async function custos(conta: any, tk: string, b: Record<string, any>) {
  const de = Math.floor(new Date(b.de ?? Date.now() - 30 * 864e5).getTime() / 1000);
  const ate = Math.floor(new Date(b.ate ?? Date.now()).getTime() / 1000);
  if (!isFinite(de) || !isFinite(ate) || ate <= de) return resp({ erro: "Período inválido." }, 400);
  const H = { Authorization: `Bearer ${tk}` };
  const campos = `pricing_analytics.start(${de}).end(${ate}).granularity(DAILY).dimensions(["PRICING_CATEGORY","PRICING_TYPE"])`;
  let r = await fetch(`${GRAPH}/${conta.waba_id}?fields=currency,${encodeURIComponent(campos)}`, { headers: H });
  let j = await r.json().catch(() => ({}));
  const pontos: any[] = [];
  if (r.ok && j.pricing_analytics) {
    for (const d of j.pricing_analytics.data ?? []) for (const p of d.data_points ?? [])
      pontos.push({ dia: new Date(p.start * 1000).toISOString().slice(0, 10), categoria: p.pricing_category ?? "", tipo: p.pricing_type ?? "", qtd: p.volume ?? 0, custo: p.cost ?? 0 });
  } else {
    const c2 = `conversation_analytics.start(${de}).end(${ate}).granularity(DAILY).metric_types(["COST","CONVERSATION"]).dimensions(["CONVERSATION_CATEGORY"])`;
    r = await fetch(`${GRAPH}/${conta.waba_id}?fields=currency,${encodeURIComponent(c2)}`, { headers: H });
    j = await r.json().catch(() => ({}));
    if (!r.ok) return resp({ erro: j?.error?.error_user_msg || j?.error?.message || `A Meta respondeu HTTP ${r.status}` }, 502);
    for (const d of j.conversation_analytics?.data ?? []) for (const p of d.data_points ?? [])
      pontos.push({ dia: new Date(p.start * 1000).toISOString().slice(0, 10), categoria: p.conversation_category ?? "", tipo: "", qtd: p.conversation ?? 0, custo: p.cost ?? 0 });
  }
  const total = pontos.reduce((t, p) => t + (Number(p.custo) || 0), 0);
  return resp({ ok: true, moeda: j.currency ?? "USD", total, pontos });
}

// Saúde do número: token válido, número conectado, qualidade e avisos (webhook) ligados à conta
async function saude(conta: any, tk: string | null) {
  const problemas: string[] = [];
  if (!tk) return resp({ ok: true, problemas: ["O token do WhatsApp não está configurado. O master precisa gravar em Configurar WhatsApp."] });
  const H = { Authorization: `Bearer ${tk}` };
  let status = "", qualidade = "", religado = false;
  try {
    const r = await fetch(`${GRAPH}/${conta.phone_number_id}?fields=status,quality_rating,display_phone_number`, { headers: H });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const cod = j?.error?.code;
      problemas.push(cod === 190 ? "O token da Meta expirou ou foi trocado. O master precisa gravar um novo em Configurar WhatsApp."
        : `A Meta não respondeu sobre o número: ${j?.error?.message ?? "HTTP " + r.status}`);
    } else {
      status = String(j.status ?? ""); qualidade = String(j.quality_rating ?? "");
      if (status && !["CONNECTED", "MIGRATED"].includes(status.toUpperCase())) problemas.push(`O número está com situação "${status}" na Meta e pode não enviar nem receber mensagens.`);
      if (qualidade.toUpperCase() === "RED") problemas.push("A qualidade do número está baixa (vermelha) na Meta. Reduza disparos para não ser limitado.");
    }
  } catch (_) { problemas.push("Não consegui falar com a Meta agora."); }
  if (conta.waba_id && !problemas.some((p) => p.includes("token"))) {
    try {
      const r = await fetch(`${GRAPH}/${conta.waba_id}/subscribed_apps`, { headers: H });
      const j = await r.json().catch(() => ({}));
      if (r.ok && Array.isArray(j.data) && j.data.length === 0) {
        // Os avisos de mensagens novas deixaram de vir para o CRM: tenta religar sozinho
        const r2 = await fetch(`${GRAPH}/${conta.waba_id}/subscribed_apps`, { method: "POST", headers: H });
        religado = r2.ok && (await r2.json().catch(() => ({})))?.success === true;
        if (!religado) problemas.push("As mensagens novas pararam de chegar ao CRM (a conta foi desligada do app na Meta). O master deve clicar em \"Ligar conta e buscar modelos\".");
      }
    } catch (_) { /* segue */ }
  }
  return resp({ ok: true, problemas, status, qualidade, religado });
}
