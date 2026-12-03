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

type Midia = { mensagem_id: string; media_id: string; mime?: string; phone_number_id: string; empresa_id: string; conversa_id: string };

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
  const tarefas: Promise<unknown>[] = ((midias ?? []) as Midia[]).map(guardarMidia);
  // LGPD: de vez em quando apaga o registro bruto com mais de 15 dias (o projeto não tem pg_cron)
  if (Math.random() < 0.02) {
    tarefas.push(admin.from("wa_webhook_log").delete().lt("recebido_em", new Date(Date.now() - 15 * 864e5).toISOString()));
  }
  const tarefa = Promise.all(tarefas);
  // @ts-ignore EdgeRuntime existe no Supabase
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(tarefa); else await tarefa;

  return new Response("ok", { status: 200 });
});
