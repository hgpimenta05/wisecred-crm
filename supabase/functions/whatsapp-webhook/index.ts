// Supabase Edge Function: recebe os avisos da Meta (mensagens e status).
// Publicar SEM exigir login (a Meta não tem login do Supabase):
//   supabase functions deploy whatsapp-webhook --no-verify-jwt
// Segredos (Painel do Supabase > Edge Functions > Secrets), nunca no código:
//   WHATSAPP_VERIFY_TOKEN  frase que você inventa e repete na tela de Webhook da Meta
//   META_APP_SECRET        "Chave secreta do app" (Meta for Developers > Configurações > Básico)
//   (SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem por padrão)
import { createClient } from "jsr:@supabase/supabase-js@2";
import { assinaturaValida, GRAPH } from "../_shared/meta.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

type Auto = { auto?: boolean; robo?: boolean; conversa_id: string; phone_number_id: string; para: string; texto?: string };
type Midia = { mensagem_id: string; media_id: string; mime?: string; phone_number_id: string; empresa_id: string; conversa_id: string };

async function tokenDe(pn: string) {
  const { data } = await admin.rpc("wa_token", { p_phone_number_id: pn });
  return (data as string | null) ?? Deno.env.get("WHATSAPP_TOKEN") ?? null;
}

// Manda um texto sozinho (fora do horário, menu de triagem, robô) e registra na conversa
async function enviarAuto(a: Auto, texto: string, autor = "sistema") {
  try {
    const tk = await tokenDe(a.phone_number_id);
    if (!tk) return;
    const r = await fetch(`${GRAPH}/${a.phone_number_id}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: a.para, type: "text", text: { body: texto } }),
    });
    const j = await r.json().catch(() => ({}));
    const wamid = j?.messages?.[0]?.id ?? null;
    await admin.rpc("wa_registrar_auto", { p_conversa: a.conversa_id, p_texto: texto, p_wamid: wamid,
      p_erro: r.ok && wamid ? null : (j?.error ?? { message: `HTTP ${r.status}` }), p_autor: autor });
  } catch (e) { console.error("auto", e); }
}

// Robô de IA: responde enquanto nenhum atendente assumiu; passa para a equipe quando precisa
async function robo(a: Auto) {
  const chave = Deno.env.get("OPENAI_API_KEY");
  if (!chave) return;
  try {
    const { data: ctx } = await admin.rpc("wa_robo_contexto", { p_conversa: a.conversa_id });
    if (!ctx?.ainda_sem_atendente) return;
    const linhas = (ctx.mensagens ?? []).map((m: any) => `${m.d === "entrada" ? "Cliente" : "Empresa"}: ${String(m.t ?? "").slice(0, 800)}`).join("\n");
    const sistema = `Você é o assistente virtual de ${ctx.empresa ?? "uma empresa"} no WhatsApp. Escreva em português do Brasil, frases curtas, sem markdown.
${ctx.instrucoes ?? "Atenda com cordialidade, entenda o que o cliente precisa e colete as informações básicas para um atendente continuar."}
Nunca invente valores, taxas, prazos ou aprovação. Nunca peça senha.
Se o cliente pedir para falar com uma pessoa, estiver irritado, ou você não souber responder com segurança, responda avisando que um atendente vai continuar e termine a mensagem com #ATENDENTE.`;
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST", headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("OPENAI_MODELO") ?? "gpt-4.1-mini", temperature: 0.3, max_tokens: 350,
        messages: [{ role: "system", content: sistema }, { role: "user", content: `Conversa até agora:\n${linhas}\n\nEscreva a próxima mensagem da empresa.` }] }),
    });
    const j = await r.json().catch(() => ({}));
    let texto = String(j?.choices?.[0]?.message?.content ?? "").trim();
    if (!texto) return;
    const passar = texto.includes("#ATENDENTE");
    texto = texto.replace(/#ATENDENTE/g, "").trim();
    if (texto) await enviarAuto(a, texto, "robo");
    if (passar) await admin.from("wa_conversas").update({ ia_respostas: 9999 }).eq("id", a.conversa_id);
  } catch (e) { console.error("robo", e); }
}

// Baixa a foto/documento da Meta (o link dela expira) e guarda no Storage privado
async function guardarMidia(m: Midia) {
  try {
    const { data: token } = await admin.rpc("wa_token", { p_phone_number_id: m.phone_number_id });
    if (!token) return;
    const info = await (await fetch(`${GRAPH}/${m.media_id}`, { headers: { Authorization: `Bearer ${token}` } })).json();
    if (!info?.url) return;
    const arq = await fetch(info.url, { headers: { Authorization: `Bearer ${token}` } });
    if (!arq.ok) return;
    const ext = (m.mime ?? info.mime_type ?? "").split("/")[1]?.split(";")[0] ?? "bin";
    const caminho = `${m.empresa_id}/${m.conversa_id}/${m.mensagem_id}.${ext}`;
    const { error } = await admin.storage.from("whatsapp").upload(caminho, await arq.arrayBuffer(), {
      contentType: m.mime ?? info.mime_type, upsert: true,
    });
    if (!error) await admin.rpc("wa_midia_salva", { p_mensagem: m.mensagem_id, p_caminho: caminho });
  } catch (e) {
    console.error("midia", m.media_id, e);
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // 1) Verificação feita pela Meta quando você salva a URL do webhook
  if (req.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe" &&
      url.searchParams.get("hub.verify_token") === Deno.env.get("WHATSAPP_VERIFY_TOKEN");
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 }) : new Response("Proibido", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Método não permitido", { status: 405 });

  // 2) Confere a assinatura antes de acreditar no conteúdo
  const corpo = await req.text();
  if (!(await assinaturaValida(corpo, req.headers.get("x-hub-signature-256"), Deno.env.get("META_APP_SECRET") ?? ""))) {
    return new Response("Assinatura inválida", { status: 401 });
  }

  let payload: unknown;
  try { payload = JSON.parse(corpo); } catch { return new Response("JSON inválido", { status: 400 }); }

  // 3) Grava no banco (empresa certa, cliente pelo telefone, status das enviadas)
  const { data: midias, error } = await admin.rpc("wa_processar_webhook", { payload });
  if (error) {
    console.error("webhook", error);
    return new Response("erro", { status: 500 }); // a Meta tenta de novo depois
  }

  // 4) Baixa as mídias sem segurar a resposta (a Meta quer resposta rápida)
  const itens = (midias ?? []) as (Midia & Auto)[];
  const tarefas: Promise<unknown>[] = itens.filter((it) => it.media_id).map(guardarMidia);
  // Mensagens automáticas em ordem (fora do horário antes do menu, depois o robô)
  const autos = itens.filter((it) => (it.auto && it.texto) || it.robo);
  if (autos.length) tarefas.push((async () => { for (const it of autos) await (it.robo ? robo(it) : enviarAuto(it, it.texto!)); })());
  // LGPD: de vez em quando apaga o registro bruto com mais de 15 dias (o projeto não tem pg_cron)
  if (Math.random() < 0.02) {
    tarefas.push(admin.from("wa_webhook_log").delete().lt("recebido_em", new Date(Date.now() - 15 * 864e5).toISOString()));
  }
  const tarefa = Promise.all(tarefas);
  // @ts-ignore EdgeRuntime existe no Supabase
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(tarefa); else await tarefa;

  return new Response("ok", { status: 200 });
});
