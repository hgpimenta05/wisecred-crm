// Supabase Edge Function: busca na Meta os modelos de mensagem (templates) de um número
// e grava em wa_templates. Também liga o app aos avisos da conta (subscribed_apps). Só o master pode chamar.
//   supabase functions deploy whatsapp-modelos
// Corpo: { conta_id }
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
  if (master !== true) return resp({ erro: "Somente o master pode atualizar os modelos." }, 403);
  // A leitura como usuário garante que a conta é da empresa dele
  const { data: conta } = await usuario.from("wa_contas").select("id,empresa_id,phone_number_id,waba_id").eq("id", b.conta_id).maybeSingle();
  if (!conta) return resp({ erro: "Número não encontrado." }, 404);
  if (!conta.waba_id) return resp({ erro: "Preencha a identificação da conta do WhatsApp Business (WABA) deste número." }, 400);

  const { data: token } = await admin.rpc("wa_token", { p_phone_number_id: conta.phone_number_id });
  const tk = token ?? Deno.env.get("WHATSAPP_TOKEN");
  if (!tk) return resp({ erro: "O token do WhatsApp ainda não foi configurado." }, 400);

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
