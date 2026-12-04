// Supabase Edge Function: envia mensagem pelo WhatsApp oficial.
// Chamada pela tela do CRM com o login do usuário (Authorization: Bearer <access_token>).
//   supabase functions deploy whatsapp-enviar
// Corpo (JSON):
//   responder:      { conversa_id, texto, responde_a? }
//   modelo:         { conversa_id, template: { nome, idioma, variaveis: [] } }
//   nova conversa:  { conta_id, telefone, cliente_id?, template: {...} }
//   arquivo:        { conversa_id, midia: { caminho, mime, nome }, texto? (legenda) }
// As regras (permissão do grupo, janela de 24h, opt-out, empresa) ficam no banco,
// em wa_preparar_envio. Aqui só se fala com a Meta.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { corpoEnvio, cors, GRAPH } from "../_shared/meta.ts";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return resp({ erro: "Método não permitido" }, 405);

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return resp({ erro: "Faça login novamente." }, 401);

  // Cliente "como o usuário": o banco aplica as regras de acesso dele
  const usuario = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });

  let b: Record<string, any>;
  try { b = await req.json(); } catch { return resp({ erro: "Dados inválidos" }, 400); }
  if (b.midia) return enviarMidia(usuario, b);
  const tipo = b.template ? "template" : "text";

  const { data: prep, error: e1 } = await usuario.rpc("wa_preparar_envio", {
    p_conversa: b.conversa_id ?? null, p_tipo: tipo, p_texto: b.texto ?? null, p_template: b.template ?? null,
    p_conta: b.conta_id ?? null, p_telefone: b.telefone ?? null, p_cliente: b.cliente_id ?? null, p_responde_a: b.responde_a ?? null,
  });
  if (e1) return resp({ erro: e1.message }, 400);

  const { data: token } = await admin.rpc("wa_token", { p_phone_number_id: prep.phone_number_id });
  const tk = token ?? Deno.env.get("WHATSAPP_TOKEN"); // reserva: token único da Wisecred em variável de ambiente
  if (!tk) {
    await admin.rpc("wa_confirmar_envio", { p_mensagem: prep.mensagem_id, p_wamid: null, p_erro: { message: "Token não configurado" } });
    return resp({ erro: "O token do WhatsApp desta empresa não foi configurado." }, 500);
  }

  const r = await fetch(`${GRAPH}/${prep.phone_number_id}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" },
    body: JSON.stringify(corpoEnvio(prep.para, tipo, b.texto, b.template, b.responde_a)),
  });
  const j = await r.json().catch(() => ({}));
  const wamid = j?.messages?.[0]?.id ?? null;
  const erro = r.ok && wamid ? null : (j?.error ?? { message: `HTTP ${r.status}` });

  await admin.rpc("wa_confirmar_envio", { p_mensagem: prep.mensagem_id, p_wamid: wamid, p_erro: erro });
  if (erro) return resp({ erro: traduzErro(erro), detalhe: erro, mensagem_id: prep.mensagem_id }, 502);
  return resp({ ok: true, mensagem_id: prep.mensagem_id, conversa_id: prep.conversa_id, wamid });
});

// Arquivo: o banco confere as regras; a Meta baixa o arquivo por um link temporário do Storage
async function enviarMidia(usuario: any, b: Record<string, any>) {
  const { data: prep, error: e1 } = await usuario.rpc("wa_preparar_midia", {
    p_conversa: b.conversa_id ?? null, p_midia: b.midia, p_legenda: b.texto ?? null,
  });
  if (e1) return resp({ erro: e1.message }, 400);
  const falhar = async (erro: { code?: number; message?: string }) => {
    await admin.rpc("wa_confirmar_envio", { p_mensagem: prep.mensagem_id, p_wamid: null, p_erro: erro });
    return resp({ erro: traduzErro(erro), detalhe: erro, mensagem_id: prep.mensagem_id }, 502);
  };
  const { data: token } = await admin.rpc("wa_token", { p_phone_number_id: prep.phone_number_id });
  const tk = token ?? Deno.env.get("WHATSAPP_TOKEN");
  if (!tk) return falhar({ message: "Token não configurado" });
  const { data: link, error: e2 } = await admin.storage.from("whatsapp").createSignedUrl(prep.caminho, 3600);
  if (e2 || !link?.signedUrl) return falhar({ message: "Arquivo não encontrado no servidor. Anexe de novo." });

  const t = prep.tipo as string;
  const obj: Record<string, unknown> = { link: link.signedUrl };
  if (t !== "audio" && prep.legenda) obj.caption = prep.legenda;
  if (t === "document") obj.filename = prep.nome;
  const r = await fetch(`${GRAPH}/${prep.phone_number_id}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: prep.para, type: t, [t]: obj }),
  });
  const j = await r.json().catch(() => ({}));
  const wamid = j?.messages?.[0]?.id ?? null;
  const erro = r.ok && wamid ? null : (j?.error ?? { message: `HTTP ${r.status}` });
  if (erro) return falhar(erro);
  await admin.rpc("wa_confirmar_envio", { p_mensagem: prep.mensagem_id, p_wamid: wamid, p_erro: null });
  return resp({ ok: true, mensagem_id: prep.mensagem_id, conversa_id: prep.conversa_id, wamid });
}

// Erros mais comuns da Meta em português
function traduzErro(e: { code?: number; message?: string }) {
  switch (e.code) {
    case 131047: return "Passaram 24h desde a última mensagem do cliente. Use um modelo aprovado.";
    case 131053: return "A Meta não conseguiu usar o arquivo. Confira o formato e o tamanho.";
    case 131026: return "Este número não tem WhatsApp ou não pode receber a mensagem.";
    case 132001: return "Modelo não encontrado ou ainda não aprovado pela Meta.";
    case 132000: return "A quantidade de variáveis não bate com o modelo.";
    case 131056: return "Muitas mensagens seguidas para este número. Aguarde um pouco.";
    case 130429: return "Limite de envio da Meta atingido. Tente em alguns minutos.";
    case 190: return "Token da Meta expirado ou inválido. O master precisa gravar um novo.";
    case 131031: return "A conta do WhatsApp Business está bloqueada na Meta.";
    default: return e.message ?? "A Meta recusou o envio.";
  }
}
