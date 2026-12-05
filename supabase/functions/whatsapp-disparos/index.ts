// Supabase Edge Function: envia aos poucos os disparos de modelo para listas.
// Chamada a cada minuto pelo agendador do banco (pg_cron + pg_net), com o
// cabeçalho x-cron = chave guardada no cofre (wa_cron_chave). verify_jwt = false.
// Limite por minuto, horário, opt-out e repetidos ficam em wa_pegar_disparos.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corpoEnvio, GRAPH } from "../_shared/meta.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });

// Erros que valem para o disparo todo: pausa em vez de queimar a lista
const PAUSA = new Set([190, 130429, 131048, 131056, 131031, 132001, 132000, 132015, 132016, 368]);

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  const { data: chave } = await admin.rpc("wa_cron_chave");
  if (!chave || req.headers.get("x-cron") !== chave) return json({ erro: "Não autorizado" }, 401);

  const { data: lista, error } = await admin.rpc("wa_pegar_disparos", { p_limite: 60 });
  if (error) return json({ erro: error.message }, 500);

  const tokens = new Map<string, string | null>();
  const pausados = new Set<string>();
  let ok = 0, falhas = 0;
  for (const p of (lista ?? []) as any[]) {
    if (pausados.has(p.disparo_id)) {   // disparo pausado neste minuto: devolve para a fila
      await admin.from("wa_disparo_itens").update({ status: "fila", enviado_em: null, mensagem_id: null }).eq("id", p.item_id).eq("status", "enviando");
      await admin.from("wa_mensagens").delete().eq("id", p.mensagem_id).is("wamid", null);
      continue;
    }
    if (!tokens.has(p.phone_number_id)) {
      const { data } = await admin.rpc("wa_token", { p_phone_number_id: p.phone_number_id });
      tokens.set(p.phone_number_id, data ?? Deno.env.get("WHATSAPP_TOKEN") ?? null);
    }
    const tk = tokens.get(p.phone_number_id);
    let erro: { code?: number; message?: string } | null = null, wamid: string | null = null;
    if (!tk) erro = { code: 190, message: "Token não configurado" };
    else {
      try {
        const r = await fetch(`${GRAPH}/${p.phone_number_id}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" },
          body: JSON.stringify(corpoEnvio(p.para, "template", undefined, p.template)),
        });
        const j = await r.json().catch(() => ({}));
        wamid = j?.messages?.[0]?.id ?? null;
        if (!r.ok || !wamid) erro = j?.error ?? { message: `HTTP ${r.status}` };
      } catch (e) { erro = { message: String(e) }; }
    }
    const pausar = !!erro && PAUSA.has(Number(erro.code));
    await admin.rpc("wa_confirmar_envio", { p_mensagem: p.mensagem_id, p_wamid: wamid, p_erro: erro });
    await admin.rpc("wa_disparo_resultado", { p_item: p.item_id, p_erro: erro ? traduzErro(erro) : null, p_pausar: pausar });
    if (pausar) pausados.add(p.disparo_id);
    erro ? falhas++ : ok++;
  }
  return json({ enviadas: ok, falhas });
});

function traduzErro(e: { code?: number; message?: string }) {
  switch (e.code) {
    case 131026: return "Este número não tem WhatsApp ou não pode receber a mensagem.";
    case 131049: return "A Meta segurou a mensagem para não cansar o cliente (muitas mensagens de marketing). Tente outro dia.";
    case 131050: return "O cliente parou de receber mensagens de marketing desta empresa.";
    case 132001: return "Modelo não encontrado ou ainda não aprovado pela Meta. Disparo pausado.";
    case 132000: return "A quantidade de variáveis não bate com o modelo. Disparo pausado.";
    case 132015: case 132016: return "O modelo foi pausado ou desativado pela Meta (qualidade baixa). Disparo pausado.";
    case 130429: case 131056: return "Limite de envio da Meta atingido. Disparo pausado; retome mais tarde.";
    case 131048: return "A Meta limitou o número por excesso de bloqueios ou denúncias. Disparo pausado.";
    case 131031: case 368: return "A conta do WhatsApp está bloqueada ou restrita pela Meta. Disparo pausado.";
    case 190: return "Token da Meta expirado ou inválido. O master precisa gravar um novo. Disparo pausado.";
    default: return e.message ?? "A Meta recusou o envio.";
  }
}
