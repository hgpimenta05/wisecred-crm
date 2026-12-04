// Supabase Edge Function: envia as mensagens programadas que já venceram.
// Chamada a cada minuto pelo agendador do banco (pg_cron + pg_net), com o
// cabeçalho x-cron = chave guardada no cofre (wa_cron_chave). verify_jwt = false.
// As regras (conta ativa, opt-out, janela de 24h) ficam em wa_pegar_programadas.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corpoEnvio, GRAPH } from "../_shared/meta.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  const { data: chave } = await admin.rpc("wa_cron_chave");
  if (!chave || req.headers.get("x-cron") !== chave) return json({ erro: "Não autorizado" }, 401);

  const { data: lista, error } = await admin.rpc("wa_pegar_programadas", { p_limite: 30 });
  if (error) return json({ erro: error.message }, 500);

  const tokens = new Map<string, string | null>();
  let ok = 0, falhas = 0;
  for (const p of (lista ?? []) as any[]) {
    if (!tokens.has(p.phone_number_id)) {
      const { data } = await admin.rpc("wa_token", { p_phone_number_id: p.phone_number_id });
      tokens.set(p.phone_number_id, data ?? Deno.env.get("WHATSAPP_TOKEN") ?? null);
    }
    const tk = tokens.get(p.phone_number_id);
    let erro: { code?: number; message?: string } | null = null, wamid: string | null = null;
    if (!tk) erro = { message: "Token não configurado" };
    else {
      try {
        const r = await fetch(`${GRAPH}/${p.phone_number_id}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" },
          body: JSON.stringify(corpoEnvio(p.para, p.tipo, p.texto, p.template ?? undefined)),
        });
        const j = await r.json().catch(() => ({}));
        wamid = j?.messages?.[0]?.id ?? null;
        if (!r.ok || !wamid) erro = j?.error ?? { message: `HTTP ${r.status}` };
      } catch (e) { erro = { message: String(e) }; }
    }
    await admin.rpc("wa_confirmar_envio", { p_mensagem: p.mensagem_id, p_wamid: wamid, p_erro: erro });
    await admin.rpc("wa_programada_resultado", { p_programada: p.programada_id, p_erro: erro ? traduzErro(erro) : null });
    erro ? falhas++ : ok++;
  }
  return json({ enviadas: ok, falhas });
});

function traduzErro(e: { code?: number; message?: string }) {
  switch (e.code) {
    case 131047: return "Passaram 24h desde a última mensagem do cliente. Programe um modelo aprovado.";
    case 131026: return "Este número não tem WhatsApp ou não pode receber a mensagem.";
    case 132001: return "Modelo não encontrado ou ainda não aprovado pela Meta.";
    case 132000: return "A quantidade de variáveis não bate com o modelo.";
    case 130429: return "Limite de envio da Meta atingido.";
    case 190: return "Token da Meta expirado ou inválido. O master precisa gravar um novo.";
    default: return e.message ?? "A Meta recusou o envio.";
  }
}
