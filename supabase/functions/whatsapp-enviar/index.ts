// Supabase Edge Function: envia mensagem pelo WhatsApp oficial.
// Chamada pela tela do CRM com o login do usuário (Authorization: Bearer <access_token>).
//   supabase functions deploy whatsapp-enviar
// Corpo (JSON):
//   responder:      { conversa_id, texto, responde_a? }
//   modelo:         { conversa_id, template: { nome, idioma, variaveis: [] } }
//   nova conversa:  { conta_id, telefone, cliente_id?, template: {...} }
//   arquivo:        { conversa_id, midia: { caminho, mime, nome }, texto? (legenda) }
//   reação:         { conversa_id, reacao: { wamid, emoji } }            (emoji vazio tira a reação)
//   contato:        { conversa_id, contato: { nome, telefone } }
//   botões:         { conversa_id, texto, botoes: ["Sim","Não"] }         (até 3 botões; 4 a 10 vira lista)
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
  if (b.reacao || b.contato || b.botoes) return enviarEspecial(usuario, b);
  const tipo = b.template ? "template" : "text";

  const { data: prep, error: e1 } = await usuario.rpc("wa_preparar_envio", {
    p_conversa: b.conversa_id ?? null, p_tipo: tipo, p_texto: b.texto ?? null, p_template: b.template ?? null,
    p_conta: b.conta_id ?? null, p_telefone: b.telefone ?? null, p_cliente: b.cliente_id ?? null, p_responde_a: b.responde_a ?? null,
  });
  if (e1) return resp({ erro: e1.message }, 400);
  if (ehQr(prep)) {
    const texto = String(b.texto ?? "").trim();
    if (!texto) return qrFim(prep, { ok: false, status: 400, j: { message: "Modelo sem texto para enviar por este número." } });
    const corpo: Record<string, unknown> = { number: numEvo(prep.para), text: texto };
    if (b.responde_a) corpo.quoted = { key: { id: b.responde_a } };
    return qrFim(prep, await evoChamar(prep, "sendText", corpo));
  }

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
  const { data: link, error: e2 } = await admin.storage.from("whatsapp").createSignedUrl(prep.caminho, 3600);
  if (e2 || !link?.signedUrl) return falhar({ message: "Arquivo não encontrado no servidor. Anexe de novo." });
  if (ehQr(prep)) {
    const t = prep.tipo as string;
    if (t === "audio") return qrFim(prep, await evoChamar(prep, "sendWhatsAppAudio", { number: numEvo(prep.para), audio: link.signedUrl }));
    if (t === "sticker") return qrFim(prep, await evoChamar(prep, "sendSticker", { number: numEvo(prep.para), sticker: link.signedUrl }));
    return qrFim(prep, await evoChamar(prep, "sendMedia", {
      number: numEvo(prep.para), mediatype: t === "sticker" ? "image" : t, mimetype: b.midia?.mime ?? undefined,
      caption: prep.legenda ?? undefined, media: link.signedUrl, fileName: prep.nome ?? undefined,
    }));
  }
  const { data: token } = await admin.rpc("wa_token", { p_phone_number_id: prep.phone_number_id });
  const tk = token ?? Deno.env.get("WHATSAPP_TOKEN");
  if (!tk) return falhar({ message: "Token não configurado" });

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

// Reação, cartão de contato e mensagem com botões (dentro da janela de 24h)
async function enviarEspecial(usuario: any, b: Record<string, any>) {
  let tipo: string, texto: string, dados: unknown = null, respondeA: string | null = null, corpo: Record<string, unknown>;
  if (b.reacao) {
    tipo = "reaction"; texto = String(b.reacao.emoji ?? ""); respondeA = String(b.reacao.wamid ?? "");
    if (!respondeA) return resp({ erro: "Mensagem sem identificação na Meta." }, 400);
    corpo = { type: "reaction", reaction: { message_id: respondeA, emoji: texto } };
  } else if (b.contato) {
    const nome = String(b.contato.nome ?? "").trim(); let fone = String(b.contato.telefone ?? "").replace(/\D/g, "");
    if (fone.length === 10 || fone.length === 11) fone = "55" + fone;
    if (!nome || fone.length < 12) return resp({ erro: "Informe nome e telefone do contato." }, 400);
    tipo = "contacts"; texto = `👤 ${nome}`;
    const c = { name: { formatted_name: nome, first_name: nome.split(" ")[0] }, phones: [{ phone: "+" + fone, wa_id: fone, type: "CELL" }] };
    dados = { contatos: [c] }; corpo = { type: "contacts", contacts: [c] };
  } else {
    const botoes = (b.botoes as string[]).map((x) => String(x).trim()).filter(Boolean).slice(0, 10);
    texto = String(b.texto ?? "").trim();
    if (!texto || !botoes.length) return resp({ erro: "Escreva o texto e pelo menos um botão." }, 400);
    tipo = "interactive"; dados = { botoes };
    corpo = { type: "interactive", interactive: botoes.length <= 3
      ? { type: "button", body: { text: texto }, action: { buttons: botoes.map((t, i) => ({ type: "reply", reply: { id: `b${i + 1}`, title: t.slice(0, 20) } })) } }
      : { type: "list", body: { text: texto }, action: { button: "Ver opções", sections: [{ title: "Opções", rows: botoes.map((t, i) => ({ id: `l${i + 1}`, title: t.slice(0, 24) })) }] } } };
  }
  const { data: prep, error: e1 } = await usuario.rpc("wa_preparar_especial", {
    p_conversa: b.conversa_id ?? null, p_tipo: tipo, p_texto: texto, p_dados: dados, p_responde_a: respondeA,
  });
  if (e1) return resp({ erro: e1.message }, 400);
  if (ehQr(prep)) {
    const n = numEvo(prep.para);
    if (b.reacao) return qrFim(prep, await evoChamar(prep, "sendReaction", { key: { remoteJid: n.includes("@") ? n : n + "@s.whatsapp.net", fromMe: false, id: respondeA }, reaction: texto }));
    if (b.contato) {
      const c = (dados as any).contatos[0];
      return qrFim(prep, await evoChamar(prep, "sendContact", { number: n, contact: [{ fullName: c.name.formatted_name, wuid: c.phones[0].wa_id, phoneNumber: c.phones[0].phone }] }));
    }
    // Botões não funcionam bem no WhatsApp comum: vão como lista numerada
    const linhas = ((dados as any).botoes as string[]).map((t, i) => `${i + 1}. ${t}`).join("\n");
    return qrFim(prep, await evoChamar(prep, "sendText", { number: n, text: `${texto}\n\n${linhas}` }));
  }
  const tk = (await admin.rpc("wa_token", { p_phone_number_id: prep.phone_number_id })).data ?? Deno.env.get("WHATSAPP_TOKEN");
  if (!tk) {
    await admin.rpc("wa_confirmar_envio", { p_mensagem: prep.mensagem_id, p_wamid: null, p_erro: { message: "Token não configurado" } });
    return resp({ erro: "O token do WhatsApp desta empresa não foi configurado." }, 500);
  }
  const r = await fetch(`${GRAPH}/${prep.phone_number_id}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: prep.para, ...corpo }),
  });
  const j = await r.json().catch(() => ({}));
  const wamid = j?.messages?.[0]?.id ?? null;
  const erro = r.ok && wamid ? null : (j?.error ?? { message: `HTTP ${r.status}` });
  await admin.rpc("wa_confirmar_envio", { p_mensagem: prep.mensagem_id, p_wamid: wamid, p_erro: erro });
  if (erro) return resp({ erro: traduzErro(erro), detalhe: erro, mensagem_id: prep.mensagem_id }, 502);
  return resp({ ok: true, mensagem_id: prep.mensagem_id, conversa_id: prep.conversa_id, wamid });
}

// ---------- número ligado por QR Code (Evolution API num servidor próprio) ----------
const soDig = (x: unknown) => String(x ?? "").replace(/\D/g, "");
// Contato com número escondido pelo WhatsApp: manda para o código "...@lid" inteiro
const numEvo = (w: unknown) => String(w ?? "").includes("@") ? String(w) : soDig(w);
const ehQr = (prep: any) => String(prep?.phone_number_id ?? "").startsWith("qr:");
async function evoChamar(prep: any, rota: string, corpo: unknown) {
  const { data: conta } = await admin.from("wa_contas").select("empresa_id").eq("phone_number_id", prep.phone_number_id).maybeSingle();
  const { data: evo } = await admin.rpc("wa_evolution", { p_empresa: conta?.empresa_id ?? null });
  if (!evo?.url || !evo?.chave) return { ok: false, status: 0, j: { message: "Servidor do QR Code não configurado (Configurar WhatsApp)." } };
  try {
    const r = await fetch(`${evo.url}/message/${rota}/${String(prep.phone_number_id).slice(3)}`, {
      method: "POST", headers: { apikey: evo.chave, "Content-Type": "application/json" }, body: JSON.stringify(corpo),
    });
    return { ok: r.ok, status: r.status, j: await r.json().catch(() => ({})) };
  } catch (e) {
    return { ok: false, status: 0, j: { message: "Servidor do QR Code fora do ar: " + String((e as Error).message ?? e) } };
  }
}
async function qrFim(prep: any, r: { ok: boolean; status: number; j: any }) {
  const wamid = r.j?.key?.id ?? null;
  let erro: { message: string } | null = null;
  if (!r.ok || !wamid) {
    const m = r.j?.response?.message ?? r.j?.message ?? r.j?.error;
    const txt = Array.isArray(m) ? m.map((x: any) => typeof x === "string" ? x : JSON.stringify(x)).join("; ") : typeof m === "string" ? m : m ? JSON.stringify(m) : `HTTP ${r.status}`;
    erro = { message: /exists.*false|not.*exist/i.test(txt) ? "Este número não tem WhatsApp." : /closed|not connected|connection/i.test(txt) ? "O WhatsApp do QR Code está desconectado. Escaneie o QR de novo em Configurar WhatsApp." : txt };
  }
  await admin.rpc("wa_confirmar_envio", { p_mensagem: prep.mensagem_id, p_wamid: wamid, p_erro: erro });
  if (erro) return resp({ erro: erro.message, mensagem_id: prep.mensagem_id }, 502);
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
